// 全部文件页签（合同第 4 节）：证据清单两列，点一行或按 Enter 按段打开；表上方与查看器上方各一个「在资源管理器中显示」。
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Table, TextViewer, copyText, type TableColumn, type CopyResult } from '../../components';
import { CopyNote } from '../../components/CopyNote';
import { FolderOpenIcon } from '../../icons/frame';
import { DisabledAction } from '../../shell/DisabledAction';
import { FileReadNote, ReadErrorNote, useFilePages, type ReadFailure } from './common-FileReader';
import { readAttemptFile } from './tasks-data';
import { formatBytes } from './tasks-format';
import { hostHasReveal, hostReveal } from '../../live/hostOpen';
import { parseHash } from '../../shell/router';
import { pagesToLines } from '../../components/evidence/viewerLines';
import { fileLineOfQuery } from './tasks-route';
import './tasks-tabs.css';

/** 证据文件表的一行。 */
interface FileRow {
  path: string;
  size: string;
}

const COLUMNS: readonly TableColumn<FileRow>[] = [
  { key: 'path', header: '路径', mono: true },
  { key: 'size', header: '大小', numeric: true },
];

/** 两个「在资源管理器中显示」按钮的可见文字。 */
const REVEAL_LABEL = '在资源管理器中显示';

/** 「在资源管理器中显示」按钮：有宿主时是可点的 Button，没有时是禁用的 DisabledAction；两态都带 aria-label。 */
function RevealButton({ ariaLabel, onReveal }: { ariaLabel: string; onReveal: () => void }) {
  const icon = <FolderOpenIcon width={16} height={16} />;
  if (hostHasReveal()) {
    return (
      <Button variant="ghost" size="sm" aria-label={ariaLabel} onClick={onReveal}>
        {icon}
        {REVEAL_LABEL}
      </Button>
    );
  }
  return (
    <DisabledAction
      label={REVEAL_LABEL}
      reason="第二阶段接入"
      variant="ghost"
      size="sm"
      icon={icon}
      aria-label={ariaLabel}
    />
  );
}

export interface TabFilesProps {
  task: string;
  attempt: string;
  /** logs show 的证据清单。 */
  evidence: readonly { path: string; bytes: number }[];
  /** logs show 记下的跳过链接数。 */
  skippedLinks: number;
  /** logs show 读不到时的行内出错（合同 §3：页头照常，三个页签显示行内出错块）。 */
  attemptFailure: ReadFailure | null;
}

export function TabFiles({ task, attempt, evidence, skippedLinks, attemptFailure }: TabFilesProps) {
  const initialFileLine = fileLineOfQuery(parseHash(window.location.hash).query);
  const [open, setOpen] = useState<string | null>(initialFileLine?.file ?? null);
  const [copy, setCopy] = useState<CopyResult | null>(null);
  const [dirFailure, setDirFailure] = useState<string | null>(null);
  const [fileFailure, setFileFailure] = useState<string | null>(null);
  const read = useCallback(
    (cursor?: string) => readAttemptFile(task, attempt, open ?? '', cursor),
    [task, attempt, open],
  );
  const file = useFilePages(read);
  const targetLine = open === initialFileLine?.file ? initialFileLine.line : null;
  const autoRead = useRef<{ file: string | null; pageCount: number }>({ file: open, pageCount: -1 });
  useEffect(() => {
    // 换文件后的首帧还带着旧文件的页；等新文件自己的第一页到达后续读。
    if (autoRead.current.file !== open) {
      autoRead.current = { file: open, pageCount: -1 };
      return;
    }
    if (targetLine == null || file.status !== 'data' || !file.hasMore || file.loadingMore) return;
    if (file.pages.length === autoRead.current.pageCount) return;
    autoRead.current.pageCount = file.pages.length;
    if (pagesToLines(file.pages).some((line) => line.n === targetLine)) return;
    file.loadMore();
  }, [open, targetLine, file.status, file.pages, file.hasMore, file.loadingMore, file.loadMore]);
  // 换文件：清掉上一次的复制结果与查看器上方的失败说明。
  useEffect(() => {
    setCopy(null);
    setFileFailure(null);
  }, [open]);
  // logs show 读不到：这一页没有证据清单可列，只显示行内出错块。
  if (attemptFailure != null) {
    return (
      <div className="tasks-tab">
        <ReadErrorNote path={`${task}/${attempt}`} failure={attemptFailure} />
      </div>
    );
  }

  return (
    <div className="tasks-tab">
      <div className="tasks-tab__file-row">
        <RevealButton
          ariaLabel="在资源管理器中显示 attempt 目录"
          onReveal={() => {
            setDirFailure(null);
            void hostReveal(`runs/${task}/${attempt}`).then((r) => {
              if (r.ok === false) setDirFailure(r.reason);
            });
          }}
        />
      </div>
      {dirFailure != null && (
        <p className="tasks-tab__note">{`没能在资源管理器中显示 ${task}/${attempt}：${dirFailure}`}</p>
      )}
      <div className="tasks-tab__table">
        <Table<FileRow>
          className="tasks-tab__table-wrap"
          aria-label="证据文件"
          columns={COLUMNS}
          rows={evidence.map((e) => ({ path: e.path, size: formatBytes(e.bytes) }))}
          rowKey={(r) => r.path}
          rowHeight={40}
          onRowOpen={(path) => setOpen(path)}
        />
      </div>
      <p className="tasks-tab__note">{`点一行按段打开 · 来自 logs show · 跳过的链接 ${skippedLinks} 个`}</p>
      {open != null && (
        <>
          <div className="tasks-tab__file-row">
            <RevealButton
              ariaLabel={`在资源管理器中显示 ${open}`}
              onReveal={() => {
                setFileFailure(null);
                void hostReveal(`runs/${task}/${attempt}/${open}`).then((r) => {
                  if (r.ok === false) setFileFailure(r.reason);
                });
              }}
            />
          </div>
          {fileFailure != null && (
            <p className="tasks-tab__note">{`没能在资源管理器中显示 ${open}：${fileFailure}`}</p>
          )}
          {file.status === 'error' ? (
            <FileReadNote path={open} read={file} />
          ) : (
            <>
              <TextViewer
                title={open}
                pages={file.pages}
                hasMore={file.hasMore}
                onLoadMore={file.loadMore}
                loadingMore={file.loadingMore}
                targetLine={targetLine ?? undefined}
                onCopy={(text) => {
                  void copyText(text).then(setCopy);
                }}
              />
              <CopyNote result={copy} />
            </>
          )}
        </>
      )}
    </div>
  );
}
