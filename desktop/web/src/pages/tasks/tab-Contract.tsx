// 合同页签（合同第 4 节）：清单里的 plan.md 用文本查看器按纯文本显示（等宽、保留换行）。
// 不渲染 Markdown 的链接与 HTML：正文里的写法原样是文字，页面里没有 b/a/img 元素。
import { useCallback, useState } from 'react';
import { TextViewer, copyText, type CopyResult } from '../../components';
import { CopyNote } from '../../components/CopyNote';
import { ReadErrorNote, useFilePages } from './common-FileReader';
import { readAttemptFile } from './tasks-data';
import { hasPath, PLAN_PATH, type EvidenceItem } from './tasks-evidence';
import './tasks-tabs.css';

export interface TabContractProps {
  task: string;
  attempt: string;
  /** logs show 的证据清单。 */
  evidence: readonly EvidenceItem[];
}

export function TabContract({ task, attempt, evidence }: TabContractProps) {
  const path = hasPath(evidence, PLAN_PATH) ? PLAN_PATH : null;
  if (path == null) {
    return (
      <div className="tasks-tab">
        <p className="tasks-tab__empty">这个 attempt 没有合同副本</p>
      </div>
    );
  }
  return <ContractText key={path} task={task} attempt={attempt} path={path} />;
}

function ContractText({ task, attempt, path }: { task: string; attempt: string; path: string }) {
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
    <div className="tasks-tab">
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
    </div>
  );
}
