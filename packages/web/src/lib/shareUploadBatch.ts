type UploadResponse = { success: boolean; error?: { message?: string } };

export type ShareUploadResult =
  | { name: string; ok: true }
  | { name: string; ok: false; message: string };

export async function uploadShareBatch(
  files: readonly File[],
  upload: (file: File) => Promise<UploadResponse>,
): Promise<ShareUploadResult[]> {
  const results: ShareUploadResult[] = [];
  for (const file of files) {
    try {
      const response = await upload(file);
      results.push(response.success
        ? { name: file.name, ok: true }
        : { name: file.name, ok: false, message: response.error?.message || '업로드 실패' });
    } catch {
      results.push({ name: file.name, ok: false, message: '서버 연결 또는 응답 오류' });
    }
  }
  return results;
}
