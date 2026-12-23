-- 알람 조치 목록(장비 알람: 템플릿별, FANUC 알람: 공통)과 현장 조치 메모(이 서버에만 저장)
-- CreateTable
CREATE TABLE "alarm_guides" (
    "id" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "template_id" TEXT,
    "category" TEXT NOT NULL,
    "alarm_no" INTEGER NOT NULL,
    "name_original" TEXT NOT NULL DEFAULT '',
    "name_ko" TEXT NOT NULL DEFAULT '',
    "cause" TEXT NOT NULL DEFAULT '',
    "operator_action" TEXT NOT NULL DEFAULT '',
    "maintenance_action" TEXT NOT NULL DEFAULT '',
    "reset_method" TEXT NOT NULL DEFAULT '',
    "severity" TEXT NOT NULL DEFAULT '',
    "manual_ref" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "controllers" TEXT NOT NULL DEFAULT '',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alarm_guides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alarm_guide_memos" (
    "id" TEXT NOT NULL,
    "template_id" TEXT,
    "machine_id" TEXT,
    "category" TEXT NOT NULL,
    "alarm_no" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" TEXT,
    "updated_at" TIMESTAMP(3),
    "deleted_by_id" TEXT,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "alarm_guide_memos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "alarm_guides_scope_key_alarm_no_idx" ON "alarm_guides"("scope_key", "alarm_no");

-- CreateIndex
CREATE UNIQUE INDEX "alarm_guides_scope_key_category_alarm_no_key" ON "alarm_guides"("scope_key", "category", "alarm_no");

-- CreateIndex
CREATE INDEX "alarm_guide_memos_template_id_category_alarm_no_idx" ON "alarm_guide_memos"("template_id", "category", "alarm_no");

-- AddForeignKey
ALTER TABLE "alarm_guides" ADD CONSTRAINT "alarm_guides_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alarm_guide_memos" ADD CONSTRAINT "alarm_guide_memos_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alarm_guide_memos" ADD CONSTRAINT "alarm_guide_memos_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alarm_guide_memos" ADD CONSTRAINT "alarm_guide_memos_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alarm_guide_memos" ADD CONSTRAINT "alarm_guide_memos_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alarm_guide_memos" ADD CONSTRAINT "alarm_guide_memos_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

