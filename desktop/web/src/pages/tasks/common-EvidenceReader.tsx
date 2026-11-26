// 证据文件的读取（合同 §4 的 K8）：按清单里的路径读一个 JSON 证据文件，多页的 text 接起来再解析。
// 读取中写「正在读取 <路径>…」；读失败沿用 ReadErrorNote（路径写 task/attempt）；
// 解析不出来写「这份文件不是可读的 JSON」并把原文按纯文本显示。按路径 key 挂载，路径一变就重读第一页，
// 上一次请求的迟到响应不会覆盖新内容。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Envelope, FileData } from '../../api';
import { TextViewer, copyText, type CopyResult } from '../../components';
import { CopyNote } from '../../components/CopyNote';
import type { ViewerPage } from '../../components/evidence/viewerLines';
import { ReadErrorNote, toViewerPage } from './common-FileReader';
import { readAttemptFile } from './tasks-data';
import { parseJsonObject, type JsonObject } from './tasks-evidence';

/** JSON 证据文件最多接几页（合同：最多读 8 页）。 */
export const MAX_JSON_PAGES = 8;

export type JsonFileStatus = 'loading' | 'error' | 'data';

export interface JsonFile<T> {
  status: JsonFileStatus;
  /** 解析结果；解析不出来时是 null。 */
  value: T | null;
  /** 各页 text 接起来的原文。 */
  raw: string;
  /** 读到的各页（顺序即到达顺序）。 */
  pages: ViewerPage[];
  command: string[];
  exit_code: number | null;
  messages: string[];
}

const IDLE: JsonFile<JsonObject> = {
  status: 'loading', value: null, raw: '', pages: [], command: [], exit_code: 0, messages: [],
};

interface LooseFile {
  mode?: string;
  text?: string;
  lines?: readonly unknown[];
  done?: boolean;
  next_cursor?: string | null;
}

/**
 * 读一组 JSON 证据文件：paths 变（换成另一份文件）就重新读第一页。
 * 依赖项用 paths.join('\n')：调用方每次渲染都给新的路径数组，不能按数组身份比。
 */
export function useJsonFiles<T>(
  task: string,
  attempt: string,
  paths: readonly string[],
  parse: (raw: string) => T | null,
): Record<string, JsonFile<T>> {
  const key = paths.join('\n');
  const [state, setState] = useState<Record<string, JsonFile<T>>>({});
  const parseRef = useRef(parse);
  parseRef.current = parse;

  useEffect(() => {
    if (paths.length === 0) {
      setState({});
      return undefined;
    }
    let alive = true;
    setState({});
    const out: Record<string, JsonFile<T>> = {};
    let pending = paths.length;
    const settle = () => {
      pending -= 1;
      if (pending === 0 && alive) setState({ ...out });
    };
    for (const path of paths) {
      let text = '';
      const pages: ViewerPage[] = [];
      const step = (cursor?: string) => {
        readAttemptFile(task, attempt, path, cursor).then((env: Envelope<FileData>) => {
          if (!alive) return;
          if (!env.ok || env.data == null) {
            out[path] = {
              status: 'error', value: null, raw: text, pages,
              command: env.command, exit_code: env.exit_code, messages: env.messages,
            };
            settle();
            return;
          }
          const data = env.data as unknown as LooseFile;
          text += data.text ?? '';
          pages.push(toViewerPage(env.data));
          const more = data.done !== true && data.next_cursor != null && pages.length < MAX_JSON_PAGES;
          if (more) {
            step(data.next_cursor ?? undefined);
            return;
          }
          out[path] = {
            status: 'data', value: parseRef.current(text), raw: text, pages,
            command: env.command, exit_code: env.exit_code, messages: env.messages,
          };
          settle();
        });
      };
      step();
    }
    return () => {
      alive = false;
    };
    // paths 由 key 唯一决定：同一 key 下路径集合不变，不需要按数组身份重跑。
  }, [task, attempt, key]);

  return state;
}

/** 读一个 JSON 证据文件；path 是 null（文件不在清单里）时不读。 */
export function useJsonFile<T>(
  task: string,
  attempt: string,
  path: string | null,
  parse: (raw: string) => T | null,
): JsonFile<T> {
  const all = useJsonFiles<T>(task, attempt, path == null ? [] : [path], parse);
  if (path == null) return IDLE as JsonFile<T>;
  return (all[path] ?? (IDLE as JsonFile<T>));
}

export interface EvidenceFileProps {
  task: string;
  attempt: string;
  /** 清单里的路径；null 表示这份文件不在清单里，空态文字由调用方写。 */
  path: string | null;
  children: (root: JsonObject) => ReactNode;
}

/** 一个 JSON 证据文件：读取中、读失败、解析不出来三种情形各有自己的文字。 */
export function EvidenceFile({ task, attempt, path, children }: EvidenceFileProps) {
  const file = useJsonFile<JsonObject>(task, attempt, path, parseJsonObject);
  const [copy, setCopy] = useState<CopyResult | null>(null);
  if (path == null) return null;
  if (file.status === 'loading') return <p className="tasks-tab__read">正在读取 {path}…</p>;
  if (file.status === 'error') return <ReadErrorNote path={`${task}/${attempt}`} failure={file} />;
  if (file.value == null) {
    return (
      <>
        <p className="tasks-tab__empty">这份文件不是可读的 JSON</p>
        <TextViewer
          title={path}
          pages={file.pages}
          hasMore={false}
          onCopy={(text) => {
            void copyText(text).then(setCopy);
          }}
        />
        <CopyNote result={copy} />
      </>
    );
  }
  return <>{children(file.value)}</>;
}
