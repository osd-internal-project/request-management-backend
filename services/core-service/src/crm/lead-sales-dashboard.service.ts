import { Injectable } from '@nestjs/common';
import {
  AppError,
  salesAccessSubject,
  visibleLeadsWhere,
} from '@request-management/share';
import type { Principal } from '@request-management/share';
import { CompanyMemberRepository } from '../access/company-member.repository';
import { LeadSalesDashboardQueryDto } from './dto/sales.dto';
import { LeadStatusService } from './lead-status.service';
import { LeadActivityRepository, LeadRepository } from './sales.repositories';
import { resolvePeriod } from './sales-report.service';
import type { SalesReportPeriod } from './sales-report.service';

/*
  แดชบอร์ดงานขายบน Lead — สี่หน้า (ผู้บริหาร, Sales Overview, Follow-up &
  Action Center, Weekly Summary) ที่อ่านจาก `leads` + `lead_activities` อย่างเดียว.
  ยกมาจากแดชบอร์ดของ OSD Service-D (docs/dashboards.md ของ repo นั้น) โดยแปลง
  สามเรื่องให้ตรงกับข้อมูลของ CTD:

    - **ขั้นของ Lead** มาจาก `lead_statuses` ของบริษัท (kind + รหัส) ไม่ใช่ชื่อ
    - **กิจกรรม** ไม่มีคอลัมน์สถานะ: `completedAt` = ทำแล้ว, มี `dueAt` แต่ยังไม่
      ทำ = นัดไว้ และเลยวัน (ตามเวลาไทย) = เกินกำหนด. ไม่มี "กำลังทำ"/"ยกเลิก"
    - **การเข้าพบ** = กิจกรรมชนิด `meeting` หรือ `visit`

  การ "ติดต่อ" นับจากกิจกรรมที่ทำแล้ว (`completedAt`) — นัดที่เพิ่งลงไว้ยังไม่
  ถือว่าได้ติดต่อลูกค้า ตรงกับ `last_contact_at` ของหน้ารายการ Lead.

  ตัวเลขทุกตัวคำนวณครั้งเดียวใน `build()`; method สาธารณะเป็นแค่การตัดส่วนที่
  หน้านั้นใช้ — เพิ่มตัวเลขใหม่ให้เพิ่มใน `build()` ที่เดียว.
*/

/** ขั้นกลางที่สถานะ Lead (ซึ่งผู้ดูแลตั้งเองได้) ถูกจัดเข้า. */
export type LeadStage =
  | 'new'
  | 'contacted'
  | 'qualified'
  | 'proposal'
  | 'negotiation'
  | 'won'
  | 'lost'
  | 'other';

/**
 * สถานะ → ขั้น. ชนิด (`kind`) ตัดสินปลายทางก่อน: `won` คือชนะ, `lost` คือแพ้
 * ยกเว้นรหัสกลุ่ม disqualified ซึ่งไม่ใช่การแพ้ดีล. ขั้นที่ยังเปิดดูจากรหัส —
 * รหัสที่ไม่รู้จัก (เช่น `cannot_contact`) เป็น `other`: นับในยอดรวมและกราฟ
 * สถานะ แต่ไม่ใช่ Active / Won / Lost.
 */
export function leadStageOf(
  code: string | null | undefined,
  kind?: 'open' | 'won' | 'lost' | null,
): LeadStage {
  const s = (code ?? '').trim().toLowerCase();
  if (s.includes('disqualif')) return 'other';
  if (kind === 'won') return 'won';
  if (kind === 'lost') return 'lost';
  if (!kind) {
    if (s.includes('won') || s === 'converted') return 'won';
    if (s.includes('lost')) return 'lost';
  }
  if (s.includes('negotiat')) return 'negotiation';
  if (s.includes('proposal')) return 'proposal';
  if (s.startsWith('qualified')) return 'qualified';
  if (s.startsWith('contacted')) return 'contacted';
  if (s === 'new') return 'new';
  return 'other';
}

/** โอกาสปิด (%) ต่อขั้น — ใช้กับ "โอกาสปิด" และมูลค่าถ่วงน้ำหนัก. */
export const STAGE_PROBABILITY: Record<LeadStage, number> = {
  new: 10,
  contacted: 20,
  qualified: 40,
  proposal: 60,
  negotiation: 80,
  won: 100,
  lost: 0,
  other: 0,
};

