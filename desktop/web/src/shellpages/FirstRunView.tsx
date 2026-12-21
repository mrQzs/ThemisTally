// 首次启动视图（src/shellpages/FirstRunView.tsx）：卡片里头部 + 四步列表 + 底栏（结构照首启画布 :294–361）。
// 四步依次检查（规则在 firstRunModel）；前三步通过且服务 idle 时自动 startService 一次；错误框挂在出错那一步下面；
// 退出码 1 的「切换到那个窗口」是禁用按钮（站主 Q2-A）；[进入] 四步全过才可用。document.title「首次启动 · Themis Tally」。
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, CommandLine } from '../components';
import { ArrowRightIcon, CircleCheckIcon, CircleDashedIcon, CircleXIcon, LoaderCircleIcon } from '../icons';
import { Logo } from '../shell/Logo';
import { DisabledAction } from '../shell/DisabledAction';
import type { PickOutcome, ShellState } from './themisShell';
import type { ThemisShell } from './themisShell';
import { firstRunModel, type Picks, type StepError, type StepModel, type StepStatus } from './firstRunModel';
import { firstRunHeadline } from './exitCodes';
import { copyText, COPY_RESULT_TEXT, type CopyResult } from '../components';
import './first-run.css';

const STEP_NAMES = ['选择仓库', '运行时', 'Themis 内核', '本机服务'];

// 外壳调用的拒绝消息：取 Error.message；为空或不是字符串时用「操作失败」兜底。
function messageOf(e: unknown): string {
  return e instanceof Error && typeof e.message === 'string' && e.message !== '' ? e.message : '操作失败';
}

export interface FirstRunViewProps {
  shell: ThemisShell;
  navigate: (path: string) => void;
}

const ICON_LABEL: Record<StepStatus, string> = {
  pass: '通过',
  fail: '未通过',
  starting: '正在启动',
  wait: '等待',
};

function StepIcon({ status }: { status: StepStatus }) {
  if (status === 'pass') return <CircleCheckIcon width={18} height={18} />;
  if (status === 'fail') return <CircleXIcon width={18} height={18} />;
  if (status === 'starting') return <LoaderCircleIcon width={18} height={18} className="tt-spin" />;
  return <CircleDashedIcon width={18} height={18} />;
}

