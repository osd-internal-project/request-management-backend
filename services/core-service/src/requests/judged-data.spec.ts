import type { Flow } from './request-flow';
import { judgedDataOf } from './judged-data';

const step = (code: string, scopeStatus: string, more = {}) => ({
  code,
  name: code,
  scopeStatus,
  requiresApproval: false,
  ...more,
});

const flow = {
  schemaVersion: 2,
  steps: [
    step('REQUEST', 'draft'),
    step('HEAD', 'pending_approval', { returnToStepCode: 'REQUEST' }),
    step('WORK', 'in_progress'),
    step('CHECK', 'pending_approval', { returnToStepCode: 'WORK' }),
    step('NOWHERE', 'pending_approval'),
  ],
  transitions: [],
  // Only what a step lookup reads.
} as unknown as Flow;

describe('whose data an approval round judges (29 ธ.ค. 2569)', () => {
  it.each([
    ['request:DSC:pre', null, { side: 'requester', stepCode: null }],
    ['request:DSC:step:QC', 'QC', { side: 'worker', stepCode: 'QC' }],
    ['request:DSC', null, { side: 'worker', stepCode: null }],
  ])('%s without a v2 flow', (subject, current, expected) => {
    expect(judgedDataOf(subject, current, null)).toEqual(expected);
  });

  it.each([
    ['HEAD', { side: 'requester', stepCode: 'REQUEST' }],
    ['CHECK', { side: 'worker', stepCode: 'WORK' }],
    ['NOWHERE', null],
  ])('a v2 request standing on %s', (current, expected) => {
    expect(judgedDataOf(`request:FI05:step:${current}`, current, flow)).toEqual(
      expected,
    );
  });
});