const ACTIVE_STAGES: LeadStage[] = [
  'contacted',
  'qualified',
  'proposal',
  'negotiation',
];
const PIPELINE_STAGES: LeadStage[] = ['proposal', 'negotiation'];
const OPPORTUNITY_STAGES: LeadStage[] = [
  'qualified',
  'proposal',
  'negotiation',
  'won',
];

/** ลูกค้า Active ที่ไม่มีการติดต่อเกินจำนวนวันนี้ = ต้องติดตามด่วน. */
export const FOLLOW_UP_DAYS = 14;
/** รหัสแหล่งที่มาของ Lead จากงานอีเวนต์ (`campaign-events.service.ts`). */
const EVENT_SOURCE = 'event';
/** `owner_id` ของ Lead กองกลาง (ยังไม่มีเจ้าของ). */
export const UNASSIGNED = 'unassigned';
const WEEKS = 16;
const DAY_MS = 86_400_000;
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const NOTES_PREVIEW_CHARS = 300;
/** ช่วงมองย้อน/มองไปข้างหน้า (วัน) ของสรุปการเข้าพบ. */
export const VISIT_WINDOWS = [7, 15, 30, 60] as const;
const MAX_VISIT_WINDOW = VISIT_WINDOWS[VISIT_WINDOWS.length - 1];
const LATEST_ACTIVITY_LIMIT = 30;
const MAX_PERIOD_ROWS = 2000;
const MEETING_TYPES = ['meeting', 'visit'];

export type ActivityStatus = 'pending' | 'completed' | 'overdue';

/** 00:00 เวลาไทยของวันที่ `now` อยู่. */
function startOfBangkokDay(now: Date): number {
  const shifted = now.getTime() + BANGKOK_OFFSET_MS;
  return shifted - (shifted % DAY_MS) - BANGKOK_OFFSET_MS;
}

/** วันจันทร์ (เวลาไทย) ของ 16 สัปดาห์ล่าสุด เก่าสุดก่อน — `YYYY-MM-DD`. */
export function weekStarts(now: Date): string[] {
  const dayStart = startOfBangkokDay(now) + BANGKOK_OFFSET_MS;
  const weekday = new Date(dayStart).getUTCDay();
  const monday = dayStart - ((weekday + 6) % 7) * DAY_MS;
  return Array.from({ length: WEEKS }, (_, index) =>
    new Date(monday - (WEEKS - 1 - index) * 7 * DAY_MS)
      .toISOString()
      .slice(0, 10),
  );
}

/**
 * สถานะที่แสดงของกิจกรรม: ทำแล้ว = `completed`; ยังไม่ทำและวันนัดอยู่ก่อนวันนี้
 * (เวลาไทย) = `overdue` — ไม่ได้เก็บ คำนวณทุกครั้ง; ที่เหลือ = `pending`.
 */
export function effectiveActivityStatus(
  activity: { completedAt: Date | null; dueAt: Date | null },
  now: Date,
): ActivityStatus {
  if (activity.completedAt) return 'completed';
  // แถวที่ไม่มีทั้งวันนัดและเวลาทำเสร็จ คือบันทึกของสิ่งที่ทำไปแล้ว
  if (!activity.dueAt) return 'completed';
  if (activity.dueAt.getTime() < startOfBangkokDay(now)) return 'overdue';
  return 'pending';
}

/**
 * ช่วงรายงาน (`from`/`to` เป็นวันตามเวลาไทย นับรวมสองปลาย). ไม่ส่งทั้งคู่ = null;
 * ส่งมาข้างเดียวไม่รับ เพราะหน้าจอจะได้ช่วงที่ตัวเองไม่ได้เลือก.
 */
export function parseReportingPeriod(
  from: string | undefined,
  to: string | undefined,
  now: Date,
): SalesReportPeriod | null {
  if (!from && !to) return null;
  if (!from || !to) {
    throw new AppError('VALIDATION_FAILED', 'ต้องระบุทั้ง from และ to', [
      { field: from ? 'to' : 'from', reason: 'required' },
    ]);
  }
  return resolvePeriod({ from, to }, now);
}

function previewNotes(notes: string | null): string | null {
  if (!notes) return null;
  const chars = Array.from(notes);
  return chars.length > NOTES_PREVIEW_CHARS
    ? `${chars.slice(0, NOTES_PREVIEW_CHARS).join('')}…`
    : notes;
}

