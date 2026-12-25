/**
 * ลงบทบาทและผู้ใช้ของบริษัทเข้า Platform IAM (ตัวที่มาแทน Keycloak)
 *
 *   yarn iam:provision                       # dry-run: อ่านอย่างเดียว แสดงสิ่งที่จะทำ
 *   yarn iam:provision --apply               # ยิงจริง (แบบ A: IAM เก็บแค่ role)
 *   yarn iam:provision --apply --with-permissions   # แบบ B: สร้าง resource + scope และใส่ permission ใน role
 *
 * อ่านข้อมูลจากฐานของเรา (DATABASE_URL) แล้วทำตามลำดับนี้:
 *   1. (แบบ B) resource `IAM_RESOURCE_ID` พร้อม scope 1 ตัวต่อรหัสสิทธิ์
 *   2. role ของบริษัท (level COMPANY, active) — 1 role ใน IAM ต่อ 1 role ของเรา
 *      จับคู่ด้วย `attributes.code` + tag `request-management` เพราะ IAM ไม่มีช่อง code
 *   3. ผู้ใช้ ACTIVE ของบริษัท — สร้างแบบ `pending` (เชิญ) พร้อม roleIds
 *      จับคู่ด้วย email (IAM ไม่มี username) · role ของแอปอื่นที่คนนั้นถืออยู่ใน IAM จะไม่ถูกแตะ
 *
 * ไม่แตะ: ผังองค์กร, visibilityLevel, org_unit_scopes, user_permission_overrides,
 * role ระดับ SYSTEM (`system_admin`) — ทั้งหมดอยู่ที่ระบบเราที่เดียว
 *
 * รันซ้ำได้ (idempotent): ของที่มีแล้วจะถูกข้ามหรือ PATCH ให้ตรงเท่านั้น ไม่ลบอะไรใน IAM
 * ผลลัพธ์: `iam-provision-result.json` (id ของ IAM คู่กับ id ของเรา) ไว้ใช้ผูก `sub` ทีหลัง
 *
 * env (ใส่ใน .env หรือส่งตอนรัน):
 *   IAM_BASE_URL        https://{iam-host}
 *   IAM_ORG_SLUG        slug ของ organization ที่สร้างไว้แล้ว
 *   IAM_CLIENT_ID       client แบบ m2m ที่มี resource access บน urn:platform:iam
 *   IAM_CLIENT_SECRET
 *   IAM_COMPANY_CODE    บริษัทในฐานเรา (ค่าเริ่มต้น OSD)
 *   IAM_RESOURCE_ID     (แบบ B) identifier ของ resource เรา (ค่าเริ่มต้น urn:osd:request-management)
 *   IAM_PERMISSION_FORMAT  (แบบ B) plain = `request.read` · resource = `<IAM_RESOURCE_ID>:request.read`
 *                          รอทีม platform ยืนยัน (ค่าเริ่มต้น plain)
 *   IAM_SKIP_USERNAMES  username คั่นด้วย , ที่ไม่ส่งเข้า IAM (ค่าเริ่มต้น admin)
 *
 * scope ที่ client ต้องได้: users:read users:invite users:write roles:read roles:write
 *                          (+ resources:read resources:manage ถ้าใช้ --with-permissions)
 */
import { PrismaClient } from '@prisma/client';
import { writeFileSync } from 'node:fs';

const prisma = new PrismaClient();

const APP_TAG = 'request-management';
const IAM_RESOURCE = 'urn:platform:iam';

const args = new Set(process.argv.slice(2));
const APPLY = args.has('--apply');
const WITH_PERMISSIONS = args.has('--with-permissions');

// ---------------------------------------------------------------- env

interface Env {
  baseUrl: string;
  orgSlug: string;
  clientId: string;
  clientSecret: string;
  companyCode: string;
  resourceId: string;
  permissionFormat: 'plain' | 'resource';
  skipUsernames: Set<string>;
}

