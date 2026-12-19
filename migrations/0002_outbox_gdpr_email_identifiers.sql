ALTER TABLE `job_outbox` ADD `recipient_email` text;--> statement-breakpoint
ALTER TABLE `job_outbox` ADD `subject_email` text;--> statement-breakpoint
CREATE INDEX `idx_job_outbox_recipient_email_status` ON `job_outbox` (`recipient_email`,`status`);--> statement-breakpoint
CREATE INDEX `idx_job_outbox_subject_email_status` ON `job_outbox` (`subject_email`,`status`);