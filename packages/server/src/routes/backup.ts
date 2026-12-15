// Backup Routes - CNC Data Backup

import path from 'path';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { prisma } from '../lib/prisma';
import { mqttService, TOPICS } from '../lib/mqtt';
import { authenticate, requireRole } from '../middleware/auth';
import { createAuditLog } from './audit';

const BACKUP_DIR = process.env.DATA_DIR
  ? path.join(process.env.DATA_DIR, 'backup')
  : path.join(process.cwd(), 'data', 'backup');

const BACKUP_INDEX_FILE = path.join(BACKUP_DIR, 'index.json');

// multer: Agent 업로드 수신 (메모리 저장 → 파일로 저장)
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

const router = Router();

// Backup types
const backupLabels = {
  PROGRAM: '프로그램',
  PCODE: 'P코드_리스트',
  PARAMETER: 'CNC_파라미터',
  MACRO: '커스텀_변수',
  PMC: 'PMC_파라미터',
  FULL: '전체백업',
  SRAM: 'SRAM_정비백업',
} as const;
type BackupType = keyof typeof backupLabels;

function safeName(value: string): string {
  return value.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 45);
}

interface BackupRecord {
  id: string;
  machineId: string;
  type: BackupType;
  fileName: string;
  fileSize: number;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'PARTIAL' | 'FAILED';
  createdAt: Date;
  completedAt?: Date;
  errorMessage?: string;
  filePath?: string;
  createdBy: string;
}

// Backup records — loaded from disk on startup, persisted on every change
const backupRecords = new Map<string, BackupRecord>();
const pendingUploads = new Map<string, string>();

async function saveIndex(): Promise<void> {
  try {
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    await fs.writeFile(
      BACKUP_INDEX_FILE,
      JSON.stringify(Array.from(backupRecords.values()), null, 2),
      'utf-8',
    );
  } catch (err) {
    console.error('[Backup] Failed to save index:', err);
  }
}

async function loadIndex(): Promise<void> {
  try {
    const raw = await fs.readFile(BACKUP_INDEX_FILE, 'utf-8');
    const records = JSON.parse(raw) as Array<BackupRecord & { createdAt: string; completedAt?: string }>;
    for (const r of records) {
      backupRecords.set(r.id, {
        ...r,
        createdAt: new Date(r.createdAt),
        completedAt: r.completedAt ? new Date(r.completedAt) : undefined,
      });
    }
    console.log(`[Backup] Loaded ${records.length} backup records from index`);
  } catch {
    // index.json doesn't exist yet — normal on first run
  }
}

void loadIndex();

