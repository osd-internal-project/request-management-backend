import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FILE_DOC_TYPE, RUN_NUMBER_DOC_TYPES } from '@request-management/share';
import { RunNumberClient } from './run-number.client';
import { RunNumberOutageService } from './run-number-outage.service';

/** ไม่รอจริงระหว่างลองซ้ำ. */
class ImpatientClient extends RunNumberClient {
  protected override wait(): Promise<void> {
    return Promise.resolve();
  }
}

function harness(response: unknown = { number: 'REQ-OSD-PS01-26090001' }) {
  const calls: { url: string; init: RequestInit }[] = [];

  global.fetch = jest.fn((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(response),
    });
  }) as never;

  const config = { get: jest.fn(() => 'http://run-number/api/v1') };
  const tokens = {
    integrationToken: jest.fn(() => Promise.resolve('service-token')),
  };
  const companies = {
    findUnique: jest.fn(() =>
      Promise.resolve({ code: 'OSD', docPrefix: 'OSD' }),
    ),
  };

  return {
    client: new RunNumberClient(
      config as never,
      tokens as never,
      companies as never,
      { used: jest.fn(), recovered: jest.fn() } as never,
    ),
    calls,
    tokens,
  };
}

const headersOf = (call: { init: RequestInit }) =>
  call.init.headers as Record<string, string>;

const input = {
  companyId: 'company-osd',
  docType: 'REQUEST' as const,
  scopeKey: 'PS01',
};

describe('ขอเลขรันข้าม service', () => {
  it('ยืนยันตัวด้วย token ของ core เอง ไม่ใช่ของผู้ใช้', async () => {
    const { client, calls, tokens } = harness();

    await client.issue(input);

    expect(tokens.integrationToken).toHaveBeenCalled();
    expect(headersOf(calls[0]).authorization).toBe('Bearer service-token');
  });

  it('ปักบริษัทของเอกสารผ่าน X-Company-Id', async () => {
    const { client, calls } = harness();

    await client.issue(input);

    expect(headersOf(calls[0])['x-company-id']).toBe('company-osd');
  });

  it('ส่ง prefix ของบริษัทที่อ่านเอง ผู้เรียกไม่ต้องรู้', async () => {
    const { client, calls } = harness();

    await client.issue(input);

    expect(JSON.parse(calls[0].init.body as string)).toMatchObject({
      doc_type: 'REQUEST',
      scope_key: 'PS01',
      company_prefix: 'OSD',
      company_code: 'OSD',
    });
  });

  it('ปฏิเสธเมื่อไม่พบบริษัทของเอกสาร', async () => {
    harness();

    const missing = new RunNumberClient(
      { get: jest.fn(() => 'http://run-number/api/v1') } as never,
      { integrationToken: jest.fn(() => Promise.resolve('t')) } as never,
      { findUnique: jest.fn(() => Promise.resolve(null)) } as never,
      {} as never,
    );

    await expect(missing.issue(input)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('ปฏิเสธเมื่อยังไม่ได้ตั้ง RUN_NUMBER_SERVICE_URL', async () => {
    const unconfigured = new RunNumberClient(
      { get: jest.fn(() => undefined) } as never,
      { integrationToken: jest.fn(() => Promise.resolve('t')) } as never,
      {
        findUnique: jest.fn(() =>
          Promise.resolve({ code: 'OSD', docPrefix: 'OSD' }),
        ),
      } as never,
      {} as never,
    );

    await expect(unconfigured.issue(input)).rejects.toMatchObject({
      message: expect.stringContaining('RUN_NUMBER_SERVICE_URL'),
    });
  });

  /** เลขที่ชนของบริษัทอื่นต้องถูกข้าม และแต่ละครั้งใช้คีย์ idempotency คนละตัว. */
  it('วนขอเลขใหม่จนได้เลขที่ยังว่าง', async () => {
    let issued = 0;
    const { client, calls } = harness();
    (global.fetch as jest.Mock).mockImplementation(
      (url: string, init: RequestInit) => {
        calls.push({ url, init });
        issued += 1;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ number: `REQ-${issued}` }),
        });
      },
    );

    const code = await client.issueUnused(
      { ...input, idempotencyKey: 'run-number:REQUEST:r1:PS01' },
      (candidate) => Promise.resolve(candidate === 'REQ-1'),
    );

    expect(code).toBe('REQ-2');
    expect(calls.map((call) => headersOf(call)['idempotency-key'])).toEqual([
      'run-number:REQUEST:r1:PS01:0',
      'run-number:REQUEST:r1:PS01:1',
    ]);
  });
});