function readEnv(): Env {
  const need = [
    'IAM_BASE_URL',
    'IAM_ORG_SLUG',
    'IAM_CLIENT_ID',
    'IAM_CLIENT_SECRET',
  ];
  const missing = need.filter((k) => !process.env[k]);
  if (missing.length) {
    throw new Error(`ขาด env: ${missing.join(', ')}`);
  }
  const format = process.env.IAM_PERMISSION_FORMAT ?? 'plain';
  if (format !== 'plain' && format !== 'resource') {
    throw new Error('IAM_PERMISSION_FORMAT ต้องเป็น plain หรือ resource');
  }
  return {
    baseUrl: process.env.IAM_BASE_URL!.replace(/\/+$/, ''),
    orgSlug: process.env.IAM_ORG_SLUG!,
    clientId: process.env.IAM_CLIENT_ID!,
    clientSecret: process.env.IAM_CLIENT_SECRET!,
    companyCode: process.env.IAM_COMPANY_CODE ?? 'OSD',
    resourceId: process.env.IAM_RESOURCE_ID ?? 'urn:osd:request-management',
    permissionFormat: format,
    skipUsernames: new Set(
      (process.env.IAM_SKIP_USERNAMES ?? 'admin')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  };
}

// ---------------------------------------------------------------- IAM client

/** IAM ไม่ประกาศ schema ของหลาย route — ทุก field อ่านแบบอาจไม่มี */
interface Json {
  [key: string]: unknown;
  id?: string | number;
  name?: string;
  slug?: string;
  email?: string;
  identifier?: string;
  description?: string | null;
  attributes?: { code?: string };
  permissions?: unknown[];
  roles?: { id?: string | number }[];
  pagination?: { total?: number };
  status?: boolean;
  code?: string;
  retryAfter?: number;
  data?: unknown;
  role?: Json;
  user?: Json;
  resource?: Json;
}

// field ทุกตัวของ Json เป็น optional จึงอ่าน object ใดก็ได้อย่างปลอดภัย
const asObj = (v: unknown): Json | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;

class IamError extends Error {
  constructor(
    readonly status: number,
    readonly method: string,
    readonly path: string,
    readonly body: unknown,
  ) {
    super(`${method} ${path} → HTTP ${status} ${JSON.stringify(body)}`);
  }
}

class Iam {
  private token: string | null = null;
  private tokenExpiresAt = 0;
  calls = 0;

  constructor(
    private readonly env: Env,
    private readonly scopes: string[],
  ) {}

  private async accessToken(): Promise<string> {
    // ไม่มี refresh token สำหรับ M2M — ขอใหม่ก่อนหมดอายุ 60 วิ
    if (this.token && Date.now() < this.tokenExpiresAt - 60_000)
      return this.token;
    const url = `${this.env.baseUrl}/auth/v1/${this.env.orgSlug}/oauth2/token`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.env.clientId,
        client_secret: this.env.clientSecret,
        resource: IAM_RESOURCE,
        scope: this.scopes.join(' '),
      }),
    });
    // รูปคำตอบมาตรฐานของ OAuth2 token endpoint
    const body = (await res.json().catch(() => null)) as {
      access_token?: string;
      scope?: string;
      expires_in?: number;
    } | null;
    if (!res.ok || !body?.access_token) {
      throw new Error(
        `ขอ token ไม่ได้ (HTTP ${res.status}) ${JSON.stringify(body)}\n` +
          `ตรวจว่า client "${this.env.clientId}" มี resource access บน ${IAM_RESOURCE}`,
      );
    }
    const granted = new Set(
      String(body.scope ?? '')
        .split(' ')
        .filter(Boolean),
    );
    const lacking = this.scopes.filter((s) => !granted.has(s));
    if (granted.size && lacking.length) {
      throw new Error(
        `token ไม่ได้ scope: ${lacking.join(' ')} — เพิ่มใน allowedScopes ของ client ก่อน`,
      );
    }
    this.token = body.access_token;
    this.tokenExpiresAt = Date.now() + Number(body.expires_in ?? 3600) * 1000;
    return this.token;
  }

  async request<T = Json>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      this.calls++;
      const res = await fetch(`${this.env.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${await this.accessToken()}`,
          'X-Organization-Slug': this.env.orgSlug,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      const obj = asObj(parsed);

      if (res.status === 429 && attempt <= 5) {
        const wait = Number(
          res.headers.get('retry-after') ?? obj?.retryAfter ?? 5,
        );
        console.warn(`  429 — รอ ${wait} วิ แล้วลองใหม่`);
        await sleep(wait * 1000);
        continue;
      }
      if (res.status === 401 && obj?.code === 'IAM_011' && attempt <= 2) {
        this.token = null; // token หมดอายุ
        continue;
      }
      // บาง route ตอบผิดพลาดเป็น { error } — ยึด HTTP status เป็นหลัก
      if (!res.ok || obj?.status === false) {
        throw new IamError(res.status, method, path, parsed);
      }
      // ผู้เรียนรู้ shape ของ route นั้น — default คือ Json ที่ทุก field optional
      return parsed as T;
    }
  }

  /** route แบบ list: ไล่ทุกหน้า */
  async list(
    path: string,
    query: Record<string, string> = {},
  ): Promise<Json[]> {
    const out: Json[] = [];
    const limit = 100;
    for (let page = 1; page < 1000; page++) {
      const qs = new URLSearchParams({
        ...query,
        page: String(page),
        limit: String(limit),
      });
      const res = await this.request('GET', `${path}?${qs}`);
      const rows = asArray(res);
      out.push(...rows);
      const total = res?.pagination?.total;
      if (
        rows.length < limit ||
        (typeof total === 'number' && out.length >= total)
      )
        break;
    }
    return out;
  }
}

