CREATE TABLE "deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"owner_id" text NOT NULL,
	"legacy_id" text,
	"delivery_date" date NOT NULL,
	"zone" text NOT NULL,
	"tonnes" double precision NOT NULL,
	"rate" integer NOT NULL,
	"worker_rate" integer NOT NULL,
	"fuel" double precision NOT NULL
);
--> statement-breakpoint
CREATE TABLE "record_links" (
	"owner_id" text PRIMARY KEY,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL UNIQUE
);
--> statement-breakpoint
CREATE UNIQUE INDEX "deliveries_owner_legacy_idx" ON "deliveries" ("owner_id","legacy_id");