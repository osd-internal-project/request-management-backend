import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import {
  PrismaTransactionService,
  tenantGuardExtension,
} from '@request-management/share';
import type { Principal } from '@request-management/share';
import { MigrationJobsService } from './migration-jobs.service';
import {
  MigrationJobRepository,
  MigrationJobRowRepository,
} from './migration.repositories';
import { MigrationRunnerService } from './migration-runner.service';

/**
 * หน้า migrate ข้อมูลเดิม — ทั้งสายบน Postgres จริง พร้อมตัวเฝ้าขอบเขตบริษัทในโหมด throw:
 * 13 ชนิดไฟล์ตามลำดับ, การอ้างข้ามไฟล์ด้วยรหัสเดิม, dry run ไม่เขียน, รันซ้ำไม่ได้แถวซ้ำ.
 * เทสต์หน่วยที่ mock Prisma มองไม่เห็นคอลัมน์บังคับและ unique ของตารางปลายทาง.
 *
 *   CORE_DB_TEST_URL=postgresql://… yarn workspace \
 *     @request-management/core-service test migration.db
 *
 * สร้างบริษัทของตัวเองและลบทุกแถวที่สร้างเมื่อจบ.
 */
const DB_URL = process.env.CORE_DB_TEST_URL;

type Row = Record<string, string>;

