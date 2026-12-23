/**
 * SQL for the CAMS settlement sync.
 *
 * Every statement is generated from SETTLEMENT_FIELDS so the seven fields can
 * never drift apart between the compare, the update and the history.
 * Schema and table names are never taken from user input: they are checked
 * with isSafeIdentifier() and quoted by quoteIdent().
 */
import { FieldKind, SETTLEMENT_FIELDS, isSafeIdentifier, quoteIdent } from "./camsSettlementSyncHelpers";

const PG_ARRAY: Record<FieldKind, string> = {
  text: "text[]",
  timestamp: "timestamp[]",
  numeric: "numeric[]",
};

const FIELD_NAMES = SETTLEMENT_FIELDS.map((f) => f.name);

/** $1 = refs (text[]), $2..$8 = the seven fields in SETTLEMENT_FIELDS order */
const UNNEST_ARGS = ["$1::text[]"]
  .concat(SETTLEMENT_FIELDS.map((f, i) => `$${i + 2}::${PG_ARRAY[f.kind]}`))
  .join(", ");
const UNNEST_ALIAS = ["ref"].concat(FIELD_NAMES).join(", ");

const qualified = (schema: string, table: string) => `${quoteIdent(schema)}.${quoteIdent(table)}`;

/**
 * Step A, on the CAMS database inside the open transaction.
 * Returns only rows where at least one field would really change:
 *   new value = COALESCE(report value, CAMS value)   -> a blank never clears CAMS
 *   row selected only if (CAMS values) IS DISTINCT FROM (new values)   -> matching rows are untouched
 * Per field it returns c_<f> (changed?), o_<f> (old, text) and n_<f> (new, text).
 * With lockRows the matched rows are locked (FOR UPDATE) until commit; the
 * dry run passes false so it never blocks anyone.
 */
export const buildCandidatesSql = (
  schema: string,
  table: string,
  lockRows: boolean,
  casts: Record<string, string | null> = {}
): string => {
  const tbl = qualified(schema, table);
  // new values are rounded to the CAMS column's own precision first (see castFor), so "equal" means equal
  const castOf = (f: string) => {
    const c = casts[f];
    if (c && !/^(timestamp\(\d\)|numeric\(\d+,\d+\))$/.test(c)) throw new Error(`Unsafe cast for ${f}: ${c}`);
    return c ? `i.${f}::${c} AS ${f}` : `i.${f}`;
  };
  const nSelect = ["i.ref"].concat(FIELD_NAMES.map(castOf)).join(", ");
  const perField = FIELD_NAMES.map(
    (f) =>
      `  (t.${f} IS DISTINCT FROM COALESCE(n.${f}, t.${f})) AS c_${f},\n` +
      `  t.${f}::text AS o_${f},\n` +
      `  COALESCE(n.${f}, t.${f})::text AS n_${f}`
  ).join(",\n");
  const oldRow = FIELD_NAMES.map((f) => `t.${f}`).join(", ");
  const newRow = FIELD_NAMES.map((f) => `COALESCE(n.${f}, t.${f})`).join(", ");

  return `
WITH n AS (
  SELECT ${nSelect} FROM unnest(${UNNEST_ARGS}) AS i(${UNNEST_ALIAS})
)
SELECT t.camspay_ref_no AS ref,
${perField}
FROM ${tbl} t
JOIN n ON n.ref = t.camspay_ref_no
WHERE (${oldRow}) IS DISTINCT FROM (${newRow})
ORDER BY t.camspay_ref_no
${lockRows ? "FOR UPDATE OF t" : ""}`;
};

/** How many DISTINCT refs of the batch exist in the CAMS table (the rest are "missing"). */
export const buildFoundCountSql = (schema: string, table: string): string =>
  `SELECT count(DISTINCT t.camspay_ref_no)::int AS found FROM ${qualified(schema, table)} t WHERE t.camspay_ref_no = ANY($1::text[])`;

/** The DISTINCT refs of the batch that exist in the CAMS table (the others are "not found in CAMS"). */
export const buildFoundRefsSql = (schema: string, table: string): string =>
  `SELECT DISTINCT t.camspay_ref_no AS ref FROM ${qualified(schema, table)} t WHERE t.camspay_ref_no = ANY($1::text[])`;

/**
 * Refs of the batch that appear on MORE THAN ONE row of the CAMS table. camspay_ref_no is only unique together
 * with partition_date on the upi table, so this can happen. Such refs are left alone and reported: updating
 * "the" row for them would be a guess.
 */
export const buildDuplicateRefsSql = (schema: string, table: string): string =>
  `SELECT t.camspay_ref_no AS ref FROM ${qualified(schema, table)} t
WHERE t.camspay_ref_no = ANY($1::text[])
GROUP BY t.camspay_ref_no HAVING count(*) > 1`;

/**
 * Step C, on the CAMS database, same transaction as step A.
 * Same parameter layout as step A, but $2..$8 are the NEW values.
 * Only the seven settlement columns are assigned.
 */
