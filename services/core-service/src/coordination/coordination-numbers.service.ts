import { Injectable } from '@nestjs/common';
import { DocumentNumbersService } from '../run-number/document-numbers.service';

/**
 * เลขของ Call log และ Ticket. เลขออกนอก transaction ที่บันทึกเอกสาร
 * (docs/architecture/run-number.md) จึงขอหลังตรวจข้อมูลครบและก่อนเปิด transaction.
 */
@Injectable()
export class CoordinationNumbersService {
  constructor(private readonly numbers: DocumentNumbersService) {}

  callLog(companyId: string): Promise<string> {
    return this.numbers.next('CALL_LOG', companyId);
  }

  ticket(companyId: string): Promise<string> {
    return this.numbers.next('TICKET', companyId);
  }

  /** "ให้ทีมอื่นทำต่อ" บันทึกสองใบใน transaction เดียว จึงต้องมีเลขครบทั้งคู่ก่อน. */
  async callLogWithTicket(
    companyId: string,
  ): Promise<{ callLogNo: string; ticketNo: string }> {
    const callLogNo = await this.callLog(companyId);
    return { callLogNo, ticketNo: await this.ticket(companyId) };
  }
}
