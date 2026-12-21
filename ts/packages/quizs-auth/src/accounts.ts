import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { QuizsError } from '@themis/quizs-contracts';
import {
  isAccountProviderId,
  isApiWireFormat,
  type AccountRecord,
  type ApiWireFormat,
  type UsageSnapshot,
} from './account-registry.ts';
import { CredentialVault, validateCredentialReference } from './credentials.ts';
import { SecretGuard } from './secrets.ts';

export type AccountStatus = 'active' | 'expiring' | 'expired' | 'missing_secret';

export interface AccountSecretPayload {
  access_token: string;
  refresh_token?: string | undefined;
  token_type: string;
  expires_at?: string | undefined;
  setup_token?: string | undefined;
  api_key?: string | undefined;
  resource_url?: string | undefined;
}

export interface AccountSummary extends AccountRecord {
  status: AccountStatus;
  credential_ref: string;
}

export interface AccountIndexFile {
  schema_version: 'themis.accounts.v1';
  updated_at: string;
  accounts: AccountRecord[];
}

const ACCOUNT_ID_RE = /^[a-z0-9][a-z0-9_.-]{0,95}$/;
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const EXPIRING_WINDOW_MS = 15 * 60 * 1000;

export function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === '127.0.0.1' || lower === 'localhost' || lower === '::1' || lower === '[::1]';
}

export function normalizeProviderBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || CONTROL_CHAR_RE.test(trimmed)) {
    throw new QuizsError('USAGE', 'Provider base_url must be a valid HTTPS or loopback HTTP URL', 2);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new QuizsError('USAGE', 'Provider base_url must be a valid URL (e.g. https://api.openai.com/v1)', 2);
  }
  const isHttps = parsed.protocol === 'https:';
  const isLoopbackHttp = parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname);
  if (!isHttps && !isLoopbackHttp) {
    throw new QuizsError('USAGE', 'Provider base_url must use https:// (or http://127.0.0.1 / localhost for local servers)', 2);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new QuizsError('USAGE', 'Provider base_url must not contain embedded credentials', 2);
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new QuizsError('USAGE', 'Provider base_url must not contain query parameters or hash fragments', 2);
  }
  if (parsed.port === '0') {
    throw new QuizsError('USAGE', 'Provider base_url has an invalid port', 2);
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

export function normalizeWebsiteUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || CONTROL_CHAR_RE.test(trimmed)) {
    throw new QuizsError('USAGE', 'Provider website_url must be a valid HTTPS URL', 2);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new QuizsError('USAGE', 'Provider website_url is not a valid URL', 2);
  }
  const isHttps = parsed.protocol === 'https:';
  const isLoopbackHttp = parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname);
  if (!isHttps && !isLoopbackHttp) {
    throw new QuizsError('USAGE', 'Provider website_url must use https://', 2);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new QuizsError('USAGE', 'Provider website_url must not contain embedded credentials', 2);
  }
  return parsed.href;
}

export function normalizeDefaultModel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || !MODEL_ID_RE.test(trimmed)) {
    throw new QuizsError('USAGE', 'default_model must be a valid model identifier', 2);
  }
  return trimmed;
}

const MAX_ACCOUNT_MODELS = 200;

export function normalizeAccountModels(raw: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw new QuizsError('USAGE', 'models must be an array of valid model identifiers', 2);
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (!MODEL_ID_RE.test(trimmed)) {
      throw new QuizsError('USAGE', `models contains an invalid model identifier: ${trimmed.slice(0, 64)}`, 2);
    }
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_ACCOUNT_MODELS) break;
  }
  return out;
}

export function normalizeApiWireFormat(raw: string): ApiWireFormat {
  const trimmed = raw.trim();
  if (!isApiWireFormat(trimmed)) {
    throw new QuizsError(
      'USAGE',
      `Unsupported api_format "${trimmed}"; expected openai.chat.v1, anthropic.messages.v1, codex.responses.v1, or gemini.codeassist.v1`,
      2,
    );
  }
  return trimmed;
}

