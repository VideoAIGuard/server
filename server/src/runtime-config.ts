/**
 * 多层环境变量配置系统（3-Layer Config）：
 * 优先级由低到高：
 *   Layer 1 · default  —— 代码内置安全默认值
 *   Layer 2 · env      —— 进程环境变量 / .env 文件（server/.env）
 *   Layer 3 · override —— LMDB 运行时热覆写层（在 Admin 后台图形化修改，无需重启即时生效）
 *
 * 敏感配置（API Key、Cookie、Admin 密码）在返回前端展示视图时一律脱敏，绝不明文回传。
 */
import {
  deleteRuntimeConfigOverride,
  getRuntimeConfigOverride,
  listRuntimeConfigOverrides,
  setRuntimeConfigOverride,
} from './db';
import type { CommentReviewModelConfig } from './comment-review-core';
import { DEFAULT_MIN_WRITE_CLIENT_VERSION, parseSemver } from './client-version';

export type ConfigSourceLayer = 'default' | 'env' | 'override';

export type ConfigValueType = 'string' | 'secret' | 'number' | 'boolean' | 'select';

export interface LayeredConfigFieldSpec {
  key: string;
  label: string;
  group: 'llm' | 'review' | 'board' | 'infra';
  description: string;
  type: ConfigValueType;
  editable: boolean;
  defaultValue: string;
  options?: string[];
  min?: number;
  max?: number;
}

export interface LayeredConfigItemView {
  key: string;
  label: string;
  group: 'llm' | 'review' | 'board' | 'infra';
  description: string;
  type: ConfigValueType;
  editable: boolean;
  options?: string[];
  min?: number;
  max?: number;
  effectiveSource: ConfigSourceLayer;
  effectiveValue: string;
  isSet: boolean;
  layers: {
    defaultValue: string;
    envValue: string;
    envSet: boolean;
    overrideValue: string;
    overrideSet: boolean;
  };
}

export const LAYERED_CONFIG_SPECS: readonly LayeredConfigFieldSpec[] = [
  {
    key: 'MINIMAX_BASE_URL',
    label: '复核大模型 API 地址',
    group: 'llm',
    description: 'Anthropic 兼容 HTTPS 接口基础地址（须以 /anthropic 结尾）。',
    type: 'string',
    editable: true,
    defaultValue: '',
  },
  {
    key: 'MINIMAX_MODEL',
    label: '复核大模型名称',
    group: 'llm',
    description: '用于评论与个人主页审核的模型名称（例如 MiniMax-M3.1-Flash）。',
    type: 'string',
    editable: true,
    defaultValue: '',
  },
  {
    key: 'MINIMAX_API_KEY',
    label: '复核大模型 API Key',
    group: 'llm',
    description: '清空可临时关闭大模型复核并自动回退为双独立用户仲裁模式。',
    type: 'secret',
    editable: true,
    defaultValue: '',
  },
  {
    key: 'COMMENT_REVIEW_EFFORT',
    label: '模型思考强度（Effort）',
    group: 'llm',
    description: '控制思考模式强度，留空关闭自适应思考以获得最低延迟。',
    type: 'select',
    editable: true,
    defaultValue: '',
    options: ['', 'low', 'medium', 'high'],
  },
  {
    key: 'BILIBILI_REVIEW_COOKIE',
    label: 'B 站源站核验 Cookie',
    group: 'review',
    description: '可选。用于提升 B 站评论与空间接口回查成功率，避免匿名风控。',
    type: 'secret',
    editable: true,
    defaultValue: '',
  },
  {
    key: 'REVIEW_QUORUM_THRESHOLD',
    label: '独立用户仲裁阈值',
    group: 'review',
    description: '同一账号累计达到多少位独立用户举报后自动加入共享屏蔽池（1~10）。',
    type: 'number',
    editable: true,
    defaultValue: '2',
    min: 1,
    max: 10,
  },
  {
    key: 'REVIEW_RATE_LIMIT_MAX',
    label: '单用户每分钟举报上限',
    group: 'review',
    description: '单个扩展安装每分钟可提交的举报/巡检次数上限（1~120）。',
    type: 'number',
    editable: true,
    defaultValue: '10',
    min: 1,
    max: 120,
  },
  {
    key: 'REVIEW_MAX_CONCURRENT',
    label: '复核并发队列上限',
    group: 'review',
    description: '后台同时并行执行的审核复核任务数量上限（1~10）。',
    type: 'number',
    editable: true,
    defaultValue: '2',
    min: 1,
    max: 10,
  },
  {
    key: 'MIN_WRITE_CLIENT_VERSION',
    label: '最小写入客户端版本',
    group: 'review',
    description: '低于该版本的写入请求静默忽略（返回 200 不入库），读取接口不限制。',
    type: 'string',
    editable: true,
    defaultValue: DEFAULT_MIN_WRITE_CLIENT_VERSION,
  },
  {
    key: 'PUBLIC_BOARD_ENABLED',
    label: '公开展示看板开关（/reviews）',
    group: 'board',
    description: '关闭后公开访问 /reviews 将提示暂停开放，不影响 /reviews/admin 后台。',
    type: 'boolean',
    editable: true,
    defaultValue: 'true',
  },
  // 只读基础设施层（需在 systemd / .env 变更后重启生效）
  {
    key: 'NODE_ENV',
    label: '运行环境',
    group: 'infra',
    description: '只读基础设施配置，在 systemd 服务文件中定义。',
    type: 'string',
    editable: false,
    defaultValue: 'development',
  },
  {
    key: 'PORT',
    label: '监听端口',
    group: 'infra',
    description: '只读基础设施配置，修改需更新 systemd 与反代配置后重启。',
    type: 'string',
    editable: false,
    defaultValue: '8787',
  },
  {
    key: 'DB_PATH',
    label: 'LMDB 数据库路径',
    group: 'infra',
    description: '只读基础设施配置，当前持久化数据目录。',
    type: 'string',
    editable: false,
    defaultValue: 'data/cache.lmdb',
  },
  {
    key: 'ADMIN_PASSWORD',
    label: '管理员登录密码',
    group: 'infra',
    description: '仅允许通过服务器 .env 文件修改，防止网页误锁。',
    type: 'secret',
    editable: false,
    defaultValue: '',
  },
];

