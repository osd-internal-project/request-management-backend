import { SlaService } from './sla.service';

const HOUR_MS = 60 * 60 * 1000;

/** A clock row as `resume` loads it, with the request and type it reads. */
function storedClock(overrides: Record<string, unknown> = {}) {
  return {
    requestId: 'req-1',
    state: 'paused',
    startedAt: new Date('2026-09-25T01:00:00Z'),
    pausedAt: new Date('2026-09-25T01:00:00Z'),
    accumulatedMs: 0,
    dueAt: new Date('2026-09-25T01:00:00Z'),
    request: {
      companyId: 'company-osd',
      typeCode: 'DSC',
      requestType: { slaHours: 8, slaCoverage: 'H24X7' },
    },
    ...overrides,
  };
}

function prismaWith(clock: Record<string, unknown> | null = storedClock()) {
  const clockWrites: Record<string, unknown>[] = [];
  const requestWrites: Record<string, unknown>[] = [];

  const prisma = {
    slaConfig: { findFirst: jest.fn(() => Promise.resolve(null)) },
    holidayCalendar: { findUnique: jest.fn(() => Promise.resolve(null)) },
    slaClock: {
      findUnique: jest.fn(() => Promise.resolve(clock)),
      upsert: jest.fn((args: Record<string, unknown>) => {
        clockWrites.push(args);
        return Promise.resolve({});
      }),
      update: jest.fn((args: Record<string, unknown>) => {
        clockWrites.push(args);
        return Promise.resolve({});
      }),
    },
    request: {
      update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        requestWrites.push(data);
        return Promise.resolve({});
      }),
    },
  };

  return { prisma, clockWrites, requestWrites };
}

const service = new SlaService({} as never);

const submitted = {
  id: 'req-1',
  companyId: 'company-osd',
  typeCode: 'DSC',
  requestType: { slaHours: 8, slaCoverage: 'H24X7' },
} as never;

describe('SUP-01: the SLA counts from the first assignment (PO, 25 Sep 2026)', () => {
  it('creates the clock paused at submit and shows no deadline yet', async () => {
    const at = new Date('2026-09-25T01:00:00Z');
    const { prisma, clockWrites, requestWrites } = prismaWith();

    await service.start(prisma as never, submitted, at);

    expect(clockWrites[0]).toMatchObject({
      create: { state: 'paused', pausedAt: at, startedAt: at },
    });
    expect(requestWrites).toEqual([{ dueAt: null }]);
  });

  it('starts counting the full budget when the work is assigned', async () => {
    const assignedAt = new Date('2026-09-25T05:00:00Z');
    const { prisma, clockWrites, requestWrites } = prismaWith();

    await service.resume(prisma as never, 'req-1', assignedAt);

    const dueAt = new Date(assignedAt.getTime() + 8 * HOUR_MS);
    expect(clockWrites[0]).toMatchObject({
      data: { state: 'running', startedAt: assignedAt, dueAt },
    });
    expect(requestWrites).toEqual([{ dueAt }]);
  });

  it('does nothing when a later assignment finds the clock already running', async () => {
    const { prisma, clockWrites } = prismaWith(
      storedClock({ state: 'running', pausedAt: null }),
    );

    await service.resume(prisma as never, 'req-1');

    expect(clockWrites).toHaveLength(0);
  });

  it('creates no clock for a type without an SLA', async () => {
    const { prisma, clockWrites } = prismaWith();

    await service.start(
      prisma as never,
      { ...(submitted as object), requestType: { slaHours: null } } as never,
      new Date(),
    );

    expect(clockWrites).toHaveLength(0);
  });
});

