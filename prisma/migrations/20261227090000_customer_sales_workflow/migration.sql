-- Customer enquiry -> quotation (revisions) -> customer PO -> internal sales order.
-- Additive only: new tables plus two number series types. No existing table is altered.

ALTER TYPE "number_series_document_type" ADD VALUE IF NOT EXISTS 'SALES_ENQUIRY';
ALTER TYPE "number_series_document_type" ADD VALUE IF NOT EXISTS 'SALES_ORDER';

-- CreateTable
CREATE TABLE "customer_enquiries" (
    "enquiry_id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "enquiry_no" VARCHAR(60) NOT NULL,
    "enquiry_date" DATE NOT NULL,
    "source" VARCHAR(20) NOT NULL DEFAULT 'PHONE',
    "priority" VARCHAR(20) NOT NULL DEFAULT 'NORMAL',
    "status" VARCHAR(20) NOT NULL DEFAULT 'NEW',
    "customer_id" BIGINT,
    "contact_name" VARCHAR(120),
    "contact_email" VARCHAR(255),
    "contact_phone" VARCHAR(50),
    "delivery_location" VARCHAR(500),
    "salesperson_user_id" BIGINT NOT NULL,
    "customer_notes" TEXT,
    "internal_notes" TEXT,
    "close_reason" VARCHAR(1000),
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" BIGINT,
    "updated_at" TIMESTAMP(3),
    "row_version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "customer_enquiries_pkey" PRIMARY KEY ("enquiry_id")
);

-- CreateTable
CREATE TABLE "customer_enquiry_lines" (
    "enquiry_line_id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "enquiry_id" BIGINT NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item_id" BIGINT,
    "product_name" VARCHAR(500) NOT NULL,
    "specification" TEXT,
    "quantity" DECIMAL(18,6) NOT NULL,
    "uom_id" BIGINT,
    "target_delivery_date" DATE,
    "customer_reference" VARCHAR(255),

    CONSTRAINT "customer_enquiry_lines_pkey" PRIMARY KEY ("enquiry_line_id")
);

-- CreateTable
CREATE TABLE "sales_quotations" (
    "quotation_id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "quotation_no" VARCHAR(60) NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "enquiry_id" BIGINT,
    "contact_name" VARCHAR(120),
    "salesperson_user_id" BIGINT NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    "current_revision_no" INTEGER NOT NULL DEFAULT 0,
    "draft_revision_no" INTEGER,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" BIGINT,
    "updated_at" TIMESTAMP(3),
    "row_version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sales_quotations_pkey" PRIMARY KEY ("quotation_id")
);

-- CreateTable
CREATE TABLE "sales_quotation_revisions" (
    "revision_id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "quotation_id" BIGINT NOT NULL,
    "revision_no" INTEGER NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    "quotation_date" DATE NOT NULL,
    "valid_until" DATE NOT NULL,
    "currency_id" BIGINT NOT NULL,
    "revision_reason" VARCHAR(30),
    "revision_note" VARCHAR(1000),
    "delivery_period" VARCHAR(500),
    "delivery_location" VARCHAR(500),
    "payment_terms" VARCHAR(500),
    "warranty" VARCHAR(500),
    "installation" VARCHAR(500),
    "freight_terms" VARCHAR(500),
    "other_terms" TEXT,
    "internal_notes" TEXT,
    "subtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discount_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "taxable_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "freight_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "other_charges" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "grand_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "sent_by" BIGINT,
    "sent_at" TIMESTAMP(3),
    "decided_by" BIGINT,
    "decided_at" TIMESTAMP(3),
    "decision_note" VARCHAR(1000),
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" BIGINT,
    "updated_at" TIMESTAMP(3),

    CONSTRAINT "sales_quotation_revisions_pkey" PRIMARY KEY ("revision_id")
);

-- CreateTable
CREATE TABLE "sales_quotation_revision_lines" (
    "revision_line_id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "revision_id" BIGINT NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item_id" BIGINT NOT NULL,
    "item_code" VARCHAR(100) NOT NULL,
    "item_name" VARCHAR(500) NOT NULL,
    "specification" TEXT,
    "quantity" DECIMAL(18,6) NOT NULL,
    "uom_id" BIGINT NOT NULL,
    "unit_price" DECIMAL(18,6) NOT NULL,
    "discount_type" VARCHAR(10) NOT NULL DEFAULT 'PERCENT',
    "discount_value" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "tax_pct" DECIMAL(8,3) NOT NULL DEFAULT 0,
    "gross_amount" DECIMAL(18,2) NOT NULL,
    "discount_amount" DECIMAL(18,2) NOT NULL,
    "taxable_amount" DECIMAL(18,2) NOT NULL,
    "tax_amount" DECIMAL(18,2) NOT NULL,
    "line_total" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "sales_quotation_revision_lines_pkey" PRIMARY KEY ("revision_line_id")
);

