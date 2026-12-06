CREATE TABLE "login_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ip_key" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
