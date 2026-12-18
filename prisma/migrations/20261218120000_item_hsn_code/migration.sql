-- Item Master: GST HSN code (goods only) + GST portal description.

ALTER TABLE "items"
  ADD COLUMN IF NOT EXISTS "hsn_code" VARCHAR(8),
  ADD COLUMN IF NOT EXISTS "hsn_description" TEXT;

CREATE INDEX IF NOT EXISTS "items_company_id_hsn_code_idx" ON "items" ("company_id", "hsn_code");
