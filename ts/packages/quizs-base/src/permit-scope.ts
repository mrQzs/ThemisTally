import { digest } from './encoding.ts';

/** The permit scope a worker turn queues in for this profile; `live status` derives the same one to report its occupancy.
 * Kept apart from permits.ts so the turn loop can name its scope without loading the permit store's SQLite binding. */
export function providerPermitScope(profile: {
  readonly id: string;
  readonly concurrency_scope: string;
  readonly account_id?: string | undefined;
}): string {
  return digest('provider-permit-scope', {
    provider: profile.id,
    scope: profile.concurrency_scope,
    ...(profile.account_id ? { account_id: profile.account_id } : {}),
  });
}
