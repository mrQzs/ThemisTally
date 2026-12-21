// 七端与信箱视图（合同第 12 步 / B7）：页首一行未读加一枚「站主收件箱」按钮，下面每个主任务一行、九个阶段一格。
// 两张表（没结项的在上、已结项的缺省收起）；主任务为空时放同一个空态。阶段格没有文字，无障碍名称与 title 逐字相同
// （B6 的 hubStageLabel），读屏念的是「阶段：状态（工人），开工 …，交付 …」。任务号是一枚按钮，点开右侧抽屉看这个主任务的
// 信件（./hub-LettersDrawer）；页首那枚按钮点开站主收件箱抽屉（./hub-InboxDrawer），两个抽屉互斥。表格的 rows 用
// useMemo 包住，重渲染时不抢表内焦点。视图只收数据：从 ./hub-logic 与 ./hub-LettersDrawer、./hub-InboxDrawer 引纯函数与
// 组件，从 ../../api 只 import type。
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Drawer, EmptyState, Table, type TableColumn } from '../../components';
import type { HubBudgetReceipt, HubReplyReceipt, HubStatusData, HubStatusTask } from '../../api';
import { HubBudgetDialog } from '../../writes/HubBudgetDialog';
import { HubRecheckDialog } from '../../writes/HubRecheckDialog';
import { useRecheckJob } from '../../jobs/hubRecheckStore';
import { HubStopDialog } from '../../writes/HubStopDialog';
import { HubLettersDrawer, type HubLettersReader } from './hub-LettersDrawer';
import { HubTurnsSwitch } from './hub-TurnsPanel';
import { HubInboxDrawer, type HubInboxReader } from './hub-InboxDrawer';
import {
  hubBudgetDoneLine,
  hubDoneTasks,
  hubInboxButtonLabel,
  hubOpenTasks,
  hubStageLabel,
  hubStopDoneLine,
  hubTaskActionsAllowed,
  hubTaskStatusText,
  hubUnreadText,
} from './hub-logic';
import './hub-styles.css';

const EMPTY_TITLE = '这个仓库还没有 hub 的主任务';
/** 任务号能点开信件抽屉的形状（scripts/kit_roles.py 的 HUB_TASK_RE）：T 加 3 到 6 位 ASCII 数字。 */
const TASK_NO_RE = /^T[0-9]{3,6}$/u;

const PIPELINE_STEPS: readonly { step: string; name: string; desc: string }[] = [
  { step: '1', name: '规划', desc: '拆解方案' },
  { step: '2', name: '合同', desc: '定验收标准' },
  { step: '3', name: '战前门禁', desc: '开工预检' },
  { step: '4', name: '战前复核 (JEV)', desc: '独立评审' },
  { step: '5', name: '一审', desc: '开工前审核' },
  { step: '6', name: '执行', desc: '编写代码' },
  { step: '7', name: '战后门禁', desc: '运行测试' },
  { step: '8', name: '战后复核 (JEV)', desc: '独立复核' },
  { step: '9', name: '终审', desc: '最终验收' },
];

const STAGE_LEGEND: readonly { status: string; label: string }[] = [
  { status: 'delivered', label: '已交付（完成）' },
  { status: 'assigned', label: '进行中' },
  { status: 'paused', label: '暂停' },
  { status: 'failed', label: '失败' },
  { status: 'idle', label: '未开始' },
  { status: 'none', label: '无记录' },
];

