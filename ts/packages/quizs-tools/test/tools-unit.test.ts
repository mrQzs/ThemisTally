import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SessionStore } from '@themis/quizs-base/store';
import { QuizsError } from '@themis/quizs-contracts';
import { executeSimulated, preflight, previewText, toolDefinitions, validateFiles } from '@themis/quizs-tools';
import { OutputCapture, validateOutputLimits } from '@themis/quizs-tools/command-output';
import {
  authorizeCommand,
  bashCommandContract,
  validateCommandProfile,
  windowsCommandLine,
  type CommandProfile,
} from '@themis/quizs-tools/command-policy';
import { validateWorktreePath } from '@themis/quizs-tools/windows-path';

const SAMPLE_PROFILE: CommandProfile = {
  python: 'C:\\Python312\\python.exe',
  git: 'C:\\Program Files\\Git\\cmd\\git.exe',
  node: 'C:\\Program Files\\nodejs\\node.exe',
  pythonScripts: true,
  gitConfig: { 'core.autocrlf': 'false' },
};

describe('@themis/quizs-tools unit suite', () => {
  test('validateWorktreePath accepts clean relative paths and rejects Windows device/traversal/trailing forms', () => {
    expect(() => validateWorktreePath('.')).not.toThrow();
    expect(() => validateWorktreePath('src/utils/helper.ts')).not.toThrow();

    for (const bad of ['CON', 'NUL.txt', 'com1', 'LPT³', 'dir/file.', 'dir/file ', 'a<b>c', '../escape', '/abs/path']) {
      expect(() => validateWorktreePath(bad), bad).toThrow(QuizsError);
    }
  });

  test('command-policy validates profile, allows safe pytest/git commands, and blocks dangerous flags', () => {
    expect(() => validateCommandProfile(SAMPLE_PROFILE)).not.toThrow();
    expect(bashCommandContract()).toContain('status');

    const okPytest = authorizeCommand(['python', '-m', 'pytest', '-q', 'tests/test_a.py'], SAMPLE_PROFILE);
    expect(okPytest.kind).toBe('allowed');

    const badPytestFlag = authorizeCommand(['python', '-m', 'pytest', '-o', 'addopts='], SAMPLE_PROFILE);
    expect(badPytestFlag).toMatchObject({ kind: 'denied', reason: 'OPTION' });

    const okGit = authorizeCommand(['git', 'status', '--short'], SAMPLE_PROFILE);
    expect(okGit.kind).toBe('allowed');

    const badGitWrite = authorizeCommand(['git', 'push', 'origin', 'main'], SAMPLE_PROFILE);
    expect(badGitWrite).toMatchObject({ kind: 'denied', reason: 'SUBCOMMAND' });

    const badGitSig = authorizeCommand(['git', 'log', '--format=%G?'], SAMPLE_PROFILE);
    expect(badGitSig).toMatchObject({ kind: 'denied', reason: 'VALUE' });

    const badNodeFlag = authorizeCommand(['node', '--eval', '1+1'], SAMPLE_PROFILE);
    expect(badNodeFlag).toMatchObject({ kind: 'denied', reason: 'OPTION' });

    expect(windowsCommandLine(['a', 'hello world', 'x"y\\'])).toBe('a "hello world" "x\\"y\\\\"');
  });

  test('OutputCapture enforces raw/summary/envelope bounds and publishes to SessionStore', () => {
    const limits = { raw_bytes: 128, summary_bytes: 64, envelope_bytes: 4096 };
    expect(() => validateOutputLimits(limits, 65_536)).not.toThrow();
    expect(() => validateOutputLimits({ raw_bytes: 128, summary_bytes: 4000, envelope_bytes: 4096 }, 65_536)).toThrow(
      QuizsError,
    );

    const capture = new OutputCapture(limits);
    expect(capture.push('stdout', Buffer.from('A'.repeat(100), 'utf8'))).toBe('continue');
    expect(capture.push('stderr', Buffer.from('B'.repeat(100), 'utf8'))).toBe('stop');
    expect(capture.overflowed).toBe(true);

    const tmp = mkdtempSync(join(tmpdir(), 'quizs-tools-out-'));
    const store = new SessionStore(tmp);
    try {
      const env = capture.publish(store);
      expect(env.schema_version).toBe('quizs.command-output.v1');
      expect(env.raw_truncated).toBe(true);
      expect(env.stdout.truncated).toBe(true);
      expect(store.getObject(env.object_ref)).toContain('quizs.command-output-object.v1');
    } finally {
      store.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('simulated tool helpers validate, preflight, execute read/write/ls, and preview UTF-8 safely', () => {
    const defs = toolDefinitions(['write', 'read', 'ls']);
    expect(defs.map((d) => d.name)).toEqual(['ls', 'read', 'write']);

    const cwd = join(tmpdir(), 'sim-cwd');
    const ro = join(cwd, 'readonly');
    const files = validateFiles({ 'src/a.txt': 'alpha', 'readonly/ro.txt': 'locked' }, cwd, ro);
    const usedIds = new Set<string>();
    const validated = preflight(
      [
        { id: 'c1', name: 'read', arguments: '{"path":"src/a.txt"}' },
        { id: 'c2', name: 'write', arguments: '{"path":"src/b.txt","content":"beta"}' },
        { id: 'c3', name: 'ls', arguments: '{"path":"src"}' },
      ],
      defs,
      cwd,
      ro,
      usedIds,
    );
    expect(executeSimulated(validated[0]!, files)).toBe('alpha');
    expect(JSON.parse(executeSimulated(validated[1]!, files))).toEqual({ written_bytes: 4 });
    expect(JSON.parse(executeSimulated(validated[2]!, files))).toEqual(['src/a.txt', 'src/b.txt']);

    // Writing inside readonlyRoot is denied
    expect(() =>
      preflight([{ id: 'c4', name: 'write', arguments: '{"path":"readonly/x.txt","content":"no"}' }], defs, cwd, ro, usedIds),
    ).toThrow(QuizsError);

    // UTF-8 safe preview truncation (never splits multi-byte code point)
    const preview = previewText('你好世界', 4);
    expect(preview.truncated).toBe(true);
    expect(preview.preview).toBe('你');
  });
});
