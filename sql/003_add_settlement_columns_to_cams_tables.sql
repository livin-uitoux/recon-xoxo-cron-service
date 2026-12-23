
-- flexi server
ALTER TABLE payment.camspay_trxn_detail
  ADD COLUMN IF NOT EXISTS settled_date          timestamp,
  ADD COLUMN IF NOT EXISTS net_settlement_amount numeric(18,2),
  ADD COLUMN IF NOT EXISTS funding_mode          varchar(100);

-- upi server (commented out; use it on the upi server)
ALTER TABLE mandate.camspay_upi_autopay_trxn_detail
  ADD COLUMN IF NOT EXISTS settled_date          timestamp,
  ADD COLUMN IF NOT EXISTS net_settlement_amount numeric(18,2),
  ADD COLUMN IF NOT EXISTS funding_mode          varchar(100);