-- CreateTable
CREATE TABLE "customer_purchase_orders" (
    "customer_po_id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "customer_po_no" VARCHAR(80) NOT NULL,
    "po_date" DATE NOT NULL,
    "received_date" DATE NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "quotation_id" BIGINT NOT NULL,
    "revision_id" BIGINT NOT NULL,
    "currency_id" BIGINT NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "delivery_terms" VARCHAR(500),
    "delivery_location" VARCHAR(500),
    "payment_terms" VARCHAR(500),
    "notes" TEXT,
    "verification_notes" TEXT,
    "differences_approved" BOOLEAN NOT NULL DEFAULT false,
    "verified_by" BIGINT,
    "verified_at" TIMESTAMP(3),
    "subtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discount_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "taxable_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "freight_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "other_charges" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "grand_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" BIGINT,
    "updated_at" TIMESTAMP(3),
    "row_version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "customer_purchase_orders_pkey" PRIMARY KEY ("customer_po_id")
);

-- CreateTable
CREATE TABLE "customer_purchase_order_lines" (
    "customer_po_line_id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "customer_po_id" BIGINT NOT NULL,
    "line_no" INTEGER NOT NULL,
    "revision_line_id" BIGINT,
    "item_id" BIGINT NOT NULL,
    "item_code" VARCHAR(100) NOT NULL,
    "item_name" VARCHAR(500) NOT NULL,
    "specification" TEXT,
    "quantity" DECIMAL(18,6) NOT NULL,
    "uom_id" BIGINT NOT NULL,
    "unit_price" DECIMAL(18,6) NOT NULL,
    "discount_type" VARCHAR(10) NOT NULL DEFAULT 'PERCENT',
    "discount_value" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "tax_pct" DECIMAL(8,3) NOT NULL DEFAULT 0,
    "gross_amount" DECIMAL(18,2) NOT NULL,
    "discount_amount" DECIMAL(18,2) NOT NULL,
    "taxable_amount" DECIMAL(18,2) NOT NULL,
    "tax_amount" DECIMAL(18,2) NOT NULL,
    "line_total" DECIMAL(18,2) NOT NULL,
    "delivery_date" DATE,

    CONSTRAINT "customer_purchase_order_lines_pkey" PRIMARY KEY ("customer_po_line_id")
);

-- CreateTable
CREATE TABLE "sales_orders" (
    "sales_order_id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "sales_order_no" VARCHAR(60) NOT NULL,
    "order_date" DATE NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "enquiry_id" BIGINT,
    "quotation_id" BIGINT NOT NULL,
    "revision_id" BIGINT NOT NULL,
    "customer_po_id" BIGINT NOT NULL,
    "currency_id" BIGINT NOT NULL,
    "salesperson_user_id" BIGINT NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    "requested_delivery_date" DATE,
    "delivery_terms" VARCHAR(500),
    "delivery_location" VARCHAR(500),
    "payment_terms" VARCHAR(500),
    "warranty" VARCHAR(500),
    "installation" VARCHAR(500),
    "freight_terms" VARCHAR(500),
    "other_terms" TEXT,
    "notes" TEXT,
    "internal_notes" TEXT,
    "subtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discount_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "taxable_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "tax_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "freight_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "other_charges" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "grand_total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "approved_by" BIGINT,
    "approved_at" TIMESTAMP(3),
    "cancelled_by" BIGINT,
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" VARCHAR(1000),
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" BIGINT,
    "updated_at" TIMESTAMP(3),
    "row_version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sales_orders_pkey" PRIMARY KEY ("sales_order_id")
);

