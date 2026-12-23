import express from 'express';
import { dataWriteActivity, activityPageForCommand, isDataWriteCommand } from './lib/dataWriteHistory';
import { recordCompletion, type ProductionCompletion } from './lib/productionTracking';
import { recordCounterEvent } from './lib/counterTracking';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { createServer } from 'http';
import path from 'path';

// Config & Routes
import { config } from './config';
import authRoutes from './routes/auth';
import usersRoutes from './routes/users';
import machineRoutes from './routes/machines';
import commandRoutes from './routes/commands';
import schedulerRoutes, {
  handleSchedulerM20,
  handleSchedulerRowCompleted,
  handleSchedulerCompleted,
  handleSchedulerPaused,
  handleSchedulerError,
  handleSchedulerControlDenied,
} from './routes/scheduler';
import alarmRoutes, { reconcileAlarmSnapshot, storeAlarm } from './routes/alarms';
import transferRoutes from './routes/transfer';
import backupRoutes, { updateBackupStatus } from './routes/backup';
import productionRoutes from './routes/production';
import workOrderRoutes from './routes/workOrder';
import auditRoutes from './routes/audit';
import templateRoutes from './routes/templates';
import fileRoutes from './routes/files';
import userActivityRoutes from './routes/userActivities';
import diagnosticsRoutes from './routes/diagnostics';
import settingsRoutes from './routes/settings';
import cameraRoutes from './routes/camera';
import notificationRoutes from './routes/notifications';
import alarmGuideRoutes from './routes/alarmGuides';
import { syncAlarmGuidesFromFiles } from './lib/alarmGuideStore';
import { errorHandler } from './middleware/error';
import { pushService } from './lib/pushService';
import { pushAlertMonitor } from './lib/pushAlertRuntime';
import { gateAllowsPush } from './lib/pushAlerts';
import { alarmCategoryOf } from './lib/alarmCategory';
import { createFirstAlarmPush } from './lib/alarmPush';

// Services
import { wsService } from './lib/websocket';
import { mqttService, TOPICS, TelemetryMessage, AlarmMessage, EventMessage, CommandResultMessage, PmcBitsMessage } from './lib/mqtt';
import { redisService, REDIS_KEYS } from './lib/redis';
import { commandWaiter } from './lib/commandWaiter';
import { prisma } from './lib/prisma';
import { syncTemplatesFromFiles } from './lib/templateSync';
import { completeCncDownload, updateFileOperationByCorrelation } from './lib/fileOperationHistory';

// Express App
const app = express();

