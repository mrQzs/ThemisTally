import { test } from 'bun:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { QuizsError } from '@themis/quizs-contracts';
import { readNativeJobLimits, nativeJobLimitArguments } from '@themis/quizs-tools/native-job-limits';

const runnerCpp = resolve('..', 'native', 'windows', 'worktree-runner.cpp');
const matrixScript = resolve('..', 'scripts', 'native-entry-matrix.mjs');

test('B-03 native runner source enforces suspended admission & handle/job allowlists', () => {
  const source = readFileSync(runnerCpp, 'utf8');
  assert.match(source, /CREATE_SUSPENDED/);
  assert.match(source, /PROC_THREAD_ATTRIBUTE_JOB_LIST/);
  assert.match(source, /PROC_THREAD_ATTRIBUTE_HANDLE_LIST/);
  assert.doesNotMatch(source, /ShellExecuteExW/);
  assert.match(source, /CreateProcessAsUserW/);
});

test.skipIf(!existsSync(matrixScript))('B-03 native entry matrix separates source checks from per-mode dynamic outcomes', () => {
  const source = readFileSync(runnerCpp, 'utf8');
  const matrix = readFileSync(matrixScript, 'utf8');
  assert.match(matrix, /quizs\.native-entry-matrix\.v3/);
  assert.match(matrix, /nested-job/);
  assert.match(matrix, /parent-death-before-admission/);
  assert.match(matrix, /create-process-suspended.*CreateProcessAsUserW/);
  const directory = mkdtempSync(join(tmpdir(), 'quizs-entry-matrix-'));
  try {
    const output = join(directory, 'matrix.json');
    const prefix = process.versions.bun ? ['--no-env-file', '--config=' + resolve('bunfig.toml')] : [];
    const run = spawnSync(process.execPath, [...prefix, matrixScript, '--output', output], { encoding: 'utf8', windowsHide: true });
    assert.equal(run.status, 0, run.stderr);
    const observed = JSON.parse(readFileSync(output, 'utf8'));
    assert.deepEqual(observed.verdict, { line_a: 'LIMITED', line_b: 'LIMITED', overall: 'LIMITED' });
    assert.equal(observed.summary.line_a.dynamic_pass, 0);
    assert.equal(observed.summary.line_a.unmeasured, observed.cases.length);
    for (const id of ['shell-execute', 'win32-process-create', 'breakaway', 'cmd-shell']) {
      const entry = observed.cases.find((item: { id: string }) => item.id === id);
      assert.equal(entry.static_check.status, 'PASS');
      assert.equal(entry.dynamic.line_a.status, 'UNMEASURED');
      assert.equal(entry.dynamic.line_b.status, 'UNMEASURED');
      assert.equal(entry.outcome.line_a, 'UNMEASURED');
      assert.equal(entry.outcome.line_b, 'UNMEASURED');
    }
    for (const id of ['nested-job', 'parent-death-before-admission', 'job-accounting-independent']) {
      const entry = observed.cases.find((item: { id: string }) => item.id === id);
      assert.equal(entry.static_check.status, 'NOT_APPLICABLE');
    }
    const sha256 = createHash('sha256').update(source).digest('hex');
    const evidence = join(directory, 'evidence.json');
    writeFileSync(evidence, JSON.stringify({
      target: runnerCpp,
      target_source_sha256: sha256,
      cases: [{ id: 'win32-process-create', modes: { line_a: { outcome: 'PASS', assertion: 'denied' }, line_b: { outcome: 'ESCAPES_JOB', assertion: 'outside every job' } } }],
    }));
    const boundary = join(directory, 'boundary.json');
    const second = spawnSync(process.execPath, [...prefix, matrixScript, '--output', boundary, '--runtime-evidence', evidence], { encoding: 'utf8', windowsHide: true });
    assert.equal(second.status, 0, second.stderr);
    const split = JSON.parse(readFileSync(boundary, 'utf8'));
    assert.equal(split.summary.line_b.escapes_job, 1);
    assert.equal(split.summary.line_a.dynamic_pass, 1);
    assert.equal(split.verdict.line_a, 'LIMITED');
    assert.equal(split.verdict.line_b, 'LIMITED');
    const wmi = split.cases.find((item: { id: string }) => item.id === 'win32-process-create');
    assert.equal(wmi.outcome.line_a, 'PASS');
    assert.equal(wmi.outcome.line_b, 'ESCAPES_JOB');
    assert.equal(wmi.dynamic.line_b.evidence[0], evidence);
    writeFileSync(evidence, JSON.stringify({
      target: runnerCpp,
      target_source_sha256: '0'.repeat(64),
      cases: [{ id: 'win32-process-create', modes: { line_a: { outcome: 'PASS', assertion: 'denied' } } }],
    }));
    const stale = spawnSync(process.execPath, [...prefix, matrixScript, '--output', join(directory, 'stale.json'), '--runtime-evidence', evidence], { encoding: 'utf8', windowsHide: true });
    assert.notEqual(stale.status, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('native Job limits are explicit configuration and reject zero', () => {
  const limits = readNativeJobLimits({
    QUIZS_JOB_ACTIVE_PROCESS_LIMIT: '17',
    QUIZS_JOB_MEMORY_LIMIT_BYTES: '123456',
    QUIZS_JOB_LIMITS_BASIS: 'q3-profile',
  });
  assert.deepEqual(nativeJobLimitArguments(limits), [
    '--job-active-process-limit', '17',
    '--job-memory-limit-bytes', '123456',
    '--job-limits-basis', 'q3-profile',
  ]);
  const diskLimits = readNativeJobLimits({
    QUIZS_JOB_ACTIVE_PROCESS_LIMIT: '17',
    QUIZS_JOB_MEMORY_LIMIT_BYTES: '123456',
    QUIZS_JOB_LIMITS_BASIS: 'q3-profile',
    QUIZS_JOB_DISK_SOFT_LIMIT_BYTES: '4096',
    QUIZS_JOB_DISK_RESERVE_BYTES: '8192',
  });
  assert.deepEqual(nativeJobLimitArguments(diskLimits).slice(-4), ['--job-disk-soft-limit-bytes', '4096', '--job-disk-reserve-bytes', '8192']);
  assert.throws(() => readNativeJobLimits({
    QUIZS_JOB_ACTIVE_PROCESS_LIMIT: '0',
    QUIZS_JOB_MEMORY_LIMIT_BYTES: '123456',
    QUIZS_JOB_LIMITS_BASIS: 'q3-profile',
  }), (error: unknown) => error instanceof QuizsError && error.errorClass === 'USAGE' && error.exitCode === 2);
  assert.throws(() => readNativeJobLimits({
    QUIZS_JOB_ACTIVE_PROCESS_LIMIT: '17',
    QUIZS_JOB_MEMORY_LIMIT_BYTES: '123456',
  }), (error: unknown) => error instanceof QuizsError && error.errorClass === 'USAGE' && error.exitCode === 2);
  assert.throws(() => readNativeJobLimits({
    QUIZS_JOB_ACTIVE_PROCESS_LIMIT: '17',
    QUIZS_JOB_MEMORY_LIMIT_BYTES: '123456',
    QUIZS_JOB_LIMITS_BASIS: 'q3-profile',
    QUIZS_JOB_DISK_SOFT_LIMIT_BYTES: '4096',
  }), (error: unknown) => error instanceof QuizsError && error.errorClass === 'USAGE' && error.exitCode === 2);
});