-- CreateTable
CREATE TABLE "sales_order_lines" (
    "sales_order_line_id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "sales_order_id" BIGINT NOT NULL,
    "line_no" INTEGER NOT NULL,
    "customer_po_line_id" BIGINT NOT NULL,
    "item_id" BIGINT NOT NULL,
    "item_code" VARCHAR(100) NOT NULL,
    "item_name" VARCHAR(500) NOT NULL,
    "specification" TEXT,
    "ordered_qty" DECIMAL(18,6) NOT NULL,
    "planned_qty" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "produced_qty" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "delivered_qty" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "invoiced_qty" DECIMAL(18,6),
    "uom_id" BIGINT NOT NULL,
    "unit_price" DECIMAL(18,6) NOT NULL,
    "discount_type" VARCHAR(10) NOT NULL DEFAULT 'PERCENT',
    "discount_value" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "tax_pct" DECIMAL(8,3) NOT NULL DEFAULT 0,
    "gross_amount" DECIMAL(18,2) NOT NULL,
    "discount_amount" DECIMAL(18,2) NOT NULL,
    "taxable_amount" DECIMAL(18,2) NOT NULL,
    "tax_amount" DECIMAL(18,2) NOT NULL,
    "line_total" DECIMAL(18,2) NOT NULL,
    "delivery_date" DATE,
    "delivery_location" VARCHAR(500),

    CONSTRAINT "sales_order_lines_pkey" PRIMARY KEY ("sales_order_line_id")
);

-- CreateTable
CREATE TABLE "sales_document_status_history" (
    "history_id" BIGSERIAL NOT NULL,
    "company_id" BIGINT NOT NULL,
    "document_type" VARCHAR(20) NOT NULL,
    "document_id" BIGINT NOT NULL,
    "revision_no" INTEGER,
    "action" VARCHAR(40) NOT NULL,
    "from_status" VARCHAR(20),
    "to_status" VARCHAR(20),
    "note" VARCHAR(1000),
    "performed_by" BIGINT NOT NULL,
    "performed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_document_status_history_pkey" PRIMARY KEY ("history_id")
);

-- CreateIndex
CREATE INDEX "customer_enquiries_company_id_status_idx" ON "customer_enquiries"("company_id", "status");

-- CreateIndex
CREATE INDEX "customer_enquiries_company_id_enquiry_date_idx" ON "customer_enquiries"("company_id", "enquiry_date");

-- CreateIndex
CREATE INDEX "customer_enquiries_customer_id_idx" ON "customer_enquiries"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_enquiries_company_id_enquiry_no_key" ON "customer_enquiries"("company_id", "enquiry_no");

-- CreateIndex
CREATE INDEX "customer_enquiry_lines_company_id_idx" ON "customer_enquiry_lines"("company_id");

-- CreateIndex
CREATE INDEX "customer_enquiry_lines_item_id_idx" ON "customer_enquiry_lines"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_enquiry_lines_enquiry_id_line_no_key" ON "customer_enquiry_lines"("enquiry_id", "line_no");

-- CreateIndex
CREATE INDEX "sales_quotations_company_id_status_idx" ON "sales_quotations"("company_id", "status");

-- CreateIndex
CREATE INDEX "sales_quotations_customer_id_idx" ON "sales_quotations"("customer_id");