interface LeadRow {
  id: string;
  leadCode: string | null;
  name: string;
  status: string;
  sourceCode: string | null;
  ownerUserId: string | null;
  createdAt: Date;
  projectRevenue: unknown;
  convertedOpportunity: { amount: unknown } | null;
}

interface ActivityRow {
  id: string;
  leadId: string;
  type: string;
  subject: string;
  outcome: string | null;
  dueAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
}

interface Lead {
  id: string;
  leadCode: string | null;
  name: string;
  status: string;
  stage: LeadStage;
  source: string;
  ownerId: string;
  ownerName: string | null;
  value: number;
  activityTotal: number;
  activity30: number;
  activityPrev30: number;
  meetings: number;
  meetings30: number;
  lastActivityAt: Date | null;
  /** กิจกรรมล่าสุดที่ทำแล้ว หรือวันที่รับ Lead ถ้ายังไม่เคยติดต่อ. */
  lastContactAt: Date;
  daysSinceContact: number;
  lastSubject: string | null;
  lastNotes: string | null;
  nextAction: string | null;
  nextActionAt: Date | null;
}

/** กิจกรรมหนึ่งรายการ วางเทียบกับ "ตอนนี้" พร้อมสถานะที่แสดง. */
interface TrackedActivity {
  id: string;
  lead: Lead;
  type: string;
  isMeeting: boolean;
  subject: string;
  outcome: string | null;
  status: ActivityStatus;
  /** วันนัด (`dueAt`) ถ้ามี ไม่มีก็เวลาที่ลงบันทึก. */
  at: Date;
  loggedAt: Date;
  /** ms จากตอนนี้ — ลบ = ผ่านมาแล้ว, บวก = ข้างหน้า. */
  offsetMs: number;
}

const ACTIVITY_SELECT = {
  id: true,
  leadId: true,
  type: true,
  subject: true,
  outcome: true,
  dueAt: true,
  completedAt: true,
  createdAt: true,
} as const;

@Injectable()
export class LeadSalesDashboardService {
  constructor(
    private readonly leads: LeadRepository,
    private readonly activities: LeadActivityRepository,
    private readonly leadStatuses: LeadStatusService,
    private readonly members: CompanyMemberRepository,
  ) {}

  /** Sales Overview — ตัวเลขทั้งหมด ไม่รวมรายการทำงาน (อยู่หน้า Follow-up). */
  async overview(
    query: LeadSalesDashboardQueryDto,
    actor: Principal,
    now: Date = new Date(),
  ) {
    const all = await this.build(actor, query.owner_id, null, now);
    return {
      as_of: all.as_of,
      follow_up_days: all.follow_up_days,
      owner_id: all.owner_id,
      owners: all.owners,
      statuses: all.statuses,
      kpis: all.kpis,
      weekly_activity: all.weekly_activity,
      visits: all.visits,
      performance: all.performance,
      status_counts: all.status_counts,
      event_leads: all.event_leads,
      pipeline: all.pipeline,
    };
  }

  /** หน้าผู้บริหาร — ฉบับย่อของ Sales Overview: ไม่มีรายคน การเข้าพบ และตาราง pipeline. */
  async executive(
    query: LeadSalesDashboardQueryDto,
    actor: Principal,
    now: Date = new Date(),
  ) {
    const all = await this.build(actor, query.owner_id, null, now);
    return {
      as_of: all.as_of,
      follow_up_days: all.follow_up_days,
      owner_id: all.owner_id,
      owners: all.owners,
      statuses: all.statuses,
      kpis: all.kpis,
      weekly_activity: all.weekly_activity,
      status_counts: all.status_counts,
      event_leads: all.event_leads,
    };
  }

  /** Follow-up & Action Center — เฉพาะรายการทำงาน ตามช่วงรายงาน (ถ้าส่งมา). */
  async followUp(
    query: LeadSalesDashboardQueryDto,
    actor: Principal,
    now: Date = new Date(),
  ) {
    const period = parseReportingPeriod(query.from, query.to, now);
    const all = await this.build(actor, query.owner_id, period, now);
    return {
      as_of: all.as_of,
      follow_up_days: all.follow_up_days,
      owner_id: all.owner_id,
      owners: all.owners,
      statuses: all.statuses,
      period: all.period,
      overdue_activities_total: all.overdue_activities_total,
      activity_tracker: all.activity_tracker,
      latest_activities: all.latest_activities,
      follow_ups: all.follow_ups,
    };
  }

