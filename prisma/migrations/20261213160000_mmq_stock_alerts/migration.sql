ALTER TABLE "company_item_settings"
  ADD COLUMN "mmq_alert_buffer_percent" DECIMAL(5, 2) NOT NULL DEFAULT 25;

CREATE TABLE "mmq_stock_alerts" (
  "mmq_stock_alert_id" BIGSERIAL PRIMARY KEY,
  "company_id" BIGINT NOT NULL,
  "item_id" BIGINT NOT NULL,
  "warehouse_id" BIGINT NOT NULL,
  "bin_key" BIGINT NOT NULL DEFAULT 0,
  "storage_bin_id" BIGINT,
  "status" VARCHAR(20) NOT NULL,
  "minimum_qty" DECIMAL(18, 6) NOT NULL,
  "current_qty" DECIMAL(18, 6) NOT NULL,
  "alert_threshold" DECIMAL(18, 6) NOT NULL,
  "buffer_percent" DECIMAL(5, 2) NOT NULL,
  "opened_at" TIMESTAMP(3),
  "resolved_at" TIMESTAMP(3),
  "last_notified_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3)
);

CREATE UNIQUE INDEX "mmq_stock_alerts_company_id_item_id_warehouse_id_bin_key_key"
  ON "mmq_stock_alerts"("company_id", "item_id", "warehouse_id", "bin_key");
CREATE INDEX "mmq_stock_alerts_company_id_status_idx" ON "mmq_stock_alerts"("company_id", "status");

ALTER TABLE "mmq_stock_alerts"
  ADD CONSTRAINT "mmq_stock_alerts_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE CASCADE;
ALTER TABLE "mmq_stock_alerts"
  ADD CONSTRAINT "mmq_stock_alerts_item_id_fkey"
  FOREIGN KEY ("item_id") REFERENCES "items"("item_id") ON DELETE CASCADE;
ALTER TABLE "mmq_stock_alerts"
  ADD CONSTRAINT "mmq_stock_alerts_warehouse_id_fkey"
  FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("warehouse_id") ON DELETE CASCADE;
ALTER TABLE "mmq_stock_alerts"
  ADD CONSTRAINT "mmq_stock_alerts_storage_bin_id_fkey"
  FOREIGN KEY ("storage_bin_id") REFERENCES "storage_bins"("storage_bin_id") ON DELETE SET NULL;

CREATE TABLE "mmq_stock_alert_dispatches" (
  "id" BIGSERIAL PRIMARY KEY,
  "mmq_stock_alert_id" BIGINT NOT NULL,
  "company_id" BIGINT NOT NULL,
  "to_email" VARCHAR(255) NOT NULL,
  "subject" VARCHAR(500) NOT NULL,
  "status" VARCHAR(20) NOT NULL,
  "attempt_count" INTEGER NOT NULL DEFAULT 1,
  "error_text" VARCHAR(500),
  "sent_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "mmq_stock_alert_dispatches_company_id_mmq_stock_alert_id_idx"
  ON "mmq_stock_alert_dispatches"("company_id", "mmq_stock_alert_id");

ALTER TABLE "mmq_stock_alert_dispatches"
  ADD CONSTRAINT "mmq_stock_alert_dispatches_mmq_stock_alert_id_fkey"
  FOREIGN KEY ("mmq_stock_alert_id") REFERENCES "mmq_stock_alerts"("mmq_stock_alert_id") ON DELETE CASCADE;
ALTER TABLE "mmq_stock_alert_dispatches"
  ADD CONSTRAINT "mmq_stock_alert_dispatches_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE CASCADE;
