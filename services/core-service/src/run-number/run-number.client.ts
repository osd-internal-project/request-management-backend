import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AppError,
  COMPANY_HEADER,
  firstFreeCode,
  type RunNumberDocType,
} from '@request-management/share';
import { ApiKeyService } from '../principal/api-key.service';
import { CompanyPrefixRepository } from './company-prefix.repository';
import {
  RunNumberOutageService,
  defaultNumber,
} from './run-number-outage.service';

/** เท่ากับที่ `RemotePrincipalService` ให้ user-service — hop ภายในเครือข่ายเดียวกัน. */
const TIMEOUT_MS = 20_000;
/** ลองซ้ำหลังพัก — นานพอให้ pod ที่กำลังสลับตัวกลับมา. */
const RETRY_WAITS_MS = [300, 1_000];
const RETRY_TIMEOUT_MS = 3_000;
const HEALTH_RECHECK_MS = 1_000;
/** ยืนยันว่าล่มแล้วไม่ต้องรอพิสูจน์ซ้ำทุกคำขอ ครบแล้วต้องลองขอเลขจริงใหม่เสมอ. */
const OUTAGE_MEMORY_MS = 30_000;

/** ต่อไม่ติด หมดเวลา หรือ 5xx — กรณีเดียวที่อาจจบด้วยเลข default. */
class RunNumberUnavailable extends Error {}

interface Company {
  readonly code: string;
  readonly docPrefix: string;
}

export interface IssueRunNumberInput {
  readonly companyId: string;
  readonly docType: RunNumberDocType;
  /** `typeCode` ของคำขอ หรือ `*` เมื่อชนิดเอกสารนั้นไม่มีขอบเขตย่อย. */
  readonly scopeKey?: string;
  readonly master?: Readonly<Record<string, string>>;
  /**
   * คีย์ที่ทำให้การยิงซ้ำได้เลขเดิม — ใส่เมื่อมีตัวระบุที่คงที่ข้าม retry.
   * เอกสารใหม่ที่ยังไม่มี id ไม่ต้องใส่ `IdempotencyInterceptor` คุมชั้นนอกแล้ว.
   */
  readonly idempotencyKey?: string;
}

interface IssueResponse {
  number: string;
  seq: number;
  pattern: string;
  periodKey: string;
}

/**
 * ขอเลขรันจาก run-number-service โดยยืนยันตัวในฐานะ core-service.
 * ออกเลขนอก transaction ของผู้เรียก — docs/architecture/run-number.md.
 */
@Injectable()
export class RunNumberClient {
  private readonly logger = new Logger(RunNumberClient.name);
  private downUntil = 0;

  constructor(
    private readonly config: ConfigService,
    private readonly tokens: ApiKeyService,
    private readonly companies: CompanyPrefixRepository,
    private readonly outage: RunNumberOutageService,
  ) {}

  /**
   * เลขเดียว. ได้เลข default เฉพาะเมื่อยืนยันแล้วว่า run-number-service ล่มจริง —
   * ตั้งค่าผิด สิทธิ์ผิด หรือรูปแบบผิดต้องเป็น error ไม่งั้นจะหลุดไป default เงียบ ๆ.
   */
  async issue(input: IssueRunNumberInput): Promise<string> {
    const baseUrl = this.baseUrl();
    const company = await this.companyOf(input.companyId);
    if (Date.now() < this.downUntil) {
      return this.useDefault(
        input,
        company,
        'ยืนยันแล้วว่าล่มในช่วง 30 วินาทีนี้',
      );
    }

    // คีย์เดียวกันทุกครั้งที่ลองซ้ำ — คำตอบที่หายกลางทางต้องไม่กินเลขเพิ่ม
    const once = {
      ...input,
      idempotencyKey: input.idempotencyKey ?? `run-number:${randomUUID()}`,
    };
    const attempt = async (timeoutMs: number) => {
      const { number } = await this.post(baseUrl, once, company, timeoutMs);
      this.downUntil = 0;
      this.outage.recovered();
      return number;
    };

    let failure: RunNumberUnavailable;
    try {
      return await attempt(TIMEOUT_MS);
    } catch (error) {
      if (!(error instanceof RunNumberUnavailable)) throw error;
      failure = error;
    }
    for (const waitMs of RETRY_WAITS_MS) {
      await this.wait(waitMs);
      try {
        return await attempt(RETRY_TIMEOUT_MS);
      } catch (error) {
        if (!(error instanceof RunNumberUnavailable)) throw error;
        failure = error;
      }
    }

    if (await this.healthy(baseUrl)) throw this.failed(failure);
    await this.wait(HEALTH_RECHECK_MS);
    if (await this.healthy(baseUrl)) {
      try {
        return await attempt(RETRY_TIMEOUT_MS);
      } catch (error) {
        throw error instanceof RunNumberUnavailable
          ? this.failed(error)
          : error;
      }
    }

    this.downUntil = Date.now() + OUTAGE_MEMORY_MS;
    return this.useDefault(input, company, failure.message);
  }

