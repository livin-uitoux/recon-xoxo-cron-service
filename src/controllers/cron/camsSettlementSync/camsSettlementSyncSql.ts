/**
 * SQL for the CAMS settlement sync.
 *
 * Every statement is generated from the configured field list (CAMS_SYNC_FIELDS)
 * so it can never drift apart between the compare, the update and the history.
 * Schema and table names are never taken from user input: they are checked
 * with isSafeIdentifier() and quoted by quoteIdent().
 */
import { FieldKind, FieldSpec, isSafeIdentifier, quoteIdent } from "./camsSettlementSyncHelpers";

const PG_ARRAY: Record<FieldKind, string> = {
  text: "text[]",
  timestamp: "timestamp[]",
  numeric: "numeric[]",
};

/** $1 = refs (text[]), $2.. = the fields, in the configured order */
const unnestArgs = (fields: FieldSpec[]) =>
  ["$1::text[]"].concat(fields.map((f, i) => `$${i + 2}::${PG_ARRAY[f.kind]}`)).join(", ");
const unnestAlias = (fields: FieldSpec[]) => ["ref"].concat(fields.map((f) => quoteIdent(f.name))).join(", ");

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
  fields: FieldSpec[],
  lockRows: boolean,
  casts: Record<string, string | null> = {}
): string => {
  const tbl = qualified(schema, table);
  // new values are rounded to the CAMS column's own precision first (see castFor), so "equal" means equal
  const names = fields.map((f) => f.name);
  const castOf = (f: string) => {
    const c = casts[f];
    if (c && !/^(timestamp\(\d\)|numeric\(\d+,\d+\))$/.test(c)) throw new Error(`Unsafe cast for ${f}: ${c}`);
    return c ? `i.${quoteIdent(f)}::${c} AS ${quoteIdent(f)}` : `i.${quoteIdent(f)}`;
  };
  const nSelect = ["i.ref"].concat(names.map(castOf)).join(", ");
  const perField = names.map((f) => {
    const col = quoteIdent(f);
    return (
      `  (t.${col} IS DISTINCT FROM COALESCE(n.${col}, t.${col})) AS "c_${f}",\n` +
      `  t.${col}::text AS "o_${f}",\n` +
      `  COALESCE(n.${col}, t.${col})::text AS "n_${f}"`
    );
  }).join(",\n");
  const oldRow = names.map((f) => `t.${quoteIdent(f)}`).join(", ");
  const newRow = names.map((f) => `COALESCE(n.${quoteIdent(f)}, t.${quoteIdent(f)})`).join(", ");

  return `
WITH n AS (
  SELECT ${nSelect} FROM unnest(${unnestArgs(fields)}) AS i(${unnestAlias(fields)})
)
SELECT t.camspay_ref_no AS ref,
${perField}
FROM ${tbl} t
JOIN n ON n.ref = t.camspay_ref_no
WHERE ROW(${oldRow}) IS DISTINCT FROM ROW(${newRow})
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
 * Same parameter layout as step A, but the field arrays are the NEW values.
 * Only the configured settlement columns are assigned.
 */
export const buildUpdateSql = (schema: string, table: string, fields: FieldSpec[]): string => {
  const sets = fields.map((f) => `${quoteIdent(f.name)} = c.${quoteIdent(f.name)}`).join(", ");
  return `
UPDATE ${qualified(schema, table)} AS t
SET ${sets}
FROM unnest(${unnestArgs(fields)}) AS c(${unnestAlias(fields)})
WHERE t.camspay_ref_no = c.ref`;
};

/**
 * missedRecordSync: CAMS rows where EVERY configured settlement column is NULL, one page in camspay_ref_no order.
 * $1 last ref ('' for the first page), $2 limit, $3 windowStart, $4 windowEnd (created_date)
 */
export const buildMissedRefsSql = (schema: string, table: string, fields: FieldSpec[]): string =>
  `SELECT t.camspay_ref_no AS ref FROM ${qualified(schema, table)} t
WHERE t.camspay_ref_no > $1 AND t.created_date >= $3 AND t.created_date < $4
  AND ${fields.map((f) => `t.${quoteIdent(f.name)} IS NULL`).join(" AND ")}
ORDER BY t.camspay_ref_no
LIMIT $2`;

/** Tables (and partitions) of a schema named like the base name, or <base>_MMYYYY. $1 schema, $2 base name */
export const MONTH_TABLES_SQL = `
SELECT c.relname AS name
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = $1 AND c.relkind IN ('r', 'p')
  AND (c.relname = $2 OR c.relname ~ ('^' || $2 || '_(0[1-9]|1[0-2])20[0-9]{2}$'))`;

/** Column list for the information_schema check of a CAMS table. */
export const COLUMN_INFO_SQL = `
SELECT column_name, data_type, character_maximum_length, datetime_precision, numeric_precision, numeric_scale
FROM information_schema.columns
WHERE table_schema = $1 AND table_name = $2
  AND column_name = ANY($3::text[])`;

// ---------------------------------------------------------------------------
// Tracker + report (the report database)
// ---------------------------------------------------------------------------

export const buildControlSql = (controlSchema: string, fields: FieldSpec[]) => {
  if (!isSafeIdentifier(controlSchema)) throw new Error(`Unsafe control schema: ${controlSchema}`);
  const run = `${quoteIdent(controlSchema)}.${quoteIdent("camsSyncRun")}`;
  const hist = `${quoteIdent(controlSchema)}.${quoteIdent("camsSyncHistory")}`;
  const log = `${quoteIdent(controlSchema)}.${quoteIdent("camsSyncCronLog")}`;
  const unsynced = `${quoteIdent(controlSchema)}.${quoteIdent("camsSyncUnsynced")}`;

  // Timestamps come back as text so the window and cursor round-trip exactly
  // (node-pg would turn a timestamp into a Date in the process time zone).
  const RUN_COLUMNS = `"runId", "runType", "runDate"::text AS "runDate",
  "windowStart"::text AS "windowStart", "windowEnd"::text AS "windowEnd",
  "status", "lastCreatedDate", "lastCamspayRefNo", "lastSourceTable",
  "rowsScanned", "rowsChanged", "rowsMissing", "rowsInvalid", "rowsUnmapped", "rowsSkippedTable",
  "batches", "triggers"`;

  // report columns keep their own names; the settlement ones are read as text and validated in code
  const REPORT_COLUMNS = `
  camspay_ref_no,
  created_date::text AS "createdDateText",
  database_name, schema_name, table_name,
  ${fields.map((f) => `${quoteIdent(f.name)}::text AS ${quoteIdent(f.name)}`).join(", ")}`;

  const REPORT = `reportschema."reportTransactionsNonDirect"`;

  return {
    // ----- report paging: keyset on (camspay_ref_no, created_date), the report's existing index -----

    /** First page. $1 windowStart, $2 windowEnd, $3 limit */
    pageFirst: `
SELECT ${REPORT_COLUMNS} FROM ${REPORT}
WHERE camspay_ref_no IS NOT NULL AND created_date >= $1 AND created_date < $2
ORDER BY camspay_ref_no, created_date
LIMIT $3`,

    /** Next page. $1 windowStart, $2 windowEnd, $3 last ref, $4 last created_date, $5 limit */
    pageNext: `
SELECT ${REPORT_COLUMNS} FROM ${REPORT}
WHERE (camspay_ref_no, created_date) > ($3, $4)
  AND created_date >= $1 AND created_date < $2
ORDER BY camspay_ref_no, created_date
LIMIT $5`,

    /** missedRecordSync: the report rows of some refs. $1 refs. Uses the existing camspay_ref_no index. */
    reportByRefs: `
SELECT ${REPORT_COLUMNS} FROM ${REPORT}
WHERE camspay_ref_no = ANY($1::text[])
ORDER BY created_date`,

    // ----- runs -----

    /** The open scheduled run (BACKFILL or WEEKLY). */
    getOpenRun: `SELECT ${RUN_COLUMNS} FROM ${run} WHERE "status" = 'OPEN' AND "runType" IN ('BACKFILL', 'WEEKLY') LIMIT 1`,

    /** $1 runType (CUSTOM or MISSED). The oldest open one. */
    getOpenRunOfType: `SELECT ${RUN_COLUMNS} FROM ${run} WHERE "status" = 'OPEN' AND "runType" = $1 ORDER BY "runId" LIMIT 1`,

    getRunById: `SELECT ${RUN_COLUMNS} FROM ${run} WHERE "runId" = $1::bigint`,

    /** $1 windowStart, $2 windowEnd. An unfinished CUSTOM run for the same dates is continued, not duplicated. */
    findOpenCustomRun: `
SELECT ${RUN_COLUMNS} FROM ${run}
WHERE "status" = 'OPEN' AND "runType" = 'CUSTOM' AND "windowStart" = $1::timestamp AND "windowEnd" = $2::timestamp
LIMIT 1`,

    /** Has a BACKFILL run ever been created (open or completed)? */
    backfillExists: `SELECT 1 FROM ${run} WHERE "runType" = 'BACKFILL' LIMIT 1`,

    /** $1 date. A BACKFILL or WEEKLY run on or after the last scheduled Sunday covers it. CUSTOM and MISSED do not. */
    runExistsSince: `SELECT 1 FROM ${run} WHERE "runDate" >= $1::date AND "runType" IN ('BACKFILL', 'WEEKLY') LIMIT 1`,

    /** One row when the latest completed WEEKLY run has no MISSED run started after it. */
    missedRunDue: `
SELECT 1
FROM (SELECT max("closedAt") AS closed FROM ${run} WHERE "runType" = 'WEEKLY' AND "status" = 'COMPLETED') w
WHERE w.closed IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM ${run} WHERE "runType" = 'MISSED' AND "startedAt" >= w.closed)`,

    /** $1 runType, $2 runDate, $3 windowStart, $4 windowEnd. Zero rows = that run already exists. */
    openRun: `
