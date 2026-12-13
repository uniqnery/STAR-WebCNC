// Transfer Routes - Program Upload/Download

import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { prisma } from '../lib/prisma';
import { mqttService, TOPICS } from '../lib/mqtt';
import { commandWaiter } from '../lib/commandWaiter';
import { authenticate } from '../middleware/auth';
import { recordFileOperation } from '../lib/fileOperationHistory';
import { createAuditLog } from './audit';
import { CommandStatus } from '@prisma/client';

const router = Router();

// Multer configuration for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: (_req, file, cb) => {
    // Accept NC program files
    const allowedExtensions = ['.nc', '.txt', '.prg', '.cnc'];
    const ext = file.originalname.toLowerCase().slice(file.originalname.lastIndexOf('.'));
    if (allowedExtensions.includes(ext) || !ext.includes('.')) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type'));
    }
  },
});

// List programs on CNC
router.get('/:machineId/programs', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { machineId } = req.params;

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

    // Agent에 LIST_PROGRAMS 명령 전송 후 응답 대기
    const pathNo = parseInt((req.query['path'] as string) || '1', 10) || 1;
    const correlationId = uuidv4();
    await prisma.commandLog.create({
      data: {
        correlationId,
        machineId: machine.id,
        command: 'LIST_PROGRAMS',
        status: CommandStatus.PENDING,
      },
    });

    mqttService.publish(TOPICS.COMMAND_TO(machineId), {
      timestamp: new Date().toISOString(),
      command: 'LIST_PROGRAMS',
      correlationId,
      params: { path: pathNo },
    });

    try {
      const cmdResult = await commandWaiter.wait(correlationId, 45_000);
      if (cmdResult.status !== 'success') {
        return res.status(502).json({
          success: false,
          error: { code: cmdResult.errorCode ?? 'AGENT_ERROR', message: cmdResult.errorMessage ?? '프로그램 목록 조회 실패' },
        });
      }
      return res.json({ success: true, data: cmdResult.result });
    } catch {
      return res.status(504).json({
        success: false,
        error: { code: 'COMMAND_TIMEOUT', message: 'Agent 응답 시간 초과 (45초)' },
      });
    }
  } catch (error) {
    next(error);
  }
});

// Upload program to CNC (Server → CNC)
router.post('/:machineId/upload', authenticate, upload.single('file'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { machineId } = req.params;
    const { programNo } = req.body;
    const file = req.file;

    if (!file) {
      return res.status(400).json({
        success: false,
        error: { code: 'NO_FILE', message: '파일이 업로드되지 않았습니다' },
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

    const correlationId = `upload-${Date.now()}`;
    const content = file.buffer.toString('utf-8');
    const targetProgramNo = programNo || extractProgramNo(file.originalname, content);

    // Send upload command to Agent via MQTT
    mqttService.publish(TOPICS.COMMAND_TO(machineId), {
      timestamp: new Date().toISOString(),
      command: 'UPLOAD_PROGRAM',
      correlationId,
      params: {
        programNo: targetProgramNo,
        content,
        fileName: file.originalname,
      },
    });

    // Log command
    await prisma.commandLog.create({
      data: {
        correlationId,
        machineId: machine.id,
        command: 'UPLOAD_PROGRAM',
        params: { programNo: targetProgramNo, fileName: file.originalname },
        status: 'PENDING',
      },
    });

    // Audit log
    await createAuditLog({
      userId: req.user!.id,
      userRole: req.user!.role,
      action: 'transfer.upload',
      targetType: 'machine',
      targetId: machineId,
      params: { programNo: targetProgramNo, fileName: file.originalname },
      result: 'success',
      ipAddress: req.ip || 'unknown',
    });

    res.json({
      success: true,
      data: {
        correlationId,
        machineId,
        programNo: targetProgramNo,
        fileName: file.originalname,
        size: file.size,
        status: 'PENDING',
      },
    });
  } catch (error) {
    next(error);
  }
});

// Preview program content from CNC (synchronous — waits for agent response)
router.get('/:machineId/preview/:programNo', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { machineId, programNo } = req.params;

    const machine = await prisma.machine.findUnique({ where: { machineId } });
    if (!machine) {
      return res.status(404).json({
        success: false,
        error: { code: 'MACHINE_NOT_FOUND', message: '장비를 찾을 수 없습니다' },
      });
    }

    const pathNo = parseInt((req.query['path'] as string) || '1', 10) || 1;
    const correlationId = `preview-${Date.now()}-${programNo}`;

    mqttService.publish(TOPICS.COMMAND_TO(machineId), {
      timestamp: new Date().toISOString(),
      command: 'DOWNLOAD_PROGRAM',
      correlationId,
      params: { fileName: `O${programNo}`, path: pathNo },
    });

    try {
      const cmdResult = await commandWaiter.wait(correlationId, 30_000);
      if (cmdResult.status !== 'success') {
        return res.status(502).json({
          success: false,
          error: { code: cmdResult.errorCode ?? 'AGENT_ERROR', message: cmdResult.errorMessage ?? '프로그램 읽기 실패' },
        });
      }
      const r = cmdResult.result as Record<string, unknown>;
      return res.json({ success: true, data: { content: r['content'] ?? '' } });
    } catch {
      return res.status(504).json({
        success: false,
        error: { code: 'COMMAND_TIMEOUT', message: 'Agent 응답 시간 초과 (30초)' },
      });
    }
  } catch (error) {
    next(error);
  }
});

// Download program from CNC (CNC → Server)
router.get('/:machineId/download/:programNo', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { machineId, programNo } = req.params;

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

    const correlationId = `download-${uuidv4()}`;
    const fileName = programNo;
    await prisma.commandLog.create({
      data: { correlationId, machineId: machine.id, command: 'DOWNLOAD_PROGRAM', params: { fileName }, status: 'PENDING' },
    });
    await recordFileOperation({
      machineDbId: machine.id, machineCode: machineId, operationType: 'TRANSFER_CNC_TO_PC',
      target: 'TRANSFER_SHARE', fileName, path: 'path1', status: 'PENDING', correlationId,
      userId: req.user!.id, username: req.user!.username, displayName: req.user!.displayName,
    });
    await mqttService.publish(TOPICS.COMMAND_TO(machineId), {
      timestamp: new Date().toISOString(), command: 'DOWNLOAD_PROGRAM', correlationId, params: { fileName, path: 1 },
    });

    // Audit log
    await createAuditLog({
      userId: req.user!.id,
      userRole: req.user!.role,
      action: 'transfer.download',
      targetType: 'machine',
      targetId: machineId,
      params: { programNo },
      result: 'success',
      ipAddress: req.ip || 'unknown',
    });

    // In real implementation, wait for agent response
    res.json({
      success: true,
      data: {
        correlationId,
        machineId,
        programNo,
        status: 'PENDING',
      },
    });
  } catch (error) {
    next(error);
  }
});

// Helper to extract program number from filename or content
function extractProgramNo(filename: string, content: string): string {
  // Try to extract from filename (e.g., "O0001.nc" -> "O0001")
  const filenameMatch = filename.match(/^O?\d+/i);
  if (filenameMatch) {
    const num = filenameMatch[0].toUpperCase();
    return num.startsWith('O') ? num : `O${num}`;
  }

  // Try to extract from content (e.g., first line "O0001" or "%O0001")
  const contentMatch = content.match(/^[%]?O?\d+/m);
  if (contentMatch) {
    const num = contentMatch[0].replace('%', '').toUpperCase();
    return num.startsWith('O') ? num : `O${num}`;
  }

  // Default
  return `O${Date.now() % 10000}`;
}

export default router;