  /** Weekly Summary — เฉพาะกิจกรรมในช่วง ให้หน้าจอแยกนัดหมายที่จะถึง/เข้าพบแล้ว. */
  async weeklySummary(
    query: LeadSalesDashboardQueryDto,
    actor: Principal,
    now: Date = new Date(),
  ) {
    const period = parseReportingPeriod(query.from, query.to, now);
    const all = await this.build(actor, query.owner_id, period, now);
    return {
      as_of: all.as_of,
      owner_id: all.owner_id,
      owners: all.owners,
      statuses: all.statuses,
      period: all.period,
      activity_tracker: all.activity_tracker,
    };
  }

  private async build(
    actor: Principal,
    ownerId: string | undefined,
    period: SalesReportPeriod | null,
    now: Date,
  ) {
    // ขอบเขตชุดเดียวกับหน้ารายการ Lead (SCOPE-02) — ตัวกรองเจ้าของแคบลงได้
    // อย่างเดียว ไม่มีทางกว้างขึ้น.
    const scope = visibleLeadsWhere(salesAccessSubject(actor));
    const [statuses, rows] = await Promise.all([
      this.leadStatuses.listAll(actor.activeCompanyId),
      this.leads.findMany({
        where: scope,
        select: {
          id: true,
          leadCode: true,
          name: true,
          status: true,
          sourceCode: true,
          ownerUserId: true,
          createdAt: true,
          projectRevenue: true,
          convertedOpportunity: { select: { amount: true } },
        },
      }) as unknown as Promise<LeadRow[]>,
    ]);
    const leadIds = rows.map((row) => row.id);
    const weeks = weekStarts(now);
    const weeksFrom = new Date(
      Date.parse(`${weeks[0]}T00:00:00Z`) - BANGKOK_OFFSET_MS,
    );
    // companyId ซ้ำกับของ `scope` โดยตั้งใจ — ตรึงบริษัทที่ตารางกิจกรรมเองด้วย (SCOPE-03)
    const inScope = { companyId: actor.activeCompanyId, lead: scope };
    // กิจกรรมถูกลงวันที่ด้วยวันนัด ไม่มีก็เวลาที่ลงบันทึก.
    const datedWithin = (start: Date, end: Date) => ({
      OR: [
        { dueAt: { gte: start, lt: end } },
        { dueAt: null, createdAt: { gte: start, lt: end } },
      ],
    });
    const findActivities = (args: object) =>
      this.activities.findMany({
        select: ACTIVITY_SELECT,
        ...args,
      }) as Promise<ActivityRow[]>;

    const [
      rollups,
      weeklyRows,
      windowRows,
      latestRows,
      periodRows,
      overdueRows,
      nameOf,
    ] = await Promise.all([
      this.activities.rollupByLead(leadIds, now),
      this.activities.weeklyDone(leadIds, weeksFrom),
      // ทุกอย่างในช่วงยาวสุดไปข้างหน้า และสองเท่าย้อนหลัง (เทียบกับช่วงก่อน).
      findActivities({
        where: {
          ...inScope,
          ...datedWithin(
            new Date(now.getTime() - MAX_VISIT_WINDOW * 2 * DAY_MS),
            new Date(now.getTime() + MAX_VISIT_WINDOW * DAY_MS),
          ),
        },
      }),
      findActivities(
        period
          ? {
              where: {
                ...inScope,
                createdAt: { gte: period.start, lt: period.end },
              },
              orderBy: { createdAt: 'desc' },
              take: MAX_PERIOD_ROWS,
            }
          : {
              where: inScope,
              orderBy: { createdAt: 'desc' },
              take: LATEST_ACTIVITY_LIMIT,
            },
      ),
      period
        ? findActivities({
            where: { ...inScope, ...datedWithin(period.start, period.end) },
            orderBy: { createdAt: 'desc' },
            take: MAX_PERIOD_ROWS,
          })
        : Promise.resolve(null),
      // นัดที่ยังไม่ทำและเลยวันแล้ว ทุกช่วงเวลา — ช่วงรายงานแคบ ๆ ซ่อนงานค้างเก่าไม่ได้.
      this.activities.findMany({
        where: {
          ...inScope,
          completedAt: null,
          dueAt: { lt: new Date(startOfBangkokDay(now)) },
        },
        select: { leadId: true },
      }) as Promise<{ leadId: string }[]>,
      this.displayNames(rows.map((row) => row.ownerUserId)),
    ]);

    const statusOf = new Map(statuses.map((status) => [status.code, status]));
    const rollupOf = new Map(rollups.map((rollup) => [rollup.leadId, rollup]));
    const allLeads: Lead[] = rows.map((row) => {
      const rollup = rollupOf.get(row.id);
      const lastActivityAt = rollup?.lastAt ?? null;
      const lastContactAt = lastActivityAt ?? row.createdAt;
      const amount = row.convertedOpportunity?.amount ?? row.projectRevenue;
      return {
        id: row.id,
        leadCode: row.leadCode,
        name: row.name,
        status: row.status,
        stage: leadStageOf(row.status, statusOf.get(row.status)?.kind),
        source: (row.sourceCode ?? '').trim().toLowerCase(),
        ownerId: row.ownerUserId ?? UNASSIGNED,
        ownerName: row.ownerUserId
          ? (nameOf.get(row.ownerUserId) ?? row.ownerUserId)
          : null,
        value: amount === null || amount === undefined ? 0 : Number(amount),
        activityTotal: rollup?.total ?? 0,
        activity30: rollup?.last30 ?? 0,
        activityPrev30: rollup?.prev30 ?? 0,
        meetings: rollup?.meetings ?? 0,
        meetings30: rollup?.meetings30 ?? 0,
        lastActivityAt,
        lastContactAt,
        daysSinceContact: Math.max(
          0,
          Math.floor((now.getTime() - lastContactAt.getTime()) / DAY_MS),
        ),
        lastSubject: rollup?.lastSubject ?? null,
        lastNotes: previewNotes(rollup?.lastDetail ?? null),
        nextAction: rollup?.nextSubject ?? null,
        nextActionAt: rollup?.nextDueAt ?? null,
      };
    });

    const owners = this.owners(allLeads);
    const selectedOwner =
      ownerId && owners.some((owner) => owner.id === ownerId) ? ownerId : null;
    const leads = selectedOwner
      ? allLeads.filter((lead) => lead.ownerId === selectedOwner)
      : allLeads;

    const leadById = new Map(allLeads.map((lead) => [lead.id, lead]));
    const tracked = this.track(windowRows, leadById, now);
    const latest = this.track(latestRows, leadById, now);
    const inPeriod = periodRows ? this.track(periodRows, leadById, now) : null;
    const forOwner = (list: TrackedActivity[]) =>
      selectedOwner
        ? list.filter((activity) => activity.lead.ownerId === selectedOwner)
        : list;

    const active = leads.filter((lead) => ACTIVE_STAGES.includes(lead.stage));
    const pipelineLeads = leads.filter((lead) =>
      PIPELINE_STAGES.includes(lead.stage),
    );
    const followUps = active
      .filter((lead) => lead.daysSinceContact > FOLLOW_UP_DAYS)
      .sort((a, b) => b.daysSinceContact - a.daysSinceContact);
    const eventLeads = leads.filter((lead) => lead.source === EVENT_SOURCE);
    const eventOpps = eventLeads.filter((lead) =>
      OPPORTUNITY_STAGES.includes(lead.stage),
    );

    const sum = (list: Lead[], pick: (lead: Lead) => number) =>
      list.reduce((total, lead) => total + pick(lead), 0);
    const activity30 = sum(leads, (lead) => lead.activity30);
    const activityPrev30 = sum(leads, (lead) => lead.activityPrev30);
    const won = leads.filter((lead) => lead.stage === 'won').length;
    const lost = leads.filter((lead) => lead.stage === 'lost').length;
    const pct = (part: number, whole: number) =>
      whole > 0 ? Math.round((part / whole) * 100) : null;

    return {
      as_of: now.toISOString(),
      follow_up_days: FOLLOW_UP_DAYS,
      period: period ? { from: period.from, to: period.to } : null,
      overdue_activities_total: overdueRows.filter((row) => {
        const lead = leadById.get(row.leadId);
        return !!lead && (!selectedOwner || lead.ownerId === selectedOwner);
      }).length,
      owner_id: selectedOwner,
      owners,
      // หน้าจอแสดงชื่อและสีของสถานะจากชุดที่ผู้ดูแลตั้ง ไม่เขียนตายตัว.
      statuses: statuses.map((status) => ({
        code: status.code,
        name: status.nameTh,
        color: status.color,
        kind: status.kind,
      })),
      kpis: {
        activity_30: activity30,
        activity_prev_30: activityPrev30,
        activity_change_pct:
          activityPrev30 > 0
            ? Math.round(((activity30 - activityPrev30) / activityPrev30) * 100)
            : null,
        meetings_30: sum(leads, (lead) => lead.meetings30),
        total_leads: leads.length,
        active_customers: active.length,
        pipeline_count: pipelineLeads.length,
        pipeline_value: sum(pipelineLeads, (lead) => lead.value),
        pipeline_weighted: Math.round(
          sum(
            pipelineLeads,
            (lead) => (lead.value * STAGE_PROBABILITY[lead.stage]) / 100,
          ),
        ),
        won,
        lost,
        win_rate: pct(won, won + lost),
        urgent_follow_up: followUps.length,
        never_contacted_new: leads.filter(
          (lead) => lead.stage === 'new' && lead.activityTotal === 0,
        ).length,
        event_leads: eventLeads.length,
        event_opportunities: eventOpps.length,
        event_conversion: pct(eventOpps.length, eventLeads.length),
      },
      weekly_activity: this.weeklyActivity(
        weeks,
        weeklyRows,
        leadById,
        selectedOwner,
      ),
      visits: this.visits(allLeads, selectedOwner, tracked),
      // มีช่วงรายงาน: กิจกรรมที่ลงวันที่ในช่วง และที่บันทึกในช่วง. ไม่มี: ทุกอย่าง
      // ในช่วงยาวสุดรอบวันนี้ และรายการที่บันทึกล่าสุด.
      activity_tracker: forOwner(
        inPeriod ??
          tracked.filter(
            (activity) =>
              Math.abs(activity.offsetMs) <= MAX_VISIT_WINDOW * DAY_MS,
          ),
      )
        .sort((a, b) => b.at.getTime() - a.at.getTime())
        .map((activity) => this.activityItem(activity)),
      latest_activities: forOwner(latest)
        .sort((a, b) => b.loggedAt.getTime() - a.loggedAt.getTime())
        .map((activity) => this.activityItem(activity)),
      // เทียบรายคนครอบคลุมทุกคนในขอบเขตเสมอ ไม่ขึ้นกับตัวกรองเจ้าของ.
      performance: this.performance(allLeads),
      status_counts: this.statusCounts(leads),
      event_leads: [...eventLeads]
        .sort(
          (a, b) =>
            STAGE_PROBABILITY[b.stage] - STAGE_PROBABILITY[a.stage] ||
            b.activityTotal - a.activityTotal,
        )
        .map((lead) => ({
          id: lead.id,
          lead_code: lead.leadCode,
          name: lead.name,
          status: lead.status,
          activity_count: lead.activityTotal,
          probability: STAGE_PROBABILITY[lead.stage],
        })),
      pipeline: [...active]
        .sort(
          (a, b) =>
            STAGE_PROBABILITY[b.stage] - STAGE_PROBABILITY[a.stage] ||
            b.lastContactAt.getTime() - a.lastContactAt.getTime(),
        )
        .map((lead) => ({
          id: lead.id,
          lead_code: lead.leadCode,
          name: lead.name,
          owner_name: lead.ownerName,
          status: lead.status,
          probability: STAGE_PROBABILITY[lead.stage],
          value: lead.value,
          activity_count: lead.activityTotal,
          last_activity_at: lead.lastActivityAt?.toISOString() ?? null,
          days_since_contact: lead.daysSinceContact,
          next_action: lead.nextAction,
          next_action_at: lead.nextActionAt?.toISOString() ?? null,
          last_subject: lead.lastSubject,
        })),
      follow_ups: followUps.map((lead) => ({
        id: lead.id,
        lead_code: lead.leadCode,
        name: lead.name,
        owner_name: lead.ownerName,
        status: lead.status,
        days_since_contact: lead.daysSinceContact,
        last_activity_at: lead.lastActivityAt?.toISOString() ?? null,
        last_subject: lead.lastSubject,
        last_notes: lead.lastNotes,
        next_action: lead.nextAction,
        next_action_at: lead.nextActionAt?.toISOString() ?? null,
      })),
    };
  }

