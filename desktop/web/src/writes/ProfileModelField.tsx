// profile 对话框的「模型」字段（T076 第 9 步）：缺省与原来一字不差——TextField「模型」加「手填的模型没有核实」。
// 适配器是 pi 的运行时额外多一个 [列出模型]：起一个 models 作业（与运行时页的 [模型] 共用同一个槽），从内核列出
// 的模型里选；仍然可以手填。别的适配器与 quizs 一支没有这个入口。
import { useEffect, useState } from 'react';
import { Button, Select, TextField } from '../components';
import { DisabledAction } from '../shell/DisabledAction';
import { ensureJob, restartJob, useBusyRuntime, useJob } from '../jobs/jobStore';
import { modelsData, type ModelsRow } from './RuntimeModels';
import { validModel as validModelText } from './profileRules';
import './profile-model-field.css';

// 疑似凭据的行内核已脱敏成 <redacted>：不进选项。
const REDACTED = '<redacted>';
// 列不出来的四种（失败、超时、取消、建不了作业）共用的一句；有报错原文时接「：<第一行>」。
const LIST_FAILED = '没能列出模型';
// 末项：选它回到手填（不清空已填的值）。
const MANUAL_OPTION = { value: '', label: '手填…' };

/** 终态： succeeded / failed / cancelled / timed_out（jobStore 的 isTerminal，这里不重复导出）。 */
function terminal(state: string): boolean {
  return state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'timed_out';
}

/** 列模型失败的一句：messages 非空时接「：<第一行>」。 */
function failedText(messages: readonly string[]): string {
  return messages.length > 0 ? `${LIST_FAILED}：${messages[0]}` : LIST_FAILED;
}

/** 选项：每行 provider/model，去掉 <redacted> 的行、去掉不合服务侧 validModel 的行、去重。 */
function modelOptions(rows: readonly ModelsRow[]): string[] {
  const out: string[] = [];
  for (const row of rows) {
    if (row.provider === REDACTED || row.model === REDACTED) continue;
    const value = `${row.provider}/${row.model}`;
    if (!validModelText(value)) continue;
    if (out.includes(value)) continue;
    out.push(value);
  }
  return out;
}

export interface ProfileModelFieldProps {
  runtime: string;
  adapter: string;
  model: string;
  onChange: (value: string) => void;
  /** 手填提示的原文（MODEL_HELP）。 */
  help: string;
  /** 模型不合法的原文（MODEL_ERROR）。 */
  error: string;
  /** 当前填的模型合不合法（ProfileForm 的 modelValid）。 */
  validModel: boolean;
}

export function ProfileModelField({ runtime, adapter, model, onChange, help, error, validModel }: ProfileModelFieldProps) {
  const [jobId, setJobId] = useState<string | null>(null);
  // 选了末项「手填…」就回到文本框（model 的值不清空）；换 runtime 或新的一次列出成功都会复位。
  const [manual, setManual] = useState(false);
  const { job, createError, creating } = useJob('models', runtime);
  const busy = useBusyRuntime('models');
  // 换 runtime 就退回文本框（model 的值由 ProfileForm 留着）：不认上一个 runtime 的作业。
  useEffect(() => {
    setJobId(null);
    setManual(false);
  }, [runtime]);

  const mine = job !== null && job.id === jobId ? job : null;
  const data = mine === null ? null : modelsData(mine);
  // 只认这次记下的作业 id 与这个 runtime 的结果。
  const listed = mine !== null && mine.state === 'succeeded' && data !== null && data.runtime === runtime;
  const options = listed ? modelOptions(data.models) : [];
  const showSelect = options.length > 0 && !manual;
  const running = creating || (mine !== null && (mine.state === 'queued' || mine.state === 'running'));
  // 失败只在终态且不是 succeeded（或建不了作业）时写：排队、运行中都还在跑，不是失败。
  const failure =
    createError !== null
      ? failedText(createError.messages)
      : mine !== null && terminal(mine.state) && mine.state !== 'succeeded'
        ? failedText(mine.envelope?.messages ?? [])
        : null;
  // 新的一次列出成功：回到下拉（这次列出的结果优先，不把上一次的「手填…」留下来）。
  useEffect(() => {
    if (listed) setManual(false);
  }, [listed]);

  // 先 ensureJob（已有作业不另建），拿到的作业已是终态且属于本 runtime 时再 restartJob；次序不能反。
  const start = () => {
    void ensureJob('models', runtime).then((first) => {
      if (first !== null && terminal(first.state)) {
        void restartJob('models', runtime).then((next) => setJobId(next?.id ?? null));
        return;
      }
      setJobId(first?.id ?? null);
    });
  };

  const inList = showSelect && options.some((value) => value === model);
  const selectOptions = [...options.map((value) => ({ value, label: value })), MANUAL_OPTION];

  // 「手填…」只把界面切回文本框：不调 onChange，model 的值照旧留在 ProfileForm 里。
  const onSelectChange = (value: string) => {
    if (value === '') {
      setManual(true);
      return;
    }
    setManual(false);
    onChange(value);
  };

  return (
    <div className="pmf-field">
      {showSelect ? (
        <Select
          label="模型"
          value={inList ? model : ''}
          onChange={(e) => onSelectChange(e.target.value)}
          options={selectOptions}
        />
      ) : (
        <TextField
          label="模型"
          value={model}
          onChange={(e) => onChange(e.target.value)}
          mono
          help={help}
          error={model !== '' && !validModel ? error : undefined}
        />
      )}
      {showSelect && !inList ? <p className="pmf-note">{help}</p> : null}
      {failure !== null ? <p className="pmf-fail">{failure}</p> : null}
      {adapter === 'pi' ? (
        busy !== null && busy !== runtime ? (
          <DisabledAction label="列出模型" variant="secondary" size="sm" reason={`正在列 ${busy} 的模型`} />
        ) : (
          <Button variant="secondary" size="sm" loading={running} loadingText="正在列出模型…" onClick={start}>
            列出模型
          </Button>
        )
      ) : null}
    </div>
  );
}