describe('a type set to SUBMIT counts from submit (14 Dec 2026)', () => {
  it('creates the clock running with a deadline at submit', async () => {
    const at = new Date('2026-12-14T01:30:00Z');
    const { prisma, clockWrites, requestWrites } = prismaWith();
    const fromSubmit = {
      ...(submitted as object),
      requestType: { slaHours: 8, slaCoverage: 'H24X7', slaStartsAt: 'SUBMIT' },
    } as never;

    await service.start(prisma as never, fromSubmit, at);

    const dueAt = new Date(at.getTime() + 8 * HOUR_MS);
    expect(clockWrites[0]).toMatchObject({
      create: { state: 'running', startedAt: at, dueAt },
    });
    expect(requestWrites).toEqual([{ dueAt }]);
  });

  it('leaves a RECEIVE type paused until the first assignment', async () => {
    const at = new Date('2026-12-14T01:30:00Z');
    const { prisma, clockWrites } = prismaWith();
    const fromReceipt = {
      ...(submitted as object),
      requestType: {
        slaHours: 8,
        slaCoverage: 'H24X7',
        slaStartsAt: 'RECEIVE',
      },
    } as never;

    await service.start(prisma as never, fromReceipt, at);

    expect(clockWrites[0]).toMatchObject({
      create: { state: 'paused', pausedAt: at },
    });
  });
});

describe('SUP-01: met or breached is judged from the time actually used', () => {
  function clockUsing(accumulatedMs: number, state: 'running' | 'paused') {
    return storedClock({
      state,
      accumulatedMs,
      startedAt: new Date('2026-09-28T01:00:00Z'),
      // A deadline long past: judging by wall clock would call this breached.
      dueAt: new Date('2026-09-20T00:00:00Z'),
    });
  }

  it('is met when the paused clock used less than the budget, however late it is now', async () => {
    const { prisma, clockWrites } = prismaWith(
      clockUsing(7 * HOUR_MS, 'paused'),
    );

    await service.stop(
      prisma as never,
      'req-1',
      'met',
      new Date('2026-09-28T05:00:00Z'),
    );

    expect(clockWrites[0]).toMatchObject({
      data: { state: 'met', accumulatedMs: 7 * HOUR_MS },
    });
  });

  it('adds the running stretch before judging', async () => {
    const { prisma, clockWrites } = prismaWith(
      clockUsing(6 * HOUR_MS, 'running'),
    );

    // 6h used + 3h running = 9h against an 8h budget.
    await service.stop(
      prisma as never,
      'req-1',
      'met',
      new Date('2026-09-28T04:00:00Z'),
    );

    expect(clockWrites[0]).toMatchObject({ data: { state: 'breached' } });
  });

  it('marks a cancelled clock without judging it', async () => {
    const { prisma, clockWrites } = prismaWith(
      clockUsing(99 * HOUR_MS, 'paused'),
    );

    await service.stop(prisma as never, 'req-1', 'cancelled');

    expect(clockWrites[0]).toMatchObject({ data: { state: 'cancelled' } });
  });
});

describe('Phase 3: a late clock that stopped reads a fixed overrun', () => {
  const subject = {
    companyId: 'company-osd',
    typeCode: 'DSC',
    severity: null,
    refType: null,
    refId: null,
    requestType: { slaHours: 8, slaCoverage: 'H24X7' as const },
  };

  it('is the working time used past the budget, the figure stop() judged by', async () => {
    const { prisma } = prismaWith();
    const late = { state: 'breached' as const, accumulatedMs: 10.5 * HOUR_MS };

    await expect(
      service.overrunMs(subject, late, prisma as never),
    ).resolves.toBe(2.5 * HOUR_MS);
  });

  it('is null for a clock finished on time, and for a type with no hour budget', async () => {
    const { prisma } = prismaWith();
    const onTime = { state: 'met' as const, accumulatedMs: 5 * HOUR_MS };
    const noBudget = {
      ...subject,
      requestType: { slaHours: null, slaCoverage: 'H24X7' as const },
    };

    await expect(
      service.overrunMs(subject, onTime, prisma as never),
    ).resolves.toBeNull();
    await expect(
      service.overrunMs(
        noBudget,
        { state: 'breached', accumulatedMs: 9 * HOUR_MS },
        prisma as never,
      ),
    ).resolves.toBeNull();
  });

  it('takes the company config over the type default, as stop() does', async () => {
    const { prisma } = prismaWith();
    prisma.slaConfig.findFirst.mockImplementation(() =>
      Promise.resolve({ hours: 4 } as never),
    );
    const late = { state: 'breached' as const, accumulatedMs: 10 * HOUR_MS };

    await expect(
      service.overrunMs(subject, late, prisma as never),
    ).resolves.toBe(6 * HOUR_MS);
  });
});

