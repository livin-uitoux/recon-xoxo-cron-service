/**
 * CAMS settlement sync
 *
 * Copies seven settlement fields from reportschema."reportTransactionsNonDirect" to the CAMS month tables
 * (camspay_trxn_detail_MMYYYY, camspay_upi_autopay_trxn_detail_MMYYYY, ...), matched on camspay_ref_no.
 * Tables needed: sql/001 (all in the report schema) and the kill-switch row from sql/002.
 *
 * Two kinds of run, one after the other:
 *   BACKFILL  the first run ever: the whole report, in camspay_ref_no order, up to the highest ref that
 *             existed when it started. Runs over as many triggers as it needs.
 *   WEEKLY    every Sunday from 02:00 IST: report rows created in the last 14 days (late settlements).
 *
 * How it is started: the Azure timer POSTs /api/v1/cron/camsSettlementSync (like the other cron endpoints).
 * The endpoint answers immediately and the job runs detached.
 *   - A trigger does real work only while a run is OPEN (resume), while no BACKFILL has been made yet,
 *     or on Sunday from 02:00 IST. Any other tick returns quietly without logging, so the timer can fire
 *     every 10 minutes.
 *   - Each run keeps a cursor (last camspay_ref_no and its created_date). A trigger that stops (time budget,
 *     switch off, crash) leaves the run OPEN and the next trigger continues from the saved cursor.
 *   - One run at a time: an in-process queue (one running + one waiting) plus a Postgres advisory lock,
 *     so a second trigger waits behind the first, also across instances.
 *   - Kill switch: xoxoschema."cronPrivileges" row 'cams-settlement-sync' (the only thing read outside the
 *     report database), checked at start and before every batch.
 *   - Per batch: rows grouped by CAMS table; on the CAMS DB the rows that really differ are locked and read,
 *     the history is written (and committed) in the report database, then the CAMS rows are updated and
 *     committed, then the cursor is saved. See applyGroup() for why that order is crash-safe.
 */
import { Client } from "pg";
import cronPrivileges from "../../../database/models/cronPrivileges";
import { createPgClientConfig, createTempClientConfig } from "../../../helpers/dbConnectionHelper";
import { sendSuccessEmailWithCSV } from "../../../monitoring/sendEmail";
import { logger } from "../../../helpers/logger";
import {
  MaxLengths,
  NormalisedRow,
  ReportRow,
  SETTLEMENT_FIELDS,
  SourceDbConfig,
  castFor,
  computeWindow,
  intEnv,
  isCompatibleType,
  isRunWindowOpen,
  istDate,
  normaliseRow,
  resolveSourceConfig,
} from "./camsSettlementSyncHelpers";
import {
  COLUMN_INFO_SQL,
  buildCandidatesSql,
  buildControlSql,
  buildDuplicateRefsSql,
  buildFoundRefsSql,
  buildUpdateSql,
} from "./camsSettlementSyncSql";

/** Must match xoxoschema."cronPrivileges"."cronJobName" (see sql/002). */
const PRIVILEGE_NAME = "cams-settlement-sync";
const FIELD_NAMES = SETTLEMENT_FIELDS.map((f) => f.name);

// ---------------------------------------------------------------------------
// Settings (environment variables, all optional)
// ---------------------------------------------------------------------------
const readSettings = () => ({
  batchSize: intEnv(process.env.CAMS_SYNC_BATCH_SIZE, 20000, 100, 20000),
  /** Work time per trigger. 0 = no limit (run until the run is finished). */
  timeBudgetMs: intEnv(process.env.CAMS_SYNC_TIME_BUDGET_MS, 0, 0, 24 * 3600 * 1000),
  windowDays: intEnv(process.env.CAMS_SYNC_WINDOW_DAYS, 14, 1, 60),
  /** Retry policy. A failed batch is retried batchRetries more times, waiting retryDelayMs, then double, ... (max 60 s). */
  batchRetries: intEnv(process.env.CAMS_SYNC_BATCH_RETRIES, 2, 0, 10),
  retryDelayMs: intEnv(process.env.CAMS_SYNC_RETRY_DELAY_MS, 2000, 100, 60000),
  /** A run that still fails is restarted (it resumes from its saved position) runRetries more times, waiting runRetryDelayMs, then double, ... (max 30 min). */
  runRetries: intEnv(process.env.CAMS_SYNC_RUN_RETRIES, 3, 0, 10),
  runRetryDelayMs: intEnv(process.env.CAMS_SYNC_RUN_RETRY_DELAY_MS, 60000, 1000, 3600000),
  /** How long a second trigger waits for the advisory lock before giving up. */
  lockWaitMs: intEnv(process.env.CAMS_SYNC_LOCK_WAIT_MS, 120000, 0, 3600000),
  /** A batch gives up if a CAMS row is locked by the application for longer than this. */
  rowLockTimeoutMs: intEnv(process.env.CAMS_SYNC_ROW_LOCK_TIMEOUT_MS, 8000, 500, 60000),
  statementTimeoutMs: intEnv(process.env.CAMS_SYNC_STATEMENT_TIMEOUT_MS, 120000, 5000, 600000),
  lockKey: intEnv(process.env.CAMS_SYNC_LOCK_KEY, 727001, 1, 2147483647),
  controlSchema: process.env.CAMS_SYNC_CONTROL_SCHEMA || "reportschema",
  runDay: intEnv(process.env.CAMS_SYNC_RUN_DAY, 0, 0, 6), // 0 = Sunday
  runHour: intEnv(process.env.CAMS_SYNC_RUN_HOUR, 2, 0, 23), // IST
});
type Settings = ReturnType<typeof readSettings>;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface TriggerParams {
  /** Skip the "Sunday 02:00 IST" gate for a WEEKLY run (the kill switch and the lock still apply). */
  force?: boolean;
  /** Read and compare only: no history, no update, no run row. Ignores the kill switch. */
  dryRun?: boolean;
  /** Window size when this trigger opens a new WEEKLY run (default CAMS_SYNC_WINDOW_DAYS). */
  windowDays?: number;
  /** Open a new BACKFILL even though one was done before (e.g. after restoring a CAMS table). */
  backfill?: boolean;
  /** Optional. Stop (pause) after this many batches; a real run resumes from there. Not given = run to the end. */
  maxBatches?: number;
}