// ---------------------------------------------------------------- helpers

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** หลาย route ไม่ประกาศ schema ของ data — รองรับทั้ง array และ object ห่อ */
function asArray(res: unknown): Json[] {
  const d = asObj(res)?.data ?? res;
  if (Array.isArray(d)) return d.map((x) => asObj(x) ?? {});
  const o = asObj(d);
  for (const k of ['items', 'roles', 'users', 'resources', 'scopes', 'data']) {
    const v = o?.[k];
    if (Array.isArray(v)) return v.map((x) => asObj(x) ?? {});
  }
  return [];
}

function pickId(res: unknown): string {
  const r = asObj(res);
  const d = asObj(r?.data) ?? r;
  const id = d?.id ?? d?.role?.id ?? d?.user?.id ?? d?.resource?.id;
  if (!id) throw new Error(`ไม่พบ id ในคำตอบ: ${JSON.stringify(res)}`);
  return String(id);
}

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length &&
  [...a].sort().join('\n') === [...b].sort().join('\n');

const plan: {
  step: string;
  target: string;
  action: string;
  detail?: string;
}[] = [];
function note(step: string, target: string, action: string, detail?: string) {
  plan.push({ step, target, action, detail });
  console.log(`  ${action.padEnd(8)} ${target}${detail ? ` — ${detail}` : ''}`);
}

// ---------------------------------------------------------------- load ours

async function loadOurs(env: Env) {
  const company = await prisma.company.findUnique({
    where: { code: env.companyCode },
  });
  if (!company) throw new Error(`ไม่พบบริษัท ${env.companyCode} ในฐาน`);

  const roles = await prisma.role.findMany({
    where: { companyId: company.id, level: 'COMPANY', active: true },
    include: { permissions: { select: { permissionCode: true } } },
    orderBy: { code: 'asc' },
  });

  const permissions = await prisma.permission.findMany({
    where: { type: 'human' },
    orderBy: [{ module: 'asc' }, { code: 'asc' }],
  });

  const memberships = await prisma.userCompany.findMany({
    where: { companyId: company.id, user: { status: 'ACTIVE' } },
    include: { user: true },
  });
  const grants = await prisma.userRole.findMany({
    where: { companyId: company.id },
    select: { userId: true, roleId: true },
  });
  const roleIdsByUser = new Map<string, string[]>();
  for (const g of grants) {
    roleIdsByUser.set(g.userId, [
      ...(roleIdsByUser.get(g.userId) ?? []),
      g.roleId,
    ]);
  }
  const codeOfRole = new Map(roles.map((r) => [r.id, r.code]));

  const users = memberships
    .map((m) => m.user)
    .sort((a, b) => a.username.localeCompare(b.username))
    .map((u) => ({
      id: u.id,
      username: u.username,
      email: u.email?.trim().toLowerCase() ?? null,
      name: u.displayName,
      roleCodes: (roleIdsByUser.get(u.id) ?? [])
        .map((id) => codeOfRole.get(id))
        .filter((c): c is string => !!c)
        .sort(),
    }));

  return { company, roles, permissions, users };
}