function readStringField(source: unknown, key: string): string | undefined {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return undefined;
  const value = (source as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function readNumberField(source: unknown, key: string): number | undefined {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return undefined;
  const value = (source as Record<string, unknown>)[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

const MODE_PANEL_KEY_IDS = new Set(['EDIT', 'MEMORY', 'MEM', 'MDI', 'JOG', 'HANDLE', 'DNC', 'TAPE']);

function buildControlActivity(command: string, params: unknown, result: unknown): { action: string; detail?: string } | null {
  const normalized = command.toUpperCase();
  const dataActivity = dataWriteActivity(normalized, params, result);
  if (dataActivity) return dataActivity;

  if (normalized === 'WRITE_OFFSET') {
    const pathNo = readNumberField(result, 'path') ?? readNumberField(params, 'path');
    const toolNo = readNumberField(result, 'toolNo') ?? readNumberField(params, 'toolNo');
    const axisIdx = readNumberField(result, 'axisIdx') ?? readNumberField(params, 'axisIdx');
    const value = readNumberField(result, 'value') ?? readNumberField(params, 'value');
    const delta = readNumberField(params, 'additiveDelta');
    const displayValue = delta === undefined ? value : `${delta >= 0 ? '+' : ''}${delta}`;
    const axis = axisIdx === undefined ? undefined : ['X', 'Y', 'Z', 'R'][axisIdx];
    const detail = [
      pathNo === undefined ? undefined : `PATH${pathNo}`,
      toolNo === undefined ? undefined : `공구 ${toolNo}`,
      [axis, displayValue].filter((part) => part !== undefined).join(' '),
    ].filter(Boolean).join(' / ');
    return { action: '오프셋 수정', detail: detail || undefined };
  }

  if (normalized === 'PMC_WRITE') {
    const label = readStringField(params, 'panelLabel')
      ?? readStringField(params, 'keyLabel')
      ?? readStringField(params, 'label')
      ?? readStringField(result, 'address')
      ?? '조작';
    const keyId = readStringField(params, 'panelKeyId')?.toUpperCase();
    const groupName = readStringField(params, 'panelGroupName')?.toUpperCase();
    const address = readStringField(params, 'address') ?? readStringField(result, 'address');
    const holdMs = readNumberField(params, 'holdMs') ?? readNumberField(result, 'holdMs');
    const isModeCommand = groupName === 'MODE' || (keyId ? MODE_PANEL_KEY_IDS.has(keyId) : false);

    const detailParts = [address, holdMs !== undefined ? `hold ${holdMs}ms` : null].filter(Boolean);
    return {
      action: isModeCommand ? `${label} 모드 조작 실행` : `${label} 조작 실행`,
      detail: detailParts.length > 0 ? detailParts.join(' / ') : undefined,
    };
  }

  if (normalized === 'WRITE_MDI') {
    const program = readStringField(params, 'program') ?? '';
    const pathNo = readNumberField(params, 'path') ?? readNumberField(result, 'path');
    const compactProgram = program.replace(/\s+/g, ' ').trim();
    const preview = compactProgram.length > 80 ? `${compactProgram.slice(0, 80)}...` : compactProgram;
    const detailParts = [pathNo ? `PATH${pathNo}` : null, preview || null].filter(Boolean);
    return {
      action: 'MDI 프로그램 입력 실행',
      detail: detailParts.length > 0 ? detailParts.join(' / ') : undefined,
    };
  }

  if (normalized === 'SEARCH_PROGRAM') {
    const programNo = readNumberField(params, 'programNo') ?? readNumberField(result, 'programNo');
    const pathNo = readNumberField(params, 'path') ?? readNumberField(result, 'path');
    const detailParts = [programNo ? `O${String(programNo).padStart(4, '0')}` : null, pathNo ? `PATH${pathNo}` : null].filter(Boolean);
    return {
      action: 'EDIT 프로그램 선택 실행',
      detail: detailParts.length > 0 ? detailParts.join(' / ') : undefined,
    };
  }

  if (normalized === 'UPLOAD_PROGRAM') {
    const fileName = readStringField(params, 'fileName') ?? readStringField(result, 'fileName');
    const pathNo = readNumberField(params, 'path') ?? readNumberField(result, 'path');
    const detailParts = [fileName, pathNo ? `PATH${pathNo}` : null].filter(Boolean);
    return {
      action: 'EDIT 프로그램 전송 실행',
      detail: detailParts.length > 0 ? detailParts.join(' / ') : undefined,
    };
  }

  const actionLabel: Record<string, string> = {
    START: '시작 조작 실행',
    STOP: '정지 조작 실행',
    RESET: 'RESET 조작 실행',
    CYCLE_START: 'CYCLE START 조작 실행',
    FEED_HOLD: 'FEED HOLD 조작 실행',
    WRITE_MACRO: '매크로 쓰기 조작 실행',
  };

  return actionLabel[normalized] ? { action: actionLabel[normalized] } : null;
}

async function updateCommandAuditResult(correlationId: string, status: string, errorMessage?: string | null, writeResult?: unknown): Promise<void> {
  try {
    const logs = await prisma.auditLog.findMany({ where: { params: { path: ['correlationId'], equals: correlationId } } });
    for (const log of logs) await prisma.auditLog.update({ where: { id: log.id }, data: {
      result: status, errorMsg: status === 'success' ? null : errorMessage ?? null,
      params: JSON.parse(JSON.stringify({ ...(log.params as object), writeResult, completedAt: new Date().toISOString() })),
    } });
  } catch (err) {
    console.error('[Audit] Failed to update command audit result:', err);
  }
}

async function emitSuccessfulCommandActivity(
  machineId: string,
  correlationId: string,
  status: string,
  result: unknown,
  commandUpdated: boolean,
): Promise<void> {
  try {
    const commandLog = await prisma.commandLog.findFirst({
      where: { correlationId },
      include: { machine: { select: { machineId: true } } },
    });
    if (!commandLog) return;
    if (status !== 'success' && !isDataWriteCommand(commandLog.command)) return;
    if (commandLog.command === 'WRITE_OFFSET' && !commandUpdated) return;

    const activity = buildControlActivity(commandLog.command, commandLog.params, result);
    if (!activity) return;

    const auditLog = await prisma.auditLog.findFirst({
      where: { params: { path: ['correlationId'], equals: correlationId } },
      include: { user: { select: { id: true, username: true, role: true } } },
      orderBy: { createdAt: 'desc' },
    });

    wsService.sendUserActivity(
      commandLog.machine?.machineId ?? machineId,
      activityPageForCommand(commandLog.command),
      auditLog?.user ? {
        id: auditLog.user.id,
        username: auditLog.user.username,
        displayName: auditLog.actorDisplayName ?? auditLog.user.username,
        role: auditLog.userRole ?? auditLog.user.role,
      } : null,
      status === 'success' ? activity.action : `${activity.action} ${status === 'unknown' ? '결과 확인 불가' : '실패'}`,
      [activity.detail, (auditLog?.params as { roleTest?: unknown } | null)?.roleTest ? `권한 테스트 · 본사 엔지니어 → ${auditLog?.userRole}` : null].filter(Boolean).join(' / '),
    );
  } catch (err) {
    console.error('[UserActivity] Failed to emit command activity:', err);
  }
}

// Middleware
if (process.env.INSTALLATION_ROOT) app.set('trust proxy', 'loopback');
// Authentication, commands and live data must not be replayed from a proxy cache.
app.use((req, res, next) => { if (req.path === '/health' || req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store'); next(); });
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true); // same-origin or curl
    if (config.nodeEnv === 'production') {
      const allowed = Array.isArray(config.corsOrigin)
        ? config.corsOrigin
        : config.corsOrigin.split(',').map(value => value.trim());
      return callback(null, allowed.includes(origin) ? origin : false);
    }
    // development: allow any http/https origin (LAN, Tailscale, localhost)
    return callback(null, true);
  },
  credentials: true,
}));
app.use('/api/settings/factory-studio', express.json({ limit: '1mb' }));
app.use(express.json());
app.use(cookieParser());

// Health Check
app.get('/health', async (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: process.env.PRODUCT_VERSION || '0.1.0',
    ...(process.env.INSTALLATION_ID ? { installationId: process.env.INSTALLATION_ID } : {}),
    services: {
      mqtt: mqttService.isConnected,
      redis: redisService.isConnected,
      websocket: wsService.clientCount,
    },
  });
});

