// 检查页签（合同第 4 节）：清单里有 checks/<NN>/checks.json 时逐条列出最新一次的结果（七列表），
// 多次检查时顶部分段控件切换；点一行或按 Enter 在下面用文本查看器打开 checks/<NN>/<ID>.log。
// 清单里没有任何 checks.json 时保持原来的样子：汇总行取自 status 行，证据清单里的检查日志列成表。
import { useCallback, useState } from 'react';
import { SegmentedControl, Table, TextViewer, copyText, type TableColumn, type CopyResult } from '../../components';
import { CopyNote } from '../../components/CopyNote';
import type { StatusRow } from '../../api';
import { FileReadNote, ReadErrorNote, useFilePages, type ReadFailure } from './common-FileReader';
import { EvidenceFile } from './common-EvidenceReader';
import { readAttemptFile } from './tasks-data';
import { checksSummary, taskRow } from './tasks-model';
import { formatBytes } from './tasks-format';
import {
  CHECK_CONCLUSION_LABELS,
  CHECK_RESULT_LABELS,
  checkRunNumberOf,
  checkRunOf,
  checkRunPaths,
  hasPath,
  isAbortedRun,
  type EvidenceItem,
  type JsonObject,
} from './tasks-evidence';
import './tasks-tabs.css';

const DASH = '—';

/** 检查日志表的一行。 */
interface CheckLogRow {
  path: string;
  id: string;
  size: string;
}

const LOG_COLUMNS: readonly TableColumn<CheckLogRow>[] = [
  { key: 'path', header: '文件', mono: true },
  { key: 'id', header: '检查 ID', mono: true },
  { key: 'size', header: '大小', numeric: true },
];

/** 逐条检查表的一行（文字都排好了，单元格里不放可聚焦元素）。 */
interface CheckResultRow {
  id: string;
  required: string;
  result: string;
  exitCode: string;
  expected: string;
  wall: string;
  reason: string;
}

const RESULT_COLUMNS: readonly TableColumn<CheckResultRow>[] = [
  { key: 'id', header: '检查 ID', mono: true },
  { key: 'required', header: '必要' },
  { key: 'result', header: '结果' },
  { key: 'exitCode', header: '退出码', numeric: true },
  { key: 'expected', header: '期望退出码', numeric: true },
  { key: 'wall', header: '用时', numeric: true },
  { key: 'reason', header: '原因' },
];

const CHECK_LOG_RE = /^checks\/\d+\/[^/]+\.log$/;

function checkIdOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export interface TabChecksProps {
  task: string;
  attempt: string;
  row: StatusRow | null;
  /** logs show 的证据清单。 */
  evidence: readonly EvidenceItem[];
  /** logs show 读不到时的行内出错（合同 §3：页头照常，三个页签显示行内出错块）。 */
  attemptFailure: ReadFailure | null;
}

export function TabChecks({ task, attempt, row, evidence, attemptFailure }: TabChecksProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState<string | null>(null);
  const runPaths = checkRunPaths(evidence);
  const current = picked != null && runPaths.includes(picked) ? picked : runPaths[runPaths.length - 1] ?? null;
  // logs show 读不到：这一页没有证据清单可列，只显示行内出错块。
  if (attemptFailure != null) {
    return (
      <div className="tasks-tab">
        <ReadErrorNote path={`${task}/${attempt}`} failure={attemptFailure} />
      </div>
    );
  }
  if (current == null) {
    return (
      <div className="tasks-tab">
        <ChecksSummaryLine row={row} />
        <CheckLogs evidence={evidence} onOpen={setLogOpen} />
        {logOpen != null && <CheckLog key={logOpen} task={task} attempt={attempt} path={logOpen} />}
      </div>
    );
  }
  return (
    <div className="tasks-tab">
      {runPaths.length > 1 && (
        <SegmentedControl
          options={runPaths.map((p) => ({ value: p, label: checkRunNumberOf(p) }))}
          value={current}
          onChange={setPicked}
          aria-label="检查次数"
        />
      )}
      <EvidenceFile key={current} task={task} attempt={attempt} path={current}>
        {(root) => <RunBody task={task} attempt={attempt} runPath={current} root={root} evidence={evidence} />}
      </EvidenceFile>
    </div>
  );
}

