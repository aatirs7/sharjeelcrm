CREATE TABLE "ops_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid,
	"action" text NOT NULL,
	"actor" text NOT NULL,
	"detail" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ops_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"lead_id" uuid,
	"order_id" uuid,
	"channel_id" text,
	"channel_name" text,
	"since" timestamp with time zone NOT NULL,
	"baseline" boolean DEFAULT false NOT NULL,
	"category" text,
	"urgency" text,
	"summary" text,
	"needs_reply" boolean,
	"ai_for_message_id" text,
	"ai_error" text,
	"draft_text" text,
	"draft_next_step" text,
	"draft_reason" text,
	"draft_escalate" boolean,
	"drafted_at" timestamp with time zone,
	"alerted_at" timestamp with time zone,
	"alert_count" integer DEFAULT 0 NOT NULL,
	"sending_at" timestamp with time zone,
	"snoozed_until" timestamp with time zone,
	"escalated_at" timestamp with time zone,
	"escalated_by" text,
	"escalation_note" text,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ops_items_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "ops_ticket_scans" (
	"channel_id" text PRIMARY KEY NOT NULL,
	"channel_name" text NOT NULL,
	"lead_id" uuid,
	"last_message_id" text,
	"last_side" text,
	"waiting_since" timestamp with time zone,
	"waiting_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"probably_done" boolean DEFAULT false NOT NULL,
	"customer_unknown" boolean DEFAULT false NOT NULL,
	"handover_at" timestamp with time zone,
	"handover_message_id" text,
	"sent_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"scanned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ops_events" ADD CONSTRAINT "ops_events_item_id_ops_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."ops_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_items" ADD CONSTRAINT "ops_items_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_items" ADD CONSTRAINT "ops_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_ticket_scans" ADD CONSTRAINT "ops_ticket_scans_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;