// API Routes
app.get('/api', (req, res) => {
  res.json({
    message: 'Star-WebCNC API Server',
    version: '0.1.0'
  });
});

// Auth Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);

// Machine Routes
app.use('/api/machines', machineRoutes);

// Command Routes
app.use('/api/commands', commandRoutes);

// Scheduler Routes
app.use('/api/scheduler', schedulerRoutes);

// Alarm Routes
app.use('/api/alarms', alarmRoutes);

// Transfer Routes
app.use('/api/transfer', transferRoutes);

// Backup Routes
app.use('/api/backup', backupRoutes);

// Production Routes (POP)
app.use('/api/production', productionRoutes);

// Work Order Routes (MES)
app.use('/api/work-orders', workOrderRoutes);

// Audit Routes
app.use('/api/audit', auditRoutes);

// Template Routes
app.use('/api/templates', templateRoutes);

// File Management Routes (프로그램 저장소 / 공유 폴더)
app.use('/api/files', fileRoutes);
app.use('/api/user-activities', userActivityRoutes);

// Diagnostics Routes (시스템 상태 점검)
app.use('/api/diagnostics', diagnosticsRoutes);

// Settings Routes (전역 설정)
app.use('/api/settings', settingsRoutes);
app.use('/api/camera', cameraRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/alarm-guides', alarmGuideRoutes);

// Error Handler (must be last middleware)
// Packaged installs serve the built web app on the API origin. Development stays unchanged.
if (process.env.WEB_DIST_DIR) {
  const webRoot = path.resolve(process.env.WEB_DIST_DIR);
  app.use(express.static(webRoot, { index: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path === '/ws') return next();
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(webRoot, 'index.html'));
  });
}
app.use(errorHandler);

// HTTP Server
const httpServer = createServer(app);

