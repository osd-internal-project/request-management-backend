/**
 * `FI06` ขอเบิกเงินสดย่อย, and the company's disbursement settings (FI05 → ADVANCE,
 * FI06 → PETTY_CASH). `yarn petty-claim:seed` — idempotent. docs/features/disbursement.md
 */
import { Prisma, PrismaClient } from '@prisma/client';
import {
  FI06_FORM_SCHEMA as FORM_SCHEMA,
  FI06_RECEIVER_FORM_SCHEMA as RECEIVER_FORM_SCHEMA,
  FI06_RETURN_REASON_CODES as RETURN_REASON_CODES,
  PETTY_TYPES,
  preApprovalMatrix,
} from './petty-cash-types';
import { withDisbursementBindings } from './disbursement-flows';

const prisma = new PrismaClient();

const COMPANY_CODE = 'OSD';
const CODE = 'FI06';
const ADVANCE_CODE = 'FI05';
const RECEIVER_UNIT_CODE = 'FAC';
const MATRIX_SUBJECT = `request:${CODE}:pre`;

async function seedPettyCashClaimType(): Promise<void> {
  const company = await prisma.company.findUnique({
    where: { code: COMPANY_CODE },
  });
  if (!company) {
    throw new Error(`No company "${COMPANY_CODE}". Run \`yarn prisma:seed\` first.`);
  }

  // `code` or `name`: the two org-chart sources disagree (see seed-petty-cash-type.ts).
  const receiverUnit = await prisma.orgUnit.findFirst({
    where: {
      companyId: company.id,
      OR: [{ code: RECEIVER_UNIT_CODE }, { name: RECEIVER_UNIT_CODE }],
    },
  });
  if (!receiverUnit) {
    console.warn(
      `  warning: no org unit "${RECEIVER_UNIT_CODE}" in ${COMPANY_CODE}; seeded with no default receiving team.`,
    );
  }

  const data = {
    name: PETTY_TYPES.FI06.name,
    receiverOrgUnitId: receiverUnit?.id ?? null,
    formSchema: withDisbursementBindings(FORM_SCHEMA) as Prisma.InputJsonValue,
    receiverFormSchema: RECEIVER_FORM_SCHEMA,
    // Receipts are attached on the request, but the external API cannot attach files.
    requiredDocs: [],
    returnReasonCodes: RETURN_REASON_CODES,
    approvalPolicy: {},
    slaHours: PETTY_TYPES.FI06.slaHours,
    slaCoverage: 'H8X5' as const,
    active: true,
  };

  const saved = await prisma.requestType.upsert({
    where: { code: CODE },
    update: { ...data, updatedBy: 'petty-claim-seed' },
    create: { code: CODE, ...data, createdBy: 'petty-claim-seed' },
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
  // No org-unit rows: anybody may claim petty cash.
  await prisma.requestTypeOrgUnit.deleteMany({
    where: { requestTypeId: saved.id },
  });

  await prisma.disbursementSettings.upsert({
    where: { companyId: company.id },
    update: {
      advanceTypeCode: ADVANCE_CODE,
      pettyCashTypeCode: CODE,
      updatedBy: 'petty-claim-seed',
    },
    create: {
      companyId: company.id,
      advanceTypeCode: ADVANCE_CODE,
      pettyCashTypeCode: CODE,
      updatedBy: 'petty-claim-seed',
    },
  });

  const matrix = await publishPreApprovalMatrix(company.id);

  console.log(`  ${CODE} · ${data.name}`);
  console.log(`  receiving team: ${receiverUnit ? receiverUnit.name : '(none)'}`);
  console.log(`  disbursement: ${ADVANCE_CODE} → ADVANCE, ${CODE} → PETTY_CASH`);
  console.log(`  approval: ${matrix}`);
}

/** The requester's head, before the work; left alone once published (immutable, §8). */
async function publishPreApprovalMatrix(companyId: string): Promise<string> {
  const existing = await prisma.approvalMatrix.findFirst({
    where: { companyId, subjectType: MATRIX_SUBJECT },
  });
  if (existing) {
    return `${MATRIX_SUBJECT} v${existing.version} already published, left alone`;
  }
  await prisma.approvalMatrix.create({
    data: { companyId, ...preApprovalMatrix(CODE), createdBy: 'petty-claim-seed' },
  });
  return `${MATRIX_SUBJECT} v1 · หัวหน้าผู้ขอ (ก่อนเริ่มงาน)`;
}

seedPettyCashClaimType()
  .then(() => console.log('Done.'))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