INSERT INTO ${run} ("runType", "runDate", "windowStart", "windowEnd")
VALUES ($1, $2, $3, $4)
ON CONFLICT DO NOTHING
RETURNING ${RUN_COLUMNS}`,

    touchTrigger: `UPDATE ${run} SET "triggers" = "triggers" + 1, "updatedAt" = now() WHERE "runId" = $1`,

    /** $1 runId, $2 lastCreatedDate, $3 lastRef, $4 scanned, $5 changed, $6 missing, $7 invalid, $8 unmapped, $9 skippedTable, $10 lastSourceTable (MISSED) */
    saveCursor: `
UPDATE ${run}
SET "lastCreatedDate" = $2, "lastCamspayRefNo" = $3, "lastSourceTable" = $10,
    "rowsScanned" = "rowsScanned" + $4, "rowsChanged" = "rowsChanged" + $5,
    "rowsMissing" = "rowsMissing" + $6, "rowsInvalid" = "rowsInvalid" + $7,
    "rowsUnmapped" = "rowsUnmapped" + $8, "rowsSkippedTable" = "rowsSkippedTable" + $9,
    "batches" = "batches" + 1, "updatedAt" = now()
WHERE "runId" = $1 AND "status" = 'OPEN'`,

    /** rowsChanged is recomputed from history, so it is exact even if a batch was redone after a crash. */
    closeRun: `
