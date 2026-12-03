ALTER TABLE "ledger_entries" ADD COLUMN "tax_invoice_no" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "party_tax_id" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "party_branch" text DEFAULT '' NOT NULL;