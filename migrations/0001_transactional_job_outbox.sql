CREATE TABLE `job_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`job_type` text NOT NULL,
	`payload_json` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`dispatched_at` integer
);
--> statement-breakpoint
CREATE INDEX `idx_job_outbox_status_next_attempt` ON `job_outbox` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `idx_job_outbox_updated_at` ON `job_outbox` (`updated_at`);--> statement-breakpoint
ALTER TABLE `alumni_submissions` ADD `sync_failed_at` integer;--> statement-breakpoint
CREATE INDEX `idx_alumni_submissions_sync_failed_at` ON `alumni_submissions` (`sync_failed_at`);