const SPEC_MAP = new Map<string, LayeredConfigFieldSpec>(
  LAYERED_CONFIG_SPECS.map((spec) => [spec.key, spec]),
);

/** 对敏感字符串做不可逆脱敏显示。 */
export function maskSecretValue(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)} (${trimmed.length} 字符)`;
}

function readEnvRaw(key: string): string | undefined {
  const value = process.env[key];
  return value === undefined ? undefined : value;
}

/** 按 Layer 3 (LMDB) -> Layer 2 (.env) -> Layer 1 (default) 读取最终生效值与来源。 */
export function resolveLayeredConfig(key: string): { value: string; source: ConfigSourceLayer } {
  const spec = SPEC_MAP.get(key);
  if (!spec) return { value: '', source: 'default' };
  if (spec.editable) {
    const override = getRuntimeConfigOverride(key);
    if (override !== undefined) {
      return { value: override, source: 'override' };
    }
  }
  const envVal = readEnvRaw(key);
  if (envVal !== undefined) {
    return { value: envVal, source: 'env' };
  }
  return { value: spec.defaultValue, source: 'default' };
}

/** 读取当前生效的评论/主页复核大模型配置（支持 Admin 后台热更新）。 */
export function getEffectiveReviewModelConfig(): CommentReviewModelConfig {
  return {
    baseUrl: resolveLayeredConfig('MINIMAX_BASE_URL').value.trim() || undefined,
    apiKey: resolveLayeredConfig('MINIMAX_API_KEY').value.trim() || undefined,
    model: resolveLayeredConfig('MINIMAX_MODEL').value.trim() || undefined,
    effort: resolveLayeredConfig('COMMENT_REVIEW_EFFORT').value.trim() || undefined,
  };
}

export function getEffectiveBilibiliCookie(): string | undefined {
  const cookie = resolveLayeredConfig('BILIBILI_REVIEW_COOKIE').value.trim();
  return cookie || undefined;
}

function resolveIntConfig(key: string, fallback: number, min: number, max: number): number {
  const parsed = Number(resolveLayeredConfig(key).value.trim());
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function getEffectiveQuorumThreshold(): number {
  return resolveIntConfig('REVIEW_QUORUM_THRESHOLD', 2, 1, 10);
}

export function getEffectiveRateLimitMax(): number {
  return resolveIntConfig('REVIEW_RATE_LIMIT_MAX', 10, 1, 120);
}

export function getEffectiveMaxConcurrent(): number {
  return resolveIntConfig('REVIEW_MAX_CONCURRENT', 2, 1, 10);
}

export function getEffectiveMinWriteClientVersion(): string {
  const raw = resolveLayeredConfig('MIN_WRITE_CLIENT_VERSION').value.trim();
  return parseSemver(raw) ? raw : DEFAULT_MIN_WRITE_CLIENT_VERSION;
}

export function isPublicBoardEnabled(): boolean {
  const raw = resolveLayeredConfig('PUBLIC_BOARD_ENABLED').value.trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

/** 读取 Admin 登录密码（仅从 Layer 2 .env 的 ADMIN_PASSWORD 读取）。 */
export function getConfiguredAdminPassword(): string {
  return readEnvRaw('ADMIN_PASSWORD')?.trim() || '';
}

/** 校验并写入单条 Layer 3 运行时配置覆写。 */
export function updateRuntimeConfigItem(key: string, rawValue: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const spec = SPEC_MAP.get(key);
  if (!spec) return { ok: false, error: `未知配置项：${key}` };
  if (!spec.editable) return { ok: false, error: `配置项 ${key} 为只读基础设施参数，仅支持通过 .env 修改` };
  if (typeof rawValue !== 'string' && typeof rawValue !== 'number' && typeof rawValue !== 'boolean') {
    return { ok: false, error: '配置值格式无效' };
  }
  const value = String(rawValue).trim();

  if (spec.type === 'number') {
    if (!/^\d+$/.test(value)) return { ok: false, error: `${spec.label} 必须为正整数` };
    const n = Number(value);
    if ((spec.min !== undefined && n < spec.min) || (spec.max !== undefined && n > spec.max)) {
      return { ok: false, error: `${spec.label} 必须在 ${spec.min} ~ ${spec.max} 之间` };
    }
  } else if (spec.type === 'boolean') {
    if (value !== 'true' && value !== 'false') return { ok: false, error: `${spec.label} 只能为 true 或 false` };
  } else if (spec.type === 'select') {
    if (!spec.options?.includes(value)) return { ok: false, error: `${spec.label} 可选值为：${spec.options?.join(', ')}` };
  } else if (key === 'MINIMAX_BASE_URL' && value) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password
        || !parsed.pathname.replace(/\/$/, '').endsWith('/anthropic')) {
        return { ok: false, error: 'API 地址必须为以 /anthropic 结尾的 HTTPS 地址' };
      }
    } catch {
      return { ok: false, error: 'API 地址不是合法的 URL' };
    }
  } else if (value.length > 4096) {
    return { ok: false, error: '配置值长度超出上限（4096 字符）' };
  }

  setRuntimeConfigOverride(key, value);
  return { ok: true, value };
}

/** 清除单条 Layer 3 运行时配置覆写，立即回退至 .env 或代码默认值。 */
export function clearRuntimeConfigItem(key: string): { ok: true; existed: boolean } | { ok: false; error: string } {
  const spec = SPEC_MAP.get(key);
  if (!spec || !spec.editable) return { ok: false, error: `不支持重置配置项：${key}` };
  return { ok: true, existed: deleteRuntimeConfigOverride(key) };
}

/** 构造面向 Admin 配置中心展示的分层视图（所有敏感值自动脱敏）。 */
export function listLayeredConfigView(): LayeredConfigItemView[] {
  const overrides = listRuntimeConfigOverrides();
  return LAYERED_CONFIG_SPECS.map((spec) => {
    const envRaw = readEnvRaw(spec.key);
    const overrideRaw = spec.editable ? overrides[spec.key] : undefined;
    const resolved = resolveLayeredConfig(spec.key);
    const format = (v: string | undefined) => {
      if (v === undefined) return '';
      return spec.type === 'secret' ? maskSecretValue(v) : v;
    };
    return {
      key: spec.key,
      label: spec.label,
      group: spec.group,
      description: spec.description,
      type: spec.type,
      editable: spec.editable,
      options: spec.options,
      min: spec.min,
      max: spec.max,
      effectiveSource: resolved.source,
      effectiveValue: format(resolved.value),
      isSet: resolved.value.trim().length > 0,
      layers: {
        defaultValue: format(spec.defaultValue),
        envValue: format(envRaw),
        envSet: envRaw !== undefined && envRaw.trim().length > 0,
        overrideValue: format(overrideRaw),
        overrideSet: overrideRaw !== undefined,
      },
    };
  });
}
