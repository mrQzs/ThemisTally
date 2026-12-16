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
    expect(help.stderr).toContain('pkce|device_code|token|api_key');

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
      const authEnv = { THEMIS_CONFIG_HOME: tmp, THEMIS_OAUTH_STUB: '1', THEMIS_VAULT_BACKEND: 'file' };
      const authProv = runCli(['auth', 'providers', '--json'], authEnv);
      expect(authProv.status).toBe(0);
      const authProvJson = JSON.parse(authProv.stdout) as {
        ok: boolean;
        config_home: string;
        providers: Array<{ id: string; tier1Implemented: boolean }>;
      };
      expect(authProvJson).toMatchObject({ ok: true, config_home: tmp });
      expect(authProvJson.providers).toHaveLength(15);
      expect(authProvJson.providers.every((p) => p.tier1Implemented)).toBe(true);

      const apiKey = 'sk-quizs-cli-openai-secret-5544332211';
      const loginApi = runCli(
        ['auth', 'login', '--provider', 'openai-api', '--account', 'q-openai', '--mode', 'api_key', '--api-key', apiKey, '--json'],
        authEnv,
      );
      expect(loginApi.status, loginApi.stderr).toBe(0);
      expect(JSON.parse(loginApi.stdout)).toMatchObject({
        ok: true,
        account: { account_id: 'q-openai', provider: 'openai-api', auth_mode: 'api_key', status: 'active' },
      });
      expect(loginApi.stdout).not.toContain(apiKey);

      const loginDevice = runCli(
        ['auth', 'login', '--provider', 'copilot-oauth', '--account', 'q-copilot', '--mode', 'device_code'],
        authEnv,
      );
      expect(loginDevice.status, loginDevice.stderr).toBe(0);
      expect(JSON.parse(loginDevice.stdout)).toMatchObject({
        ok: true,
        account: { account_id: 'q-copilot', provider: 'copilot-oauth', auth_mode: 'device_code', status: 'active' },
      });
      expect(loginDevice.stderr).toContain('STUB-1234');
      expect(loginDevice.stderr).toContain('https://stub.themis.local/device/copilot-oauth');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    const bad = runCli(['unknown-command']);
    expect(bad.status).toBe(2);
    expect(JSON.parse(bad.stdout)).toMatchObject({ exit_code: 2, error_class: 'USAGE' });
  }, 30_000);
});