  private weeklyActivity(
    weeks: string[],
    rows: { week: string; type: string; leadId: string; count: number }[],
    leadById: Map<string, Lead>,
    ownerId: string | null,
  ) {
    const buckets = new Map(
      weeks.map((week) => [
        week,
        { week_start: week, call: 0, meeting: 0, email: 0, other: 0, total: 0 },
      ]),
    );
    for (const row of rows) {
      const lead = leadById.get(row.leadId);
      if (!lead || (ownerId && lead.ownerId !== ownerId)) continue;
      const bucket = buckets.get(row.week);
      if (!bucket) continue;
      if (row.type === 'call') bucket.call += row.count;
      else if (MEETING_TYPES.includes(row.type)) bucket.meeting += row.count;
      else if (row.type === 'email') bucket.email += row.count;
      else bucket.other += row.count;
      bucket.total += row.count;
    }
    return [...buckets.values()];
  }

  private track(
    rows: ActivityRow[],
    leadById: Map<string, Lead>,
    now: Date,
  ): TrackedActivity[] {
    const out: TrackedActivity[] = [];
    for (const row of rows) {
      const lead = leadById.get(row.leadId);
      if (!lead) continue;
      const at = row.dueAt ?? row.createdAt;
      out.push({
        id: row.id,
        lead,
        type: row.type,
        isMeeting: MEETING_TYPES.includes(row.type),
        subject: row.subject,
        outcome: row.outcome,
        status: effectiveActivityStatus(row, now),
        at,
        loggedAt: row.createdAt,
        offsetMs: at.getTime() - now.getTime(),
      });
    }
    return out;
  }