export function normalizeAccountNotes(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length > 256 || CONTROL_CHAR_RE.test(trimmed)) {
    throw new QuizsError('USAGE', 'notes must be at most 256 printable characters', 2);
  }
  return trimmed;
}

export function resolveConfigHome(env: NodeJS.ProcessEnv = process.env): string {
  const themisHome = env['THEMIS_CONFIG_HOME']?.trim();
  if (themisHome) return resolve(themisHome);
  const xdgHome = env['XDG_CONFIG_HOME']?.trim();
  if (xdgHome) return join(resolve(xdgHome), 'themis');
  return join(homedir(), '.config', 'themis');
}

export function validateAccountId(accountId: string): string {
  if (typeof accountId !== 'string' || !ACCOUNT_ID_RE.test(accountId)) {
    throw new QuizsError(
      'USAGE',
      'Account ID must match ^[a-z0-9][a-z0-9_.-]{0,95}$',
      2,
    );
  }
  return accountId;
}

export function accountCredentialRef(accountId: string): string {
  const valid = validateAccountId(accountId);
  const ref = `quizs:account:${valid}`;
  validateCredentialReference(ref);
  return ref;
}

export function computeAccountStatus(
  record: Pick<AccountRecord, 'expires_at'>,
  hasSecret: boolean,
  nowMs = Date.now(),
): AccountStatus {
  if (!hasSecret) return 'missing_secret';
  if (record.expires_at) {
    const expMs = Date.parse(record.expires_at);
    if (Number.isFinite(expMs)) {
      if (expMs <= nowMs) return 'expired';
      if (expMs - nowMs <= EXPIRING_WINDOW_MS) return 'expiring';
    }
  }
  return 'active';
}

function sanitizeAccountRecord(record: AccountRecord): AccountRecord {
  validateAccountId(record.account_id);
  if (!isAccountProviderId(record.provider)) {
    throw new QuizsError('UNSUPPORTED_PROVIDER', `Unsupported account provider: ${String(record.provider)}`, 2);
  }
  const baseUrl =
    typeof record.base_url === 'string' && record.base_url.trim().length > 0
      ? normalizeProviderBaseUrl(record.base_url)
      : undefined;
  const apiFormat =
    typeof record.api_format === 'string' && record.api_format.trim().length > 0
      ? normalizeApiWireFormat(record.api_format)
      : undefined;
  const defaultModel =
    typeof record.default_model === 'string' && record.default_model.trim().length > 0
      ? normalizeDefaultModel(record.default_model)
      : undefined;
  const models =
    Array.isArray(record.models) && record.models.length > 0
      ? (() => {
          const normalized = normalizeAccountModels(record.models);
          return normalized.length > 0 ? normalized : undefined;
        })()
      : undefined;
  const notes =
    typeof record.notes === 'string' && record.notes.trim().length > 0
      ? normalizeAccountNotes(record.notes)
      : undefined;
  const websiteUrl =
    typeof record.website_url === 'string' && record.website_url.trim().length > 0
      ? normalizeWebsiteUrl(record.website_url)
      : undefined;
  return {
    account_id: record.account_id,
    provider: record.provider,
    auth_mode: record.auth_mode,
    ...(record.label !== undefined ? { label: record.label } : {}),
    ...(record.email !== undefined ? { email: record.email } : {}),
    ...(record.plan_tier !== undefined ? { plan_tier: record.plan_tier } : {}),
    ...(record.scopes !== undefined ? { scopes: [...record.scopes] } : {}),
    ...(baseUrl !== undefined ? { base_url: baseUrl } : {}),
    ...(apiFormat !== undefined ? { api_format: apiFormat } : {}),
    ...(defaultModel !== undefined ? { default_model: defaultModel } : {}),
    ...(models !== undefined ? { models } : {}),
    ...(notes !== undefined ? { notes } : {}),
    ...(websiteUrl !== undefined ? { website_url: websiteUrl } : {}),
    created_at: record.created_at,
    updated_at: record.updated_at,
    ...(record.expires_at !== undefined ? { expires_at: record.expires_at } : {}),
    ...(record.last_usage !== undefined ? { last_usage: { ...record.last_usage } } : {}),
  };
}

