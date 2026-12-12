CREATE TABLE `pool_rooms` (
	`code` text PRIMARY KEY NOT NULL,
	`host` text NOT NULL,
	`guest` text,
	`theme` text DEFAULT 'emerald' NOT NULL,
	`host_name` text DEFAULT 'Игрок 1' NOT NULL,
	`guest_name` text DEFAULT 'Игрок 2' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`board` text NOT NULL,
	`replay` text,
	`ready` integer DEFAULT 0 NOT NULL,
	`votes` integer DEFAULT 0 NOT NULL,
	`updated` integer NOT NULL,
	`departed` integer,
	`last_id` text
);
--> statement-breakpoint
CREATE INDEX `recent_host` ON `pool_rooms` (`host`,`updated`);