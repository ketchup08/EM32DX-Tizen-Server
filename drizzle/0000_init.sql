CREATE TABLE `certificates` (
	`id` integer PRIMARY KEY NOT NULL,
	`author_subject` text NOT NULL,
	`author_expires` text NOT NULL,
	`distributor_subject` text NOT NULL,
	`distributor_expires` text NOT NULL,
	`duids` text NOT NULL,
	`fingerprint` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "certificates_single_row" CHECK("certificates"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE `panel_battery` (
	`panel_id` text PRIMARY KEY NOT NULL,
	`activity` text NOT NULL,
	`runs` text DEFAULT '[]' NOT NULL,
	`open` integer DEFAULT false NOT NULL,
	`last` text,
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `panel_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`panel_id` text NOT NULL,
	`at` text NOT NULL,
	`event` text NOT NULL,
	`data` text NOT NULL,
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `panel_log_by_panel` ON `panel_log` (`panel_id`,`id`);--> statement-breakpoint
CREATE TABLE `panel_packages` (
	`panel_id` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`size` integer NOT NULL,
	`source` text NOT NULL,
	`built_at` text NOT NULL,
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `panel_playlists` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`panel_id` text NOT NULL,
	`name` text NOT NULL,
	`cursor` integer DEFAULT 0 NOT NULL,
	`taken_at` text,
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `panel_playlists_by_panel` ON `panel_playlists` (`panel_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `panel_playlists_unique_name` ON `panel_playlists` (`panel_id`,"name" COLLATE NOCASE);--> statement-breakpoint
CREATE TABLE `panel_schedulers` (
	`panel_id` text PRIMARY KEY NOT NULL,
	`standby` text NOT NULL,
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `panel_state` (
	`panel_id` text PRIMARY KEY NOT NULL,
	`active` integer DEFAULT false NOT NULL,
	`seen_at` text,
	`build` text,
	`code` text,
	`screen` text,
	`battery` integer,
	`charging` integer,
	`shown` text,
	`asleep` integer DEFAULT false NOT NULL,
	`wake_at` text,
	`slept_at` text,
	`reboot_for` text,
	`reboot_at` text,
	`reboot_tries` integer DEFAULT 0 NOT NULL,
	`installed_at` text,
	`standby` integer DEFAULT true NOT NULL,
	`wakes` text DEFAULT '[]' NOT NULL,
	`scheduler` text,
	`clock_gain` real,
	`clock_set_at` text,
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `panels` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`host` text NOT NULL,
	`pin` text,
	`mac` text,
	`rotation` integer,
	`render_options` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `playlist_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`playlist_id` integer NOT NULL,
	`position` integer NOT NULL,
	`type` text NOT NULL,
	`image` text,
	`url` text,
	`render_options` text DEFAULT '{}' NOT NULL,
	FOREIGN KEY (`playlist_id`) REFERENCES `panel_playlists`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `playlist_entries_by_playlist` ON `playlist_entries` (`playlist_id`,`position`);--> statement-breakpoint
CREATE TABLE `scheduler_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`panel_id` text NOT NULL,
	`position` integer NOT NULL,
	`type` text NOT NULL,
	`cron` text,
	`image` text,
	`url` text,
	`playlist` integer,
	`render_options` text DEFAULT '{}' NOT NULL,
	`set_at` text,
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`playlist`) REFERENCES `panel_playlists`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `scheduler_entries_by_panel` ON `scheduler_entries` (`panel_id`,`position`);--> statement-breakpoint
CREATE TABLE `scheduler_images` (
	`panel_id` text NOT NULL,
	`file_id` text NOT NULL,
	`file_name` text NOT NULL,
	`mime` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`uploaded_at` text NOT NULL,
	PRIMARY KEY(`panel_id`, `file_id`),
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `url_pictures` (
	`panel_id` text NOT NULL,
	`url` text NOT NULL,
	`file_id` text NOT NULL,
	`for_at` text NOT NULL,
	`fetched_at` text NOT NULL,
	PRIMARY KEY(`panel_id`, `url`),
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade
);
