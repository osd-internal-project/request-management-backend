import type { Readable } from 'node:stream';
import { StreamableFile } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { MAX_FILE_BYTES, MAX_FILES_PER_UPLOAD } from './attachment-rules';

/** รับไฟล์จากช่อง `files` ตามกติกาไฟล์แนบ ชื่อไฟล์ภาษาไทยไม่เพี้ยน. */
export const uploadedFiles = () =>
  FilesInterceptor('files', MAX_FILES_PER_UPLOAD, {
    limits: { fileSize: MAX_FILE_BYTES },
    defParamCharset: 'utf8',
  });

const disposition = (name: string) =>
  `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;

export const attachmentFile = (
  file: { fileName: string; mimeType: string; sizeBytes: number },
  stream: Readable,
) =>
  new StreamableFile(stream, {
    type: file.mimeType,
    length: file.sizeBytes,
    disposition: disposition(file.fileName),
  });

export const csvFile = (file: { filename: string; body: Buffer }) =>
  new StreamableFile(file.body, {
    type: 'text/csv; charset=utf-8',
    disposition: disposition(file.filename),
  });
