import { keyringFromEnv, s3OptionsFromEnv, storageEndpointSet } from '@request-management/share';
import { parseCompanyDbs } from '@request-management/core-service';

export default () => ({
  env: process.env.NODE_ENV ?? 'local',
  port: Number(process.env.EXTERNAL_SERVICE_PORT ?? process.env.PORT ?? 3003),
  serviceName: 'external-service',

  /**
   * Where to resolve callers. Same as core-service: this service holds no
   * identity tables and does not verify tokens — user-service does (§03).
   */
  userServiceUrl:
    process.env.USER_SERVICE_URL ?? 'http://localhost:3001/api/v1',

  /**
   * ที่ที่ขอเลขรัน — service นี้รัน `RequestsModule` ของ core ในโปรเซสตัวเอง
   * จึงเรียก `RunNumberClient` ด้วย (docs/architecture/run-number.md).
   */
  runNumberServiceUrl:
    process.env.RUN_NUMBER_SERVICE_URL ?? 'http://localhost:3004/api/v1',

  /**
   * AUTH-06: what an API key is exchanged for.
   *
   * An `rfk_` key resolves to a Keycloak client-credentials token for this
   * client, forwarded exactly as a caller-supplied token would be, so
   * user-service remains the only verifier. The realm details are duplicated
   * from user-service's `keycloak.config.ts` rather than imported, because the
   * services are deployed separately.
   */
  keycloak: {
    baseUrl: process.env.KEYCLOAK_BASE_URL ?? 'http://192.168.31.51:8180',
    realm: process.env.KEYCLOAK_REALM ?? 'enterprise-request',
  },
  integration: {
    clientId: process.env.INTEGRATION_CLIENT_ID ?? '',
    clientSecret: process.env.INTEGRATION_CLIENT_SECRET ?? '',
  },

  /**
   * Where callers outside this machine reach *this* service.
   *
   * Needed by the MCP OAuth discovery document, which has to state its own
   * address: a client is told "this resource lives at X, authorise at Y", and
   * X must be the URL *it* used, not `localhost`. Everything else answers on
   * whatever host the request arrived at and never has to name itself.
   *
   * Docker maps 3503 → 3003, so the default is the port a caller on the
   * network actually uses.
   */
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? 'http://192.168.31.52:3503',

  /**
   * `aud` ที่ token ของคนต้องมีเมื่อเรียก MCP (2025-06-18 — token ที่ออกให้ระบบอื่น
   * ใช้แทนไม่ได้). ว่าง = ไม่ตรวจ: เปิดหลังตั้ง audience mapper บน id24 แล้วเท่านั้น
   * ไม่อย่างนั้น LibreChat ใช้ไม่ได้ทันที.
   */
  mcpTokenAudience: process.env.MCP_TOKEN_AUDIENCE || undefined,

  /**
   * Company documents — the one place this port reads bytes, so a machine can
   * download what settings uploaded. Same variables as core-service (labs
   * shares one env file). Unset = no storage: the port still boots, and a
   * download answers `STORAGE_UNAVAILABLE` (`documents/document-storage.ts`).
   */
  storage:
    storageEndpointSet() || process.env.STORAGE_MODE === 'memory'
      ? {
          mode: process.env.STORAGE_MODE ?? 's3',
          s3: s3OptionsFromEnv(),
        }
      : undefined,

  /**
   * Every background timer in the imported domain, off.
   *
   * This service runs core-service's providers in its own process against the
   * same database (see `services/core-service/src/index.ts`). The domain
   * modules it needs pull in the ones that sweep on an interval —
   * `RequestsModule` imports `SlaModule`, `CrmModule` imports the ERP (SAP) and
   * workflow retry loops — and a second sweeper on the same tables is one
   * duplicate notification per late request, and one duplicate sync attempt
   * per pending job.
   *
   * Zero disables each timer; the services already read it that way for tests
   * (`sla-monitor.service.ts`). **Owning the clocks is core-service's job and
   * must stay that way** — if a timer ever has to move here, it moves, not
   * gets added.
   */
  slaSweepIntervalMs: 0,
  /** 28 ธ.ค. 2569 — reminders and the closing of finished requests run on core-service only. */
  requestFollowUpIntervalMs: 0,
  /** CD-91 — BiModule is not imported here today; zero keeps it so if it ever is. */
  martRefreshIntervalMs: 0,
  /** CD-271 — the content calendar's reminders run on core-service only. */
  macom: { contentSweepIntervalMs: 0 },
  /** CD-289 — sweeps run in core-service only. */
  smart: { connectorMode: 'off', sweepIntervalMs: 0, dialIntervalMs: 0 },
  /** CD-292 — results arrive here; nothing is dialled from this service. */
  dcallcenter: { mode: 'off' },
  /** CD-241 — SupportModule is imported since 6 Oct 2026 (`support/*`); its sweeps stay off. */
  service: {
    onCallSweepIntervalMs: 0,
    pmSweepIntervalMs: 0,
    claimSweepIntervalMs: 0,
  },
  /**
   * The post-deal modules (6 Oct 2026) import PM, Delivery, HR and e-sign's
   * domain halves, and with them their sweeps. Same rule as above: zero here,
   * the clocks are core-service's.
   */
  pm: { statusReportIntervalMs: 0, costSweepIntervalMs: 0 },
  delivery: {
    readinessIntervalMs: 0,
    retentionIntervalMs: 0,
    handoverIntervalMs: 0,
    receivableIntervalMs: 0,
  },
  hr: { mandayVarianceIntervalMs: 0 },
  esign: { sweepIntervalMs: 0 },
  // G-07 — events are queued here too; core-service sends them
  webhook: { intervalMs: 0, privateHosts: [] },
  // workflow trigger starts are sent by core-service only
  workflowTrigger: { intervalMs: 0 },
  // CD-262/263 sweeps and CD-265's text purge run in core-service only
  kb: {
    reviewIntervalMs: 0,
    ingestIntervalMs: 0,
    aiPurgeIntervalMs: 0,
    aiRetentionDays: Number(process.env.KB_AI_RETENTION_DAYS ?? 180),
    // CD-267 — articles are embedded by core-service; AI search here reads them
    embedIntervalMs: 0,
    semanticMinSimilarity: Number(
      process.env.KB_SEMANTIC_MIN_SIMILARITY ?? 0.35,
    ),
  },
  /** CD-275 — the LLM Gateway, for CD-267's AI search by meaning. */
  llm: {
    mode: process.env.LLM_MODE ?? 'mock',
    defaultChatModel: process.env.LLM_DEFAULT_CHAT_MODEL ?? 'default-chat',
    defaultEmbedModel: process.env.LLM_DEFAULT_EMBED_MODEL ?? 'default-embed',
    gateway: {
      url: process.env.LLM_GATEWAY_URL,
      apiKey: process.env.LLM_GATEWAY_API_KEY,
      timeoutMs: Number(process.env.LLM_GATEWAY_TIMEOUT_MS ?? 60000),
    },
  },
  notificationDigestIntervalMs: 0,
  /** CD-280 — idle-close and text clearing run in core-service only. */
  care: {
    sweepIntervalMs: 0,
    idleHours: Number(process.env.CARE_IDLE_HOURS ?? 24),
    retentionDays: Number(process.env.CARE_RETENTION_DAYS ?? 180),
    /** CD-281 — AI CARE answers from the knowledge base itself; off = the connector's own AI does. */
    autoReply: (process.env.CARE_AUTO_REPLY ?? 'on') !== 'off',
    /** CD-281 — the web app, for Customer Portal links to the articles cited. */
    publicWebUrl: process.env.PUBLIC_WEB_URL,
    /** CD-282 — words that make an AI CARE case critical / high / low ("a,b,c"). */
    severityCritical: process.env.CARE_SEVERITY_CRITICAL,
    severityHigh: process.env.CARE_SEVERITY_HIGH,
    severityLow: process.env.CARE_SEVERITY_LOW,
    /** CD-283 — words that hand a conversation to a person ("a,b,c"; unset = standard). */
    handoverWords: process.env.CARE_HANDOVER_WORDS,
    displeasedWords: process.env.CARE_DISPLEASED_WORDS,
    /** CD-283 — questions in a row AI CARE could not answer before a person (0 = off). */
    handoverUnanswered: process.env.CARE_HANDOVER_UNANSWERED,
    /** CD-283 — minutes before the team is told again that a customer still waits. */
    handoverRemindMinutes: Number(
      process.env.CARE_HANDOVER_REMIND_MINUTES ?? 30,
    ),
  },
  /** CD-90 — likewise: the lake is fed by core-service only. */
  lake: { databaseUrl: '', extractIntervalMs: 0, sapIntervalMs: 0 },
  /** CD-78 — Reserve-phone (the phone number inventory); only `mock` exists yet. */
  reservePhone: {
    mode: process.env.RESERVE_PHONE_MODE ?? 'mock',
    /** How long a new hold lasts, and the longest one may be set or extended to. */
    holdDays: Number(process.env.RESERVE_PHONE_HOLD_DAYS ?? 14),
    maxHoldDays: Number(process.env.RESERVE_PHONE_MAX_HOLD_DAYS ?? 60),
  },
  /**
   * CD-51 — Microsoft Teams notifications (a bot's 1:1 chat per person).
   * off (default) = no Teams channel · mock = log only · botframework = real.
   */
  /**
   * CD-278 — the web app's address, for the source link on every MCP answer
   * (`<PUBLIC_WEB_URL>/pages/opportunities/<id>`). Unset = paths only.
   */
  publicWebUrl: process.env.PUBLIC_WEB_URL,
  /**
   * งานขายอัตโนมัติ (5 พ.ย. 2569) — อีเมลจาก mailbox ของบริษัทผ่าน Microsoft Graph.
   * off (ค่าตั้งต้น) = ส่งไม่ได้ · mock = ไม่ออกนอกเครื่อง (จำลองคำตอบได้จากหน้า admin)
   * · graph = ของจริง: App ใน Entra ID (Mail.Send + Mail.ReadWrite แบบ Application,
   * admin consent, Application Access Policy จำกัดเฉพาะ mailbox นี้).
   * MAIL_MAILBOX = shared mailbox (ระหว่างรอ IT ใช้ mailbox ของผู้พัฒนาได้).
   */
  /** The key stored secrets (a company's mailbox) are encrypted with — same as core. */
  projectConfig: {
    secret: keyringFromEnv(process.env),
  },
  mail: {
    mode: process.env.MAIL_MODE ?? 'off',
    mailbox: process.env.MAIL_MAILBOX ?? '',
    /** ชื่อผู้ส่งที่ลูกค้าเห็น; ว่าง = ชื่อของ mailbox. */
    senderName: process.env.MAIL_SENDER_NAME ?? '',
    graph: {
      tenantId: process.env.MAIL_GRAPH_TENANT_ID,
      clientId: process.env.MAIL_GRAPH_CLIENT_ID,
      clientSecret: process.env.MAIL_GRAPH_CLIENT_SECRET,
    },
    /** อ่าน inbox หาคำตอบทุกกี่ ms; 0 = ปิด. */
    pollIntervalMs: 0,
    /** ตอนเริ่ม ย้อนดู inbox กี่ชั่วโมง. */
    pollLookbackHours: Number(process.env.MAIL_POLL_LOOKBACK_HOURS ?? 24),
  },
  notifications: {
    /** Same values as core-service: this process raises notifications too. */
    smtp: {
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT ?? 587),
      secure: process.env.SMTP_SECURE === 'true',
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
      from: process.env.SMTP_FROM,
      tlsServername: process.env.SMTP_TLS_SERVERNAME,
      helo: process.env.SMTP_HELO,
    },
  },
  teams: {
    mode: process.env.TEAMS_MODE ?? 'off',
    bot: {
      tenantId: process.env.TEAMS_TENANT_ID,
      appId: process.env.TEAMS_BOT_APP_ID,
      appPassword: process.env.TEAMS_BOT_APP_PASSWORD,
      serviceUrl:
        process.env.TEAMS_SERVICE_URL ??
        'https://smba.trafficmanager.net/apac/',
    },
    /** The card's "open" button: `<PUBLIC_WEB_URL>/pages/notifications`. */
    publicWebUrl: process.env.PUBLIC_WEB_URL,
    /** How often queued messages are sent (ms); 0 = off. */
    deliveryIntervalMs: 0,
  },
  erp: {
    mode: process.env.ERP_MODE ?? 'mock',
    /**
     * ERP_MODE=sapb1 — SAP Business One Service Layer (on-premise).
     * ERP_B1_COMPANY_DBS maps `companies.code` to a CompanyDB:
     * `OSD=SBO_OSD,LEXTECH=SBO_LEX`. A self-signed Service Layer certificate
     * is trusted through ERP_B1_CA_FILE; ERP_B1_TLS_INSECURE is the last resort.
     */
    b1: {
      baseUrl: process.env.ERP_B1_BASE_URL ?? '',
      username: process.env.ERP_B1_USERNAME ?? '',
      password: process.env.ERP_B1_PASSWORD ?? '',
      companyDbs: parseCompanyDbs(process.env.ERP_B1_COMPANY_DBS),
      serviceItemCode: process.env.ERP_B1_SERVICE_ITEM || undefined,
      warehouseCode: process.env.ERP_B1_WAREHOUSE || undefined,
      vatGroup: process.env.ERP_B1_VAT_GROUP || undefined,
      caFile: process.env.ERP_B1_CA_FILE || undefined,
      tlsInsecure: process.env.ERP_B1_TLS_INSECURE === 'true',
      timeoutMs: Number(process.env.ERP_B1_TIMEOUT_MS ?? 30000),
    },
    retryIntervalMs: 0,
    refreshIntervalMs: 0,
    itemsRefreshIntervalMs: 0,
    vendorCostsRefreshIntervalMs: 0,
  },
  workflow: {
    mode: process.env.WORKFLOW_MODE ?? 'mock',
    baseUrl: process.env.WORKFLOW_BASE_URL ?? '',
    channelId: process.env.WORKFLOW_CHANNEL_ID ?? '',
    channelKey: process.env.WORKFLOW_CHANNEL_KEY ?? '',
    organizationId: process.env.WORKFLOW_ORGANIZATION_ID ?? 'osd-company',
    workspaceId: process.env.WORKFLOW_WORKSPACE_ID ?? 'default',
    retryIntervalMs: 0,
  },
  /** CD-65 ดีลเงียบ — the sweep is core-service's, like every clock above. */
  crm: {
    /** CD-162 — expiry reminders for contracts without a renewal deal (ms); 0 = off. */
    contractExpiryIntervalMs: 0,
    obligationIntervalMs: 0,
    /** CD-78 — expire/release number holds, warn owners (ms); 0 = off. */
    phoneReservationIntervalMs: 0,
    staleSweepIntervalMs: 0,
    // CD-61 — the KYC expiry sweep is core-service's too.
    kycExpiryIntervalMs: 0,
    // CD-70 — renewals are core-service's too.
    contractRenewalIntervalMs: 0,
    // CD-53 — overdue-invoice reminders too.
    invoiceOverdueIntervalMs: 0,
    // CD-86 — account review reminders too.
    accountReviewIntervalMs: 0,
  },
  pdpa: {
    mode: process.env.PDPA_MODE ?? 'mock',
    baseUrl: process.env.PDPA_BASE_URL ?? '',
    apiKey: process.env.PDPA_API_KEY ?? '',
  },
});
