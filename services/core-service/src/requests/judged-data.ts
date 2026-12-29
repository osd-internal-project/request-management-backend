import { firstStep, stepOf, type Flow } from './request-flow';
import { roleOf, scopeOf } from './request-flow-v2';

/**
 * Whose data an approval round judges, and so who may correct it while the round
 * waits (user decision 29 ธ.ค. 2569): permission to start judges what was asked,
 * leaving a step and checking the result judge the work.
 */
export interface JudgedData {
  readonly side: 'requester' | 'worker';
  /** The step whose form is judged; null = the request's form, or the receiver's. */
  readonly stepCode: string | null;
}

/**
 * Read off the same facts a send-back reads: `:pre` goes back to the requester,
 * anything else to the team, and a v2 step says where in its own configuration.
 * Null when what it goes back to is nobody's form to edit from here.
 */
export function judgedDataOf(
  subjectType: string,
  currentStepCode: string | null,
  flowV2: Flow | null,
): JudgedData | null {
  if (!flowV2) {
    if (subjectType.endsWith(':pre')) {
      return { side: 'requester', stepCode: null };
    }
    return {
      side: 'worker',
      stepCode: subjectType.includes(':step:') ? currentStepCode : null,
    };
  }

  if (!currentStepCode) return null;
  const back = stepOf(flowV2, currentStepCode).returnToStepCode;
  if (!back) return null;
  const step = stepOf(flowV2, back);
  const role = roleOf(scopeOf(step));
  if (role === 'worker') return { side: 'worker', stepCode: step.code };
  // A later step of the requester's keeps its answers elsewhere and has its own card.
  return role === 'requester' && firstStep(flowV2).code === step.code
    ? { side: 'requester', stepCode: step.code }
    : null;
}
