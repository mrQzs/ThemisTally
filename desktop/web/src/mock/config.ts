// 决策端配置夹具：只写真内核交得出的形状，secret 不含 file_dir；纯类型导入不产生运行时循环。
import type { ConfigData } from '../api';

const CONFIG_SAMPLE = {
  decisions: {
    mode: 'shadow',
    configured_mode: 'shadow',
    reason: 'configured',
    marker_present: false,
    model: 'jev-1.13.0',
    base_url: 'https://api.typesafe.ai',
    points: ['report-screen', 'mutation-equivalence', 'run-health'],
    env_var_name: 'TYPESAFE_API_KEY',
    battery_lock: 'ok',
    secret: { name: 'TYPESAFE_API_KEY', source: 'credential_store', store_mode: 'system', system_backend: 'windows-credential-manager' },
  },
  keys: [{
    key: 'decisions',
    value: {
      api_key_env: 'TYPESAFE_API_KEY',
      model: 'jev-1.13.0',
      timeout_seconds: 4,
      budget_seconds: 20,
      max_state_chars: 20000,
      points: ['report-screen', 'mutation-equivalence', 'run-health'],
    },
    source: 'config',
    default: null,
    description: '决策端',
  }],
};

export const CONFIG_MOCK: ConfigData = CONFIG_SAMPLE;
