/** กติกาไฟล์แนบชุดเดียวของ Call log และ Ticket — docs/features/customer-coordination.md. */
export const MAX_FILES_PER_UPLOAD = 10;
export const MAX_FILE_MB = 25;
export const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

const startsWith =
  (...signatures: number[][]) =>
  (bytes: Buffer) =>
    signatures.some((signature) =>
      signature.every((byte, index) => bytes[index] === byte),
    );
/** ไฟล์ Office รุ่นใหม่คือ zip. แบบที่สองคือ zip ว่าง. */
const isZip = startsWith([0x50, 0x4b, 0x03, 0x04], [0x50, 0x4b, 0x05, 0x06]);
const isJpeg = startsWith([0xff, 0xd8, 0xff]);
const office = (kind: string) =>
  `application/vnd.openxmlformats-officedocument.${kind}`;

const TYPES: Readonly<
  Record<string, { mime: string; matches: (bytes: Buffer) => boolean }>
> = {
  jpg: { mime: 'image/jpeg', matches: isJpeg },
  jpeg: { mime: 'image/jpeg', matches: isJpeg },
  gif: { mime: 'image/gif', matches: startsWith([0x47, 0x49, 0x46, 0x38]) },
  png: { mime: 'image/png', matches: startsWith([0x89, 0x50, 0x4e, 0x47]) },
  pdf: {
    mime: 'application/pdf',
    matches: startsWith([0x25, 0x50, 0x44, 0x46]),
  },
  zip: { mime: 'application/zip', matches: isZip },
  docx: { mime: office('wordprocessingml.document'), matches: isZip },
  xlsx: { mime: office('spreadsheetml.sheet'), matches: isZip },
  pptx: { mime: office('presentationml.presentation'), matches: isZip },
};

export interface IncomingFile {
  readonly originalname: string;
  readonly size: number;
  readonly buffer: Buffer;
}

/**
 * ชนิดจากนามสกุลที่เนื้อไฟล์ยืนยันแล้ว หรือ `null`. ไม่ใช้ `mimetype` ที่ส่งมา
 * เพราะผู้ส่งพิมพ์เองได้: `.exe` ที่เปลี่ยนชื่อเป็น `.zip` ต้องไม่ผ่าน.
 */
export function mimeTypeOf(file: IncomingFile): string | null {
  const extension = /\.([^.]+)$/.exec(file.originalname)?.[1].toLowerCase();
  const type = extension ? TYPES[extension] : undefined;
  return type?.matches(file.buffer) ? type.mime : null;
}

/** ข้อความของทุกไฟล์ที่ผิด หรือ [] — ผิดหนึ่งไฟล์ไม่รับทั้งครั้ง. */
export function attachmentProblems(
  files: readonly IncomingFile[],
  existingNames: readonly string[],
): string[] {
  if (files.length > MAX_FILES_PER_UPLOAD) {
    return [
      `เลือกมา ${files.length} ไฟล์ แนบได้ครั้งละไม่เกิน ${MAX_FILES_PER_UPLOAD} ไฟล์`,
    ];
  }
  const taken = new Set(existingNames.map((name) => name.toLowerCase()));
  return files.flatMap((file) => {
    const name = file.originalname;
    if (!mimeTypeOf(file)) return [`ไม่รับไฟล์ชนิดนี้: ${name}`];
    if (file.size > MAX_FILE_BYTES)
      return [`ใหญ่เกิน ${MAX_FILE_MB} MB: ${name}`];
    if (taken.has(name.toLowerCase())) return [`มีไฟล์ชื่อนี้แล้ว: ${name}`];
    taken.add(name.toLowerCase());
    return [];
  });
}
