CREATE TABLE "partner_invites" (
	"code" text PRIMARY KEY NOT NULL,
	"coach_id" uuid NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"for_link" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "referral_clicks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid NOT NULL,
	"country" text,
	"referrer" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "referral_source" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "referral_invite" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "referral_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "partner_invites" ADD CONSTRAINT "partner_invites_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_clicks" ADD CONSTRAINT "referral_clicks_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_invites_coach_idx" ON "partner_invites" USING btree ("coach_id");--> statement-breakpoint
CREATE INDEX "referral_clicks_coach_idx" ON "referral_clicks" USING btree ("coach_id","created_at");