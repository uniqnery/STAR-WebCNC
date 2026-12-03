import { useEffect, useState } from 'react';
import { cameraServerApi } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useCameraStore, type CameraConfig } from '../stores/cameraStore';
import { CameraModal } from './CameraModal';

export function MachineCameras({ machine, onClose }: {
  machine: { machineId: string; name: string }; onClose: () => void;
}) {
  const role = useAuthStore(state => state.user?.role);
  const cameras = useCameraStore(state => state.cameras);
  const [editing, setEditing] = useState<CameraConfig | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [unassignedId, setUnassignedId] = useState('');
  useEffect(() => {
    let active = true;
    void cameraServerApi.getConfigs().then(result => {
      if (!active) return;
      if (!result.success || !Array.isArray(result.data)) throw new Error('카메라 목록을 확인하지 못했습니다.');
      const cameras = result.data as CameraConfig[];
      useCameraStore.setState({ cameras, cameraEnabled: cameras.some(camera => camera.enabled) });
    }).catch(() => { if (active) setError('카메라 목록을 확인하지 못했습니다. 화면을 다시 열어 주세요.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [machine.machineId]);
  if (role !== 'HQ_ENGINEER') return null;

  // Refresh the full list before changing one entry, preserving other machines and masked credentials.
  async function save(camera: CameraConfig, remove = false) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const current = await cameraServerApi.getConfigs();
      if (!current.success || !Array.isArray(current.data)) throw new Error('최신 카메라 목록을 확인하지 못했습니다.');
      const cameras = current.data as CameraConfig[];
      const existing = cameras.find(item => item.id === camera.id);
      if (existing && existing.assignedMachineId && existing.assignedMachineId !== machine.machineId)
        throw new Error('카메라의 연결 설비가 변경됐습니다. 화면을 다시 열어 주세요.');
      if ((!creating || remove) && !existing) throw new Error('카메라가 삭제됐습니다. 화면을 다시 열어 주세요.');
      const updated = { ...camera, assignedMachineId: machine.machineId, password: camera.password || existing?.password || '' };
      const next = remove ? cameras.filter(item => item.id !== camera.id)
        : existing ? cameras.map(item => item.id === camera.id ? updated : item) : [...cameras, updated];
      const result = await cameraServerApi.saveConfigs(next);
      if (!result.success) throw new Error(result.error?.message || '카메라 설정 저장에 실패했습니다.');
      // Only update the local viewing state after server acknowledgement, including an empty list.
      useCameraStore.setState({ cameras: next, cameraEnabled: next.some(item => item.enabled) });
      await useCameraStore.getState().loadFromServer();
      setEditing(null); setUnassignedId('');
    } catch (error) { setError(error instanceof Error ? error.message : '카메라 설정을 저장하지 못했습니다.'); }
    finally { setBusy(false); }
  }
  const assigned = cameras.filter(camera => camera.assignedMachineId === machine.machineId);
  const unassigned = cameras.filter(camera => !camera.assignedMachineId);
  return <section className="mt-6 rounded-lg bg-white dark:bg-gray-800 shadow p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{machine.name} · 카메라 관리</h2>
      <div className="flex gap-3">
        <button type="button" disabled={busy || loading} className="rounded bg-blue-600 text-white px-3 py-2 disabled:opacity-50" onClick={() => {
          setError(''); setCreating(true);
          setEditing({ id: `cam-${crypto.randomUUID()}`, name: '', ipAddress: '', rtspPort: 554, username: 'admin', password: '', streamPath: '', enabled: true, assignedMachineId: machine.machineId });
        }}>카메라 추가</button>
        <button type="button" disabled={busy} onClick={onClose} className="px-2 py-2 text-gray-500">닫기</button>
      </div>
    </div>
    {loading ? <p role="status">카메라 목록 확인 중…</p> : <>
      {assigned.length === 0 && <p className="text-sm text-gray-500">등록된 카메라가 없습니다.</p>}
      <ul className="space-y-3">
        {assigned.map(camera => <li key={camera.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 dark:border-gray-700 py-3">
          <div className="min-w-0"><p className="font-medium text-gray-900 dark:text-white break-words">{camera.name}</p>
            <p className="text-sm text-gray-500 break-all">{camera.ipAddress}:{camera.rtspPort} · {camera.enabled ? '활성' : '비활성'}</p></div>
          <div className="flex gap-4 text-sm">
            <button type="button" disabled={busy} className="text-blue-500" onClick={() => { setCreating(false); setError(''); setEditing({ ...camera, password: '' }); }}>편집</button>
            <button type="button" disabled={busy} className="text-red-500" onClick={() => { if (window.confirm(`${camera.name} 카메라를 삭제하시겠습니까?`)) void save(camera, true); }}>삭제</button>
          </div>
        </li>)}
      </ul>
      {unassigned.length > 0 && <div className="mt-5 flex flex-wrap gap-3 items-center">
        <select aria-label="미지정 카메라" value={unassignedId} disabled={busy} onChange={event => setUnassignedId(event.target.value)} className="max-w-full rounded p-2 bg-gray-100 dark:bg-gray-700">
          <option value="">기존 미지정 카메라 선택</option>
          {unassigned.map(camera => <option key={camera.id} value={camera.id}>{camera.name}</option>)}
        </select>
        <button type="button" disabled={busy || !unassignedId} className="text-blue-500 disabled:opacity-50" onClick={() => {
          const camera = unassigned.find(item => item.id === unassignedId);
          if (camera) { setCreating(false); void save(camera); }
        }}>이 설비에 연결</button>
      </div>}
    </>}
    {error && <p role="alert" className="mt-3 text-sm text-red-500">{error}</p>}
    {editing && <CameraModal camera={editing} machines={[machine]} machineLocked isCreating={creating} saving={busy} saveError={error}
      onChange={setEditing} onSave={() => void save(editing)} onCancel={() => setEditing(null)} />}
  </section>;
}
