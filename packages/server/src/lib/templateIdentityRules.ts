import { AppError } from '../middleware/error';
export function templateCode(value: unknown): string {
  if (typeof value !== 'string') throw new AppError(400, 'INVALID_TEMPLATE_ID', 'Template ID는 문자열이어야 합니다.');
  const code = value.trim().normalize('NFC');
  if (!code || code.length > 128 || /[\x00-\x1f\x7f/\\:*?"<>|%#]/.test(code) || /[. ]$/.test(code)
    || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(code) || /^FALLBACK_TEMPLATE$/i.test(code)
    || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(code))
    throw new AppError(400, 'INVALID_TEMPLATE_ID', 'Template ID의 길이·금지문자·예약값을 확인하세요. (최대 128자)');
  return code;
}
export const templateFilename = (code: string) => code.replace(/[/\\:*?"<>|]/g, '_') + '.json';
export const templateFilenameKey = (code: string) => templateFilename(code).normalize('NFC').toLowerCase().replace(/[. ]+$/, '');
export const templateReferenceWhere = (reference: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reference)
  ? { id: reference } : { templateId: reference };