-- CreateIndex
CREATE INDEX "sales_quotations_enquiry_id_idx" ON "sales_quotations"("enquiry_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_quotations_company_id_quotation_no_key" ON "sales_quotations"("company_id", "quotation_no");

-- CreateIndex
CREATE INDEX "sales_quotation_revisions_company_id_status_idx" ON "sales_quotation_revisions"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sales_quotation_revisions_quotation_id_revision_no_key" ON "sales_quotation_revisions"("quotation_id", "revision_no");

-- CreateIndex
CREATE INDEX "sales_quotation_revision_lines_company_id_idx" ON "sales_quotation_revision_lines"("company_id");

-- CreateIndex
CREATE INDEX "sales_quotation_revision_lines_item_id_idx" ON "sales_quotation_revision_lines"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_quotation_revision_lines_revision_id_line_no_key" ON "sales_quotation_revision_lines"("revision_id", "line_no");

-- CreateIndex
CREATE INDEX "customer_purchase_orders_company_id_status_idx" ON "customer_purchase_orders"("company_id", "status");

-- CreateIndex
CREATE INDEX "customer_purchase_orders_customer_id_idx" ON "customer_purchase_orders"("customer_id");

-- CreateIndex
CREATE INDEX "customer_purchase_orders_quotation_id_idx" ON "customer_purchase_orders"("quotation_id");

-- CreateIndex
CREATE INDEX "customer_purchase_orders_revision_id_idx" ON "customer_purchase_orders"("revision_id");

-- CreateIndex
CREATE INDEX "customer_purchase_order_lines_company_id_idx" ON "customer_purchase_order_lines"("company_id");

-- CreateIndex
CREATE INDEX "customer_purchase_order_lines_item_id_idx" ON "customer_purchase_order_lines"("item_id");

-- CreateIndex
CREATE INDEX "customer_purchase_order_lines_revision_line_id_idx" ON "customer_purchase_order_lines"("revision_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_purchase_order_lines_customer_po_id_line_no_key" ON "customer_purchase_order_lines"("customer_po_id", "line_no");

-- CreateIndex
CREATE INDEX "sales_orders_company_id_status_idx" ON "sales_orders"("company_id", "status");

-- CreateIndex
CREATE INDEX "sales_orders_company_id_order_date_idx" ON "sales_orders"("company_id", "order_date");

-- CreateIndex
CREATE INDEX "sales_orders_customer_id_idx" ON "sales_orders"("customer_id");

-- CreateIndex
CREATE INDEX "sales_orders_enquiry_id_idx" ON "sales_orders"("enquiry_id");

-- CreateIndex
CREATE INDEX "sales_orders_quotation_id_idx" ON "sales_orders"("quotation_id");

-- CreateIndex
CREATE INDEX "sales_orders_customer_po_id_idx" ON "sales_orders"("customer_po_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_orders_company_id_sales_order_no_key" ON "sales_orders"("company_id", "sales_order_no");

-- CreateIndex
CREATE INDEX "sales_order_lines_company_id_idx" ON "sales_order_lines"("company_id");

-- CreateIndex
CREATE INDEX "sales_order_lines_item_id_idx" ON "sales_order_lines"("item_id");

-- CreateIndex
CREATE INDEX "sales_order_lines_customer_po_line_id_idx" ON "sales_order_lines"("customer_po_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_lines_sales_order_id_line_no_key" ON "sales_order_lines"("sales_order_id", "line_no");

-- CreateIndex
CREATE INDEX "sales_document_status_history_company_id_document_type_docu_idx" ON "sales_document_status_history"("company_id", "document_type", "document_id");

-- CreateIndex
CREATE INDEX "sales_document_status_history_company_id_performed_at_idx" ON "sales_document_status_history"("company_id", "performed_at");

-- AddForeignKey
ALTER TABLE "customer_enquiries" ADD CONSTRAINT "customer_enquiries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_enquiries" ADD CONSTRAINT "customer_enquiries_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_enquiry_lines" ADD CONSTRAINT "customer_enquiry_lines_enquiry_id_fkey" FOREIGN KEY ("enquiry_id") REFERENCES "customer_enquiries"("enquiry_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_enquiry_lines" ADD CONSTRAINT "customer_enquiry_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("item_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_enquiry_lines" ADD CONSTRAINT "customer_enquiry_lines_uom_id_fkey" FOREIGN KEY ("uom_id") REFERENCES "uoms"("uom_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_enquiry_id_fkey" FOREIGN KEY ("enquiry_id") REFERENCES "customer_enquiries"("enquiry_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotation_revisions" ADD CONSTRAINT "sales_quotation_revisions_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "sales_quotations"("quotation_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotation_revisions" ADD CONSTRAINT "sales_quotation_revisions_currency_id_fkey" FOREIGN KEY ("currency_id") REFERENCES "currencies"("currency_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotation_revision_lines" ADD CONSTRAINT "sales_quotation_revision_lines_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "sales_quotation_revisions"("revision_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotation_revision_lines" ADD CONSTRAINT "sales_quotation_revision_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_quotation_revision_lines" ADD CONSTRAINT "sales_quotation_revision_lines_uom_id_fkey" FOREIGN KEY ("uom_id") REFERENCES "uoms"("uom_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_purchase_orders" ADD CONSTRAINT "customer_purchase_orders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_purchase_orders" ADD CONSTRAINT "customer_purchase_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_purchase_orders" ADD CONSTRAINT "customer_purchase_orders_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "sales_quotations"("quotation_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_purchase_orders" ADD CONSTRAINT "customer_purchase_orders_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "sales_quotation_revisions"("revision_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_purchase_orders" ADD CONSTRAINT "customer_purchase_orders_currency_id_fkey" FOREIGN KEY ("currency_id") REFERENCES "currencies"("currency_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_purchase_order_lines" ADD CONSTRAINT "customer_purchase_order_lines_customer_po_id_fkey" FOREIGN KEY ("customer_po_id") REFERENCES "customer_purchase_orders"("customer_po_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_purchase_order_lines" ADD CONSTRAINT "customer_purchase_order_lines_revision_line_id_fkey" FOREIGN KEY ("revision_line_id") REFERENCES "sales_quotation_revision_lines"("revision_line_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_purchase_order_lines" ADD CONSTRAINT "customer_purchase_order_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_purchase_order_lines" ADD CONSTRAINT "customer_purchase_order_lines_uom_id_fkey" FOREIGN KEY ("uom_id") REFERENCES "uoms"("uom_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_enquiry_id_fkey" FOREIGN KEY ("enquiry_id") REFERENCES "customer_enquiries"("enquiry_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "sales_quotations"("quotation_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "sales_quotation_revisions"("revision_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_customer_po_id_fkey" FOREIGN KEY ("customer_po_id") REFERENCES "customer_purchase_orders"("customer_po_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_currency_id_fkey" FOREIGN KEY ("currency_id") REFERENCES "currencies"("currency_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("sales_order_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_customer_po_line_id_fkey" FOREIGN KEY ("customer_po_line_id") REFERENCES "customer_purchase_order_lines"("customer_po_line_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("item_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_uom_id_fkey" FOREIGN KEY ("uom_id") REFERENCES "uoms"("uom_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_document_status_history" ADD CONSTRAINT "sales_document_status_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("company_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Value checks (statuses are VARCHAR, see prisma/sales/sales.prisma)
ALTER TABLE "customer_enquiries" ADD CONSTRAINT "customer_enquiries_status_check" CHECK ("status" IN ('NEW', 'UNDER_REVIEW', 'QUOTED', 'CONVERTED', 'CLOSED_LOST', 'CANCELLED'));
ALTER TABLE "customer_enquiries" ADD CONSTRAINT "customer_enquiries_customer_check" CHECK ("customer_id" IS NOT NULL OR "status" IN ('NEW', 'CANCELLED'));
ALTER TABLE "customer_enquiry_lines" ADD CONSTRAINT "customer_enquiry_lines_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "sales_quotations" ADD CONSTRAINT "sales_quotations_status_check" CHECK ("status" IN ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED'));
ALTER TABLE "sales_quotation_revisions" ADD CONSTRAINT "sales_quotation_revisions_status_check" CHECK ("status" IN ('DRAFT', 'SENT', 'SUPERSEDED', 'ACCEPTED', 'REJECTED'));
ALTER TABLE "sales_quotation_revisions" ADD CONSTRAINT "sales_quotation_revisions_reason_check" CHECK ("revision_no" = 0 OR "revision_reason" IS NOT NULL);
ALTER TABLE "sales_quotation_revisions" ADD CONSTRAINT "sales_quotation_revisions_validity_check" CHECK ("valid_until" >= "quotation_date");
ALTER TABLE "customer_purchase_orders" ADD CONSTRAINT "customer_purchase_orders_status_check" CHECK ("status" IN ('PENDING', 'VERIFIED', 'CLARIFICATION', 'REJECTED'));
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_status_check" CHECK ("status" IN ('DRAFT', 'PENDING_APPROVAL', 'CONFIRMED', 'IN_PROGRESS', 'PARTIALLY_DELIVERED', 'COMPLETED', 'CANCELLED'));
ALTER TABLE "sales_quotation_revision_lines" ADD CONSTRAINT "sales_quotation_revision_lines_amounts_check" CHECK ("quantity" > 0 AND "unit_price" >= 0 AND "discount_value" >= 0 AND "tax_pct" >= 0 AND "taxable_amount" >= 0);
ALTER TABLE "customer_purchase_order_lines" ADD CONSTRAINT "customer_purchase_order_lines_amounts_check" CHECK ("quantity" > 0 AND "unit_price" >= 0 AND "discount_value" >= 0 AND "tax_pct" >= 0 AND "taxable_amount" >= 0);
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_amounts_check" CHECK ("ordered_qty" > 0 AND "unit_price" >= 0 AND "discount_value" >= 0 AND "tax_pct" >= 0 AND "taxable_amount" >= 0);

-- A customer PO number is used once per customer. A rejected PO may be registered again.
CREATE UNIQUE INDEX "customer_purchase_orders_active_po_no_key" ON "customer_purchase_orders"("company_id", "customer_id", UPPER("customer_po_no")) WHERE "status" <> 'REJECTED';

-- One live sales order per customer PO. Cancelling the order frees the PO.
CREATE UNIQUE INDEX "sales_orders_active_customer_po_key" ON "sales_orders"("customer_po_id") WHERE "status" <> 'CANCELLED';
