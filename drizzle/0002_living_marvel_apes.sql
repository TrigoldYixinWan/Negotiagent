CREATE TABLE `interaction_events` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`node_id` text,
	`event_type` text NOT NULL,
	`value` text NOT NULL,
	`sequence` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `live_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_interaction_events_session_sequence` ON `interaction_events` (`session_id`,`sequence`);--> statement-breakpoint
CREATE TABLE `interaction_nodes` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`parent_node_id` text,
	`turn_index` integer,
	`lane` text NOT NULL,
	`kind` text NOT NULL,
	`node_key` text NOT NULL,
	`path` text NOT NULL,
	`position` integer NOT NULL,
	`content` text NOT NULL,
	`attitude` text DEFAULT 'neutral' NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `live_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_interaction_nodes_session_key` ON `interaction_nodes` (`session_id`,`node_key`);--> statement-breakpoint
CREATE INDEX `idx_interaction_nodes_session_lane_position` ON `interaction_nodes` (`session_id`,`lane`,`position`);--> statement-breakpoint
CREATE TABLE `live_chat_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`turn_index` integer NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `live_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_live_chat_session_turn_role` ON `live_chat_messages` (`session_id`,`turn_index`,`role`);--> statement-breakpoint
CREATE TABLE `live_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`mode` text DEFAULT 'smart' NOT NULL,
	`active_stage` text DEFAULT 'prepare' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_live_sessions_updated` ON `live_sessions` (`updated_at`);