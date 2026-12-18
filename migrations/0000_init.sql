CREATE TABLE `agent_access_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`client_id` text,
	`name` text NOT NULL,
	`token_prefix` text NOT NULL,
	`token_hash` text NOT NULL,
	`scopes_json` text DEFAULT '[]' NOT NULL,
	`expires_at` integer,
	`revoked_at` integer,
	`last_used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_access_tokens_token_hash_unique` ON `agent_access_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_agent_access_tokens_user_created` ON `agent_access_tokens` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_agent_access_tokens_client_created` ON `agent_access_tokens` (`client_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_agent_access_tokens_created` ON `agent_access_tokens` (`created_at`);--> statement-breakpoint
CREATE TABLE `agent_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_id` text,
	`tool_name` text NOT NULL,
	`action` text NOT NULL,
	`outcome` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_agent_audit_logs_created` ON `agent_audit_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_agent_audit_logs_user` ON `agent_audit_logs` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_agent_audit_logs_outcome` ON `agent_audit_logs` (`outcome`);--> statement-breakpoint
CREATE INDEX `idx_agent_audit_logs_tool_name` ON `agent_audit_logs` (`tool_name`);--> statement-breakpoint
CREATE TABLE `agent_handle_mappings` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_id` text NOT NULL,
	`handle` text NOT NULL,
	`target_app_label` text NOT NULL,
	`target_model_name` text NOT NULL,
	`target_id` text NOT NULL,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`token_id`) REFERENCES `agent_access_tokens`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_handle_unique_token_handle` ON `agent_handle_mappings` (`token_id`,`handle`);--> statement-breakpoint
CREATE INDEX `idx_agent_handle_user_last_seen` ON `agent_handle_mappings` (`user_id`,`last_seen_at`);--> statement-breakpoint
CREATE INDEX `idx_agent_handle_handle` ON `agent_handle_mappings` (`handle`);--> statement-breakpoint
CREATE INDEX `idx_agent_handle_mappings_last_seen` ON `agent_handle_mappings` (`last_seen_at`);--> statement-breakpoint
CREATE TABLE `agent_oauth_clients` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`client_secret_hash` text,
	`name` text NOT NULL,
	`redirect_uris_json` text DEFAULT '[]' NOT NULL,
	`allowed_scopes_json` text DEFAULT '[]' NOT NULL,
	`is_public` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_oauth_clients_client_id_unique` ON `agent_oauth_clients` (`client_id`);--> statement-breakpoint
CREATE INDEX `idx_agent_oauth_clients_created` ON `agent_oauth_clients` (`created_at`);--> statement-breakpoint
CREATE TABLE `alumni_email_recipients` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`email` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alumni_email_recipients_legacy_id_unique` ON `alumni_email_recipients` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `alumni_email_recipients_email_unique` ON `alumni_email_recipients` (`email`);--> statement-breakpoint
CREATE TABLE `alumni_submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`full_name` text NOT NULL,
	`graduation_year` integer,
	`operation` text DEFAULT 'CREATE' NOT NULL,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`sheet_reference` text,
	`audit_logged_at` integer,
	`notified_at` integer,
	`synced_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alumni_submissions_sheet_reference_unique` ON `alumni_submissions` (`sheet_reference`);--> statement-breakpoint
CREATE INDEX `idx_alumni_submissions_email` ON `alumni_submissions` (`email`);--> statement-breakpoint
CREATE INDEX `idx_alumni_submissions_synced_created` ON `alumni_submissions` (`synced_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `alumni_sync_state` (
	`id` text PRIMARY KEY NOT NULL,
	`lease_owner` text,
	`lease_expires_at` integer,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `alumni_update_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`email` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alumni_update_tokens_token_unique` ON `alumni_update_tokens` (`token`);--> statement-breakpoint
CREATE INDEX `idx_alumni_tokens_email` ON `alumni_update_tokens` (`email`);--> statement-breakpoint
CREATE INDEX `idx_alumni_tokens_expires_at` ON `alumni_update_tokens` (`expires_at`);--> statement-breakpoint
CREATE TABLE `archive_collections` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`title_sv` text NOT NULL,
	`title_en` text,
	`title_fi` text,
	`collection_type` text DEFAULT 'documents' NOT NULL,
	`hide_for_gulis` integer DEFAULT false NOT NULL,
	`published_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `archive_collections_legacy_id_unique` ON `archive_collections` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `archive_collections_slug_unique` ON `archive_collections` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_archive_collections_type_pub` ON `archive_collections` (`collection_type`,`published_at`);--> statement-breakpoint
CREATE TABLE `archive_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`collection_id` text NOT NULL,
	`title` text NOT NULL,
	`storage_key` text NOT NULL,
	`is_public_file` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`collection_id`) REFERENCES `archive_collections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_archive_documents_collection_pub_created` ON `archive_documents` (`collection_id`,`is_public_file`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `archive_documents_legacy_source_unique` ON `archive_documents` (`legacy_id`,`is_public_file`);--> statement-breakpoint
CREATE TABLE `attendance_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`event_id` text NOT NULL,
	`user_id` text,
	`non_member_id` text,
	`change_type` integer NOT NULL,
	`timestamp` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `attendance_events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`non_member_id`) REFERENCES `attendance_non_members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_changes_legacy_id_unique` ON `attendance_changes` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_attendance_changes_event_time` ON `attendance_changes` (`event_id`,`timestamp`);--> statement-breakpoint
CREATE INDEX `idx_attendance_changes_user` ON `attendance_changes` (`event_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `idx_attendance_changes_user_id` ON `attendance_changes` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_attendance_changes_non_member` ON `attendance_changes` (`event_id`,`non_member_id`);--> statement-breakpoint
CREATE INDEX `idx_attendance_changes_non_member_id` ON `attendance_changes` (`non_member_id`);--> statement-breakpoint
CREATE TABLE `attendance_events` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer,
	`allow_non_members` integer DEFAULT false NOT NULL,
	`code_secret` text NOT NULL,
	`code_validity_seconds` integer DEFAULT 30 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_events_legacy_id_unique` ON `attendance_events` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_events_slug_unique` ON `attendance_events` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_attendance_events_start_at` ON `attendance_events` (`start_at`);--> statement-breakpoint
CREATE TABLE `attendance_non_members` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`name` text NOT NULL,
	`normalized_name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_non_members_legacy_id_unique` ON `attendance_non_members` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_non_members_normalized_name_unique` ON `attendance_non_members` (`normalized_name`);--> statement-breakpoint
CREATE TABLE `attendance_polls` (
	`id` text PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL,
	`event_id` text NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `poll_questions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `attendance_events`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uniq_attendance_poll_question` ON `attendance_polls` (`question_id`);--> statement-breakpoint
CREATE INDEX `idx_attendance_polls_event` ON `attendance_polls` (`event_id`);--> statement-breakpoint
CREATE TABLE `event_billing_configurations` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`event_id` text NOT NULL,
	`integration_type` text DEFAULT 'invoice' NOT NULL,
	`due_date` integer NOT NULL,
	`base_price_cents` integer DEFAULT 0 NOT NULL,
	`price_selector` text,
	`selection_prices_json` text DEFAULT '{}' NOT NULL,
	`currency` text DEFAULT 'EUR' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_billing_configurations_legacy_id_unique` ON `event_billing_configurations` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `event_billing_configurations_event_id_unique` ON `event_billing_configurations` (`event_id`);--> statement-breakpoint
CREATE INDEX `idx_event_billing_configs_created_at` ON `event_billing_configurations` (`created_at`);--> statement-breakpoint
CREATE TABLE `event_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`event_id` text NOT NULL,
	`attendee_id` text NOT NULL,
	`invoice_number` text NOT NULL,
	`reference_number` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`currency` text DEFAULT 'EUR' NOT NULL,
	`invoice_date` integer NOT NULL,
	`due_date` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`attendee_id`) REFERENCES `event_attendees`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_invoices_legacy_id_unique` ON `event_invoices` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `event_invoices_invoice_number_unique` ON `event_invoices` (`invoice_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `event_invoices_reference_number_unique` ON `event_invoices` (`reference_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `uniq_event_invoices_event_attendee` ON `event_invoices` (`event_id`,`attendee_id`);--> statement-breakpoint
CREATE INDEX `idx_event_invoices_event` ON `event_invoices` (`event_id`);--> statement-breakpoint
CREATE INDEX `idx_event_invoices_attendee` ON `event_invoices` (`attendee_id`);--> statement-breakpoint
CREATE INDEX `idx_event_invoices_created_at` ON `event_invoices` (`created_at`);--> statement-breakpoint
CREATE TABLE `bookable_rooms` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`name_sv` text NOT NULL,
	`name_en` text,
	`name_fi` text,
	`description_sv` text DEFAULT '' NOT NULL,
	`description_en` text,
	`description_fi` text,
	`code_generation` integer DEFAULT 1 NOT NULL,
	`rotated_at` integer,
	`bookable_from_minutes` integer,
	`bookable_until_minutes` integer,
	`booking_code_hash` text DEFAULT '' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bookable_rooms_legacy_id_unique` ON `bookable_rooms` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `bookable_rooms_slug_unique` ON `bookable_rooms` (`slug`);--> statement-breakpoint
CREATE TABLE `booking_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`code_instructions` text DEFAULT '' NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `booking_settings_legacy_id_unique` ON `booking_settings` (`legacy_id`);--> statement-breakpoint
CREATE TABLE `room_bookings` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`room_id` text NOT NULL,
	`author_id` text,
	`title` text DEFAULT '' NOT NULL,
	`booker_name` text NOT NULL,
	`booker_email` text NOT NULL,
	`purpose` text DEFAULT '' NOT NULL,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`status` text DEFAULT 'confirmed' NOT NULL,
	`cancel_code_hash` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `bookable_rooms`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `room_bookings_legacy_id_unique` ON `room_bookings` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_room_bookings_room_window` ON `room_bookings` (`room_id`,`starts_at`,`ends_at`);--> statement-breakpoint
CREATE INDEX `idx_room_bookings_starts_created` ON `room_bookings` (`starts_at`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_room_bookings_author` ON `room_bookings` (`author_id`);--> statement-breakpoint
CREATE INDEX `idx_room_bookings_booker_email` ON `room_bookings` (`booker_email`);--> statement-breakpoint
CREATE INDEX `idx_room_bookings_ends_at` ON `room_bookings` (`ends_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `uniq_room_bookings_cancel_code_hash` ON `room_bookings` (`cancel_code_hash`);--> statement-breakpoint
CREATE TABLE `room_closures` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`room_id` text NOT NULL,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `bookable_rooms`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `room_closures_legacy_id_unique` ON `room_closures` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_room_closures_room_window` ON `room_closures` (`room_id`,`starts_at`,`ends_at`);--> statement-breakpoint
CREATE TABLE `ctf_events` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`title_sv` text NOT NULL,
	`title_en` text,
	`title_fi` text,
	`content_sv` text DEFAULT '' NOT NULL,
	`content_en` text,
	`content_fi` text,
	`start_date` integer NOT NULL,
	`end_date` integer NOT NULL,
	`published_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ctf_events_legacy_id_unique` ON `ctf_events` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ctf_events_slug_unique` ON `ctf_events` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_ctf_events_start_date` ON `ctf_events` (`start_date`);--> statement-breakpoint
CREATE INDEX `idx_ctf_events_published_at` ON `ctf_events` (`published_at`);--> statement-breakpoint
CREATE TABLE `ctf_flags` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`ctf_id` text NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`flag_value` text NOT NULL,
	`clues` text DEFAULT '' NOT NULL,
	`solution` text DEFAULT '' NOT NULL,
	`solver_id` text,
	`solved_at` integer,
	FOREIGN KEY (`ctf_id`) REFERENCES `ctf_events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`solver_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ctf_flags_legacy_id_unique` ON `ctf_flags` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uniq_ctf_flags_ctf_slug` ON `ctf_flags` (`ctf_id`,`slug`);--> statement-breakpoint
CREATE INDEX `idx_ctf_flags_ctf_solver` ON `ctf_flags` (`ctf_id`,`solver_id`);--> statement-breakpoint
CREATE INDEX `idx_ctf_flags_solver` ON `ctf_flags` (`solver_id`);--> statement-breakpoint
CREATE TABLE `ctf_guesses` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`ctf_id` text NOT NULL,
	`flag_id` text NOT NULL,
	`user_id` text NOT NULL,
	`guess` text NOT NULL,
	`correct` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`ctf_id`) REFERENCES `ctf_events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`flag_id`) REFERENCES `ctf_flags`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ctf_guesses_legacy_id_unique` ON `ctf_guesses` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_ctf_guesses_ctf_flag` ON `ctf_guesses` (`ctf_id`,`flag_id`);--> statement-breakpoint
CREATE INDEX `idx_ctf_guesses_flag` ON `ctf_guesses` (`flag_id`);--> statement-breakpoint
CREATE INDEX `idx_ctf_guesses_user` ON `ctf_guesses` (`user_id`);--> statement-breakpoint
CREATE TABLE `ctf_post_mortems` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`ctf_id` text NOT NULL,
	`overview` text DEFAULT '' NOT NULL,
	`published_at` integer,
	FOREIGN KEY (`ctf_id`) REFERENCES `ctf_events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ctf_post_mortems_legacy_id_unique` ON `ctf_post_mortems` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ctf_post_mortems_ctf_id_unique` ON `ctf_post_mortems` (`ctf_id`);--> statement-breakpoint
CREATE TABLE `event_attendees` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`event_id` text NOT NULL,
	`original_event_id` text,
	`user_id` text,
	`email` text NOT NULL,
	`first_name` text NOT NULL,
	`last_name` text NOT NULL,
	`anonymous` integer DEFAULT false NOT NULL,
	`attendee_nr` integer NOT NULL,
	`avec_for_id` text,
	`preferences_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`original_event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`avec_for_id`) REFERENCES `event_attendees`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_attendees_legacy_id_unique` ON `event_attendees` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uniq_event_attendees_event_email` ON `event_attendees` (`event_id`,`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `uniq_event_attendees_event_nr` ON `event_attendees` (`event_id`,`attendee_nr`);--> statement-breakpoint
CREATE INDEX `idx_event_attendees_email` ON `event_attendees` (`email`);--> statement-breakpoint
CREATE INDEX `idx_event_attendees_original_event` ON `event_attendees` (`original_event_id`);--> statement-breakpoint
CREATE INDEX `idx_event_attendees_avec_for` ON `event_attendees` (`avec_for_id`);--> statement-breakpoint
CREATE INDEX `idx_event_attendees_user` ON `event_attendees` (`user_id`);--> statement-breakpoint
CREATE TABLE `event_registration_fields` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`event_id` text NOT NULL,
	`name` text NOT NULL,
	`label_sv` text NOT NULL,
	`label_en` text,
	`label_fi` text,
	`field_type` text DEFAULT 'text' NOT NULL,
	`required` integer DEFAULT false NOT NULL,
	`public_info` integer DEFAULT false NOT NULL,
	`hide_for_avec` integer DEFAULT false NOT NULL,
	`choice_list` text,
	`choice_number` integer DEFAULT 10 NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_registration_fields_legacy_id_unique` ON `event_registration_fields` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_event_reg_fields_event_order` ON `event_registration_fields` (`event_id`,`choice_number`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`title_sv` text NOT NULL,
	`title_en` text,
	`title_fi` text,
	`content_sv` text DEFAULT '' NOT NULL,
	`content_en` text,
	`content_fi` text,
	`event_date_start` integer NOT NULL,
	`event_date_end` integer NOT NULL,
	`sign_up_enabled` integer DEFAULT false NOT NULL,
	`require_registration_terms` integer DEFAULT true NOT NULL,
	`sign_up_members_only` integer DEFAULT false NOT NULL,
	`sign_up_open_members` integer,
	`sign_up_open_others` integer,
	`sign_up_deadline` integer,
	`sign_up_cancelling` integer DEFAULT false NOT NULL,
	`sign_up_cancelling_deadline` integer,
	`sign_up_max_participants` integer DEFAULT 0 NOT NULL,
	`attendee_nr_counter` integer DEFAULT 0 NOT NULL,
	`avec_allowed` integer DEFAULT false NOT NULL,
	`passcode` text,
	`captcha_required` integer DEFAULT false NOT NULL,
	`title_shine` integer DEFAULT false NOT NULL,
	`template` text,
	`redirect_link` text,
	`background_image_key` text,
	`background_image_layout` text DEFAULT 'full' NOT NULL,
	`background_image_color` text,
	`parent_event_id` text,
	`author_id` text,
	`published_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`parent_event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`author_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `events_legacy_id_unique` ON `events` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `events_slug_unique` ON `events` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_events_published_start` ON `events` (`published_at`,`event_date_start`);--> statement-breakpoint
CREATE INDEX `idx_events_start` ON `events` (`event_date_start`);--> statement-breakpoint
CREATE INDEX `idx_events_parent` ON `events` (`parent_event_id`);--> statement-breakpoint
CREATE INDEX `idx_events_author` ON `events` (`author_id`);--> statement-breakpoint
CREATE TABLE `exam_archives` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`course_code` text,
	`hide_for_gulis` integer DEFAULT false NOT NULL,
	`published_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exam_archives_legacy_id_unique` ON `exam_archives` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `exam_archives_slug_unique` ON `exam_archives` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_exam_archives_title` ON `exam_archives` (`title`);--> statement-breakpoint
CREATE INDEX `idx_exam_archives_published_at` ON `exam_archives` (`published_at`);--> statement-breakpoint
CREATE TABLE `exam_bank_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`require_sign_in` integer DEFAULT true NOT NULL,
	`password_hash` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `exam_files` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`archive_id` text NOT NULL,
	`title` text NOT NULL,
	`storage_key` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`archive_id`) REFERENCES `exam_archives`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exam_files_legacy_id_unique` ON `exam_files` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_exam_files_archive_created` ON `exam_files` (`archive_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_exam_files_storage_key` ON `exam_files` (`storage_key`);--> statement-breakpoint
CREATE TABLE `expense_claims` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`submitted_by_id` text,
	`recipient_name` text NOT NULL,
	`description` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`payment_method` text NOT NULL,
	`bank_account` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`reviewed_by_id` text,
	`reviewed_at` integer,
	`decision_note` text DEFAULT '' NOT NULL,
	`signature_id` text,
	`signed_by_id` text,
	`treasurer_signature_date` integer,
	`paid_at` integer,
	`pdf_storage_key` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`submitted_by_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`reviewed_by_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`signature_id`) REFERENCES `expense_signatures`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`signed_by_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `expense_claims_legacy_id_unique` ON `expense_claims` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_expense_claims_submitter_created` ON `expense_claims` (`submitted_by_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_expense_claims_reviewed_by` ON `expense_claims` (`reviewed_by_id`);--> statement-breakpoint
CREATE INDEX `idx_expense_claims_signature` ON `expense_claims` (`signature_id`);--> statement-breakpoint
CREATE INDEX `idx_expense_claims_signed_by` ON `expense_claims` (`signed_by_id`);--> statement-breakpoint
CREATE INDEX `idx_expense_claims_paid_at` ON `expense_claims` (`paid_at`);--> statement-breakpoint
CREATE INDEX `idx_expense_claims_status` ON `expense_claims` (`status`);--> statement-breakpoint
CREATE INDEX `idx_expense_claims_created` ON `expense_claims` (`created_at`);--> statement-breakpoint
CREATE TABLE `expense_receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`claim_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`claim_id`) REFERENCES `expense_claims`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `expense_receipts_legacy_id_unique` ON `expense_receipts` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `expense_receipts_storage_key_unique` ON `expense_receipts` (`storage_key`);--> statement-breakpoint
CREATE INDEX `idx_expense_receipts_claim` ON `expense_receipts` (`claim_id`);--> statement-breakpoint
CREATE TABLE `expense_signatures` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`name` text NOT NULL,
	`storage_key` text NOT NULL,
	`scale` integer DEFAULT 100 NOT NULL,
	`is_active` integer DEFAULT false NOT NULL,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `expense_signatures_legacy_id_unique` ON `expense_signatures` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `expense_signatures_storage_key_unique` ON `expense_signatures` (`storage_key`);--> statement-breakpoint
CREATE INDEX `idx_expense_signatures_created_by` ON `expense_signatures` (`created_by_id`);--> statement-breakpoint
CREATE INDEX `idx_expense_signatures_active` ON `expense_signatures` (`is_active`);--> statement-breakpoint
CREATE TABLE `feedback_recipients` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`email` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_recipients_legacy_id_unique` ON `feedback_recipients` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_recipients_email_unique` ON `feedback_recipients` (`email`);--> statement-breakpoint
CREATE TABLE `feedback_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`intro_text_sv` text DEFAULT '' NOT NULL,
	`intro_text_en` text DEFAULT '' NOT NULL,
	`intro_text_fi` text DEFAULT '' NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `feedback_submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`email` text,
	`message` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_submissions_legacy_id_unique` ON `feedback_submissions` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_feedback_submissions_created` ON `feedback_submissions` (`created_at`);--> statement-breakpoint
CREATE TABLE `functionary_assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`role_id` text NOT NULL,
	`user_id` text,
	`display_name` text NOT NULL,
	`year` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `functionary_roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `functionary_assignments_legacy_id_unique` ON `functionary_assignments` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_functionary_assignments_year` ON `functionary_assignments` (`year`);--> statement-breakpoint
CREATE INDEX `idx_functionary_assignments_role` ON `functionary_assignments` (`role_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uniq_functionary_member_role_year` ON `functionary_assignments` (`user_id`,`role_id`,`year`);--> statement-breakpoint
CREATE TABLE `functionary_roles` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`title_sv` text NOT NULL,
	`title_en` text,
	`title_fi` text,
	`is_board` integer DEFAULT false NOT NULL,
	`is_tutor` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `functionary_roles_legacy_id_unique` ON `functionary_roles` (`legacy_id`);--> statement-breakpoint
CREATE TABLE `gallery_albums` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`title_sv` text NOT NULL,
	`title_en` text,
	`title_fi` text,
	`year` integer DEFAULT 2026 NOT NULL,
	`cover_photo_key` text,
	`redirect_url` text,
	`members_only` integer DEFAULT true NOT NULL,
	`hide_for_gulis` integer DEFAULT false NOT NULL,
	`published_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gallery_albums_legacy_id_unique` ON `gallery_albums` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `gallery_albums_slug_unique` ON `gallery_albums` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_gallery_albums_published` ON `gallery_albums` (`published_at`);--> statement-breakpoint
CREATE INDEX `idx_gallery_albums_year_published` ON `gallery_albums` (`year`,`published_at`);--> statement-breakpoint
CREATE TABLE `gallery_photos` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`album_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`thumbnail_key` text,
	`caption_sv` text,
	`caption_en` text,
	`caption_fi` text,
	`width` integer,
	`height` integer,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`album_id`) REFERENCES `gallery_albums`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gallery_photos_legacy_id_unique` ON `gallery_photos` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_gallery_photos_album_order_created` ON `gallery_photos` (`album_id`,`sort_order`,`created_at`);--> statement-breakpoint
CREATE TABLE `harassment_recipients` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`email` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `harassment_recipients_legacy_id_unique` ON `harassment_recipients` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `harassment_recipients_email_unique` ON `harassment_recipients` (`email`);--> statement-breakpoint
CREATE TABLE `harassment_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`email` text,
	`message` text NOT NULL,
	`is_reviewed` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `harassment_reports_legacy_id_unique` ON `harassment_reports` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_harassment_reports_created` ON `harassment_reports` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_harassment_reports_reviewed_created` ON `harassment_reports` (`is_reviewed`,`created_at`);--> statement-breakpoint
CREATE TABLE `klotter_posts` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`pseudonym` text NOT NULL,
	`content` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `klotter_posts_legacy_id_unique` ON `klotter_posts` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_klotter_posts_created` ON `klotter_posts` (`created_at`);--> statement-breakpoint
CREATE TABLE `lucia_candidates` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`img_url` text DEFAULT '' NOT NULL,
	`poll_url` text DEFAULT '' NOT NULL,
	`published_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lucia_candidates_legacy_id_unique` ON `lucia_candidates` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `lucia_candidates_slug_unique` ON `lucia_candidates` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_lucia_candidates_published` ON `lucia_candidates` (`published_at`);--> statement-breakpoint
CREATE TABLE `member_profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`first_name` text DEFAULT '' NOT NULL,
	`last_name` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	`postal_code` text DEFAULT '' NOT NULL,
	`city` text DEFAULT '' NOT NULL,
	`country` text DEFAULT 'Finland' NOT NULL,
	`year_of_admission` integer,
	`membership_type_id` text,
	`archive_access_eligible` integer DEFAULT false NOT NULL,
	`gdpr_anonymized_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`membership_type_id`) REFERENCES `membership_types`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_member_profiles_membership_type` ON `member_profiles` (`membership_type_id`);--> statement-breakpoint
CREATE TABLE `membership_types` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`name` text NOT NULL,
	`permission_profile` text DEFAULT 'ordinary' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `membership_types_legacy_id_unique` ON `membership_types` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `membership_types_name_unique` ON `membership_types` (`name`);--> statement-breakpoint
CREATE TABLE `subscription_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`user_id` text NOT NULL,
	`subscription_id` text NOT NULL,
	`date_paid` integer NOT NULL,
	`date_expires` integer,
	`amount_paid_cents` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`subscription_id`) REFERENCES `subscriptions`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscription_payments_legacy_id_unique` ON `subscription_payments` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_subscription_payments_user_paid` ON `subscription_payments` (`user_id`,`date_paid`);--> statement-breakpoint
CREATE INDEX `idx_subscription_payments_subscription` ON `subscription_payments` (`subscription_id`);--> statement-breakpoint
CREATE INDEX `idx_subscription_payments_date_paid` ON `subscription_payments` (`date_paid`);--> statement-breakpoint
CREATE INDEX `idx_subscription_payments_expires` ON `subscription_payments` (`date_expires`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`name` text NOT NULL,
	`price_cents` integer DEFAULT 0 NOT NULL,
	`does_expire` integer DEFAULT true NOT NULL,
	`renewal_scale` text,
	`renewal_period` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_legacy_id_unique` ON `subscriptions` (`legacy_id`);--> statement-breakpoint
CREATE TABLE `ad_banners` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`name` text NOT NULL,
	`target_url` text NOT NULL,
	`image_url` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ad_banners_legacy_id_unique` ON `ad_banners` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_ad_banners_active_order` ON `ad_banners` (`is_active`,`sort_order`);--> statement-breakpoint
CREATE TABLE `instagram_embeds` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`embed_url` text NOT NULL,
	`image_url` text DEFAULT '' NOT NULL,
	`caption` text DEFAULT '' NOT NULL,
	`published_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `instagram_embeds_legacy_id_unique` ON `instagram_embeds` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `instagram_embeds_embed_url_unique` ON `instagram_embeds` (`embed_url`);--> statement-breakpoint
CREATE INDEX `idx_instagram_embeds_published` ON `instagram_embeds` (`published_at`);--> statement-breakpoint
CREATE TABLE `navigation_items` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`parent_key` text,
	`label_sv` text NOT NULL,
	`label_en` text,
	`label_fi` text,
	`href` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`members_only` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `navigation_items_legacy_id_unique` ON `navigation_items` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_navigation_items_order` ON `navigation_items` (`parent_key`,`sort_order`);--> statement-breakpoint
CREATE TABLE `news_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`name_sv` text NOT NULL,
	`name_en` text,
	`name_fi` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `news_categories_legacy_id_unique` ON `news_categories` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `news_categories_slug_unique` ON `news_categories` (`slug`);--> statement-breakpoint
CREATE TABLE `news_posts` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`category_id` text,
	`title_sv` text NOT NULL,
	`title_en` text,
	`title_fi` text,
	`body_sv` text DEFAULT '' NOT NULL,
	`body_en` text,
	`body_fi` text,
	`title_shine` integer DEFAULT false NOT NULL,
	`author_id` text,
	`published_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `news_categories`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`author_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `news_posts_legacy_id_unique` ON `news_posts` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `news_posts_slug_unique` ON `news_posts` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_news_posts_published` ON `news_posts` (`published_at`);--> statement-breakpoint
CREATE INDEX `idx_news_posts_updated_id` ON `news_posts` (`updated_at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_news_posts_category` ON `news_posts` (`category_id`);--> statement-breakpoint
CREATE INDEX `idx_news_posts_author` ON `news_posts` (`author_id`);--> statement-breakpoint
CREATE TABLE `static_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`title_sv` text NOT NULL,
	`title_en` text,
	`title_fi` text,
	`body_sv` text DEFAULT '' NOT NULL,
	`body_en` text,
	`body_fi` text,
	`members_only` integer DEFAULT false NOT NULL,
	`published` integer DEFAULT true NOT NULL,
	`background_image_key` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `static_pages_legacy_id_unique` ON `static_pages` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `static_pages_slug_unique` ON `static_pages` (`slug`);--> statement-breakpoint
CREATE TABLE `poll_choices` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`question_id` text NOT NULL,
	`label_sv` text NOT NULL,
	`label_en` text,
	`label_fi` text,
	`votes` integer DEFAULT 0 NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `poll_questions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `poll_choices_legacy_id_unique` ON `poll_choices` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_poll_choices_question` ON `poll_choices` (`question_id`);--> statement-breakpoint
CREATE TABLE `poll_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`question_sv` text NOT NULL,
	`question_en` text,
	`question_fi` text,
	`restriction` text DEFAULT 'members' NOT NULL,
	`allow_multiple` integer DEFAULT false NOT NULL,
	`required_multiple_choices` integer,
	`show_results` integer DEFAULT false NOT NULL,
	`ended` integer DEFAULT false NOT NULL,
	`published_at` integer,
	`closes_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `poll_questions_legacy_id_unique` ON `poll_questions` (`legacy_id`);--> statement-breakpoint
CREATE INDEX `idx_poll_questions_published` ON `poll_questions` (`published_at`);--> statement-breakpoint
CREATE INDEX `idx_poll_questions_created` ON `poll_questions` (`created_at`);--> statement-breakpoint
CREATE TABLE `poll_votes` (
	`id` text PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL,
	`choice_id` text,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `poll_questions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`choice_id`) REFERENCES `poll_choices`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uniq_poll_votes_question_user` ON `poll_votes` (`question_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `idx_poll_votes_choice` ON `poll_votes` (`choice_id`);--> statement-breakpoint
CREATE INDEX `idx_poll_votes_user` ON `poll_votes` (`user_id`);--> statement-breakpoint
CREATE TABLE `publication_collection_allowed_types` (
	`id` text PRIMARY KEY NOT NULL,
	`collection_id` text NOT NULL,
	`membership_type_id` text NOT NULL,
	FOREIGN KEY (`collection_id`) REFERENCES `publication_collections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`membership_type_id`) REFERENCES `membership_types`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uniq_pub_collection_mt` ON `publication_collection_allowed_types` (`collection_id`,`membership_type_id`);--> statement-breakpoint
CREATE INDEX `idx_pub_collection_mt_membership_type` ON `publication_collection_allowed_types` (`membership_type_id`);--> statement-breakpoint
CREATE TABLE `publication_collections` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`slug` text NOT NULL,
	`title_sv` text NOT NULL,
	`title_en` text,
	`title_fi` text,
	`description` text DEFAULT '' NOT NULL,
	`cover_image_key` text,
	`access_mode` text DEFAULT 'public' NOT NULL,
	`password_hash` text,
	`is_active` integer DEFAULT true NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `publication_collections_legacy_id_unique` ON `publication_collections` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `publication_collections_slug_unique` ON `publication_collections` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_pub_collections_order` ON `publication_collections` (`sort_order`);--> statement-breakpoint
CREATE TABLE `publications` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`collection_id` text NOT NULL,
	`slug` text NOT NULL,
	`title_sv` text NOT NULL,
	`title_en` text,
	`title_fi` text,
	`description` text DEFAULT '' NOT NULL,
	`storage_key` text,
	`redirect_url` text,
	`cover_image_key` text,
	`is_public` integer DEFAULT true NOT NULL,
	`requires_login` integer DEFAULT false NOT NULL,
	`published_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`collection_id`) REFERENCES `publication_collections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `publications_legacy_id_unique` ON `publications` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `publications_slug_unique` ON `publications` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_publications_collection_pub` ON `publications` (`collection_id`,`published_at`);--> statement-breakpoint
CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_account_user_id` ON `account` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uniq_account_provider_account` ON `account` (`provider_id`,`account_id`);--> statement-breakpoint
CREATE TABLE `auth_backup_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`code_hash` text NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_auth_backup_codes_user` ON `auth_backup_codes` (`user_id`);--> statement-breakpoint
CREATE TABLE `auth_rate_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`reset_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_auth_rate_limits_reset_at` ON `auth_rate_limits` (`reset_at`);--> statement-breakpoint
CREATE TABLE `passkey` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`public_key` text NOT NULL,
	`user_id` text NOT NULL,
	`credential_id` text NOT NULL,
	`counter` integer DEFAULT 0 NOT NULL,
	`device_type` text DEFAULT 'singleDevice' NOT NULL,
	`backed_up` integer DEFAULT false NOT NULL,
	`transports` text,
	`created_at` integer,
	`last_used_at` integer,
	`aaguid` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `passkey_credential_id_unique` ON `passkey` (`credential_id`);--> statement-breakpoint
CREATE INDEX `idx_passkey_user_id` ON `passkey` (`user_id`);--> statement-breakpoint
CREATE TABLE `passkey_credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`credential_id` text NOT NULL,
	`public_key_spki` text NOT NULL,
	`algorithm` text DEFAULT 'ES256' NOT NULL,
	`name` text DEFAULT 'Passkey' NOT NULL,
	`counter` integer DEFAULT 0 NOT NULL,
	`transports_json` text DEFAULT '[]' NOT NULL,
	`backed_up` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `passkey_credentials_credential_id_unique` ON `passkey_credentials` (`credential_id`);--> statement-breakpoint
CREATE INDEX `idx_passkey_credentials_user` ON `passkey_credentials` (`user_id`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE INDEX `idx_session_user_id` ON `session` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_session_expires_at` ON `session` (`expires_at`);--> statement-breakpoint
CREATE TABLE `two_factor` (
	`id` text PRIMARY KEY NOT NULL,
	`secret` text NOT NULL,
	`backup_codes` text NOT NULL,
	`verified` integer DEFAULT false NOT NULL,
	`failed_verification_count` integer DEFAULT 0 NOT NULL,
	`locked_until` integer,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_two_factor_user_id` ON `two_factor` (`user_id`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`username` text,
	`display_username` text,
	`two_factor_enabled` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT false NOT NULL,
	`is_superuser` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_legacy_id_unique` ON `user` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_username_unique` ON `user` (`username`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer,
	`updated_at` integer
);
--> statement-breakpoint
CREATE INDEX `idx_verification_identifier` ON `verification` (`identifier`);--> statement-breakpoint
CREATE INDEX `idx_verification_expires_at` ON `verification` (`expires_at`);--> statement-breakpoint
CREATE TABLE `webauthn_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`purpose` text NOT NULL,
	`subject_key` text NOT NULL,
	`challenge` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_webauthn_challenges_expires_at` ON `webauthn_challenges` (`expires_at`);--> statement-breakpoint
CREATE TABLE `job_idempotency` (
	`key` text PRIMARY KEY NOT NULL,
	`job_type` text NOT NULL,
	`message_id` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_job_idempotency_updated_at` ON `job_idempotency` (`updated_at`);--> statement-breakpoint
CREATE TABLE `admin_audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_user_id` text,
	`action` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`summary` text NOT NULL,
	`details_json` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_admin_audit_log_created_at` ON `admin_audit_log` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_admin_audit_log_target` ON `admin_audit_log` (`target_type`,`target_id`);--> statement-breakpoint
CREATE INDEX `idx_admin_audit_log_actor_created` ON `admin_audit_log` (`actor_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_admin_audit_log_action` ON `admin_audit_log` (`action`);--> statement-breakpoint
CREATE TABLE `member_permissions` (
	`user_id` text NOT NULL,
	`permission_key` text NOT NULL,
	`granted_by` text,
	`granted_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `permission_key`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`permission_key`) REFERENCES `permissions`(`key`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`granted_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_member_permissions_key` ON `member_permissions` (`permission_key`);--> statement-breakpoint
CREATE INDEX `idx_member_permissions_granted_by` ON `member_permissions` (`granted_by`);--> statement-breakpoint
CREATE TABLE `permission_seed_state` (
	`association_id` text PRIMARY KEY NOT NULL,
	`seeded_at` integer NOT NULL,
	`version` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `permissions` (
	`key` text PRIMARY KEY NOT NULL,
	`area` text NOT NULL,
	`resource` text NOT NULL,
	`action` text NOT NULL,
	`label` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `staff_group_members` (
	`user_id` text NOT NULL,
	`group_id` text NOT NULL,
	`assigned_by` text,
	`assigned_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `group_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `staff_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assigned_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_staff_group_members_group` ON `staff_group_members` (`group_id`);--> statement-breakpoint
CREATE INDEX `idx_staff_group_members_assigned_by` ON `staff_group_members` (`assigned_by`);--> statement-breakpoint
CREATE TABLE `staff_group_permissions` (
	`group_id` text NOT NULL,
	`permission_key` text NOT NULL,
	PRIMARY KEY(`group_id`, `permission_key`),
	FOREIGN KEY (`group_id`) REFERENCES `staff_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`permission_key`) REFERENCES `permissions`(`key`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_staff_group_permissions_key` ON `staff_group_permissions` (`permission_key`);--> statement-breakpoint
CREATE TABLE `staff_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`legacy_id` integer,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`is_system` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_groups_legacy_id_unique` ON `staff_groups` (`legacy_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `staff_groups_name_unique` ON `staff_groups` (`name`);