// ---------------------------------------------------------------- steps

async function ensureResource(
  iam: Iam,
  env: Env,
  permissions: { code: string; module: string; description: string | null }[],
) {
  console.log(`\n[1] resource ${env.resourceId} (${permissions.length} scope)`);
  const all = await iam.list('/api/v1/resources', {
    sourceType: 'custom',
    search: env.resourceId,
  });
  const found = all.find((r) => r.identifier === env.resourceId);
  const scopes = permissions.map((p, i) => ({
    name: p.code,
    description: p.description ?? p.code,
    category: p.module,
    sortOrder: i,
  }));

  if (!found) {
    note('resource', env.resourceId, 'CREATE', `${scopes.length} scope`);
    if (APPLY) {
      await iam.request('POST', '/api/v1/resources/custom', {
        name: 'Connect the Dot — Request Management',
        identifier: env.resourceId,
        description: 'สิทธิ์ของระบบ Request Management',
        scopes,
      });
    }
    return;
  }

  const have = new Set(
    asArray(
      await iam.request('GET', `/api/v1/resources/${found.id}/scopes`),
    ).map((s) => String(s.name)),
  );
  const missing = scopes.filter((s) => !have.has(s.name));
  note(
    'resource',
    env.resourceId,
    missing.length ? 'ADD' : 'OK',
    missing.length ? `เพิ่ม ${missing.length} scope` : undefined,
  );
  if (APPLY) {
    for (const s of missing)
      await iam.request('POST', `/api/v1/resources/${found.id}/scopes`, s);
  }
}

async function ensureRoles(
  iam: Iam,
  env: Env,
  roles: {
    code: string;
    name: string;
    description: string | null;
    permissions: { permissionCode: string }[];
  }[],
): Promise<Map<string, string>> {
  console.log(
    `\n[2] role ${roles.length} ตัว (${WITH_PERMISSIONS ? 'แบบ B: มี permission' : 'แบบ A: ไม่มี permission'})`,
  );
  const existing = await iam.list('/api/v1/roles', { tag: APP_TAG });
  const byCode = new Map<string, Json>();
  for (const r of existing) {
    const code = r.attributes?.code;
    if (code) byCode.set(String(code), r);
  }

  const idOf = new Map<string, string>();
  for (const role of roles) {
    const permissions = WITH_PERMISSIONS
      ? role.permissions
          .map((p) => p.permissionCode)
          .sort()
          .map((c) =>
            env.permissionFormat === 'resource' ? `${env.resourceId}:${c}` : c,
          )
      : [];
    const body = {
      name: role.name,
      description: role.description || role.name,
      permissions,
      tags: [APP_TAG],
      attributes: { code: role.code, app: APP_TAG },
      roleScope: 'organization',
    };

    let current = byCode.get(role.code);
    if (!current) {
      // role ที่ชื่อตรงแต่ยังไม่มี tag (เช่นสร้างมือใน Console) — ต้องให้คนตัดสิน ไม่เขียนทับเอง
      const byName = existing.find((r) => r.name === role.name);
      if (byName) {
        note(
          'role',
          role.code,
          'CONFLICT',
          `มี role ชื่อ "${role.name}" อยู่แล้วแต่ไม่มี attributes.code — ข้าม`,
        );
        continue;
      }
      note('role', role.code, 'CREATE', `${permissions.length} permission`);
      if (APPLY) {
        current = {
          id: pickId(await iam.request('POST', '/api/v1/roles', body)),
        };
      } else {
        idOf.set(role.code, `<new:${role.code}>`);
        continue;
      }
    } else {
      // list ไม่ประกาศ schema — ดึง detail มาเทียบ
      const detail =
        asObj((await iam.request('GET', `/api/v1/roles/${current.id}`)).data) ??
        current;
      const currentPerms: string[] = (detail.permissions ?? []).map((p) => {
        const o = asObj(p);
        return String(o?.name ?? o?.code ?? p);
      });
      const changed =
        detail.name !== body.name ||
        (detail.description ?? '') !== body.description ||
        (WITH_PERMISSIONS && !sameSet(currentPerms, permissions));
      note('role', role.code, changed ? 'UPDATE' : 'OK');
      if (changed && APPLY) {
        await iam.request('PATCH', `/api/v1/roles/${current.id}`, {
          name: body.name,
          description: body.description,
          ...(WITH_PERMISSIONS ? { permissions } : {}),
        });
      }
    }
    idOf.set(role.code, String(current!.id));
  }
  return idOf;
}

