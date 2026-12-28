import { ValidationPipe, type ArgumentMetadata } from '@nestjs/common';
import {
  ExternalActionDto,
  ExternalCreateRequestDto,
  ExternalListRequestsDto,
  ExternalTypeQueryDto,
  ExternalUsersDto,
} from './request.dto';

// The same pipe main.ts installs: `whitelist` is what used to drop `search`.
const pipe = new ValidationPipe({ whitelist: true, transform: true });

function parse<T>(metatype: new () => T, query: Record<string, string>) {
  const meta: ArgumentMetadata = { type: 'query', metatype };
  return pipe.transform(query, meta) as Promise<T>;
}

describe.each([
  ['GET request/users', ExternalUsersDto],
  ['GET request/requests', ExternalListRequestsDto],
  ['GET request/types', ExternalTypeQueryDto],
] as const)('%s search term', (_route, dto) => {
  it('takes `search` as the term', async () => {
    const query = await parse<{ q?: string }>(dto, { search: 'ชนะกุล' });
    expect(query.q).toBe('ชนะกุล');
    expect(query).not.toHaveProperty('search');
  });

  it('prefers `q` when both are sent', async () => {
    const query = await parse<{ q?: string }>(dto, { q: 'a', search: 'b' });
    expect(query.q).toBe('a');
  });

  it('leaves the term unset when neither is sent', async () => {
    const query = await parse<{ q?: string }>(dto, {});
    expect(query.q).toBeUndefined();
  });
});

describe.each([
  [
    'POST request/requests',
    ExternalCreateRequestDto,
    { type_code: 'BS-01', form_data: {}, receiver_user_id: 'u-1' },
  ],
  ['POST request/requests/:ref/actions/:action', ExternalActionDto, {}],
] as const)('%s needed_by_date', (_route, metatype, body) => {
  const send = (needed_by_date: unknown) =>
    pipe.transform(
      { ...body, needed_by_date },
      { type: 'body', metatype: metatype as new () => object },
    ) as Promise<{ needed_by_date?: string | null }>;

  it('keeps a day and null', async () => {
    expect((await send('2027-01-15')).needed_by_date).toBe('2027-01-15');
    expect((await send(null)).needed_by_date).toBeNull();
  });

  it('refuses another format', async () => {
    await expect(send('15/01/2027')).rejects.toMatchObject({ status: 400 });
  });
});
