CREATE TABLE `agent_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`dcr_enabled` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL
);
