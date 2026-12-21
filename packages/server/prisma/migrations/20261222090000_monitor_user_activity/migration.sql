-- 사용자 기록 종류 'monitor' 추가: 오프셋·카운터·공구수명 수정은 조작반 기록에서 모니터 기록으로 옮긴다.
-- 표 구조는 그대로이고 page 값만 바꾼다. (실패·결과 확인 불가 기록 포함)
UPDATE "user_activity_histories"
SET "page" = 'monitor'
WHERE "page" = 'control'
  AND ("action" LIKE '오프셋 수정%' OR "action" LIKE '카운터 수정%' OR "action" LIKE '공구수명 수정%');
