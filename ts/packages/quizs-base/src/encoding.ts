import {createHash} from 'node:crypto';
import {canonicalJson} from '@themis/base/jcs';
export {validateJson,parseJson,canonicalJson,byteDigest,decodeUtf8,encodeJsonl as encodeEvent} from '@themis/base/jcs';

export function digest(domain: string, value: unknown): string {
  return createHash('sha256').update(canonicalJson([domain, 'quizs.prototype.v1', value]), 'utf8').digest('hex');
}

