// 알람 조치 목록 관리 (본사 엔지니어) — 장비 알람은 템플릿별, FANUC 알람은 공통 목록.
// 엑셀 양식 받기 → 작성 → 가져오기(미리보기 후 반영) / 내보내기, 미등록 알람 확인.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../stores/authStore';
import {
  alarmGuideApi, type AlarmGuideImportResult, type AlarmGuideItem, type AlarmGuideScope, type UnregisteredAlarm,
} from '../lib/api';

const when = (value: string | null) => (value ? new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '—');
const label = (category: string | null, no: number) => `${category ?? '?'}${String(no).padStart(4, '0')}`;

function save(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = fileName; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const button = 'rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 hover:bg-slate-50 disabled:opacity-40';
const primary = 'rounded bg-slate-800 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:opacity-40';

export function AlarmGuides() {
  const canAccess = useAuthStore(s => s.user?.role === 'HQ_ENGINEER');
  const [scopes, setScopes] = useState<AlarmGuideScope[]>([]);
  const [selected, setSelected] = useState<string>('common');
  const [items, setItems] = useState<AlarmGuideItem[]>([]);
  const [filter, setFilter] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<AlarmGuideImportResult | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [unregistered, setUnregistered] = useState<UnregisteredAlarm[] | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const loadScopes = useCallback(async () => {
    const r = await alarmGuideApi.scopes();
    if (r.success && r.data) setScopes(r.data);
  }, []);
  const loadItems = useCallback(async (scope: string) => {
    const r = await alarmGuideApi.items(scope);
    setItems(r.success && r.data ? r.data.items : []);
  }, []);
  const loadUnregistered = useCallback(async () => {
    const r = await alarmGuideApi.unregistered();
    setUnregistered(r.success && r.data ? r.data : []);
  }, []);
  useEffect(() => { if (canAccess) { void loadScopes(); void loadUnregistered(); } }, [canAccess, loadScopes, loadUnregistered]);
  useEffect(() => { if (canAccess) void loadItems(selected); }, [canAccess, selected, loadItems]);

  const scope = scopes.find(s => s.scope === selected);
  const resetImport = () => { setFile(null); setPreview(null); if (fileInput.current) fileInput.current.value = ''; };

  const download = async (task: () => ReturnType<typeof alarmGuideApi.formFile>) => {
    setBusy(true);
    const r = await task();
    setBusy(false);
    if (r.success && r.blob) save(r.blob, r.fileName ?? 'alarm-guide.xlsx');
    else setMessage({ ok: false, text: '파일을 받지 못했습니다.' });
  };

  const runImport = async (apply: boolean) => {
    if (!file) return;
    setBusy(true); setMessage(null);
    const r = await alarmGuideApi.importFile(selected, file, apply);
    setBusy(false);
    if (!r.success || !r.data) { setMessage({ ok: false, text: r.error?.message ?? '가져오기에 실패했습니다.' }); return; }
    setPreview(r.data);
    if (r.data.applied) {
      setMessage({ ok: true, text: `반영했습니다: 전체 ${r.data.summary.total}줄 (추가 ${r.data.summary.added}, 변경 ${r.data.summary.changed}, 삭제 ${r.data.summary.removed})` });
      resetImport();
      await Promise.all([loadScopes(), loadItems(selected), loadUnregistered()]);
    }
  };

  if (!canAccess) {
    return (
      <div className="p-6">
        <div className="rounded-lg bg-red-50 p-4 text-sm text-red-700">본사 엔지니어 전용 페이지입니다. 접근 권한이 없습니다.</div>
      </div>
    );
  }

  const shown = filter.trim()
    ? items.filter(i => `${label(i.category, i.alarmNo)} ${i.alarmNo} ${i.nameOriginal} ${i.nameKo}`.toLowerCase().includes(filter.trim().toLowerCase()))
    : items;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <header>
        <h1 className="text-xl font-semibold">알람 조치 목록</h1>
        <p className="mt-1 text-sm text-slate-600">
          장비 알람(EX·MC 등 매뉴얼)은 템플릿별 목록, FANUC 알람은 공통 목록에 둡니다. 알람이 나면 장비 템플릿 목록을 먼저 찾고, 없으면 공통 목록에서 찾습니다.
          현장 메모는 장비 상세보기의 조치 방법 창에서 쓰며 이 목록 가져오기로 지워지지 않습니다.
        </p>
      </header>

      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-[16rem] flex-1 flex-col gap-1 text-sm">
            <span className="font-semibold">목록</span>
            <select value={selected} onChange={e => { setSelected(e.target.value); resetImport(); setMessage(null); }}
              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-slate-900">
              {scopes.map(s => (
                <option key={s.scope} value={s.scope}>
                  {s.kind === 'common' ? 'FANUC 공통 알람' : `장비 알람 · ${s.name}`} ({s.count})
                </option>
              ))}
            </select>
          </label>
          <button type="button" className={button} disabled={busy} onClick={() => download(() => alarmGuideApi.formFile(scope?.kind ?? 'template'))}>빈 양식 받기</button>
          <button type="button" className={button} disabled={busy || !scope} onClick={() => download(() => alarmGuideApi.exportFile(selected))}>현재 목록 내보내기</button>
        </div>
        {scope && (
          <p className="mt-2 text-xs text-slate-600">
            {scope.kind === 'template'
              ? `템플릿 ${scope.templateId} · 컨트롤러 ${scope.seriesName ?? '—'} · 사용 장비 ${scope.machines.map(m => m.name || m.machineId).join(', ') || '없음'}`
              : '모든 장비에 적용 (적용 컨트롤러 열을 쓰면 그 컨트롤러에만 적용)'}
            {' · '}마지막 변경 {when(scope.updatedAt)}
          </p>
        )}
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="font-semibold">엑셀 가져오기</h2>
        <p className="mt-1 text-xs text-slate-600">가져오면 선택한 목록 전체가 파일 내용으로 바뀝니다. 먼저 미리보기로 추가·변경·삭제 개수와 잘못된 줄을 확인하세요.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input ref={fileInput} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={e => { setFile(e.target.files?.[0] ?? null); setPreview(null); setMessage(null); }} className="text-sm" />
          <button type="button" className={button} disabled={!file || busy} onClick={() => runImport(false)}>미리보기</button>
          <button type="button" className={primary} disabled={!file || busy || !preview || preview.applied || preview.errorCount > 0}
            onClick={() => { if (window.confirm(`${scope?.name ?? ''} 목록을 이 파일 내용으로 바꿀까요?`)) void runImport(true); }}>반영</button>
        </div>
        {preview && !preview.applied && (
          <div className="mt-3 rounded border border-slate-200 bg-slate-50 p-3 text-sm">
            <p>전체 {preview.summary.total}줄 · 추가 {preview.summary.added} · 변경 {preview.summary.changed} · 삭제 {preview.summary.removed} · 그대로 {preview.summary.unchanged}</p>
            {preview.errorCount > 0 && (
              <div className="mt-2">
                <p className="font-semibold text-rose-700">잘못된 줄 {preview.errorCount}개 — 고친 뒤 다시 미리보기 하세요.</p>
                <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto text-xs text-rose-800">
                  {preview.errors.map((e, i) => <li key={i}>{e.row > 0 ? `${e.row}번째 줄: ` : ''}{e.message}</li>)}
                </ul>
              </div>
            )}
          </div>
        )}
        {message && <p role="status" className={`mt-2 text-sm ${message.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{message.text}</p>}
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">등록된 알람 ({items.length})</h2>
          <input value={filter} onChange={e => setFilter(e.target.value)} placeholder="번호·알람명 찾기"
            className="w-56 rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900" />
        </div>
        {shown.length === 0 ? <p className="mt-2 text-sm text-slate-600">등록된 알람이 없습니다.</p> : (
          <div className="mt-2 max-h-[28rem] overflow-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="sticky top-0 bg-slate-100 text-xs text-slate-700">
                <tr><th className="px-2 py-1.5">번호</th><th className="px-2 py-1.5">알람명</th><th className="px-2 py-1.5">작업자 조치</th><th className="px-2 py-1.5">중요도</th></tr>
              </thead>
              <tbody>
                {shown.map(i => (
                  <tr key={`${i.category}${i.alarmNo}`} className="border-t border-slate-100 align-top">
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-xs">{label(i.category, i.alarmNo)}</td>
                    <td className="px-2 py-1.5">{i.nameKo || i.nameOriginal}{i.nameKo && i.nameOriginal ? <span className="block text-xs text-slate-500">{i.nameOriginal}</span> : null}</td>
                    <td className="whitespace-pre-line px-2 py-1.5 text-xs">{i.operatorAction || '—'}</td>
                    <td className="px-2 py-1.5 text-xs">{i.severity || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="font-semibold">미등록 알람 {unregistered ? `(${unregistered.length})` : ''}</h2>
        <p className="mt-1 text-xs text-slate-600">실제로 발생했는데 조치 목록에 없는 알람입니다. 발생이 많은 순서이니 위에서부터 채우면 됩니다.</p>
        {!unregistered ? <p className="mt-2 text-sm text-slate-600">불러오는 중…</p> : unregistered.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">미등록 알람이 없습니다.</p>
        ) : (
          <div className="mt-2 max-h-[24rem] overflow-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="sticky top-0 bg-slate-100 text-xs text-slate-700">
                <tr><th className="px-2 py-1.5">번호</th><th className="px-2 py-1.5">알람 문구</th><th className="px-2 py-1.5">템플릿</th><th className="px-2 py-1.5">장비</th><th className="px-2 py-1.5 text-right">횟수</th><th className="px-2 py-1.5">마지막</th></tr>
              </thead>
              <tbody>
                {unregistered.map(u => (
                  <tr key={`${u.templateDbId}${u.category}${u.alarmNo}`} className="border-t border-slate-100">
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-xs">{label(u.category, u.alarmNo)}</td>
                    <td className="px-2 py-1.5">{u.alarmMsg}</td>
                    <td className="px-2 py-1.5 text-xs">{u.templateName}</td>
                    <td className="px-2 py-1.5 text-xs">{u.machines.join(', ')}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{u.count}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-xs">{when(u.lastAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