// Initialize services
async function initializeServices(): Promise<void> {
  try {
    // Connect to Redis
    console.log('[Server] Connecting to Redis...');
    await redisService.connect();

    // Connect to MQTT
    console.log('[Server] Connecting to MQTT...');
    await mqttService.connect();

    // Setup MQTT message handlers
    setupMqttHandlers();

    // Initialize WebSocket
    console.log('[Server] Initializing WebSocket...');
    wsService.initialize(httpServer);

    // Sync templates from files → DB (파일이 원본)
    await syncTemplatesFromFiles();
    // 알람 조치 목록 파일 → DB (템플릿 다음: 템플릿을 찾아 연결한다)
    await syncAlarmGuidesFromFiles().catch(error => console.error('[AlarmGuide] sync failed:', error));

    console.log('[Server] All services initialized');
  } catch (err) {
    console.error('[Server] Failed to initialize services:', err);
    // Continue running even if some services fail
    // This allows local development without all infrastructure
  }
}

// Setup MQTT message handlers
function setupMqttHandlers(): void {
  mqttService.on(TOPICS.AGENT_COUNTER, (topic, payload) => {
    if (topic.split('/')[2] !== payload.machineId) return;
    void recordCounterEvent(payload).then(() => mqttService.publish(`star-webcnc/server/counter/ack/${payload.machineId}`, { eventId: payload.eventId, timestamp: new Date().toISOString() }))
      .catch(error => console.error('[POP] Counter event retained for retry:', error instanceof Error ? error.name : 'unknown'));
  });
  mqttService.on('star-webcnc/agent/+/production', (topic, payload) => {
    const completion = payload as unknown as ProductionCompletion;
    if (topic.split('/')[2] !== completion.machineId) return;
    void recordCompletion(completion).then(() => mqttService.publish(`star-webcnc/server/production/ack/${completion.machineId}`, { eventId: completion.eventId, timestamp: new Date().toISOString() }))
      .catch(() => console.error('[POP] Production event not committed; Agent retains event for retry'));
  });
  // Handle telemetry data from agents
  mqttService.on<TelemetryMessage>(TOPICS.AGENT_TELEMETRY, async (_topic, message) => {
    const { machineId, data } = message;

    // Cache in Redis
    await redisService.set(
      REDIS_KEYS.MACHINE_TELEMETRY(machineId),
      data,
      60 // 60 seconds TTL
    );

    // Forward to WebSocket clients
    wsService.sendTelemetry(machineId, data);
  });

  // Handle fast PMC bits update from agents (100ms 주기 — 램프 응답속도)
  mqttService.on<PmcBitsMessage>(TOPICS.AGENT_PMC_BITS, async (_topic, message) => {
    const { machineId, pmcBits } = message;
    if (!machineId || !pmcBits) return;
    const sampledAt = Date.parse(String(message.timestamp ?? ''));
    if (!Number.isFinite(sampledAt) || Date.now() - sampledAt > 3500 || sampledAt > Date.now() + 1000) return;
    const signature = (message as unknown as { remoteInterlockSignature?: string }).remoteInterlockSignature;
    try { await redisService.set(`machine:${machineId}:interlock-pmc`, { receivedAt: Date.now(), pmcBits, signature }, 4); }
    catch { console.error('[Interlock] PMC snapshot unavailable'); }
    wsService.sendPmcBits(machineId, pmcBits, signature);
    // 알림: 머시닝 모드 신호 기억, 등록한 메시지 신호가 켜지는 순간 푸시
    void pushAlertMonitor.onPmcBits(machineId, pmcBits).catch(() => console.error('[Push] PMC message check failed'));
  });

  // 알람 푸시 — 장비마다 첫 알람만 바로 보내고, 그 알람이 해제될 때까지 추가 알람은 보내지 않는다.
  // 템플릿 알림 조건(AND)을 만족하지 않아 못 보낸 알람은 첫 알람으로 치지 않는다.
  const alarmPush = createFirstAlarmPush(async (machineId, alarm) => {
    const gate = await pushAlertMonitor.gateState(machineId).catch(() => 'unknown' as const);
    if (!gateAllowsPush(gate)) {
      console.log(`[Push] Alarm ${alarm.alarmNo} on ${machineId} not sent: push condition not met`);
      return false;
    }
    const machine = await prisma.machine.findUnique({ where: { machineId }, select: { name: true } });
    await pushService.sendAlarmNotification(machineId, machine?.name ?? machineId, alarm);
    return true;
  });

  // Handle alarms from agents
  mqttService.on<AlarmMessage>(TOPICS.AGENT_ALARM, async (_topic, message) => {
    const { machineId, alarmNo, alarmMsg, type, category, alarmTypeCode, alarms } = message;

    if (!machineId) return;

    if (type === 'snapshot') {
      if (!Array.isArray(alarms)) return;

      const changes = await reconcileAlarmSnapshot({ machineId,
        alarms: alarms.map(alarm => ({ ...alarm, category: alarmCategoryOf(alarm.alarmTypeCode, alarm.category) })) });
      for (const alarm of changes.occurred) {
        wsService.sendAlarm(machineId, { ...alarm, type: 'occurred' });
      }
      for (const alarm of changes.cleared) {
        wsService.sendAlarm(machineId, { ...alarm, type: 'cleared' });
      }
      if (changes.occurred.length > 0 || changes.cleared.length > 0) {
        console.log(
          `[Alarms] Snapshot reconciled ${machineId}: occurred=${changes.occurred.length}, cleared=${changes.cleared.length}`
        );
      }
      return;
    }

    if ((type !== 'occurred' && type !== 'cleared') || alarmNo === undefined) return;
    const normalizedAlarmMsg = alarmMsg ?? '';
    const alarmCategory = alarmCategoryOf(alarmTypeCode, category);

    // Forward to WebSocket clients
    wsService.sendAlarm(machineId, { alarmNo, alarmMsg: normalizedAlarmMsg, type, category: alarmCategory, alarmTypeCode });

    // Store alarm in database
    await storeAlarm({
      machineId,
      alarmNo,
      alarmMsg: normalizedAlarmMsg,
      type: type === 'occurred' ? 'occur' : 'clear',
      category: alarmCategory,
    });

    // Web Push — 장비의 첫 알람만 보낸다
    if (type === 'occurred') void alarmPush.occurred(machineId, { alarmNo, alarmMsg: normalizedAlarmMsg, category: alarmCategory });
    else alarmPush.cleared(machineId, alarmNo);

    // Publish to Redis for other server instances
    await redisService.publish(REDIS_KEYS.CHANNEL_ALARM, message);
  });

  // Handle command results from agents
  mqttService.on<CommandResultMessage>(TOPICS.AGENT_COMMAND_RESULT, async (_topic, message) => {
    const { machineId, correlationId, status, result, errorCode, errorMessage } = message;
    if (!machineId || !correlationId) return;

    // ── 1. DB CommandLog 상태 업데이트 ───────────────────────────
    let commandUpdated = false;
    try {
      const updated = await prisma.commandLog.updateMany({
        where: { correlationId, status: { in: ['PENDING', 'RECEIVED'] } },
        data: {
          status: status === 'success' ? 'SUCCESS' : 'FAILURE',
          result: (result as object) ?? null,
          errorCode: errorCode ?? null,
          completedAt: new Date(),
        },
      });
      commandUpdated = updated.count > 0;
    } catch {
      // DB 미연결 환경에서도 계속 진행
    }

    // ── 2. wait=true 요청 대기 중인 HTTP 핸들러에 알림 ───────────
    try {
      const shareDir = path.join(process.env.DATA_DIR ?? path.join(process.cwd(), 'data'), 'share');
      const handled = await completeCncDownload({ machineId, correlationId, status, result, error: errorMessage ?? errorCode }, shareDir);
      if (!handled && correlationId.startsWith('xfer-')) {
        await updateFileOperationByCorrelation(
          correlationId,
          machineId,
          status === 'success' ? 'SUCCESS' : 'FAILURE',
          errorMessage ?? errorCode ?? null,
        );
      }
    } catch (error) {
      console.error('[Files] Failed to complete file operation:', error);
    }
    commandWaiter.notify(correlationId, { status, result, errorCode, errorMessage });
    const auditStatus = errorCode === 'WRITE_UNCONFIRMED' ? 'unknown' : status;
    await updateCommandAuditResult(correlationId, auditStatus, errorMessage ?? errorCode ?? null, result);
    await emitSuccessfulCommandActivity(machineId, correlationId, auditStatus, result, commandUpdated);

    // ── 4. CREATE_BACKUP 완료/실패 시 WS broadcast ───────────────
    if (correlationId?.startsWith('backup-')) {
      if (status === 'success' && result) {
        const r = result as Record<string, unknown>;
        wsService.broadcast({
          type: 'backup_completed',
          timestamp: new Date().toISOString(),
          payload: {
            machineId,
            backupId:     correlationId,
            fileName:     r['fileName'],
            fileSize:     r['fileSize'],
            programCount: r['programCount'],
            editMode:     r['editMode'],
          },
        });
      } else if (status !== 'success') {
        updateBackupStatus(correlationId, 'FAILED', { errorMessage: errorMessage ?? errorCode ?? '에이전트 오류' });
        wsService.broadcast({
          type: 'backup_failed',
          timestamp: new Date().toISOString(),
          payload: { machineId, backupId: correlationId, errorCode, errorMessage },
        });
      }
    }

    // ── 5. 모든 WebSocket 클라이언트에 결과 브로드캐스트 ─────────
    wsService.broadcast({
      type: 'command_result',
      timestamp: new Date().toISOString(),
      payload: { machineId, correlationId, status, result, errorCode, errorMessage },
    });
  });

  // Handle events from agents (M20, Scheduler state changes)
  mqttService.on<EventMessage>(TOPICS.AGENT_EVENT, async (_topic, message) => {
    const { machineId, eventType, programNo, count, rowId, code, message: errMsg } = message;

    switch (eventType) {
      case 'M20_COMPLETE':
        // WS 브로드캐스트 (레거시 M20 이벤트)
        wsService.sendM20Event(machineId, { programNo: programNo || '', count: count ?? 0 });
        // Scheduler count 동기화 (Agent authority)
        if (rowId && count !== undefined) {
          await handleSchedulerM20(machineId, rowId, count);
        }
        await redisService.publish(REDIS_KEYS.CHANNEL_EVENT, message);
        break;

      case 'M20_SUB_COMPLETE':
        wsService.broadcastToMachine(machineId, {
          type: 'M20_SUB_COMPLETE',
          timestamp: new Date().toISOString(),
          payload: { machineId, programNo: programNo || '', count: count ?? 0 },
        });
        await redisService.publish(REDIS_KEYS.CHANNEL_EVENT, message);
        break;

      case 'SCHEDULER_ROW_COMPLETED':
        if (rowId) await handleSchedulerRowCompleted(machineId, rowId);
        break;

      case 'SCHEDULER_COMPLETED':
        await handleSchedulerCompleted(machineId);
        break;

      case 'SCHEDULER_PAUSED':
        await handleSchedulerPaused(machineId, rowId, code, errMsg);
        break;

      case 'SCHEDULER_ERROR':
        await handleSchedulerError(machineId, code ?? 'UNKNOWN', errMsg ?? 'Unknown error', rowId);
        break;

      case 'SCHEDULER_CONTROL_DENIED':
        await handleSchedulerControlDenied(machineId, code ?? 'CONTROL_DENIED', errMsg ?? '');
        break;
    }
  });

  console.log('[Server] MQTT handlers configured');
}

// Graceful shutdown
async function shutdown(): Promise<void> {
  console.log('\n[Server] Shutting down...');

  wsService.shutdown();
  await mqttService.disconnect();
  await redisService.disconnect();

  httpServer.close(() => {
    console.log('[Server] HTTP server closed');
    process.exit(0);
  });

  // Force exit after 10 seconds
  setTimeout(() => {
    console.error('[Server] Forced shutdown');
    process.exit(1);
  }, 10000);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Start Server
httpServer.listen(config.port, process.env.HOST || '0.0.0.0', async () => {
  console.log(`
╔═══════════════════════════════════════════════════════╗
║           Star-WebCNC Server Started                  ║
╠═══════════════════════════════════════════════════════╣
║  Environment: ${config.nodeEnv.padEnd(39)}║
║  Port:        ${String(config.port).padEnd(39)}║
║  Time:        ${new Date().toISOString().padEnd(39)}║
╚═══════════════════════════════════════════════════════╝
  `);

  // Initialize services after server starts
  await initializeServices();
});

export { app, httpServer };
