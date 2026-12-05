CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `board_shares` (
	`board_id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`expires_at` text,
	`revoked_at` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `board_shares_token_unique` ON `board_shares` (`token`);--> statement-breakpoint
CREATE INDEX `board_shares_token_idx` ON `board_shares` (`token`);--> statement-breakpoint
CREATE TABLE `favorites` (
	`user_id` text NOT NULL,
	`board_id` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `board_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `favorites_user_idx` ON `favorites` (`user_id`);--> statement-breakpoint
CREATE TABLE `invites` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`email` text,
	`role` text NOT NULL,
	`token` text NOT NULL,
	`expires_at` text,
	`max_uses` integer DEFAULT 1 NOT NULL,
	`used_count` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invites_token_unique` ON `invites` (`token`);--> statement-breakpoint
CREATE INDEX `invites_workspace_idx` ON `invites` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `invites_email_idx` ON `invites` (`email`);--> statement-breakpoint
CREATE TABLE `workspace_members` (
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`joined_at` text NOT NULL,
	PRIMARY KEY(`workspace_id`, `user_id`),
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `workspace_members_user_idx` ON `workspace_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`icon` text,
	`color` text DEFAULT '#6366f1' NOT NULL,
	`owner_id` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`is_personal` integer DEFAULT false NOT NULL,
	`archived_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `workspaces_owner_idx` ON `workspaces` (`owner_id`);--> statement-breakpoint
ALTER TABLE `boards` ADD `workspace_id` text REFERENCES workspaces(id);--> statement-breakpoint
ALTER TABLE `boards` ADD `visibility` text DEFAULT 'workspace' NOT NULL;--> statement-breakpoint
ALTER TABLE `boards` ADD `rank` text DEFAULT 'V' NOT NULL;--> statement-breakpoint
ALTER TABLE `boards` ADD `archived_at` text;--> statement-breakpoint
CREATE INDEX `boards_workspace_idx` ON `boards` (`workspace_id`,`rank`);--> statement-breakpoint
CREATE INDEX `boards_owner_idx` ON `boards` (`owner_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `email` text;--> statement-breakpoint
ALTER TABLE `users` ADD `role` text DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `is_active` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `must_change_password` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `avatar_color` text;--> statement-breakpoint
ALTER TABLE `users` ADD `last_seen_at` text;--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
-- Data migration: every existing user gets a personal workspace (deterministic
-- id so re-runs / future code can find it), and is its owner.
INSERT OR IGNORE INTO `workspaces` (`id`, `name`, `icon`, `color`, `owner_id`, `description`, `is_personal`, `archived_at`, `created_at`, `updated_at`)
SELECT 'wsp_' || `id`, `display_name` || '''s workspace', NULL, '#6366f1', `id`, '', 1, NULL, `created_at`, `created_at`
FROM `users`;--> statement-breakpoint
INSERT OR IGNORE INTO `workspace_members` (`workspace_id`, `user_id`, `role`, `joined_at`)
SELECT 'wsp_' || `id`, `id`, 'owner', `created_at` FROM `users`;--> statement-breakpoint
-- Existing boards move into their creator's personal workspace.
UPDATE `boards` SET `workspace_id` = 'wsp_' || `owner_id` WHERE `workspace_id` IS NULL;--> statement-breakpoint
-- Stable, zero-padded per-workspace ordering for boards that predate `rank`.
UPDATE `boards` SET `rank` = (
    SELECT printf('%08d', rn) FROM (
      SELECT `id`, ROW_NUMBER() OVER (PARTITION BY `workspace_id` ORDER BY `created_at`, `id`) AS rn
      FROM `boards`
    ) ranked
    WHERE ranked.`id` = `boards`.`id`
  );--> statement-breakpoint
-- Bootstrap: if nobody is an admin yet, the earliest account becomes one.
UPDATE `users` SET `role` = 'admin'
WHERE `id` = (SELECT `id` FROM `users` ORDER BY `created_at`, `id` LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM `users` WHERE `role` = 'admin');--> statement-breakpoint
INSERT OR IGNORE INTO `app_settings` (`key`, `value`, `updated_at`)
VALUES ('signup_mode', 'open', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));