type RunType = "BACKFILL" | "WEEKLY";

interface RunRow {
  run_id: string;
  run_type: RunType;
  run_date: string;
  window_start: string | null;
  window_end: string | null;
  end_camspay_ref_no: string | null;
  last_created_date: string | null;
  last_camspay_ref_no: string | null;
}

interface ReportRowFull extends ReportRow {
  created_date_text: string;
  database_name: string | null;
  schema_name: string | null;
  table_name: string | null;
}

interface Counters {
  scanned: number;
  changed: number;
  missing: number;
  invalid: number;
  /** location missing or incomplete (no database_name / schema_name / table_name), no matching rawDataConfig, or not a month table */
  unmapped: number;
  skippedTable: number;
}
const zeroCounters = (): Counters => ({ scanned: 0, changed: 0, missing: 0, invalid: 0, unmapped: 0, skippedTable: 0 });
const addCounters = (a: Counters, b: Counters) => {
  (Object.keys(a) as (keyof Counters)[]).forEach((k) => (a[k] += b[k]));
};

type TableInfo = { ok: true; maxLengths: MaxLengths; casts: Record<string, string | null> } | { ok: false; reason: string };

type LogResult = "COMPLETED" | "PAUSED" | "STOPPED" | "SKIPPED_DISABLED" | "SKIPPED_LOCKED" | "NOTHING_TO_DO" | "DRY_RUN" | "FAILED";

/** A report row that was not synced, and why. Stored in cams_sync_unsynced and listed in the warning email. */
interface UnsyncedRow {
  ref: string;
  reason: string;
  database: string;
  schema: string;
  table: string;
  detail: string;
}
interface BatchResult {
  counters: Counters;
  unsynced: UnsyncedRow[];
}

interface TriggerSummary {
  runType: RunType | null;
  resumed: boolean;
  runId: string | null;
  batches: number;
  stopReason: string;
  lastRef: string | null;
  endRef: string | null;
  counters: Counters;
  warnings: string[];
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const fmt = (n: number | string) => Number(n).toLocaleString("en-IN");

// ---------------------------------------------------------------------------
// Connections to the CAMS databases (one per host/database, reused for the whole trigger)
// ---------------------------------------------------------------------------
class SourceConnections {
  private clients = new Map<string, { client: Client; dead: boolean }>();
  private tableInfo = new Map<string, TableInfo>();

  private static key(c: SourceDbConfig) {
    return `${c.host}:${c.port || 5432}/${c.database}`;
  }

  async get(config: SourceDbConfig): Promise<Client> {
    const key = SourceConnections.key(config);
    const existing = this.clients.get(key);
    if (existing && !existing.dead) return existing.client;
    if (existing) {
      existing.client.end().catch(() => undefined);
      this.clients.delete(key);
    }

    const client = new Client({
      ...createTempClientConfig(config, 15000),
      keepAlive: true,
      keepAliveInitialDelayMillis: 30000,
      application_name: "cams-settlement-sync",
    });
    const entry = { client, dead: false };
    // Without an 'error' listener a dropped connection would crash the process.
    client.on("error", (err: any) => {
      entry.dead = true;
      logger.error(`[camsSettlementSync] connection to ${config.database} lost: ${err?.message}`);
    });
    client.on("end", () => {
      entry.dead = true;
    });
    await client.connect();
    this.clients.set(key, entry);
    return client;
  }

  invalidate(config: SourceDbConfig) {
    const entry = this.clients.get(SourceConnections.key(config));
    if (entry) entry.dead = true;
  }