  /**
   * เลขแรกที่ `isTaken` บอกว่ายังไม่มีใครถือ.
   * วนที่นี่ไม่ใช่ที่ run-number-service เพราะตารางเอกสารอยู่ที่นี่.
   */
  async issueUnused(
    input: IssueRunNumberInput,
    isTaken: (code: string) => Promise<boolean>,
  ): Promise<string> {
    let attempt = 0;

    return firstFreeCode(
      `run number ${input.docType} ของบริษัท ${input.companyId}`,
      () =>
        this.issue({
          ...input,
          idempotencyKey: input.idempotencyKey
            ? `${input.idempotencyKey}:${attempt++}`
            : undefined,
        }),
      isTaken,
    );
  }

  /** แยกไว้ให้ test ข้ามการรอ. */
  protected wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private baseUrl(): string {
    const baseUrl = this.config.get<string>('runNumberServiceUrl');
    if (!baseUrl) {
      // การตั้งค่าขาด ไม่ใช่ปลายทางล่ม — ยิงไป `undefined/...` แล้วอ่าน error ไม่ออก
      throw new AppError(
        'UNKNOWN',
        'ระบบยังไม่ได้ตั้งค่า RUN_NUMBER_SERVICE_URL',
      );
    }
    return baseUrl;
  }

  private async companyOf(companyId: string): Promise<Company> {
    const company = (await this.companies.findUnique({
      where: { id: companyId },
      select: { code: true, docPrefix: true },
    })) as Company | null;

    if (!company) {
      throw new AppError('NOT_FOUND', 'ไม่พบบริษัทของเอกสารนี้', [
        { field: 'companyId', reason: companyId },
      ]);
    }
    return company;
  }

  /** `/health` ตอบ `status: ok` แม้ฐานข้อมูลล่ม จึงต้องดู `database`. */
  private async healthy(baseUrl: string): Promise<boolean> {
    try {
      const response = await fetch(`${baseUrl}/health`, {
        signal: AbortSignal.timeout(RETRY_TIMEOUT_MS),
      });
      if (!response.ok) return false;
      const body = (await response.json()) as { database?: string };
      return body.database === 'up';
    } catch {
      return false;
    }
  }

  private failed(error: RunNumberUnavailable): AppError {
    return new AppError('UNKNOWN', 'ไม่สามารถออกเลขที่เอกสารได้ในขณะนี้', [
      { field: 'run-number-service', reason: error.message },
    ]);
  }

  private async useDefault(
    input: IssueRunNumberInput,
    company: Company,
    reason: string,
  ): Promise<string> {
    const { companyId, docType, scopeKey = '*' } = input;
    const number = defaultNumber(
      docType,
      scopeKey,
      company.docPrefix,
      new Date(),
    );
    await this.outage.used({ companyId, docType, scopeKey, number, reason });
    return number;
  }

  private async post(
    baseUrl: string,
    input: IssueRunNumberInput,
    company: Company,
    timeoutMs: number,
  ): Promise<IssueResponse> {
    // นอก try: แลก token ไม่ได้ไม่ได้แปลว่าระบบออกเลขล่ม
    const token = await this.tokens.integrationToken();
    const url = `${baseUrl}/internal/run-numbers/issue`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          [COMPANY_HEADER]: input.companyId,
          ...(input.idempotencyKey
            ? { 'idempotency-key': input.idempotencyKey }
            : {}),
        },
        body: JSON.stringify({
          doc_type: input.docType,
          scope_key: input.scopeKey ?? '*',
          company_prefix: company.docPrefix,
          company_code: company.code,
          master: input.master,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown error';
      this.logger.error(`Cannot reach run-number-service at ${url}: ${reason}`);
      throw new RunNumberUnavailable(reason);
    }

    if (!response.ok) {
      // สถานะจากปลายทางติดไปใน details — กรณีที่เกิดจริงคือรูปแบบต้องการตัวแปรที่ขาด
      const body = await response.text();
      this.logger.error(`run-number-service ${response.status}: ${body}`);
      if (response.status >= 500) {
        throw new RunNumberUnavailable(`HTTP ${response.status}`);
      }
      if (body.includes('"RUN_NUMBER_NOT_CONFIGURED"')) {
        throw new AppError(
          'RUN_NUMBER_NOT_CONFIGURED',
          'ยังไม่ได้ตั้งรูปแบบเลขของเอกสารนี้',
        );
      }

      throw new AppError('UNKNOWN', 'ออกเลขที่เอกสารไม่สำเร็จ', [
        { field: 'run-number-service', reason: `${response.status}` },
      ]);
    }

    return (await response.json()) as IssueResponse;
  }
}
