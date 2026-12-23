import { isRealEmployee, isSimRow } from './osd-snapshot';
import { insert, lit } from './osd-snapshot-sql';

describe('lit / insert (osd:sql)', () => {
  it('quotes values as SQL literals', () => {
    expect(lit(null)).toBe('NULL');
    expect(lit(true)).toBe('true');
    expect(lit(3)).toBe('3');
    expect(lit("O'Neil")).toBe("'O''Neil'");
    expect(lit(['a', 'b"c'])).toBe(`'{"a","b\\"c"}'`);
    expect(lit({ k: "it's" })).toBe(`'{"k":"it''s"}'`);
  });

  it('writes every column and replaces raw ones', () => {
    expect(insert('t', [{ id: 'x', companyId: 'old' }], { companyId: '(SELECT 1)' })).toBe(
      `INSERT INTO "t" ("id", "companyId") VALUES\n  ('x', (SELECT 1));\n`,
    );
    expect(insert('t', [])).toBe('-- t: no rows\n');
  });
});

describe('isSimRow (osd:snapshot)', () => {
  it('drops rows sim-osd created', () => {
    expect(isSimRow({ id: 'sim-hrlevel-ENGINEER' })).toBe(true);
    expect(isSimRow({ id: '818c3859-6ee0-4c1a-9f00-000000000000' })).toBe(false);
  });
});

describe('isRealEmployee (osd:snapshot)', () => {
  it.each(['orasak@osd.co.th', 'Chanakulk@OSD.CO.TH', 'chetsadak@mbizconsultant.com'])(
    'keeps %s',
    (email) => expect(isRealEmployee(email)).toBe(true),
  );

  it.each([
    'anucha.b@osd.example',
    'uat.admin@uat.local',
    'phairat101039@gmail.com',
    'uatadmin@company.co.th',
    'someone@osd.co.th.evil.com',
    null,
    '',
  ])('drops %s', (email) => expect(isRealEmployee(email)).toBe(false));
});
