CREATE TABLE `brain_documents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`filename` text NOT NULL,
	`content` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "brain_documents_filename_valid" CHECK("brain_documents"."filename" IN ('icp.md', 'signals.md', 'personas.md', 'proof.md', 'voice.md', 'suppression.md')),
	CONSTRAINT "brain_documents_content_present" CHECK(length("brain_documents"."content") > 0),
	CONSTRAINT "brain_documents_version_valid" CHECK("brain_documents"."version" >= 1),
	CONSTRAINT "brain_documents_updated_by_present" CHECK(length(trim("brain_documents"."updated_by")) > 0),
	CONSTRAINT "brain_documents_updated_at_utc" CHECK("brain_documents"."updated_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brain_documents_workspace_filename_unique` ON `brain_documents` (`workspace_id`,`filename`);
--> statement-breakpoint
CREATE INDEX `brain_documents_workspace_idx` ON `brain_documents` (`workspace_id`);
--> statement-breakpoint
CREATE TABLE `brain_document_revisions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`workspace_id` text DEFAULT 'default' NOT NULL,
	`filename` text NOT NULL,
	`version` integer NOT NULL,
	`content` text NOT NULL,
	`diff_summary` text NOT NULL,
	`updated_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "brain_document_revisions_filename_valid" CHECK("brain_document_revisions"."filename" IN ('icp.md', 'signals.md', 'personas.md', 'proof.md', 'voice.md', 'suppression.md')),
	CONSTRAINT "brain_document_revisions_version_valid" CHECK("brain_document_revisions"."version" >= 1),
	CONSTRAINT "brain_document_revisions_content_present" CHECK(length("brain_document_revisions"."content") > 0),
	CONSTRAINT "brain_document_revisions_diff_present" CHECK(length(trim("brain_document_revisions"."diff_summary")) > 0),
	CONSTRAINT "brain_document_revisions_updated_by_present" CHECK(length(trim("brain_document_revisions"."updated_by")) > 0),
	CONSTRAINT "brain_document_revisions_created_at_utc" CHECK("brain_document_revisions"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brain_document_revisions_unique` ON `brain_document_revisions` (`workspace_id`,`filename`,`version`);
--> statement-breakpoint
CREATE INDEX `brain_document_revisions_workspace_idx` ON `brain_document_revisions` (`workspace_id`,`filename`,`created_at`);
--> statement-breakpoint
CREATE TRIGGER `brain_document_revisions_no_update` BEFORE UPDATE ON `brain_document_revisions`
BEGIN
  SELECT RAISE(ABORT, 'brain_document_revisions are append-only');
END;
--> statement-breakpoint
CREATE TRIGGER `brain_document_revisions_no_delete` BEFORE DELETE ON `brain_document_revisions`
BEGIN
  SELECT RAISE(ABORT, 'brain_document_revisions are append-only');
END;
