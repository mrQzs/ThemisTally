// 摘要页签（合同第 4 节）：文件行、安全 Markdown 内容、截断提示与 [查看全文]、外部链接经宿主打开（没有宿主时才提示第二阶段接入）。
import { useCallback, useState } from 'react';
import { Banner, Button, SafeMarkdown, TextViewer, copyText, type CopyResult } from '../../components';
import { CopyNote } from '../../components/CopyNote';
import { hostHasOpenExternal, hostOpenExternal } from '../../live/hostOpen';
import type { AttemptData, Envelope } from '../../api';
import { FileReadNote, toViewerPage, useFilePages } from './common-FileReader';
import { readAttemptFile } from './tasks-data';
import { formatBytes, kilobytesOf } from './tasks-format';
import { FileTextIcon } from '../../icons';
import './tasks-tabs.css';

export interface TabSummaryProps {
  task: string;
  attempt: string;
  attemptEnv: Envelope<AttemptData> | null;
}

export function TabSummary({ task, attempt, attemptEnv }: TabSummaryProps) {
  const read = useCallback(
    (cursor?: string) => readAttemptFile(task, attempt, 'summary.md', cursor),
    [task, attempt],
  );
  const file = useFilePages(read);
  const [openLink, setOpenLink] = useState<string | null>(null);
  const [linkFailure, setLinkFailure] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [copy, setCopy] = useState<CopyResult | null>(null);

  const summary = attemptEnv != null && attemptEnv.ok && attemptEnv.data != null ? attemptEnv.data.summary : null;
  if (file.status === 'error') return <FileReadNote path="summary.md" read={file} />;
  if (summary == null) {
    return <p className="tasks-tab__empty">还没有摘要：attempt 结束后才有 summary.md</p>;
  }
  const pages = file.pages.length > 0 ? file.pages : [{ mode: 'text' as const, text: summary.text }];
  const onOpenLink = (url: string) => {
    // 每次新的点击先清掉上一行的失败说明。
    setLinkFailure(null);
    if (!hostHasOpenExternal()) {
      setOpenLink(url);
      return;
    }
    setOpenLink(null);
    void hostOpenExternal(url).then((r) => {
      if (r.ok) return;
      // 用户取消是正常结束，不写提示；其余失败写一行带网址与原因码的说明。
      if (r.reason === 'cancelled') return;
      setLinkFailure(`没能打开外部链接：${url}（${r.reason}）`);
    });
  };
  return (
    <div className="tasks-tab">
      <div className="tasks-tab__file-row">
        <FileTextIcon width={14} height={14} />
        <span className="tasks-tab__file-name">summary.md</span>
        <span className="tasks-tab__file-size tt-num">{formatBytes(summary.bytes)}</span>
        <span className="tasks-tab__file-note">安全 Markdown：原始 HTML 当文字显示</span>
      </div>
      {summary.truncated && (
        <Banner
          tone="info"
          action={
            <Button variant="secondary" size="sm" onClick={() => setFull(true)}>
              查看全文
            </Button>
          }
        >
          {`摘要较长，只显示前 ${kilobytesOf(summary.bytes)} KB`}
        </Banner>
      )}
      {full ? (
        <TextViewer
          title="summary.md"
          pages={pages}
          hasMore={file.hasMore}
          onLoadMore={file.loadMore}
          loadingMore={file.loadingMore}
          onCopy={(text) => {
            void copyText(text).then(setCopy);
          }}
        />
      ) : (
        <div className="tasks-tab__summary">
          <SafeMarkdown source={summary.text} onOpenLink={onOpenLink} />
        </div>
      )}
      <CopyNote result={copy} />
      {openLink != null && <p className="tasks-tab__note">打开外部链接在第二阶段接入：{openLink}</p>}
      {linkFailure != null && <p className="tasks-tab__note">{linkFailure}</p>}
    </div>
  );
}
