-- Preserve the exact legacy counter source prefix: no journal/history rewrite.
ALTER TABLE "templates" ADD COLUMN "counter_source_key" TEXT;
UPDATE "templates" SET "counter_source_key" = "template_id";
ALTER TABLE "templates" ALTER COLUMN "counter_source_key" SET NOT NULL;
CREATE UNIQUE INDEX "templates_counter_source_key_key" ON "templates"("counter_source_key");
CREATE TABLE "template_file_operations" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "template_uuid" TEXT NOT NULL,
 "previous_id" TEXT,
 "next_id" TEXT NOT NULL,
 "snapshot" JSONB NOT NULL,
 "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "completed_at" TIMESTAMP(3)
);
CREATE INDEX "template_file_operations_completed_at_idx" ON "template_file_operations"("completed_at");
