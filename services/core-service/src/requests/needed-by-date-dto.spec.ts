import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreateIntegrationRequestDto,
  CreateRequestDto,
  UpdateRequestDto,
} from './dto/request.dto';

describe.each([
  ['POST /requests', CreateRequestDto, { type_code: 'IT' }],
  ['PATCH /requests/:id', UpdateRequestDto, {}],
  [
    'POST request/intake',
    CreateIntegrationRequestDto,
    { type_code: 'IT', company_id: 'osd' },
  ],
] as const)('%s needed_by_date', (_route, dto, body) => {
  const problems = (needed_by_date: unknown) =>
    validateSync(
      plainToInstance(dto as new () => object, { ...body, needed_by_date }),
      { whitelist: true },
    ).map((error) => error.property);

  it.each(['2027-01-15', null, undefined])('takes %p', (value) => {
    expect(problems(value)).toEqual([]);
  });

  it.each(['15/01/2027', '2027-01-15T00:00:00Z', '', 20270115])(
    'refuses %p, naming the field',
    (value) => {
      expect(problems(value)).toEqual(['needed_by_date']);
    },
  );
});
