// 七端与信箱视图（合同第 12 步 / B7）：页首一行未读加一枚「站主收件箱」按钮，下面每个主任务一行、九个阶段一格。
// 两张表（没结项的在上、已结项的缺省收起）；主任务为空时放同一个空态。阶段格没有文字，无障碍名称与 title 逐字相同
// （B6 的 hubStageLabel），读屏念的是「阶段：状态（工人），开工 …，交付 …」。任务号是一枚按钮，点开右侧抽屉看这个主任务的
// 信件（./hub-LettersDrawer）；页首那枚按钮点开站主收件箱抽屉（./hub-InboxDrawer），两个抽屉互斥。表格的 rows 用
// useMemo 包住，重渲染时不抢表内焦点。视图只收数据：从 ./hub-logic 与 ./hub-LettersDrawer、./hub-InboxDrawer 引纯函数与
// 组件，从 ../../api 只 import type。
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Drawer, EmptyState, Table, type TableColumn } from '../../components';
import type { HubStatusData, HubStatusTask } from '../../api';
import { HubLettersDrawer, type HubLettersReader } from './hub-LettersDrawer';
import { HubInboxDrawer, type HubInboxReader } from './hub-InboxDrawer';
import {
  hubDoneTasks,
  hubInboxButtonLabel,
  hubOpenTasks,
  hubStageLabel,
  hubTaskStatusText,
  hubUnreadText,
} from './hub-logic';
import './hub-styles.css';

const EMPTY_TITLE = '这个仓库还没有 hub 的主任务';
/** 任务号能点开信件抽屉的形状（scripts/kit_roles.py 的 HUB_TASK_RE）：T 加 3 到 6 位 ASCII 数字。 */
const TASK_NO_RE = /^T[0-9]{3,6}$/u;

interface HubRow {
  key: string;
  任务: ReactNode;
  标题: string;
  状态: string;
  阶段: ReturnType<typeof stageCells>;
  taskNo: string | null;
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

/** 任务号那一格：合 ^T[0-9]{3,6}$ 时是一枚按钮（点开这个主任务的抽屉），否则保持纯文本（null 写「—」）。 */
function taskCell(taskNo: string | null, onOpen: (taskNo: string) => void): ReactNode {
  if (taskNo === null) return '—';
  if (!TASK_NO_RE.test(taskNo)) return taskNo;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="hub-task-button"
      aria-label={`查看 ${taskNo} 的信件`}
      onClick={() => onOpen(taskNo)}
      onKeyDown={(e) => {
        // 行的 keydown 会把 Enter preventDefault 掉：别让按钮的 Enter 被行吃掉
        if (e.key === 'Enter') e.stopPropagation();
      }}
    >
      {taskNo}
    </Button>
  );
}

function toRows(tasks: readonly HubStatusTask[], onOpen: (taskNo: string) => void): HubRow[] {
  return tasks.map((task, index) => ({
    key: `${task.task ?? 'none'}#${index}`,
    任务: taskCell(task.task, onOpen),
    标题: task.title ?? '—',
    状态: hubTaskStatusText(task.status),
    阶段: stageCells(task),
    taskNo: task.task,
  }));
}

function HubTaskTable({
  label,
  tasks,
  onOpen,
}: {
  label: string;
  tasks: readonly HubStatusTask[];
  onOpen: (taskNo: string) => void;
}) {
  // rows 换新数组时 Table 会把表内焦点挪到行：用 useMemo 包住，重渲染时不换
  const rows = useMemo(() => toRows(tasks, onOpen), [tasks, onOpen]);
  return (
    <Table
      aria-label={label}
      columns={COLUMNS}
      rows={rows}
      rowKey={(row) => row.key}
      rowHeight={52}
      rowAttrs={(row) => ({ 'data-task': row.taskNo ?? '—' })}
    />
  );
}

/** 站主的未读数：大于 0 的 number 才算，其余（缺键、0、不是数字）按 0 算。 */
function ownerUnread(unread: Record<string, number>): number {
  const count = unread['站主'];
  return typeof count === 'number' && count > 0 ? count : 0;
}

export function HubStatusView({ data, getLetters, getInbox }: { data: HubStatusData; getLetters: HubLettersReader; getInbox: HubInboxReader }) {
  // 分组也要记住：rows 的 useMemo 靠 tasks 的同一性才不会每次渲染都换新数组（Table 会因此把表内焦点挪到行）
  const open = useMemo(() => hubOpenTasks(data.tasks), [data.tasks]);
  const done = useMemo(() => hubDoneTasks(data.tasks), [data.tasks]);
  const [showDone, setShowDone] = useState(false);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [openInbox, setOpenInbox] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const openTaskRef = useRef<string | null>(null);

  const openLetters = useCallback((taskNo: string) => {
    openTaskRef.current = taskNo;
    setOpenTask(taskNo);
    setOpenInbox(false);
  }, []);

  // 关抽屉后把焦点还给那枚任务号按钮：按行上的 data-task 找回来（组件库的 Button 不收 ref，照 plugins-PluginsView 的做法）。
  const closeLetters = useCallback(() => {
    const taskNo = openTaskRef.current;
    openTaskRef.current = null;
    setOpenTask(null);
    if (taskNo === null) return;
    rootRef.current?.querySelector<HTMLButtonElement>(`tbody tr[data-task="${taskNo}"] button`)?.focus();
  }, []);

  // 两个抽屉互斥：开收件箱时关掉任务号抽屉；关抽屉后把焦点还给页首那枚按钮（Button 不收 ref，照上面的做法）。
  const openInboxDrawer = useCallback(() => {
    openTaskRef.current = null;
    setOpenTask(null);
    setOpenInbox(true);
  }, []);

  const closeInboxDrawer = useCallback(() => {
    setOpenInbox(false);
    rootRef.current?.querySelector<HTMLButtonElement>('[data-hub-inbox-button]')?.focus();
  }, []);

  const openRow = openTask === null ? undefined : data.tasks.find((task) => task.task === openTask);
  const openTitle = openRow?.title ?? null;

  return (
    <div className="hub" data-page="hub" ref={rootRef}>
      <p className="hub__unread" data-hub-unread>
        {hubUnreadText(data.unread)}
      </p>
      <Button
        variant="secondary"
        size="sm"
        className="hub-inbox-button"
        data-hub-inbox-button
        aria-label={hubInboxButtonLabel(ownerUnread(data.unread))}
        onClick={openInboxDrawer}
      >
        站主收件箱
      </Button>
      {data.tasks.length === 0 ? (
        <EmptyState title={EMPTY_TITLE} />
      ) : (
        <>
          <HubTaskTable label="没结项的主任务" tasks={open} onOpen={openLetters} />
          {done.length > 0 && (
            <div className="hub__done">
              <Button variant="secondary" size="sm" aria-expanded={showDone} onClick={() => setShowDone((value) => !value)}>
                已结项 {done.length} 个
              </Button>
              {showDone && <HubTaskTable label="已结项的主任务" tasks={done} onOpen={openLetters} />}
            </div>
          )}
        </>
      )}
      {openTask !== null && (
        <Drawer open onClose={closeLetters} title={openTitle === null ? openTask : `${openTask} ${openTitle}`}>
          <HubLettersDrawer key={openTask} task={openTask} title={openTitle} load={getLetters} />
        </Drawer>
      )}
      {openInbox && (
        <Drawer open onClose={closeInboxDrawer} title="站主收件箱">
          <HubInboxDrawer load={getInbox} />
        </Drawer>
      )}
    </div>
  );
}
