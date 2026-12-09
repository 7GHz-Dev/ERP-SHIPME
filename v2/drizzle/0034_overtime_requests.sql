CREATE TABLE "overtime_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"inspect_date" text NOT NULL,
	"username" "citext" NOT NULL,
	"shipper_name" text DEFAULT '' NOT NULL,
	"items_json" text DEFAULT '[]' NOT NULL,
	"sets" integer DEFAULT 0 NOT NULL,
	"slips" integer DEFAULT 0 NOT NULL,
	"amount" double precision DEFAULT 0 NOT NULL,
	"created_by" "citext" DEFAULT '' NOT NULL,
	"created_at" text NOT NULL,
	"updated_by" "citext" DEFAULT '' NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "overtime_requests_date_idx" ON "overtime_requests" USING btree ("inspect_date");--> statement-breakpoint
ALTER TABLE "overtime_requests" ENABLE ROW LEVEL SECURITY;