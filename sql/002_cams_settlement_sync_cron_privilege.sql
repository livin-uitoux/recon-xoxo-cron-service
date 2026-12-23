-- =====================================================================
-- CAMS settlement sync: kill switch row
-- Run on the database that holds xoxoschema."cronPrivileges"
-- (the Sequelize / "xoxo" connection).
--
-- The row is inserted INACTIVE on purpose: this job updates production
-- CAMS tables, so it must be switched on deliberately:
--   UPDATE xoxoschema."cronPrivileges" SET "isActive" = true
--   WHERE "cronJobName" = 'cams-settlement-sync';
-- Switching it off again stops a running job after its current batch and
-- leaves the run OPEN, so it resumes when switched back on.
-- =====================================================================
INSERT INTO xoxoschema."cronPrivileges"
  ("cronJobName", "endPoint", "triggerMethod", description, "isActive", "autoCronTiming", "createdAt", "updatedAt")
SELECT
  'cams-settlement-sync',
  '/api/v1/cron/camsSettlementSync',
  'POST',
  'Weekly: copy 7 settlement fields from reportTransactionsNonDirect to the CAMS month tables',
  false,
  '0 */10 * * * *',   -- how often the Azure timer calls the endpoint; the job itself only works on Sunday from 02:00 IST or while a run is OPEN
  now(),
  now()
WHERE NOT EXISTS (
  SELECT 1 FROM xoxoschema."cronPrivileges"
  WHERE "cronJobName" = 'cams-settlement-sync' AND "deletedAt" IS NULL
);
