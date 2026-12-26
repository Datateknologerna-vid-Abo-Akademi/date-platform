CREATE INDEX `idx_attendance_changes_event_user_time` ON `attendance_changes` (`event_id`,`user_id`,`timestamp`);--> statement-breakpoint
CREATE INDEX `idx_events_published_end` ON `events` (`published_at`,`event_date_end`);--> statement-breakpoint
CREATE INDEX `idx_subscription_payments_user_expires` ON `subscription_payments` (`user_id`,`date_expires`);--> statement-breakpoint
CREATE INDEX `idx_news_categories_name_sv` ON `news_categories` (`name_sv`);--> statement-breakpoint
CREATE INDEX `idx_news_posts_category_published` ON `news_posts` (`category_id`,`published_at`);