type Reply = { status: number; body?: unknown } | 'unreachable';

/** `issue` และ `health` ตอบตามลำดับที่ให้มา ตัวสุดท้ายใช้ซ้ำ. */
function outageHarness(replies: { issue: Reply[]; health?: Reply[] }) {
  const queues = {
    issue: [...replies.issue],
    health: [...(replies.health ?? [])],
  };
  const hits = { issue: 0, health: 0 };
  const keys: (string | undefined)[] = [];

  global.fetch = jest.fn((url: string, init: RequestInit) => {
    const kind = url.endsWith('/health') ? 'health' : 'issue';
    hits[kind] += 1;
    if (kind === 'issue') {
      keys.push((init.headers as Record<string, string>)['idempotency-key']);
    }
    const queue = queues[kind];
    const reply = queue.length > 1 ? queue.shift()! : queue[0];
    if (reply === 'unreachable')
      return Promise.reject(new Error('ECONNREFUSED'));
    return Promise.resolve({
      ok: reply.status < 400,
      status: reply.status,
      json: () => Promise.resolve(reply.body),
      text: () => Promise.resolve(JSON.stringify(reply.body ?? {})),
    });
  }) as never;

  const outage = {
    used: jest.fn(() => Promise.resolve()),
    recovered: jest.fn(),
  };
  const tokens = { integrationToken: jest.fn(() => Promise.resolve('t')) };
  const client = new ImpatientClient(
    { get: jest.fn(() => 'http://run-number/api/v1') } as never,
    tokens as never,
    {
      findUnique: jest.fn(() =>
        Promise.resolve({ code: 'OSD', docPrefix: 'OSD' }),
      ),
    } as never,
    outage as never,
  );
  return { client, outage, tokens, hits, keys, queues };
}

const OK: Reply = { status: 201, body: { number: 'REQ-OSD-PS01-26120001' } };
const UP: Reply = { status: 200, body: { status: 'ok', database: 'up' } };
const DB_DOWN: Reply = {
  status: 200,
  body: { status: 'ok', database: 'down' },
};
const DEFAULT = /^REQ-OSD-X\d{6}-\d{6}-[2-9A-HJ-NP-Z]{4}$/;

