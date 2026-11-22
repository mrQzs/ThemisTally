// 宿主凭据小窗口读取点自测（合同第一节）：能力判据（只判断不调用）与 hostOpenSecretWindow 的失败收敛。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hostHasSecretWindow, hostOpenSecretWindow } from '../src/live/hostSecrets';

const FAKE_URL = 'http://127.0.0.1:1/' + 'a'.repeat(32);

function installHost(open: unknown): void {
  (window as unknown as { themisHost?: unknown }).themisHost = { openSecretWindow: open };
}
function dropHost(): void {
  delete (window as unknown as { themisHost?: unknown }).themisHost;
}

beforeEach(dropHost);
afterEach(dropHost);

describe('hostSecrets：能力判据', () => {
  it('没有宿主：hostHasSecretWindow() 为 false；hostOpenSecretWindow 回 unavailable，不 reject', async () => {
    expect(hostHasSecretWindow()).toBe(false);
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });

  it('宿主在但 openSecretWindow 不是函数（数字 / 对象）：仍 false；回 unavailable', async () => {
    installHost(5);
    expect(hostHasSecretWindow()).toBe(false);
    installHost({});
    expect(hostHasSecretWindow()).toBe(false);
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });

  it('是函数：true；hostHasSecretWindow 只判断不调用（次数 0）', () => {
    const fn = vi.fn(async () => ({ ok: true }));
    installHost(fn);
    expect(hostHasSecretWindow()).toBe(true);
    expect(fn.mock.calls.length).toBe(0);
  });
});

describe('hostSecrets：hostOpenSecretWindow', () => {
  it('{ok:true} 原样；只转交两个实参、url 在前 jobId 在后', async () => {
    const fn = vi.fn(async () => ({ ok: true }));
    installHost(fn);
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-9')).resolves.toEqual({ ok: true });
    expect(fn.mock.calls).toEqual([[FAKE_URL, 'job-9']]);
  });

  it('同步抛错 → internal；promise 拒绝 → internal', async () => {
    installHost(() => { throw new Error('boom'); });
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
    installHost(() => Promise.reject(new Error('nope')));
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
  });

  it('回值形状不对（null / ok 非布尔 / reason 空串 / reason 非字符串）→ internal', async () => {
    installHost(async () => null);
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
    installHost(async () => ({ ok: 'true' }));
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
    installHost(async () => ({ ok: false, reason: '' }));
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
    installHost(async () => ({ ok: false, reason: 5 }));
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
  });

  it('{ok:false,reason} 原样透传（外壳的三个失败词各试一次）', async () => {
    for (const reason of ['busy', 'load-failed', 'bad-args']) {
      installHost(async () => ({ ok: false, reason }));
      await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason });
    }
  });
});
