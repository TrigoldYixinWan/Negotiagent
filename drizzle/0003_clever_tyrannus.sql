PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_interaction_events` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`node_id` text,
	`client_event_id` text,
	`event_type` text NOT NULL,
	`value` text NOT NULL,
	`sequence` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `live_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`node_id`) REFERENCES `interaction_nodes`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_interaction_events`("id", "session_id", "node_id", "client_event_id", "event_type", "value", "sequence", "created_at") SELECT "id", "session_id", "node_id", NULL, "event_type", "value", "sequence", "created_at" FROM `interaction_events`;--> statement-breakpoint
DROP TABLE `interaction_events`;--> statement-breakpoint
ALTER TABLE `__new_interaction_events` RENAME TO `interaction_events`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_interaction_events_session_sequence` ON `interaction_events` (`session_id`,`sequence`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_interaction_events_session_client_event` ON `interaction_events` (`session_id`,`client_event_id`);--> statement-breakpoint
CREATE TABLE `__new_interaction_nodes` (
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
	FOREIGN KEY (`session_id`) REFERENCES `live_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_node_id`) REFERENCES `interaction_nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_interaction_nodes`("id", "session_id", "parent_node_id", "turn_index", "lane", "kind", "node_key", "path", "position", "content", "attitude", "metadata_json", "created_at", "updated_at") SELECT "id", "session_id", "parent_node_id", "turn_index", "lane", "kind", "node_key", "path", "position", "content", "attitude", "metadata_json", "created_at", "updated_at" FROM `interaction_nodes`;--> statement-breakpoint
DROP TABLE `interaction_nodes`;--> statement-breakpoint
ALTER TABLE `__new_interaction_nodes` RENAME TO `interaction_nodes`;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_interaction_nodes_session_key` ON `interaction_nodes` (`session_id`,`node_key`);--> statement-breakpoint
CREATE INDEX `idx_interaction_nodes_session_lane_position` ON `interaction_nodes` (`session_id`,`lane`,`position`);--> statement-breakpoint
CREATE INDEX `idx_interaction_nodes_session_turn_position` ON `interaction_nodes` (`session_id`,`turn_index`,`position`);
