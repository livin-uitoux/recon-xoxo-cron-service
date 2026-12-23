/**
 * Pure helpers for the weekly CAMS settlement sync.
 * No database, no framework imports, so they can be unit tested on their own.
 */

// ---------------------------------------------------------------------------
// The seven settlement fields and what the CAMS column must look like
// ---------------------------------------------------------------------------

export type FieldKind = "text" | "timestamp" | "numeric";

export interface FieldSpec {
  name: string;
  kind: FieldKind;
}

/** Order matters: it is the order of the SQL array parameters. */
export const SETTLEMENT_FIELDS: FieldSpec[] = [
  { name: "settlement_status", kind: "text" },
  { name: "settlement_date", kind: "timestamp" }, // report: varchar, CAMS: timestamp
  { name: "payout_status", kind: "text" },
  { name: "payout_ref_no", kind: "text" },
  { name: "net_settlement_amount", kind: "numeric" },
  { name: "settled_date", kind: "timestamp" },
  { name: "funding_mode", kind: "text" },
];

const TEXT_TYPES = ["character varying", "text", "character"];
const TIMESTAMP_TYPES = ["timestamp without time zone"];
const NUMERIC_TYPES = ["numeric"];

export const isCompatibleType = (kind: FieldKind, dataType: string): boolean => {
  if (kind === "text") return TEXT_TYPES.includes(dataType);
  if (kind === "timestamp") return TIMESTAMP_TYPES.includes(dataType);
  return NUMERIC_TYPES.includes(dataType);
};

/**
 * The SQL type to cast a NEW report value to before it is compared with the CAMS value, so that a value
 * the column cannot hold exactly (a timestamp(0) column and a report time with fractions of a second, or
 * a numeric(18,2) column and a report amount with more decimals) is rounded the way an UPDATE would round
 * it. Without this the compare would see "different" on every run, and the row would be rewritten (and
 * logged) every week. Returns null when no cast is needed. Built only from integers read from
 * information_schema, never from text.
 */
export const castFor = (
  kind: FieldKind,
  col: { datetime_precision?: number | null; numeric_precision?: number | null; numeric_scale?: number | null }
): string | null => {
  if (kind === "timestamp") {
    const p = col.datetime_precision;
    return Number.isInteger(p) && (p as number) >= 0 && (p as number) < 6 ? `timestamp(${p})` : null;
  }
  if (kind === "numeric") {
    const p = col.numeric_precision;
    const sc = col.numeric_scale;
    return Number.isInteger(p) && Number.isInteger(sc) && (p as number) > 0 && (sc as number) >= 0 && (sc as number) <= (p as number)
      ? `numeric(${p},${sc})`
      : null;
  }
  return null;
};

// ---------------------------------------------------------------------------
// Blank rule
// ---------------------------------------------------------------------------

/**
 * A blank report value is NULL, an empty string, or whitespace only.
 * Returns null for blank, otherwise the ORIGINAL value (not trimmed), so the
 * CAMS value ends up equal to the report value. A blank never clears CAMS.
 * Numbers: only NULL is blank, so 0 is a real value.
 */
export const nonBlank = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const s = String(value);
  return s.trim() === "" ? null : s;
};

// ---------------------------------------------------------------------------
// settlement_date: report is varchar(50), CAMS is a timestamp
// ---------------------------------------------------------------------------

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?)?$/;
// DD/MM/YYYY or DD-MM-YYYY (day first, as used elsewhere in this codebase)
const DMY_RE = /^(\d{2})[\/-](\d{2})[\/-](\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

const buildTimestamp = (
  y: string,
  mo: string,
  d: string,
  h?: string,
  mi?: string,
  s?: string,
  frac?: string
): string | null => {
  const year = Number(y), month = Number(mo), day = Number(d);
  const hour = h === undefined ? 0 : Number(h);
  const min = mi === undefined ? 0 : Number(mi);
  const sec = s === undefined ? 0 : Number(s);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || min > 59 || sec > 59) return null;
  // reject 31 Feb, 29 Feb in a non-leap year, etc.
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return null;
  }
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const base = `${pad(year, 4)}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(min)}:${pad(sec)}`;
  return frac ? `${base}.${frac}` : base;
};

/**
 * Parses the report's settlement_date text into 'YYYY-MM-DD HH:mm:ss[.ffffff]'
 * (wall clock, no time zone conversion). Returns null if it is not a valid
 * date in one of the accepted formats:
 *   YYYY-MM-DD, YYYY-MM-DD HH:mm[:ss[.f]]  (also with 'T')
 *   DD/MM/YYYY, DD-MM-YYYY, optionally followed by HH:mm[:ss]
 * Anything else (including values with a time zone suffix) is reported as
 * invalid instead of being guessed.
 */
export const parseSettlementDate = (text: string): string | null => {
  const s = text.trim();
  let m = ISO_RE.exec(s);
  if (m) return buildTimestamp(m[1], m[2], m[3], m[4], m[5], m[6], m[7]);
  m = DMY_RE.exec(s);
  if (m) return buildTimestamp(m[3], m[2], m[1], m[4], m[5], m[6]);
  return null;
};

// ---------------------------------------------------------------------------
// Normalising one report row for one CAMS table
// ---------------------------------------------------------------------------

