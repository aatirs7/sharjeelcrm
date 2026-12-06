CREATE TABLE "partner_agreement_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"agreement_text" text,
	"schedule_a" text,
	"special_terms" text,
	"contract_start" date,
	"contract_end" date,
	"file_id" uuid,
	"change_note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_agreement_versions_coach_version_unique" UNIQUE("coach_id","version")
);
--> statement-breakpoint
CREATE TABLE "partner_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"data_b64" text NOT NULL,
	"uploaded_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "partner_profiles" ADD COLUMN "schedule_a" text;--> statement-breakpoint
ALTER TABLE "partner_profiles" ADD COLUMN "agreement_file_id" uuid;--> statement-breakpoint
ALTER TABLE "partner_profiles" ADD COLUMN "agreement_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "partner_agreement_versions" ADD CONSTRAINT "partner_agreement_versions_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_files" ADD CONSTRAINT "partner_files_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
INSERT INTO "partner_agreement_versions" ("coach_id", "version", "agreement_text", "special_terms", "contract_start", "contract_end", "change_note", "created_by")
SELECT "coach_id", 1, "agreement_text", "special_terms", "contract_start", "contract_end", 'Agreement as it stood when version history started', 'System'
FROM "partner_profiles"
WHERE "agreement_text" IS NOT NULL OR "special_terms" IS NOT NULL OR "contract_start" IS NOT NULL OR "contract_end" IS NOT NULL;--> statement-breakpoint
UPDATE "partner_profiles" SET "agreement_version" = 1
WHERE "coach_id" IN (SELECT "coach_id" FROM "partner_agreement_versions");