interface Result {
  ourUserId: string;
  username: string;
  email: string | null;
  iamUserId: string | null;
  roles: string[];
  action: string;
  detail?: string;
}

async function ensureUsers(
  iam: Iam,
  env: Env,
  users: {
    id: string;
    username: string;
    email: string | null;
    name: string;
    roleCodes: string[];
  }[],
  roleIdOf: Map<string, string>,
): Promise<Result[]> {
  console.log(`\n[3] ผู้ใช้ ${users.length} คน`);
  const ourRoleIds = new Set(roleIdOf.values());
  const results: Result[] = [];

  // ดึงสมาชิกทั้ง org ครั้งเดียว แทนการค้นทีละคน
  const members = await iam.list('/api/v1/users');
  const byEmail = new Map(
    members.map((m) => [String(m.email).toLowerCase(), m]),
  );

  const seenEmail = new Set<string>();
  for (const u of users) {
    const base = {
      ourUserId: u.id,
      username: u.username,
      email: u.email,
      roles: u.roleCodes,
    };
    if (env.skipUsernames.has(u.username)) {
      note('user', u.username, 'SKIP', 'อยู่ใน IAM_SKIP_USERNAMES');
      results.push({ ...base, iamUserId: null, action: 'SKIP' });
      continue;
    }
    if (!u.email) {
      note('user', u.username, 'SKIP', 'ไม่มี email');
      results.push({
        ...base,
        iamUserId: null,
        action: 'SKIP',
        detail: 'no email',
      });
      continue;
    }
    if (seenEmail.has(u.email)) {
      note('user', u.username, 'SKIP', `email ${u.email} ซ้ำกับคนก่อนหน้า`);
      results.push({
        ...base,
        iamUserId: null,
        action: 'SKIP',
        detail: 'duplicate email',
      });
      continue;
    }
    seenEmail.add(u.email);

    const missingRole = u.roleCodes.filter((c) => !roleIdOf.has(c));
    const wanted = u.roleCodes
      .filter((c) => roleIdOf.has(c))
      .map((c) => roleIdOf.get(c)!);
    const warn = missingRole.length
      ? `ไม่มี role ใน IAM: ${missingRole.join(', ')}`
      : undefined;

    const current = byEmail.get(u.email);
    try {
      if (!current) {
        let iamUserId: string | null = null;
        if (APPLY) {
          iamUserId = pickId(
            await iam.request('POST', '/api/v1/users', {
              email: u.email,
              name: u.name,
              roleIds: wanted,
              status: 'pending',
            }),
          );
        }
        note(
          'user',
          u.username,
          'INVITE',
          [`${wanted.length} role`, warn].filter(Boolean).join(' · '),
        );
        results.push({ ...base, iamUserId, action: 'INVITE', detail: warn });
        continue;
      }

      // คงไว้ role ที่ไม่ใช่ของแอปเรา แล้วแทน role ของเราด้วยชุดที่ควรเป็น
      const currentIds: string[] = (current.roles ?? []).map((r) =>
        String(r.id),
      );
      const keepOthers = currentIds.filter((id) => !ourRoleIds.has(id));
      const next = [...new Set([...keepOthers, ...wanted])];
      const changed = !sameSet(currentIds, next);
      if (changed && APPLY) {
        await iam.request('PATCH', `/api/v1/users/${current.id}`, {
          roleIds: next,
        });
      }
      note(
        'user',
        u.username,
        changed ? 'UPDATE' : 'OK',
        [changed ? 'roles' : '', warn].filter(Boolean).join(' · ') || undefined,
      );
      results.push({
        ...base,
        iamUserId: String(current.id),
        action: changed ? 'UPDATE' : 'OK',
        detail: warn,
      });
    } catch (e) {
      const msg =
        e instanceof IamError
          ? `HTTP ${e.status} ${JSON.stringify(e.body)}`
          : String(e);
      note('user', u.username, 'ERROR', msg);
      results.push({ ...base, iamUserId: null, action: 'ERROR', detail: msg });
    }
  }
  return results;
}

