CREATE TABLE `card_assignees` (
	`card_id` text NOT NULL,
	`user_id` text NOT NULL,
	`added_at` text NOT NULL,
	PRIMARY KEY(`card_id`, `user_id`),
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `card_assignees_user_idx` ON `card_assignees` (`user_id`);--> statement-breakpoint
CREATE TABLE `card_labels` (
	`card_id` text NOT NULL,
	`label_id` text NOT NULL,
	`added_at` text NOT NULL,
	PRIMARY KEY(`card_id`, `label_id`),
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`label_id`) REFERENCES `labels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `card_labels_label_idx` ON `card_labels` (`label_id`);--> statement-breakpoint
CREATE TABLE `checklist_items` (
	`id` text PRIMARY KEY NOT NULL,
	`card_id` text NOT NULL,
	`title` text NOT NULL,
	`done` integer DEFAULT false NOT NULL,
	`rank` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `checklist_card_idx` ON `checklist_items` (`card_id`,`rank`);--> statement-breakpoint
CREATE TABLE `labels` (
	`id` text PRIMARY KEY NOT NULL,
	`board_id` text NOT NULL,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `labels_board_idx` ON `labels` (`board_id`);--> statement-breakpoint
ALTER TABLE `cards` ADD `color` text;--> statement-breakpoint
ALTER TABLE `cards` ADD `due_date` text;--> statement-breakpoint
CREATE VIRTUAL TABLE `card_search` USING fts5(
	`card_id` UNINDEXED,
	`board_id` UNINDEXED,
	`title`,
	`description`,
	`comments`,
	`checklist`,
	tokenize = 'unicode61 remove_diacritics 2'
);--> statement-breakpoint
INSERT INTO `card_search` (`rowid`, `card_id`, `board_id`, `title`, `description`, `comments`, `checklist`)
SELECT c.`rowid`, c.`id`, c.`board_id`, c.`title`, c.`description`,
	COALESCE((SELECT group_concat(body, ' ') FROM comments WHERE card_id = c.id), ''),
	COALESCE((SELECT group_concat(title, ' ') FROM checklist_items WHERE card_id = c.id), '')
FROM `cards` c;--> statement-breakpoint
CREATE TRIGGER `card_search_cards_ai` AFTER INSERT ON `cards` BEGIN
	INSERT INTO `card_search` (`rowid`, `card_id`, `board_id`, `title`, `description`, `comments`, `checklist`)
	VALUES (NEW.`rowid`, NEW.`id`, NEW.`board_id`, NEW.`title`, NEW.`description`, '', '');
END;--> statement-breakpoint
CREATE TRIGGER `card_search_cards_au` AFTER UPDATE OF `title`, `description`, `board_id` ON `cards` BEGIN
	DELETE FROM `card_search` WHERE `rowid` = OLD.`rowid`;
	INSERT INTO `card_search` (`rowid`, `card_id`, `board_id`, `title`, `description`, `comments`, `checklist`)
	SELECT c.`rowid`, c.`id`, c.`board_id`, c.`title`, c.`description`,
		COALESCE((SELECT group_concat(body, ' ') FROM comments WHERE card_id = c.id), ''),
		COALESCE((SELECT group_concat(title, ' ') FROM checklist_items WHERE card_id = c.id), '')
	FROM `cards` c WHERE c.`id` = NEW.`id`;
END;--> statement-breakpoint
CREATE TRIGGER `card_search_cards_ad` AFTER DELETE ON `cards` BEGIN
	DELETE FROM `card_search` WHERE `rowid` = OLD.`rowid`;
END;--> statement-breakpoint
CREATE TRIGGER `card_search_comments_ai` AFTER INSERT ON `comments` BEGIN
	DELETE FROM `card_search` WHERE `rowid` = (SELECT `rowid` FROM `cards` WHERE `id` = NEW.`card_id`);
	INSERT INTO `card_search` (`rowid`, `card_id`, `board_id`, `title`, `description`, `comments`, `checklist`)
	SELECT c.`rowid`, c.`id`, c.`board_id`, c.`title`, c.`description`,
		COALESCE((SELECT group_concat(body, ' ') FROM comments WHERE card_id = c.id), ''),
		COALESCE((SELECT group_concat(title, ' ') FROM checklist_items WHERE card_id = c.id), '')
	FROM `cards` c WHERE c.`id` = NEW.`card_id`;
END;--> statement-breakpoint
CREATE TRIGGER `card_search_comments_au` AFTER UPDATE OF `body` ON `comments` BEGIN
	DELETE FROM `card_search` WHERE `rowid` = (SELECT `rowid` FROM `cards` WHERE `id` = NEW.`card_id`);
	INSERT INTO `card_search` (`rowid`, `card_id`, `board_id`, `title`, `description`, `comments`, `checklist`)
	SELECT c.`rowid`, c.`id`, c.`board_id`, c.`title`, c.`description`,
		COALESCE((SELECT group_concat(body, ' ') FROM comments WHERE card_id = c.id), ''),
		COALESCE((SELECT group_concat(title, ' ') FROM checklist_items WHERE card_id = c.id), '')
	FROM `cards` c WHERE c.`id` = NEW.`card_id`;
END;--> statement-breakpoint
CREATE TRIGGER `card_search_comments_ad` AFTER DELETE ON `comments` BEGIN
	DELETE FROM `card_search` WHERE `rowid` = (SELECT `rowid` FROM `cards` WHERE `id` = OLD.`card_id`);
	INSERT INTO `card_search` (`rowid`, `card_id`, `board_id`, `title`, `description`, `comments`, `checklist`)
	SELECT c.`rowid`, c.`id`, c.`board_id`, c.`title`, c.`description`,
		COALESCE((SELECT group_concat(body, ' ') FROM comments WHERE card_id = c.id), ''),
		COALESCE((SELECT group_concat(title, ' ') FROM checklist_items WHERE card_id = c.id), '')
	FROM `cards` c WHERE c.`id` = OLD.`card_id`;
END;--> statement-breakpoint
CREATE TRIGGER `card_search_checklist_ai` AFTER INSERT ON `checklist_items` BEGIN
	DELETE FROM `card_search` WHERE `rowid` = (SELECT `rowid` FROM `cards` WHERE `id` = NEW.`card_id`);
	INSERT INTO `card_search` (`rowid`, `card_id`, `board_id`, `title`, `description`, `comments`, `checklist`)
	SELECT c.`rowid`, c.`id`, c.`board_id`, c.`title`, c.`description`,
		COALESCE((SELECT group_concat(body, ' ') FROM comments WHERE card_id = c.id), ''),
		COALESCE((SELECT group_concat(title, ' ') FROM checklist_items WHERE card_id = c.id), '')
	FROM `cards` c WHERE c.`id` = NEW.`card_id`;
END;--> statement-breakpoint
CREATE TRIGGER `card_search_checklist_au` AFTER UPDATE OF `title` ON `checklist_items` BEGIN
	DELETE FROM `card_search` WHERE `rowid` = (SELECT `rowid` FROM `cards` WHERE `id` = NEW.`card_id`);
	INSERT INTO `card_search` (`rowid`, `card_id`, `board_id`, `title`, `description`, `comments`, `checklist`)
	SELECT c.`rowid`, c.`id`, c.`board_id`, c.`title`, c.`description`,
		COALESCE((SELECT group_concat(body, ' ') FROM comments WHERE card_id = c.id), ''),
		COALESCE((SELECT group_concat(title, ' ') FROM checklist_items WHERE card_id = c.id), '')
	FROM `cards` c WHERE c.`id` = NEW.`card_id`;
END;--> statement-breakpoint
CREATE TRIGGER `card_search_checklist_ad` AFTER DELETE ON `checklist_items` BEGIN
	DELETE FROM `card_search` WHERE `rowid` = (SELECT `rowid` FROM `cards` WHERE `id` = OLD.`card_id`);
	INSERT INTO `card_search` (`rowid`, `card_id`, `board_id`, `title`, `description`, `comments`, `checklist`)
	SELECT c.`rowid`, c.`id`, c.`board_id`, c.`title`, c.`description`,
		COALESCE((SELECT group_concat(body, ' ') FROM comments WHERE card_id = c.id), ''),
		COALESCE((SELECT group_concat(title, ' ') FROM checklist_items WHERE card_id = c.id), '')
	FROM `cards` c WHERE c.`id` = OLD.`card_id`;
END;