(DB_URL ? describe : describe.skip)('data migration (real Postgres)', () => {
  let raw: PrismaClient;
  let service: MigrationJobsService;
  let runner: MigrationRunnerService;
  let actor: Principal;
  let companyId: string;
  const tag = randomUUID().slice(0, 8).toUpperCase();
  const companyCode = `MIG${tag}`;
  const username = `mig-${tag.toLowerCase()}`;

  /** สร้างงาน ส่งแถว ตรวจ แล้ว (ถ้าสั่ง) นำเข้าจริง — คืนสรุปและผลรายแถวของรอบสุดท้าย. */
  async function run(kind: string, rows: Row[], commit = true) {
    const job = await service.create(actor, {
      kind,
      file_name: `${kind}.xlsx`,
    });
    await service.appendRows(actor, job.id, {
      rows: rows.map((data, index) => ({ row_no: index + 2, data })),
    });
    await service.start(actor, job.id, { mode: 'dry_run' });
    await runner.idle();
    const checked = await service.get(actor, job.id);
    if (commit && checked.summary.create > 0) {
      await service.start(actor, job.id, { mode: 'commit' });
      await runner.idle();
    }
    const done = await service.get(actor, job.id);
    const report = await service.rowsOf(actor, job.id, { page_size: 1000 });
    return { checked, done, items: report.items };
  }

  beforeAll(async () => {
    raw = new PrismaClient({ datasources: { db: { url: DB_URL } } });
    const prisma = raw.$extends(tenantGuardExtension('throw')) as never;
    const jobs = new MigrationJobRepository(prisma);
    const rows = new MigrationJobRowRepository(prisma);
    const transactions = new PrismaTransactionService(prisma);
    runner = new MigrationRunnerService(jobs, rows, transactions);
    service = new MigrationJobsService(jobs, rows, runner, transactions);

    const company = await raw.company.create({
      data: {
        code: companyCode,
        name: `Migration test ${tag}`,
        docPrefix: tag,
      },
    });
    companyId = company.id;
    const user = await raw.user.create({
      data: {
        keycloakId: `kc-${tag}`,
        username,
        email: `${username}@example.test`,
        displayName: `ผู้นำเข้า ${tag}`,
        companies: { create: { companyId } },
      },
    });
    await raw.leadStatusSetting.createMany({
      data: [
        { companyId, code: 'new', nameTh: 'ใหม่', isDefault: true },
        { companyId, code: 'contacted', nameTh: 'ติดต่อแล้ว' },
      ],
    });
    actor = {
      userId: user.id,
      username,
      displayName: user.displayName,
      activeCompanyId: companyId,
      isServiceAccount: false,
    } as Principal;
  });

  afterAll(async () => {
    const customers = await raw.customer.findMany({
      where: { companyId },
      select: { id: true },
    });
    const customerIds = customers.map((row) => row.id);
    const jobIds = (
      await raw.migrationJob.findMany({
        where: { companyId },
        select: { id: true },
      })
    ).map((row) => row.id);
    await raw.serviceEntitlementAsset.deleteMany({
      where: { entitlement: { companyId } },
    });
    await raw.serviceEntitlement.deleteMany({ where: { companyId } });
    await raw.serviceAssetHistory.deleteMany({ where: { companyId } });
    await raw.serviceAsset.deleteMany({ where: { companyId } });
    await raw.projectMember.deleteMany({ where: { project: { companyId } } });
    await raw.project.deleteMany({ where: { companyId } });
    await raw.saleOrder.deleteMany({ where: { companyId } });
    await raw.quotation.deleteMany({ where: { companyId } });
    await raw.leadActivity.deleteMany({ where: { companyId } });
    await raw.lead.deleteMany({ where: { companyId } });
    await raw.opportunityActivity.deleteMany({ where: { companyId } });
    await raw.opportunity.deleteMany({ where: { companyId } });
    await raw.customerContract.deleteMany({ where: { companyId } });
    await raw.customerTimelineEvent.deleteMany({ where: { companyId } });
    await raw.customerContact.deleteMany({
      where: { customerId: { in: customerIds } },
    });
    await raw.customerLocation.deleteMany({
      where: { customerId: { in: customerIds } },
    });
    await raw.customerExternalCode.deleteMany({
      where: { customerId: { in: customerIds } },
    });
    await raw.customer.updateMany({
      where: { companyId },
      data: { headOfficeId: null },
    });
    await raw.customer.deleteMany({ where: { companyId } });
    await raw.migrationRef.deleteMany({ where: { companyId } });
    await raw.migrationJobRow.deleteMany({ where: { jobId: { in: jobIds } } });
    await raw.migrationJob.deleteMany({ where: { companyId } });
    await raw.auditLog.deleteMany({ where: { companyId } });
    await raw.leadStatusSetting.deleteMany({ where: { companyId } });
    await raw.userCompany.deleteMany({ where: { companyId } });
    await raw.user.deleteMany({ where: { username } });
    await raw.company.delete({ where: { id: companyId } });
    await raw.$disconnect();
  });

  it('dry run เขียนเฉพาะผลรายแถว ไม่สร้างลูกค้า', async () => {
    const { checked } = await run(
      'customers',
      [{ legacy_code: `${tag}-DRY`, name_th: 'บริษัท ทดลองตรวจ จำกัด' }],
      false,
    );
    expect(checked.status).toBe('checked');
    expect(checked.summary).toMatchObject({ create: 1, error: 0 });
    expect(await raw.customer.count({ where: { companyId } })).toBe(0);
  });

  it('ลูกค้า: สาขาอยู่ก่อนสำนักงานใหญ่ในไฟล์ก็ผูกได้ และได้รหัสชั่วคราว', async () => {
    const { checked, done, items } = await run('customers', [
      {
        legacy_code: `${tag}-B1`,
        name_th: 'บริษัท ย้ายข้อมูล จำกัด',
        branch_code: '1',
        branch_name: 'สาขาเชียงใหม่',
        head_office_legacy_code: `${tag}-HO`,
        owner: username,
      },
      {
        legacy_code: `${tag}-HO`,
        name_th: 'บริษัท ย้ายข้อมูล จำกัด',
        tax_id: '0105549126493',
        status: 'inactive',
        inactive_reason: 'เลิกกิจการ',
        created_at: '2020-01-09 11:10',
      },
      { legacy_code: `${tag}-BAD`, name_th: '' },
      { legacy_code: `${tag}-HO`, name_th: 'ซ้ำในไฟล์' },
      // สาขาของสาขา อยู่ก่อนสาขาแม่ในไฟล์ — ข้อมูลจริงของ Service-D ซ้อนสามชั้น
      {
        legacy_code: `${tag}-B2`,
        name_th: 'สาขาย่อย',
        head_office_legacy_code: `${tag}-B3`,
      },
      {
        legacy_code: `${tag}-B3`,
        name_th: 'สาขากลาง',
        head_office_legacy_code: `${tag}-B1`,
      },
      // อ้างถึงกันเป็นวง — ไม่มีวันสร้างได้ ต้องรายงาน ไม่วนไม่จบ
      {
        legacy_code: `${tag}-X1`,
        name_th: 'วงหนึ่ง',
        head_office_legacy_code: `${tag}-X2`,
      },
      {
        legacy_code: `${tag}-X2`,
        name_th: 'วงสอง',
        head_office_legacy_code: `${tag}-X1`,
      },
    ]);
    expect(checked.summary).toMatchObject({ create: 6, skip: 1, error: 1 });
    // ตอนตรวจยังนับเป็น "จะสร้าง" แต่ต้องเตือนว่าอ้างเป็นวง
    expect(checked.summary.warning).toBe(2);
    expect(done.summary).toMatchObject({ create: 4, skip: 1, error: 3 });
    expect(done.status).toBe('committed');
    expect(items.find((row) => row.rowNo === 4)?.reasons).toEqual([
      'name_th: required',
    ]);

    const head = await raw.customer.findFirstOrThrow({
      where: { companyId, customerCode: `TMP-${companyCode}-${tag}-HO` },
      include: { externalCodes: true },
    });
    expect(head.status).toBe('inactive');
    expect(head.deactivateReason).toBe('เลิกกิจการ');
    expect(head.createdAt.toISOString()).toBe('2020-01-09T04:10:00.000Z');
    expect(head.externalCodes[0]).toMatchObject({
      system: 'legacy',
      externalCode: `${tag}-HO`,
    });
    const branch = await raw.customer.findFirstOrThrow({
      where: { companyId, customerCode: `TMP-${companyCode}-${tag}-B1` },
    });
    expect(branch.headOfficeId).toBe(head.id);
    const deepest = await raw.customer.findFirstOrThrow({
      where: { companyId, customerCode: `TMP-${companyCode}-${tag}-B2` },
      include: { headOffice: true },
    });
    expect(deepest.headOffice?.headOfficeId).toBe(branch.id);
    expect(branch.branchCode).toBe('00001');
    expect(branch.accountOwnerUserId).toBe(actor.userId);
  });

  it('รันไฟล์ลูกค้าเดิมซ้ำ: ข้ามทุกแถว ไม่ได้ลูกค้าเพิ่ม', async () => {
    const before = await raw.customer.count({ where: { companyId } });
    const { checked } = await run('customers', [
      { legacy_code: `${tag}-HO`, name_th: 'บริษัท ย้ายข้อมูล จำกัด' },
      { legacy_code: `${tag}-B1`, name_th: 'บริษัท ย้ายข้อมูล จำกัด' },
    ]);
    expect(checked.summary).toMatchObject({ create: 0, skip: 2, error: 0 });
    expect(await raw.customer.count({ where: { companyId } })).toBe(before);
  });

  it('ผู้ติดต่อ ที่อยู่ สัญญา ดีล อ้างลูกค้าด้วยรหัสเดิม', async () => {
    const contacts = await run('customer_contacts', [
      {
        customer_legacy_code: `${tag}-HO`,
        name: 'คุณสมชาย',
        phone: '0812345678',
      },
      { customer_legacy_code: `${tag}-NOPE`, name: 'ไม่มีลูกค้า' },
    ]);
    expect(contacts.done.summary).toMatchObject({ create: 1, error: 1 });
    expect(contacts.items[1].reasons[0]).toContain(
      'customer_legacy_code: not_found',
    );

    const locations = await run('customer_locations', [
      {
        customer_legacy_code: `${tag}-HO`,
        line1: '313 ถนนสีลม',
        postal_code: '10500',
        is_billing: 'yes',
      },
    ]);
    expect(locations.done.summary.create).toBe(1);

    const contracts = await run('contracts', [
      {
        contract_no: `${tag}-C1`,
        customer_legacy_code: `${tag}-HO`,
        title: 'สัญญาบริการ',
        start_on: '2020-01-01',
        end_on: '2021-04-30',
        value: '1,250,000.50',
      },
      {
        contract_no: `${tag}-C2`,
        customer_legacy_code: `${tag}-HO`,
        title: 'ไม่มีวันสิ้นสุด',
      },
    ]);
    expect(contracts.done.summary).toMatchObject({ create: 1, error: 1 });
    const contract = await raw.customerContract.findFirstOrThrow({
      where: { companyId, contractNo: `${tag}-C1` },
    });
    expect(contract.status).toBe('ended');
    expect(Number(contract.value)).toBe(1250000.5);
    expect(contract.ownerUserId).toBe(actor.userId);

    const deals = await run('opportunities', [
      {
        opportunity_code: `${tag}-OPP1`,
        customer_legacy_code: `${tag}-HO`,
        title: 'ดีลเดิม',
        stage: 'negotiating',
        amount: '850000',
      },
    ]);
    expect(deals.done.summary.create).toBe(1);
    const deal = await raw.opportunity.findUniqueOrThrow({
      where: { opportunityCode: `${tag}-OPP1` },
    });
    // ดีลเดิมที่ยังเปิด ต้องไม่ถูกตัวเฝ้าดีลเงียบแจ้งเตือนย้อนหลัง
    expect(deal.staleAlertedAt).not.toBeNull();
  });

  it('ใบเสนอราคาและใบสั่งขายพร้อมบรรทัด: ใบที่ไม่มีดีลได้ดีลรองรับ ยอดไม่ตรงถูกเตือน', async () => {
    const quotations = await run('quotations', [
      {
        quotation_no: `${tag}-QT1`,
        opportunity_code: `${tag}-OPP1`,
        customer_legacy_code: `${tag}-HO`,
        title: 'ใบเสนอราคาเดิม',
        status: 'accepted',
        subtotal: '1000',
        net_total: '1000',
        vat_amount: '70',
        grand_total: '1070',
      },
      {
        quotation_no: `${tag}-QT2`,
        customer_legacy_code: `${tag}-HO`,
        title: 'ไม่มีดีล',
        status: 'sent',
        subtotal: '500',
      },
    ]);
    expect(quotations.done.summary.create).toBe(2);
    expect(quotations.items[1].warnings).toContain(
      'opportunity_code: empty_deal_will_be_created',
    );
    const orphan = await raw.quotation.findFirstOrThrow({
      where: { companyId, quotationNo: `${tag}-QT2` },
      include: { opportunity: true },
    });
    expect(orphan.opportunity.opportunityCode).toBe(`OPP-MIG-${tag}-QT2`);
    expect(orphan.partyName).toBe('บริษัท ย้ายข้อมูล จำกัด');

    const lines = await run('quotation_lines', [
      {
        quotation_no: `${tag}-QT1`,
        line_no: '1',
        description: 'License',
        quantity: '2',
        unit_price: '400',
        line_total: '800',
      },
      {
        quotation_no: `${tag}-QT1`,
        line_no: '2',
        description: 'ติดตั้ง',
        quantity: '1',
        unit_price: '100',
      },
      {
        quotation_no: `${tag}-NOPE`,
        line_no: '1',
        description: 'x',
        quantity: '1',
        unit_price: '1',
      },
    ]);
    expect(lines.done.summary).toMatchObject({ create: 2, error: 1 });
    // 800 + 100 ≠ 1000 → เตือนที่บรรทัดสุดท้ายของใบ
    expect(lines.items[1].warnings[0]).toContain('header_total_mismatch');
    expect(
      await raw.quotationLine.count({ where: { quotation: { companyId } } }),
    ).toBe(2);

    const orders = await run('sale_orders', [
      {
        sale_order_no: `${tag}-SO1`,
        customer_legacy_code: `${tag}-HO`,
        quotation_no: `${tag}-QT1`,
        amount: '1000',
        ordered_at: '2025-09-16',
      },
    ]);
    expect(orders.done.summary.create).toBe(1);
    const order = await raw.saleOrder.findUniqueOrThrow({
      where: { saleOrderCode: `${tag}-SO1` },
    });
    expect(order.erpStatus).toBe('skipped');
    expect(order.opportunityId).toBe(
      (
        await raw.opportunity.findUniqueOrThrow({
          where: { opportunityCode: `${tag}-OPP1` },
        })
      ).id,
    );

    const orderLines = await run('sale_order_lines', [
      {
        sale_order_no: `${tag}-SO1`,
        line_no: '1',
        description: 'License',
        quantity: '1',
        unit_price: '1000',
      },
    ]);
    expect(orderLines.done.summary).toMatchObject({ create: 1, warning: 0 });
  });

  it('โครงการ: ผูกสัญญาได้ใบละโครงการเดียว ที่เหลือเข้าโดยไม่มีสัญญา', async () => {
    const noManager = await run(
      'projects',
      [{ project_code: `${tag}-PX`, name: 'ไม่มี PM', end_on: '2026-12-31' }],
      false,
    );
    expect(noManager.items[0].reasons).toEqual(['manager: required']);

    const projects = await run('projects', [
      {
        project_code: `${tag}-P1`,
        name: 'โครงการเดิม',
        customer_legacy_code: `${tag}-HO`,
        contract_no: `${tag}-C1`,
        status: 'closed',
        manager: username,
      },
      {
        project_code: `${tag}-P2`,
        name: 'ใช้สัญญาเดียวกัน',
        customer_legacy_code: `${tag}-HO`,
        contract_no: `${tag}-C1`,
        manager: username,
      },
      {
        project_code: `${tag}-P3`,
        name: 'ไม่มีวันสิ้นสุด',
        manager: username,
      },
    ]);
    expect(projects.done.summary).toMatchObject({ create: 2, error: 1 });
    const first = await raw.project.findFirstOrThrow({
      where: { companyId, projectNo: `${tag}-P1` },
      include: { members: true },
    });
    expect(first.contractId).not.toBeNull();
    expect(first.endOn.toISOString().slice(0, 10)).toBe('2021-04-30');
    expect(first.members).toHaveLength(1);
    const second = await raw.project.findFirstOrThrow({
      where: { companyId, projectNo: `${tag}-P2` },
    });
    expect(second.contractId).toBeNull();
    expect(projects.items[1].warnings[0]).toContain('already_has_project');
    // โครงการที่ย้ายมาไม่เข้าขั้นรับมอบงาน
    expect(await raw.projectIntake.count({ where: { companyId } })).toBe(0);
  });

  it('สินค้าของลูกค้า: Serial ซ้ำยังเข้าได้ ประกันช่วงเดียวกันใช้สิทธิ์ใบเดียว', async () => {
    const assets = await run('assets', [
      {
        legacy_ref: `${tag}-A1`,
        customer_legacy_code: `${tag}-HO`,
        project_code: `${tag}-P1`,
        name: 'Server',
        serial_no: `SN-${tag}`,
        warranty_start: '2024-01-01',
        warranty_end: '2027-01-01',
      },
      {
        legacy_ref: `${tag}-A2`,
        customer_legacy_code: `${tag}-HO`,
        project_code: `${tag}-P1`,
        name: 'Switch',
        serial_no: `SN-${tag}`,
        warranty_start: '2024-01-01',
        warranty_end: '2027-01-01',
      },
    ]);
    expect(assets.done.summary).toMatchObject({ create: 2, warning: 1 });
    const second = await raw.serviceAsset.findFirstOrThrow({
      where: { companyId, name: 'Switch' },
    });
    expect(second.serialNo).toBeNull();
    expect(second.note).toContain(`SN-${tag}`);
    expect(await raw.serviceEntitlement.count({ where: { companyId } })).toBe(
      1,
    );
    expect(
      await raw.serviceEntitlementAsset.count({
        where: { entitlement: { companyId } },
      }),
    ).toBe(2);
  });

  it('Lead และ activity: ไม่มีเลขรัน ไม่มี workflow และกิจกรรมลงตามเป้าหมาย', async () => {
    const leads = await run('leads', [
      {
        legacy_ref: `${tag}-L1`,
        name: 'ลูกค้ามุ่งหวัง',
        status: 'contacted',
        owner: 'nobody-here',
        created_at: '14/03/2568 09:30',
      },
      { legacy_ref: `${tag}-L2`, name: 'สถานะแปลก', status: 'weird' },
    ]);
    expect(leads.done.summary).toMatchObject({ create: 1, error: 1 });
    const lead = await raw.lead.findFirstOrThrow({ where: { companyId } });
    expect(lead.leadCode).toBeNull();
    expect(lead.workflowInstanceId).toBeNull();
    expect(lead.status).toBe('contacted');
    // ระบุเจ้าของแต่ไม่พบ และงานนี้ไม่มีผู้รับแทน → อยู่กองกลาง พร้อมคำเตือน
    expect(lead.ownerUserId).toBeNull();
    expect(leads.items[0].warnings).toContain('owner: not_found_used_fallback');
    expect(lead.createdAt.toISOString()).toBe('2025-03-14T02:30:00.000Z');

    const activities = await run('activities', [
      {
        target_type: 'lead',
        target_ref: `${tag}-L1`,
        type: 'call',
        subject: 'โทรครั้งแรก',
        outcome: 'interested',
        occurred_at: '2025-03-15 10:00',
        created_by: username,
      },
      {
        target_type: 'opportunity',
        target_ref: `${tag}-OPP1`,
        subject: 'ประชุมต่อรอง',
        type: 'meeting',
        occurred_at: '2025-04-01 14:00',
      },
      {
        target_type: 'customer',
        target_ref: `${tag}-HO`,
        subject: 'บันทึกจากระบบเดิม',
        occurred_at: '2024-02-02',
      },
      {
        target_type: 'lead',
        target_ref: `${tag}-NOPE`,
        subject: 'ไม่มีเป้าหมาย',
      },
    ]);
    expect(activities.done.summary).toMatchObject({ create: 3, error: 1 });
    const call = await raw.leadActivity.findFirstOrThrow({
      where: { companyId },
    });
    expect(call).toMatchObject({ type: 'call', outcome: 'interested' });
    expect(call.completedAt?.toISOString()).toBe('2025-03-15T03:00:00.000Z');
    expect(
      await raw.customerTimelineEvent.count({
        where: { companyId, eventType: 'legacy.activity.note' },
      }),
    ).toBe(1);

    const again = await run('activities', [
      {
        target_type: 'lead',
        target_ref: `${tag}-L1`,
        type: 'call',
        subject: 'โทรครั้งแรก',
        occurred_at: '2025-03-15 10:00',
      },
    ]);
    expect(again.checked.summary).toMatchObject({ create: 0, skip: 1 });
  });

  it('งานของบริษัทอื่นตอบ 404 และ commit ก่อนตรวจถูกปฏิเสธ', async () => {
    const job = await service.create(actor, {
      kind: 'leads',
      file_name: 'x.xlsx',
    });
    await service.appendRows(actor, job.id, {
      rows: [{ row_no: 2, data: { legacy_ref: `${tag}-L9`, name: 'x' } }],
    });
    await expect(
      service.start(actor, job.id, { mode: 'commit' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      service.get({ ...actor, activeCompanyId: randomUUID() }, job.id),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