function ChecksSummaryLine({ row }: { row: TabChecksProps['row'] }) {
  const summary = checksSummary(row == null ? null : taskRow(row));
  return <p className="tasks-tab__sum">{summary === DASH ? '还没有检查结果' : `检查 ${summary}`}</p>;
}

/** 没有 checks.json 时的旧样子：证据清单里的检查日志列成表。 */
function CheckLogs({ evidence, onOpen }: { evidence: readonly EvidenceItem[]; onOpen: (path: string) => void }) {
  const logs = evidence.filter((e) => CHECK_LOG_RE.test(e.path));
  if (logs.length === 0) {
    return <p className="tasks-tab__empty">这个 attempt 没有检查日志</p>;
  }
  return (
    <div className="tasks-tab__table">
      <Table<CheckLogRow>
        className="tasks-tab__table-wrap"
        aria-label="检查日志"
        columns={LOG_COLUMNS}
        rows={logs.map((e) => ({ path: e.path, id: checkIdOf(e.path), size: formatBytes(e.bytes) }))}
        rowKey={(r) => r.path}
        rowHeight={40}
        onRowOpen={onOpen}
      />
    </div>
  );
}

function RunBody({
  task, attempt, runPath, root, evidence,
}: {
  task: string;
  attempt: string;
  runPath: string;
  root: JsonObject;
  evidence: readonly EvidenceItem[];
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const dir = runPath.slice(0, runPath.lastIndexOf('/'));
  const onOpen = (id: string) => {
    const path = `${dir}/${id}.log`;
    if (hasPath(evidence, path)) {
      setOpen(path);
      setMissing(null);
      return;
    }
    setOpen(null);
    setMissing(id);
  };

  if (isAbortedRun(root)) {
    const run = checkRunOf(root);
    return (
      <div className="tasks-tab">
        <p className="tasks-tab__sum">{`这次检查中止了：${run.aborted ?? ''}`}</p>
        {run.error != null && <pre className="tasks-tab__read-msg">{run.error}</pre>}
      </div>
    );
  }

  const run = checkRunOf(root);
  const notes: string[] = [];
  if (run.modified) notes.push('检查改动了候选文件');
  if (run.unexpected.length > 0) notes.push('检查产生了候选之外的新文件');
  return (
    <>
      <p className="tasks-tab__sum">{`${run.mode} · ${CHECK_CONCLUSION_LABELS[run.conclusion]}`}</p>
      {notes.length > 0 && <p className="tasks-tab__note">{notes.join('；')}</p>}
      <div className="tasks-tab__table">
        <Table<CheckResultRow>
          className="tasks-tab__table-wrap"
          aria-label="逐条检查"
          columns={RESULT_COLUMNS}
          rows={run.rows.map((r) => ({
            id: r.id,
            required: r.required ? '必要' : '可选',
            result: CHECK_RESULT_LABELS[r.kind],
            exitCode: r.exitCode,
            expected: r.expected,
            wall: r.wall,
            reason: r.reason,
          }))}
          rowKey={(r) => r.id}
          rowHeight={40}
          onRowOpen={onOpen}
        />
      </div>
      {open != null && <CheckLog key={open} task={task} attempt={attempt} path={open} />}
      {open == null && missing != null && <p className="tasks-tab__empty">这条检查没有日志</p>}
    </>
  );
}

function CheckLog({ task, attempt, path }: { task: string; attempt: string; path: string }) {
  const read = useCallback(
    (cursor?: string) => readAttemptFile(task, attempt, path, cursor),
    [task, attempt, path],
  );
  const file = useFilePages(read);
  const [copy, setCopy] = useState<CopyResult | null>(null);
  if (file.status === 'error') return <FileReadNote path={path} read={file} />;
  return (
    <>
      <TextViewer
        title={path}
        pages={file.pages}
        hasMore={file.hasMore}
        onLoadMore={file.loadMore}
        loadingMore={file.loadingMore}
        onCopy={(text) => {
          void copyText(text).then(setCopy);
        }}
      />
      <CopyNote result={copy} />
    </>
  );
}
