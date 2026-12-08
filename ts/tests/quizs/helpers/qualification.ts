import type {QualificationEvidence} from '@themis/quizs-providers/qualification';
/** Synthetic unit-test evidence. Never use this factory in a live qualification runner. */
export function syntheticCertificateEvidence(runtime='bun@1.4.2'):QualificationEvidence {
  const live={status:'pass' as const,source:'live' as const,attempt_ids:['fixture-attempt']};
  return {manifest_digest:'b'.repeat(64),attempt_ids:['fixture-attempt'],runtimes:[runtime],test_transport:false,
    checks:{identity:{...live},output_cap:{...live},tool_continuation:{...live},cross_process_resume:{...live},stream_completion:{...live},
      cache:{...live,status:'gap'},cache_lease:{status:'not_applicable',source:'official_docs',attempt_ids:[]},
      errors:{status:'pass',source:'local_tls',attempt_ids:[]}}};
}
