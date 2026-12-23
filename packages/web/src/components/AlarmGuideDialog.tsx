// 알람·메시지 상세 내용 창 — 매뉴얼 기본 조치(장비 템플릿 목록 → FANUC 공통 목록)와 메모 기록.
// 장비 상세보기 카드의 "현재 알람"(알람·2000번대 메시지 OP)에서 [상세보기]로 연다. 매뉴얼 쪽수는 보이지 않는다.
// 메모 입력칸은 [메모 추가]를 눌렀을 때만 열린다. 수정은 작성한 본인, 삭제는 본인·대표 관리자·본사 엔지니어(서버가 판단).
// 글씨 크기는 rem 기준(text-xs 등)만 쓴다 — 모바일은 html 글씨를 줄이므로 px 고정 크기는 혼자 커 보인다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { alarmGuideApi, type AlarmGuideLookup, type AlarmGuideMemo } from '../lib/api';

const MAX_MEMO = 2000;
const day = (value: string) => new Date(value).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })
  .replace(/\.\s*/g, '.').replace(/\.$/, '');
const full = (value: string) => new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
const ACCENT = 'rounded bg-[#8c3a44] text-white hover:bg-[#76303a] disabled:opacity-40';
const severityTone: Record<string, string> = {
  높음: 'bg-rose-100 text-rose-900', 보통: 'bg-amber-100 text-amber-900', 낮음: 'bg-slate-100 text-slate-700',
};

function Field({ label, value }: { label: string; value: string }) {
  if (!value.trim()) return null;
  return (
    <div>
      <dt className="text-xs font-semibold text-slate-600">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line break-words text-sm text-slate-900">{value}</dd>
    </div>
  );
}

