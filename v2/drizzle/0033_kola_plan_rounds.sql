CREATE TABLE "kola_plan_rounds" (
	"id" text PRIMARY KEY NOT NULL,
	"sent_at" text NOT NULL,
	"sent_by" text DEFAULT '' NOT NULL,
	"ops_json" text DEFAULT '[]' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"received_at" text NOT NULL,
	"acked_at" text DEFAULT '' NOT NULL,
	"acked_by" text DEFAULT '' NOT NULL,
	"result_json" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE INDEX "kola_plan_rounds_status_idx" ON "kola_plan_rounds" USING btree ("status","sent_at");
--> statement-breakpoint
ALTER TABLE "kola_plan_rounds" ENABLE ROW LEVEL SECURITY;