export function HubBeginnerGuide() {
  return (
    <details className="hub-guide" open>
      <summary className="hub-guide__summary">
        <span className="hub-guide__title">一图看懂「七端与信箱」（多 AI 流水线协作）</span>
        <span className="hub-guide__toggle">点击收起 / 展开</span>
      </summary>
      <div className="hub-guide__body">
        <div className="hub-guide__terms">
          <div className="hub-guide__term">
            <strong>什么是「七端」？</strong>
            <span>7 个分工明确的 AI 岗位（协调、规划、合同、门禁、审核、执行，以及独立复核裁判 JEV），像软件团队一样按流水线自动接力完成开发任务。</span>
          </div>
          <div className="hub-guide__term">
            <strong>什么是「信箱」？</strong>
            <span>各 AI 岗位之间的工作交接记录。点击下方表格里的任务编号（如 T072），就能查看每一步的交接信件、执行回合与花费。</span>
          </div>
          <div className="hub-guide__term">
            <strong>什么是「站主」？</strong>
            <span>站主就是你自己（项目负责人）。平时 AI 会自动推进；遇到需要你拍板或卡住时，会发信到「站主收件箱」，点进去回信即可继续。</span>
          </div>
        </div>
        <div className="hub-pipeline" aria-label="九阶段协作流程">
          {PIPELINE_STEPS.map((item, idx) => (
            <span key={item.step} className="hub-pipeline__item">
              {idx > 0 && (
                <span className="hub-pipeline__arrow" aria-hidden="true">
                  →
                </span>
              )}
              <span className="hub-pipeline__step">
                <span className="hub-pipeline__num">{item.step}</span>
                <span className="hub-pipeline__name">{item.name}</span>
                <span className="hub-pipeline__desc">{item.desc}</span>
              </span>
            </span>
          ))}
        </div>
        <p className="hub-guide__steps">
          快速上手：① 点击右上角「新建主任务…」写下你的需求 → ② 点击「启动 Hub 调度」让 AI 团队自动推进 → ③ 有未读提醒时打开「站主收件箱」回复。
        </p>
      </div>
    </details>
  );
}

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

/** 任务号那一格：任务号按钮在前；进行中或阻塞的主任务才在后面带停止与追加预算入口。 */
function taskCell(task: HubStatusTask, onOpen: (taskNo: string) => void, onStop: (taskNo: string) => void, onBudget: (taskNo: string) => void, onRecheck: (taskNo: string) => void): ReactNode {
  const taskNo = task.task;
  if (taskNo === null) return '—';
  if (!TASK_NO_RE.test(taskNo)) return taskNo;
  return (
    <>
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
      {hubTaskActionsAllowed(task) && (
        <span className="hub-task-ops">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`停止 ${taskNo}`}
            onClick={() => onStop(taskNo)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.stopPropagation();
            }}
          >
            停止…
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`给 ${taskNo} 追加预算`}
            onClick={() => onBudget(taskNo)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.stopPropagation();
            }}
          >
            追加预算…
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`重新核验 ${taskNo}`}
            onClick={() => onRecheck(taskNo)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.stopPropagation();
            }}
          >
            重新核验…
          </Button>
        </span>
      )}
    </>
  );
}

