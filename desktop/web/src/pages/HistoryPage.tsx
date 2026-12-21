// 历史与审计页（合同第 9 条 / D06、D07）：load=getHistory，空态「还没有配置历史」（entries 与 broken_lines 都为空才算空）；
// 抽屉详情走读法 A 的 getHistoryEntry，由本文件以模块级引用传给视图。
import { PageFrame } from '../shell/PageFrame';
import { getHistory, type HistoryData } from '../api';
import { HistoryView } from './readonly2/history-HistoryView';
import { getHistoryEntry } from './readonly2/common-readers';

const isHistoryEmpty = (d: HistoryData) => d.entries.length === 0 && d.broken_lines.length === 0;

export default function HistoryPage() {
  return (
    <PageFrame<HistoryData>
      title="历史与审计"
      description="记录每一次配置修改的完整流水；点击任意一行可查看改动前后的对比，支持一键安全回滚"
      load={getHistory}
      isEmpty={isHistoryEmpty}
      empty={{
        title: '还没有配置历史',
        description: '当你添加模型、修改角色绑定或调整配置后，每一次变更都会自动记录在这里。',
      }}
    >
      {(data, reload) => <HistoryView data={data} getHistoryEntry={getHistoryEntry} reload={reload} />}
    </PageFrame>
  );
}
