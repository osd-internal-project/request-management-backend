import { AppError } from '@request-management/share';
import type { Principal } from '@request-management/share';
import { RequestsService } from './requests.service';

const REQUESTER = 'user-requester';
const WORKER = 'user-worker';

function principal(userId: string): Principal {
  // Only the fields `addComment` reads; double cast because a partial principal
  // does not overlap the full one enough for a single cast.
  return { userId, activeCompanyId: 'company-osd' } as unknown as Principal;
}

function serviceWith(status: string) {
  const create = jest.fn(() =>
    Promise.resolve({ id: 'comment-1', body: 'ขอบคุณครับ' }),
  );
  const markResponded = jest.fn(() => Promise.resolve());

  const service = new RequestsService(
    {} as never,
    {} as never,
    { create } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { markResponded } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  // Visibility is `findOne`'s rule and has its own specs; here it only supplies the row.
  jest
    .spyOn(service, 'findOne')
    .mockResolvedValue({ id: 'req-1', status, requesterId: REQUESTER } as never);

  return { service, create, markResponded };
}

describe('comments stop when the request is finished (14 ธ.ค. 2569)', () => {
  it.each(['closed', 'rejected', 'cancelled'])(
    'refuses a comment on a %s request with REQ_STATE_INVALID',
    async (status) => {
      const { service, create } = serviceWith(status);

      await expect(
        service.addComment('req-1', { body: 'ยังมีคำถาม' }, principal(WORKER)),
      ).rejects.toMatchObject({ code: 'REQ_STATE_INVALID' });
      await expect(
        service.addComment('req-1', { body: 'ยังมีคำถาม' }, principal(WORKER)),
      ).rejects.toBeInstanceOf(AppError);
      expect(create).not.toHaveBeenCalled();
    },
  );

  it.each(['submitted', 'in_progress', 'completed', 'approved'])(
    'accepts a comment on a %s request',
    async (status) => {
      const { service, create, markResponded } = serviceWith(status);

      const comment = await service.addComment(
        'req-1',
        { body: 'รับทราบครับ' },
        principal(WORKER),
      );

      expect(comment).toEqual({ id: 'comment-1', body: 'ขอบคุณครับ' });
      expect(create).toHaveBeenCalledTimes(1);
      expect(markResponded).toHaveBeenCalledWith('req-1');
    },
  );
});
