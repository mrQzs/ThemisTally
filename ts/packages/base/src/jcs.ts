import canonicalize from 'canonicalize';
import { createHash } from 'node:crypto';

export function validateJson(value: unknown, depth = 0, seen = new Set<object>()): void {
  if (depth > 64) throw new Error('JSON nesting exceeds 64 levels');
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'string') {
    if (!value.isWellFormed()) throw new Error('Invalid Unicode');
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
      throw new Error('Non-finite or unsafe JSON number');
    }
    return;
  }
  if (typeof value !== 'object') throw new Error('Non-JSON value');
  if (depth >= 64) throw new Error('JSON nesting exceeds 64 levels');
  if (seen.has(value)) throw new Error('Cyclic JSON');
  if (Array.isArray(value) && Object.getPrototypeOf(value) !== Array.prototype) throw new Error('JSON requires plain arrays');
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new Error('JSON requires plain objects');
  }
  seen.add(value);
  const keys=Reflect.ownKeys(value),array=Array.isArray(value);
  if(array&&keys.length!==value.length+1)throw new Error('Sparse or extended JSON array');
  for (const key of keys) {
    if(array&&key==='length')continue;
    if(typeof key!=='string')throw new Error('JSON keys must be strings');
    if (!key.isWellFormed()) throw new Error('Invalid Unicode key');
    const descriptor=Object.getOwnPropertyDescriptor(value,key)!;
    if(!descriptor.enumerable||!Object.hasOwn(descriptor,'value'))throw new Error('JSON requires enumerable data properties');
    if(array&&(!/^(0|[1-9][0-9]*)$/.test(key)||Number(key)>=value.length))throw new Error('Extended JSON array');
    validateJson(descriptor.value, depth + 1, seen);
  }
  seen.delete(value);
}

export function parseJson(text: string, maxBytes = 4 * 1024 * 1024): unknown {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 8 * 1024 * 1024) throw new RangeError('Invalid JSON byte limit');
  if (Buffer.byteLength(text) > maxBytes) throw new Error(`JSON exceeds ${maxBytes / (1024 * 1024)} MiB`);
  // Native parsing checks grammar; the original text remains available for duplicate detection.
  const value: unknown = JSON.parse(text);
  const tokens = jsonTokens(text);
  const stack: (Set<string> | null)[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token === '{' || token === '[') {
      stack.push(token === '{' ? new Set() : null);
      if (stack.length > 64) throw new Error('JSON nesting exceeds 64 levels');
    } else if (token === '}' || token === ']') stack.pop();
    else if (token.startsWith('"') && tokens[i + 1] === ':') {
      const keys = stack.at(-1)!;
      const key = JSON.parse(token) as string;
      if (keys?.has(key)) throw new Error('Duplicate JSON key');
      keys?.add(key);
    }
  }
  validateJson(value);
  return value;
}


function jsonTokens(text:string):string[] {
  const tokens:string[]=[];
  // JSON.parse already checked grammar; iterative string scanning avoids regex stack overflow at large approved limits.
  for(let i=0;i<text.length;){
    const start=i,character=text[i]!;
    if(/\s/.test(character)){i++;continue;}
    if(character==='"'){
      i++;
      while(i<text.length){
        if(text[i]==='\\'){i+=2;continue;}
        if(text[i++]==='"')break;
      }
    }else if('{}[]:,'.includes(character))i++;
    else while(i<text.length&&!/[\s{}\[\]:,]/.test(text[i]!))i++;
    tokens.push(text.slice(start,i));
  }
  return tokens;
}

export function canonicalJson(value: unknown): string {
  validateJson(value);
  return canonicalize(value)!;
}

export function byteDigest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function encodeJsonl(value: unknown): string {
  validateJson(value);
  return JSON.stringify(value).replace(/[\u0085\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n';
}

export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}
