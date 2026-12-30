import { attachmentProblems, mimeTypeOf } from './attachment-rules';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]);
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1]);
const file = (originalname: string, buffer = PNG, size = buffer.length) => ({
  originalname,
  buffer,
  size,
});

describe('ไฟล์แนบของ Call log และ Ticket', () => {
  it('ชนิดมาจากนามสกุลที่เนื้อไฟล์ยืนยัน', () => {
    expect(mimeTypeOf(file('a.PNG'))).toBe('image/png');
    expect(mimeTypeOf(file('a.jpeg', Buffer.from([0xff, 0xd8, 0xff])))).toBe(
      'image/jpeg',
    );
    expect(mimeTypeOf(file('a.xlsx', ZIP))).toContain('spreadsheetml');
    // .exe ที่เปลี่ยนชื่อ และชนิดที่ไม่รับ
    expect(mimeTypeOf(file('a.zip', Buffer.from('MZ')))).toBeNull();
    expect(mimeTypeOf(file('a.exe', Buffer.from('MZ')))).toBeNull();
    expect(mimeTypeOf(file('ไม่มีนามสกุล'))).toBeNull();
  });

  it('รับครบ 10 ไฟล์ และไม่รับไฟล์ที่ 11 ทั้งชุด', () => {
    const files = (count: number) =>
      Array.from({ length: count }, (_, index) => file(`${index}.png`));
    expect(attachmentProblems(files(10), [])).toEqual([]);
    expect(attachmentProblems(files(11), [])).toEqual([
      'เลือกมา 11 ไฟล์ แนบได้ครั้งละไม่เกิน 10 ไฟล์',
    ]);
  });

  it('บอกชื่อไฟล์ที่ผิดทุกไฟล์ ชื่อซ้ำไม่สนตัวพิมพ์ ทั้งในใบและในชุดเดียวกัน', () => {
    expect(
      attachmentProblems(
        [
          file('ภาพ.png'),
          file('A.png'),
          file('a.PNG'),
          file('big.png', PNG, 25 * 1024 * 1024 + 1),
          file('x.exe'),
        ],
        ['ภาพ.PNG'],
      ),
    ).toEqual([
      'มีไฟล์ชื่อนี้แล้ว: ภาพ.png',
      'มีไฟล์ชื่อนี้แล้ว: a.PNG',
      'ใหญ่เกิน 25 MB: big.png',
      'ไม่รับไฟล์ชนิดนี้: x.exe',
    ]);
  });
});
