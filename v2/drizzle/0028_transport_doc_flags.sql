CREATE TABLE "transport_doc_flags" (
	"bl_key" text PRIMARY KEY NOT NULL,
	"bl" text DEFAULT '' NOT NULL,
	"decl" boolean DEFAULT false NOT NULL,
	"updated_by" "citext" DEFAULT '' NOT NULL,
	"updated_at" text NOT NULL
);

--> statement-breakpoint
ALTER TABLE "transport_doc_flags" ENABLE ROW LEVEL SECURITY;