export const buildUpdateSql = (schema: string, table: string): string => {
  const sets = FIELD_NAMES.map((f) => `${f} = c.${f}`).join(", ");
  return `
UPDATE ${qualified(schema, table)} AS t
SET ${sets}
FROM unnest(${UNNEST_ARGS}) AS c(${UNNEST_ALIAS})
WHERE t.camspay_ref_no = c.ref`;
};

/** Column list for the information_schema check of a CAMS table. */
export const COLUMN_INFO_SQL = `
SELECT column_name, data_type, character_maximum_length, datetime_precision, numeric_precision, numeric_scale
FROM information_schema.columns
WHERE table_schema = $1 AND table_name = $2
  AND column_name = ANY($3::text[])`;

// ---------------------------------------------------------------------------
// Tracker + report (the report database)
// ---------------------------------------------------------------------------

export const buildControlSql = (controlSchema: string) => {
  if (!isSafeIdentifier(controlSchema)) throw new Error(`Unsafe control schema: ${controlSchema}`);
  const run = `${quoteIdent(controlSchema)}.cams_sync_run`;
  const hist = `${quoteIdent(controlSchema)}.cams_sync_history`;
  const log = `${quoteIdent(controlSchema)}.cams_sync_cron_log`;
  const unsynced = `${quoteIdent(controlSchema)}.cams_sync_unsynced`;

  // Timestamps come back as text so the window and cursor round-trip exactly
  // (node-pg would turn a timestamp into a Date in the process time zone).
  const RUN_COLUMNS = `run_id, run_type, run_date::text AS run_date,
  window_start::text AS window_start, window_end::text AS window_end, end_camspay_ref_no,
  status, last_created_date, last_camspay_ref_no,
  rows_scanned, rows_changed, rows_missing, rows_invalid, rows_unmapped, rows_skipped_table,
  batches, triggers`;

  const REPORT_COLUMNS = `
  camspay_ref_no,
  created_date::text AS created_date_text,
  database_name, schema_name, table_name,
  settlement_status, settlement_date, payout_status, payout_ref_no,
  net_settlement_amount::text AS net_settlement_amount,
  settled_date::text AS settled_date,
  funding_mode`;

  const REPORT = `reportschema."reportTransactionsNonDirect"`;

  return {
    // ----- report paging: always by camspay_ref_no (unique, already indexed). No new index needed. -----

    /** BACKFILL first page. $1 end_camspay_ref_no, $2 limit */
    backfillFirst: `
SELECT ${REPORT_COLUMNS} FROM ${REPORT}
WHERE camspay_ref_no <= $1
ORDER BY camspay_ref_no
LIMIT $2`,

    /** BACKFILL next page. $1 last ref, $2 end_camspay_ref_no, $3 limit */
    backfillNext: `
SELECT ${REPORT_COLUMNS} FROM ${REPORT}
WHERE camspay_ref_no > $1 AND camspay_ref_no <= $2
ORDER BY camspay_ref_no
LIMIT $3`,

    /**
     * WEEKLY first page. $1 window_start, $2 window_end, $3 limit.
     * Walks the existing (camspay_ref_no, created_date) index in order and filters created_date inside it.
     */
    weeklyFirst: `
SELECT ${REPORT_COLUMNS} FROM ${REPORT}
WHERE created_date >= $1 AND created_date < $2
ORDER BY camspay_ref_no
LIMIT $3`,

    /** WEEKLY next page. $1 window_start, $2 window_end, $3 last ref, $4 limit */
    weeklyNext: `
SELECT ${REPORT_COLUMNS} FROM ${REPORT}
WHERE created_date >= $1 AND created_date < $2
  AND camspay_ref_no > $3
ORDER BY camspay_ref_no
LIMIT $4`,

    /** Highest camspay_ref_no in the report (uses the unique index). Used as the end point of a BACKFILL. */
    maxRef: `SELECT max(camspay_ref_no) AS max_ref FROM ${REPORT}`,

    // ----- runs -----

    getOpenRun: `SELECT ${RUN_COLUMNS} FROM ${run} WHERE status = 'OPEN' ORDER BY run_id LIMIT 1`,

    /** Has a BACKFILL run ever been created (open or completed)? */
    backfillExists: `SELECT 1 FROM ${run} WHERE run_type = 'BACKFILL' LIMIT 1`,

    /** $1 run_date. Used to stay quiet once this Sunday's WEEKLY run already exists. */
    weeklyExistsForDate: `SELECT 1 FROM ${run} WHERE run_type = 'WEEKLY' AND run_date = $1::date`,

    /** $1 run_date, $2 end_camspay_ref_no. Zero rows = a BACKFILL for that date already exists. */
    openBackfill: `
INSERT INTO ${run} (run_type, run_date, end_camspay_ref_no)
VALUES ('BACKFILL', $1, $2)
ON CONFLICT (run_type, run_date) DO NOTHING
RETURNING ${RUN_COLUMNS}`,

    /** $1 run_date, $2 window_start, $3 window_end. Zero rows = a WEEKLY for that date already exists. */
    openWeekly: `
INSERT INTO ${run} (run_type, run_date, window_start, window_end)
VALUES ('WEEKLY', $1, $2, $3)
ON CONFLICT (run_type, run_date) DO NOTHING
RETURNING ${RUN_COLUMNS}`,

    touchTrigger: `UPDATE ${run} SET triggers = triggers + 1, updated_at = now() WHERE run_id = $1`,

    /** $1 run_id, $2 last_created_date, $3 last_ref, $4 scanned, $5 changed, $6 missing, $7 invalid, $8 unmapped, $9 skipped_table */
    saveCursor: `
UPDATE ${run}
SET last_created_date = $2, last_camspay_ref_no = $3,
    rows_scanned = rows_scanned + $4, rows_changed = rows_changed + $5,
    rows_missing = rows_missing + $6, rows_invalid = rows_invalid + $7,
    rows_unmapped = rows_unmapped + $8, rows_skipped_table = rows_skipped_table + $9,
    batches = batches + 1, updated_at = now()
WHERE run_id = $1 AND status = 'OPEN'`,

    /** rows_changed is recomputed from history, so it is exact even if a batch was redone after a crash. */
    closeRun: `
UPDATE ${run}
SET status = 'COMPLETED', closed_at = now(), updated_at = now(),
    rows_changed = (
      SELECT count(DISTINCT (source_database, source_table, camspay_ref_no))
      FROM ${hist} WHERE run_id = $1)
WHERE run_id = $1 AND status = 'OPEN'
RETURNING ${RUN_COLUMNS}`,

    // ----- history -----

    /**
     * $1 run_id, $2 source_database, $3 source_schema, $4 source_table,
     * $5 refs, $6 field names, $7 old values, $8 new values (parallel text[]).
     * Upsert: if the batch is redone after a crash the row is refreshed with
     * the latest old/new values instead of failing or duplicating.
     */
    insertHistory: `
INSERT INTO ${hist}
  (run_id, source_database, source_schema, source_table, camspay_ref_no, field_name, old_value, new_value)
SELECT $1::bigint, $2, $3, $4, h.ref, h.field, h.ov, h.nv
FROM unnest($5::text[], $6::text[], $7::text[], $8::text[]) AS h(ref, field, ov, nv)
ON CONFLICT ON CONSTRAINT uq_cams_sync_history
DO UPDATE SET old_value = EXCLUDED.old_value, new_value = EXCLUDED.new_value, changed_at = now()`,

    // ----- report rows that could not be synced (listed in the warning email) -----

    /** $1 run_id, $2 refs, $3 reasons, $4 databases, $5 schemas, $6 tables, $7 details. Redone batches add nothing twice. */
    insertUnsynced: `
INSERT INTO ${unsynced} (run_id, camspay_ref_no, reason, database_name, schema_name, table_name, detail)
SELECT $1::bigint, u.ref, u.reason, u.db, u.sch, u.tbl, u.detail
FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[]) AS u(ref, reason, db, sch, tbl, detail)
ON CONFLICT ON CONSTRAINT uq_cams_sync_unsynced DO NOTHING`,

    /** $1 run_id. Counts per reason for the mail text. */
    unsyncedCounts: `SELECT reason, count(*)::bigint AS n FROM ${unsynced} WHERE run_id = $1::bigint GROUP BY reason ORDER BY reason`,

    /** $1 run_id, $2 rows per reason. A capped sample per reason for the CSV attachment. */
    unsyncedSample: `
SELECT camspay_ref_no, reason, database_name, schema_name, table_name, detail
FROM (
  SELECT u.*, row_number() OVER (PARTITION BY reason ORDER BY camspay_ref_no) AS rn
  FROM ${unsynced} u WHERE run_id = $1::bigint
) x
WHERE rn <= $2::int
ORDER BY reason, camspay_ref_no`,

    // ----- cron log (one row per trigger that did real work) -----

    /** $1 details json. Returns the new id. */
    logStart: `INSERT INTO ${log} (details) VALUES ($1::jsonb) RETURNING id`,

    /** $1 id, $2 run_id (or null), $3 result, $4 message, $5 details json */
    logFinish: `
UPDATE ${log}
SET run_id = $2::bigint, ended_at = now(), result = $3, message = $4, details = $5::jsonb
WHERE id = $1::bigint`,

    /** One finished row in a single statement. $1 result, $2 message, $3 details json */
    logOneShot: `
INSERT INTO ${log} (ended_at, result, message, details)
VALUES (now(), $1, $2, $3::jsonb)`,

    /**
     * $1 = our own log id. Called while holding the advisory lock, so any other row still
     * STARTED belongs to a process that died; mark it FAILED instead of leaving it forever.
     */
    logCloseStale: `
UPDATE ${log}
SET result = 'FAILED', ended_at = now(),
    message = 'Process stopped before finishing (found by a later trigger)'
WHERE result = 'STARTED' AND ended_at IS NULL AND id <> $1::bigint`,

    /** Result of the most recent log row; used to write SKIPPED_* once, not every 10 minutes. */
    logLastResult: `SELECT result FROM ${log} ORDER BY id DESC LIMIT 1`,
  };
};
