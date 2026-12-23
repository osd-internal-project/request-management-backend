import { AppError } from '@request-management/share';

/** One Sub Product of a group — a Lead keeps its `name`. */
export interface LeadSubProductOption {
  name: string;
  active: boolean;
}

/**
 * One choice of a Lead's Product Group — a Lead keeps its `name`, the same
 * text assignment rules compare. A `solution` group has no Sub Products of
 * its own: the Lead picks several from every other group.
 */
export interface LeadProductGroupOption {
  name: string;
  active: boolean;
  solution: boolean;
  subProducts: LeadSubProductOption[];
}

/** What a company starts with (17 ธ.ค. 2569): Solution only; the rest is the company's own. */
export const DEFAULT_LEAD_PRODUCT_GROUPS: readonly LeadProductGroupOption[] = [
  { name: 'Solution', active: true, solution: true, subProducts: [] },
];

/** A Lead with several Sub Products keeps them in one column, joined by this. */
export const SUB_PRODUCT_SEPARATOR = ', ';

/** The Sub Products a Lead holds — one for an ordinary group, several for a Solution. */
export function splitSubProducts(value: string | null | undefined): string[] {
  return [
    ...new Set(
      (value ?? '')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ];
}

const isRecord = (row: unknown): row is Record<string, unknown> =>
  typeof row === 'object' && row !== null;

/** What is saved, as it applies — nothing saved (or an empty list) = the defaults. */
export function leadProductGroupsOf(saved: unknown): LeadProductGroupOption[] {
  if (!Array.isArray(saved) || saved.length === 0) {
    return DEFAULT_LEAD_PRODUCT_GROUPS.map((row) => ({
      ...row,
      subProducts: [],
    }));
  }

  return saved
    .filter(
      (row): row is Record<string, unknown> & { name: string } =>
        isRecord(row) && typeof row.name === 'string',
    )
    .map((row) => {
      const solution = row.solution === true;
      return {
        name: row.name,
        active: row.active !== false,
        solution,
        subProducts:
          solution || !Array.isArray(row.subProducts)
            ? []
            : row.subProducts
                .filter(
                  (sub): sub is Record<string, unknown> & { name: string } =>
                    isRecord(sub) && typeof sub.name === 'string',
                )
                .map((sub) => ({
                  name: sub.name,
                  active: sub.active !== false,
                })),
      };
    });
}

interface GroupInput {
  name: string;
  active?: boolean;
  solution?: boolean;
  sub_products?: readonly { name: string; active?: boolean }[];
}

/**
 * The whole list as the admin screen sends it (it replaces the saved one), in
 * the order given. Names are compared without case; a Sub Product's name has
 * no comma, since a Solution Lead joins several with one.
 */
export function cleanLeadProductGroups(
  input: readonly GroupInput[],
): LeadProductGroupOption[] {
  const groups = new Set<string>();

  return input.map((row, index) => {
    const name = row.name.trim();
    const field = `product_groups.${index}`;

    if (!name) {
      throw new AppError('VALIDATION_FAILED', 'ต้องระบุชื่อ Product Group', [
        { field: `${field}.name`, reason: 'required' },
      ]);
    }
    if (groups.has(name.toLowerCase())) {
      throw new AppError('VALIDATION_FAILED', 'ชื่อ Product Group ซ้ำกัน', [
        { field: `${field}.name`, reason: name },
      ]);
    }
    groups.add(name.toLowerCase());

    const solution = row.solution === true;
    const subs = new Set<string>();
    const subProducts = solution
      ? []
      : (row.sub_products ?? []).map((sub, subIndex) => {
          const subName = sub.name.trim();
          const subField = `${field}.sub_products.${subIndex}.name`;

          if (!subName) {
            throw new AppError('VALIDATION_FAILED', 'ต้องระบุชื่อ Sub Product', [
              { field: subField, reason: 'required' },
            ]);
          }
          if (subName.includes(',')) {
            throw new AppError(
              'VALIDATION_FAILED',
              'ชื่อ Sub Product ห้ามมีเครื่องหมายจุลภาค (,)',
              [{ field: subField, reason: subName }],
            );
          }
          if (subs.has(subName.toLowerCase())) {
            throw new AppError(
              'VALIDATION_FAILED',
              `Sub Product ซ้ำกันใน ${name}`,
              [{ field: subField, reason: subName }],
            );
          }
          subs.add(subName.toLowerCase());

          return { name: subName, active: sub.active !== false };
        });

    return { name, active: row.active !== false, solution, subProducts };
  });
}
