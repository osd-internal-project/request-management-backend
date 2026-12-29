import { Injectable } from '@nestjs/common';
import {
  PrismaService,
  type RunNumberDocType,
} from '@request-management/share';

const MANAGE_PERMISSION = 'admin.run-number.manage';

/** ตารางและคอลัมน์ที่เก็บเลขของเอกสารแต่ละชนิด — ใช้ตรวจว่าเลขยังว่าง. */
const NUMBER_COLUMNS = {
  CONTRACT: ['customerContract', 'runNo'],
  PARTNER: ['presalesPartner', 'runNo'],
  CAMPAIGN: ['campaign', 'runNo'],
  SOLUTION: ['solution', 'runNo'],
  BRAND_ASSET: ['brandAsset', 'runNo'],
  CONTENT: ['contentItem', 'runNo'],
  COMPANY_DOCUMENT: ['companyDocument', 'runNo'],
  CARE_CONVERSATION: ['careConversation', 'runNo'],
  SERVICE_CLAIM: ['serviceClaim', 'runNo'],
  SALES_HANDOVER: ['salesHandover', 'runNo'],
  SERVICE_HANDOVER: ['serviceHandover', 'runNo'],
  LEAVE: ['hrLeave', 'runNo'],
  TIMESHEET: ['hrTimesheet', 'runNo'],
  ACCEPTANCE_CERTIFICATE: ['acceptanceCertificate', 'certificateNo'],
  INSTALLMENT_INVOICE: ['installmentInvoice', 'runNo'],
  SERVICE_BILLING: ['serviceBilling', 'runNo'],
  KB_ARTICLE: ['kbArticle', 'articleNo'],
  SERVICE_PROBLEM: ['serviceProblem', 'problemNo'],
  SERVICE_REPORT: ['serviceReport', 'reportNo'],
  CALL_LOG: ['callLog', 'callLogNo'],
  TICKET: ['ticket', 'ticketNo'],
} as const satisfies Partial<
  Record<RunNumberDocType, readonly [keyof PrismaService, string]>
>;

export type DocumentNumberType = keyof typeof NUMBER_COLUMNS;

interface Lookup {
  findFirst(args: {
    where: Record<string, string>;
    select: { id: true };
  }): Promise<{ id: string } | null>;
}

/** ตารางของหลายโมดูลที่ระบบเลขรันต้องอ่าน — อ่านอย่างเดียว. */
@Injectable()
export class DocumentNumberRepository {
  constructor(private readonly prisma: PrismaService) {}

  async taken(
    docType: DocumentNumberType,
    companyId: string,
    code: string,
  ): Promise<boolean> {
    const [model, column] = NUMBER_COLUMNS[docType];
    const table = this.prisma[model] as unknown as Lookup;

    return (
      (await table.findFirst({
        where: { companyId, [column]: code },
        select: { id: true },
      })) !== null
    );
  }

  /** คนที่ตั้งค่าเลขรันได้ในบริษัทนี้. */
  async managersOf(companyId: string): Promise<string[]> {
    const rows = await this.prisma.userRole.findMany({
      where: {
        companyId,
        role: {
          active: true,
          permissions: { some: { permissionCode: MANAGE_PERMISSION } },
        },
      },
      select: { userId: true },
    });
    return [...new Set(rows.map((row) => row.userId))];
  }
}
