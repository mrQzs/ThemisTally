// 角色与模型视图（合同第 5 节）：新手快速配置台在上，底层明细（当前方案条、角色卡两列网格、七端岗位、决策端、profile 表、方案表）
// 默认折叠在高级配置里按需展开；只收数据与回调（onDiff 由页面提供，视图不调 api）。
import { useMemo } from 'react';
import type {
  AccountProviderDescriptor,
  AccountSummary,
  Envelope,
  HubRolesData,
  PresetDiffData,
  PresetsData,
  ProfilesData,
  ProviderPreset,
  QuizsLiveData,
  RolesData,
} from '../../api';
import {
  RolesQuickSetup,
  type AddCustomModelsResult,
  type EnsureAccountModelResult,
  type FetchAccountModelsResult,
} from './roles-QuickSetup';
import { RoleCard } from './roles-RoleCard';
import { PresetBar } from './roles-PresetBar';
import { HubPosts } from './roles-HubPosts';
import { DecisionsCard } from './roles-DecisionsCard';
import { ProfilesTable } from './roles-ProfilesTable';
import { PresetsTable } from './roles-PresetsTable';
import { normalizeRole, profileIds } from './roles-logic';
// 样式表接线（终审 B1）：放在组件 import 之后，使本表晚于 common-section.css 载入。
import './roles-styles.css';

export interface RolesViewData {
  roles: RolesData;
  profiles: ProfilesData;
  presets: PresetsData;
  hub: Envelope<HubRolesData>;
  accounts?: AccountSummary[];
  accountProviders?: AccountProviderDescriptor[];
  providerPresets?: ProviderPreset[];
}

export interface RolesViewProps {
  data: RolesViewData;
  onDiff: (a: string, b: string) => Promise<Envelope<PresetDiffData>>;
  reload?: () => Promise<void>;
  live: Envelope<QuizsLiveData> | null;
  onOpenMatcher?: () => void;
  onEnsureAccountModelProfile?: (account: AccountSummary, model: string) => Promise<EnsureAccountModelResult>;
  onFetchAccountModels?: (account: AccountSummary) => Promise<FetchAccountModelsResult>;
  onAddCustomAccountModels?: (account: AccountSummary, rawInput: string) => Promise<AddCustomModelsResult>;
  autoProbeEmpty?: boolean;
}

export function RolesView({
  data,
  onDiff,
  reload,
  live,
  onOpenMatcher,
  onEnsureAccountModelProfile,
  onFetchAccountModels,
  onAddCustomAccountModels,
  autoProbeEmpty,
}: RolesViewProps) {
  const active = data.presets.active_preset;
  const roleInfos = useMemo(() => data.roles.roles.map(normalizeRole), [data.roles.roles]);
  const activePreset = data.presets.presets.find((p) => p.name === active);
  const totalRoles = activePreset ? activePreset.roles.length : 0;
  const hubCount = data.hub.ok && data.hub.data ? data.hub.data.posts.length : 0;
  return (
    <div className="rl" data-page="roles">
      <RolesQuickSetup
        roles={roleInfos}
        profiles={data.profiles.profiles}
        hub={data.hub}
        accounts={data.accounts}
        accountProviders={data.accountProviders}
        providerPresets={data.providerPresets}
        onEnsureAccountModelProfile={onEnsureAccountModelProfile}
        onFetchAccountModels={onFetchAccountModels}
        onAddCustomAccountModels={onAddCustomAccountModels}
        autoProbeEmpty={autoProbeEmpty}
        reload={reload}
        onOpenMatcher={onOpenMatcher}
      />
      <details className="rl-advanced">
        <summary className="rl-advanced__summary">
          <span className="rl-advanced__title">高级与详细配置（模型 Profile、方案切换、七端岗位明细与 JEV 决策端）</span>
          <span className="rl-advanced__meta">
            {data.profiles.profiles.length} 个 Profile · {hubCount} 个协作岗位 · {data.presets.presets.length} 套方案 · 点击展开
          </span>
        </summary>
        <div className="rl-advanced__body">
          <PresetBar presets={data.presets.presets} active={active} reload={reload} />
          <div className="rl-grid tt-grid-2">
            {roleInfos.map((r) => (
              <RoleCard
                key={r.role}
                role={r}
                activePreset={active}
                candidates={profileIds(data.profiles.profiles)}
                reload={reload}
              />
            ))}
          </div>
          <HubPosts hub={data.hub} profiles={data.profiles.profiles} reload={reload} live={live} />
          <DecisionsCard />
          <ProfilesTable profiles={data.profiles.profiles} roles={roleInfos} reload={reload} />
          {data.presets.presets.length > 0 && (
            <PresetsTable presets={data.presets.presets} active={active} totalRoles={totalRoles} onDiff={onDiff} reload={reload} />
          )}
        </div>
      </details>
    </div>
  );
}