export function FirstRunView({ shell, navigate }: FirstRunViewProps) {
  const [state, setState] = useState<ShellState | null>(null);
  const [shellError, setShellError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Picks>({});
  const [copyResult, setCopyResult] = useState<CopyResult | null>(null);
  const requestedRef = useRef<Set<string>>(new Set());
  const lastStartTargetRef = useRef<string | null>(null);

  useEffect(() => {
    document.title = '首次启动 · Themis Tally';
  }, []);

  // 先订阅 service-state 再调 getState，之后以最近一次 service-state 为准；卸载时取消订阅。
  useEffect(() => {
    const off = shell.on('service-state', (svc) => {
      setState((prev) => (prev ? { ...prev, service: svc } : prev));
    });
    shell.getState().then(setState).catch((e) => setShellError(messageOf(e)));
    return off;
  }, [shell]);

  const model = state ? firstRunModel(state, picks) : null;

  // 自动启动：前三步通过且（service idle，或 service.repo 不是要启动的仓库）时调一次；同一仓库已 exited 不自动重启。
  useEffect(() => {
    if (!state || !model) return;
    if (!model.steps123pass || !model.repoToStart) return;
    if (state.service.kind === 'exited' && state.service.repo === model.repoToStart) return;
    const svcRepo = state.service.kind === 'idle' ? null : state.service.repo;
    const needStart = state.service.kind === 'idle' || svcRepo !== model.repoToStart;
    if (needStart && !requestedRef.current.has(model.repoToStart)) {
      requestedRef.current.add(model.repoToStart);
      lastStartTargetRef.current = model.repoToStart;
      setShellError(null);
      shell.startService(model.repoToStart).catch((e) => setShellError(messageOf(e)));
    }
  }, [state, model, shell]);

  const applyPick = useCallback((which: keyof Picks, r: PickOutcome) => {
    setPicks((p) => ({ ...p, [which]: r }));
    if (r.kind === 'saved') setState(r.state);
  }, []);

  const onPickRepo = useCallback(async () => {
    setCopyResult(null);
    setShellError(null);
    try {
      const outcome = await shell.pickRepo();
      if (outcome.kind === 'saved' && outcome.id) {
        requestedRef.current.delete(outcome.id);
      }
      applyPick('repo', outcome);
    } catch (e) {
      setShellError(messageOf(e));
    }
  }, [shell, applyPick]);

  const onPickPython = useCallback(async () => {
    setShellError(null);
    try {
      applyPick('python', await shell.pickPython());
    } catch (e) {
      setShellError(messageOf(e));
    }
  }, [shell, applyPick]);

  const onPickKit = useCallback(async () => {
    setShellError(null);
    try {
      applyPick('kit', await shell.pickKit());
    } catch (e) {
      setShellError(messageOf(e));
    }
  }, [shell, applyPick]);

  const onRestart = useCallback(() => {
    if (model?.repoToStart) {
      lastStartTargetRef.current = model.repoToStart;
      setShellError(null);
      shell.startService(model.repoToStart).catch((e) => setShellError(messageOf(e)));
    }
  }, [shell, model]);

  const onEnterGlobal = useCallback(() => {
    lastStartTargetRef.current = '__global__';
    setShellError(null);
    setPicks((p) => {
      if (!p.repo) return p;
      const next = { ...p };
      delete next.repo;
      return next;
    });
    shell.startService('__global__').catch((e) => setShellError(messageOf(e)));
  }, [shell]);

  const onRetryShellError = useCallback(() => {
    setShellError(null);
    if (!state) {
      shell.getState().then(setState).catch((e) => setShellError(messageOf(e)));
      return;
    }
    const target = lastStartTargetRef.current ?? (model?.steps123pass ? model.repoToStart : null);
    if (target) {
      requestedRef.current.add(target);
      shell.startService(target).catch((e) => setShellError(messageOf(e)));
    } else {
      shell.getState().then(setState).catch((e) => setShellError(messageOf(e)));
    }
  }, [shell, state, model]);

  const onCopy = useCallback(
    async (text: string) => {
      setCopyResult(await copyText(text));
    },
    [],
  );

  const footNote = model
    ? model.allPass
      ? '四项检查都通过了'
      : model.noAgent
        ? '接入后点“重新选择”再检查一次'
        : model.hasError
          ? '处理好上面标出的问题，再接着检查'
          : '四步依次检查，全部通过后才能进入'
    : '四步依次检查，全部通过后才能进入';

  const renderError = (error: StepError, index: number) => {
    const small = { variant: 'secondary' as const, size: 'sm' as const };
    return (
      <div key={`err-${index}`} className="tt-fr__err" role="alert" data-step-error={index}>
        {error.kind === 'not-git' && (
          <>
            <span>这个文件夹不是 Git 仓库。</span>
            <span>换一个 Git 仓库再试。</span>
            <div>
              <Button {...small} onClick={onPickRepo}>
                重新选择
              </Button>
            </div>
          </>
        )}
        {error.kind === 'no-agent' && (
          <>
            <span>这个仓库还没有接入 Themis Tally。</span>
            <span>点击“重新选择”再次选中该目录即可一键自动接入并配齐配置，或在终端里运行下面的命令接入，然后重新选择。</span>
            <CommandLine size="md" command={`themis install "${error.path ?? ''}"`} onCopy={onCopy} />
            {copyResult && <span className="tt-fr__copyres">{COPY_RESULT_TEXT[copyResult]}</span>}
            <div>
              <Button {...small} onClick={onPickRepo}>
                重新选择
              </Button>
            </div>
          </>
        )}
        {error.kind === 'no-python' && (
          <>
            <span>找不到可用的运行时（Bun / Node）。</span>
            <span>安装后重试，或手动指定运行时可执行文件。</span>
            {error.path && <span>{`所选运行时不能用：${error.path}（要能正常运行）`}</span>}
            <div>
              <Button {...small} onClick={onPickPython}>
                指定运行时…
              </Button>
            </div>
          </>
        )}
        {error.kind === 'no-kit' && (
          <>
            <span>找不到 Themis 内核程序。</span>
            <span>请安装 themis 或手动指定内核目录。</span>
            {error.path && <span>{`所选目录里的 Themis 内核不能用：${error.path}（要能运行 themis --version）`}</span>}
            <div>
              <Button {...small} onClick={onPickKit}>
                指定内核目录…
              </Button>
            </div>
          </>
        )}
        {error.kind === 'exit-1' && (
          <>
            <span>{firstRunHeadline(1)}</span>
            <span>切换到那个窗口继续。</span>
            <div>
              <DisabledAction {...small} label="切换到那个窗口" reason="接入真实外壳后可用" />
            </div>
          </>
        )}
        {error.kind === 'exit-2' && <span>{firstRunHeadline(2)}</span>}
        {error.kind === 'exit-other' && (
          <>
            <span>{firstRunHeadline(error.code ?? 0)}</span>
            <span>重新启动；反复出现时打开设置检查运行时与 Themis 内核。</span>
            <div>
              <Button {...small} onClick={onRestart}>
                重新启动
              </Button>
            </div>
          </>
        )}
      </div>
    );
  };

  const renderStep = (step: StepModel, index: number) => (
    <li key={index} className={`tt-fr__step${step.dimmed ? ' tt-fr__step--wait' : ''}`} data-step={index + 1} data-status={step.status}>
      <div className="tt-fr__row">
        <span className="tt-fr__no" aria-hidden="true">
          {index + 1}
        </span>
        <span className="tt-fr__name">{STEP_NAMES[index]}</span>
        {index === 0 ? (
          <code className="tt-fr__path">{step.value}</code>
        ) : step.live ? (
          <span className="tt-fr__val" aria-live="polite">
            {step.value}
          </span>
        ) : (
          <span className="tt-fr__val">{step.value}</span>
        )}
        {step.action === 'choose' && (
          <Button variant="ghost" size="sm" onClick={onPickRepo}>
            选择…
          </Button>
        )}
        {step.action === 'change' && (
          <Button variant="ghost" size="sm" onClick={onPickRepo}>
            更换…
          </Button>
        )}
        <span className={`tt-fr__icon tt-fr__icon--${step.status}`} role="img" aria-label={ICON_LABEL[step.status]}>
          <StepIcon status={step.status} />
        </span>
      </div>
      {step.error && renderError(step.error, index)}
    </li>
  );

  return (
    <section className="tt-fr" aria-labelledby="tt-fr-title">
      <div className="tt-fr__head">
        <span className="tt-fr__logo" aria-hidden="true">
          <Logo />
        </span>
        <h1 id="tt-fr-title" className="tt-fr__title">
          欢迎使用 Themis Tally
        </h1>
        <p className="tt-fr__sub">选择一个本地 Git 项目仓库即可开始，或者先不选仓库直接配置 AI 账号与模型</p>
      </div>
      <ol className="tt-fr__steps">{model ? model.steps.map(renderStep) : null}</ol>
      {shellError && (
        <div className="tt-fr__err-wrap">
          <p className="tt-fr__err" role="alert">
            {shellError}
          </p>
          {state?.service.kind !== 'starting' && (
            <div className="tt-fr__err-actions">
              <Button variant="secondary" size="sm" onClick={onRetryShellError}>
                重试
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setShellError(null)}>
                关闭
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="tt-fr__foot">
        <span className="tt-fr__note">{footNote}</span>
        {!model?.allPass && (state?.service.kind === 'idle' || state?.service.kind === 'exited') && (
          <Button variant="ghost" size="sm" onClick={onEnterGlobal}>
            暂不选择仓库，先配置账号与模型
          </Button>
        )}
        <Button variant="primary" size="lg" disabled={!model?.allPass} onClick={() => navigate('/overview')}>
          进入
          <ArrowRightIcon width={16} height={16} />
        </Button>
      </div>
    </section>
  );
}
