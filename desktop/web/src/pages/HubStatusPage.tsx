// 七端与信箱页（合同第 12 步 / B8）：一页只读——页首一行未读，下面每个主任务一行、九个阶段一格。
// 读取中与出错由 PageFrame 管（出错时显示内核报错原文）；一个主任务都没有且未读全 0 时走空态。
import { PageFrame } from '../shell/PageFrame';
import { getHubInbox, getHubLetters, getHubStatus, type HubStatusData } from '../api';
import { HubStatusView } from './readonly1/hub-StatusView';
import { hubUnreadAllZero } from './readonly1/hub-logic';
import { HubSweepAction } from '../writes/HubSweepDialog';

// 空态判定：主任务为空且八个收件人全 0（没有信箱时的内核输出）；有未读但没主任务时不算空，未读行照常显示。
const isHubStatusEmpty = (data: HubStatusData): boolean => data.tasks.length === 0 && hubUnreadAllZero(data.unread);

export default function HubStatusPage() {
  return (
    <PageFrame<HubStatusData>
      title="七端与信箱"
      load={getHubStatus}
      isEmpty={isHubStatusEmpty}
      empty={{ title: '这个仓库还没有 hub 的主任务' }}
      actions={<HubSweepAction />}
    >
      {(data, reload) => <HubStatusView data={data} getLetters={getHubLetters} getInbox={getHubInbox} reload={reload} />}
    </PageFrame>
  );
}
