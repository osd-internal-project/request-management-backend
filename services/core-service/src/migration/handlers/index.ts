import type { KindHandler, MigrationKind } from '../migration.types';
import {
  customerContactsHandler,
  customerLocationsHandler,
  customersHandler,
} from './customers';
import {
  activitiesHandler,
  assetsHandler,
  leadsHandler,
  projectsHandler,
} from './delivery';
import {
  contractsHandler,
  opportunitiesHandler,
  quotationLinesHandler,
  quotationsHandler,
  saleOrderLinesHandler,
  saleOrdersHandler,
} from './sales';

/** ลำดับในรายการ = ลำดับที่ควร import. */
export const HANDLERS: readonly KindHandler[] = [
  customersHandler,
  customerContactsHandler,
  customerLocationsHandler,
  contractsHandler,
  opportunitiesHandler,
  quotationsHandler,
  quotationLinesHandler,
  saleOrdersHandler,
  saleOrderLinesHandler,
  projectsHandler,
  assetsHandler,
  leadsHandler,
  activitiesHandler,
];

export function handlerFor(kind: string): KindHandler | null {
  return (
    HANDLERS.find((handler) => handler.kind === (kind as MigrationKind)) ?? null
  );
}
