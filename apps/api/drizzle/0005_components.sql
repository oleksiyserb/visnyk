CREATE TYPE "public"."version_scheme" AS ENUM('semver', 'date');--> statement-breakpoint
CREATE TABLE "components" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"name" text NOT NULL,
	"label" text,
	"versioning" "version_scheme" DEFAULT 'semver' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "components" ADD CONSTRAINT "components_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "components_product_name_key" ON "components" USING btree ("product_id","name");--> statement-breakpoint

-- Nullable first: the generated migration declared these NOT NULL with no default, which
-- cannot be applied to a table that already has rows.
ALTER TABLE "releases" ADD COLUMN "component_id" uuid;--> statement-breakpoint
ALTER TABLE "releases" ADD COLUMN "version_key" text;--> statement-breakpoint
ALTER TABLE "releases" ADD COLUMN "sort_build" integer DEFAULT 0 NOT NULL;--> statement-breakpoint

-- Every Product gets one, not only the ones with releases: publishing needs a Component to
-- publish into, and a Product created before this migration has none.
INSERT INTO "components" ("product_id", "name", "label", "versioning")
SELECT "id", 'default', 'Default', 'semver' FROM "products";--> statement-breakpoint

UPDATE "releases" r
SET "component_id" = c."id",
    -- Everything that exists is semver, whose key is the version as written.
    "version_key" = r."version"
FROM "components" c
WHERE c."product_id" = r."product_id" AND c."name" = 'default';--> statement-breakpoint

ALTER TABLE "releases" ALTER COLUMN "component_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "releases" ALTER COLUMN "version_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "releases" ADD CONSTRAINT "releases_component_id_components_id_fk" FOREIGN KEY ("component_id") REFERENCES "public"."components"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

DROP INDEX "releases_product_version_key";--> statement-breakpoint
DROP INDEX "releases_published_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "releases_component_version_key" ON "releases" USING btree ("component_id","version_key");--> statement-breakpoint
CREATE INDEX "releases_published_idx" ON "releases" USING btree ("component_id","channel","sort_major","sort_minor","sort_patch","sort_build") WHERE "releases"."status" = 'published';
