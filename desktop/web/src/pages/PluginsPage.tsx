// 插件页（合同第 9 条 / D04、D05）：load=getPlugins，空态「还没有插件」（plugins、not_installed、problems 都为空才算空）；
// 抽屉详情走读法 A 的 getPlugin，由本文件以模块级引用传给视图。核对 hook 挂在本页上，两个入口共用。
import { PageFrame } from '../shell/PageFrame';
import { getPlugins, verifyPlugins, type PluginsData } from '../api';
import { ListChecksIcon } from '../icons';
import { Button } from '../components';
import { PluginsView } from './readonly2/plugins-PluginsView';
import { getPlugin } from './readonly2/common-readers';
import { usePluginVerify, type PluginVerifyFailure } from './readonly2/plugins-verify';

const isPluginsEmpty = (d: PluginsData) =>
  d.plugins.length === 0 && d.not_installed.length === 0 && d.problems.length === 0;

// 核对失败的一行文字：有命令与退出码写「命令（…）返回退出码 N。」，没有收到回应时只写那一句。
function failureText(failure: PluginVerifyFailure): string {
  if (failure.command.length === 0 || failure.exit_code === null) return '没有收到服务的回应';
  return `没能核对：命令（${failure.command.join(' ')}）返回退出码 ${failure.exit_code}。`;
}

export default function PluginsPage() {
  const verify = usePluginVerify(verifyPlugins);
  return (
    <PageFrame<PluginsData>
      title="插件"
      description="管理扩展能力插件：启用或停用前可先预览权限变化；点击列表行可查看资源锁与校验详情"
      load={getPlugins}
      isEmpty={isPluginsEmpty}
      empty={{
        title: '还没有插件',
        description: verify.failure === null ? undefined : failureText(verify.failure),
      }}
      actions={(reload) => (
        <Button
          variant="secondary"
          size="md"
          loading={verify.running}
          loadingText="正在核对…"
          disabled={verify.running}
          onClick={() => {
            void verify.run(null, reload);
          }}
        >
          <ListChecksIcon width={16} height={16} />
          核对全部
        </Button>
      )}
    >
      {(data, reload) => <PluginsView data={data} getPlugin={getPlugin} reload={reload} verifyState={verify} />}
    </PageFrame>
  );
}