  /** Checks once per table that it exists and all seven columns have a usable type; reads the varchar limits. */
  async describe(client: Client, config: SourceDbConfig, schema: string, table: string): Promise<TableInfo> {
    const key = `${SourceConnections.key(config)}|${schema}|${table}`;
    const cached = this.tableInfo.get(key);
    if (cached) return cached;

    const res = await client.query(COLUMN_INFO_SQL, [schema, table, FIELD_NAMES]);
    const where = `${config.database}.${schema}.${table}`;
    let info: TableInfo;
    if (res.rows.length === 0) {
      info = { ok: false, reason: `${where}: table not found (or no access)` };
    } else {
      const byName = new Map<string, any>(res.rows.map((r: any) => [r.column_name, r]));
      const problems: string[] = [];
      const maxLengths: MaxLengths = {};
      const casts: Record<string, string | null> = {};
      for (const field of SETTLEMENT_FIELDS) {
        const col = byName.get(field.name);
        if (!col) problems.push(`${field.name} missing`);
        else if (!isCompatibleType(field.kind, col.data_type)) problems.push(`${field.name} is ${col.data_type}`);
        else {
          maxLengths[field.name] = col.character_maximum_length ?? null;
          casts[field.name] = castFor(field.kind, col);
        }
      }
      info = problems.length ? { ok: false, reason: `${where}: ${problems.join(", ")}` } : { ok: true, maxLengths, casts };
    }
    this.tableInfo.set(key, info);
    return info;
  }

  async closeAll() {
    for (const { client } of this.clients.values()) {
      await client.end().catch(() => undefined);
    }
    this.clients.clear();
  }
}

// ---------------------------------------------------------------------------
// The job
// ---------------------------------------------------------------------------
class CamsSettlementSync {
  /** triggers accepted and not finished: 1 running, 1 waiting at most */
  private pending = 0;
  private tail: Promise<void> = Promise.resolve();

  /** Returns at once; the work runs detached, one trigger after the other. */
  public start(params: TriggerParams): { accepted: boolean; queued?: boolean; reason?: string } {
    if (this.pending >= 2) {
      return { accepted: false, reason: "A sync is running and another trigger is already waiting behind it" };
    }
    const queued = this.pending > 0;
    this.pending += 1;
    this.tail = this.tail
      .then(() => this.runWithRetry(params))
      .catch((err) => {
        logger.error(`[camsSettlementSync] unexpected: ${err?.message}`);
      })
      .finally(() => {
        this.pending -= 1;
      });
    return { accepted: true, queued };
  }

  // HTTP handler, same shape as the other cron endpoints
  trigger = async (req: any, res: any) => {
    try {
      // The validate() middleware checks the body but does not replace it, so convert here.
      const body = req.body || {};
      const asBool = (v: any) => v === true || v === "true";
      const asInt = (v: any) => (v === undefined || v === null || v === "" ? undefined : Number(v));
      const result = this.start({
        force: asBool(body.force),
        dryRun: asBool(body.dryRun),
        backfill: asBool(body.backfill),
        windowDays: asInt(body.windowDays),
        maxBatches: asInt(body.maxBatches),
      });
      if (!result.accepted) {
        return res.status(409).json({ success: false, message: result.reason });
      }
      return res.status(200).json({
        success: true,
        message: result.queued ? "CAMS settlement sync queued behind the running sync" : "CAMS settlement sync started",
      });
    } catch (error: any) {
      logger.error(`[camsSettlementSync] route handler: ${error?.message}`);
      return res.status(500).json({ success: false, message: "Failed to start CAMS settlement sync" });
    }
  };

  // -------------------------------------------------------------------------
  /** Runs a trigger; if it fails, runs it again (it resumes the same OPEN run) per the retry policy. */
  private async runWithRetry(params: TriggerParams): Promise<void> {
    const settings = readSettings();
    const total = settings.runRetries + 1;
    for (let attempt = 1; attempt <= total; attempt++) {
      try {
        await this.runTrigger(params, attempt, attempt >= total);
        return;
      } catch (error: any) {
        const wait = Math.min(30 * 60 * 1000, settings.runRetryDelayMs * 2 ** (attempt - 1));
        logger.warn(`[camsSettlementSync] attempt ${attempt}/${total} failed (${error?.message}); trying again in ${Math.round(wait / 1000)}s`);
        await sleep(wait);
      }
    }
  }