UPDATE ${run}
SET "status" = 'COMPLETED', "closedAt" = now(), "updatedAt" = now(),
    "rowsChanged" = (
      SELECT count(DISTINCT ("sourceDatabase", "sourceTable", "camspayRefNo"))
      FROM ${hist} WHERE "runId" = $1)
WHERE "runId" = $1 AND "status" = 'OPEN'
RETURNING ${RUN_COLUMNS}`,

    // ----- history -----

    /**
     * $1 runId, $2 sourceDatabase, $3 sourceSchema, $4 sourceTable,
     * $5 refs, $6 field names, $7 old values, $8 new values (parallel text[]).
     * Upsert: if the batch is redone after a crash the row is refreshed with
     * the latest old/new values instead of failing or duplicating.
     */
    insertHistory: `
INSERT INTO ${hist}
  ("runId", "sourceDatabase", "sourceSchema", "sourceTable", "camspayRefNo", "fieldName", "oldValue", "newValue")
SELECT $1::bigint, $2, $3, $4, h.ref, h.field, h.ov, h.nv
FROM unnest($5::text[], $6::text[], $7::text[], $8::text[]) AS h(ref, field, ov, nv)
ON CONFLICT ON CONSTRAINT "uqCamsSyncHistory"
DO UPDATE SET "oldValue" = EXCLUDED."oldValue", "newValue" = EXCLUDED."newValue", "changedAt" = now()`,

    // ----- report rows that could not be synced (listed in the warning email) -----

    /** $1 runId, $2 refs, $3 reasons, $4 databases, $5 schemas, $6 tables, $7 details. Redone batches add nothing twice. */
    insertUnsynced: `
