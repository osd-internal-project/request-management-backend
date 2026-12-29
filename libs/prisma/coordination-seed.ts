import { randomUUID } from 'node:crypto';
import {
  CALL_LOG_TYPES,
  CAUSES,
  CHANNELS,
  JOB_TYPES,
  PRIORITIES,
  SOLUTION_TYPES,
  SUB_STATUSES,
  SYMPTOMS,
  WORK_LOG_TYPES,
  WORK_TYPES,
} from './coordination-seed-data';

/** ประเภทนี้ปิดได้โดยไม่ต้องลงผล: อีเมลซ้ำหรือไม่ต้องดำเนินการ. */
const NO_RESULT = CALL_LOG_TYPES[CALL_LOG_TYPES.length - 1];

const numbered = (prefix: string, index: number, width = 4) =>
  `${prefix}-${String(index + 1).padStart(width, '0')}`;

/**
 * ตัวเลือกทุกชุด. รหัสเป็นตัวจับคู่ตอนรันซ้ำ จึงห้ามเปลี่ยน — ช่องทางและ Work Log
 * ใช้รหัสจาก Excel ชุดอื่นใช้รูปแบบเดียวกัน.
 */
export function optionRows(companyId: string, createdBy: string) {
  const set = (
    kind: string,
    prefix: string,
    items: readonly { name: string; [column: string]: unknown }[],
  ) =>
    items.map((item, index) => ({
      companyId,
      createdBy,
      kind,
      code: numbered(prefix, index),
      sortOrder: index + 1,
      ...item,
    }));
  const names = (values: readonly string[]) => values.map((name) => ({ name }));

  return [
    ...set(
      'call_log_type',
      'TKT-CT',
      CALL_LOG_TYPES.map((name) => ({
        name,
        requiresResult: name !== NO_RESULT,
      })),
    ),
    ...set('channel', 'TKT-CN', names(CHANNELS)),
    ...set('priority', 'TKT-PR', names(PRIORITIES)),
    ...set('solution_type', 'TKT-SL', names(SOLUTION_TYPES)),
    ...set('work_log_type', 'TKT-WL', names(WORK_LOG_TYPES)),
    ...set(
      'cause',
      'TKT-CS',
      CAUSES.map(([name, description, active]) => ({
        name,
        description,
        active,
      })),
    ),
    ...set(
      'sub_status',
      'TKT-SS',
      Object.entries(SUB_STATUSES).flatMap(([forStatus, values]) =>
        values.map((name) => ({ name, forStatus })),
      ),
    ),
  ];
}

export function jobTypeRows(
  companyId: string,
  createdBy: string,
  priorityIdOf: (name: string) => string,
) {
  return JOB_TYPES.map((job, index) => ({
    companyId,
    createdBy,
    code: numbered('TKT-JT', index),
    sortOrder: index + 1,
    name: job.name,
    requestTypes: job.requestTypes,
    priorityIds: job.priorities.map(priorityIdOf),
    hours: job.hours,
    coverage: job.coverage,
  }));
}

/** หมวด → กลุ่ม → สินค้า เรียงให้แม่มาก่อนลูกเสมอ. */
export function workTypeRows(companyId: string, createdBy: string) {
  const parents = new Map<
    string,
    { id: string; parentId: string | null; level: number; name: string }
  >();
  const parent = (key: string, name: string, parentId: string | null) => {
    const found = parents.get(key) ?? {
      id: randomUUID(),
      parentId,
      level: parentId ? 2 : 1,
      name,
    };
    parents.set(key, found);
    return found.id;
  };
  const products = WORK_TYPES.map(([category, group, name], index) => {
    const categoryId = parent(category, category, null);
    return {
      id: randomUUID(),
      parentId: group
        ? parent(`${category}/${group}`, group, categoryId)
        : categoryId,
      level: 3,
      code: numbered('TKT-WT', index),
      sortOrder: index + 1,
      name,
    };
  });
  const categories = [...parents.values()]
    .sort((a, b) => a.level - b.level)
    .map((row, index) => ({
      ...row,
      code: numbered('TKT-WC', index),
      sortOrder: index + 1,
    }));
  return [...categories, ...products].map((row) => ({
    ...row,
    companyId,
    createdBy,
  }));
}

export function symptomRows(
  companyId: string,
  createdBy: string,
  workTypeIdOf: (name: string) => string,
  priorityIdOf: (name: string) => string,
) {
  return SYMPTOMS.flatMap((symptom, index) =>
    symptom.uses.flatMap(({ products, levels }) =>
      products.flatMap((product) =>
        levels.map(([priority, hours, coverage]) => ({
          companyId,
          createdBy,
          workTypeId: workTypeIdOf(product),
          requestType: symptom.requestType,
          name: symptom.name,
          priorityId: priorityIdOf(priority),
          hours,
          coverage,
          sortOrder: index + 1,
        })),
      ),
    ),
  );
}