  /** On a failure: the last attempt sends the failure email, an earlier one rethrows so runWithRetry tries again. */
  private async runTrigger(params: TriggerParams, attempt: number = 1, finalAttempt: boolean = true): Promise<void> {
    const settings = readSettings();
    const dryRun = params.dryRun === true;
    const summary: TriggerSummary = {
      runType: null,
      resumed: false,
      runId: null,
      batches: 0,
      stopReason: "",
      lastRef: null,
      endRef: null,
      counters: zeroCounters(),
      warnings: [],
    };
    const sources = new SourceConnections();
    const control = this.newControlClient();
    let controlDead = false;
    control.on("error", (err: any) => {
      controlDead = true; // the advisory lock lives on this connection: if it drops, stop
      logger.error(`[camsSettlementSync] control connection lost: ${err?.message}`);
    });
    control.on("end", () => {
      controlDead = true;
    });

    const sql = buildControlSql(settings.controlSchema);
    let logId: string | null = null;
    let lockHeld = false;

    try {
      await control.connect();
      const canOpenWeekly = params.force === true || dryRun || isRunWindowOpen(new Date(), settings.runDay, settings.runHour);

      // ---- cheap checks first: ticks with nothing to do leave no trace ----
      if (!dryRun) {
        const open = (await control.query(sql.getOpenRun)).rows[0];
        if (!open) {
          const backfillDone = (await control.query(sql.backfillExists)).rows.length > 0;
          const wantBackfill = params.backfill === true || !backfillDone;
          if (!wantBackfill) {
            if (!canOpenWeekly) return;
            if (params.force !== true && (await control.query(sql.weeklyExistsForDate, [istDate(new Date())])).rows.length) return;
          }
        }
        if (!(await this.isEnabled())) {
          await this.logSkippedOnce(control, sql, "SKIPPED_DISABLED", "Switched off in cronPrivileges (cams-settlement-sync)");
          return;
        }
      }

      // ---- one run at a time ----
      lockHeld = await this.acquireLock(control, settings);
      if (!lockHeld) {
        await this.logSkippedOnce(
          control,
          sql,
          "SKIPPED_LOCKED",
          `Another sync held the lock for more than ${Math.round(settings.lockWaitMs / 1000)}s`
        );
        return;
      }

      const startedLogId: string = (await control.query(sql.logStart, [JSON.stringify({ params })])).rows[0].id;
      logId = startedLogId;
      await control.query(sql.logCloseStale, [startedLogId]);

      // ---- decide which run to work on, now that we hold the lock ----
      const run = await this.pickRun(control, sql, params, settings, canOpenWeekly, summary);
      if (!run) {
        await this.finishLog(control, sql, startedLogId, null, "NOTHING_TO_DO", summary.warnings[0] || "Nothing to do", summary);
        return;
      }
      summary.runType = run.run_type;
      summary.runId = dryRun ? null : run.run_id;
      summary.endRef = run.end_camspay_ref_no;

      await this.processRun({ control, sql, sources, run, params, settings, summary, isControlDead: () => controlDead });

      const c = summary.counters;
      const label = dryRun
        ? "DRY RUN, nothing written"
        : summary.stopReason === "COMPLETED"
        ? "COMPLETED"
        : `PAUSED (${summary.stopReason})`;
      const progress = run.run_type === "BACKFILL" && summary.stopReason !== "COMPLETED" ? `, at ${summary.lastRef} of ${summary.endRef}` : "";
      const message =
        `${label}: ${run.run_type} run ${dryRun ? "(simulated)" : summary.runId} ${summary.resumed ? "resumed" : "new"}: ` +
        `scanned ${fmt(c.scanned)}, ${dryRun ? "would change" : "changed"} ${fmt(c.changed)}, missing in CAMS ${fmt(c.missing)}, ` +
        `invalid ${fmt(c.invalid)}, unmapped ${fmt(c.unmapped)}, skipped tables ${fmt(c.skippedTable)}, ` +
        `batches ${fmt(summary.batches)}${progress}` +
        (summary.warnings.length ? `. Warnings: ${summary.warnings.slice(0, 5).join(" | ")}` : "");
      const result: LogResult = dryRun
        ? "DRY_RUN"
        : summary.stopReason === "COMPLETED"
        ? "COMPLETED"
        : summary.stopReason === "SWITCHED_OFF"
        ? "STOPPED"
        : "PAUSED";
      await this.finishLog(control, sql, startedLogId, dryRun ? null : run.run_id, result, message, summary);

      if (!dryRun && summary.stopReason === "COMPLETED") {
        await this.emailWarnings(control, sql, summary);
      }
    } catch (error: any) {
      logger.error(`[camsSettlementSync] failed: ${error?.message}`, { stack: error?.stack });
      if (logId) {
        await this.finishLog(control, sql, logId, dryRun ? null : summary.runId, "FAILED", `FAILED (attempt ${attempt}): ${error?.message}`, summary).catch(
          () => undefined
        );
      }
      // The run (if any) stays OPEN, so the next attempt or trigger resumes from the saved cursor.
      if (!finalAttempt) throw error;
      await this.emailFailure(error, attempt);
    } finally {
      if (lockHeld && !controlDead) {
        await control.query("SELECT pg_advisory_unlock($1::bigint)", [settings.lockKey]).catch(() => undefined);
      }
      await control.end().catch(() => undefined); // also releases the lock if the unlock above failed
      await sources.closeAll();
    }
  }