export interface ReportRow {
  camspay_ref_no: string;
  settlement_status: string | null;
  settlement_date: string | null; // varchar on the report
  payout_status: string | null;
  payout_ref_no: string | null;
  net_settlement_amount: string | null; // selected as ::text
  settled_date: string | null; // selected as ::text
  funding_mode: string | null;
}

export type NormalisedValues = Record<string, string | null>;

export interface NormalisedRow {
  ref: string;
  values: NormalisedValues; // null = nothing to copy for that field
  invalidFields: string[];
}

/** column name -> max length of the CAMS varchar column (absent = unlimited) */
export type MaxLengths = Record<string, number | null | undefined>;

/**
 * Applies the blank rule, parses settlement_date, and guards against values
 * that would not fit the CAMS column. A field that is invalid is set to null
 * (so CAMS keeps its value) and listed in invalidFields; the other fields of
 * the row are still synced.
 */
export const normaliseRow = (row: ReportRow, maxLengths: MaxLengths): NormalisedRow => {
  const values: NormalisedValues = {};
  const invalidFields: string[] = [];

  for (const field of SETTLEMENT_FIELDS) {
    const raw = nonBlank((row as any)[field.name]);
    if (raw === null) {
      values[field.name] = null;
      continue;
    }

    if (field.name === "settlement_date") {
      const parsed = parseSettlementDate(raw);
      if (parsed === null) {
        values[field.name] = null;
        invalidFields.push(field.name);
      } else {
        values[field.name] = parsed;
      }
      continue;
    }

    if (field.kind === "text") {
      const max = maxLengths[field.name];
      if (max && raw.length > max) {
        values[field.name] = null;
        invalidFields.push(field.name);
        continue;
      }
    }

    values[field.name] = raw;
  }

  return { ref: row.camspay_ref_no, values, invalidFields };
};

// ---------------------------------------------------------------------------
// Source table resolution (report row -> rawDataConfig entry)
// ---------------------------------------------------------------------------

export interface SourceDbConfig {
  host: string;
  user: string;
  password: string;
  database: string;
  schema: string;
  table: string; // base name (without _MMYYYY) in production, full name in DEV
  port: number;
}

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MONTH_TABLE_RE = /^([A-Za-z0-9_]+)_(0[1-9]|1[0-2])(20\d{2})$/;

export const isSafeIdentifier = (name: string): boolean =>
  typeof name === "string" && name.length <= 63 && IDENT_RE.test(name);

export const quoteIdent = (name: string): string => {
  if (!isSafeIdentifier(name)) throw new Error(`Unsafe SQL identifier: ${name}`);
  return `"${name}"`;
};

export const parseMonthTable = (
  table: string
): { base: string; month: string; year: string } | null => {
  const m = MONTH_TABLE_RE.exec(table);
  return m ? { base: m[1], month: m[2], year: m[3] } : null;
};

/**
 * Finds the rawDataConfig entry for a report row. The table must be either an
 * exact match (DEV configs hold the full name) or <config.table>_MMYYYY.
 * Unlike the existing runMonthlyFunction, this is not limited to the current
 * and previous month, so a 14-day window that reaches back into an older
 * month still resolves.
 */
export const resolveSourceConfig = (
  configs: SourceDbConfig[],
  database: string,
  schema: string,
  table: string,
  allowExactName = false // DEV only: configs there hold the full table name
): SourceDbConfig | null => {
  if (!isSafeIdentifier(schema) || !isSafeIdentifier(table)) return null;
  const parsed = parseMonthTable(table);
  for (const c of configs) {
    if (c.database !== database || c.schema !== schema) continue;
    if (allowExactName && c.table === table) return c;
    if (parsed && c.table === parsed.base) return c;
  }
  return null;
};

// ---------------------------------------------------------------------------
// IST calendar helpers: window and the "Sunday 02:00" gate
// ---------------------------------------------------------------------------

const istParts = (now: Date) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")),
    weekday: weekdays.indexOf(get("weekday")), // 0 = Sunday
  };
};

export const istDate = (now: Date): string => istParts(now).date;

export const addDays = (day: string, days: number): string => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

export interface RunWindow {
  runDate: string; // IST date the run is opened
  windowStart: string; // inclusive
  windowEnd: string; // exclusive
}

/**
 * Same day-bound convention as the existing in-progress crons: from
 * midnight (today - windowDays) up to midnight tomorrow, so all of today is
 * included. Fixed when the run opens, so resumes see exactly the same rows.
 */
export const computeWindow = (now: Date, windowDays: number): RunWindow => {
  const today = istDate(now);
  return {
    runDate: today,
    windowStart: `${addDays(today, -windowDays)} 00:00:00`,
    windowEnd: `${addDays(today, 1)} 00:00:00`,
  };
};

/** True on the run day (default Sunday) from the run hour (default 02:00 IST). */
export const isRunWindowOpen = (now: Date, runDay = 0, runHour = 2): boolean => {
  const p = istParts(now);
  return p.weekday === runDay && p.hour >= runHour;
};

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

export const intEnv = (
  value: string | undefined,
  fallback: number,
  min: number,
  max: number
): number => {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) return fallback;
  return n;
};

export const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};
