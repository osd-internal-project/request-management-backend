export interface SymptomRow {
  id: string;
  workTypeId: string;
  requestType: string | null;
  name: string;
  priorityId: string;
  hours: { toString(): string };
  coverage: string;
  active: boolean;
}

export interface SymptomLevel {
  priorityId: string;
  hours: number;
  coverage: string;
}

/** หนึ่งแถวบนหน้าตั้งค่า: อาการเดียวกัน เวลาเดียวกัน ใช้กับหลายสินค้า. */
export interface SymptomGroup {
  ids: string[];
  name: string;
  requestType: string | null;
  active: boolean;
  workTypeIds: string[];
  levels: SymptomLevel[];
}

/**
 * ตารางเก็บหนึ่งแถวต่อสินค้าต่อ Priority แต่คนตั้งค่าคิดเป็นอาการ — รวมสินค้าที่มี
 * ชื่ออาการ Request Type เวลา และสถานะตรงกันทุกระดับเป็นกลุ่มเดียว. ลำดับตาม `rows`.
 */
export function groupSymptoms(rows: readonly SymptomRow[]): SymptomGroup[] {
  const perProduct = new Map<string, SymptomRow[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.workTypeId, row.requestType, row.name]);
    perProduct.set(key, [...(perProduct.get(key) ?? []), row]);
  }

  const groups = new Map<string, SymptomGroup>();
  for (const product of perProduct.values()) {
    const [{ name, requestType, workTypeId }] = product;
    const levels = product.map((row) => ({
      priorityId: row.priorityId,
      hours: Number(row.hours.toString()),
      coverage: row.coverage,
    }));
    const active = product.some((row) => row.active);
    const key = JSON.stringify([
      requestType,
      name,
      active,
      levels
        .map((level) => [level.priorityId, level.hours, level.coverage].join())
        .sort(),
    ]);
    const group = groups.get(key) ?? {
      ids: [],
      name,
      requestType,
      active,
      workTypeIds: [],
      levels,
    };
    group.ids.push(...product.map((row) => row.id));
    group.workTypeIds.push(workTypeId);
    groups.set(key, group);
  }
  return [...groups.values()];
}
