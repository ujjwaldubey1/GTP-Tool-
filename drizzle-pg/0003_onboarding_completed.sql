ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "onboarding_completed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "inbound_leads" SET "route_bucket" = 'icp_priority' WHERE "route_bucket" = 'web3_audit_priority';--> statement-breakpoint
UPDATE "inbound_leads" SET "route_bucket" = 'specialist_review' WHERE "route_bucket" = 'security_review';