function parseSecretPayload(raw: string): AccountSecretPayload {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const accessToken =
        typeof parsed['access_token'] === 'string' && parsed['access_token'].length > 0
          ? parsed['access_token']
          : typeof parsed['api_key'] === 'string' && parsed['api_key'].length > 0
            ? parsed['api_key']
            : typeof parsed['setup_token'] === 'string' && parsed['setup_token'].length > 0
              ? parsed['setup_token']
              : null;
      if (accessToken) {
        return {
          access_token: accessToken,
          ...(typeof parsed['refresh_token'] === 'string' && parsed['refresh_token'].length > 0
            ? { refresh_token: parsed['refresh_token'] }
            : {}),
          token_type:
            typeof parsed['token_type'] === 'string' && parsed['token_type'].length > 0
              ? parsed['token_type']
              : 'Bearer',
          ...(typeof parsed['expires_at'] === 'string' && parsed['expires_at'].length > 0
            ? { expires_at: parsed['expires_at'] }
            : {}),
          ...(typeof parsed['setup_token'] === 'string' && parsed['setup_token'].length > 0
            ? { setup_token: parsed['setup_token'] }
            : {}),
          ...(typeof parsed['api_key'] === 'string' && parsed['api_key'].length > 0
            ? { api_key: parsed['api_key'] }
            : {}),
          ...(typeof parsed['resource_url'] === 'string' && parsed['resource_url'].length > 0
            ? { resource_url: parsed['resource_url'] }
            : {}),
        };
      }
    } catch {
      // Fall through to raw token wrapping
    }
  }
  return { access_token: raw, token_type: 'Bearer' };
}

export class AccountStore {
  readonly configHome: string;
  readonly indexPath: string;
  readonly vault: CredentialVault;

  constructor(options: { configHome?: string | undefined; vault?: CredentialVault | undefined } = {}) {
    this.configHome = options.configHome ? resolve(options.configHome) : resolveConfigHome();
    this.indexPath = join(this.configHome, 'accounts', 'index.json');
    this.vault = options.vault ?? new CredentialVault(undefined, this.configHome);
  }

