-- Store-wise alert buffer. Null keeps the company default.
ALTER TABLE "item_warehouse_stock"
  ADD COLUMN IF NOT EXISTS "mmq_alert_buffer_percent" DECIMAL(5, 2);
