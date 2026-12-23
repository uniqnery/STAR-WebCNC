-- 알람 푸시 기기별 설정: 켠 계정, 받을 장비, 알림 받지 않는 시간. 기존 구독은 전체 장비·받지 않는 시간 없음으로 이어진다.
-- AlterTable
ALTER TABLE "push_subscriptions" ADD COLUMN     "all_machines" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "machine_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "quiet_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "quiet_end" TEXT NOT NULL DEFAULT '07:00',
ADD COLUMN     "quiet_start" TEXT NOT NULL DEFAULT '22:00',
ADD COLUMN     "user_id" TEXT;

-- CreateIndex
CREATE INDEX "push_subscriptions_user_id_idx" ON "push_subscriptions"("user_id");

-- AddForeignKey
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

