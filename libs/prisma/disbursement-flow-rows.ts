/**
 * The rows a published v2 flow is stored as, shared by `seed-disbursement-flows.ts`
 * and the prod SQL generator `osd-types-extra-sql.ts`.
 */
import { Prisma } from '@prisma/client';
import { disbursementFlow } from './disbursement-flows';

export type Flow = ReturnType<typeof disbursementFlow>;
export type StepRow = Omit<Prisma.RequestFlowStepCreateManyInput, 'flowVersionId'>;
export type TransitionRow = Omit<
  Prisma.RequestFlowTransitionCreateManyInput,
  'flowVersionId'
>;

/** The columns `RequestFlowAdminService.publish` writes for a v2 step. */
export function stepRows(flow: Flow): StepRow[] {
  return flow.steps.map((step, index) => ({
    code: step.code,
    name: step.name,
    sortOrder: index + 1,
    formSchema:
      'form_schema' in step && step.form_schema
        ? (step.form_schema as Prisma.InputJsonValue)
        : Prisma.DbNull,
    subRequestTypes: [],
    requiresApproval: false,
    assigneeRule: Prisma.DbNull,
    slaHours: null,
    scopeStatus: step.scope_status,
    receiverRule: Prisma.DbNull,
    returnToStepCode: 'return_to_step' in step ? step.return_to_step : null,
    approvalLevels:
      'approval_levels' in step ? step.approval_levels : Prisma.DbNull,
    requiredDocs: [],
  }));
}

/** Sort order counts per source step and direction, as the admin publish does. */
export function transitionRows(flow: Flow): TransitionRow[] {
  const counters = new Map<string, number>();
  return flow.transitions.map((exit) => {
    const backward = 'backward' in exit ? exit.backward : false;
    const key = `${exit.from_step}:${backward ? 'b' : 'f'}`;
    const sortOrder = (counters.get(key) ?? 0) + 1;
    counters.set(key, sortOrder);
    return {
      fromStepCode: exit.from_step,
      toStepCode: exit.to_step,
      sortOrder,
      condition: Prisma.DbNull,
      backward,
    };
  });
}
