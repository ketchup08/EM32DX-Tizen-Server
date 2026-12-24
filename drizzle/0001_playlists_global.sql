-- Playlists go global: `playlists` (id, name) + `panel_playlist_rotation`
-- (panel_id, playlist_id, cursor, taken_at). The old `panel_playlists` table
-- (one row per panel playlist, with its cursor) is replaced: its rows become
-- the global playlists and their per-panel cursors become rotation rows.
-- Playlist pictures (scheduler_images) move from being panel-owned to being
-- owned by a playlist (playlist_id), with exactly one owner per row.
--
-- This migration only changes the shape: the old tables are renamed to
-- `*_legacy` and the new ones are empty, and
-- migratePlaylists() (src/lib/migrate-playlists.ts, called when the server
-- starts) copies the rows across — renaming duplicate playlist names,
-- moving the playlist-owned picture bytes into playlists/<playlistId>/ — and
-- drops the legacy tables. A fresh install has no legacy tables, so it does
-- nothing.

ALTER TABLE `panel_playlists` RENAME TO `panel_playlists_legacy`;
--> statement-breakpoint
ALTER TABLE `playlist_entries` RENAME TO `playlist_entries_legacy`;
--> statement-breakpoint
ALTER TABLE `scheduler_images` RENAME TO `scheduler_images_legacy`;
--> statement-breakpoint
ALTER TABLE `scheduler_entries` RENAME TO `scheduler_entries_legacy`;
--> statement-breakpoint
CREATE TABLE `playlists` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `playlists_unique_name` ON `playlists` (`name` COLLATE NOCASE);
--> statement-breakpoint
CREATE TABLE `panel_playlist_rotation` (
	`panel_id` text NOT NULL,
	`playlist_id` integer NOT NULL,
	`cursor` integer DEFAULT 0 NOT NULL,
	`taken_at` text,
	PRIMARY KEY(`panel_id`, `playlist_id`),
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`playlist_id`) REFERENCES `playlists`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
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
	FOREIGN KEY (`playlist`) REFERENCES `playlists`(`id`) ON UPDATE no action ON DELETE set null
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
	FOREIGN KEY (`playlist_id`) REFERENCES `playlists`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `scheduler_images` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`panel_id` text,
	`playlist_id` integer,
	`file_id` text NOT NULL,
	`file_name` text NOT NULL,
	`mime` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`uploaded_at` text NOT NULL,
	CHECK ((`panel_id` IS NOT NULL) <> (`playlist_id` IS NOT NULL)),
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`playlist_id`) REFERENCES `playlists`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
DROP INDEX `playlist_entries_by_playlist`;
--> statement-breakpoint
DROP INDEX `scheduler_entries_by_panel`;
--> statement-breakpoint
CREATE INDEX `playlist_entries_by_playlist` ON `playlist_entries` (`playlist_id`,`position`);
--> statement-breakpoint
CREATE INDEX `scheduler_entries_by_panel` ON `scheduler_entries` (`panel_id`,`position`);
--> statement-breakpoint
CREATE UNIQUE INDEX `scheduler_images_by_panel` ON `scheduler_images` (`panel_id`,`file_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `scheduler_images_by_playlist` ON `scheduler_images` (`playlist_id`,`file_id`);