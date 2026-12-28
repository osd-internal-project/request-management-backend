import type {
  FileRegistry,
  NewFile,
  StoredUpload,
} from './file-registry.service';

/** สำหรับ test ของจุดแนบไฟล์: เก็บไฟล์จริงใน storage ของ test แต่ไม่ออกเลขและไม่เขียนทะเบียน. */
export function fileRegistryStub(): FileRegistry {
  return {
    store: async (
      storage: Parameters<FileRegistry['store']>[0],
      { content, ...file }: NewFile,
    ): Promise<StoredUpload> => {
      await storage.put(file.storageKey, content, {
        contentType: file.mimeType,
        size: content.length,
      });
      return { ...file, sizeBytes: content.length, fileNo: null };
    },
    register: () => Promise.resolve(),
    markDeleted: () => Promise.resolve(null),
    numbersOf: () => Promise.resolve(new Map()),
    numbered: (_companyId: string, rows: { storageKey: string | null }[]) =>
      Promise.resolve(
        rows.map(({ storageKey: _key, ...row }) => ({ ...row, fileNo: null })),
      ),
  } as never;
}
