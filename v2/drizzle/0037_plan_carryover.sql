ALTER TABLE "transport_reschedules" ADD COLUMN "kind" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "transport_reschedules" ADD COLUMN "state" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "transport_reschedules" ADD COLUMN "ref_id" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "transport_reschedules" ADD COLUMN "row_json" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "transport_reschedules" ADD COLUMN "carry_json" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "transport_reschedules" ADD COLUMN "dest_json" text DEFAULT '' NOT NULL;