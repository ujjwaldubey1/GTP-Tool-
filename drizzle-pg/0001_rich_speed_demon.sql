CREATE TABLE "sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"token_hash" text NOT NULL,
	"active_workspace_id" text,
	"expires_at" text NOT NULL,
	"created_at" text NOT NULL,
	CONSTRAINT "sessions_token_hash_present" CHECK (length(trim("sessions"."token_hash")) = 64),
	CONSTRAINT "sessions_expires_at_utc" CHECK ("sessions"."expires_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$'),
	CONSTRAINT "sessions_created_at_utc" CHECK ("sessions"."created_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" text NOT NULL,
	CONSTRAINT "users_email_lower" CHECK ("users"."email" = lower("users"."email")),
	CONSTRAINT "users_email_present" CHECK (length(trim("users"."email")) > 0),
	CONSTRAINT "users_name_present" CHECK (length(trim("users"."name")) > 0),
	CONSTRAINT "users_password_hash_present" CHECK (length(trim("users"."password_hash")) > 0),
	CONSTRAINT "users_created_at_utc" CHECK ("users"."created_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"id" serial PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" integer NOT NULL,
	"role" text NOT NULL,
	"created_at" text NOT NULL,
	CONSTRAINT "workspace_members_role_valid" CHECK ("workspace_members"."role" IN ('owner', 'member')),
	CONSTRAINT "workspace_members_created_at_utc" CHECK ("workspace_members"."created_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
CREATE TABLE "workspace_plans" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"plan_tier" text NOT NULL,
	"status" text NOT NULL,
	"stripe_customer_id" text,
	"stripe_subscription_id" text,
	"monthly_enrichment_limit" integer NOT NULL,
	"monthly_draft_limit" integer NOT NULL,
	"monthly_send_limit" integer NOT NULL,
	"allow_live_send" boolean NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "workspace_plans_tier_valid" CHECK ("workspace_plans"."plan_tier" IN ('free', 'byok_pro', 'managed_growth')),
	CONSTRAINT "workspace_plans_status_valid" CHECK ("workspace_plans"."status" IN ('active', 'past_due', 'canceled')),
	CONSTRAINT "workspace_plans_enrichment_limit" CHECK ("workspace_plans"."monthly_enrichment_limit" >= 0),
	CONSTRAINT "workspace_plans_draft_limit" CHECK ("workspace_plans"."monthly_draft_limit" >= 0),
	CONSTRAINT "workspace_plans_send_limit" CHECK ("workspace_plans"."monthly_send_limit" >= 0),
	CONSTRAINT "workspace_plans_updated_at_utc" CHECK ("workspace_plans"."updated_at" ~ '^[0-9]{4}-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$')
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_active_workspace_id_workspaces_id_fk" FOREIGN KEY ("active_workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_plans" ADD CONSTRAINT "workspace_plans_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_unique" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_unique" ON "users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_members_unique" ON "workspace_members" USING btree ("workspace_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_members_user_idx" ON "workspace_members" USING btree ("user_id");