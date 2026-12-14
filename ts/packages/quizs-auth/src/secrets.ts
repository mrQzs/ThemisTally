import { QuizsError } from '@themis/quizs-contracts';

const DEFAULT_MAX_SECRET_CHARS = 16384;

const OAUTH_TOKEN_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/i,
  /\bsk-ant-(?:oat|api)[A-Za-z0-9._-]{8,}/,
  /\bsk-proj-[A-Za-z0-9_-]{12,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
  /\b(?:themis_stub_(?:atok|rtok)|oauth_tok|setup_tok)_[A-Za-z0-9._-]{8,}/,
  /"?(?:access_token|refresh_token|setup_token|id_token)"?\s*[:=]\s*"[^"\s]{8,}"/i,
];

const SENSITIVE_TOKEN_KEYS = new Set([
  'access_token',
  'refresh_token',
  'setup_token',
  'id_token',
]);

export function validateSecret(value: string, maxLength = DEFAULT_MAX_SECRET_CHARS): void {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > maxLength ||
    !value.isWellFormed() ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new QuizsError(
      'CREDENTIAL_INPUT',
      `Credential must be 1..${maxLength} UTF-16 units without control characters`,
      2,
    );
  }
}

export function containsOAuthOrBearerToken(text: string): boolean {
  for (const pattern of OAUTH_TOKEN_PATTERNS) {
    if (pattern.test(text)) return true;
  }
  return false;
}

/** A publication guard for explicitly registered secrets, not a general information-flow proof. */
export class SecretGuard {
  #patterns = new Set<string>();
  #secrets = new Set<string>();

  #addPatternsFor(value: string): void {
    for (const form of new Set([value, value.normalize('NFC'), value.normalize('NFD')])) {
      this.#patterns.add(form);
      let escaped = form;
      for (let i = 0; i < 3; i++) {
        escaped = JSON.stringify(escaped).slice(1, -1);
        this.#patterns.add(escaped);
      }
      this.#patterns.add(encodeURIComponent(form));
      this.#patterns.add(Buffer.from(form).toString('base64'));
      this.#patterns.add(Buffer.from(form).toString('base64url'));
      this.#patterns.add(
        form
          .split('')
          .map((c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
          .join(''),
      );
    }
  }

  register(value: string): void {
    validateSecret(value);
    if (this.#secrets.has(value)) return;
    if (this.#secrets.size >= 16) throw new QuizsError('CREDENTIAL_LIMIT', 'At most 16 credentials may be active', 2);
    this.#secrets.add(value);
    this.#addPatternsFor(value);

    if (/^Bearer\s+/i.test(value)) {
      const bare = value.replace(/^Bearer\s+/i, '').trim();
      if (bare.length > 0) this.#addPatternsFor(bare);
    }

    if (value.trimStart().startsWith('{')) {
      try {
        const parsed = JSON.parse(value) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const key of SENSITIVE_TOKEN_KEYS) {
            const inner = (parsed as Record<string, unknown>)[key];
            if (typeof inner === 'string' && inner.length > 0) {
              this.#addPatternsFor(inner);
            }
          }
        }
      } catch {
        // Non-JSON credential string
      }
    }
  }

  assertSafe(value: unknown): void {
    const active = new WeakSet<object>();
    let nodes = 0;
    let bytes = 0;
    const invalid = () => new QuizsError('SECRET_SCAN_INPUT', 'Value cannot be checked safely', 6);
    const text = (input: string) => {
      bytes += Buffer.byteLength(input);
      if (bytes > 16 * 1024 * 1024) throw invalid();
      for (const pattern of this.#patterns) {
        if (input.includes(pattern)) {
          throw new QuizsError('SECRET_BOUNDARY', 'Managed secret reached a forbidden boundary', 6);
        }
      }
      if (containsOAuthOrBearerToken(input)) {
        throw new QuizsError('SECRET_BOUNDARY', 'OAuth or bearer token reached a forbidden boundary', 6);
      }
    };
    const visit = (item: unknown, depth: number): void => {
      if (++nodes > 100000 || depth > 64) throw invalid();
      if (typeof item === 'string') {
        text(item);
        return;
      }
      if (
        item === null ||
        item === undefined ||
        typeof item === 'boolean' ||
        typeof item === 'number' ||
        typeof item === 'bigint'
      ) {
        return;
      }
      if (typeof item !== 'object') throw invalid();
      if (item instanceof Uint8Array) {
        text(Buffer.from(item).toString('utf8'));
        return;
      }
      if (active.has(item)) throw invalid();
      active.add(item);
      if (item instanceof Map) {
        for (const [entryKey, entryValue] of item.entries()) {
          visit(entryKey, depth + 1);
          if (
            typeof entryKey === 'string' &&
            SENSITIVE_TOKEN_KEYS.has(entryKey.toLowerCase()) &&
            typeof entryValue === 'string' &&
            entryValue.trim().length > 0
          ) {
            throw new QuizsError('SECRET_BOUNDARY', 'Sensitive token field reached a forbidden boundary', 6);
          }
          visit(entryValue, depth + 1);
        }
      } else if (item instanceof Set) {
        for (const entryValue of item.values()) {
          visit(entryValue, depth + 1);
        }
      }
      let hasAccessor = false;
      for (const key of Reflect.ownKeys(item)) {
        const keyStr = typeof key === 'symbol' ? (key.description ?? '') : key;
        text(keyStr);
        const descriptor = Object.getOwnPropertyDescriptor(item, key)!;
        if (descriptor.get || descriptor.set) {
          hasAccessor = true;
          continue;
        }
        if (
          typeof key === 'string' &&
          SENSITIVE_TOKEN_KEYS.has(key.toLowerCase()) &&
          typeof descriptor.value === 'string' &&
          descriptor.value.trim().length > 0
        ) {
          throw new QuizsError('SECRET_BOUNDARY', 'Sensitive token field reached a forbidden boundary', 6);
        }
        visit(descriptor.value, depth + 1);
      }
      if (hasAccessor) throw invalid();
      active.delete(item);
    };
    visit(value, 0);
  }
}