  /**
   * Resume the OPEN run, or open a new one:
   *   BACKFILL when none was ever made (or params.backfill), otherwise WEEKLY when it is Sunday 02:00 IST+ (or force).
   * A dry run never writes: it simulates the same run from the start.
   */
  private async pickRun(
    control: Client,
    sql: ReturnType<typeof buildControlSql>,
    params: TriggerParams,
    settings: Settings,
    canOpenWeekly: boolean,
    summary: TriggerSummary
  ): Promise<RunRow | null> {
    const dryRun = params.dryRun === true;
    const open: RunRow | undefined = (await control.query(sql.getOpenRun)).rows[0];

    if (open) {
      summary.resumed = !dryRun;
      if (dryRun) return { ...open, last_created_date: null, last_camspay_ref_no: null }; // sample from the start
      await control.query(sql.touchTrigger, [open.run_id]);
      return open;
    }

    const backfillDone = (await control.query(sql.backfillExists)).rows.length > 0;
    const today = istDate(new Date());

    if (params.backfill === true || !backfillDone) {
      const endRef = (await control.query(sql.maxRef)).rows[0].max_ref;
      if (endRef === null) {
        summary.warnings.push("The report is empty, nothing to backfill");
        return null;
      }
      if (dryRun) {
        return { run_id: "0", run_type: "BACKFILL", run_date: today, window_start: null, window_end: null, end_camspay_ref_no: endRef, last_created_date: null, last_camspay_ref_no: null };
      }
      const created: RunRow | undefined = (await control.query(sql.openBackfill, [today, endRef])).rows[0];
      if (!created) {
        summary.warnings.push(`A BACKFILL run for ${today} already exists and is completed`);
        return null;
      }
      await control.query(sql.touchTrigger, [created.run_id]);
      return created;
    }

    if (!canOpenWeekly) {
      summary.warnings.push("No open run, and it is not the weekly run time");
      return null;
    }
    const w = computeWindow(new Date(), params.windowDays || settings.windowDays);
    if (dryRun) {
      return { run_id: "0", run_type: "WEEKLY", run_date: w.runDate, window_start: w.windowStart, window_end: w.windowEnd, end_camspay_ref_no: null, last_created_date: null, last_camspay_ref_no: null };
    }
    const created: RunRow | undefined = (await control.query(sql.openWeekly, [w.runDate, w.windowStart, w.windowEnd])).rows[0];
    if (!created) {
      summary.warnings.push(`A WEEKLY run for ${w.runDate} already exists and is completed`);
      return null;
    }
    await control.query(sql.touchTrigger, [created.run_id]);
    return created;
  }

  // -------------------------------------------------------------------------
  private async processRun(ctx: {
    control: Client;
    sql: ReturnType<typeof buildControlSql>;
    sources: SourceConnections;
    run: RunRow;
    params: TriggerParams;
    settings: Settings;
    summary: TriggerSummary;
    isControlDead: () => boolean;
  }): Promise<void> {
    const { control, sql, run, params, settings, summary } = ctx;
    const dryRun = params.dryRun === true;
    // Both limits are optional: with no maxBatches and no time budget the run goes to the end.
    const maxBatches = params.maxBatches && params.maxBatches > 0 ? params.maxBatches : Infinity;
    const deadline = !dryRun && settings.timeBudgetMs > 0 ? Date.now() + settings.timeBudgetMs : Infinity;
    // Target CAMS databases: the same rawDataConfig the other jobs use (live camspay in prod).
    // CAMS_SYNC_RAW_CONFIG is an optional override with the same shape, so a local test can point the
    // sync at local copies without touching rawDataConfig; leave it unset in production.
    const configs: SourceDbConfig[] = JSON.parse(process.env.CAMS_SYNC_RAW_CONFIG || process.env.rawDataConfig || "[]");

    let cursorDate = run.last_created_date;
    let cursorRef = run.last_camspay_ref_no;
    summary.lastRef = cursorRef;

    for (;;) {
      if (ctx.isControlDead()) throw new Error("Control connection lost (the advisory lock is gone); stopping");
      if (Date.now() >= deadline) {
        summary.stopReason = "TIME_BUDGET";
        return;
      }
      if (summary.batches >= maxBatches) {
        summary.stopReason = "BATCH_LIMIT";
        return;
      }
      if (!dryRun && !(await this.isEnabled())) {
        summary.stopReason = "SWITCHED_OFF";
        return;
      }

      const rows = await this.fetchPage(control, sql, run, cursorRef, settings.batchSize);

      if (rows.length === 0) {
        if (!dryRun) await control.query(sql.closeRun, [run.run_id]);
        summary.stopReason = "COMPLETED";
        return;
      }

      const { counters, unsynced } = await this.processBatchWithRetry({ ...ctx, configs }, rows);

      const last = rows[rows.length - 1];
      cursorDate = last.created_date_text;
      cursorRef = last.camspay_ref_no;
      summary.lastRef = cursorRef;
      if (!dryRun) {
        // before the cursor: a crash in between only means the batch is redone (inserts are idempotent)
        await this.recordUnsynced(control, sql, run.run_id, unsynced);
        await control.query(sql.saveCursor, [
          run.run_id,
          cursorDate,
          cursorRef,
          counters.scanned,
          counters.changed,
          counters.missing,
          counters.invalid,
          counters.unmapped,
          counters.skippedTable,
        ]);
      }
      addCounters(summary.counters, counters);
      summary.batches += 1;
      logger.info(
        `[camsSettlementSync] ${run.run_type} ${dryRun ? "dry" : run.run_id} batch ${summary.batches}: ${rows.length} rows, ` +
          `${counters.changed} ${dryRun ? "would change" : "changed"}, cursor ${cursorRef}`
      );
    }
  }