  /** ช่วงที่แคบที่สุดที่กิจกรรมตกอยู่ — หน้าจอกรองตามช่วงได้โดยไม่ต้องคิดวันเอง. */
  private windowOf(offsetMs: number): number {
    return (
      VISIT_WINDOWS.find((days) => Math.abs(offsetMs) <= days * DAY_MS) ??
      MAX_VISIT_WINDOW
    );
  }

  private activityItem(activity: TrackedActivity) {
    return {
      id: activity.id,
      lead_id: activity.lead.id,
      lead_code: activity.lead.leadCode,
      lead_name: activity.lead.name,
      owner_id: activity.lead.ownerId,
      owner_name: activity.lead.ownerName,
      lead_status: activity.lead.status,
      type: activity.type,
      subject: activity.subject,
      outcome: activity.outcome,
      status: activity.status,
      date: activity.at.toISOString(),
      logged_at: activity.loggedAt.toISOString(),
      window: this.windowOf(activity.offsetMs),
    };
  }

  /**
   * สรุปการเข้าพบต่อช่วง (7/15/30/60 วัน). เข้าพบแล้ว = นัดที่ทำเสร็จ มองย้อนหลัง
   * เทียบกับช่วงยาวเท่ากันก่อนหน้า; นัดไว้ = ยังไม่ทำ มองไปข้างหน้า. นัดที่เกิน
   * กำหนดไม่นับทั้งสองฝั่ง — ไปโผล่ใน Activity Tracker. `periods` กับสองรายการ
   * ตามตัวกรองเจ้าของ; `by_owner` ครอบคลุมทุกคนในขอบเขตเสมอ.
   */
  private visits(
    allLeads: Lead[],
    selectedOwner: string | null,
    tracked: TrackedActivity[],
  ) {
    const meetings = tracked.filter((activity) => activity.isMeeting);
    const isDone = (visit: TrackedActivity) =>
      visit.status === 'completed' && visit.offsetMs <= 0;
    const isBooked = (visit: TrackedActivity) => visit.status === 'pending';

    const summarise = (visits: TrackedActivity[], leads: Lead[]) => {
      const active = leads.filter((lead) => ACTIVE_STAGES.includes(lead.stage));
      return VISIT_WINDOWS.map((days) => {
        const span = days * DAY_MS;
        const done = visits.filter(
          (visit) => isDone(visit) && visit.offsetMs > -span,
        );
        const prevDone = visits.filter(
          (visit) =>
            isDone(visit) &&
            visit.offsetMs <= -span &&
            visit.offsetMs > -2 * span,
        ).length;
        const visited = new Set(done.map((visit) => visit.lead.id));
        return {
          days,
          done: done.length,
          customers: visited.size,
          prev_done: prevDone,
          change_pct:
            prevDone > 0
              ? Math.round(((done.length - prevDone) / prevDone) * 100)
              : null,
          upcoming: visits.filter(
            (visit) => isBooked(visit) && visit.offsetMs <= span,
          ).length,
          active_no_visit: active.filter((lead) => !visited.has(lead.id))
            .length,
        };
      });
    };

    const mine = (ownerId: string) => ({
      visits: meetings.filter((visit) => visit.lead.ownerId === ownerId),
      leads: allLeads.filter((lead) => lead.ownerId === ownerId),
    });
    const selected = selectedOwner
      ? mine(selectedOwner)
      : { visits: meetings, leads: allLeads };
    const maxSpan = MAX_VISIT_WINDOW * DAY_MS;
    const last = VISIT_WINDOWS.length - 1;

    return {
      windows: [...VISIT_WINDOWS],
      periods: summarise(selected.visits, selected.leads),
      by_owner: this.owners(allLeads)
        .map((owner) => {
          const own = mine(owner.id);
          return {
            owner_id: owner.id,
            owner_name: owner.name,
            periods: summarise(own.visits, own.leads),
          };
        })
        .sort((a, b) => b.periods[last].done - a.periods[last].done),
      upcoming: selected.visits
        .filter((visit) => isBooked(visit) && visit.offsetMs <= maxSpan)
        .sort((a, b) => a.offsetMs - b.offsetMs)
        .map((visit) => this.activityItem(visit)),
      recent: selected.visits
        .filter((visit) => isDone(visit) && visit.offsetMs > -maxSpan)
        .sort((a, b) => b.offsetMs - a.offsetMs)
        .map((visit) => this.activityItem(visit)),
    };
  }

