CREATE TABLE "card_moves" (
	"id" text PRIMARY KEY NOT NULL,
	"card_id" text NOT NULL,
	"board_id" text NOT NULL,
	"from_list_id" text,
	"from_list_title" text,
	"to_list_id" text,
	"to_list_title" text NOT NULL,
	"prev_list_entered_at" timestamp with time zone,
	"moved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"moved_by" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cards" ADD COLUMN "list_entered_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "cards" SET "list_entered_at" = "created_at"::timestamptz;--> statement-breakpoint
INSERT INTO "card_moves" ("id", "card_id", "board_id", "from_list_id", "from_list_title", "to_list_id", "to_list_title", "prev_list_entered_at", "moved_at", "moved_by")
SELECT gen_random_uuid()::text, c."id", c."board_id", NULL, NULL, c."list_id", l."title", NULL, c."created_at"::timestamptz, c."created_by"
FROM "cards" c INNER JOIN "lists" l ON l."id" = c."list_id";--> statement-breakpoint
ALTER TABLE "card_moves" ADD CONSTRAINT "card_moves_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_moves" ADD CONSTRAINT "card_moves_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_moves" ADD CONSTRAINT "card_moves_from_list_id_lists_id_fk" FOREIGN KEY ("from_list_id") REFERENCES "public"."lists"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_moves" ADD CONSTRAINT "card_moves_to_list_id_lists_id_fk" FOREIGN KEY ("to_list_id") REFERENCES "public"."lists"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_moves" ADD CONSTRAINT "card_moves_moved_by_users_id_fk" FOREIGN KEY ("moved_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_moves_card_idx" ON "card_moves" USING btree ("card_id","moved_at");--> statement-breakpoint
CREATE INDEX "card_moves_board_idx" ON "card_moves" USING btree ("board_id","moved_at");