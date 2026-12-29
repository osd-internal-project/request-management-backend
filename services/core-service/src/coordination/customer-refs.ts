import type { Prisma } from '@prisma/client';
import { thaiToday } from '../crm/vendor-costs';
import { coverageOn } from '../support/entitlement-rules';

/** อุปกรณ์และสัญญาของลูกค้า ในรูปที่ฟอร์มและหน้ารายละเอียดใช้ร่วมกัน. */
export const CONTRACT_SELECT = {
  id: true,
  contractNo: true,
  title: true,
  kind: true,
  startOn: true,
  status: true,
} satisfies Prisma.CustomerContractSelect;
export type ContractView = Prisma.CustomerContractGetPayload<{
  select: typeof CONTRACT_SELECT;
}>;

export const ASSET_SELECT = {
  id: true,
  name: true,
  model: true,
  productCode: true,
  serialNo: true,
  entitlements: {
    where: { removedAt: null },
    select: {
      entitlement: {
        select: {
          startOn: true,
          endOn: true,
          coverage: true,
          cancelledAt: true,
        },
      },
    },
  },
} satisfies Prisma.ServiceAssetSelect;
export type AssetRow = Prisma.ServiceAssetGetPayload<{
  select: typeof ASSET_SELECT;
}>;

const day = (value: Date) => value.toISOString().slice(0, 10);

export function assetView(
  { entitlements, ...asset }: AssetRow,
  today: string = thaiToday(),
) {
  const covers = coverageOn(
    entitlements.map(({ entitlement }) => ({
      startOn: day(entitlement.startOn),
      endOn: day(entitlement.endOn),
      coverage: entitlement.coverage,
      cancelled: entitlement.cancelledAt !== null,
    })),
    today,
  );
  return {
    ...asset,
    /** วันสุดท้ายที่ประกันหรือสัญญาบริการยังคุ้มครอง `null` = วันนี้ไม่คุ้มครอง. */
    coveredUntil:
      covers
        .map((cover) => cover.endOn)
        .sort()
        .at(-1) ?? null,
  };
}

const ADDRESS_PARTS = [
  'name',
  'line1',
  'line2',
  'subDistrict',
  'district',
  'province',
  'postalCode',
] as const;

export const addressOf = (
  row: Record<(typeof ADDRESS_PARTS)[number], string | null>,
) =>
  ADDRESS_PARTS.map((part) => row[part])
    .filter(Boolean)
    .join(' ');
