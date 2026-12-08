import { credentialDelete, credentialRead, credentialWrite } from '@themis/base/native';
import { QuizsError } from '@themis/quizs-contracts';
import { SecretGuard, validateSecret } from './secrets.ts';

interface CredentialEntry {
  getPassword(): string | null | Promise<string | null>;
  setPassword(value: string): void | Promise<void>;
  deleteCredential(): boolean | Promise<boolean>;
}
type EntryFactory = (service: string, name: string) => CredentialEntry | Promise<CredentialEntry>;
const service = 'Quizs.provider.v1';
function nameFor(ref: string): string {
  if (typeof ref !== 'string' || !/^quizs:provider:[a-z0-9][a-z0-9_.-]{0,95}$/.test(ref)) {
    throw new QuizsError('CREDENTIAL_REF', 'Expected a named Quizs provider credential reference', 2);
  }
  return ref.slice('quizs:provider:'.length);
}
export function validateCredentialReference(ref: string): void {
  nameFor(ref);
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
/** No enumeration, file, environment, or command-line secret fallback exists. */
export class CredentialVault {
  readonly #factory: EntryFactory;
  constructor(factory: EntryFactory = osEntry) {
    this.#factory = factory;
  }
  async #entry(ref: string): Promise<CredentialEntry> {
    const name = nameFor(ref);
    try {
      return await this.#factory(service, name);
    } catch {
      throw new QuizsError('CREDENTIAL_UNAVAILABLE', 'System credential store is unavailable', 2);
    }
  }
  async set(ref: string, value: string): Promise<void> {
    nameFor(ref);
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
