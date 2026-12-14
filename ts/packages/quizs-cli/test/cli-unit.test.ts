import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BUILD_ID } from '@themis/quizs-base/build-identity';
import { runtimeReport } from '@themis/quizs-cli/runtime';

const CLI_MAIN = fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));

function runCli(args: string[], envOverrides: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI_MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...envOverrides },
    timeout: 15_000,
    windowsHide: true,
  });
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

describe('@themis/quizs-cli unit suite', () => {
  test('runtimeReport identifies supported and unsupported Bun/Node versions', () => {
    expect(runtimeReport({ node: '24.0.0', bun: '1.4.2' })).toEqual({ name: 'bun', version: '1.4.2', supported: true });
    expect(runtimeReport({ node: '24.0.0', bun: '1.3.0' })).toEqual({ name: 'bun', version: '1.3.0', supported: false });
    expect(runtimeReport({ node: '24.19.0' })).toEqual({ name: 'node', version: '24.19.0', supported: true });
    expect(runtimeReport({ node: '24.20.1' })).toEqual({ name: 'node', version: '24.20.1', supported: true });
    expect(runtimeReport({ node: '24.18.9' })).toEqual({ name: 'node', version: '24.18.9', supported: false });
    expect(runtimeReport({ node: '22.12.0' })).toEqual({ name: 'node', version: '22.12.0', supported: false });
  });

  test('--version, --help, runtime, providers list, doctor, and usage errors run offline', () => {
    const ver = runCli(['--version']);
    expect(ver.status).toBe(0);
    expect(ver.stdout).toContain(`quizs 3.0.0 (${BUILD_ID.slice(0, 12)})`);

    const help = runCli(['--help']);
    expect(help.status).toBe(0);
    expect(help.stderr).toContain('worker run --launch-fd');

    const rt = runCli(['runtime']);
    expect(rt.status).toBe(0);
    expect(JSON.parse(rt.stdout)).toMatchObject({ ok: true, version: '3.0.0', build_id: BUILD_ID });

    const prov = runCli(['providers', 'list']);
    expect(prov.status).toBe(0);
    const provJson = JSON.parse(prov.stdout) as {
      schema_version: string;
      build_id: string;
      providers: Array<{ provider: string; id: string }>;
    };
    expect(provJson.schema_version).toBe('quizs.providers.v1');
    expect(provJson.build_id).toBe(BUILD_ID);
    expect(provJson.providers.map((p) => p.provider)).toEqual(['stepfun', 'deepseek', 'minimax', 'glm']);

    const doc = runCli(['doctor']);
    expect(doc.status).toBe(0);
    expect(JSON.parse(doc.stdout)).toMatchObject({ external_model_requests: 0, database: { integrity: 'ok', foreign_keys: 0 } });

    const tmp = mkdtempSync(join(tmpdir(), 'quizs-cli-unit-'));
    try {
      const authProv = runCli(['auth', 'providers', '--json'], { THEMIS_CONFIG_HOME: tmp });
      expect(authProv.status).toBe(0);
      expect(JSON.parse(authProv.stdout)).toMatchObject({ ok: true, config_home: tmp });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    const bad = runCli(['unknown-command']);
    expect(bad.status).toBe(2);
    expect(JSON.parse(bad.stdout)).toMatchObject({ exit_code: 2, error_class: 'USAGE' });
  }, 30_000);
});
