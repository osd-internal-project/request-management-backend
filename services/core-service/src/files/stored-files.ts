import type { Prisma } from '@prisma/client';

type Client = Pick<Prisma.TransactionClient, 'storedFile'>;

/** เลขของไฟล์ตาม `storageKey` — query เดียวต่อหน้า ไฟล์ที่ไม่มีเลขไม่อยู่ในผลลัพธ์. */
export async function fileNumbersOf(
  client: Client,
  companyId: string,
  storageKeys: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (!storageKeys.length) return new Map();
  const rows = await client.storedFile.findMany({
    where: { companyId, storageKey: { in: [...storageKeys] } },
    select: { storageKey: true, fileNo: true },
  });
  return new Map(rows.map((row) => [row.storageKey, row.fileNo]));
}

/** เติม `fileNo` ให้แถวไฟล์ — `null` เมื่อไฟล์ไม่มีเลข. */
export async function withFileNumbers<T extends { storageKey: string }>(
  client: Client,
  companyId: string,
  files: readonly T[],
): Promise<(T & { fileNo: string | null })[]> {
  const numbers = await fileNumbersOf(
    client,
    companyId,
    files.map((file) => file.storageKey),
  );
  return files.map((file) => ({
    ...file,
    fileNo: numbers.get(file.storageKey) ?? null,
  }));
}

/**
 * ไฟล์ถูกลบ: แถวทะเบียนยังอยู่ เลขจึงไม่ถูกใช้ซ้ำ. คืนเลขของไฟล์ไว้ลง audit.
 * เรียกเมื่อไม่มีแถวอื่นใช้ `storageKey` นี้แล้ว — ตารางที่ใช้ไฟล์ร่วมกันหลายแถว
 * ให้เรียกผ่าน `FileRegistry.markDeleted`.
 */
export async function markFileDeleted(
  client: Client,
  companyId: string,
  storageKey: string,
): Promise<string | null> {
  const numbers = await fileNumbersOf(client, companyId, [storageKey]);
  const fileNo = numbers.get(storageKey) ?? null;
  if (!fileNo) return null;
  await client.storedFile.updateMany({
    where: { companyId, storageKey, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  return fileNo;
}
