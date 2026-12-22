import {
  RUN_NUMBER_AREAS,
  RUN_NUMBER_GROUPS,
  fileEntryOf,
} from './run-number-groups';
import { sameNumbers } from './run-number-format';
import { fallbackFormatOf } from './run-number-fallback';
import { FILE_DOC_TYPE, RUN_NUMBER_DOC_TYPES } from './run-number.types';

const entries = RUN_NUMBER_GROUPS.flatMap((group) => group.entries);

describe('RUN_NUMBER_GROUPS — กลุ่มบนหน้าตั้งค่าเลขรัน', () => {
  it('ทุกชนิดเลขรันมีแถวให้ตั้ง ไม่มีชนิดไหนหายจากหน้าจอ', () => {
    const listed = new Set(entries.map((entry) => entry.docType));
    expect(RUN_NUMBER_DOC_TYPES.filter((type) => !listed.has(type))).toEqual(
      [],
    );
  });

  it('ทุกกลุ่มและทุกแถวมีชื่อ ไม่ใช่รหัสดิบ', () => {
    for (const group of RUN_NUMBER_GROUPS) {
      expect(group.label.trim()).not.toBe('');
      expect(group.entries.length).toBeGreaterThan(0);
    }
    for (const entry of entries) {
      expect(entry.label.trim()).not.toBe('');
      expect(entry.label).not.toBe(entry.docType);
    }
  });

  it('ไม่มีกลุ่มหรือแถวซ้ำ', () => {
    const codes = RUN_NUMBER_GROUPS.map((group) => group.code);
    const keys = entries.map((entry) => `${entry.docType}/${entry.scopeKey}`);
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('ทุกแท็บมีกลุ่ม ไม่มีแท็บว่าง', () => {
    const used = new Set(RUN_NUMBER_GROUPS.map((group) => group.area));
    expect([...used].sort()).toEqual(Object.keys(RUN_NUMBER_AREAS).sort());
  });

  it('ไฟล์อยู่ใต้กลุ่มเจ้าของ และหาได้จากรหัสกลุ่ม', () => {
    for (const group of RUN_NUMBER_GROUPS) {
      const file = group.entries.find((e) => e.docType === FILE_DOC_TYPE);
      if (file) expect(file.scopeKey).toBe(group.code);
      expect(fileEntryOf(group.code)).toBe(file);
    }
    expect(fileEntryOf('*')).toBeUndefined();
  });

  it('มีแค่ไฟล์ที่ไม่มีรูปแบบสำรอง', () => {
    expect(
      RUN_NUMBER_DOC_TYPES.filter((type) => fallbackFormatOf(type) === null),
    ).toEqual([FILE_DOC_TYPE]);
  });
});

describe('sameNumbers', () => {
  it('ตัวแปรคนละชื่อที่ให้เลขเดียวกันถือว่าซ้ำ', () => {
    expect(sameNumbers('F-{YY}{MM}{SEQ}', 'F-{YYMM}{SEQ}')).toBe(true);
    expect(sameNumbers('F-{PREFIX}-{SEQ}', 'F-{COMPANY_PREFIX}-{SEQ}')).toBe(
      true,
    );
    expect(sameNumbers('REQF-{SEQ}', 'LEADF-{SEQ}')).toBe(false);
  });
});
