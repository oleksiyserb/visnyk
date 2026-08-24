DROP TABLE "components" CASCADE;--> statement-breakpoint

-- Every stored descriptor says `visnyk.release/2` and carries a `component` field, and
-- both are inside the signature. The server cannot rewrite them -- CI signed those bytes --
-- so a Release published before this migration can no longer be verified by anything.
--
-- They go, rather than being left to fail on read. Publish them again from CI; the
-- Products, their keys, their Members and their access all survive. This is destructive,
-- and it is the price of bumping a signed schema before the first release ships.
DELETE FROM "releases"
WHERE "descriptor" ->> 'schema' IS DISTINCT FROM 'visnyk.release/3';
