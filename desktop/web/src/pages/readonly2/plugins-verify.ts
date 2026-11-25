// 插件核对 hook（T076 第 6 步）：挂在插件页上，[核对全部] 与抽屉底栏的 [重新核对] 共用一份状态。
// 同一时间只跑一次核对；判据是信封的 data（不看 ok 与退出码）：data 是对象且 data.plugins 是数组才算有结果。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Envelope, PluginsVerifyData, PluginsVerifyRow } from '../../api';

/** 读一次插件核对：不带 id 核全部，带 id 只核那一项。 */
export type PluginVerifyReader = (id?: string) => Promise<Envelope<PluginsVerifyData>>;

/** 核对读失败：命令与退出码照信封；没有收到回应时 command 是空数组、exit_code 是 null。 */
export interface PluginVerifyFailure {
  command: string[];
  exit_code: number | null;
  messages: string[];
}

export interface PluginVerifyState {
  running: boolean;
  /** 按插件 id 的核对结果（核对全部整份替换，重新核对只更新那一项）。 */
  results: ReadonlyMap<string, PluginsVerifyRow>;
  failure: PluginVerifyFailure | null;
  /** 失败发生在哪个插件上：null 是页面的 [核对全部]，非 null 是抽屉里的 [重新核对]。 */
  failedId: string | null;
  run(id: string | null, reload: () => Promise<void>): Promise<void>;
  clearFailure(): void;
}

export function usePluginVerify(read: PluginVerifyReader): PluginVerifyState {
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<ReadonlyMap<string, PluginsVerifyRow>>(new Map());
  const [failure, setFailure] = useState<PluginVerifyFailure | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  // running 是渲染状态，异步回调里读到的可能是旧值：并发放行另用一个 ref。
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const clearFailure = useCallback(() => {
    if (!alive.current) return;
    setFailure(null);
    setFailedId(null);
  }, []);

  const run = useCallback(
    async (id: string | null, reload: () => Promise<void>): Promise<void> => {
      if (busy.current) return;
      busy.current = true;
      setRunning(true);
      try {
        const env = await read(id === null ? undefined : id);
        if (!alive.current) return;
        // 「有结果」的判据：data 是对象且 data.plugins 是数组（内核退出 1 但 stdout 是 JSON 时也算有结果）。
        if (env.data === null || !Array.isArray(env.data.plugins)) {
          setFailure({ command: env.command, exit_code: env.exit_code, messages: env.messages });
          setFailedId(id);
          return;
        }
        const rows = new Map<string, PluginsVerifyRow>();
        for (const row of env.data.plugins) {
          if (typeof row?.id !== 'string') continue;
          rows.set(row.id, {
            id: row.id,
            lock: typeof row.lock === 'string' ? row.lock : '',
            resource: typeof row.resource === 'string' ? row.resource : null,
            problems: Array.isArray(row.problems) ? row.problems.filter((p): p is string => typeof p === 'string') : [],
          });
        }
        setFailure(null);
        setFailedId(null);
        setResults((prev) => (id === null ? rows : new Map([...prev, ...rows])));
        await reload();
      } catch {
        // 请求被拒：没有命令与退出码，界面写「没有收到服务的回应」。
        if (!alive.current) return;
        setFailure({ command: [], exit_code: null, messages: [] });
        setFailedId(id);
      } finally {
        busy.current = false;
        if (alive.current) setRunning(false);
      }
    },
    [read],
  );

  return { running, results, failure, failedId, run, clearFailure };
}