// Get backup history for a machine
router.get('/:machineId', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { machineId } = req.params;
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;

    // Find machine
    const machine = await prisma.machine.findUnique({
      where: { machineId },
    });

    if (!machine) {
      return res.status(404).json({
        success: false,
        error: { code: 'MACHINE_NOT_FOUND', message: '장비를 찾을 수 없습니다' },
      });
    }

    // Get backups from map (filter by machineId)
    const allBackups = Array.from(backupRecords.values())
      .filter((b) => b.machineId === machineId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const total = allBackups.length;
    const backups = allBackups.slice((page - 1) * limit, page * limit);

    res.json({
      success: true,
      data: {
        items: backups,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    next(error);
  }
});

// Create new backup
router.post('/:machineId', authenticate, requireRole(['ADMIN', 'HQ_ENGINEER']), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { machineId } = req.params;
    const { type } = req.body as { type: BackupType };

    if (!type || !Object.hasOwn(backupLabels, type)) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_TYPE', message: '유효하지 않은 백업 유형입니다' },
      });
    }

    // Find machine
    const machine = await prisma.machine.findUnique({
      where: { machineId },
    });

    if (!machine) {
      return res.status(404).json({
        success: false,
        error: { code: 'MACHINE_NOT_FOUND', message: '장비를 찾을 수 없습니다' },
      });
    }

    const backupId = `backup-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
    const timestamp = new Date();
    const date = new Date(timestamp.getTime() + 9 * 60 * 60 * 1000).toISOString();
    const stamp = date.slice(0, 10) + '_' + date.slice(11, 19).replace(/:/g, '');
    const fileName = [machineId, machine.name, machine.modelName, machine.serialNumber || '시리얼미등록']
      .filter((value): value is string => Boolean(value))
      .map(safeName)
      .concat(backupLabels[type as keyof typeof backupLabels], stamp)
      .join('_') + '.zip';

    // Create backup record
    const backupRecord: BackupRecord = {
      id: backupId,
      machineId,
      type,
      fileName,
      fileSize: 0,
      status: 'PENDING',
      createdAt: timestamp,
      createdBy: req.user!.displayName || req.user!.username,
    };
    backupRecords.set(backupId, backupRecord);
    const uploadToken = randomUUID();
    pendingUploads.set(backupId, uploadToken);
    await saveIndex();

    // Send backup command to Agent via MQTT
    mqttService.publish(TOPICS.COMMAND_TO(machineId), {
      timestamp: new Date().toISOString(),
      command: 'CREATE_BACKUP',
      correlationId: backupId,
      params: {
        type,
        backupId,
        uploadToken,
        fileName,
      },
    });

    // Log command
    await prisma.commandLog.create({
      data: {
        correlationId: backupId,
        machineId: machine.id,
        command: 'CREATE_BACKUP',
        params: { type, fileName },
        status: 'PENDING',
      },
    });

    // Audit log
    await createAuditLog({
      userId: req.user!.id,
      userRole: req.user!.role,
      action: 'backup.create',
      targetType: 'machine',
      targetId: machineId,
      params: { type, backupId },
      result: 'success',
      ipAddress: req.ip || 'unknown',
    });

    res.json({
      success: true,
      data: backupRecord,
    });
  } catch (error) {
    next(error);
  }
});

// Get backup status
router.get('/status/:backupId', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { backupId } = req.params;

    const backup = backupRecords.get(backupId);
    if (!backup) {
      return res.status(404).json({
        success: false,
        error: { code: 'BACKUP_NOT_FOUND', message: '백업을 찾을 수 없습니다' },
      });
    }

    res.json({
      success: true,
      data: backup,
    });
  } catch (error) {
    next(error);
  }
});

// Download backup file
router.get('/download/:backupId', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { backupId } = req.params;

    const backup = backupRecords.get(backupId);
    if (!backup) {
      return res.status(404).json({
        success: false,
        error: { code: 'BACKUP_NOT_FOUND', message: '백업을 찾을 수 없습니다' },
      });
    }

    if (!['COMPLETED', 'PARTIAL'].includes(backup.status) || !backup.filePath) {
      return res.status(400).json({
        success: false,
        error: { code: 'BACKUP_NOT_READY', message: '백업이 아직 완료되지 않았습니다' },
      });
    }

    const fileBuffer = await fs.readFile(backup.filePath);
    res.setHeader('Content-Type', 'application/zip');
    res.attachment(backup.fileName);
    res.setHeader('Content-Length', fileBuffer.length);
    res.send(fileBuffer);
  } catch (error) {
    next(error);
  }
});

// Agent upload uses a token scoped to the pending backup.
router.post('/:backupId/upload', (req, res, next) => {
  const token = pendingUploads.get(req.params.backupId);
  if (!token || req.get('X-Backup-Upload-Token') !== token) return res.sendStatus(403);
  next();
}, upload.single('file'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { backupId } = req.params;
    const backup = backupRecords.get(backupId);
    if (!backup) {
      return res.status(404).json({ success: false, error: { code: 'BACKUP_NOT_FOUND' } });
    }

    if (!pendingUploads.has(backupId)) return res.sendStatus(409);
    const file = req.file;
    if (!file) {
      return res.status(400).json({ success: false, error: { code: 'NO_FILE' } });
    }

    // backup/ 디렉토리에 저장
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    const filePath = path.join(BACKUP_DIR, backupId + ".zip");
    await fs.writeFile(filePath, file.buffer, { flag: 'wx' });
    pendingUploads.delete(backupId);

    backup.status = req.body.partial === 'true' ? 'PARTIAL' : 'COMPLETED';
    backup.fileSize = file.buffer.length;
    backup.filePath = filePath;
    backup.completedAt = new Date();
    await saveIndex();

    res.json({ success: true, data: { backupId, fileSize: file.buffer.length } });
  } catch (error) {
    next(error);
  }
});

// Update backup status (called from index.ts MQTT handler)
export function updateBackupStatus(
  backupId: string,
  status: BackupRecord['status'],
  details?: { fileSize?: number; filePath?: string; errorMessage?: string }
): void {
  const backup = backupRecords.get(backupId);
  if (backup) {
    backup.status = status;
    if (status === 'FAILED') pendingUploads.delete(backupId);
    if (status === 'COMPLETED') {
      backup.completedAt = new Date();
    }
    if (details) {
      if (details.fileSize) backup.fileSize = details.fileSize;
      if (details.filePath) backup.filePath = details.filePath;
      if (details.errorMessage) backup.errorMessage = details.errorMessage;
    }
    void saveIndex();
  }
}

export default router;
