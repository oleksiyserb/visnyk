CREATE TYPE "public"."device_status" AS ENUM('active', 'suspended', 'revoked');--> statement-breakpoint
ALTER TYPE "public"."actor_type" ADD VALUE 'device' BEFORE 'system';--> statement-breakpoint
CREATE TABLE "device_provisioning_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"key_hash" text NOT NULL,
	"prefix" text NOT NULL,
	"label" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"hardware_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"token_prefix" text NOT NULL,
	"label" text,
	"target" text,
	"current_version" text,
	"last_serial" bigint,
	"trusted_server_keys" text[],
	"channel" "channel" DEFAULT 'stable' NOT NULL,
	"status" "device_status" DEFAULT 'active' NOT NULL,
	"reprovision_allowed" boolean DEFAULT false NOT NULL,
	"refused_provisions" bigint DEFAULT 0 NOT NULL,
	"provisioned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone,
	"last_ip" "inet",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "device_provisioning_keys" ADD CONSTRAINT "device_provisioning_keys_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "device_provisioning_keys_hash_key" ON "device_provisioning_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "device_provisioning_keys_product_id_idx" ON "device_provisioning_keys" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "devices_product_hardware_key" ON "devices" USING btree ("product_id","hardware_id");--> statement-breakpoint
CREATE UNIQUE INDEX "devices_token_hash_key" ON "devices" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "devices_product_id_idx" ON "devices" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "devices_version_idx" ON "devices" USING btree ("current_version");