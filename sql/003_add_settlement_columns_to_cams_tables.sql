-- CAMS settlement sync: add the 3 columns the CAMS tables do not have yet.
-- (settlement_status, settlement_date, payout_status, payout_ref_no already exist.)
--
-- 1. Keep the types below. The job needs date columns as timestamp (without time zone) and the amount as
--    numeric, whatever the report column types are; otherwise it skips the table.
-- 2. Run the block for the server you are on, in its camspay database:
--      flexi server: the payment block      upi server: the mandate block
--
-- The tables are partitioned by month. Altering the parent table adds the column to every month partition,
-- and to every partition created later. The sync accepts text, timestamp WITHOUT time zone and numeric types.
-- The ALTER gives up after 15 seconds if the application holds the table; run it again off-peak.

-- SET lock_timeout = '15s';

-- ---- flexi server ----
ALTER TABLE payment.camspay_trxn_detail
  ADD COLUMN IF NOT EXISTS settled_date          timestamp,
  ADD COLUMN IF NOT EXISTS net_settlement_amount numeric(18,2),
  ADD COLUMN IF NOT EXISTS funding_mode          varchar(100);

-- ---- upi server ----
ALTER TABLE mandate.camspay_upi_autopay_trxn_detail
  ADD COLUMN IF NOT EXISTS settled_date          timestamp,
  ADD COLUMN IF NOT EXISTS net_settlement_amount numeric(18,2),
  ADD COLUMN IF NOT EXISTS funding_mode          varchar(100);
