// 알람 조치 목록 저장 — DB와 파일(템플릿 폴더/alarm-guides/*.json)을 맞춘다.
// 파일이 원본이다: 서버 시작 때 파일 → DB로 읽고, 가져오기로 바꾸면 DB 저장 후 파일로 내보낸다.
// 템플릿 폴더 안에 두므로 설치본 백업·업데이트 백업에 템플릿과 함께 들어간다.
// 현장 메모(alarm_guide_memos)는 파일에 넣지 않는다.

import { promises as fs } from 'fs';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { prisma } from './prisma';
import { templateDirectory } from './templateSync';
import { templateFilename } from './templateIdentityRules';
import { serialDataWrite } from './serialDataWrite';
import { COMMON_SCOPE, GUIDE_COLUMNS, validateGuideRows, type AlarmGuideRow, type GuideKind } from './alarmGuides';

const COMMON_FILE = 'FANUC_COMMON.json';
export const guideDirectory = () => path.join(templateDirectory(), 'alarm-guides');

interface GuideFile { kind: GuideKind; templateId?: string; items: AlarmGuideRow[] }

export interface GuideScope { scopeKey: string; kind: GuideKind; templateDbId: string | null; templateId: string | null; name: string }

/** "common" 또는 템플릿 DB id/templateId 로 목록 범위를 찾는다. */
export async function resolveScope(scope: string): Promise<GuideScope | null> {
  if (scope === COMMON_SCOPE) return { scopeKey: COMMON_SCOPE, kind: 'common', templateDbId: null, templateId: null, name: 'FANUC 공통 알람' };
  const template = await prisma.template.findFirst({
    where: { isActive: true, OR: [{ id: scope }, { templateId: scope }] }, select: { id: true, templateId: true, name: true },
  });
  return template ? { scopeKey: template.id, kind: 'template', templateDbId: template.id, templateId: template.templateId, name: template.name } : null;
}

const toRow = (item: AlarmGuideRow): AlarmGuideRow => Object.fromEntries(GUIDE_COLUMNS.map(c => [c.key, item[c.key]])) as unknown as AlarmGuideRow;

export async function listGuides(scopeKey: string): Promise<AlarmGuideRow[]> {
  const items = await prisma.alarmGuide.findMany({ where: { scopeKey }, orderBy: [{ sortOrder: 'asc' }] });
  return items.map(toRow);
}

const fileFor = (scope: GuideScope) => path.join(guideDirectory(), scope.kind === 'common' ? COMMON_FILE : templateFilename(scope.templateId!));

async function writeFileAtomic(file: string, data: GuideFile): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${randomUUID()}`;
  try {
    await fs.writeFile(temporary, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf-8', flag: 'wx' });
    await fs.rename(temporary, file);
  } finally { await fs.unlink(temporary).catch(() => undefined); }
}

async function replaceInDb(scope: GuideScope, rows: AlarmGuideRow[]): Promise<void> {
  await prisma.$transaction([
    prisma.alarmGuide.deleteMany({ where: { scopeKey: scope.scopeKey } }),
    prisma.alarmGuide.createMany({
      data: rows.map((row, index) => ({ ...row, scopeKey: scope.scopeKey, templateDbId: scope.templateDbId, sortOrder: index,
        controllers: scope.kind === 'common' ? row.controllers : '' })),
    }),
  ]);
}

export interface ImportSummary { total: number; added: number; changed: number; removed: number; unchanged: number }

/** 가져오기 전후 차이(미리보기). */
export function diffGuides(before: AlarmGuideRow[], after: AlarmGuideRow[]): ImportSummary {
  const key = (r: AlarmGuideRow) => `${r.category}|${r.alarmNo}`;
  const old = new Map(before.map(r => [key(r), JSON.stringify(toRow(r))]));
  let added = 0; let changed = 0; let unchanged = 0;
  for (const row of after) {
    const previous = old.get(key(row));
    if (previous === undefined) added++;
    else if (previous === JSON.stringify(toRow(row))) unchanged++;
    else changed++;
    old.delete(key(row));
  }
  return { total: after.length, added, changed, removed: old.size, unchanged };
}

/** 목록 전체를 바꾸고 파일로 내보낸다. */
export async function replaceGuides(scope: GuideScope, rows: AlarmGuideRow[]): Promise<void> {
  return serialDataWrite('alarm-guide-files', async () => {
    await replaceInDb(scope, rows);
    await writeFileAtomic(fileFor(scope), { kind: scope.kind, ...(scope.templateId ? { templateId: scope.templateId } : {}), items: rows });
  });
}

/** 템플릿 이름(templateId)을 바꿨을 때 목록 파일 이름도 바꾼다. */
export async function renameTemplateGuideFile(oldTemplateId: string, templateDbId: string): Promise<void> {
  const scope = await resolveScope(templateDbId);
  if (!scope || scope.kind !== 'template') return;
  const rows = await listGuides(scope.scopeKey);
  return serialDataWrite('alarm-guide-files', async () => {
    const oldFile = path.join(guideDirectory(), templateFilename(oldTemplateId));
    if (rows.length) await writeFileAtomic(fileFor(scope), { kind: 'template', templateId: scope.templateId!, items: rows });
    if (oldFile !== fileFor(scope)) await fs.unlink(oldFile).catch(() => undefined);
  });
}

/** 서버 시작 때: 파일 → DB. 틀린 줄이 있는 파일은 건너뛰고 기존 DB 내용을 둔다. */
export async function syncAlarmGuidesFromFiles(): Promise<void> {
  return serialDataWrite('alarm-guide-files', async () => {
    let files: string[] = [];
    try { files = (await fs.readdir(guideDirectory())).filter(f => f.endsWith('.json')); }
    catch { return; } // 폴더가 없으면 목록 없음
    let synced = 0;
    for (const file of files) {
      try {
        const data = JSON.parse(await fs.readFile(path.join(guideDirectory(), file), 'utf-8')) as GuideFile;
        const scope = data.kind === 'common' ? await resolveScope(COMMON_SCOPE)
          : data.templateId ? await resolveScope(data.templateId) : null;
        if (!scope) { console.warn(`[AlarmGuide] Skipping ${file}: template not found`); continue; }
        const items = Array.isArray(data.items) ? data.items : [];
        const { rows, errors } = validateGuideRows(items.map((item, index) => ({ row: index + 1,
          values: Object.fromEntries(GUIDE_COLUMNS.map(c => [c.key, item?.[c.key] === undefined ? '' : String(item[c.key])])) })), scope.kind);
        if (errors.length) { console.warn(`[AlarmGuide] Skipping ${file}: ${errors.length} invalid rows (first: ${errors[0].message})`); continue; }
        await replaceInDb(scope, rows);
        synced++;
      } catch (error) {
        console.warn(`[AlarmGuide] Skipping ${file}: ${(error as Error).message}`);
      }
    }
    console.log(`[AlarmGuide] ${synced}/${files.length} guide files synced`);
  });
}
