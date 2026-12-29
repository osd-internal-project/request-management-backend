import 'reflect-metadata';
import { plainToInstance, type ClassConstructor } from 'class-transformer';
import { validate } from 'class-validator';
import {
  UpdateJobTypeDto,
  UpdateOptionDto,
  UpdateSymptomDto,
  UpdateWorkTypeDto,
} from './coordination-settings.dto';

const ID = '11111111-1111-4111-8111-111111111111';

async function wrongFields<T extends object>(
  dto: ClassConstructor<T>,
  body: object,
): Promise<string[]> {
  const errors = await validate(plainToInstance(dto, body));
  return errors.map((error) => error.property).sort();
}

describe('coordination settings DTOs', () => {
  it('leaves a field alone when it is not sent', async () => {
    expect(await wrongFields(UpdateOptionDto, {})).toEqual([]);
    expect(await wrongFields(UpdateJobTypeDto, {})).toEqual([]);
    expect(await wrongFields(UpdateWorkTypeDto, {})).toEqual([]);
    expect(await wrongFields(UpdateSymptomDto, { ids: [ID] })).toEqual([]);
  });

  // `null` reached the database as a not-null violation and answered 500.
  it('refuses null where the value cannot be cleared', async () => {
    expect(
      await wrongFields(UpdateOptionDto, { name: null, active: null }),
    ).toEqual(['active', 'name']);
    expect(
      await wrongFields(UpdateWorkTypeDto, { name: null, parent_id: null }),
    ).toEqual(['name', 'parent_id']);
    expect(
      await wrongFields(UpdateSymptomDto, {
        ids: [ID],
        levels: null,
        active: null,
      }),
    ).toEqual(['active', 'levels']);
  });

  it('accepts null for hours and the SAP code, which can be cleared', async () => {
    expect(await wrongFields(UpdateJobTypeDto, { hours: null })).toEqual([]);
    expect(
      await wrongFields(UpdateWorkTypeDto, { product_code: null }),
    ).toEqual([]);
  });
});
