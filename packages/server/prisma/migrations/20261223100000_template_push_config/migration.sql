-- 템플릿 알림 설정: 머시닝 모드 신호와 PMC 신호 메시지 알림 목록
ALTER TABLE "templates" ADD COLUMN "push_config" JSONB NOT NULL DEFAULT '{}';