describe('เลข default เมื่อระบบออกเลขล่ม', () => {
  afterEach(() => jest.useRealTimers());

  it('สะดุดครั้งเดียวแล้วได้ = เลขปกติ และใช้คีย์เดิมจึงไม่กินเลขเพิ่ม', async () => {
    const h = outageHarness({ issue: ['unreachable', OK] });

    await expect(h.client.issue(input)).resolves.toBe('REQ-OSD-PS01-26120001');
    expect(h.outage.used).not.toHaveBeenCalled();
    expect(h.keys[0]).toBeTruthy();
    expect(h.keys[1]).toBe(h.keys[0]);
  });

  it('5xx แต่ health ปกติ = error ไม่ใช่ default', async () => {
    const h = outageHarness({ issue: [{ status: 500 }], health: [UP] });

    await expect(h.client.issue(input)).rejects.toMatchObject({
      code: 'UNKNOWN',
    });
    expect(h.hits.issue).toBe(3);
    expect(h.outage.used).not.toHaveBeenCalled();
  });

  it.each([
    ['รูปแบบผิด', { status: 422, body: { code: 'UNPROCESSABLE' } }, 'UNKNOWN'],
    ['ไม่มีสิทธิ์', { status: 403, body: { code: 'FORBIDDEN' } }, 'UNKNOWN'],
    [
      'ยังไม่ตั้งรูปแบบ',
      { status: 409, body: { code: 'RUN_NUMBER_NOT_CONFIGURED' } },
      'RUN_NUMBER_NOT_CONFIGURED',
    ],
  ] as const)('%s = error ทันที ไม่ลองซ้ำ', async (_name, reply, code) => {
    const h = outageHarness({ issue: [reply] });

    await expect(h.client.issue(input)).rejects.toMatchObject({ code });
    expect(h.hits).toEqual({ issue: 1, health: 0 });
    expect(h.outage.used).not.toHaveBeenCalled();
  });

  it('แลก token ไม่ได้ = error ไม่ใช่ default', async () => {
    const h = outageHarness({ issue: [OK] });
    h.tokens.integrationToken.mockRejectedValue(new Error('keycloak down'));

    await expect(h.client.issue(input)).rejects.toThrow('keycloak down');
    expect(h.outage.used).not.toHaveBeenCalled();
  });

  it.each<[string, Reply, Reply]>([
    ['ต่อไม่ติด', 'unreachable', 'unreachable'],
    ['ฐานข้อมูลของมันล่ม', { status: 500 }, DB_DOWN],
  ])('ล่มจริง (%s) = เลข default และบันทึกไว้', async (_n, issue, health) => {
    const h = outageHarness({ issue: [issue], health: [health] });

    const number = await h.client.issue(input);

    expect(number).toMatch(DEFAULT);
    expect(h.hits).toEqual({ issue: 3, health: 2 });
    expect(h.outage.used).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-osd', number }),
    );
  });

  it('health กลับมาตอนถามซ้ำ = ขอเลขจริงอีกครั้ง', async () => {
    const h = outageHarness({
      issue: ['unreachable', 'unreachable', 'unreachable', OK],
      health: ['unreachable', UP],
    });

    await expect(h.client.issue(input)).resolves.toBe('REQ-OSD-PS01-26120001');
    expect(h.outage.used).not.toHaveBeenCalled();
  });

  it('จำว่าล่ม 30 วินาที แล้วกลับไปขอเลขจริงเอง', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-22T14:33:05Z') });
    const h = outageHarness({
      issue: ['unreachable'],
      health: ['unreachable'],
    });

    expect(await h.client.issue(input)).toMatch(/^REQ-OSD-X261222-213305-/);
    await h.client.issue(input);
    expect(h.hits.issue).toBe(3);

    h.queues.issue.splice(0, 1, OK);
    jest.setSystemTime(new Date('2026-12-22T14:33:36Z'));
    await expect(h.client.issue(input)).resolves.toBe('REQ-OSD-PS01-26120001');
    expect(h.outage.recovered).toHaveBeenCalled();
  });

  it('ล่มพร้อมกันหลายคำขอได้เลขไม่ซ้ำ', async () => {
    const h = outageHarness({
      issue: ['unreachable'],
      health: ['unreachable'],
    });
    const taken = new Set<string>();

    const numbers = await Promise.all(
      Array.from({ length: 50 }, () =>
        h.client.issueUnused(input, (code) => {
          const used = taken.has(code);
          taken.add(code);
          return Promise.resolve(used);
        }),
      ),
    );

    expect(new Set(numbers).size).toBe(50);
  });
});

/** แถวบนหน้าตั้งค่าที่ไม่มีจุดออกเลข = ตั้งไปก็ไม่มีผล. */
it('ทุกชนิดเลขบนหน้าตั้งค่ามีจุดที่ออกเลขจริง', () => {
  const root = join(__dirname, '..');
  const source = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => /^(?!.*\.(spec|stub)\.ts$).*\.ts$/.test(name))
    .map((name) => readFileSync(join(root, name), 'utf8'))
    .join('\n');

  const unused = RUN_NUMBER_DOC_TYPES.filter(
    (type) =>
      type !== FILE_DOC_TYPE &&
      !new RegExp(`docType:\\s*'${type}'|numbers\\.next\\(\\s*'${type}'`).test(
        source,
      ) &&
      !(type === 'ADVANCE' || type === 'PETTY_CASH'),
  );
  expect(unused).toEqual([]);
});

describe('แจ้งผู้ดูแลเมื่อระบบออกเลขล่ม', () => {
  it('บันทึก audit ทุกเลข แต่แจ้งครั้งเดียวต่อรอบ และแจ้งใหม่หลังระบบกลับมา', async () => {
    const audit = { record: jest.fn(() => Promise.resolve()) };
    const notifications = {
      runNumberOutage: jest.fn(() => Promise.resolve()),
    };
    const outage = new RunNumberOutageService(
      { managersOf: () => Promise.resolve(['admin-1', 'admin-2']) } as never,
      audit as never,
      notifications as never,
    );
    const used = (number: string) =>
      outage.used({
        companyId: 'company-osd',
        docType: 'REQUEST',
        scopeKey: 'PS01',
        number,
        reason: 'ECONNREFUSED',
      });

    await used('REQ-1');
    await used('REQ-2');
    expect(audit.record).toHaveBeenCalledTimes(2);
    expect(notifications.runNumberOutage).toHaveBeenCalledTimes(2);

    outage.recovered();
    await used('REQ-3');
    expect(notifications.runNumberOutage).toHaveBeenCalledTimes(4);
  });
});
