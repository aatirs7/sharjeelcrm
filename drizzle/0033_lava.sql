ALTER TABLE "leads" ADD COLUMN "lava_checkouts" jsonb DEFAULT '[]'::jsonb NOT NULL;
