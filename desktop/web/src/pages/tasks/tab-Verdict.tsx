// 结论页签（合同第 4 节）：清单里编号最大的 verdicts/<NN>.json 显示结论、失败分类、决定者与记录时间，
// 门禁 G0–G6 逐个写通过 / 没过 / 未知，没过的列 problems，豁免写原因，notes 缺省收起。
// 同名 verdicts/<NN>.md 在清单里才给按钮，点了才读，读到后按纯文本显示（不渲染 Markdown）。
import { useCallback, useState } from 'react';
import { Button, StatusTag, TextViewer, copyText, type CopyResult } from '../../components';
import { CopyNote } from '../../components/CopyNote';
import { ReadErrorNote, useFilePages } from './common-FileReader';
import { EvidenceFile } from './common-EvidenceReader';
import { readAttemptFile } from './tasks-data';
import { formatLocalTime } from './tasks-format';
import {
  latestVerdictPaths,
  verdictOf,
  type EvidenceItem,
  type JsonObject,
} from './tasks-evidence';
import './tasks-tabs.css';

const DASH = '—';

export interface TabVerdictProps {
  task: string;
  attempt: string;
  /** logs show 的证据清单。 */
  evidence: readonly EvidenceItem[];
}

export function TabVerdict({ task, attempt, evidence }: TabVerdictProps) {
  const found = latestVerdictPaths(evidence);
  if (found == null) {
    return (
      <div className="tasks-tab">
        <p className="tasks-tab__empty">还没有结论</p>
      </div>
    );
  }
  return (
    <div className="tasks-tab">
      <EvidenceFile key={found.json} task={task} attempt={attempt} path={found.json}>
        {(root) => (
          <VerdictBody task={task} attempt={attempt} root={root} reviewPath={found.md} />
        )}
      </EvidenceFile>
    </div>
  );
}

function VerdictBody({
  task, attempt, root, reviewPath,
}: {
  task: string;
  attempt: string;
  root: JsonObject;
  reviewPath: string | null;
}) {
  const verdict = verdictOf(root);
  const [openNotes, setOpenNotes] = useState<readonly string[]>([]);
  const local = verdict.recordedAt === '' ? null : formatLocalTime(verdict.recordedAt);

  return (
    <>
      <div className="tasks-tab__verdict-head">
        <StatusTag state={verdict.verdict} />
        <dl className="tasks-tab__kv">
          <div className="tasks-tab__kv-item">
            <dt>失败分类</dt>
            <dd>{verdict.failureClass}</dd>
          </div>
          <div className="tasks-tab__kv-item">
            <dt>决定者</dt>
            <dd>{verdict.decidedBy}</dd>
          </div>
          <div className="tasks-tab__kv-item">
            <dt>记录时间</dt>
            <dd title={verdict.recordedAt === '' ? undefined : verdict.recordedAt}>
              {local ?? DASH}
            </dd>
          </div>
        </dl>
      </div>
      {verdict.note != null && verdict.note !== '' && (
        <p className="tasks-tab__note">{verdict.note}</p>
      )}
      <div className="tasks-tab__gates">
        {verdict.gates.map((gate) => (
          <VerdictGateRow
            key={gate.name}
            gate={gate}
            open={openNotes.includes(gate.name)}
            onToggle={() =>
              setOpenNotes((prev) =>
                prev.includes(gate.name) ? prev.filter((n) => n !== gate.name) : [...prev, gate.name],
              )
            }
          />
        ))}
      </div>
      {reviewPath != null && <ReviewRecord task={task} attempt={attempt} path={reviewPath} />}
    </>
  );
}

function gateStateText(passed: boolean | null): string {
  if (passed === true) return '通过';
  if (passed === false) return '没过';
  return '未知';
}

function VerdictGateRow({
  gate, open, onToggle,
}: {
  gate: { name: string; passed: boolean | null; problems: string[]; notes: string[]; waiver: string | null };
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="tasks-tab__gate">
      <span className="tasks-tab__gate-name">{gate.name}</span>
      <span className="tasks-tab__gate-state">{gateStateText(gate.passed)}</span>
      {gate.waiver != null && gate.waiver !== '' && (
        <span className="tasks-tab__gate-waiver">{`豁免：${gate.waiver}`}</span>
      )}
      {gate.problems.length > 0 && (
        <ul className="tasks-tab__gate-problems">
          {gate.problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      {gate.notes.length > 0 && (
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-label={`${open ? '折叠' : '展开'} ${gate.name} 的备注`}
          onClick={onToggle}
        >
          {open ? '折叠' : '展开'}
        </Button>
      )}
      {open && (
        <ul className="tasks-tab__gate-notes">
          {gate.notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}
    </div>
  );
}

function ReviewRecord({ task, attempt, path }: { task: string; attempt: string; path: string }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button variant="secondary" size="sm" aria-expanded={false} aria-label="展开复审记录" onClick={() => setOpen(true)}>
        展开
      </Button>
    );
  }
  return <ReviewText key={path} task={task} attempt={attempt} path={path} />;
}

function ReviewText({ task, attempt, path }: { task: string; attempt: string; path: string }) {
  const read = useCallback(
    (cursor?: string) => readAttemptFile(task, attempt, path, cursor),
    [task, attempt, path],
  );
  const file = useFilePages(read);
  const [copy, setCopy] = useState<CopyResult | null>(null);
  if (file.status === 'error') {
    return (
      <div className="tasks-tab">
        <ReadErrorNote path={`${task}/${attempt}`} failure={file} />
      </div>
    );
  }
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