describe('a stopped clock reads what it still owes (หยุด / เหลือ)', () => {
  const subject = {
    companyId: 'company-osd',
    typeCode: 'DSC',
    severity: null,
    refType: null,
    refId: null,
    requestType: { slaHours: 80, slaCoverage: 'H8X5' as const },
  };
  const submitted = new Date('2026-12-14T02:00:00Z');
  const later = new Date('2026-12-15T02:00:00Z');

  it('is the whole budget, not started, for a clock no one has picked up', async () => {
    const { prisma } = prismaWith();
    const waiting = {
      state: 'paused',
      accumulatedMs: 0,
      startedAt: submitted,
      pausedAt: submitted,
    };

    await expect(
      service.pausedBudget(subject, waiting, prisma as never),
    ).resolves.toEqual({
      budgetMs: 80 * HOUR_MS,
      remainingMs: 80 * HOUR_MS,
      started: false,
    });
  });

  it('is the budget less the working time used, for a clock put on hold', async () => {
    const { prisma } = prismaWith();
    const held = {
      state: 'paused',
      accumulatedMs: 73.5 * HOUR_MS,
      startedAt: submitted,
      pausedAt: later,
    };

    await expect(
      service.pausedBudget(subject, held, prisma as never),
    ).resolves.toEqual({
      budgetMs: 80 * HOUR_MS,
      remainingMs: 6.5 * HOUR_MS,
      started: true,
    });
  });

  it('goes negative once the hold came after the budget ran out', async () => {
    const { prisma } = prismaWith();
    const over = {
      state: 'paused',
      accumulatedMs: 82 * HOUR_MS,
      startedAt: submitted,
      pausedAt: later,
    };

    await expect(
      service.pausedBudget(subject, over, prisma as never),
    ).resolves.toMatchObject({
      remainingMs: -2 * HOUR_MS,
    });
  });

  it('is null for a running clock and for a type with no hour budget', async () => {
    const { prisma } = prismaWith();
    const running = {
      state: 'running',
      accumulatedMs: 0,
      startedAt: submitted,
      pausedAt: null,
    };
    const noBudget = {
      ...subject,
      requestType: { slaHours: null, slaCoverage: 'H8X5' as const },
    };
    const held = {
      state: 'paused',
      accumulatedMs: HOUR_MS,
      startedAt: submitted,
      pausedAt: later,
    };

    await expect(
      service.pausedBudget(subject, running, prisma as never),
    ).resolves.toBeNull();
    await expect(
      service.pausedBudget(noBudget, held, prisma as never),
    ).resolves.toBeNull();
  });
});

describe('reopen: finished work sent back counts on from the time used (23 ธ.ค. 2569)', () => {
  const at = new Date('2026-12-23T05:00:00Z');

  it.each([
    ['met, 3 of 8 hours used: 5 hours left', 'met', 3, 5],
    ['late already: due at once, no fresh budget', 'breached', 10, 0],
    ['paused, its approval case never opened: the rest', 'paused', 6, 2],
  ])('%s', async (_name, state, usedHours, leftHours) => {
    const { prisma, clockWrites, requestWrites } = prismaWith(
      storedClock({
        state,
        // Finished two days ago; the wait for the requester is not charged.
        pausedAt: state === 'paused' ? new Date('2026-12-21T05:00:00Z') : null,
        accumulatedMs: usedHours * HOUR_MS,
      }),
    );

    await service.reopen(prisma as never, 'req-1', at);

    const dueAt = new Date(at.getTime() + leftHours * HOUR_MS);
    expect(clockWrites).toEqual([
      {
        where: { requestId: 'req-1' },
        data: { state: 'running', pausedAt: null, startedAt: at, dueAt },
      },
    ]);
    expect(requestWrites).toEqual([{ dueAt }]);
  });

  it.each(['running', 'cancelled'])(
    'leaves a %s clock alone',
    async (state) => {
      const { prisma, clockWrites } = prismaWith(storedClock({ state }));

      await service.reopen(prisma as never, 'req-1', at);

      expect(clockWrites).toHaveLength(0);
    },
  );
});
