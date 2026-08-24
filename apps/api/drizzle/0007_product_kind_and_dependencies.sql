-- Components become Products. See ADR-0013.
--
-- Hand written, because the order matters: every Component other than the Product's own
-- line turns into a Firmware Product, takes its Releases with it, inherits the signing
-- keys those Releases were signed with, and is linked back to what used to contain it.
-- All of that has to happen while `releases.component_id` still exists.

CREATE TYPE "public"."product_kind" AS ENUM('application', 'firmware');--> statement-breakpoint
CREATE TABLE "product_dependencies" (
	"product_id" uuid NOT NULL,
	"depends_on_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_dependencies_product_id_depends_on_id_pk" PRIMARY KEY("product_id","depends_on_id")
);
--> statement-breakpoint
ALTER TABLE "product_dependencies" ADD CONSTRAINT "product_dependencies_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_dependencies" ADD CONSTRAINT "product_dependencies_depends_on_id_products_id_fk" FOREIGN KEY ("depends_on_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_dependencies" ADD CONSTRAINT "product_dependencies_not_self" CHECK ("product_id" <> "depends_on_id");--> statement-breakpoint
CREATE INDEX "product_dependencies_depends_on_idx" ON "product_dependencies" USING btree ("depends_on_id");--> statement-breakpoint

ALTER TABLE "products" ADD COLUMN "kind" "product_kind" DEFAULT 'application' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "versioning" "version_scheme" DEFAULT 'semver' NOT NULL;--> statement-breakpoint

-- The Product keeps the scheme of the Component it goes on using: `default` if it has one,
-- otherwise the oldest, which is the line its Releases were already numbered in.
UPDATE "products" p
SET "versioning" = c."versioning"
FROM (
  SELECT DISTINCT ON ("product_id") "product_id", "versioning"
  FROM "components"
  ORDER BY "product_id", ("name" = 'default') DESC, "created_at"
) c
WHERE c."product_id" = p."id";--> statement-breakpoint

-- Every other Component becomes a Firmware Product. The slug takes the same shape a
-- generated one does: a readable half and an unguessable half.
CREATE TEMP TABLE promoted AS
SELECT
  c."id" AS component_id,
  c."product_id" AS carrier_id,
  gen_random_uuid() AS new_product_id,
  -- md5 rather than gen_random_bytes: pgcrypto is not assumed to be installed.
  c."name" || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 12) AS new_slug,
  coalesce(c."label", c."name") AS new_name,
  c."versioning" AS versioning
FROM "components" c
WHERE c."id" NOT IN (
  SELECT DISTINCT ON ("product_id") "id"
  FROM "components"
  ORDER BY "product_id", ("name" = 'default') DESC, "created_at"
);--> statement-breakpoint

INSERT INTO "products" ("id", "slug", "name", "audience", "kind", "versioning", "enrollment_policy", "manifest_serial")
SELECT
  pr."new_product_id",
  pr."new_slug",
  pr."new_name",
  carrier."audience",
  'firmware',
  pr."versioning",
  carrier."enrollment_policy",
  0
FROM promoted pr
JOIN "products" carrier ON carrier."id" = pr."carrier_id";--> statement-breakpoint

INSERT INTO "product_dependencies" ("product_id", "depends_on_id")
SELECT pr."carrier_id", pr."new_product_id" FROM promoted pr;--> statement-breakpoint

-- The Releases move with their Component, and so must the keys that signed them:
-- verification looks the public half up on the Product a Release now belongs to.
INSERT INTO "product_signing_keys" ("product_id", "key_id", "public_key", "label", "created_at")
SELECT DISTINCT pr."new_product_id", k."key_id", k."public_key", k."label", k."created_at"
FROM promoted pr
JOIN "product_signing_keys" k ON k."product_id" = pr."carrier_id";--> statement-breakpoint

UPDATE "releases" r
SET "product_id" = pr."new_product_id"
FROM promoted pr
WHERE r."component_id" = pr."component_id";--> statement-breakpoint

-- The date scheme lost its same-day counter, and the column that ordered it goes too.
ALTER TABLE "releases" DROP CONSTRAINT "releases_component_id_components_id_fk";--> statement-breakpoint
DROP INDEX "releases_component_version_key";--> statement-breakpoint
DROP INDEX "releases_published_idx";--> statement-breakpoint
ALTER TABLE "releases" DROP COLUMN "component_id";--> statement-breakpoint
ALTER TABLE "releases" DROP COLUMN "sort_build";--> statement-breakpoint
CREATE UNIQUE INDEX "releases_product_version_key" ON "releases" USING btree ("product_id","version_key");--> statement-breakpoint
CREATE INDEX "releases_published_idx" ON "releases" USING btree ("product_id","channel","sort_major","sort_minor","sort_patch") WHERE "releases"."status" = 'published';
