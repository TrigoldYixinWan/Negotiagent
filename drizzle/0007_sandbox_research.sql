CREATE TABLE `sandbox_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`scenario_id` text NOT NULL,
	`session_id` text NOT NULL,
	`split` text NOT NULL,
	`snapshot_json` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_sandbox_case_split` ON `sandbox_cases` (`split`);--> statement-breakpoint
CREATE TABLE `sandbox_future_dialogue` (
	`case_id` text PRIMARY KEY NOT NULL,
	`payload_json` text NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `sandbox_cases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sandbox_records` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`payload_json` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_sandbox_record_kind` ON `sandbox_records` (`kind`);--> statement-breakpoint
CREATE TABLE `sandbox_references` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`content_hash` text NOT NULL,
	`payload_json` text NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `sandbox_cases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sandbox_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`reference_id` text NOT NULL,
	`manifest_json` text NOT NULL,
	`report_json` text NOT NULL,
	`feedback_json` text NOT NULL,
	FOREIGN KEY (`reference_id`) REFERENCES `sandbox_references`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `session_assistant_graphs` (
	`preparation_run_id` text PRIMARY KEY NOT NULL,
	`graph_json` text NOT NULL,
	FOREIGN KEY (`preparation_run_id`) REFERENCES `live_session_preparations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TRIGGER sandbox_reference_immutable_update BEFORE UPDATE ON sandbox_references
BEGIN SELECT RAISE(ABORT, 'Reference graphs are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER sandbox_reference_immutable_delete BEFORE DELETE ON sandbox_references
BEGIN SELECT RAISE(ABORT, 'Reference graphs are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER sandbox_split_isolation BEFORE INSERT ON sandbox_cases
WHEN EXISTS (SELECT 1 FROM sandbox_cases WHERE (scenario_id = NEW.scenario_id OR session_id = NEW.session_id) AND split != NEW.split)
BEGIN SELECT RAISE(ABORT, 'Scenario/session split leakage'); END;
--> statement-breakpoint
CREATE TRIGGER sandbox_case_immutable_update BEFORE UPDATE ON sandbox_cases
BEGIN SELECT RAISE(ABORT, 'Case snapshots are immutable'); END;
