import { Injectable } from '@nestjs/common';
import {
  DocumentNumberRepository,
  type DocumentNumberType,
} from './document-number.repository';
import { RunNumberClient } from './run-number.client';

/**
 * เลขรันของเอกสารที่เพิ่งสร้าง — เรียกหลังตรวจข้อมูลครบและก่อนเปิด transaction
 * (docs/architecture/run-number.md).
 */
@Injectable()
export class DocumentNumbersService {
  constructor(
    private readonly documents: DocumentNumberRepository,
    private readonly runNumbers: RunNumberClient,
  ) {}

  next(docType: DocumentNumberType, companyId: string): Promise<string> {
    return this.runNumbers.issueUnused({ companyId, docType }, (code) =>
      this.documents.taken(docType, companyId, code),
    );
  }
}
