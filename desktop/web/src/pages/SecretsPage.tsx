// 凭据页（合同第 9 条 / D01）：load=listSecrets，说明「这里只显示每个环境变量在哪一层找到，从不显示值」（UI 文档 10.3），
// 刷新钮叫「重新检查」，空态「还没有要检查的凭据变量」。
import { PageFrame } from '../shell/PageFrame';
import { listSecrets, type SecretsData } from '../api';
import { liveClient } from '../live/mode';
import { SecretsView } from './readonly2/secrets-SecretsView';
import { AccountsSection } from './AccountsSection';

const isSecretsEmpty = (d: SecretsData) => d.secrets.length === 0;

function showAccountsSection(): boolean {
  if (liveClient() !== null) return true;
  if (typeof window === 'undefined') return false;
  return !/[?&]mock=(?:data|empty|error|offline)\b/.test(window.location.hash);
}

export default function SecretsPage() {
  const withAccounts = showAccountsSection();
  return (
    <div className="tt-secrets-page">
      <PageFrame<SecretsData>
        title="凭据"
        description="日常配置 AI 密钥请优先使用下方的「AI 平台账号与密钥」；上方仅检查高级环境变量的存储层级，从不显示密钥值"
        refreshLabel="重新检查"
        load={listSecrets}
        isEmpty={isSecretsEmpty}
        empty={{
          title: '还没有要检查的凭据变量',
          description: '如果您已绑定平台账号或由内置 Quizs 托管，无需单独配置环境变量；需要时可在「角色与模型」里指定环境变量名。',
        }}
      >
        {(data, reload) => <SecretsView data={data} reload={reload} />}
      </PageFrame>
      {withAccounts && <AccountsSection />}
    </div>
  );
}
