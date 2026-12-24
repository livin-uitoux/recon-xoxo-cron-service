/**
 * Pure helpers for the weekly CAMS settlement sync.
 * No database, no framework imports, so they can be unit tested on their own.
 */

// ---------------------------------------------------------------------------
// Settlement fields: the list comes from the env CAMS_SYNC_FIELDS
// ---------------------------------------------------------------------------

export type FieldKind = "text" | "timestamp" | "numeric";

export interface FieldSpec {
  name: string; // column name, the same on the report and on CAMS
  kind: FieldKind;
}

/** Names the SQL already uses for itself, so they cannot be settlement fields. */
const RESERVED_NAMES = ["ref", "camspay_ref_no", "created_date", "database_name", "schema_name", "table_name"];
const FIELD_NAME_RE = /^[a-z_][a-z0-9_]*$/;

/**
 * Parses CAMS_SYNC_FIELDS, "name:kind,name:kind,..." where kind is text, timestamp or numeric.
 * There is no built-in list: a missing or wrong value throws, so the job never runs with a guess.
 */
export const parseSettlementFields = (value: string | undefined): FieldSpec[] => {
  const items = String(value ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  if (!items.length) throw new Error("CAMS_SYNC_FIELDS is not set (expected name:kind,name:kind,...)");
  const seen = new Set<string>();
  return items.map((item) => {
    const [name, kind, extra] = item.split(":").map((v) => v.trim());
    if (extra !== undefined || !FIELD_NAME_RE.test(name) || name.length > 60 || RESERVED_NAMES.includes(name)) {
      throw new Error(`CAMS_SYNC_FIELDS: bad field "${item}"`);
    }
    if (kind !== "text" && kind !== "timestamp" && kind !== "numeric") {
      throw new Error(`CAMS_SYNC_FIELDS: "${item}" needs a kind: text, timestamp or numeric`);
    }
    if (seen.has(name)) throw new Error(`CAMS_SYNC_FIELDS: "${name}" is listed twice`);
    seen.add(name);
    return { name, kind };
  });
};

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
// Dates: every "timestamp" field is written to CAMS as YYYY-MM-DD HH:mm:ss
// ---------------------------------------------------------------------------

// optional fraction (dropped) and time zone suffix: Z, +00:00, +0530, +05
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;
// DD/MM/YYYY or DD-MM-YYYY (day first, as used elsewhere in this codebase)
const DMY_RE = /^(\d{2})[\/-](\d{2})[\/-](\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
// DD-Mon-YYYY, e.g. 28-Aug-2026 12:30:00
const DMONY_RE = /^(\d{1,2})[- ]([A-Za-z]{3})[- ](\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

const formatUtc = (d: Date): string =>
  `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
  `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;

/** The parts as a UTC Date, or null if they are not a real date and time (31 Feb, hour 24, ...). */
const buildDate = (y: string, mo: string | number, d: string, h?: string, mi?: string, s?: string): Date | null => {
  const year = Number(y), month = Number(mo), day = Number(d);
  const hour = Number(h ?? 0), min = Number(mi ?? 0), sec = Number(s ?? 0);
  if (year < 1900 || month < 1 || month > 12 || day < 1 || hour > 23 || min > 59 || sec > 59) return null;
  const date = new Date(Date.UTC(year, month - 1, day, hour, min, sec));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
};

/**
 * Parses a report date into 'YYYY-MM-DD HH:mm:ss'. Returns null if it is not a valid date in one of
 * the accepted formats:
 *   YYYY-MM-DD, YYYY-MM-DD HH:mm[:ss[.f]]   (also with 'T', Z or an offset)
 *   DD-Mon-YYYY, DD/MM/YYYY, DD-MM-YYYY     (optionally followed by HH:mm[:ss])
 * A date without a time gets 00:00:00. Fractions of a second are dropped.
 * By default the digits are kept as written and Z / offset is ignored; with
 * CAMS_SYNC_CONVERT_OFFSET_TO_IST=true the instant is converted to IST first.
 */
export const parseSettlementDate = (
  text: string,
  convertOffsetToIst: boolean = process.env.CAMS_SYNC_CONVERT_OFFSET_TO_IST === "true"
): string | null => {
  const s = text.trim();
  let m = ISO_RE.exec(s);
  if (m) {
    const date = buildDate(m[1], m[2], m[3], m[4], m[5], m[6]);
    if (!date) return null;
    if (!m[7] || !convertOffsetToIst) return formatUtc(date);
    const off = /^([+-])(\d{2}):?(\d{2})?$/.exec(m[7]); // no match = Z
    const offMin = off ? (off[1] === "-" ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3] || 0)) : 0;
    return formatUtc(new Date(date.getTime() + (330 - offMin) * 60000));
  }
  m = DMONY_RE.exec(s);
  if (m) {
    const date = buildDate(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1], m[4], m[5], m[6]);
    return date ? formatUtc(date) : null;
  }
  m = DMY_RE.exec(s);
  if (m) {
    const date = buildDate(m[3], m[2], m[1], m[4], m[5], m[6]);
    return date ? formatUtc(date) : null;
  }
  return null;
};

// ---------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------

export interface NumericLimit {
  precision: number;
  scale: number;
}

const AMOUNT_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

/**
 * Returns the amount as plain decimal text, or null if it is not a plain number ("abc", "1,200", "NaN", "1e5")
 * or is too large for a numeric(precision, scale) CAMS column. Either would otherwise fail the whole batch.
 */
