-- Per-user daily stock alert trigger time and delivery log (prevents duplicate daily sends).
CREATE TABLE IF NOT EXISTS "daily_stock_alert_schedules" (
  "id" BIGSERIAL NOT NULL,
  "company_id" BIGINT NOT NULL,
  "user_id" BIGINT NOT NULL,
  "trigger_time" VARCHAR(5) NOT NULL DEFAULT '08:00',
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "daily_stock_alert_schedules_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "daily_stock_alert_schedules_company_id_user_id_key"
  ON "daily_stock_alert_schedules" ("company_id", "user_id");

CREATE INDEX IF NOT EXISTS "daily_stock_alert_schedules_company_id_enabled_idx"
  ON "daily_stock_alert_schedules" ("company_id", "enabled");

CREATE TABLE IF NOT EXISTS "daily_stock_alert_dispatches" (
  "id" BIGSERIAL NOT NULL,
  "company_id" BIGINT NOT NULL,
  "user_id" BIGINT NOT NULL,
  "report_date" VARCHAR(10) NOT NULL,
  "trigger_time" VARCHAR(5) NOT NULL,
  "to_email" VARCHAR(255) NOT NULL,
  "subject" VARCHAR(500) NOT NULL,
  "status" VARCHAR(20) NOT NULL,
  "attempt_count" INTEGER NOT NULL DEFAULT 1,
  "error_text" VARCHAR(500),
  "sent_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "daily_stock_alert_dispatches_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "daily_stock_alert_dispatches_company_id_user_id_report_date_key"
  ON "daily_stock_alert_dispatches" ("company_id", "user_id", "report_date");

CREATE INDEX IF NOT EXISTS "daily_stock_alert_dispatches_company_id_report_date_idx"
  ON "daily_stock_alert_dispatches" ("company_id", "report_date");
