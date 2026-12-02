CREATE TABLE "partner_content" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"url" text NOT NULL,
	"url_key" text NOT NULL,
	"published_on" date,
	"description" text,
	"campaign" text,
	"screenshot_url" text,
	"notes" text,
	"status" text DEFAULT 'submitted' NOT NULL,
	"feedback" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"submitted_by" text DEFAULT 'partner' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_content_url_key_unique" UNIQUE("url_key")
);
--> statement-breakpoint
CREATE TABLE "partner_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid NOT NULL,
	"kind" text DEFAULT 'note' NOT NULL,
	"body" text NOT NULL,
	"author" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partner_profiles" (
	"coach_id" uuid PRIMARY KEY NOT NULL,
	"full_name" text,
	"email" text,
	"country" text,
	"business_name" text,
	"category" text,
	"hub_status" text DEFAULT 'active' NOT NULL,
	"partner_tier" text DEFAULT 'affiliate' NOT NULL,
	"manager_rep_id" text,
	"socials" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"link_in_bio_status" text DEFAULT 'not_required' NOT NULL,
	"link_in_bio_checked_at" timestamp with time zone,
	"link_in_bio_source" text,
	"requirements" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reward_eligible" boolean DEFAULT false NOT NULL,
	"reward_terms" text,
	"partnership_start" date,
	"contract_start" date,
	"contract_end" date,
	"next_review" date,
	"special_terms" text,
	"agreement_text" text,
	"agreement_accepted_at" timestamp with time zone,
	"agreement_accepted_text" text,
	"last_contact_at" timestamp with time zone,
	"next_follow_up" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partner_resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"kind" text DEFAULT 'script' NOT NULL,
	"body" text,
	"url" text,
	"visible" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partner_rewards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid NOT NULL,
	"month" text NOT NULL,
	"status" text DEFAULT 'eligible' NOT NULL,
	"package" text,
	"cost_cents" integer,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"issued_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_rewards_coach_month_unique" UNIQUE("coach_id","month")
);
--> statement-breakpoint
CREATE TABLE "partner_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid,
	"title" text NOT NULL,
	"description" text,
	"assignee_rep_id" text,
	"priority" text DEFAULT 'normal' NOT NULL,
	"due_on" date,
	"status" text DEFAULT 'todo' NOT NULL,
	"created_by" text NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "partner_content" ADD CONSTRAINT "partner_content_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_notes" ADD CONSTRAINT "partner_notes_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_profiles" ADD CONSTRAINT "partner_profiles_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_profiles" ADD CONSTRAINT "partner_profiles_manager_rep_id_reps_id_fk" FOREIGN KEY ("manager_rep_id") REFERENCES "public"."reps"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_rewards" ADD CONSTRAINT "partner_rewards_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_tasks" ADD CONSTRAINT "partner_tasks_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_tasks" ADD CONSTRAINT "partner_tasks_assignee_rep_id_reps_id_fk" FOREIGN KEY ("assignee_rep_id") REFERENCES "public"."reps"("id") ON DELETE no action ON UPDATE no action;