CREATE TABLE "artifact_downloads_daily" (
	"artifact_id" uuid NOT NULL,
	"day" date NOT NULL,
	"count" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "artifact_downloads_daily_artifact_id_day_pk" PRIMARY KEY("artifact_id","day")
);
--> statement-breakpoint
ALTER TABLE "artifact_downloads_daily" ADD CONSTRAINT "artifact_downloads_daily_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "downloads_day_idx" ON "artifact_downloads_daily" USING btree ("day");