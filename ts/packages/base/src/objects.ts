import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {byteDigest, decodeUtf8} from './jcs.ts';

export type ObjectErrorCode = 'OBJECT_MISSING' | 'OBJECT_CORRUPT' | 'OBJECT_BUDGET' | 'OBJECT_REFERENCE';
export class ObjectStoreError extends Error {
  readonly code: ObjectErrorCode;
  constructor(code: ObjectErrorCode, message: string) { super(message); this.code = code; }
}
export type CheckText = (text: string) => void;

export function readBoundedFile(path: string, maxBytes: number): Buffer {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError('Invalid object byte limit');
  let fd: number;
  try { fd = fs.openSync(path, 'r'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ObjectStoreError('OBJECT_MISSING', 'Referenced file is missing');
    throw error;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new ObjectStoreError('OBJECT_CORRUPT', 'Object is not a regular file');
    if (stat.size > maxBytes) throw new ObjectStoreError('OBJECT_BUDGET', 'Object byte limit exceeded');
    const buffer = Buffer.alloc(stat.size + 1); let length = 0;
    while (length < buffer.length) {
      const count = fs.readSync(fd, buffer, length, buffer.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > maxBytes) throw new ObjectStoreError('OBJECT_BUDGET', 'Object byte limit exceeded');
    if (length !== stat.size) throw new ObjectStoreError('OBJECT_CORRUPT', 'Object size changed during read');
    return buffer.subarray(0, length);
  } finally { fs.closeSync(fd); }
}

export function readObject(directory: string, ref: string, maxBytes: number, checkText?: CheckText): string {
  if (!/^[0-9a-f]{64}$/.test(ref)) throw new ObjectStoreError('OBJECT_REFERENCE', 'Invalid object reference');
  const bytes = readBoundedFile(join(directory, ref), maxBytes);
  if (byteDigest(bytes) !== ref) throw new ObjectStoreError('OBJECT_CORRUPT', 'Object digest mismatch');
  const text = decodeUtf8(bytes); checkText?.(text); return text;
}

/** Immutable publication: sync bytes, link without replacement, verify the winner, clean the temporary file. */
export function publishObject(directory: string, text: string, maxBytes: number, checkText?: CheckText): string {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError('Invalid object byte limit');
  checkText?.(text);
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > maxBytes) throw new ObjectStoreError('OBJECT_BUDGET', 'Object byte limit exceeded');
  const ref = byteDigest(bytes), target = join(directory, ref);
  if (fs.existsSync(target)) { readObject(directory, ref, maxBytes, checkText); return ref; }
  const temporary = join(directory, `.tmp-${randomUUID()}`), fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { fs.linkSync(temporary, target); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    readObject(directory, ref, maxBytes, checkText);
  } finally { fs.unlinkSync(temporary); }
  // Node has no portable Windows directory-fsync guarantee; qualification must retain that limit.
  if (process.platform !== 'win32') {
    const directoryFd = fs.openSync(directory, 'r');
    try { fs.fsyncSync(directoryFd); } finally { fs.closeSync(directoryFd); }
  }
  return ref;
}
