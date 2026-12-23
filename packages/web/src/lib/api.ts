import type { FactoryDocument, PersonalView } from '../components/factory/types';
// API Client

import { useAuthStore } from '../stores/authStore';
import type { RoleTestTarget } from './roleTestSession';
import { refreshSession } from './refreshSession';
import type { User } from '../stores/authStore';
import type { DailyRunSummary } from '../stores/machineStore';
import type { CounterField } from '../stores/templateStore';

let schedulerEditSessionId: string | undefined;

const API_BASE_URL = import.meta.env.VITE_API_URL || '';

interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
  };
}

class ApiClient {
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  private getHeaders(): HeadersInit {
    const headers: HeadersInit = {
      'Content-Type': 'application/json',
    };

    const token = useAuthStore.getState().accessToken;
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    if (schedulerEditSessionId) headers['X-Scheduler-Edit-Session'] = schedulerEditSessionId;
    const testRole = useAuthStore.getState().testRole;
    if (testRole) headers['X-Role-Test'] = testRole;

    return headers;
  }

  private async request<T>(url: string, init: RequestInit): Promise<ApiResponse<T>> {
    const before = useAuthStore.getState();
    const response = await fetch(url, init);
    if (response.status !== 401 || !before.isAuthenticated || /\/api\/auth\/(login|register|find-id|refresh)(?:[?]|$)/.test(url))
      return response.json() as Promise<ApiResponse<T>>;
    if (useAuthStore.getState().authEpoch !== before.authEpoch) return { success: false, error: { code: 'SESSION_CHANGED', message: '로그인 상태가 변경됐습니다.' } };
    // A delayed 401 may belong to the token that another request already renewed.
    if (useAuthStore.getState().accessToken === before.accessToken) {
      const result = await refreshSession();
      if (result.status !== 'ok') {
        if (result.status === 'invalid' && useAuthStore.getState().authEpoch === before.authEpoch) {
          useAuthStore.getState().logout(); window.location.href = '/login';
        }
        return { success: false, error: { code: result.status === 'invalid' ? result.code : 'SESSION_REFRESH_UNAVAILABLE',
          message: result.status === 'invalid' ? '다시 로그인하세요.' : '연결을 확인한 후 다시 시도하세요.' } };
      }
    }
    if (useAuthStore.getState().authEpoch !== before.authEpoch) return { success: false, error: { code: 'SESSION_CHANGED', message: '로그인 상태가 변경됐습니다.' } };
    const retryToken = useAuthStore.getState().accessToken;
    const retry = await fetch(url, { ...init, headers: { ...init.headers, ...this.getHeaders() } });
    if (retry.status === 401 && useAuthStore.getState().authEpoch === before.authEpoch && useAuthStore.getState().accessToken === retryToken) {
      useAuthStore.getState().logout(); window.location.href = '/login';
    }
    return retry.json() as Promise<ApiResponse<T>>;
  }

  async get<T>(path: string, options?: { signal: AbortSignal }): Promise<ApiResponse<T>> {
    return this.request<T>(`${this.baseUrl}${path}`, {
      method: 'GET',
      signal: options?.signal,
      headers: this.getHeaders(),
      credentials: 'include',
    });
  }

