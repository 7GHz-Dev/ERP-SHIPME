CREATE TABLE "transport_reschedules" (
	"id" text PRIMARY KEY NOT NULL,
	"bl" text NOT NULL,
	"bl_key" text NOT NULL,
	"from_date" text NOT NULL,
	"to_date" text NOT NULL,
	"reason" text NOT NULL,
	"containers_json" text DEFAULT '[]' NOT NULL,
	"created_by" "citext" DEFAULT '' NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "transport_reschedules_from_idx" ON "transport_reschedules" USING btree ("from_date");--> statement-breakpoint
CREATE INDEX "transport_reschedules_to_idx" ON "transport_reschedules" USING btree ("to_date");--> statement-breakpoint
CREATE INDEX "transport_reschedules_bl_idx" ON "transport_reschedules" USING btree ("bl_key");
--> statement-breakpoint
ALTER TABLE "transport_reschedules" ENABLE ROW LEVEL SECURITY;
