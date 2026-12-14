import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { credentialDelete, credentialRead, credentialWrite } from '@themis/base/native';
import { QuizsError } from '@themis/quizs-contracts';
import { SecretGuard, validateSecret } from './secrets.ts';

export interface CredentialEntry {
  getPassword(): string | null | Promise<string | null>;
  setPassword(value: string): void | Promise<void>;
  deleteCredential(): boolean | Promise<boolean>;
}

export type EntryFactory = (service: string, name: string) => CredentialEntry | Promise<CredentialEntry>;

const PROVIDER_SERVICE = 'Quizs.provider.v1';
const ACCOUNT_SERVICE = 'Quizs.account.v1';
const PROVIDER_REF_RE = /^quizs:provider:([a-z0-9][a-z0-9_.-]{0,95})$/;
const ACCOUNT_REF_RE = /^quizs:account:([a-z0-9][a-z0-9_.-]{0,95})$/;

function resolveVaultConfigHome(explicit?: string): string {
  if (explicit && explicit.trim().length > 0) return resolve(explicit);
  const envHome = process.env['THEMIS_CONFIG_HOME'];
  if (envHome && envHome.trim().length > 0) return resolve(envHome);
  const xdg = process.env['XDG_CONFIG_HOME'];
  if (xdg && xdg.trim().length > 0) return join(resolve(xdg), 'themis');
  return join(homedir(), '.config', 'themis');
}

function parseCredentialRef(ref: string): { service: string; name: string } {
  if (typeof ref !== 'string') {
    throw new QuizsError('CREDENTIAL_REF', 'Expected a named Quizs provider or account credential reference', 2);
  }
  const providerMatch = PROVIDER_REF_RE.exec(ref);
  if (providerMatch) {
    return { service: PROVIDER_SERVICE, name: providerMatch[1]! };
  }
  const accountMatch = ACCOUNT_REF_RE.exec(ref);
  if (accountMatch) {
    return { service: ACCOUNT_SERVICE, name: accountMatch[1]! };
  }
  throw new QuizsError('CREDENTIAL_REF', 'Expected a named Quizs provider or account credential reference', 2);
}

export function validateCredentialReference(ref: string): void {
  parseCredentialRef(ref);
}

async function osEntry(serviceName: string, name: string): Promise<CredentialEntry> {
  if (process.platform !== 'win32') {
    throw new QuizsError('CREDENTIAL_PLATFORM', 'Only Windows credential storage has been qualified', 2);
  }
  const target = `${name}.${serviceName}`;
  return {
    async getPassword() {
      const blob = await credentialRead(target);
      if (blob === null) return null;
      return blob.toString('utf16le');
    },
    async setPassword(value: string) {
      const ok = await credentialWrite(target, Buffer.from(value, 'utf16le'));
      if (!ok) throw new Error('System credential write failed');
    },
    async deleteCredential() {
      return await credentialDelete(target);
    },
  };
}

function assertNotSymlink(targetPath: string): void {
  if (!existsSync(targetPath)) return;
  const lst = lstatSync(targetPath);
  if (lst.isSymbolicLink()) {
    throw new QuizsError('CREDENTIAL_UNAVAILABLE', 'Refusing symlink in private vault', 2);
  }
}

function createFileEntry(configHome?: string): EntryFactory {
  return (serviceName: string, name: string): CredentialEntry => {
    const vaultDir = join(resolveVaultConfigHome(configHome), 'vault');
    const filePath = join(vaultDir, `${serviceName}.${name}.secret`);
    return {
      getPassword() {
        assertNotSymlink(vaultDir);
        if (!existsSync(filePath)) return null;
        assertNotSymlink(filePath);
        const st = statSync(filePath);
        if (!st.isFile()) return null;
        if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) {
          throw new QuizsError('CREDENTIAL_UNAVAILABLE', 'Private vault file has permissive mode', 2);
        }
        const raw = readFileSync(filePath, 'utf8');
        return raw.length > 0 ? raw : null;
      },
      setPassword(value: string) {
        mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
        assertNotSymlink(vaultDir);
        if (process.platform !== 'win32') {
          try {
            chmodSync(vaultDir, 0o700);
          } catch {
            // best effort
          }
        }
        assertNotSymlink(filePath);
        const tmpFile = `${filePath}.${randomUUID()}.tmp`;
        writeFileSync(tmpFile, value, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        try {
          chmodSync(tmpFile, 0o600);
        } catch {
          // Windows chmod is advisory
        }
        renameSync(tmpFile, filePath);
      },
      deleteCredential() {
        assertNotSymlink(vaultDir);
        if (!existsSync(filePath)) return false;
        assertNotSymlink(filePath);
        unlinkSync(filePath);
        return true;
      },
    };
  };
}

function defaultEntryFactory(configHome?: string): EntryFactory {
  const mode = process.env['THEMIS_VAULT_BACKEND']?.trim().toLowerCase();
  if (mode === 'file' || (mode !== 'system' && process.platform !== 'win32')) {
    return createFileEntry(configHome);
  }
  return osEntry;
}

/** Named credential boundary with no enumeration, env, or command-line fallback. */
export class CredentialVault {
  readonly #factory: EntryFactory;
  constructor(factory?: EntryFactory, configHome?: string) {
    this.#factory = factory ?? defaultEntryFactory(configHome);
  }

  async #entry(ref: string): Promise<CredentialEntry> {
    const { service, name } = parseCredentialRef(ref);
    try {
      return await this.#factory(service, name);
    } catch {
      throw new QuizsError('CREDENTIAL_UNAVAILABLE', 'System credential store is unavailable', 2);
    }
  }

  async set(ref: string, value: string): Promise<void> {
    parseCredentialRef(ref);
    validateSecret(value);
    const entry = await this.#entry(ref);
    try {
      await entry.setPassword(value);
    } catch {
      throw new QuizsError('CREDENTIAL_UNAVAILABLE', 'System credential write failed', 2);
    }
  }

  async remove(ref: string): Promise<boolean> {
    const entry = await this.#entry(ref);
    try {
      return await entry.deleteCredential();
    } catch {
      throw new QuizsError('CREDENTIAL_UNAVAILABLE', 'System credential deletion failed', 2);
    }
  }

  async use(ref: string, guard: SecretGuard, authenticate: (value: string) => void | Promise<void>): Promise<void> {
    const entry = await this.#entry(ref);
    let value: string | null;
    try {
      value = await entry.getPassword();
    } catch {
      throw new QuizsError('CREDENTIAL_UNAVAILABLE', 'System credential read failed', 2);
    }
    if (value === null) throw new QuizsError('CREDENTIAL_MISSING', 'Named Quizs credential is missing', 2);
    validateSecret(value);
    guard.register(value);
    try {
      const returned: unknown = await authenticate(value);
      if (returned !== undefined) throw new Error('Authentication callback returned a value');
    } catch {
      throw new QuizsError('CREDENTIAL_BOUNDARY', 'Credential authentication boundary failed', 6);
    }
    // JavaScript strings are GC-managed; no secure erasure claim is made.
  }
}
