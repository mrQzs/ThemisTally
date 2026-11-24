// 七端与信箱视图（合同第 12 步 / B7）：页首一行未读，下面每个主任务一行、九个阶段一格。两张表（没结项的在上、
// 已结项的缺省收起）；主任务为空时放同一个空态。阶段格没有文字，无障碍名称与 title 逐字相同（B6 的 hubStageLabel），
// 读屏念的是「阶段：状态（工人），开工 …，交付 …」。视图只收数据：从 ./hub-logic 引纯函数，从 ../../api 只 import type。
import { useState } from 'react';
import { Button, EmptyState, Table, type TableColumn } from '../../components';
import type { HubStatusData, HubStatusTask } from '../../api';
import {
  hubDoneTasks,
  hubOpenTasks,
  hubStageLabel,
  hubTaskStatusText,
  hubUnreadText,
} from './hub-logic';
import './hub-styles.css';

const EMPTY_TITLE = '这个仓库还没有 hub 的主任务';

interface HubRow {
  key: string;
  任务: string;
  标题: string;
  状态: string;
  阶段: ReturnType<typeof stageCells>;
}

const COLUMNS: readonly TableColumn<HubRow>[] = [
  { key: '任务', header: '任务', mono: true },
  { key: '标题', header: '标题' },
  { key: '状态', header: '状态' },
  { key: '阶段', header: '阶段' },
];

/** 九个阶段格：一格一个 span，data-status 在阶段状态是 null 时写 none（留空那一种色调）。 */
function stageCells(task: HubStatusTask) {
  return task.stages.map((stage) => {
    const label = hubStageLabel(stage);
    return (
      <span
        key={stage.stage}
        className="hub-cell"
        role="img"
        data-stage={stage.stage}
        data-status={stage.status ?? 'none'}
        aria-label={label}
        title={label}
      />
    );
  });
}

function toRows(tasks: readonly HubStatusTask[]): HubRow[] {
  return tasks.map((task, index) => ({
    key: `${task.task ?? 'none'}#${index}`,
    任务: task.task ?? '—',
    标题: task.title ?? '—',
    状态: hubTaskStatusText(task.status),
    阶段: stageCells(task),
  }));
}

function HubTaskTable({ label, tasks }: { label: string; tasks: readonly HubStatusTask[] }) {
  return (
    <Table
      aria-label={label}
      columns={COLUMNS}
      rows={toRows(tasks)}
      rowKey={(row) => row.key}
      rowHeight={52}
      rowAttrs={(row) => ({ 'data-task': row.任务 })}
    />
  );
}

export function HubStatusView({ data }: { data: HubStatusData }) {
  const open = hubOpenTasks(data.tasks);
  const done = hubDoneTasks(data.tasks);
  const [showDone, setShowDone] = useState(false);
  return (
    <div className="hub" data-page="hub">
      <p className="hub__unread" data-hub-unread>
        {hubUnreadText(data.unread)}
      </p>
      {data.tasks.length === 0 ? (
        <EmptyState title={EMPTY_TITLE} />
      ) : (
        <>
          <HubTaskTable label="没结项的主任务" tasks={open} />
          {done.length > 0 && (
            <div className="hub__done">
              <Button variant="secondary" size="sm" aria-expanded={showDone} onClick={() => setShowDone((value) => !value)}>
                已结项 {done.length} 个
              </Button>
              {showDone && <HubTaskTable label="已结项的主任务" tasks={done} />}
            </div>
          )}
        </>
      )}
    </div>
  );
}