export const parseAmount = (text: string, limit?: NumericLimit | null): string | null => {
  const s = text.trim();
  if (!AMOUNT_RE.test(s)) return null;
  if (limit) {
    const [whole, fraction = ""] = s.replace(/^[+-]/, "").split(".");
    const digits = whole.replace(/^0+/, "");
    const maxDigits = limit.precision - limit.scale;
    if (digits.length > maxDigits) return null;
    // 999.999 rounds up to 1000.00 in a numeric(5,2) column, which overflows too
    const roundsUp =
      digits.length === maxDigits &&
      /^9*$/.test(digits) &&
      /^9*$/.test(fraction.slice(0, limit.scale).padEnd(limit.scale, "0")) &&
      Number(fraction.charAt(limit.scale) || "0") >= 5;
    if (roundsUp) return null;
  }
  return s;
};

// ---------------------------------------------------------------------------
// Normalising one report row for one CAMS table
// ---------------------------------------------------------------------------

/** camspay_ref_no plus one text value per configured settlement field. */
export interface ReportRow {
  camspay_ref_no: string;
  [field: string]: string | null;
}

export type NormalisedValues = Record<string, string | null>;

export interface NormalisedRow {
  ref: string;
  values: NormalisedValues; // null = nothing to copy for that field
  invalidFields: string[];
}

/** column name -> max length of the CAMS varchar column (absent = unlimited) */
export type MaxLengths = Record<string, number | null | undefined>;

/** column name -> precision/scale of the CAMS numeric column (absent = unlimited) */
export type NumericLimits = Record<string, NumericLimit | null | undefined>;

/**
 * Applies the blank rule, converts dates, validates amounts and guards against text that would not
 * fit the CAMS column. An invalid field is set to null (so CAMS keeps its value) and listed in
 * invalidFields; the other fields of the row, and the other rows of the batch, are still synced.
 */
export const normaliseRow = (
  row: ReportRow,
  fields: FieldSpec[],
  maxLengths: MaxLengths,
  numericLimits: NumericLimits = {}
): NormalisedRow => {
  const values: NormalisedValues = {};
  const invalidFields: string[] = [];

  for (const { name, kind } of fields) {
    const raw = nonBlank(row[name]);
    let value = raw;
    if (raw !== null) {
      if (kind === "timestamp") value = parseSettlementDate(raw);
      else if (kind === "numeric") value = parseAmount(raw, numericLimits[name]);
      else if (maxLengths[name] && raw.length > (maxLengths[name] as number)) value = null;
      if (value === null) invalidFields.push(name);
    }
    values[name] = value;
  }

  return { ref: row.camspay_ref_no, values, invalidFields };
};

/**
 * One entry per ref. The rows must come oldest created_date first: for each field the newest value that
 * is not blank (and not invalid) wins, the same result as applying the rows one after the other.
 */
export const mergeByRef = (rows: NormalisedRow[]): NormalisedRow[] => {
  const byRef = new Map<string, NormalisedRow>();
  for (const row of rows) {
    const seen = byRef.get(row.ref);
    if (!seen) {
      byRef.set(row.ref, { ...row, values: { ...row.values } });
      continue;
    }
    for (const [name, value] of Object.entries(row.values)) {
      if (value !== null) seen.values[name] = value;
    }
  }
  return Array.from(byRef.values());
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
export const computeWindow = (now: Date, windowDays: number, runDate: string = istDate(now)): RunWindow => ({
  // runDate is earlier than today when a missed Sunday is caught up: the window then starts from that Sunday
  runDate,
  windowStart: `${addDays(runDate, -windowDays)} 00:00:00`,
  windowEnd: `${addDays(istDate(now), 1)} 00:00:00`,
});

/** First run: created_date in the last 'months' months, up to and including today. */
export const computeBackfillWindow = (now: Date, months: number): RunWindow => {
  const today = istDate(now);
  return {
    runDate: today,
    windowStart: `${subtractMonths(today, months)} 00:00:00`,
    windowEnd: `${addDays(today, 1)} 00:00:00`,
  };
};

/** A real calendar date written as YYYY-MM-DD. */
export const isIsoDay = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && addDays(value, 0) === value;

/** from_created_date / to_created_date of a customised run: both days are included. */
export const computeCustomWindow = (now: Date, from: string, to: string): RunWindow => {
  if (!isIsoDay(from) || !isIsoDay(to) || from > to) {
    throw new Error("from_created_date and to_created_date must be YYYY-MM-DD, with from not after to");
  }
  return { runDate: istDate(now), windowStart: `${from} 00:00:00`, windowEnd: `${addDays(to, 1)} 00:00:00` };
};

/** Is the month of a <name>_MMYYYY table inside [windowStart, windowEnd)? */
export const isMonthTableInWindow = (table: string, windowStart: string, windowEnd: string): boolean => {
  const p = parseMonthTable(table);
  if (!p) return false;
  const month = `${p.year}-${p.month}`;
  return month >= windowStart.slice(0, 7) && month <= addDays(windowEnd.slice(0, 10), -1).slice(0, 7);
};

/**
 * IST date of the most recent scheduled weekly run (default Sunday 02:00) that is already due.
 * If no run exists from that date on, the run was missed or could not start, and is opened now.
 */
export const lastScheduledRunDate = (now: Date, runDay = 0, runHour = 2): string => {
  const p = istParts(now);
  let back = (p.weekday - runDay + 7) % 7;
  if (back === 0 && p.hour < runHour) back = 7;
  return addDays(p.date, -back);
};

/** Same day-of-month, 'months' earlier; 29 Feb and 31st clamp to the end of the shorter month. */
export const subtractMonths = (day: string, months: number): string => {
  const [y, m, d] = day.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - months, Math.min(d, lastDay))).toISOString().slice(0, 10);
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
