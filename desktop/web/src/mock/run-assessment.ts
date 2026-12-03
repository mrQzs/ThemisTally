import type { RunAssessment, RunAssessmentRow } from '../api';

const answered: RunAssessment = {
  mode: 'on', seconds_since_new_event: 37, output_is_repeating: false,
  status: 'answered', reason: null,
  readings: { progressing: 1, blocked: 0, looping: 0, done: 0 },
  action: 'keep_waiting', confidence: 0.71, overridden: false, alert: false,
};

export const RUN_ASSESSMENT_FIXTURE: RunAssessmentRow[] = [
  { attempt: 'T072/attempt-001', state: 'RUNNING', assessment: answered },
  { attempt: 'T072/attempt-002', state: 'RUNNING', assessment: null },
];
export const EMPTY_RUN_ASSESSMENT: RunAssessmentRow[] = [];