  /**
   * Keyset page over the report, always in camspay_ref_no order: never OFFSET, never more than one batch in memory.
   * BACKFILL uses the unique index on camspay_ref_no. WEEKLY filters created_date inside your existing
   * (camspay_ref_no, created_date) index. For WEEKLY the planner could instead pick the single created_date index
   * and sort the whole window on every batch, so for that one query we switch sorting and bitmap scans off for the
   * transaction (SET LOCAL: this connection only, this transaction only); the ordered index scan then wins.
   */
  private async fetchPage(
    control: Client,
    sql: ReturnType<typeof buildControlSql>,
    run: RunRow,
    cursorRef: string | null,
    limit: number
  ): Promise<ReportRowFull[]> {
    if (run.run_type === "BACKFILL") {
      const res =
        cursorRef === null
          ? await control.query(sql.backfillFirst, [run.end_camspay_ref_no, limit])
          : await control.query(sql.backfillNext, [cursorRef, run.end_camspay_ref_no, limit]);
      return res.rows;
    }

    await control.query("BEGIN");
    try {
      await control.query("SET LOCAL enable_sort = off");
      await control.query("SET LOCAL enable_bitmapscan = off");
      const res =
        cursorRef === null
          ? await control.query(sql.weeklyFirst, [run.window_start, run.window_end, limit])
          : await control.query(sql.weeklyNext, [run.window_start, run.window_end, cursorRef, limit]);
      await control.query("COMMIT");
      return res.rows;
    } catch (error) {
      await control.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  /** A batch that fails (lock timeout on a CAMS row, deadlock, dropped connection) is retried; redoing it is safe. */
  private async processBatchWithRetry(ctx: any, rows: ReportRowFull[]): Promise<BatchResult> {
    const attempts = ctx.settings.batchRetries + 1;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.processBatch(ctx, rows);
      } catch (error: any) {
        if (attempt >= attempts) throw error;
        logger.warn(`[camsSettlementSync] batch attempt ${attempt}/${attempts} failed (${error?.code || ""} ${error?.message}); retrying`);
        await sleep(Math.min(60000, ctx.settings.retryDelayMs * 2 ** (attempt - 1)));
      }
    }
  }

  private async processBatch(ctx: any, rows: ReportRowFull[]): Promise<BatchResult> {
    const counters = zeroCounters();
    counters.scanned = rows.length;
    const unsynced: UnsyncedRow[] = [];
    const addUnsynced = (list: { camspay_ref_no: string }[] | string[], reason: string, d: string, sc: string, t: string, detail: string) =>
      (list as any[]).forEach((r) => unsynced.push({ ref: typeof r === "string" ? r : r.camspay_ref_no, reason, database: d, schema: sc, table: t, detail }));

    // Group by CAMS table. The separator cannot occur in a Postgres identifier.
    const groups = new Map<string, ReportRowFull[]>();
    for (const row of rows) {
      const key = [row.database_name ?? "", row.schema_name ?? "", row.table_name ?? ""].map((v) => String(v).trim()).join("\u0000");
      const list = groups.get(key);
      if (list) list.push(row);
      else groups.set(key, [row]);
    }

    for (const [key, groupRows] of groups) {
      const [database, schema, table] = key.split("\u0000");
      const config =
        database && schema && table ? resolveSourceConfig(ctx.configs, database, schema, table, process.env.MODE === "DEV") : null;
      if (!config) {
        counters.unmapped += groupRows.length;
        const missingParts = [!database && "database_name", !schema && "schema_name", !table && "table_name"].filter(Boolean) as string[];
        if (missingParts.length === 3) {
          addUnsynced(groupRows, "NO_SOURCE_TABLE", "", "", "", "report row has no database_name, schema_name and table_name");
          this.warnOnce(ctx.summary, "report rows with no database_name, schema_name and table_name are not synced (see cams_sync_unsynced)");
        } else if (missingParts.length > 0) {
          addUnsynced(groupRows, "INCOMPLETE_LOCATION", database, schema, table, `report row is missing ${missingParts.join(", ")}`);
          this.warnOnce(ctx.summary, `report rows missing ${missingParts.join(", ")}: ${database}.${schema}.${table}`);
        } else {
          addUnsynced(groupRows, "NO_CONFIG_OR_NOT_MONTH_TABLE", database, schema, table, "no matching rawDataConfig entry, or not a month table (<name>_MMYYYY)");
          this.warnOnce(ctx.summary, `source table not usable (no matching rawDataConfig, or not a month table): ${database}.${schema}.${table}`);
        }
        continue;
      }

      const client = await ctx.sources.get(config);
      const info: TableInfo = await ctx.sources.describe(client, config, schema, table);
      if (!info.ok) {
        counters.skippedTable += groupRows.length;
        addUnsynced(groupRows, "TABLE_SKIPPED", database, schema, table, info.reason);
        this.warnOnce(ctx.summary, `table skipped, ${info.reason}`);
        continue;
      }

      const normalised: NormalisedRow[] = groupRows.map((r) => normaliseRow(r, info.maxLengths));
      for (const n of normalised) {
        if (n.invalidFields.length) {
          counters.invalid += 1;
          addUnsynced([n.ref], "INVALID_VALUE", database, schema, table, `invalid ${n.invalidFields.join("/")}, that field not synced (others were)`);
          this.warnOnce(ctx.summary, `invalid ${n.invalidFields.join("/")} for ${n.ref} (${table})`);
        }
      }

      const result = await this.applyGroup(ctx, config, database, schema, table, client, normalised, info.casts);
      counters.changed += result.changed;
      counters.missing += result.missing.length;
      addUnsynced(result.missing, "NOT_FOUND_IN_CAMS", database, schema, table, "camspay_ref_no does not exist in the CAMS table");
      if (result.duplicates.length) {
        addUnsynced(result.duplicates, "DUPLICATE_REF_IN_CAMS", database, schema, table, "camspay_ref_no is on more than one CAMS row, left unchanged");
        counters.invalid += result.duplicates.length;
        this.warnOnce(
          ctx.summary,
          `${result.duplicates.length} camspay_ref_no found on more than one row in ${table}, left unchanged (first: ${result.duplicates[0]})`
        );
      }
    }
    return { counters, unsynced };
  }

