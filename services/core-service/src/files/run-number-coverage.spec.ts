import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const SOURCE = join(__dirname, '..');

/** ไฟล์ที่ไม่ใช่ไฟล์แนบ จึงไม่มีเลข: ที่อยู่ → จำนวนจุดเก็บไฟล์ และเหตุผล. */
const NOT_ATTACHMENTS: Record<string, { puts: number; because: string }> = {
  'files/file-registry.service.ts': {
    puts: 1,
    because: 'จุดเก็บไฟล์กลาง ทุกไฟล์แนบผ่านตรงนี้',
  },
  'profile/avatar.service.ts': { puts: 1, because: 'รูปโปรไฟล์ ไม่ใช่เอกสาร' },
  'esign/esign.service.ts': {
    puts: 3,
    because:
      'ต้นฉบับที่ส่งลงนาม รูปลายเซ็น และฉบับปิดผนึกภายในระบบลงนาม ฉบับลงนามที่เก็บเข้าเอกสารมีเลขของเอกสารนั้น',
  },
  'delivery/acceptance-certificates.service.ts': {
    puts: 1,
    because: 'ร่างใบรับรองที่ระบบสร้างใหม่ได้ ใบรับรองมีเลขของตัวเอง',
  },
  'support/service-reports.service.ts': {
    puts: 1,
    because: 'PDF ที่สร้างจากใบบริการ ใบบริการมีเลขของตัวเอง',
  },
};

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    const isSource =
      entry.name.endsWith('.ts') && !/\.(spec|stub)\.ts$/.test(entry.name);
    return isSource ? [path] : [];
  });
}

/** จุดแนบไฟล์ใหม่ที่ลืมขอเลข จะล้มที่นี่. */
describe('ไฟล์แนบทุกจุดมีเลขรัน', () => {
  const sources = sourceFiles(SOURCE).map((path) => ({
    path: relative(SOURCE, path).split('\\').join('/'),
    text: readFileSync(path, 'utf8'),
  }));

  it('เก็บไฟล์ลง storage ผ่าน FileRegistry.store เท่านั้น', () => {
    const found = Object.fromEntries(
      sources
        .map(({ path, text }) => [
          path,
          text.match(/\bstorage\s*\.put\(/g)?.length ?? 0,
        ])
        .filter(([, puts]) => puts),
    ) as Record<string, number>;

    expect(found).toEqual(
      Object.fromEntries(
        Object.entries(NOT_ATTACHMENTS).map(([path, { puts }]) => [path, puts]),
      ),
    );
  });

  it('ทุกจุดที่เก็บไฟล์ ลงทะเบียนเลขด้วย', () => {
    const calls = (text: string, method: string) =>
      text.match(new RegExp(`\\bregistry\\.${method}\\(`, 'g'))?.length ?? 0;
    // brand-files เก็บผ่าน `store` ตัวเดียวแต่ลงทะเบียนสองทาง จึงเทียบแบบ "ไม่น้อยกว่า"
    const forgotten = sources
      .filter(({ text }) => calls(text, 'register') < calls(text, 'store'))
      .map(({ path }) => path);

    expect(forgotten).toEqual([]);
  });
});
