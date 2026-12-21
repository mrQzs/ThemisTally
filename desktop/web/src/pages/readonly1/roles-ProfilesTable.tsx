// profile 表（合同第 5 节）：Table rowHeight 40、aria-label「profile」；列 ID/runtime/模型/thinking/凭据变量/被引用/操作；
// thinking 缺失「缺省」；凭据变量每变量一个 mono neutral Tag；被引用取当前无头且 profile 相符的角色名；操作禁用。
import type { ReactNode } from 'react';
import type { ProfilesData } from '../../api';
import { Button, Table, type TableColumn } from '../../components';
import { Tag } from '../../components';
import { Section } from './common-Section';
import { profileRefs, type RoleInfo } from './roles-logic';
import { useWriteFlow } from '../../writes/useWriteFlow';
import { WriteFlow } from '../../writes/WriteConfirmDialog';
import { EditProfileAction } from '../../writes/ProfileForm';
import { SmokeAction } from '../../writes/SmokeAction';

type LooseProfile = {
  id: string;
  runtime?: string | null;
  provider?: string | null;
  model?: string | null;
  options?: { thinking?: string | null } | null;
  credential_env?: readonly string[] | null;
};

interface ProfileRow {
  rowId: string;
  ID: ReactNode;
  runtime: ReactNode;
  模型: ReactNode;
  thinking: ReactNode;
  凭据变量: ReactNode;
  被引用: ReactNode;
  操作: ReactNode;
}

const COLUMNS: readonly TableColumn<ProfileRow>[] = [
  { key: 'ID', header: 'ID', mono: true },
  { key: 'runtime', header: 'runtime', mono: true },
  { key: '模型', header: '模型', mono: true },
  { key: 'thinking', header: 'thinking', mono: true },
  { key: '凭据变量', header: '凭据变量' },
  { key: '被引用', header: '被引用' },
  { key: '操作', header: '操作' },
];

export interface ProfilesTableProps {
  profiles: ProfilesData['profiles'];
  roles: readonly RoleInfo[];
  reload?: () => Promise<void>;
}

export function ProfilesTable({ profiles, roles, reload }: ProfilesTableProps) {
  const { start, flow } = useWriteFlow(reload);
  const rows: ProfileRow[] = profiles.map((raw) => {
    const p = raw as unknown as LooseProfile;
    const thinking = p.options && typeof p.options.thinking === 'string' ? p.options.thinking : null;
    const creds = Array.isArray(p.credential_env) ? p.credential_env : [];
    return {
      rowId: p.id,
      ID: p.id,
      runtime: p.runtime ?? '—',
      模型: `${p.provider ?? '—'}/${p.model ?? '—'}`,
      thinking: thinking ?? <span className="rl-dim">缺省</span>,
      凭据变量:
        creds.length > 0 ? (
          <span className="rl-tags">
            {creds.map((c) => (
              <Tag key={c} tone="neutral" mono>
                {c}
              </Tag>
            ))}
          </span>
        ) : (
          '—'
        ),
      被引用: profileRefs(roles, p.id),
      操作: (
        <span className="rl-ops">
          <EditProfileAction profile={p} reload={reload} />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => start({ action: 'profile.remove', args: { profile: p.id } })}
          >
            删除
          </Button>
          {typeof p.provider === 'string' && p.provider !== '' && p.provider !== '<redacted>' && typeof p.model === 'string' && p.model !== '' && p.model !== '<redacted>' && (
            <SmokeAction provider={p.provider} model={p.model} thinking={thinking} />
          )}
        </span>
      ),
    };
  });

  return (
    <Section title="profile" description="每个 Profile 代表一组「执行工具（CLI）+ AI 模型 + 密钥」配置，配好后可绑定给任意角色使用">
      {rows.length === 0 ? (
        <p className="rl-note">还没有模型 Profile：在上方快速配置台直接按角色选择凭据与模型时会自动生成，或点击右上角新增按钮手动创建</p>
      ) : (
        <Table
          className="rl-table rl-profile"
          aria-label="profile"
          rowHeight={40}
          columns={COLUMNS}
          rows={rows}
          rowKey={(r) => r.rowId}
        />
      )}
      <WriteFlow flow={flow} />
    </Section>
  );
}