function toRows(tasks: readonly HubStatusTask[], onOpen: (taskNo: string) => void, onStop: (taskNo: string) => void, onBudget: (taskNo: string) => void, onRecheck: (taskNo: string) => void): HubRow[] {
  return tasks.map((task, index) => ({
    key: `${task.task ?? 'none'}#${index}`,
    任务: taskCell(task, onOpen, onStop, onBudget, onRecheck),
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
  onStop,
  onBudget,
  onRecheck,
}: {
  label: string;
  tasks: readonly HubStatusTask[];
  onOpen: (taskNo: string) => void;
  onStop: (taskNo: string) => void;
  onBudget: (taskNo: string) => void;
  onRecheck: (taskNo: string) => void;
}) {
  // rows 换新数组时 Table 会把表内焦点挪到行：用 useMemo 包住，重渲染时不换
  const rows = useMemo(() => toRows(tasks, onOpen, onStop, onBudget, onRecheck), [tasks, onOpen, onStop, onBudget, onRecheck]);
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

export function HubStatusView({ data, getLetters, getInbox, reload }: { data: HubStatusData; getLetters: HubLettersReader; getInbox: HubInboxReader; reload: () => Promise<void> }) {
  // 分组也要记住：rows 的 useMemo 靠 tasks 的同一性才不会每次渲染都换新数组（Table 会因此把表内焦点挪到行）
  const open = useMemo(() => hubOpenTasks(data.tasks), [data.tasks]);
  const done = useMemo(() => hubDoneTasks(data.tasks), [data.tasks]);
  const [showDone, setShowDone] = useState(false);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [openInbox, setOpenInbox] = useState(false);
  const [stopTask, setStopTask] = useState<string | null>(null);
  const [stopDone, setStopDone] = useState<string | null>(null);
  const [budgetTask, setBudgetTask] = useState<string | null>(null);
  const [budgetDone, setBudgetDone] = useState<string | null>(null);
  const [recheckTask, setRecheckTask] = useState<string | null>(null);
  const { job: recheckJob } = useRecheckJob(recheckTask ?? '');
  const [focusTask, setFocusTask] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const openTaskRef = useRef<string | null>(null);
  const sentDataRef = useRef<HubStatusData | null>(null);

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

  const openStop = useCallback((taskNo: string) => {
    setStopTask(taskNo);
  }, []);

  const closeStop = useCallback(() => {
    setStopTask(null);
  }, []);

  const stopSent = useCallback((receipt: HubReplyReceipt) => {
    const taskNo = stopTask;
    if (taskNo === null) return;
    setStopTask(null);
    setStopDone(hubStopDoneLine(taskNo, receipt.delivered, receipt.audit));
    sentDataRef.current = data;
    setFocusTask(taskNo);
    reload();
  }, [data, reload, stopTask]);

  const openBudget = useCallback((taskNo: string) => {
    setBudgetTask(taskNo);
  }, []);

  const closeBudget = useCallback(() => {
    setBudgetTask(null);
  }, []);

  const budgetSent = useCallback((receipt: HubBudgetReceipt) => {
    const taskNo = budgetTask;
    if (taskNo === null) return;
    setBudgetTask(null);
    setBudgetDone(hubBudgetDoneLine(taskNo, receipt));
    sentDataRef.current = data;
    setFocusTask(taskNo);
    reload();
  }, [budgetTask, data, reload]);

  const openRecheck = useCallback((taskNo: string) => {
    setRecheckTask(taskNo);
  }, []);

  const recheckFinished = useCallback((): boolean => {
    return recheckJob !== null && (recheckJob.state === 'succeeded' || recheckJob.state === 'failed' || recheckJob.state === 'cancelled' || recheckJob.state === 'timed_out');
  }, [recheckJob]);

  const closeRecheck = useCallback((finished: boolean) => {
    const taskNo = recheckTask;
    setRecheckTask(null);
    if (taskNo === null || (!finished && !recheckFinished())) return;
    sentDataRef.current = data;
    setFocusTask(taskNo);
    reload();
  }, [data, recheckFinished, reload, recheckTask]);

  // 对话框卸载会把焦点还给入口；等重读换新 data 之后，再把焦点交给那一行的任务号按钮。
  useEffect(() => {
    if (focusTask === null || data === sentDataRef.current) return;
    sentDataRef.current = null;
    const row = rootRef.current?.querySelector<HTMLButtonElement>(`tbody tr[data-task="${focusTask}"] button.hub-task-button`);
    setFocusTask(null);
    row?.focus();
  }, [data, focusTask]);

  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const stopRecheckEnter = (event: KeyboardEvent): void => {
      if (event.key !== 'Enter' || !(event.target instanceof Element)) return;
      if (event.target.closest('button[aria-label^="重新核验 "]') !== null) event.stopPropagation();
    };
    root.addEventListener('keydown', stopRecheckEnter, true);
    return () => root.removeEventListener('keydown', stopRecheckEnter, true);
  }, []);

  const openRow = openTask === null ? undefined : data.tasks.find((task) => task.task === openTask);
  const openTitle = openRow?.title ?? null;
  const activeCount = open.filter((task) => task.status === 'active').length;
  const blockedCount = open.filter((task) => task.status === 'blocked').length;
  const ownerUnreadCount = ownerUnread(data.unread);

  return (
    <div className="hub" data-page="hub" ref={rootRef}>
      <HubBeginnerGuide />

      <div className="hub-summary" aria-label="协作任务概览">
        <div className="hub-summary__card">
          <span className="hub-summary__label">进行中主任务</span>
          <strong className="hub-summary__value tt-num">{activeCount}</strong>
        </div>
        <div className={`hub-summary__card${blockedCount > 0 ? ' hub-summary__card--warn' : ''}`}>
          <span className="hub-summary__label">阻塞 / 待处理</span>
          <strong className="hub-summary__value tt-num">{blockedCount}</strong>
        </div>
        <div className={`hub-summary__card${ownerUnreadCount > 0 ? ' hub-summary__card--accent' : ''}`}>
          <span className="hub-summary__label">发给你（站主）的未读信</span>
          <strong className="hub-summary__value tt-num">{ownerUnreadCount}</strong>
        </div>
        <div className="hub-summary__card">
          <span className="hub-summary__label">已结项主任务</span>
          <strong className="hub-summary__value tt-num">{done.length}</strong>
        </div>
      </div>

      <div className="hub__toolbar">
        <p className="hub__unread" data-hub-unread>
          {hubUnreadText(data.unread)}
        </p>
        <Button
          variant="secondary"
          size="sm"
          className="hub-inbox-button"
          data-hub-inbox-button
          aria-label={hubInboxButtonLabel(ownerUnreadCount)}
          onClick={openInboxDrawer}
        >
          站主收件箱
        </Button>
      </div>
      {stopDone !== null && <p className="hub-task-done">{stopDone}</p>}
      {budgetDone !== null && <p className="hub-task-done">{budgetDone}</p>}
      {data.tasks.length === 0 ? (
        <EmptyState
          title={EMPTY_TITLE}
          description="点击右上角「新建主任务…」填写需求目标，再点击「启动 Hub 调度」即可开启多岗位协作。"
        />
      ) : (
        <>
          <div className="hub-legend" aria-label="阶段圆点颜色说明">
            <span className="hub-legend__title">阶段圆点图例（从左到右对应上方 9 步）：</span>
            <span className="hub-legend__items">
              {STAGE_LEGEND.map((item) => (
                <span key={item.status} className="hub-legend__item">
                  <span className="hub-legend__dot" data-status={item.status} aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
              ))}
            </span>
            <span className="hub-legend__tip">悬停圆点看阶段详情 · 点击任务号看交接信件</span>
          </div>
          <HubTaskTable label="没结项的主任务" tasks={open} onOpen={openLetters} onStop={openStop} onBudget={openBudget} onRecheck={openRecheck} />
          {done.length > 0 && (
            <div className="hub__done">
              <Button variant="secondary" size="sm" aria-expanded={showDone} onClick={() => setShowDone((value) => !value)}>
                已结项 {done.length} 个
              </Button>
              {showDone && <HubTaskTable label="已结项的主任务" tasks={done} onOpen={openLetters} onStop={openStop} onBudget={openBudget} onRecheck={openRecheck} />}
            </div>
          )}
        </>
      )}
      {stopTask !== null && <HubStopDialog task={stopTask} onClose={closeStop} onSent={stopSent} />}
      {budgetTask !== null && <HubBudgetDialog task={budgetTask} onClose={closeBudget} onDone={budgetSent} />}
      {recheckTask !== null && <HubRecheckDialog task={recheckTask} onClose={closeRecheck} />}
      {openTask !== null && (
        <Drawer open onClose={closeLetters} title={openTitle === null ? openTask : `${openTask} ${openTitle}`}>
          <HubTurnsSwitch key={openTask} task={openTask}>
            <HubLettersDrawer key={openTask} task={openTask} title={openTitle} load={getLetters} />
          </HubTurnsSwitch>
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