  /** Saves the not-synced rows of one batch (report DB, one statement). */
  private async recordUnsynced(control: Client, sql: ReturnType<typeof buildControlSql>, runId: string, list: UnsyncedRow[]) {
    if (!list.length) return;
    await control.query(sql.insertUnsynced, [
      runId,
      list.map((u) => u.ref),
      list.map((u) => u.reason),
      list.map((u) => u.database),
      list.map((u) => u.schema),
      list.map((u) => u.table),
      list.map((u) => u.detail),
    ]);
  }

  /**
   * One CAMS table, one transaction on the CAMS database.
   *
   *   A  lock and read the rows that really differ            (CAMS tx open)
   *   B  write + commit their history in the report database  (autocommit)
   *   C  update the CAMS rows and commit                      (CAMS tx)
   *
   * Crash after A: nothing written, the batch is redone.
   * Crash after B: history exists, CAMS unchanged; the redo sees the same difference and the history
   *                insert is an upsert, so the row is simply refreshed. Then C runs.
   * Crash after C: CAMS rows now match, so the redo skips them; their history is already there.
   * A history row is therefore never missing for a change that was made.
   * (The one theoretical leftover: a crash between B and C, followed by someone else changing the same
   * CAMS value to the report value before the redo, leaves one history row for a change we did not make.)
   */
  private async applyGroup(
    ctx: any,
    config: SourceDbConfig,
    database: string,
    schema: string,
    table: string,
    client: Client,
    allRows: NormalisedRow[],
    casts: Record<string, string | null>
  ): Promise<{ changed: number; missing: string[]; duplicates: string[] }> {
    const dryRun = ctx.params.dryRun === true;

    await client.query("BEGIN");
    try {
      // integers from validated settings, never user input
      await client.query(`SET LOCAL lock_timeout = ${ctx.settings.rowLockTimeoutMs}`);
      await client.query(`SET LOCAL statement_timeout = ${ctx.settings.statementTimeoutMs}`);

      // a ref on more than one CAMS row is left alone (see buildDuplicateRefsSql)
      const dup = await client.query(buildDuplicateRefsSql(schema, table), [allRows.map((r) => r.ref)]);
      const duplicates: string[] = dup.rows.map((r: any) => r.ref);
      const dupSet = new Set(duplicates);
      const rows = dupSet.size ? allRows.filter((r) => !dupSet.has(r.ref)) : allRows;
      const refs = rows.map((r) => r.ref);
      const valueArrays = SETTLEMENT_FIELDS.map((f) => rows.map((r) => r.values[f.name]));

      const found = await client.query(buildFoundRefsSql(schema, table), [refs]);
      const foundSet = new Set<string>(found.rows.map((r: any) => r.ref));
      const missing = refs.filter((r) => !foundSet.has(r));

      const cand = await client.query(buildCandidatesSql(schema, table, !dryRun, casts), [refs, ...valueArrays]);
      const candRows: any[] = cand.rows;
      let changed = candRows.length;

      if (candRows.length > 0 && !dryRun) {
        const h = { refs: [] as string[], fields: [] as string[], oldV: [] as (string | null)[], newV: [] as (string | null)[] };
        for (const row of candRows) {
          for (const name of FIELD_NAMES) {
            if (row[`c_${name}`]) {
              h.refs.push(row.ref);
              h.fields.push(name);
              h.oldV.push(row[`o_${name}`]);
              h.newV.push(row[`n_${name}`]);
            }
          }
        }
        await ctx.control.query(ctx.sql.insertHistory, [ctx.run.run_id, database, schema, table, h.refs, h.fields, h.oldV, h.newV]);

        const upd = await client.query(buildUpdateSql(schema, table), [
          candRows.map((r) => r.ref),
          ...FIELD_NAMES.map((name) => candRows.map((r) => r[`n_${name}`])),
        ]);
        if (upd.rowCount !== candRows.length) {
          throw new Error(`Updated ${upd.rowCount} rows in ${table}, expected ${candRows.length}; rolled back`);
        }
        changed = candRows.length; // equal to upd.rowCount, checked above
      }

      await client.query("COMMIT");
      return { changed, missing, duplicates };
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        ctx.sources.invalidate(config); // connection is unusable: reconnect on the next attempt
      }
      throw error;
    }
  }

  // -------------------------------------------------------------------------
  // helpers
  // -------------------------------------------------------------------------
  private newControlClient(): Client {
    return new Client({
      ...createPgClientConfig("report", { connectionTimeoutMillis: 20000 }),
      keepAlive: true,
      keepAliveInitialDelayMillis: 30000,
      application_name: "cams-settlement-sync",
    });
  }

