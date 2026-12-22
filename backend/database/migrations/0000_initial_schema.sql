CREATE TABLE `activity_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`device_id` integer,
	`action` text NOT NULL,
	`status` text NOT NULL,
	`message` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "activity_status_chk" CHECK("activity_logs"."status" in ('info','success','warning','error'))
);
--> statement-breakpoint
CREATE INDEX `activity_created_idx` ON `activity_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `activity_device_idx` ON `activity_logs` (`device_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_status_idx` ON `activity_logs` (`status`);--> statement-breakpoint
CREATE TABLE `app_settings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`setting_key` text NOT NULL,
	`setting_value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_settings_key_uq` ON `app_settings` (`setting_key`);--> statement-breakpoint
CREATE TABLE `applications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`package_name` text NOT NULL,
	`app_name` text,
	`version` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `applications_package_uq` ON `applications` (`package_name`);--> statement-breakpoint
CREATE TABLE `content_folders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `content_projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `folders_project_name_uq` ON `content_folders` (`project_id`,`name`);--> statement-breakpoint
CREATE TABLE `content_projects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "projects_status_chk" CHECK("content_projects"."status" in ('draft','in_preparation','ready','published','archived'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_name_uq` ON `content_projects` (`name`);--> statement-breakpoint
CREATE TABLE `device_groups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `device_groups_name_uq` ON `device_groups` (`name`);--> statement-breakpoint
CREATE TABLE `devices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`group_id` integer NOT NULL,
	`avd_name` text NOT NULL,
	`android_version` text NOT NULL,
	`api_level` integer,
	`system_image` text NOT NULL,
	`ram_mb` integer NOT NULL,
	`storage_gb` integer NOT NULL,
	`resolution` text NOT NULL,
	`density` integer NOT NULL,
	`status` text DEFAULT 'registered' NOT NULL,
	`adb_serial` text,
	`process_id` integer,
	`worker_id` text,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_started_at` integer,
	FOREIGN KEY (`group_id`) REFERENCES `device_groups`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "devices_ram_chk" CHECK("devices"."ram_mb" > 0),
	CONSTRAINT "devices_storage_chk" CHECK("devices"."storage_gb" > 0),
	CONSTRAINT "devices_status_chk" CHECK("devices"."status" in ('registered','stopped','starting','booting','running','stopping','error','unknown'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `devices_name_uq` ON `devices` (`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `devices_avd_name_uq` ON `devices` (`avd_name`);--> statement-breakpoint
CREATE INDEX `devices_group_idx` ON `devices` (`group_id`);--> statement-breakpoint
CREATE INDEX `devices_status_idx` ON `devices` (`status`);--> statement-breakpoint
CREATE INDEX `devices_worker_idx` ON `devices` (`worker_id`);--> statement-breakpoint
CREATE TABLE `emulator_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`device_id` integer NOT NULL,
	`started_at` integer NOT NULL,
	`stopped_at` integer,
	`exit_status` text,
	`error_message` text,
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_device_idx` ON `emulator_sessions` (`device_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `media_files` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`folder_id` integer,
	`filename` text NOT NULL,
	`file_path` text NOT NULL,
	`media_type` text NOT NULL,
	`file_size` integer NOT NULL,
	`caption` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `content_projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`folder_id`) REFERENCES `content_folders`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "media_type_chk" CHECK("media_files"."media_type" in ('video','image')),
	CONSTRAINT "media_status_chk" CHECK("media_files"."status" in ('draft','in_preparation','ready','published','archived'))
);
--> statement-breakpoint
CREATE INDEX `media_project_idx` ON `media_files` (`project_id`);--> statement-breakpoint
CREATE INDEX `media_folder_idx` ON `media_files` (`folder_id`);--> statement-breakpoint
CREATE TABLE `system_metrics` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`cpu_usage` real NOT NULL,
	`ram_used` real NOT NULL,
	`ram_available` real NOT NULL,
	`ram_percent` real NOT NULL,
	`storage_used` real NOT NULL,
	`storage_available` real NOT NULL,
	`emulator_count` integer DEFAULT 0 NOT NULL,
	`emulator_ram_mb` real DEFAULT 0 NOT NULL,
	`recorded_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `metrics_recorded_idx` ON `system_metrics` (`recorded_at`);