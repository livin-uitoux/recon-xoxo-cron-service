/**
 * CAMS settlement sync
 *
 * Copies the settlement fields listed in CAMS_SYNC_FIELDS from reportschema."reportTransactionsNonDirect" to the CAMS month tables
 * (camspay_trxn_detail_MMYYYY, camspay_upi_autopay_trxn_detail_MMYYYY, ...), matched on camspay_ref_no.
 * Tables needed: sql/001 (all in the report schema) and the kill-switch row from sql/002.
 *
 * Kinds of run:
 *   BACKFILL  the first run ever: report rows created in the last 12 months. Runs over as many triggers as it needs.
 *   WEEKLY    every Sunday from 02:00 IST: report rows created in the last 14 days (late settlements).
 *             If Sunday's run could not start, the next trigger on any later day opens it.
 *   CUSTOM    POST with from_created_date and to_created_date: report rows created in those days (both included).
 *   MISSED    recent (7 days) CAMS rows with all settlement columns NULL, filled from the report. Starts by itself
 *             when a WEEKLY run completes; by hand: POST /api/v1/cron/missedRecordSync with { "force": true }.
 *
 * How it is started: the Azure timer POSTs /api/v1/cron/camsSettlementSync (like the other cron endpoints).
 * The endpoint answers immediately and the job runs detached.
 *   - A trigger does real work only while a run is OPEN (resume), while no BACKFILL has been made yet,
 *     or when a weekly run is due. Any other tick returns quietly without logging, so the timer can fire
 *     every 10 minutes, every day.
 *   - Each report run pages by the composite cursor (camspay_ref_no, created_date). A trigger that stops (time budget,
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
  FieldSpec,
  MaxLengths,
  NormalisedRow,
  NumericLimits,
  ReportRow,
  SourceDbConfig,
  castFor,
  computeBackfillWindow,
  computeCustomWindow,
  computeWindow,
  intEnv,
  isCompatibleType,
  isIsoDay,
  isMonthTableInWindow,
  mergeByRef,
  istDate,
  lastScheduledRunDate,
  normaliseRow,
  parseSettlementFields,
  resolveSourceConfig,
} from "./camsSettlementSyncHelpers";
import {
  COLUMN_INFO_SQL,
  MONTH_TABLES_SQL,
  buildMissedRefsSql,
  buildCandidatesSql,
  buildControlSql,
  buildDuplicateRefsSql,
  buildFoundRefsSql,
  buildUpdateSql,
} from "./camsSettlementSyncSql";

/** Must match xoxoschema."cronPrivileges"."cronJobName" (see sql/002). */
const PRIVILEGE_NAMES = { SETTLEMENT: "cams-settlement-sync", MISSED: "missed-record-sync" } as const;
type Job = keyof typeof PRIVILEGE_NAMES;

