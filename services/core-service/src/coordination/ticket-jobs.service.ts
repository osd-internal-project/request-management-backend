import { Injectable } from '@nestjs/common';
import { AppError } from '@request-management/share';
import type { Coverage, RequestType } from './coordination-options';
import { CoordinationRefsService } from './coordination-refs.service';
import {
  TicketJobTypeRepository,
  TicketSymptomRepository,
} from './coordination.repositories';
import type { TicketJobDto } from './tickets.dto';

/** ช่อง "งานประเภทไหน" ตามที่เก็บอยู่ก่อนแก้. */
export interface StoredJob {
  requestType: string;
  jobTypeId: string;
  workTypeId: string;
  symptomId: string | null;
  priorityId: string;
}

export interface Budget {
  hours: number;
  coverage: Coverage;
}

interface JobTypeRow {
  id: string;
  requestTypes: string[];
  priorityIds: string[];
  hours: { toString(): string } | null;
  coverage: string;
}
interface SymptomRow {
  id: string;
  requestType: string | null;
  priorityId: string;
  hours: { toString(): string };
  coverage: string;
}

const wrong = (field: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, [{ field, reason: 'required' }]);

const budgetOf = (row: {
  hours: { toString(): string } | null;
  coverage: string;
}): Budget | null =>
  row.hours === null
    ? null
    : {
        hours: Number(row.hours.toString()),
        coverage: row.coverage as Coverage,
      };

/**
 * แปลงสิ่งที่เลือกบนฟอร์มเป็น Job Type, Priority และเวลา. เวลาใช้ของอาการก่อน
 * ไม่มีจึงใช้ของ Job Type. งานซ่อมที่เลือกอาการได้ Job Type จากเวลาของอาการนั้น
 * เพราะ Repair แต่ละแบบต่างกันแค่ชั่วโมง.
 */
@Injectable()
export class TicketJobsService {
  constructor(
    private readonly jobTypes: TicketJobTypeRepository,
    private readonly symptoms: TicketSymptomRepository,
    private readonly refs: CoordinationRefsService,
  ) {}

  async resolve(
    companyId: string,
    dto: TicketJobDto,
  ): Promise<{ data: StoredJob; budget: Budget | null }> {
    const requestType = dto.request_type;
    const repair = requestType === 'Incident';
    await this.refs.requireWorkType(companyId, dto.work_type_id);
    const symptom = dto.symptom_id
      ? await this.requireSymptom(companyId, dto, repair)
      : null;

    const jobType =
      repair && symptom
        ? await this.repairFor(companyId, symptom)
        : await this.requireJobType(companyId, requestType, dto.job_type_id);
    const priorityId = symptom?.priorityId ?? priorityOf(jobType, dto);
    return {
      data: {
        requestType,
        jobTypeId: jobType.id,
        workTypeId: dto.work_type_id,
        symptomId: symptom?.id ?? null,
        priorityId,
      },
      budget: budgetOf(symptom ?? jobType),
    };
  }

  /** ไม่ได้เปลี่ยนอะไร ใบเก่าจึงแก้หัวเรื่องได้แม้ Job Type เดิมถูกปิดใช้ และเวลาคงเดิม. */
  unchanged(dto: TicketJobDto, before: StoredJob): boolean {
    const symptomId = dto.symptom_id ?? null;
    if (
      dto.request_type !== before.requestType ||
      dto.work_type_id !== before.workTypeId ||
      symptomId !== before.symptomId
    )
      return false;
    return (
      (symptomId !== null && before.requestType === 'Incident') ||
      (dto.job_type_id === before.jobTypeId &&
        (!dto.priority_id || dto.priority_id === before.priorityId))
    );
  }

  private async requireSymptom(
    companyId: string,
    dto: TicketJobDto,
    repair: boolean,
  ): Promise<SymptomRow> {
    const found = (await this.symptoms.findFirst({
      where: {
        id: dto.symptom_id ?? '',
        companyId,
        workTypeId: dto.work_type_id,
        active: true,
        ...(repair
          ? { requestType: 'Incident' }
          : { OR: [{ requestType: null }, { requestType: dto.request_type }] }),
      },
    })) as SymptomRow | null;
    if (!found) throw wrong('symptom_id', 'เลือกอาการจากรายการ');
    return found;
  }

  private async requireJobType(
    companyId: string,
    requestType: RequestType,
    id: string | null | undefined,
  ): Promise<JobTypeRow> {
    const found = id
      ? ((await this.jobTypes.findFirst({
          where: {
            id,
            companyId,
            active: true,
            requestTypes: { has: requestType },
          },
        })) as JobTypeRow | null)
      : null;
    if (!found)
      throw wrong(
        'job_type_id',
        requestType === 'Incident' ? 'เลือกเวลาแก้ไข' : 'เลือก Job Type',
      );
    return found;
  }

  /** Repair ที่เวลาพอดีหรือมากกว่าเวลาของอาการ อาการที่นานกว่าทุกแบบใช้แบบที่นานที่สุด. */
  private async repairFor(
    companyId: string,
    symptom: SymptomRow,
  ): Promise<JobTypeRow> {
    const repairs = (await this.jobTypes.findMany({
      where: {
        companyId,
        active: true,
        requestTypes: { has: 'Incident' },
        hours: { not: null },
      },
      orderBy: { hours: 'asc' },
    })) as unknown as JobTypeRow[];
    const hours = Number(symptom.hours.toString());
    const found =
      repairs.find((row) => Number(row.hours?.toString()) >= hours) ??
      repairs[repairs.length - 1];
    if (!found)
      throw wrong('job_type_id', 'ยังไม่มี Job Type ของงานซ่อมในหน้าตั้งค่า');
    return found;
  }
}

function priorityOf(jobType: JobTypeRow, dto: TicketJobDto): string {
  const { priorityIds } = jobType;
  if (dto.priority_id && priorityIds.includes(dto.priority_id))
    return dto.priority_id;
  if (priorityIds.length === 1 && !dto.priority_id) return priorityIds[0];
  throw wrong('priority_id', 'เลือกระดับ');
}