function MemoItem({ memo, onSave, onDelete }: {
  memo: AlarmGuideMemo;
  onSave: (text: string) => Promise<boolean>; onDelete: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(memo.text);
  const [busy, setBusy] = useState(false);
  return (
    <li className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
      {editing ? (
        <div className="space-y-2">
          <textarea value={text} onChange={e => setText(e.target.value.slice(0, MAX_MEMO))} rows={4}
            className="w-full rounded border border-slate-300 bg-white p-2 text-sm text-slate-900" aria-label="메모 수정" />
          <div className="flex justify-end gap-2">
            <button type="button" className="rounded border border-slate-300 px-3 py-1 text-xs" onClick={() => { setText(memo.text); setEditing(false); }}>취소</button>
            <button type="button" disabled={busy || !text.trim()} className={`${ACCENT} px-3 py-1 text-xs`}
              onClick={async () => { setBusy(true); if (await onSave(text)) setEditing(false); setBusy(false); }}>저장</button>
          </div>
        </div>
      ) : (
        <p className="whitespace-pre-line break-words text-sm text-slate-900">{memo.text}</p>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-500">
        <span>{memo.createdBy ?? '알 수 없음'}</span>
        {memo.machineName && <span>· {memo.machineName}</span>}
        <span title={full(memo.createdAt)}>· {day(memo.createdAt)}</span>
        {memo.updatedAt && <span title={`${memo.updatedBy ?? ''} ${full(memo.updatedAt)}`.trim()}>(수정됨)</span>}
        {!editing && (memo.canEdit || memo.canDelete) && (
          <span className="ml-auto flex gap-3">
            {memo.canEdit && <button type="button" className="underline" onClick={() => setEditing(true)}>수정</button>}
            {memo.canDelete && <button type="button" className="text-rose-700 underline" disabled={busy}
              onClick={async () => { if (!window.confirm('이 메모를 삭제할까요?')) return; setBusy(true); await onDelete(); setBusy(false); }}>삭제</button>}
          </span>
        )}
      </div>
    </li>
  );
}

export function AlarmGuideDialog({ machineId, alarm, onClose }: {
  machineId: string; alarm: { alarmNo: number; alarmMsg: string; category?: string }; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<AlarmGuideLookup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [memoError, setMemoError] = useState<string | null>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);

  const load = useCallback(async () => {
    const response = await alarmGuideApi.lookup(machineId, alarm.alarmNo, alarm.category);
    if (response.success && response.data) { setData(response.data); setError(null); }
    else setError(response.error?.message ?? '조치 방법을 불러오지 못했습니다.');
  }, [machineId, alarm.alarmNo, alarm.category]);
  useEffect(() => { void load(); }, [load]);

  const category = data?.category ?? alarm.category;
  const guide = data?.guide;
  const title = guide?.nameKo || guide?.nameOriginal || alarm.alarmMsg;
  const memoResult = async (ok: boolean, message?: string) => {
    if (!ok) { setMemoError(message ?? '메모를 저장하지 못했습니다.'); return false; }
    setMemoError(null); await load(); return true;
  };

  return (
    <dialog ref={dialog} onCancel={onClose} onClose={onClose} aria-labelledby="alarm-guide-title"
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      className="operator-main m-auto max-h-[88dvh] w-[min(96vw,40rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white text-[color:var(--operator-ink)] shadow-xl backdrop:bg-black/55 max-sm:w-[calc(100vw-1.5rem)] max-sm:max-w-none">
      <div className="p-4 sm:p-5">
        <header className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-bold tabular-nums text-red-700">{data?.label ?? `${alarm.category ?? ''}${alarm.alarmNo}`}</p>
            <h2 id="alarm-guide-title" className="break-words text-lg font-semibold">{title}</h2>
            {guide?.nameKo && guide.nameOriginal && <p className="break-words text-xs text-slate-600">{guide.nameOriginal}</p>}
          </div>
          <button type="button" className="shrink-0 rounded border border-slate-200 px-3 py-1.5 text-sm" onClick={onClose}>닫기</button>
        </header>

        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        {!data && !error && <p className="text-sm text-slate-600">불러오는 중…</p>}

        {data && (
          <>
            <section className="rounded-lg border border-slate-200 p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h3 className="vx-section-title font-semibold">상세보기</h3>
                {data.source && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">
                    {data.source === 'template' ? `장비 매뉴얼 · ${data.templateName}` : 'FANUC 공통'}
                  </span>
                )}
                {guide?.severity && <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${severityTone[guide.severity] ?? ''}`}>중요도 {guide.severity}</span>}
              </div>
              {guide ? (
                <dl className="space-y-2.5">
                  <Field label="원인" value={guide.cause} />
                  <Field label="작업자 조치" value={guide.operatorAction} />
                  <Field label="정비 조치" value={guide.maintenanceAction} />
                  <Field label="해제 방법" value={guide.resetMethod} />
                  <Field label="비고" value={guide.note} />
                </dl>
              ) : (
                <p className="text-sm text-slate-600">상세 내용이 등록되지 않았습니다.</p>
              )}
            </section>

            <section className="mt-3 rounded-lg border border-slate-200 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="vx-section-title font-semibold">메모 기록 ({data.memos.length})</h3>
                {data.canWriteMemo && !adding && (
                  <button type="button" className={`${ACCENT} px-2.5 py-1 text-xs font-medium`}
                    onClick={() => { setMemoError(null); setAdding(true); }}>메모 추가</button>
                )}
              </div>
              {data.memos.length > 0 ? (
                <ul className="space-y-2">
                  {data.memos.map(memo => (
                    <MemoItem key={memo.id} memo={memo}
                      onSave={async text => { const r = await alarmGuideApi.updateMemo(memo.id, text); return memoResult(r.success, r.error?.message); }}
                      onDelete={async () => { const r = await alarmGuideApi.deleteMemo(memo.id); await memoResult(r.success, r.error?.message); }} />
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-600">등록된 메모 기록이 없습니다.</p>}
              {data.canWriteMemo && adding && (
                <div className="mt-3 space-y-2">
                  <textarea autoFocus value={draft} onChange={e => setDraft(e.target.value.slice(0, MAX_MEMO))} rows={3}
                    placeholder="이 알람을 해결한 방법을 적어 두면 같은 알람이 다시 났을 때 함께 보입니다."
                    className="w-full rounded border border-slate-300 bg-white p-2 text-sm text-slate-900" aria-label="메모 기록" />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-500">이 서버에만 저장 · 같은 템플릿 장비에 함께 표시</span>
                    <span className="ml-auto flex gap-2">
                      <button type="button" disabled={saving} className="rounded border border-slate-300 px-3 py-1 text-xs"
                        onClick={() => { setDraft(''); setMemoError(null); setAdding(false); }}>취소</button>
                      <button type="button" disabled={saving || !draft.trim()} className={`${ACCENT} px-3 py-1 text-xs font-medium`}
                        onClick={async () => {
                          setSaving(true);
                          const r = await alarmGuideApi.addMemo(machineId, alarm.alarmNo, category ?? undefined, draft);
                          if (await memoResult(r.success, r.error?.message)) { setDraft(''); setAdding(false); }
                          setSaving(false);
                        }}>저장</button>
                    </span>
                  </div>
                </div>
              )}
              {memoError && <p role="alert" className="mt-2 text-sm text-rose-700">{memoError}</p>}
            </section>
          </>
        )}
      </div>
    </dialog>
  );
}