// ---------------------------------------------------------------- main

async function main(): Promise<void> {
  const env = readEnv();
  const scopes = [
    'users:read',
    'users:invite',
    'users:write',
    'roles:read',
    'roles:write',
  ];
  if (WITH_PERMISSIONS) scopes.push('resources:read', 'resources:manage');
  const iam = new Iam(env, scopes);

  console.log(
    `IAM ${env.baseUrl} · org ${env.orgSlug} · บริษัท ${env.companyCode} · ` +
      `${WITH_PERMISSIONS ? 'แบบ B' : 'แบบ A'} · ${APPLY ? 'APPLY' : 'DRY-RUN (ไม่เขียนอะไร)'}`,
  );

  const ours = await loadOurs(env);
  console.log(
    `ฐานเรา: ${ours.roles.length} role · ${ours.permissions.length} สิทธิ์ · ${ours.users.length} คน`,
  );

  // ตรวจ org ที่สร้างไว้แล้ว — token ผิด org จะตอบ 403 ตั้งแต่ตรงนี้
  const org = asObj(
    (
      await iam.request('GET', '/api/v1/organizations/me').catch((e) => {
        if (e instanceof IamError && e.status === 403) return null; // ไม่มี organization:read ก็ไปต่อได้
        throw e;
      })
    )?.data,
  );
  if (org)
    console.log(`org ใน IAM: ${org.name ?? '?'} (${org.slug ?? env.orgSlug})`);

  if (WITH_PERMISSIONS) await ensureResource(iam, env, ours.permissions);
  const roleIdOf = await ensureRoles(iam, env, ours.roles);
  const results = await ensureUsers(iam, env, ours.users, roleIdOf);

  const file = APPLY
    ? 'iam-provision-result.json'
    : 'iam-provision-dry-run.json';
  writeFileSync(
    file,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        apply: APPLY,
        mode: WITH_PERMISSIONS ? 'B' : 'A',
        org: env.orgSlug,
        roles: Object.fromEntries(roleIdOf),
        users: results,
      },
      null,
      2,
    ) + '\n',
  );

  const count = (step: string) =>
    plan
      .filter((p) => p.step === step)
      .reduce<Record<string, number>>(
        (a, p) => ({ ...a, [p.action]: (a[p.action] ?? 0) + 1 }),
        {},
      );
  console.log('\nสรุป');
  console.table({
    resource: count('resource'),
    role: count('role'),
    user: count('user'),
  });
  console.log(`เรียก API ${iam.calls} ครั้ง · บันทึก ${file}`);
  if (!APPLY) console.log('ยังไม่ได้เขียนอะไร — ตรวจแล้วรันซ้ำด้วย --apply');

  const failed = plan.filter(
    (p) => p.action === 'ERROR' || p.action === 'CONFLICT',
  ).length;
  if (failed) {
    console.error(`มี ${failed} รายการที่ไม่สำเร็จ — ดูรายละเอียดใน ${file}`);
    process.exitCode = 2;
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
