/**
 * The `FI05` request type — ขอเบิกเงินทดรองจ่าย (Petty Cash / Advance).
 *
 *   yarn petty:seed
 *
 * Idempotent; safe to re-run.
 *
 * Its own script for the same two reasons `seed-presales-type.ts` is one: the
 * demo seed deliberately excludes OSD, and the catalog importer writes every
 * type from the spreadsheet with one shared placeholder schema. The form below
 * is hand-written from the screens in `source/petty cash flow ui /` — step 1
 * (`1_สร้างรายการ.png`) is the requester's form, step 4
 * (`4_บัญชีตรวจสอบ_รออนุมัติผ่านLINE.png`) is the receiver's.
 *
 * The catalog's finance block runs `FI-01`..`FI-04`; this is a new code rather
 * than a rewrite of `FI-01` (ขอเบิกค่าใช้จ่าย / ตั้งเบิก), which is
 * reimbursement of money already spent. An advance is the opposite direction
 * and clears against receipts later, so it is a different type with a
 * different form. `FI-05` is absent from `10_LIST_REQUEST_TYPE`, so the
 * importer's `/^[A-Z]{2}-\d{2}$/` loop never reaches it and no skip-list entry
 * is needed.
 *
 * **One approval ladder, before the work.** The requester's own head approves
 * (`request:FI05:pre`, `{type:'supervisor', up:1}`) — screens 2 and 3 of the
 * flow. Approval lands the request back on `submitted` and Accounting then
 * receives it. The executive's LINE approval on screen 4 is a *second*,
 * after-work ladder and is deliberately **not** published here: adding it is
 * publishing a matrix for `request:FI05`, no code change.
 */
import { Prisma, PrismaClient } from '@prisma/client';
import {
  FI05_FORM_SCHEMA as FORM_SCHEMA,
  FI05_RECEIVER_FORM_SCHEMA as RECEIVER_FORM_SCHEMA,
  FI05_REQUIRED_DOCS as REQUIRED_DOCS,
  FI05_RETURN_REASON_CODES as RETURN_REASON_CODES,
  PETTY_TYPES,
  preApprovalMatrix,
} from './petty-cash-types';
import { withDisbursementBindings } from './disbursement-flows';

const prisma = new PrismaClient();

const COMPANY_CODE = 'OSD';
const CODE = 'FI05';
/** `FAC` — บัญชีและการเงิน, where the AP officers sit. */
const RECEIVER_UNIT_CODE = 'FAC';
/** The finance block's SLA column reads 3 days, counted in office hours. */
const SLA_DAYS = 3;
const MATRIX_SUBJECT = `request:${CODE}:pre`;

async function seedPettyCashType(): Promise<void> {
  const company = await prisma.company.findUnique({
    where: { code: COMPANY_CODE },
  });

  if (!company) {
    throw new Error(
      `No company "${COMPANY_CODE}". Run \`yarn prisma:seed\` first.`,
    );
  }

  /*
    Matched on `code` *or* `name`, because the two ways an org chart reaches
    this database disagree about which column carries the abbreviation. A chart
    written by `yarn prisma:seed` puts `FAC` in `code`; one imported from the
    company's own spreadsheet numbers the codes (`OSD-OU0011`) and leaves the
    abbreviation in `name`. Matching one column only found nothing on the
    imported chart and seeded the type with no receiving team — silently, since
    the miss is a warning rather than an error.
  */
  const receiverUnit = await prisma.orgUnit.findFirst({
    where: {
      companyId: company.id,
      OR: [
        { code: RECEIVER_UNIT_CODE },
        { name: RECEIVER_UNIT_CODE },
        { name: { startsWith: `${RECEIVER_UNIT_CODE} · ` } },
      ],
    },
  });

  /*
    Reported, not fatal — same call as `seed-presales-type.ts`. The requester
    names a receiver on every request anyway, so a type with no default
    receiving team is usable; refusing to seed would make this script depend on
    the org chart having been imported first.
  */
  if (!receiverUnit) {
    console.warn(
      `  warning: no org unit "${RECEIVER_UNIT_CODE}" in ${COMPANY_CODE};` +
        ' the type is seeded with no default receiving team, and' +
        ' receiver_candidates will come back empty.',
    );
  }

  const data = {
    name: PETTY_TYPES.FI05.name,
    receiverOrgUnitId: receiverUnit?.id ?? null,
    formSchema: withDisbursementBindings(FORM_SCHEMA) as Prisma.InputJsonValue,
    receiverFormSchema: RECEIVER_FORM_SCHEMA,
    requiredDocs: REQUIRED_DOCS,
    returnReasonCodes: RETURN_REASON_CODES,
    // Vestigial since routing moved to the matrix; see `seed-presales-type.ts`.
    approvalPolicy: {},
    slaHours: PETTY_TYPES.FI05.slaHours,
    slaCoverage: 'H8X5' as const,
    active: true,
  };

  const saved = await prisma.requestType.upsert({
    where: { code: CODE },
    update: { ...data, updatedBy: 'petty-cash-seed' },
    create: { code: CODE, ...data, createdBy: 'petty-cash-seed' },
  });

  await prisma.requestTypeCompany.upsert({
    where: {
      requestTypeId_companyId: {
        requestTypeId: saved.id,
        companyId: company.id,
      },
    },
    update: { active: true },
    create: { requestTypeId: saved.id, companyId: company.id, active: true },
  });

  /*
    No `RequestTypeOrgUnit` rows, deliberately: anybody may ask for an advance.
    No rows means everybody, so writing none is the configuration — adding one
    row would silently restrict the type to that single unit.
  */
  await prisma.requestTypeOrgUnit.deleteMany({
    where: { requestTypeId: saved.id },
  });

  const matrix = await publishPreApprovalMatrix(company.id);

  console.log(`  ${CODE} · ${data.name}`);
  console.log(`  company: ${COMPANY_CODE}`);
  console.log(
    `  receiving team: ${receiverUnit ? receiverUnit.name : '(none)'}`,
  );
  console.log('  who may raise it: everyone (no org-unit restriction)');
  console.log(`  SLA: ${SLA_DAYS} วัน (H8X5)`);
  console.log(`  approval: ${matrix}`);
}

/**
 * The before-work ladder: the requester's own head, and nobody else.
 *
 * Published on creation — a matrix with a null `publishedAt` is inert and
 * `findEffective` never returns it, so seeding a draft would look like an
 * approval that silently never happens.
 *
 * Left alone if one already exists. Published matrices are immutable by
 * design (§8): re-running this script must not rewrite a ladder that requests
 * in flight were routed against.
 */
async function publishPreApprovalMatrix(companyId: string): Promise<string> {
  const existing = await prisma.approvalMatrix.findFirst({
    where: { companyId, subjectType: MATRIX_SUBJECT },
  });

  if (existing) {
    return `${MATRIX_SUBJECT} v${existing.version} already published, left alone`;
  }

  await prisma.approvalMatrix.create({
    data: { companyId, ...preApprovalMatrix(CODE), createdBy: 'petty-cash-seed' },
  });

  return `${MATRIX_SUBJECT} v1 · หัวหน้าผู้ขอ (ก่อนเริ่มงาน)`;
}

seedPettyCashType()
  .then(() => console.log('Done.'))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
