import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { realpathSync, readFileSync, readdirSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, sep } from 'node:path';
import { canonicalJson, parseJson } from '@themis/quizs-base/encoding';
import { QuizsError, SCHEMA_VERSION } from '@themis/quizs-contracts';
import { toolDefinitions } from '@themis/quizs-tools';

async function shared(specifier: string): Promise<Record<string, any>> {
  let url: string | undefined;
  try { url = import.meta.resolve(specifier); } catch { /* asserted below */ }
  assert.ok(url, `Required shared package export is unavailable: ${specifier}`);
  const path = realpathSync(fileURLToPath(url));
  const workspace = realpathSync(resolve('packages')) + sep;
  assert.ok(path.startsWith(workspace), `Shared export resolved outside the TT workspace: ${specifier}`);
  return import(url);
}

test('shared contracts own the runtime error identity and retain strict UTC validation', async () => {
  const api = await shared('@themis/contracts/quizs');
  assert.equal(api.SCHEMA_VERSION, SCHEMA_VERSION);
  assert.equal(api.QuizsError, QuizsError, 'the core must consume the shared error class');
  const validator = api.createSchemaValidator().compile({type: 'string', format: 'date-time'});
  assert.equal(validator('2026-10-25T00:00:00.000Z'), true);
  for (const value of ['2026-02-30T00:00:00.000Z', '2026-10-25T00:00:00Z', '2026-10-25T00:00:00.000+00:00', 0]) {
    assert.equal(validator(value), false, `invalid UTC value accepted: ${value}`);
  }
  const strict = api.createSchemaValidator().compile({type: 'object', properties: {count: {type: 'integer'}}, required: ['count'], additionalProperties: false});
  const wrong = {count: '1', injected: true};
  assert.equal(strict(wrong), false);
  assert.deepEqual(wrong, {count: '1', injected: true}, 'validation must not repair input');
});

test('shared JCS is the actual strict encoder used by Quizs without changing frozen bytes', async () => {
  const api = await shared('@themis/base/jcs');
  assert.equal(api.canonicalJson, canonicalJson, 'do not retain a second local JCS implementation');
  assert.equal(api.parseJson, parseJson);
  assert.equal(api.canonicalJson({'\ue000': 1, '😀': 2, a: [-0, 'e\u0301', 'é']}), '{"a":[0,"é","é"],"😀":2,"":1}');
  assert.throws(() => api.parseJson('{"a":1,"\\u0061":2}'), /duplicate/i);
  assert.throws(() => api.canonicalJson(['\ud800']), /Unicode/);
});

test('shared SQLite opens a real durable connection and rolls back failed writes', async () => {
  const api = await shared('@themis/base/sqlite');
  const db = api.openSqlite(':memory:', {timeout: 100});
  try {
    assert.equal(db.pragma('foreign_keys', {simple: true}), 1);
    assert.equal(db.pragma('synchronous', {simple: true}), 2);
    db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY)');
    assert.throws(() => db.transaction(() => { db.prepare('INSERT INTO items VALUES (1)').run(); throw new Error('rollback sentinel'); }).immediate(), /rollback sentinel/);
    assert.equal((db.prepare('SELECT COUNT(*) n FROM items').get() as {n: number}).n, 0);
  } finally { db.close(); }
});

test('upstream strict schema consumer accepts the Quizs bundle and preserves all root quizs-* and legacy schemas', async () => {
  const path = pathToFileURL(resolve('packages/contracts/test/schemas.ts')).href;
  const {newAjv} = await import(path);
  const {registerQuizsFormats} = await import('@themis/contracts/quizs/schema');
  for (const name of readdirSync('packages/contracts/schemas').filter(name => name.endsWith('.schema.json'))) {
    const schema = JSON.parse(readFileSync(resolve('packages/contracts/schemas', name), 'utf8'));
    assert.doesNotThrow(() => newAjv().compile(schema), `upstream consumer rejected ${name}`);
  }
  const rootQuizsSchemas = readdirSync('../schemas').filter(name => name.startsWith('quizs-') && name.endsWith('.json')).sort();
  assert.ok(rootQuizsSchemas.includes('quizs-v2-launch-manifest.schema.json'));
  assert.ok(rootQuizsSchemas.includes('quizs-v2-tools.schema.json'));
  for (const name of [...rootQuizsSchemas, 'plugin-lock-v1.schema.json', 'plugin-manifest-v1.schema.json']) {
    const schema = JSON.parse(readFileSync(resolve('../schemas', name), 'utf8'));
    assert.doesNotThrow(() => registerQuizsFormats(newAjv()).compile(schema), `upstream consumer rejected ${name}`);
  }
});

test('shared tool contracts are consumed unchanged and their returned definitions cannot be rewritten', async () => {
  const api = await shared('@themis/contracts/quizs');
  assert.equal(typeof api.simulatedToolDefinitions, 'function', 'tool parameters must be owned by shared contracts');
  const expected = api.simulatedToolDefinitions().sort((a: {name: string}, b: {name: string}) => a.name.localeCompare(b.name));
  assert.deepEqual(toolDefinitions(['read', 'write', 'ls']), expected);
  expected[0].schema.properties.injected = {type: 'string'};
  assert.notDeepEqual(api.simulatedToolDefinitions(), expected);
  const read = api.simulatedToolDefinitions().find((x: {name: string}) => x.name === 'read');
  const validate = api.createSchemaValidator().compile(read.schema);
  assert.equal(validate({path: 'a.txt'}), true);
  assert.equal(validate({path: 'a.txt', injected: true}), false);
});

test('shared object publication checks existing bytes and bounded reads reject oversized or corrupt objects', async () => {
  const api = await shared('@themis/base/objects');
  const parent = resolve('.quizs-test'), directory = resolve(parent, `shared-object-${randomUUID()}`);
  assert.ok(directory.startsWith(parent + sep));
  mkdirSync(directory, {recursive: true});
  try {
    let checks = 0;
    const checkText = () => { checks++; };
    const ref = api.publishObject(directory, '原文\r\n', 4096, checkText);
    assert.equal(api.readObject(directory, ref, 4096, checkText), '原文\r\n');
    assert.ok(checks >= 2);
    assert.equal(api.publishObject(directory, '原文\r\n', 4096, checkText), ref);
    assert.throws(() => api.readObject(directory, ref, 1), /limit/);
    writeFileSync(resolve(directory, ref), 'corrupt');
    assert.throws(() => api.publishObject(directory, '原文\r\n', 4096), /digest/);
    assert.throws(() => api.readObject(directory, '../escape', 4096), /reference/);
  } finally { rmSync(parent, {recursive: true, force: true}); }
});
