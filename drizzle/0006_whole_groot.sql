CREATE TABLE `live_session_preparations` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`segment_id` text NOT NULL,
	`run_index` integer NOT NULL,
	`client_event_id` text,
	`status` text DEFAULT 'preparing' NOT NULL,
	`model` text,
	`fallback_used` integer DEFAULT false NOT NULL,
	`document_count` integer DEFAULT 0 NOT NULL,
	`source_character_count` integer DEFAULT 0 NOT NULL,
	`context_manifest_json` text DEFAULT '[]' NOT NULL,
	`brief_json` text DEFAULT '{}' NOT NULL,
	`modules_json` text DEFAULT '{}' NOT NULL,
	`source_index_json` text DEFAULT '[]' NOT NULL,
	`error` text,
	`created_at` integer NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`session_id`) REFERENCES `live_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_live_preparations_session_run` ON `live_session_preparations` (`session_id`,`run_index`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_live_preparations_session_client_event` ON `live_session_preparations` (`session_id`,`client_event_id`);--> statement-breakpoint
CREATE INDEX `idx_live_preparations_session_created` ON `live_session_preparations` (`session_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `interaction_events` ADD `preparation_run_id` text;--> statement-breakpoint
CREATE INDEX `idx_interaction_events_session_preparation` ON `interaction_events` (`session_id`,`preparation_run_id`,`sequence`);--> statement-breakpoint
ALTER TABLE `interaction_nodes` ADD `preparation_run_id` text;--> statement-breakpoint
CREATE INDEX `idx_interaction_nodes_session_preparation` ON `interaction_nodes` (`session_id`,`preparation_run_id`,`position`);--> statement-breakpoint
ALTER TABLE `live_chat_messages` ADD `preparation_run_id` text;--> statement-breakpoint
CREATE INDEX `idx_live_chat_session_preparation` ON `live_chat_messages` (`session_id`,`preparation_run_id`,`turn_index`);--> statement-breakpoint
ALTER TABLE `live_sessions` ADD `preparation_status` text DEFAULT 'unprepared' NOT NULL;--> statement-breakpoint
ALTER TABLE `live_sessions` ADD `current_preparation_run_id` text;--> statement-breakpoint
ALTER TABLE `live_sessions` ADD `preparation_run_index` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `live_sessions` ADD `preparation_started_at` integer;--> statement-breakpoint
ALTER TABLE `live_sessions` ADD `preparation_completed_at` integer;--> statement-breakpoint
ALTER TABLE `live_sessions` ADD `preparation_error` text;