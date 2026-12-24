/**
 * Lightweight logger used by cron jobs.
 * Matches the rest of this service, which writes to the process console.
 */

type LogMeta = Record<string, unknown>;

const write = (
  method: "log" | "warn" | "error",
  level: string,
  message: string,
  meta?: LogMeta
) => {
  const line = `${new Date().toISOString()} [${level}] ${message}`;
  if (meta && Object.keys(meta).length > 0) {
    console[method](line, meta);
    return;
  }
  console[method](line);
};

export const logger = {
  info: (message: string, meta?: LogMeta) => write("log", "INFO", message, meta),
  warn: (message: string, meta?: LogMeta) => write("warn", "WARN", message, meta),
  error: (message: string, meta?: LogMeta) => write("error", "ERROR", message, meta),
};