  /** เจ้าของ Lead ในขอบเขต เรียงตามชื่อ — กองกลาง (`name` = null) อยู่ท้าย. */
  private owners(leads: Lead[]): { id: string; name: string | null }[] {
    const map = new Map<string, string | null>();
    for (const lead of leads) map.set(lead.ownerId, lead.ownerName);
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort(
        (a, b) =>
          Number(a.id === UNASSIGNED) - Number(b.id === UNASSIGNED) ||
          (a.name ?? '').localeCompare(b.name ?? '', 'th'),
      );
  }

  private performance(leads: Lead[]) {
    const byOwner = new Map<string, Lead[]>();
    for (const lead of leads) {
      const list = byOwner.get(lead.ownerId);
      if (list) list.push(lead);
      else byOwner.set(lead.ownerId, [lead]);
    }
    return [...byOwner.entries()]
      .map(([ownerId, rows]) => {
        const count = (pred: (lead: Lead) => boolean) =>
          rows.filter(pred).length;
        const total = (pick: (lead: Lead) => number) =>
          rows.reduce((sum, lead) => sum + pick(lead), 0);
        const lastAt = rows.reduce<Date | null>(
          (max, lead) =>
            lead.lastActivityAt && (!max || lead.lastActivityAt > max)
              ? lead.lastActivityAt
              : max,
          null,
        );
        return {
          owner_id: ownerId,
          owner_name: rows[0].ownerName,
          leads: rows.length,
          activity_30: total((lead) => lead.activity30),
          activity_total: total((lead) => lead.activityTotal),
          meetings: total((lead) => lead.meetings),
          active: count((lead) => ACTIVE_STAGES.includes(lead.stage)),
          proposal_plus: count((lead) => PIPELINE_STAGES.includes(lead.stage)),
          won: count((lead) => lead.stage === 'won'),
          lost: count((lead) => lead.stage === 'lost'),
          follow_up: count(
            (lead) =>
              ACTIVE_STAGES.includes(lead.stage) &&
              lead.daysSinceContact > FOLLOW_UP_DAYS,
          ),
          last_activity_at: lastAt?.toISOString() ?? null,
        };
      })
      .sort((a, b) => b.activity_30 - a.activity_30 || b.leads - a.leads);
  }

  private statusCounts(leads: Lead[]): { status: string; count: number }[] {
    const map = new Map<string, number>();
    for (const lead of leads) {
      map.set(lead.status, (map.get(lead.status) ?? 0) + 1);
    }
    return [...map.entries()].map(([status, count]) => ({ status, count }));
  }

  private async displayNames(ids: (string | null)[]) {
    const unique = [...new Set(ids.filter(Boolean))] as string[];
    if (!unique.length) return new Map<string, string>();

    const users = (await this.members.findMany({
      where: { id: { in: unique } },
      select: { id: true, displayName: true },
    })) as { id: string; displayName: string }[];

    return new Map(users.map((user) => [user.id, user.displayName]));
  }
}