// ---------------------------------------------------------------------------
// Settings (environment variables, all optional)
// ---------------------------------------------------------------------------
const readSettings = () => ({
  batchSize: intEnv(process.env.CAMS_SYNC_BATCH_SIZE, 20000, 100, 20000),
  /** Work time per trigger. 0 = no limit (run until the run is finished). */
  timeBudgetMs: intEnv(process.env.CAMS_SYNC_TIME_BUDGET_MS, 0, 0, 24 * 3600 * 1000),
  windowDays: intEnv(process.env.CAMS_SYNC_WINDOW_DAYS, 14, 1, 60),
  backfillMonths: intEnv(process.env.CAMS_SYNC_BACKFILL_MONTHS, 12, 1, 60),
  /** missedRecordSync checks CAMS rows created in this many days back (and today). */
  missedDays: intEnv(process.env.CAMS_SYNC_MISSED_DAYS, 7, 1, 366),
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
  /** SETTLEMENT (default) = camsSettlementSync, MISSED = missedRecordSync */
  job?: Job;
  /** Customised run (SETTLEMENT only): created_date from / to, YYYY-MM-DD, both days included. */
  fromCreatedDate?: string;
  toCreatedDate?: string;
  /** The saved CUSTOM run of this request. */
  runId?: string;
  /** Open a WEEKLY run now, dated today, without waiting for Sunday (the kill switch and the lock still apply). */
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

type RunType = "BACKFILL" | "WEEKLY" | "CUSTOM" | "MISSED";

interface RunRow {
  runId: string;
  runType: RunType;
  runDate: string;
  windowStart: string;
  windowEnd: string;
  lastCreatedDate: string | null;
  lastCamspayRefNo: string | null;
  lastSourceTable: string | null;
  status?: string;
}

// report rows also carry createdDateText, database_name, schema_name and table_name
type ReportRowFull = ReportRow;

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

type TableInfo =
  | { ok: true; maxLengths: MaxLengths; numericLimits: NumericLimits; casts: Record<string, string | null> }
  | { ok: false; reason: string };

type LogResult = "COMPLETED" | "PAUSED" | "STOPPED" | "SKIPPED_DISABLED" | "SKIPPED_LOCKED" | "NOTHING_TO_DO" | "DRY_RUN" | "FAILED";

/** A report row that was not synced, and why. Stored in camsSyncUnsynced and listed in the warning email. */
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
  lastCreatedDate: string | null;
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

  /** Checks once per table that it exists and every configured column has a usable type; reads the size limits. */
  async describe(client: Client, config: SourceDbConfig, schema: string, table: string, fields: FieldSpec[]): Promise<TableInfo> {
    const key = `${SourceConnections.key(config)}|${schema}|${table}`;
    const cached = this.tableInfo.get(key);
    if (cached) return cached;

    const res = await client.query(COLUMN_INFO_SQL, [schema, table, fields.map((f) => f.name)]);
    const where = `${config.database}.${schema}.${table}`;
    let info: TableInfo;
    if (res.rows.length === 0) {
      info = { ok: false, reason: `${where}: table not found (or no access)` };
    } else {
      const byName = new Map<string, any>(res.rows.map((r: any) => [r.column_name, r]));
      const problems: string[] = [];
      const maxLengths: MaxLengths = {};
      const numericLimits: NumericLimits = {};
      const casts: Record<string, string | null> = {};
      for (const field of fields) {
        const col = byName.get(field.name);
        if (!col) problems.push(`${field.name} missing`);
        else if (!isCompatibleType(field.kind, col.data_type)) problems.push(`${field.name} is ${col.data_type}`);
        else {
          maxLengths[field.name] = col.character_maximum_length ?? null;
          casts[field.name] = castFor(field.kind, col);
          if (field.kind === "numeric" && col.numeric_precision != null) {
            numericLimits[field.name] = { precision: col.numeric_precision, scale: col.numeric_scale ?? 0 };
          }
        }
      }
      info = problems.length ? { ok: false, reason: `${where}: ${problems.join(", ")}` } : { ok: true, maxLengths, numericLimits, casts };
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

  // HTTP handlers, same shape as the other cron endpoints.
  // The validate() middleware checks the body but does not replace it, so values are converted here.
  trigger = async (req: any, res: any) => {
    try {
      const body = req.body || {};
      const params: TriggerParams = { ...this.commonParams(body), job: "SETTLEMENT", backfill: body.backfill === true || body.backfill === "true" };
      const from = body.from_created_date;
      const to = body.to_created_date;
      if (from || to) {
        if (!isIsoDay(String(from)) || !isIsoDay(String(to)) || String(from) > String(to)) {
          return res.status(400).json({
            success: false,
            message: "Send both from_created_date and to_created_date as YYYY-MM-DD, with from not after to",
          });
        }
        if (params.force || params.backfill || body.windowDays) {
          return res.status(400).json({ success: false, message: "A date range cannot be combined with force, backfill or windowDays" });
        }
        params.fromCreatedDate = String(from);
        params.toCreatedDate = String(to);
        // saved before anything else, so the request is not lost if another sync is busy or the app restarts
        if (!params.dryRun) params.runId = await this.saveCustomRun(String(from), String(to));
      }

      const result = this.start(params);
      if (!result.accepted && !params.runId) {
        return res.status(409).json({ success: false, message: result.reason });
      }
      return res.status(200).json({
        success: true,
        runId: params.runId,
        message: !result.accepted
          ? "Saved. A sync is busy; a later trigger will run it"
          : result.queued
          ? "CAMS settlement sync queued behind the running sync"
          : "CAMS settlement sync started",
      });
    } catch (error: any) {
      logger.error(`[camsSettlementSync] route handler: ${error?.message}`);
      return res.status(500).json({ success: false, message: "Failed to start CAMS settlement sync" });
    }
  };

  missedRecordSync = async (req: any, res: any) => {
    try {
      const result = this.start({ ...this.commonParams(req.body || {}), job: "MISSED" });
      if (!result.accepted) return res.status(409).json({ success: false, message: result.reason });
      return res.status(200).json({ success: true, message: result.queued ? "missedRecordSync queued" : "missedRecordSync started" });
    } catch (error: any) {
      logger.error(`[camsSettlementSync] missedRecordSync handler: ${error?.message}`);
      return res.status(500).json({ success: false, message: "Failed to start missedRecordSync" });
    }
  };

  private commonParams(body: any): TriggerParams {
    const asBool = (v: any) => v === true || v === "true";
    const asInt = (v: any) => (v === undefined || v === null || v === "" ? undefined : Number(v));
    return { force: asBool(body.force), dryRun: asBool(body.dryRun), windowDays: asInt(body.windowDays), maxBatches: asInt(body.maxBatches) };
  }

  /** Creates (or finds the unfinished) CUSTOM run for a date range and returns its runId. */
  private async saveCustomRun(from: string, to: string): Promise<string> {
    const sql = buildControlSql(readSettings().controlSchema, parseSettlementFields(process.env.CAMS_SYNC_FIELDS));
    const w = computeCustomWindow(new Date(), from, to);
    const control = this.newControlClient();
    control.on("error", () => undefined);
    try {
      await control.connect();
      const open = (await control.query(sql.findOpenCustomRun, [w.windowStart, w.windowEnd])).rows[0];
      if (open) return open.runId;
      return (await control.query(sql.openRun, ["CUSTOM", w.runDate, w.windowStart, w.windowEnd])).rows[0].runId;
    } finally {
      await control.end().catch(() => undefined);
    }
  }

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
      lastCreatedDate: null,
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

    let sql!: ReturnType<typeof buildControlSql>;
    let fields: FieldSpec[] = [];
    let logId: string | null = null;
    let lockHeld = false;

    try {
      // inside the try: a missing or wrong CAMS_SYNC_FIELDS is reported by the failure email
      fields = parseSettlementFields(process.env.CAMS_SYNC_FIELDS);
      sql = buildControlSql(settings.controlSchema, fields);
      await control.connect();

      // ---- cheap checks first: ticks with nothing to do leave no trace ----
      const job: Job = params.job || "SETTLEMENT";
      if (!dryRun) {
        if (!params.runId && !(await this.hasWork(control, sql, params, settings))) return;
        if (!(await this.isEnabled(job))) {
          await this.logSkippedOnce(control, sql, "SKIPPED_DISABLED", `Switched off in cronPrivileges (${PRIVILEGE_NAMES[job]})`);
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
      const run = await this.pickRun(control, sql, params, settings, summary);
      if (!run) {
        await this.finishLog(control, sql, startedLogId, null, "NOTHING_TO_DO", summary.warnings[0] || "Nothing to do", summary);
        return;
      }
      summary.runType = run.runType;
      summary.runId = dryRun ? null : run.runId;

      const ctx = { control, sql, sources, run, fields, params, settings, summary, isControlDead: () => controlDead };
      if (run.runType === "MISSED") await this.processMissedRun(ctx);
      else await this.processRun(ctx);

      const c = summary.counters;
      const label = dryRun
        ? "DRY RUN, nothing written"
        : summary.stopReason === "COMPLETED"
        ? "COMPLETED"
        : `PAUSED (${summary.stopReason})`;
      const position = run.runType === "MISSED" ? "" : `${summary.lastCreatedDate} / `;
      const progress = summary.stopReason !== "COMPLETED" ? `, at ${position}${summary.lastRef}` : "";
      const message =
        `${label}: ${run.runType} run ${dryRun ? "(simulated)" : summary.runId} ${summary.resumed ? "resumed" : "new"}: ` +
        `scanned ${fmt(c.scanned)}, ${dryRun ? "would change" : "changed"} ${fmt(c.changed)}, ` +
        `${run.runType === "MISSED" ? "no report row" : "missing in CAMS"} ${fmt(c.missing)}, ` +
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
      await this.finishLog(control, sql, startedLogId, dryRun ? null : run.runId, result, message, summary);

      if (!dryRun && summary.stopReason === "COMPLETED") {
        await this.emailWarnings(control, sql, summary);
        // queued behind this trigger. If it is lost (queue full, restart) the missedRecordSync timer finds it still due.
        if (run.runType === "WEEKLY") this.start({ job: "MISSED" });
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

  /** Cheap check for timer ticks: is there anything to resume or open? */
  private async hasWork(control: Client, sql: ReturnType<typeof buildControlSql>, params: TriggerParams, settings: Settings): Promise<boolean> {
    const has = async (query: string, args: any[] = []) => (await control.query(query, args)).rows.length > 0;
    if (params.job === "MISSED") {
      return params.force === true || (await has(sql.getOpenRunOfType, ["MISSED"])) || (await has(sql.missedRunDue));
    }
    if (params.force === true || params.backfill === true) return true;
    if ((await has(sql.getOpenRun)) || !(await has(sql.backfillExists))) return true;
    const due = lastScheduledRunDate(new Date(), settings.runDay, settings.runHour);
    return !(await has(sql.runExistsSince, [due])) || (await has(sql.getOpenRunOfType, ["CUSTOM"]));
  }

  /**
   * Decides which run this trigger works on (called while holding the lock).
   *   Date range given  -> that CUSTOM run.
   *   missedRecordSync  -> the open MISSED run, otherwise a new one (after a WEEKLY run completes, or force).
   *   Otherwise         -> the open BACKFILL / WEEKLY run; else the one that is due; else an unfinished CUSTOM run.
   * A dry run never writes: it simulates the same run from the start.
   */
  private async pickRun(
    control: Client,
    sql: ReturnType<typeof buildControlSql>,
    params: TriggerParams,
    settings: Settings,
    summary: TriggerSummary
  ): Promise<RunRow | null> {
    const dryRun = params.dryRun === true;
    const now = new Date();
    const first = async (query: string, args: any[] = []): Promise<RunRow | undefined> => (await control.query(query, args)).rows[0];
    const fresh = { lastCreatedDate: null, lastCamspayRefNo: null, lastSourceTable: null };
    const resume = async (run: RunRow): Promise<RunRow> => {
      if (dryRun) return { ...run, ...fresh }; // sample from the start
      summary.resumed = Number((run as any).batches) > 0;
      await control.query(sql.touchTrigger, [run.runId]);
      return run;
    };
    const open = async (runType: RunType, w: { runDate: string; windowStart: string; windowEnd: string }): Promise<RunRow | null> => {
      if (dryRun) return { runId: "0", runType, ...w, ...fresh };
      const created = await first(sql.openRun, [runType, w.runDate, w.windowStart, w.windowEnd]);
      if (!created) {
        summary.warnings.push(`A ${runType} run for ${w.runDate} already exists`);
        return null;
      }
      return resume(created);
    };

    if (params.fromCreatedDate && params.toCreatedDate) {
      if (!params.runId) return open("CUSTOM", computeCustomWindow(now, params.fromCreatedDate, params.toCreatedDate));
      const saved = await first(sql.getRunById, [params.runId]);
      if (saved && saved.status === "OPEN") return resume(saved);
      summary.warnings.push(`CUSTOM run ${params.runId} is already completed`);
      return null;
    }

    if (params.job === "MISSED") {
      const pending = await first(sql.getOpenRunOfType, ["MISSED"]);
      if (pending) return resume(pending);
      if (params.force !== true && !dryRun && !(await first(sql.missedRunDue))) {
        summary.warnings.push("No weekly run is waiting for its missedRecordSync");
        return null;
      }
      return open("MISSED", computeWindow(now, settings.missedDays));
    }

    const scheduled = await first(sql.getOpenRun);
    if (scheduled) return resume(scheduled);

    if (params.backfill === true || !(await first(sql.backfillExists))) {
      return open("BACKFILL", computeBackfillWindow(now, settings.backfillMonths));
    }
    let runDate = istDate(now);
    let due = params.force === true || dryRun;
    if (!due) {
      runDate = lastScheduledRunDate(now, settings.runDay, settings.runHour);
      due = !(await first(sql.runExistsSince, [runDate]));
    }
    if (due) return open("WEEKLY", computeWindow(now, params.windowDays || settings.windowDays, runDate));

    const custom = await first(sql.getOpenRunOfType, ["CUSTOM"]);
    if (custom) return resume(custom);
    summary.warnings.push("No open run, and no weekly run is due");
    return null;
  }

  // -------------------------------------------------------------------------
  private async processRun(ctx: {
    control: Client;
    sql: ReturnType<typeof buildControlSql>;
    sources: SourceConnections;
    run: RunRow;
    fields: FieldSpec[];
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
    const configs = this.sourceConfigs();

    let cursorDate = run.lastCreatedDate;
    let cursorRef = run.lastCamspayRefNo;
    summary.lastRef = cursorRef;
    summary.lastCreatedDate = cursorDate;

    for (;;) {
      if (ctx.isControlDead()) throw new Error("Control connection lost (the advisory lock is gone); stopping");
      const stop = await this.stopReason(dryRun, summary, deadline, maxBatches, "SETTLEMENT");
      if (stop) {
        summary.stopReason = stop;
        return;
      }

      const rows = await this.fetchPage(control, sql, run, cursorDate, cursorRef, settings.batchSize);

      if (rows.length === 0) {
        if (!dryRun) await control.query(sql.closeRun, [run.runId]);
        summary.stopReason = "COMPLETED";
        return;
      }

      const { counters, unsynced } = await this.processBatchWithRetry({ ...ctx, configs }, rows);

      const last = rows[rows.length - 1];
      cursorDate = last.createdDateText;
      cursorRef = last.camspay_ref_no;
      summary.lastRef = cursorRef;
      summary.lastCreatedDate = cursorDate;
      if (!dryRun) {
        // before the cursor: a crash in between only means the batch is redone (inserts are idempotent)
        await this.recordUnsynced(control, sql, run.runId, unsynced);
        await control.query(sql.saveCursor, [
          run.runId,
          cursorDate,
          cursorRef,
          counters.scanned,
          counters.changed,
          counters.missing,
          counters.invalid,
          counters.unmapped,
          counters.skippedTable,
          null,
        ]);
      }
      addCounters(summary.counters, counters);
      summary.batches += 1;
      logger.info(
        `[camsSettlementSync] ${run.runType} ${dryRun ? "dry" : run.runId} batch ${summary.batches}: ${rows.length} rows, ` +
          `${counters.changed} ${dryRun ? "would change" : "changed"}, cursor ${cursorDate} / ${cursorRef}`
      );
    }
  }

  /**
   * Keyset page over the report inside the run's created_date window, in (camspay_ref_no, created_date)
   * order, which is the report's existing index: never OFFSET, never more than one batch in memory.
   */
  private async fetchPage(
    control: Client,
    sql: ReturnType<typeof buildControlSql>,
    run: RunRow,
    cursorDate: string | null,
    cursorRef: string | null,
    limit: number
  ): Promise<ReportRowFull[]> {
    const res =
      cursorDate === null || cursorRef === null
        ? await control.query(sql.pageFirst, [run.windowStart, run.windowEnd, limit])
        : await control.query(sql.pageNext, [run.windowStart, run.windowEnd, cursorRef, cursorDate, limit]);
    return res.rows;
  }

  /** A batch that fails (lock timeout on a CAMS row, deadlock, dropped connection) is retried; redoing it is safe. */
  private processBatchWithRetry(ctx: any, rows: ReportRowFull[]): Promise<BatchResult> {
    return this.withBatchRetry(ctx, () => this.processBatch(ctx, rows));
  }

  private async withBatchRetry<T>(ctx: any, work: () => Promise<T>): Promise<T> {
    const attempts = ctx.settings.batchRetries + 1;
    for (let attempt = 1; ; attempt++) {
      try {
        return await work();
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
    const addUnsynced = this.unsyncedAdder(unsynced);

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
          this.warnOnce(ctx.summary, "report rows with no database_name, schema_name and table_name are not synced (see camsSyncUnsynced)");
        } else if (missingParts.length > 0) {
          addUnsynced(groupRows, "INCOMPLETE_LOCATION", database, schema, table, `report row is missing ${missingParts.join(", ")}`);
          this.warnOnce(ctx.summary, `report rows missing ${missingParts.join(", ")}: ${database}.${schema}.${table}`);
        } else {
          addUnsynced(groupRows, "NO_CONFIG_OR_NOT_MONTH_TABLE", database, schema, table, "no matching rawDataConfig entry, or not a month table (<name>_MMYYYY)");
          this.warnOnce(ctx.summary, `source table not usable (no matching rawDataConfig, or not a month table): ${database}.${schema}.${table}`);
        }
        continue;
      }

      await this.syncTable(ctx, config, database, schema, table, groupRows, counters, unsynced);
    }
    return { counters, unsynced };
  }

  /** Normalises the report rows of one CAMS table and applies them. Adds to counters and unsynced. */
  private async syncTable(
    ctx: any,
    config: SourceDbConfig,
    database: string,
    schema: string,
    table: string,
    groupRows: ReportRowFull[],
    counters: Counters,
    unsynced: UnsyncedRow[]
  ): Promise<void> {
    const addUnsynced = this.unsyncedAdder(unsynced);
      const client = await ctx.sources.get(config);
      const info: TableInfo = await ctx.sources.describe(client, config, schema, table, ctx.fields);
      if (!info.ok) {
        counters.skippedTable += groupRows.length;
        addUnsynced(groupRows, "TABLE_SKIPPED", database, schema, table, info.reason);
        this.warnOnce(ctx.summary, `table skipped, ${info.reason}`);
        return;
      }
      const perRow: NormalisedRow[] = groupRows.map((r) => normaliseRow(r, ctx.fields, info.maxLengths, info.numericLimits));
      for (const n of perRow) {
        if (n.invalidFields.length) {
          counters.invalid += 1;
          addUnsynced([n.ref], "INVALID_VALUE", database, schema, table, `invalid ${n.invalidFields.join("/")}, that field not synced (others were)`);
          this.warnOnce(ctx.summary, `invalid ${n.invalidFields.join("/")} for ${n.ref} (${table})`);
        }
      }

      // the report is unique on (camspay_ref_no, created_date), so a ref can have several rows: apply it once
      const result = await this.applyGroup(ctx, config, database, schema, table, client, mergeByRef(perRow), info.casts);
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

  private unsyncedAdder(unsynced: UnsyncedRow[]) {
    return (list: { camspay_ref_no: string }[] | string[], reason: string, d: string, sc: string, t: string, detail: string) =>
      (list as any[]).forEach((r) => unsynced.push({ ref: typeof r === "string" ? r : r.camspay_ref_no, reason, database: d, schema: sc, table: t, detail }));
  }

  // -------------------------------------------------------------------------
  // missedRecordSync
  // -------------------------------------------------------------------------
  /**
   * Goes through the CAMS month tables of the run's window, picks the rows created in that window where all settlement columns are NULL
   * and fills them from the report. The cursor is (lastSourceTable, lastCamspayRefNo).
   */
  private async processMissedRun(ctx: any): Promise<void> {
    const { control, sql, run, params, settings, summary } = ctx;
    const dryRun = params.dryRun === true;
    const maxBatches = params.maxBatches && params.maxBatches > 0 ? params.maxBatches : Infinity;
    const deadline = !dryRun && settings.timeBudgetMs > 0 ? Date.now() + settings.timeBudgetMs : Infinity;

    // every month table of the window, in a fixed order so a stopped run continues where it was
    const tables = new Map<string, { config: SourceDbConfig; table: string }>();
    for (const config of this.sourceConfigs()) {
      const client = await ctx.sources.get(config);
      for (const { name } of (await client.query(MONTH_TABLES_SQL, [config.schema, config.table])).rows) {
        if (isMonthTableInWindow(name, run.windowStart, run.windowEnd)) {
          tables.set(`${config.database}.${config.schema}.${name}`, { config, table: name });
        }
      }
    }
    if (!tables.size) throw new Error("missedRecordSync found no CAMS month table; check rawDataConfig");

    const resumeAt: string = run.lastSourceTable || "";
    for (const key of [...tables.keys()].sort()) {
      if (key < resumeAt) continue;
      const { config, table } = tables.get(key)!;
      const { database, schema } = config;
      let cursorRef: string = key === resumeAt ? run.lastCamspayRefNo || "" : "";

      const client = await ctx.sources.get(config);
      const info: TableInfo = await ctx.sources.describe(client, config, schema, table, ctx.fields);
      if (!info.ok) {
        this.warnOnce(summary, `table skipped, ${info.reason}`);
        continue;
      }

      for (;;) {
        if (ctx.isControlDead()) throw new Error("Control connection lost (the advisory lock is gone); stopping");
        const stop = await this.stopReason(dryRun, summary, deadline, maxBatches, "MISSED");
        if (stop) {
          summary.stopReason = stop;
          return;
        }

        const batch = await this.withBatchRetry(ctx, () => this.processMissedPage(ctx, config, table, cursorRef));
        if (!batch) break; // this table is done
        cursorRef = batch.lastRef;
        summary.lastRef = `${key} / ${cursorRef}`;
        const c = batch.counters;
        if (!dryRun) {
          await this.recordUnsynced(control, sql, run.runId, batch.unsynced);
          await control.query(sql.saveCursor, [
            run.runId, null, cursorRef, c.scanned, c.changed, c.missing, c.invalid, c.unmapped, c.skippedTable, key,
          ]);
        }
        addCounters(summary.counters, c);
        summary.batches += 1;
        logger.info(`[camsSettlementSync] MISSED ${dryRun ? "dry" : run.runId} ${database}.${schema}.${table}: ${c.scanned} empty rows, ${c.changed} filled`);
      }
    }
    if (!dryRun) await control.query(sql.closeRun, [run.runId]);
    summary.stopReason = "COMPLETED";
  }

  /** One page of all-NULL CAMS rows after cursorRef. Returns null when the table has no more. */
  private async processMissedPage(
    ctx: any,
    config: SourceDbConfig,
    table: string,
    cursorRef: string
  ): Promise<(BatchResult & { lastRef: string }) | null> {
    const { database, schema } = config;
    const client = await ctx.sources.get(config);
    const found = await client.query(buildMissedRefsSql(schema, table, ctx.fields), [cursorRef, ctx.settings.batchSize, ctx.run.windowStart, ctx.run.windowEnd]);
    if (!found.rows.length) return null;

    const refs: string[] = Array.from(new Set<string>(found.rows.map((r: any) => r.ref)));
    const report: any[] = (await ctx.control.query(ctx.sql.reportByRefs, [refs])).rows;
    // a report row without a location is used (the ref was found here); one that names another table is not
    const elsewhere = (value: unknown, expected: string) => String(value ?? "").trim() !== "" && String(value).trim() !== expected;
    const usable = report.filter(
      (r) => !elsewhere(r.database_name, database) && !elsewhere(r.schema_name, schema) && !elsewhere(r.table_name, table)
    );

    const counters = zeroCounters();
    counters.scanned = found.rows.length;
    counters.missing = refs.length - new Set(report.map((r) => r.camspay_ref_no)).size; // no report row yet: nothing to copy
    const unsynced: UnsyncedRow[] = [];
    if (usable.length) await this.syncTable(ctx, config, database, schema, table, usable, counters, unsynced);
    return { counters, unsynced, lastRef: found.rows[found.rows.length - 1].ref };
  }

  private sourceConfigs(): SourceDbConfig[] {
    // Target CAMS databases: the same rawDataConfig the other jobs use (live camspay in prod).
    // CAMS_SYNC_RAW_CONFIG is an optional override with the same shape, so a local test can point the
    // sync at local copies without touching rawDataConfig; leave it unset in production.
    return JSON.parse(process.env.CAMS_SYNC_RAW_CONFIG || process.env.rawDataConfig || "[]");
  }

  private async stopReason(
    dryRun: boolean,
    summary: TriggerSummary,
    deadline: number,
    maxBatches: number,
    job: Job
  ): Promise<string | null> {
    if (Date.now() >= deadline) return "TIME_BUDGET";
    if (summary.batches >= maxBatches) return "BATCH_LIMIT";
    if (!dryRun && !(await this.isEnabled(job))) return "SWITCHED_OFF";
    return null;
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
    const fields: FieldSpec[] = ctx.fields;
    const fieldNames = fields.map((f) => f.name);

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
      const valueArrays = fields.map((f) => rows.map((r) => r.values[f.name]));

      const found = await client.query(buildFoundRefsSql(schema, table), [refs]);
      const foundSet = new Set<string>(found.rows.map((r: any) => r.ref));
      const missing = refs.filter((r) => !foundSet.has(r));

      const cand = await client.query(buildCandidatesSql(schema, table, fields, !dryRun, casts), [refs, ...valueArrays]);
      const candRows: any[] = cand.rows;
      let changed = candRows.length;

      if (candRows.length > 0 && !dryRun) {
        const h = { refs: [] as string[], fields: [] as string[], oldV: [] as (string | null)[], newV: [] as (string | null)[] };
        for (const row of candRows) {
          for (const name of fieldNames) {
            if (row[`c_${name}`]) {
              h.refs.push(row.ref);
              h.fields.push(name);
              h.oldV.push(row[`o_${name}`]);
              h.newV.push(row[`n_${name}`]);
            }
          }
        }
        await ctx.control.query(ctx.sql.insertHistory, [ctx.run.runId, database, schema, table, h.refs, h.fields, h.oldV, h.newV]);

        const upd = await client.query(buildUpdateSql(schema, table, fields), [
          candRows.map((r) => r.ref),
          ...fieldNames.map((name) => candRows.map((r) => r[`n_${name}`])),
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
  private async isEnabled(job: Job): Promise<boolean> {
    const row: any = await cronPrivileges.findOne({
      attributes: ["id", "isActive"],
      where: { cronJobName: PRIVILEGE_NAMES[job], deletedAt: null },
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
   * (all triggers that worked on it), read back from camsSyncUnsynced. The CSV holds at most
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
        `The full list is in the table ${process.env.CAMS_SYNC_CONTROL_SCHEMA || "reportschema"}."camsSyncUnsynced" (filter on "runId" = ${summary.runId}).`;

      await sendSuccessEmailWithCSV(
        sample.map((r) => ({
          camspayRefNo: r.camspayRefNo,
          reason: r.reason,
          databaseName: r.databaseName,
          schemaName: r.schemaName,
          tableName: r.tableName,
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