  async post<T>(path: string, body?: unknown, options?: { signal: AbortSignal }): Promise<ApiResponse<T>> {
    return this.request<T>(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: this.getHeaders(),
      credentials: 'include',
      body: body ? JSON.stringify(body) : undefined,
      signal: options?.signal,
    });
  }

  async put<T>(path: string, body?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>(`${this.baseUrl}${path}`, {
      method: 'PUT',
      headers: this.getHeaders(),
      credentials: 'include',
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async patch<T>(path: string, body?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>(`${this.baseUrl}${path}`, {
      method: 'PATCH',
      headers: this.getHeaders(),
      credentials: 'include',
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async delete<T>(path: string, body?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>(`${this.baseUrl}${path}`, {
      method: 'DELETE',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: this.getHeaders(),
      credentials: 'include',
    });
  }

  // multipart/form-data 전송 (Content-Type 헤더 제외 — 브라우저가 자동 설정)
  async postForm<T>(path: string, form: FormData): Promise<ApiResponse<T>> {
    const headers: HeadersInit = {};
    const token = useAuthStore.getState().accessToken;
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (schedulerEditSessionId) headers['X-Scheduler-Edit-Session'] = schedulerEditSessionId;
    const testRole = useAuthStore.getState().testRole;
    if (testRole) headers['X-Role-Test'] = testRole;
    return this.request<T>(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: form,
    });
  }
}

export const api = new ApiClient(API_BASE_URL);

// Auth API
export const authApi = {
  recordActivity: () => api.post('/api/auth/activity'),
  setTestRole: (role: RoleTestTarget) =>
    api.post<{ role: 'USER' | 'ADMIN' | 'HQ_ENGINEER'; testRole?: RoleTestTarget; releasedMachines: string[] }>('/api/auth/role-test', { role }),
  login: (username: string, password: string, rememberMe = false) =>
    api.post<{
      accessToken: string;
      user: {
        id: string;
        username: string;
        displayName?: string;
        email: string | null;
        mustChangePassword?: boolean;
        role: 'USER' | 'ADMIN' | 'HQ_ENGINEER';
        isRepresentative?: boolean;
      };
    }>('/api/auth/login', { username, password, rememberMe }),

  register: (username: string, email: string, password: string, registrationCode: string, displayName: string) =>
    api.post<{ id: string; username: string; email: string | null }>(
      '/api/auth/register',
      { username, displayName, email, password, registrationCode }
    ),

  logout: () => api.post('/api/auth/logout'),
  findId: (name: string, email: string) => api.post<{ maskedId: string | null }>('/api/auth/find-id', { name, email }),
  changePassword: (currentPassword: string, password: string, passwordConfirm: string) => api.post('/api/auth/change-password', { currentPassword, password, passwordConfirm }),
  updateProfile: (displayName: string) => api.put<{ accessToken: string; user: import('../stores/authStore').User }>('/api/auth/profile', { displayName }),

  refresh: () =>
    api.post<{ accessToken: string }>('/api/auth/refresh'),

  me: () =>
    api.get<User>('/api/auth/me'),
};

export interface AccountMailConfig { host: string; port: number; username: string; from: string; publicUrl: string; hasPassword: boolean }
export const accountRecoveryApi = {
  request: (mode: 'find-id' | 'forgot-password' | 'verify-email', email: string, username = '') =>
    api.post<{ message: string; retryAfter: number }>(`/api/auth/recovery/${mode}`, { email, username }),
  reset: (token: string, password: string, passwordConfirm: string) =>
    api.post<{ message: string; userId?: string }>('/api/auth/recovery/reset-password', { token, password, passwordConfirm }),
  mailSettings: () => api.get<AccountMailConfig | null>('/api/auth/recovery/mail-settings'),
  saveMailSettings: (settings: { host: string; port: number; username: string; from: string; publicUrl: string; password?: string }) => api.put('/api/auth/recovery/mail-settings', settings),
  testMail: (email: string) => api.post('/api/auth/recovery/mail-test', { email }),
};

// Machine API
export const machineApi = {
  getDailyRunRates: () => api.get<{ items: DailyRunSummary[] }>('/api/machines/daily-run-rates'),
  getAll: (page = 1, limit = 20) =>
    api.get<{
      items: unknown[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      serverTime?: number;
    }>(`/api/machines?page=${page}&limit=${limit}`),

  getById: (id: string) => api.get(`/api/machines/${id}`),

  getTelemetry: (id: string) => api.get(`/api/machines/${id}/telemetry`),

  getAlarms: (id: string, page = 1, limit = 50, activeOnly = false) =>
    api.get(`/api/machines/${id}/alarms?page=${page}&limit=${limit}&active=${activeOnly}`),

  acquireControl: (id: string, sessionId: string) =>
    api.post<{ acquired: boolean; expiresIn: number }>(`/api/machines/${id}/control/acquire`, { sessionId }),

  releaseControl: (id: string) =>
    api.post(`/api/machines/${id}/control/release`),

  extendControl: (id: string) =>
    api.post<{ extended: boolean; expiresIn: number }>(`/api/machines/${id}/control/extend`),

  getNextId: () =>
    api.get<{ nextId: string }>('/api/machines/next-id'),

  create: (payload: {
    name: string;
    ipAddress: string;
    port: number;
    modelName?: string;
    serialNumber?: string;
    location?: string;
    templateId: string;
  }) => api.post<{ id: string; machineId: string }>('/api/machines', payload),

  delete: (id: string) => api.delete(`/api/machines/${id}`),

  update: (id: string, payload: {
    name?: string;
    ipAddress?: string;
    port?: number;
    modelName?: string;
    serialNumber?: string;
    location?: string;
    templateId?: string;
  }) => api.put(`/api/machines/${id}`, payload),
};

// Command API
export const commandApi = {
  /** 명령 전송 (즉시 PENDING 응답) */
  send: (machineId: string, command: string, params?: Record<string, unknown>) =>
    api.post<{ correlationId: string; status: string }>(`/api/commands/${machineId}`, {
      command,
      params,
    }),

  /**
   * 명령 전송 후 Agent 실행 결과까지 동기 대기 (?wait=true)
   * timeoutMs 초과 시 504 응답 (COMMAND_TIMEOUT)
   */
  sendAndWait: (
    machineId: string,
    command: string,
    params?: Record<string, unknown>,
    timeoutMs = 30_000,
  ) =>
    api.post<{
      correlationId: string;
      status: string;
      result?: unknown;
      errorCode?: string;
      errorMessage?: string;
    }>(`/api/commands/${machineId}?wait=true&timeout=${timeoutMs}`, {
      command,
      params,
    }),

  getStatus: (machineId: string, correlationId: string) =>
    api.get(`/api/commands/${machineId}/${correlationId}`),

  getHistory: (machineId: string, page = 1, limit = 20) =>
    api.get(`/api/commands/${machineId}?page=${page}&limit=${limit}`),
};

// Scheduler API
export const schedulerApi = {
  editSession: (machineId: string, action: 'start' | 'renew' | 'finish') => {
    schedulerEditSessionId ??= globalThis.crypto.randomUUID();
    return api.post('/api/scheduler/edit-session', { machineId, action });
  },
  // ── 큐 CRUD ──────────────────────────────────────────────────
  getRows: (machineId: string) =>
    api.get<{ rows: unknown[]; state: string }>(`/api/scheduler/rows?machineId=${machineId}`),

  addRow: (data: { machineId: string; mainProgramNo: string; subProgramNo?: string; preset: number }) =>
    api.post('/api/scheduler/rows', data),

  batchRegister: (data: { machineId: string; programNos: string[]; subProgramNo?: string; preset?: number }) =>
    api.post('/api/scheduler/rows/batch-register', data),

  resyncProgramRow: (rowId: string) =>
    api.post(`/api/scheduler/rows/${rowId}/resync-program`),

  updateRow: (rowId: string, data: { mainProgramNo?: string; subProgramNo?: string | null; preset?: number; count?: number; productionComment?: string; expectedUpdatedAt?: string }) =>
    api.put(`/api/scheduler/rows/${rowId}`, data),

  deleteRow: (rowId: string) =>
    api.delete(`/api/scheduler/rows/${rowId}`),

  reorderRows: (machineId: string, orderedIds: string[]) =>
    api.post('/api/scheduler/rows/reorder', { machineId, orderedIds }),

  // ── 실행 제어 ─────────────────────────────────────────────────
  start: (machineId: string) =>
    api.post(`/api/scheduler/start?machineId=${machineId}`),

  resume: (machineId: string) =>
    api.post(`/api/scheduler/resume?machineId=${machineId}`),

  pause: (machineId: string) =>
    api.post(`/api/scheduler/pause?machineId=${machineId}`),

  cancel: (machineId: string) =>
    api.post(`/api/scheduler/cancel?machineId=${machineId}`),

  reset: (machineId: string) =>
    api.post(`/api/scheduler/reset?machineId=${machineId}`),

  clearAll: (machineId: string) =>
    api.delete(`/api/scheduler/rows?machineId=${machineId}`),
};

// Alarm API
export const alarmApi = {
  getAlarms: (options?: {
    machineId?: string;
    active?: boolean;
    page?: number;
    limit?: number;
  }) => {
    const params = new URLSearchParams();
    if (options?.machineId) params.append('machineId', options.machineId);
    if (options?.active !== undefined) params.append('active', String(options.active));
    params.append('page', String(options?.page || 1));
    params.append('limit', String(options?.limit || 100));
    return api.get(`/api/alarms?${params.toString()}`);
  },

  acknowledge: (alarmId: string) =>
    api.post(`/api/alarms/${alarmId}/acknowledge`),

  getStats: () =>
    api.get('/api/alarms/stats'),
};

// Transfer API
export const transferApi = {
  listPrograms: (machineId: string) =>
    api.get(`/api/transfer/${machineId}/programs`),

  upload: async (machineId: string, file: File, programNo?: string) => {
    const formData = new FormData();
    formData.append('file', file);
    if (programNo) formData.append('programNo', programNo);

    const token = useAuthStore.getState().accessToken;
    const response = await fetch(`${API_BASE_URL}/api/transfer/${machineId}/upload`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
      body: formData,
    });
    return response.json();
  },

  download: (machineId: string, programNo: string) =>
    api.get(`/api/transfer/${machineId}/download/${programNo}`),
};

// Backup API
export const backupApi = {
  getHistory: (machineId: string, page = 1, limit = 20) =>
    api.get(`/api/backup/${machineId}?page=${page}&limit=${limit}`),

  /** 전 호기 통합 이력 (machineId를 주면 해당 호기만) */
  getAll: (machineId?: string, page = 1, limit = 200) => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (machineId) params.set('machineId', machineId);
    return api.get(`/api/backup?${params.toString()}`);
  },

  create: (machineId: string, type: 'PARAMETER' | 'PROGRAM' | 'PCODE' | 'MACRO' | 'PMC' | 'FULL' | 'SRAM') =>
    api.post(`/api/backup/${machineId}`, { type }),

  download: async (backupId: string) => {
    const token = useAuthStore.getState().accessToken;
    const response = await fetch(`${API_BASE_URL}/api/backup/download/${backupId}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
    });
    if (response.ok) {
      return { success: true, data: await response.arrayBuffer() };
    }
    return { success: false, error: { code: 'DOWNLOAD_FAILED', message: '다운로드 실패' } };
  },
};

// Production API
export const productionApi = {
  correct: (data: { eventId: string; machineId: string; referenceEventId: string; quantity: number; reason: string; programNo: string; productionName: string }) => api.post('/api/production/corrections', data),
  getFeatures: () => api.get<{ mesEnabled: boolean }>('/api/production/features'),
  setFeatures: (mesEnabled: boolean) => api.put<{ mesEnabled: boolean }>('/api/production/features', { mesEnabled }),
  getAssignment: (machineId: string) => api.get<{ assignment: { workOrderId: string } | null; orders: { id: string; orderNumber: string; productName?: string; programNumber?: string }[] }>(`/api/production/assignments/${machineId}`),
  setAssignment: (machineId: string, workOrderId: string | null) => api.put(`/api/production/assignments/${machineId}`, { workOrderId }),
  getStats: (timeRange: 'today' | 'week' | 'month' | 'last7' | 'last30', machineId?: string, dashboard = false) => {
    const params = new URLSearchParams({ timeRange });
    if (machineId) params.append('machineId', machineId);
    if (dashboard) params.set('dashboard', 'true');
    return api.get(`/api/production/stats?${params.toString()}`);
  },

  getLogs: (machineId: string, page = 1, limit = 50) =>
    api.get(`/api/production/${machineId}/logs?page=${page}&limit=${limit}`),
};

// Work Order API
export const workOrderApi = {
  getAll: (status?: string, page = 1, limit = 50) => {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (status) params.append('status', status);
    return api.get(`/api/work-orders?${params.toString()}`);
  },

  getById: (id: string) =>
    api.get(`/api/work-orders/${id}`),

  create: (data: Partial<{
    orderNumber: string;
    productCode: string;
    productName: string;
    productionComment: string;
    targetQuantity: number;
    assignedMachine: string;
    programNumber: string;
    priority: number;
    scheduledStart: string;
    scheduledEnd: string;
  }>) =>
    api.post('/api/work-orders', data),

  update: (id: string, data: Partial<{
    assignedMachine: string;
    programNumber: string;
    priority: number;
    scheduledStart: string;
    scheduledEnd: string;
  }>) =>
    api.put(`/api/work-orders/${id}`, data),

  start: (id: string) =>
    api.post(`/api/work-orders/${id}/start`),

  complete: (id: string) =>
    api.post(`/api/work-orders/${id}/complete`),

  cancel: (id: string) =>
    api.post(`/api/work-orders/${id}/cancel`),
};

// Audit API
export const auditApi = {
  getLogs: (options?: {
    page?: number;
    limit?: number;
    action?: string;
    targetId?: string;
    userId?: string;
    startDate?: string;
    endDate?: string;
  }) => {
    const params = new URLSearchParams();
    params.append('page', String(options?.page || 1));
    params.append('limit', String(options?.limit || 50));
    if (options?.action) params.append('action', options.action);
    if (options?.targetId) params.append('targetId', options.targetId);
    if (options?.userId) params.append('userId', options.userId);
    if (options?.startDate) params.append('startDate', options.startDate);
    if (options?.endDate) params.append('endDate', options.endDate);
    return api.get(`/api/audit?${params.toString()}`);
  },
};

// Camera API
export const cameraApi = {
  getAll: () =>
    api.get('/api/cameras'),

  create: (config: Record<string, unknown>) =>
    api.post('/api/cameras', config),

  update: (id: string, config: Record<string, unknown>) =>
    api.put(`/api/cameras/${id}`, config),

  delete: (id: string) =>
    api.delete(`/api/cameras/${id}`),

  getWebRTCOffer: (id: string) =>
    api.post(`/api/cameras/${id}/webrtc/offer`),

  getStatus: (id: string) =>
    api.get(`/api/cameras/${id}/status`),
};

// Program Transfer Config API
export const programTransferApi = {
  // 서버 파일시스템 폴더 목록 조회
  listFolders: (basePath: string) =>
    api.get(`/api/filesystem/list?path=${encodeURIComponent(basePath)}`),

  // 장비 프로그램 파일전송 설정 조회
  getConfig: (machineId: string) =>
    api.get(`/api/machines/${machineId}/program-transfer-config`),

  // 장비 프로그램 파일전송 설정 저장 (관리자 전용)
  saveConfig: (machineId: string, config: { path1: string; path2: string; path3?: string; mainMode?: 'memory' | 'transfer'; subMode?: 'memory' | 'transfer'; mainTempProgramNo?: number; mainParkingProgramNo?: number; subTempProgramNo?: number; subParkingProgramNo?: number }) =>
    api.put(`/api/machines/${machineId}/program-transfer-config`, config),
};

// NC Data API (Offset / Count / Tool-Life)
export const ncDataApi = {
  // 오프셋 읽기 (마모만, path=1|2)
  readOffsets: (machineId: string, path: number) =>
    api.get(`/api/machines/${machineId}/offsets?path=${path}&count=64`),

  // 오프셋 쓰기 (단일 항목, 제어권 필요)
  // no: 공구 번호 (1-based), axis: 'X'|'Z'|'Y'|'R', value: mm 단위
  writeOffset: (machineId: string, path: number, no: number, axis: string, value: number, additiveDelta?: number) =>
    api.put(`/api/machines/${machineId}/offsets`, { path, no, axis, value, additiveDelta }),

  // 카운터 데이터 읽기 (템플릿 CounterConfig 기반)
  readCount: (machineId: string) =>
    api.get<{ fields: (CounterField & { value: number | null })[]; cycleTimeSeconds?: number | null; runState?: number | null; presetMinGap?: number }>(`/api/machines/${machineId}/count`),

  // 카운터 변수 쓰기 (수정 권한 필요)
  writeCountVar: (machineId: string, field: Pick<CounterField, 'key' | 'varType' | 'varNo'>, value: number) =>
    api.put(`/api/machines/${machineId}/count`, { key: field.key, varType: field.varType, varNo: field.varNo, value }),

  // 공구 수명 데이터 읽기 (path=1|2)
  readToolLife: (machineId: string, path = 1) =>
    api.get(`/api/machines/${machineId}/tool-life?path=${path}`),

  // 공구 수명 변수 쓰기 (수정 권한 필요)
  writeToolLifeVar: (machineId: string, varNo: number, value: number, varType?: string, dataType?: string, path = 1) =>
    api.put(`/api/machines/${machineId}/tool-life`, { varNo, value, varType, dataType, path }),
};

// File Management API (저장소/트랜스퍼/뷰어)
export const fileApi = {
  // 프로그램 저장소 파일 목록
  listRepoFiles: (machineId: string, pathKey: string) =>
    api.get(`/api/files/repo/${machineId}/${pathKey}`),

  getRepoPath1Info: (machineId: string) =>
    api.get(`/api/files/repo/${machineId}/path1/info`),

  // 외부 PC → 장비별 Path1 프로그램 저장소 파일 업로드
  uploadRepoFile: (machineId: string, file: File, options?: { targetProgramNo?: string; comment?: string; overwrite?: boolean }) => {
    const form = new FormData();
    form.append('file', file, file.name);
    if (options?.targetProgramNo) form.append('targetProgramNo', options.targetProgramNo);
    if (options?.comment) form.append('comment', options.comment);
    form.append('overwrite', String(options?.overwrite ?? false));
    return api.postForm(`/api/files/repo/${machineId}/path1/upload`, form);
  },

  updateRepoComment: (machineId: string, programNo: string, comment: string) =>
    api.patch(`/api/files/repo/${machineId}/path1/${encodeURIComponent(programNo)}/comment`, { comment }),

  // PC 공용 저장소 파일 목록
  listShareFiles: () =>
    api.get('/api/files/share'),

  // 외부 PC → share 폴더 파일 업로드 (multipart)
  uploadShareFile: (file: File, machineId?: string) => {
    const form = new FormData();
    form.append('file', file, file.name);
    if (machineId) form.append('machineId', machineId);
    return api.postForm('/api/files/share/upload', form);
  },

  // CNC 프로그램 목록 (기존 transferApi.listPrograms 래핑)
  listCncFiles: (machineId: string, path = 1) =>
    api.get(`/api/transfer/${machineId}/programs?path=${path}`),

  // 파일 내용 읽기
  readFile: (root: string, machineId: string, fileName: string, pathKey?: string) =>
    api.get(`/api/files/read?root=${root}&machineId=${machineId}&name=${encodeURIComponent(fileName)}${pathKey ? `&pathKey=${pathKey}` : ''}`),

  // 파일 저장
  writeFile: (root: string, machineId: string, fileName: string, content: string, pathKey?: string) =>
    api.put('/api/files/write', { root, machineId, pathKey, fileName, content }),

  // 파일 삭제
  deleteFiles: (root: string, machineId: string, fileNames: string[], pathKey?: string) =>
    api.post('/api/files/delete', { root, machineId, pathKey, fileNames }),

  // CNC 프로그램 내용 미리보기 (동기 응답)
  readCncProgram: (machineId: string, programNo: number, path = 1) =>
    api.get(`/api/transfer/${machineId}/preview/${programNo}?path=${path}`),

  // 파일 전송 (PC ↔ CNC)
  getFileHistory: (limit = 100) =>
    api.get(`/api/files/history?limit=${limit}`),

  transfer: (machineId: string, direction: string, fileNames: string[], conflictPolicy: string, path = 1, targetProgramNos?: Record<string, string>, forceOverwrite?: boolean) =>
    api.post('/api/files/transfer', { machineId, direction, fileNames, conflictPolicy, path, targetProgramNos, forceOverwrite }),
};

// User Activity History API
export const userActivityApi = {
  getHistory: (machineId: string, page: 'control' | 'scheduler' | 'monitor', limit = 100) =>
    api.get(`/api/user-activities?machineId=${encodeURIComponent(machineId)}&page=${encodeURIComponent(page)}&limit=${limit}`),
};
// Template API (HQ_ENGINEER/ADMIN 전용 - 장비 템플릿 관리)
export const templateApi = {
  getAll: () =>
    api.get('/api/templates'),

  getById: (id: string) =>
    api.get(`/api/templates/${id}`),

  create: (template: Record<string, unknown>) =>
    api.post('/api/templates', template),

  update: (id: string, template: Record<string, unknown>) =>
    api.put(`/api/templates/${id}`, template),

  remove: (id: string) =>
    api.delete(`/api/templates/${id}`),

  reload: (id: string) =>
    api.post(`/api/templates/${id}/reload`),

  uploadPhoto: (id: string, photo: Blob, name: string) => {
    const form = new FormData();
    form.append('photo', photo, name);
    return api.postForm<{ photoUrl: string }>(`/api/templates/${id}/photo`, form);
  },

  deletePhoto: (id: string) =>
    api.delete(`/api/templates/${id}/photo`),
};

// Diagnostics API
export interface AgentDiagStatus {
  machineId: string;
  machineName: string;
  online: boolean;
  lastSeenMs?: number;
  ipAddress: string;
}

export interface DiagnosticsData {
  timestamp: string;
  services: {
    database: { connected: boolean; latencyMs?: number; error?: string };
    redis: { connected: boolean; error?: string };
    mqtt: { connected: boolean; error?: string };
    websocket: { clientCount: number };
  };
  agents: AgentDiagStatus[];
}

export interface WindowsStartupStatus {
  supported: boolean;
  enabled: boolean;
  serverName: string;
  windowsUser?: string;
  taskState?: string;
  lastRunAt?: string | null;
  report?: { stage: string; message: string; checkedAt: string } | null;
}

export type ScreenTheme = 'current' | 'dark' | 'violet';

export const settingsApi = {
  getScreenTheme: () => api.get<{ theme: ScreenTheme }>('/api/settings/screen-theme'),
  setScreenTheme: (theme: ScreenTheme) => api.put<{ theme: ScreenTheme }>('/api/settings/screen-theme', { theme }),
  getControlLockDuration: () => api.get<{ minutes: number }>('/api/settings/control-lock-duration'),
  setControlLockDuration: (minutes: number) =>
    api.put<{ minutes: number }>('/api/settings/control-lock-duration', { minutes }),
  getWindowsStartup: () => api.get<WindowsStartupStatus>('/api/settings/windows-startup'),
  setWindowsStartup: (enabled: boolean) => api.put<WindowsStartupStatus>('/api/settings/windows-startup', { enabled }),
  getRegistrationCodes: () =>
    api.get<{ operatorCode: string; initialCodeInUse?: boolean }>(
      '/api/settings/registration-codes'
    ),
  updateRegistrationCodes: (codes: { operatorCode: string }) =>
    api.put<{ initialCodeInUse: boolean }>('/api/settings/registration-codes', codes),
};

export interface ManagedUser extends User {
  isApproved: boolean;
  isActive: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  lastActivityAt?: string | null;
}

export const usersApi = {
  list: () => api.get<{ items: ManagedUser[] }>('/api/users'),
  update: (id: string, changes: { role?: 'USER' | 'ADMIN'; isApproved?: boolean; isActive?: boolean }) =>
    api.patch(`/api/users/${encodeURIComponent(id)}`, changes),
  setRepresentative: (userId: string | null) => api.put('/api/users/representative', { userId }),
  resetPassword: (id: string) => api.post<{ temporaryPassword: string }>(`/api/users/${encodeURIComponent(id)}/reset-password`),
  remove: (id: string, confirmUsername: string) => api.delete(`/api/users/${encodeURIComponent(id)}`, { confirmUsername }),
};

export const layoutApi = {
  getFactoryLayout: () =>
    api.get<unknown>('/api/settings/factory-layout'),
  saveFactoryLayout: (layout: unknown) =>
    api.put('/api/settings/factory-layout', layout),
};

export const cameraServerApi = {
  stopStream: (id: string, viewer: string) => fetch(`/api/camera/${encodeURIComponent(id)}/stream/${encodeURIComponent(viewer)}`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${useAuthStore.getState().accessToken ?? ''}` }, keepalive: true }),
  keepStreamAlive: (id: string, viewer: string) => fetch(`/api/camera/${encodeURIComponent(id)}/stream/${encodeURIComponent(viewer)}/keepalive`, {
    method: 'POST', headers: { Authorization: `Bearer ${useAuthStore.getState().accessToken ?? ''}` } }),
  discover: (camera: { id: string; ipAddress: string; rtspPort: number; username: string; password: string; streamPath: string; manual: boolean }) =>
    api.post<{ streamPath: string }>('/api/camera/discover', camera),
  playback: (cameraId: string, signal: AbortSignal) => api.get<import('./cameraRtc').CameraPlayback>(`/api/camera/${cameraId}/playback`, { signal }),
  rtcOffer: async (cameraId: string, sdp: string, signal: AbortSignal, highQuality = false) => {
    const response = await fetch(`/api/camera/${encodeURIComponent(cameraId)}/rtc${highQuality ? '?quality=hd' : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/sdp', Authorization: `Bearer ${useAuthStore.getState().accessToken ?? ''}` }, body: sdp, signal });
    if (!response.ok) throw new Error('Video connection unavailable');
    const result = await response.json();
    if (!result.success || !result.data) throw new Error('Video connection unavailable');
    return result.data as { sdp: string; session: string };
  },
  rtcKeepAlive: async (cameraId: string, session: string) => {
    const result = await api.post(`/api/camera/${encodeURIComponent(cameraId)}/rtc/${encodeURIComponent(session)}/keepalive`, {});
    if (!result.success) throw new Error('Camera session unavailable');
    return result;
  },
  rtcRemove: (cameraId: string, session: string) => fetch(`/api/camera/${encodeURIComponent(cameraId)}/rtc/${encodeURIComponent(session)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${useAuthStore.getState().accessToken ?? ''}` }, keepalive: true }),
  /** 서버에 저장된 카메라 설정 목록 조회 */
  getConfigs: () =>
    api.get<unknown[]>('/api/camera/configs'),

  /** 카메라 설정 전체를 서버에 저장 */
  saveConfigs: (cameras: unknown[]) =>
    api.put('/api/camera/configs', cameras),

  /** 특정 카메라 스트림 활성 여부 */
  getStatus: (cameraId: string) =>
    api.get<{ id: string; streaming: boolean }>(`/api/camera/${cameraId}/status`),

  openHlsSession: (cameraId: string, signal: AbortSignal) =>
    api.post(`/api/camera/${cameraId}/hls/session`, undefined, { signal }),

  /** MJPEG 스트림 URL 생성 (token 포함) — <img src> 에 직접 사용 */
  getStreamUrl: (cameraId: string): string => {
    const token = useAuthStore.getState().accessToken ?? '';
    return `/api/camera/${cameraId}/stream?token=${encodeURIComponent(token)}`;
  },
};

export const notificationApi = {
  getVapidPublicKey: () =>
    api.get<{ publicKey: string }>('/api/notifications/vapid-public-key'),

  subscribe: (subscription: PushSubscriptionJSON) =>
    api.post('/api/notifications/subscribe', { subscription }),

  unsubscribe: (endpoint: string) =>
    api.post('/api/notifications/unsubscribe', { endpoint }),

  /** 이 기기 알림 설정(받을 장비·받지 않는 시간). endpoint는 주소가 아니라 본문으로 보낸다. */
  getDevice: (endpoint: string) =>
    api.post<PushDevicePreference>('/api/notifications/device', { endpoint }),

  saveDevice: (endpoint: string, preference: PushDevicePreference) =>
    api.put<PushDevicePreference>('/api/notifications/device', { endpoint, ...preference }),

  testDevice: (endpoint: string) =>
    api.post('/api/notifications/device/test', { endpoint }),
};

export interface PushDevicePreference {
  allMachines: boolean;
  machineIds: string[];
  quietEnabled: boolean;
  quietStart: string; // HH:mm, 서버 PC 시각 기준
  quietEnd: string;
}

export const diagnosticsApi = {
  /** 시스템 전체 연결 상태 조회 */
  getStatus: () =>
    api.get<DiagnosticsData>('/api/diagnostics'),

  /** 특정 장비 Agent에 PING 명령 전송 후 응답 대기 (5초) */
  pingAgent: (machineId: string) =>
    api.post<{
      correlationId: string;
      status: string;
      result?: { pong: boolean; timestamp: string };
      errorCode?: string;
      errorMessage?: string;
    }>(`/api/commands/${machineId}?wait=true&timeout=5000`, {
      command: 'PING',
    }),
};

export const factoryStudioApi = {
  get: () => api.get<FactoryDocument | null>('/api/settings/factory-studio'),
  save: (document: FactoryDocument) => api.put<FactoryDocument>('/api/settings/factory-studio', document),
};

export const factoryViewApi = {
  get: () => api.get<{ view: PersonalView | null }>('/api/settings/factory-view'),
  save: (view: PersonalView) => api.put<{ view: PersonalView }>('/api/settings/factory-view', view),
};

// 알람 조치 목록·현장 메모 (서버 routes/alarmGuides.ts)
export interface AlarmGuideItem {
  category: string; alarmNo: number; nameOriginal: string; nameKo: string; cause: string;
  operatorAction: string; maintenanceAction: string; resetMethod: string; severity: string;
  manualRef: string; note: string; controllers: string;
}
export interface AlarmGuideMemo {
  id: string; text: string; createdAt: string; updatedAt: string | null;
  createdBy: string | null; updatedBy: string | null; machineName: string | null;
  canEdit: boolean; canDelete: boolean; // 수정: 작성한 본인 / 삭제: 본인·대표 관리자·본사 엔지니어
}
export interface AlarmGuideLookup {
  category: string | null; label: string; source: 'template' | 'common' | null; templateName: string;
  guide: AlarmGuideItem | null; memos: AlarmGuideMemo[]; canWriteMemo: boolean;
}
export interface AlarmGuideScope {
  scope: string; kind: 'template' | 'common'; name: string; templateId: string | null; seriesName: string | null;
  machines: Array<{ machineId: string; name: string }>; count: number; updatedAt: string | null;
}
export interface AlarmGuideImportResult {
  applied: boolean; errorCount: number; errors: Array<{ row: number; message: string }>;
  summary: { total: number; added: number; changed: number; removed: number; unchanged: number };
}
export interface UnregisteredAlarm {
  templateDbId: string; templateName: string; category: string | null; alarmNo: number; alarmMsg: string;
  count: number; lastAt: string | null; machines: string[];
}

async function downloadFile(path: string): Promise<{ success: boolean; blob?: Blob; fileName?: string }> {
  const { accessToken, testRole } = useAuthStore.getState();
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (testRole) headers['X-Role-Test'] = testRole;
  const response = await fetch(`${API_BASE_URL}${path}`, { headers, credentials: 'include' });
  if (!response.ok) return { success: false };
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  return { success: true, blob: await response.blob(), fileName: encoded ? decodeURIComponent(encoded) : 'alarm-guide.xlsx' };
}

export const alarmGuideApi = {
  lookup: (machineId: string, alarmNo: number, category?: string) => {
    const params = new URLSearchParams({ machineId, alarmNo: String(alarmNo) });
    if (category) params.set('category', category);
    return api.get<AlarmGuideLookup>(`/api/alarm-guides/lookup?${params.toString()}`);
  },
  addMemo: (machineId: string, alarmNo: number, category: string | undefined, text: string) =>
    api.post<{ id: string }>('/api/alarm-guides/memos', { machineId, alarmNo, category, text }),
  updateMemo: (id: string, text: string) => api.put<{ id: string }>(`/api/alarm-guides/memos/${id}`, { text }),
  deleteMemo: (id: string) => api.delete(`/api/alarm-guides/memos/${id}`),
  scopes: () => api.get<AlarmGuideScope[]>('/api/alarm-guides/scopes'),
  items: (scope: string) => api.get<{ scope: string; kind: string; name: string; items: AlarmGuideItem[] }>(`/api/alarm-guides/${encodeURIComponent(scope)}/items`),
  unregistered: () => api.get<UnregisteredAlarm[]>('/api/alarm-guides/unregistered'),
  importFile: (scope: string, file: File, apply: boolean) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return api.postForm<AlarmGuideImportResult>(`/api/alarm-guides/${encodeURIComponent(scope)}/import${apply ? '?apply=1' : ''}`, form);
  },
  exportFile: (scope: string) => downloadFile(`/api/alarm-guides/${encodeURIComponent(scope)}/export`),
  formFile: (kind: 'template' | 'common') => downloadFile(`/api/alarm-guides/form/${kind}`),
};
