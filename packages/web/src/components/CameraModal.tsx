import { useState, useRef } from 'react';
import type { CameraConfig } from '../stores/cameraStore';
import { cameraServerApi } from '../lib/api';

// ── 카메라 등록/편집 모달 ────────────────────────────────────────
export function CameraModal({
  camera,
  machines,
  isCreating,
  machineLocked = false,
  saving = false,
  saveError = '',
  onChange,
  onSave,
  onCancel,
}: {
  camera: CameraConfig;
  machines: { machineId: string; name: string }[];
  isCreating: boolean;
  machineLocked?: boolean;
  saving?: boolean;
  saveError?: string;
  onChange: (cam: CameraConfig) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const fingerprint = (value: CameraConfig) => JSON.stringify([value.ipAddress.trim(), value.rtspPort, value.username, value.password, value.streamPath]);
  const initialConnection = useRef(fingerprint(camera));
  const [checking, setChecking] = useState(false);
  const [manual, setManual] = useState(false);
  const [verified, setVerified] = useState<string | null>(null);
  const [checkMessage, setCheckMessage] = useState('');
  const update = (field: keyof CameraConfig, value: string | number | boolean) => {
    if (['ipAddress', 'rtspPort', 'username', 'password', 'streamPath'].includes(field)) { setVerified(null); setCheckMessage(''); }
    onChange({ ...camera, [field]: value });
  };

  const connectionKey = fingerprint(camera);
  const isValid = camera.name.trim() && camera.ipAddress.trim() && (verified === connectionKey || (!isCreating && initialConnection.current === connectionKey));
  const checkConnection = async () => {
    setChecking(true); setVerified(null); setCheckMessage('');
    try {
      const result = await cameraServerApi.discover({ id: camera.id, ipAddress: camera.ipAddress.trim(), rtspPort: camera.rtspPort,
        username: camera.username, password: camera.password, streamPath: camera.streamPath, manual });
      if (result.success && result.data) {
        const updated = { ...camera, streamPath: result.data.streamPath };
        onChange(updated); setVerified(fingerprint(updated)); setCheckMessage('영상 연결을 확인했습니다.');
      } else setCheckMessage(result.error?.message || '카메라 연결을 확인하지 못했습니다.');
    } catch { setCheckMessage('서버에 연결하지 못했습니다. 잠시 후 다시 확인하세요.'); }
    finally { setChecking(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-[480px] max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 sm:p-6">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
          {isCreating ? '카메라 등록' : '카메라 편집'}
        </h3>

        <fieldset disabled={checking || saving} className="space-y-4 min-w-0">
          {/* 이름 */}
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">카메라 이름</label>
            <input
              type="text"
              value={camera.name}
              onChange={(e) => update('name', e.target.value)}
              placeholder="CAM-1호기"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
            />
          </div>

          {/* IP */}
          <div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">IP 주소</label>
              <input
                type="text"
                value={camera.ipAddress}
                onChange={(e) => update('ipAddress', e.target.value)}
                placeholder="192.168.2.201"
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm font-mono"
              />
            </div>
          </div>

          {/* 계정 + 비밀번호 */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">사용자 ID</label>
              <input
                type="text"
                value={camera.username}
                onChange={(e) => update('username', e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">
                비밀번호 {!isCreating && <span className="text-gray-400">(빈칸=유지)</span>}
              </label>
              <input
                type="password"
                value={camera.password}
                onChange={(e) => update('password', e.target.value)}
                placeholder={isCreating ? '' : '****'}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
              />
            </div>
          </div>

          <div className="space-y-2">
            <button type="button" onClick={() => void checkConnection()} disabled={!camera.ipAddress.trim()}
              className="w-full px-3 py-2 rounded-lg bg-blue-600 text-white text-sm disabled:opacity-50">
              {checking ? '연결 확인 중…' : '연결 확인'}
            </button>
            {checkMessage && <p role="status" className={`text-sm ${verified === connectionKey ? 'text-green-600 dark:text-green-400' : 'text-red-500'}`}>{checkMessage}</p>}
          </div>
          <details>
            <summary className="text-sm text-gray-500 cursor-pointer">고급 설정</summary>
            <div className="space-y-3 pt-3">
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">RTSP 포트</label>
                <input type="number" min={1} max={65535} value={camera.rtspPort}
                  onChange={event => update('rtspPort', Number(event.target.value))}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm" />
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-500">
                <input type="checkbox" checked={manual} onChange={event => setManual(event.target.checked)} />영상 경로 직접 지정
              </label>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">스트림 경로</label>
            <input
              type="text"
              value={camera.streamPath}
              disabled={!manual}
              onChange={(e) => update('streamPath', e.target.value)}
              placeholder="/Streaming/Channels/101"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm font-mono"
            />
          </div>
            </div>
          </details>

          {/* 연결 장비 */}
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">연결 장비</label>
            <select
              disabled={machineLocked}
              value={camera.assignedMachineId || ''}
              onChange={(e) => update('assignedMachineId', e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
            >
              <option value="">미지정</option>
              {machines.map((m) => (
                <option key={m.machineId} value={m.machineId}>{m.name}</option>
              ))}
            </select>
          </div>

          {/* 기본 배율 */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-gray-500">기본 배율</label>
              <span className="text-xs font-mono text-blue-400">{(camera.defaultZoom ?? 1.0).toFixed(1)}x</span>
            </div>
            <input
              type="range"
              min={1.0}
              max={4.0}
              step={0.1}
              value={camera.defaultZoom ?? 1.0}
              onChange={(e) => update('defaultZoom', parseFloat(e.target.value))}
              className="w-full accent-blue-500"
            />
            <div className="flex justify-between text-xs text-gray-400 mt-0.5">
              <span>1.0x</span><span>2.0x</span><span>3.0x</span><span>4.0x</span>
            </div>
          </div>

          {/* 해상도 / FPS */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">출력 가로 해상도 (px)</label>
              <input
                type="number"
                min={320}
                max={3840}
                step={160}
                value={camera.width ?? 1280}
                onChange={(e) => update('width', parseInt(e.target.value) || 1280)}
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg text-gray-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">FPS</label>
              <input
                type="number"
                min={1}
                max={60}
                step={1}
                value={camera.fps ?? 20}
                onChange={(e) => update('fps', parseInt(e.target.value) || 20)}
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg text-gray-900 dark:text-white"
              />
            </div>
          </div>

          {/* 활성화 */}
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-700 dark:text-gray-300">카메라 활성화</span>
            <button
              onClick={() => update('enabled', !camera.enabled)}
              className={`relative w-12 h-6 rounded-full transition-colors ${
                camera.enabled ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${
                  camera.enabled ? 'translate-x-6' : ''
                }`}
              />
            </button>
          </div>
        </fieldset>

        {/* 버튼 */}
        {saveError && <p role="alert" className="text-sm text-red-500 mt-3">{saveError}</p>}
        <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-gray-200 dark:border-gray-700">
          <button
            onClick={onCancel}
            disabled={checking || saving}
            className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            취소
          </button>
          <button
            onClick={onSave}
            disabled={!isValid || checking || saving}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? '저장 중…' : isCreating ? '등록' : '저장'}
          </button>
        </div>
      </div>
    </div>
  );
}