  #readIndex(): AccountIndexFile {
    if (!existsSync(this.indexPath)) {
      return {
        schema_version: 'themis.accounts.v1',
        updated_at: new Date().toISOString(),
        accounts: [],
      };
    }
    if (lstatSync(this.indexPath).isSymbolicLink()) {
      throw new QuizsError('CONFIG_ERROR', 'Refusing symlink for account index', 2);
    }
    const raw = JSON.parse(readFileSync(this.indexPath, 'utf8')) as Partial<AccountIndexFile>;
    const accounts = Array.isArray(raw.accounts)
      ? raw.accounts.map((item) => sanitizeAccountRecord(item as AccountRecord))
      : [];
    return {
      schema_version: 'themis.accounts.v1',
      updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : new Date().toISOString(),
      accounts,
    };
  }

  #writeIndex(index: AccountIndexFile): void {
    const dir = dirname(this.indexPath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const guard = new SecretGuard();
    guard.assertSafe(index);
    const tmpPath = `${this.indexPath}.${randomUUID()}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(index, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    renameSync(tmpPath, this.indexPath);
  }

  async hasSecret(accountId: string): Promise<boolean> {
    const ref = accountCredentialRef(accountId);
    try {
      await this.vault.use(ref, new SecretGuard(), () => {});
      return true;
    } catch (error) {
      if (error instanceof QuizsError && error.errorClass === 'CREDENTIAL_MISSING') {
        return false;
      }
      return false;
    }
  }

  async list(options: { checkSecrets?: boolean | undefined } = {}): Promise<AccountSummary[]> {
    const index = this.#readIndex();
    const check = options.checkSecrets !== false;
    const nowMs = Date.now();
    const summaries: AccountSummary[] = [];
    for (const rec of index.accounts) {
      const hasSecret = check ? await this.hasSecret(rec.account_id) : true;
      summaries.push({
        ...rec,
        status: computeAccountStatus(rec, hasSecret, nowMs),
        credential_ref: accountCredentialRef(rec.account_id),
      });
    }
    summaries.sort((a, b) => a.account_id.localeCompare(b.account_id));
    return summaries;
  }

  getSync(accountId: string): AccountRecord | null {
    const valid = validateAccountId(accountId);
    const index = this.#readIndex();
    return index.accounts.find((a) => a.account_id === valid) ?? null;
  }

  async get(accountId: string): Promise<AccountRecord | null> {
    return this.getSync(accountId);
  }

  async getWithStatus(accountId: string): Promise<AccountSummary | null> {
    const rec = await this.get(accountId);
    if (!rec) return null;
    const hasSecret = await this.hasSecret(rec.account_id);
    return {
      ...rec,
      status: computeAccountStatus(rec, hasSecret),
      credential_ref: accountCredentialRef(rec.account_id),
    };
  }

  async upsert(record: AccountRecord, secret?: AccountSecretPayload): Promise<AccountRecord> {
    const clean = sanitizeAccountRecord(record);
    if (secret !== undefined) {
      const serialized = JSON.stringify({
        access_token: secret.access_token,
        ...(secret.refresh_token ? { refresh_token: secret.refresh_token } : {}),
        token_type: secret.token_type || 'Bearer',
        ...(secret.expires_at ? { expires_at: secret.expires_at } : {}),
        ...(secret.setup_token ? { setup_token: secret.setup_token } : {}),
        ...(secret.api_key ? { api_key: secret.api_key } : {}),
        ...(secret.resource_url ? { resource_url: secret.resource_url } : {}),
      });
      await this.vault.set(accountCredentialRef(clean.account_id), serialized);
    }
    const index = this.#readIndex();
    const nextAccounts = index.accounts.filter((a) => a.account_id !== clean.account_id);
    nextAccounts.push(clean);
    nextAccounts.sort((a, b) => a.account_id.localeCompare(b.account_id));
    this.#writeIndex({
      schema_version: 'themis.accounts.v1',
      updated_at: new Date().toISOString(),
      accounts: nextAccounts,
    });
    return clean;
  }

  async updateUsage(accountId: string, usage: UsageSnapshot): Promise<AccountRecord> {
    const existing = await this.get(accountId);
    if (!existing) {
      throw new QuizsError('CREDENTIAL_MISSING', `Account "${accountId}" is not registered`, 2);
    }
    const updated: AccountRecord = {
      ...existing,
      updated_at: new Date().toISOString(),
      last_usage: { ...usage },
    };
    return this.upsert(updated);
  }

  async useSecret(
    accountId: string,
    guard: SecretGuard,
    fn: (secret: AccountSecretPayload) => void | Promise<void>,
  ): Promise<void> {
    const ref = accountCredentialRef(accountId);
    await this.vault.use(ref, guard, async (raw) => {
      const payload = parseSecretPayload(raw);
      guard.register(payload.access_token);
      if (payload.refresh_token) guard.register(payload.refresh_token);
      if (payload.setup_token) guard.register(payload.setup_token);
      if (payload.api_key) guard.register(payload.api_key);
      await fn(payload);
    });
  }

  async remove(accountId: string): Promise<{ removed_record: boolean; removed_secret: boolean }> {
    const valid = validateAccountId(accountId);
    const index = this.#readIndex();
    const before = index.accounts.length;
    const remaining = index.accounts.filter((a) => a.account_id !== valid);
    const removedRecord = remaining.length < before;
    if (removedRecord) {
      this.#writeIndex({
        schema_version: 'themis.accounts.v1',
        updated_at: new Date().toISOString(),
        accounts: remaining,
      });
    }
    const removedSecret = await this.vault.remove(accountCredentialRef(valid));
    return { removed_record: removedRecord, removed_secret: removedSecret };
  }
}
