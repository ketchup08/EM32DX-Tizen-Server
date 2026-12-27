-- Names were not unique before this migration: the later of each pair of
-- panels that share a name (ignoring case) gets a disambiguating one, so the
-- unique index below can be created. The first panel keeps the name, and its
-- devices and links keep resolving it.
CREATE TEMP TABLE `panel_name_duplicates` AS
SELECT
	`panels`.`rowid` AS `rowid`,
	ROW_NUMBER() OVER (PARTITION BY `panels`.`name` COLLATE NOCASE ORDER BY `panels`.`rowid`) AS `rank`
FROM `panels`;
--> statement-breakpoint
UPDATE `panels`
SET `name` = `panels`.`name` || ' (' || (SELECT `panel_name_duplicates`.`rank` FROM `panel_name_duplicates` WHERE `panel_name_duplicates`.`rowid` = `panels`.`rowid`) || ')'
WHERE `rowid` IN (SELECT `rowid` FROM `panel_name_duplicates` WHERE `rank` > 1);
--> statement-breakpoint
DROP TABLE `panel_name_duplicates`;
--> statement-breakpoint
CREATE TABLE `panel_name_aliases` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`panel_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`panel_id`) REFERENCES `panels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `panel_name_aliases_by_panel` ON `panel_name_aliases` (`panel_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `panel_name_aliases_unique_panel_name` ON `panel_name_aliases` (`panel_id`,"name" COLLATE NOCASE);--> statement-breakpoint
CREATE UNIQUE INDEX `panels_unique_name` ON `panels` ("name" COLLATE NOCASE);