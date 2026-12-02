CREATE TABLE "release_cards" (
	"id" text PRIMARY KEY NOT NULL,
	"inspect_date" text NOT NULL,
	"username" "citext" NOT NULL,
	"bl_key" text NOT NULL,
	"bl" text DEFAULT '' NOT NULL,
	"group_id" text DEFAULT '' NOT NULL,
	"signature" text DEFAULT '' NOT NULL,
	"sent_at" text NOT NULL,
	"sent_by" text DEFAULT '' NOT NULL,
	"state" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_steps" ADD COLUMN "released_at" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "job_steps" ADD COLUMN "released_by" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "release_cards_job_idx" ON "release_cards" USING btree ("inspect_date","username","bl_key");
--> statement-breakpoint
ALTER TABLE "release_cards" ENABLE ROW LEVEL SECURITY;