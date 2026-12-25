ALTER TABLE `playlists` ADD `orientation` text DEFAULT 'landscape' NOT NULL;--> statement-breakpoint
-- The playlists there are get the orientation of the panels whose schedule shows them (added by hand):
-- portrait when all of these stand upright.
UPDATE `playlists` SET `orientation` = 'portrait'
WHERE `id` IN (
	SELECT e.`playlist` FROM `scheduler_entries` e JOIN `panels` p ON p.`id` = e.`panel_id`
	WHERE e.`playlist` IS NOT NULL
	GROUP BY e.`playlist`
	HAVING min(coalesce(p.`rotation`, 0) IN (90, 270)) = 1
);
