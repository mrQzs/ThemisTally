// 角色与模型页（合同第 2、5 条）：并行读 getRoles/getProfiles/getPresets，任一失败按 roles→profiles→presets 顺序返回第一个失败信封；
// 不传 isEmpty（?mock=empty 时仍 data）；差异读取经 onDiff 回调（页面持 diffPresets，视图不调 api）。
import { useEffect, useState } from 'react';
import { PageFrame } from '../shell/PageFrame';
import {
  diffPresets,
  getPresets,
  getProfiles,
  getRoles,
  getHubRoles,
  getQuizsLive,
  type Envelope,
  type HubRolesData,
  type PresetDiffData,
  type PresetsData,
  type ProfilesData,
  type QuizsLiveData,
  type RolesData,
  type WriteArgs,
} from '../api';
import { Button, Checkbox, Dialog, Select } from '../components';
import { RolesView, type RolesViewData } from './readonly1/roles-RolesView';
import { roleName } from './readonly1/roles-logic';
import { NewProfileAction } from '../writes/ProfileForm';
import { PresetSaveAction } from '../writes/PresetSaveForm';
import { useWriteFlow } from '../writes/useWriteFlow';
import { WriteFlow } from '../writes/WriteConfirmDialog';
import { RoleMatcherModal } from './RoleMatcherModal';

// 并行读四个：前三个（roles/profiles/presets）里第一个坏的按 roles→profiles→presets 顺序整页返回那个失败信封；
// hub 的信封整个放进 data.hub，不参与整页失败判定（hub 读失败只在七端岗位那一组显示）。
const loadRoles = (): Promise<Envelope<RolesViewData>> =>
  Promise.all([getRoles(), getProfiles(), getPresets(), getHubRoles()]).then(([roles, profiles, presets, hub]) => {
    const firstBad = [roles, profiles, presets].find((e) => !e.ok || e.data == null);
    if (firstBad) return firstBad as unknown as Envelope<RolesViewData>;
    return {
      ok: true,
      exit_code: 0,
      data: {
        roles: roles.data as RolesData,
        profiles: profiles.data as ProfilesData,
        presets: presets.data as PresetsData,
        hub,
      },
      output: [],
      messages: [],
      command: roles.command,
      elapsed_ms: 0,
    };
  });

function ApplyAllRolesAction({ reload }: { reload: () => Promise<void> }) {
  const { start, flow } = useWriteFlow(reload);
  const [open, setOpen] = useState(false);
  const [profiles, setProfiles] = useState<{ id: string; model: string }[]>([]);
  const [selectedProfile, setSelectedProfile] = useState('');
  const [includeAll, setIncludeAll] = useState(false);

  const onOpen = () => {
    setOpen(true);
    getProfiles().then((env) => {
      if (env.ok && env.data) {
        const list = env.data.profiles.map((p) => ({ id: p.id, model: `${p.provider}/${p.model}` }));
        setProfiles(list);
        setSelectedProfile((cur) => cur || list[0]?.id || '');
      }
    });
  };

  const onApply = () => {
    if (!selectedProfile) return;
    const args: WriteArgs = {
      profile: selectedProfile,
      ...(includeAll ? { include_all_dispatcher: 'true' } : {}),
    };
    setOpen(false);
    start({ action: 'role.apply_all', args });
  };

  return (
    <>
      <Button variant="secondary" size="md" onClick={onOpen}>
        一键全部复用
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="一键复用单个模型到全部角色"
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button variant="primary" size="md" disabled={!selectedProfile} onClick={onApply}>
              确认全部复用
            </Button>
          </>
        }
      >
        <div className="tt-apply-all">
          <p className="tt-apply-all__hint">
            允许将同一个 Profile 同时绑定到全部七端岗位与执行角色（无需担心并发冲突）。
          </p>
          {profiles.length === 0 ? (
            <p className="tt-apply-all__empty">还没有可用的 Profile，请先点击「新建 profile」。</p>
          ) : (
            <>
              <Select
                label="选择要复用的 Profile"
                value={selectedProfile}
                options={profiles.map((p) => ({ value: p.id, label: `${p.id}（${p.model}）` }))}
                onChange={(e) => setSelectedProfile(e.target.value)}
              />
              <Checkbox
                label="同时覆盖交互式/默认关闭的调度角色"
                checked={includeAll}
                onChange={(checked) => setIncludeAll(checked)}
              />
            </>
          )}
        </div>
      </Dialog>
      <WriteFlow flow={flow} />
    </>
  );
}

export default function RolesPage() {
  // live 单独读一次（合同第 2 节）：null 表示还没回来，证书格写「读取中」；卸载之后不写状态。
  // 读不读得出都不参与整页失败判定，也不等 loadRoles 的四个读。
  const [live, setLive] = useState<Envelope<QuizsLiveData> | null>(null);
  const [matcherOpen, setMatcherOpen] = useState(false);
  useEffect(() => {
    let on = true;
    getQuizsLive().then((env) => {
      if (on) setLive(env);
    });
    return () => {
      on = false;
    };
  }, []);
  return (
    <PageFrame<RolesViewData>
      title="角色与模型"
      description="四个角色各用哪个 CLI 与模型；方案可以一键切换"
      load={loadRoles}
      actions={(reload) => (
        <>
          <ApplyAllRolesAction reload={reload} />
          <Button variant="secondary" size="md" onClick={() => setMatcherOpen(true)}>
            自动匹配模型
          </Button>
          <PresetSaveAction reload={reload} roleLabel={roleName} />
          <NewProfileAction reload={reload} />
          <RoleMatcherModal
            open={matcherOpen}
            onClose={() => setMatcherOpen(false)}
            onApplied={async () => {
              setMatcherOpen(false);
              await reload();
            }}
          />
        </>
      )}
    >
      {(data, reload) => <RolesView data={data} onDiff={diffPresets} reload={reload} live={live} />}
    </PageFrame>
  );
}
