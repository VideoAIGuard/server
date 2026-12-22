/**
 * 客户端写入版本门禁工具（零 Node 专属依赖，供 TXY Server 与 Cloudflare Worker 共同复用）。
 *
 * 约定：
 * - 读取接口（所有 GET 以及 POST /api/batch）对所有客户端版本放行；
 * - 写入接口（其余 POST /api/*）要求客户端版本 >= MIN_WRITE_CLIENT_VERSION（默认 2.0.0）；
 * - 低于最小版本或未携带版本号的写入请求静默返回 200 OK，不报错也不执行后续入库/复核流程。
 */

export const DEFAULT_MIN_WRITE_CLIENT_VERSION = '2.0.0';
export const CLIENT_VERSION_HEADER = 'x-vag-client-version';

export type SemverTuple = readonly [number, number, number];

/** 解析形如 2.0.3 / v2.1 / 2.0.0-beta.1 的版本号为三段数字。 */
export function parseSemver(raw: unknown): SemverTuple | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^v/i, '').split(/[-+]/, 1)[0] ?? '';
  if (!cleaned) return null;
  const parts = cleaned.split('.');
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  if (nums.some((n) => !Number.isSafeInteger(n) || n < 0)) return null;
  return [nums[0], nums[1], nums[2] ?? 0] as const;
}

export function compareSemver(a: SemverTuple, b: SemverTuple): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

/** 校验客户端版本是否满足写入最低要求；缺失或非法版本号一律视为不满足。 */
export function isWriteClientVersionAllowed(
  rawVersion: unknown,
  minVersion = DEFAULT_MIN_WRITE_CLIENT_VERSION,
): boolean {
  const min = parseSemver(minVersion) ?? parseSemver(DEFAULT_MIN_WRITE_CLIENT_VERSION)!;
  const current = parseSemver(rawVersion);
  if (!current) return false;
  return compareSemver(current, min) >= 0;
}

/** 判断是否为受版本门禁约束的写入接口（POST /api/*，排除批量只读查询 POST /api/batch）。 */
export function isWriteApiRequest(method: string, pathname: string): boolean {
  if (method.toUpperCase() !== 'POST') return false;
  if (!pathname.startsWith('/api/')) return false;
  return pathname !== '/api/batch';
}

/** 依次从请求头 X-VAG-Client-Version、X-Client-Version 与请求体 clientVersion 提取客户端版本。 */
export function extractWriteClientVersion(
  getHeader: (name: string) => string | undefined | null,
  body?: Record<string, unknown> | null,
): string | undefined {
  const fromHeader = getHeader(CLIENT_VERSION_HEADER)?.trim() || getHeader('x-client-version')?.trim();
  if (fromHeader) return fromHeader;
  if (body && typeof body.clientVersion === 'string' && body.clientVersion.trim()) {
    return body.clientVersion.trim();
  }
  return undefined;
}

/** 构造低版本客户端写入静默忽略响应（HTTP 200，不报错、不写库）。 */
export function buildIgnoredOldClientResponse(minVersion = DEFAULT_MIN_WRITE_CLIENT_VERSION) {
  return {
    success: true,
    data: {
      ignored: true,
      reason: 'client_version_too_old' as const,
      minVersion,
    },
  };
}
