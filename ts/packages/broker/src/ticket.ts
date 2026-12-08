import { randomBytes, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { utcNow } from '@themis/base/clock';
import { V2_TICKET_TTL_MS } from '@themis/contracts/quizs/v2-launch-manifest';
import { sha256Prefixed, type ControlDb } from './control-db.ts';

export interface IssuedTicket {
  readonly ticketId: string;
  readonly plaintextToken: string;
  readonly tokenHash: string;
  readonly expiresAt: string;
  readonly expiresMonoMs: number;
}

export interface LaunchTicketRow {
  ticket_id: string;
  token_hash: string;
  attempt_id: string;
  kernel_epoch: string;
  grant_manifest_sha256: string;
  status: 'ISSUED' | 'CONSUMED' | 'REVOKED' | 'EXPIRED';
  issued_at: string;
  expires_at: string;
  expires_mono_ms: number;
  consumed_at: string | null;
  bound_peer_id: string | null;
}

export function generateTicketToken(): { plaintextToken: string; tokenHash: string } {
  const bytes = randomBytes(32);
  const plaintextToken = bytes.toString('base64url'); // 43 base64url chars
  const tokenHash = sha256Prefixed(plaintextToken);
  return { plaintextToken, tokenHash };
}

export function issueLaunchTicket(
  controlDb: ControlDb,
  params: {
    attemptId: string;
    kernelEpoch: string;
    grantManifestSha256: string;
    ttlMs?: number;
  },
): IssuedTicket {
  const ttl = params.ttlMs ?? V2_TICKET_TTL_MS;
  const ticketId = `tkt_${randomUUID()}`;
  const { plaintextToken, tokenHash } = generateTicketToken();
  const nowMs = Date.now();
  const issuedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + ttl).toISOString();
  const expiresMonoMs = Math.floor(performance.now() + ttl);

  controlDb.db
    .prepare(
      `INSERT INTO launch_tickets(
         ticket_id, token_hash, attempt_id, kernel_epoch, grant_manifest_sha256,
         status, issued_at, expires_at, expires_mono_ms, consumed_at, bound_peer_id
       ) VALUES (?, ?, ?, ?, ?, 'ISSUED', ?, ?, ?, NULL, NULL)`,
    )
    .run(
      ticketId,
      tokenHash,
      params.attemptId,
      params.kernelEpoch,
      params.grantManifestSha256,
      issuedAt,
      expiresAt,
      expiresMonoMs,
    );

  return {
    ticketId,
    plaintextToken,
    tokenHash,
    expiresAt,
    expiresMonoMs,
  };
}

export type ConsumeTicketResult =
  | { readonly ok: true; readonly ticket: LaunchTicketRow }
  | { readonly ok: false; readonly reason: 'NOT_FOUND' | 'ALREADY_USED' | 'REVOKED' | 'EXPIRED' | 'EPOCH_MISMATCH' | 'MANIFEST_MISMATCH' };

export function consumeLaunchTicket(
  controlDb: ControlDb,
  params: {
    plaintextToken: string;
    kernelEpoch: string;
    launchManifestSha256: string;
    boundPeerId: string;
  },
): ConsumeTicketResult {
  const tokenHash = sha256Prefixed(params.plaintextToken);
  const tx = controlDb.db.transaction((): ConsumeTicketResult => {
    const row = controlDb.db
      .prepare('SELECT * FROM launch_tickets WHERE token_hash = ?')
      .get(tokenHash) as LaunchTicketRow | undefined;
    if (!row) {
      return { ok: false, reason: 'NOT_FOUND' };
    }
    if (row.status === 'CONSUMED') {
      return { ok: false, reason: 'ALREADY_USED' };
    }
    if (row.status === 'REVOKED') {
      return { ok: false, reason: 'REVOKED' };
    }
    if (row.status === 'EXPIRED') {
      return { ok: false, reason: 'EXPIRED' };
    }
    if (row.kernel_epoch !== params.kernelEpoch) {
      return { ok: false, reason: 'EPOCH_MISMATCH' };
    }
    if (row.grant_manifest_sha256 !== params.launchManifestSha256) {
      return { ok: false, reason: 'MANIFEST_MISMATCH' };
    }
    const nowMono = Math.floor(performance.now());
    const nowWall = Date.now();
    if (nowMono > row.expires_mono_ms || nowWall > Date.parse(row.expires_at)) {
      controlDb.db
        .prepare(`UPDATE launch_tickets SET status = 'EXPIRED' WHERE ticket_id = ? AND status = 'ISSUED'`)
        .run(row.ticket_id);
      return { ok: false, reason: 'EXPIRED' };
    }
    const nowIso = utcNow();
    const res = controlDb.db
      .prepare(
        `UPDATE launch_tickets
         SET status = 'CONSUMED', consumed_at = ?, bound_peer_id = ?
         WHERE ticket_id = ? AND status = 'ISSUED'`,
      )
      .run(nowIso, params.boundPeerId, row.ticket_id);
    if (res.changes !== 1) {
      return { ok: false, reason: 'ALREADY_USED' };
    }
    return {
      ok: true,
      ticket: {
        ...row,
        status: 'CONSUMED',
        consumed_at: nowIso,
        bound_peer_id: params.boundPeerId,
      },
    };
  });
  return tx.immediate();
}

export function revokeOutstandingTickets(controlDb: ControlDb): number {
  const res = controlDb.db
    .prepare(`UPDATE launch_tickets SET status = 'REVOKED' WHERE status = 'ISSUED'`)
    .run();
  return Number(res.changes);
}