INSERT INTO ${unsynced} ("runId", "camspayRefNo", "reason", "databaseName", "schemaName", "tableName", "detail")
SELECT $1::bigint, u.ref, u.reason, u.db, u.sch, u.tbl, u.detail
FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[]) AS u(ref, reason, db, sch, tbl, detail)
ON CONFLICT ON CONSTRAINT "uqCamsSyncUnsynced" DO NOTHING`,

    /** $1 runId. Counts per reason for the mail text. */
    unsyncedCounts: `SELECT "reason", count(*)::bigint AS n FROM ${unsynced} WHERE "runId" = $1::bigint GROUP BY "reason" ORDER BY "reason"`,

    /** $1 runId, $2 rows per reason. A capped sample per reason for the CSV attachment. */
    unsyncedSample: `
SELECT "camspayRefNo", "reason", "databaseName", "schemaName", "tableName", "detail"
FROM (
  SELECT u.*, row_number() OVER (PARTITION BY "reason" ORDER BY "camspayRefNo") AS rn
  FROM ${unsynced} u WHERE "runId" = $1::bigint
) x
WHERE rn <= $2::int
ORDER BY "reason", "camspayRefNo"`,

    // ----- cron log (one row per trigger that did real work) -----

    /** $1 details json. Returns the new id. */
    logStart: `INSERT INTO ${log} ("details") VALUES ($1::jsonb) RETURNING "id"`,

    /** $1 id, $2 runId (or null), $3 result, $4 message, $5 details json */
    logFinish: `
UPDATE ${log}
SET "runId" = $2::bigint, "endedAt" = now(), "result" = $3, "message" = $4, "details" = $5::jsonb
WHERE "id" = $1::bigint`,

    /** One finished row in a single statement. $1 result, $2 message, $3 details json */
    logOneShot: `
INSERT INTO ${log} ("endedAt", "result", "message", "details")
VALUES (now(), $1, $2, $3::jsonb)`,

    /**
     * $1 = our own log id. Called while holding the advisory lock, so any other row still
     * STARTED belongs to a process that died; mark it FAILED instead of leaving it forever.
     */
    logCloseStale: `
UPDATE ${log}
SET "result" = 'FAILED', "endedAt" = now(),
    "message" = 'Process stopped before finishing (found by a later trigger)'
WHERE "result" = 'STARTED' AND "endedAt" IS NULL AND "id" <> $1::bigint`,

    /** Result of the most recent log row; used to write SKIPPED_* once, not every 10 minutes. */
    logLastResult: `SELECT "result" FROM ${log} ORDER BY "id" DESC LIMIT 1`,
  };
};