  /** Kill switch: no row, NULL or false all mean "off". */
  private async isEnabled(): Promise<boolean> {
    const row: any = await cronPrivileges.findOne({
      attributes: ["id", "isActive"],
      where: { cronJobName: PRIVILEGE_NAME, deletedAt: null },
    });
    return !!row && row.dataValues.isActive === true;
  }

  /** Polls pg_try_advisory_lock so the wait is bounded: a second trigger waits behind the first, then gives up. */
  private async acquireLock(control: Client, settings: Settings): Promise<boolean> {
    const deadline = Date.now() + settings.lockWaitMs;
    for (;;) {
      const r = await control.query("SELECT pg_try_advisory_lock($1::bigint) AS ok", [settings.lockKey]);
      if (r.rows[0].ok) return true;
      const left = deadline - Date.now();
      if (left <= 0) return false;
      await sleep(Math.min(5000, left));
    }
  }

  private warnOnce(summary: TriggerSummary, text: string) {
    if (summary.warnings.length < 20 && !summary.warnings.includes(text)) summary.warnings.push(text);
  }

  /** A skipped trigger is logged once per stretch, not every 10 minutes. */
  private async logSkippedOnce(control: Client, sql: ReturnType<typeof buildControlSql>, result: LogResult, message: string) {
    const last = (await control.query(sql.logLastResult)).rows[0]?.result;
    if (last !== result) await control.query(sql.logOneShot, [result, message, "{}"]);
  }

  /** Closes the log row. If the control connection is gone (a likely reason for a failure) a fresh one is used. */
  private async finishLog(
    control: Client,
    sql: ReturnType<typeof buildControlSql>,
    logId: string,
    runId: string | null,
    result: LogResult,
    message: string,
    summary: TriggerSummary
  ) {
    const args = [logId, runId && runId !== "0" ? runId : null, result, message.slice(0, 4000), JSON.stringify(summary)];
    try {
      await control.query(sql.logFinish, args);
    } catch {
      const fresh = this.newControlClient();
      fresh.on("error", () => undefined);
      try {
        await fresh.connect();
        await fresh.query(sql.logFinish, args);
      } finally {
        await fresh.end().catch(() => undefined);
      }
    }
  }

  private async emailFailure(error: any, attempts: number = 1) {
    try {
      if (process.env.MODE === "DEV") return;
      await sendSuccessEmailWithCSV(
        [{ error: error?.message || "Unknown error", stack: error?.stack || "", job: "CAMS settlement sync", timestamp: new Date().toISOString() }],
        {
          subject: "[CRON ERROR] CAMS settlement sync failed",
          text: `The CAMS settlement sync failed after ${attempts} attempt(s). The run stays open and resumes on the next trigger. Details attached.`,
        }
      );
    } catch (e: any) {
      logger.error(`[camsSettlementSync] could not send failure email: ${e?.message}`);
    }
  }

  /**
   * Sent when a run COMPLETES and some report rows were not synced. The counts and the CSV cover the whole run
   * (all triggers that worked on it), read back from cams_sync_unsynced. The CSV holds at most
   * CAMS_SYNC_EMAIL_ROWS_PER_REASON rows per reason (default 1000): with lakhs of rows a mail cannot carry them all,
   * so the mail text says how to list the rest.
   */
  private async emailWarnings(control: Client, sql: ReturnType<typeof buildControlSql>, summary: TriggerSummary) {
    try {
      if (!summary.runId) return;
      const counts: { reason: string; n: string }[] = (await control.query(sql.unsyncedCounts, [summary.runId])).rows;
      const total = counts.reduce((a, r) => a + Number(r.n), 0);
      if (total === 0) return;
      if (process.env.MODE === "DEV") return;

      const perReason = intEnv(process.env.CAMS_SYNC_EMAIL_ROWS_PER_REASON, 1000, 1, 50000);
      const sample: any[] = (await control.query(sql.unsyncedSample, [summary.runId, perReason])).rows;
      const lines = counts.map((r) => `  ${r.reason}: ${fmt(r.n)}`).join("\n");
      const capped = counts.some((r) => Number(r.n) > perReason);
      const text =
        `The CAMS settlement sync (${summary.runType} run ${summary.runId}) completed, but ${fmt(total)} report row(s) could not be synced:\n${lines}\n\n` +
        `The attached CSV lists camspay_ref_no with the reason and the source database, schema and table` +
        (capped ? `, limited to the first ${fmt(perReason)} rows of each reason. ` : ". ") +
        `The full list is in the table ${process.env.CAMS_SYNC_CONTROL_SCHEMA || "reportschema"}.cams_sync_unsynced (filter on run_id = ${summary.runId}).`;

      await sendSuccessEmailWithCSV(
        sample.map((r) => ({
          camspay_ref_no: r.camspay_ref_no,
          reason: r.reason,
          database_name: r.database_name,
          schema_name: r.schema_name,
          table_name: r.table_name,
          detail: r.detail,
        })),
        { subject: `[CRON WARNING] CAMS settlement sync: ${fmt(total)} report rows not synced`, text }
      );
    } catch (e: any) {
      logger.error(`[camsSettlementSync] could not send warning email: ${e?.message}`);
    }
  }
}

const camsSettlementSync = new CamsSettlementSync();
export default camsSettlementSync;
