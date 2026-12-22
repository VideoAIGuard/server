/** 分 P 缓存协议。腾讯云和 Worker 共用，数据库仍以 BV 为键。 */
export type PartCache<T> = Partial<T> & {
  parts?: Record<string, T>;
  firstCid?: string;
};

export const AI_SCRIPT_LABEL_PREFIX = 'ai-label:';

export function isValidCid(cid: unknown): cid is string {
  return typeof cid === 'string' && /^[1-9][0-9]{0,19}$/.test(cid);
}

/** 读取旧版整条记录，或为封面提取 P1；摘要里不带整个分 P 表。 */
export function selectVideoRecord<T extends { bvid: string }>(value: PartCache<T>, firstPart = false): T | null {
  const { firstCid, parts, ...legacy } = value;
  if (firstPart && firstCid && parts?.[firstCid]) return parts[firstCid];
  return 'bvid' in legacy ? legacy as T : null;
}

/** 保存当前 P 时保留其他 P 和旧字段，旧客户端写入时也保留分 P 表。 */
export function mergePartCache<T extends object>(
  previous: PartCache<T>,
  record: T,
  cid?: string,
  isFirstPart = false,
): PartCache<T> {
  if (!cid) return { ...previous, ...record };
  return {
    ...previous,
    ...(isFirstPart ? { firstCid: cid } : {}),
    parts: { ...previous.parts, [cid]: record },
  };
}

export function readLabelCache(value: string | null): PartCache<{ isAiScript: boolean }> {
  const parsed = value === null ? {} : JSON.parse(value);
  return typeof parsed === 'boolean' ? { isAiScript: parsed } : parsed;
}

/** 满足「确认无广告」的记录在硬盘层用 0 极简表示，读取时透明还原为前端期望的标准对象。 */
export interface CompactableAdRecord {
  bvid: string;
  exist: boolean;
  goodName: string[];
  adTimeRanges: number[][];
  model: string;
  provider: string;
  detectedAt: number;
  isDetectionConfident: boolean;
  accuracy: 'accurate' | 'inaccurate';
  source: 'ai' | 'user';
  version: number;
  clientVersion?: string;
}

export function isCompactNoAdRecord(record: unknown): boolean {
  if (!record || typeof record !== 'object') return false;
  const r = record as Partial<CompactableAdRecord>;
  return r.exist === false
    && r.accuracy === 'accurate'
    && (!Array.isArray(r.adTimeRanges) || r.adTimeRanges.length === 0);
}

export function expandCompactNoAdRecord<T extends CompactableAdRecord>(bvid: string): T {
  return {
    bvid,
    exist: false,
    goodName: [],
    adTimeRanges: [],
    model: '',
    provider: '',
    detectedAt: 0,
    isDetectionConfident: false,
    accuracy: 'accurate',
    source: 'ai',
    version: 1,
  } as unknown as T;
}

/** 从 LMDB / KV 原始字符串透明还原广告分 P 缓存（同时兼容历史完整 JSON 与极简无广告标记 0）。 */
export function parseAdPartCache<T extends CompactableAdRecord>(
  raw: string | null | undefined,
  bvid: string,
): PartCache<T> {
  if (raw === null || raw === undefined) return {};
  if (raw === '0') return expandCompactNoAdRecord<T>(bvid);
  const parsed = JSON.parse(raw) as unknown;
  if (parsed === 0) return expandCompactNoAdRecord<T>(bvid);
  if (!parsed || typeof parsed !== 'object') return {};

  const obj = parsed as Record<string, unknown>;
  // 极简分 P 格式：{"f":"firstCid","p":{"cid":0 | AdRecord}}
  if (obj.p && typeof obj.p === 'object' && !Array.isArray(obj.p)) {
    const parts: Record<string, T> = {};
    for (const [cid, entry] of Object.entries(obj.p as Record<string, unknown>)) {
      parts[cid] = entry === 0 ? expandCompactNoAdRecord<T>(bvid) : (entry as T);
    }
    const base: PartCache<T> = {};
    if (obj.l === 0) Object.assign(base, expandCompactNoAdRecord<T>(bvid));
    else if (obj.l && typeof obj.l === 'object') Object.assign(base, obj.l);
    return {
      ...base,
      ...(typeof obj.f === 'string' ? { firstCid: obj.f } : {}),
      parts,
    };
  }

  // 标准格式（若 parts 内含 0 也同样透明还原）
  if (obj.parts && typeof obj.parts === 'object' && !Array.isArray(obj.parts)) {
    const parts: Record<string, T> = {};
    for (const [cid, entry] of Object.entries(obj.parts as Record<string, unknown>)) {
      parts[cid] = entry === 0 ? expandCompactNoAdRecord<T>(bvid) : (entry as T);
    }
    return { ...(obj as PartCache<T>), parts };
  }

  return obj as PartCache<T>;
}

/** 将广告分 P 缓存序列化为存储字符串：无广告且准确的分 P/整条记录自动压缩为 0。 */
export function serializeAdPartCache<T extends CompactableAdRecord>(cache: PartCache<T>): string {
  const { firstCid, parts, ...legacy } = cache;
  const hasLegacy = 'bvid' in legacy;

  if (!parts) {
    if (hasLegacy && isCompactNoAdRecord(legacy)) return '0';
    return JSON.stringify(cache);
  }

  const compactParts: Record<string, 0 | T> = {};
  let hasAnyCompact = false;
  for (const [cid, entry] of Object.entries(parts)) {
    if (isCompactNoAdRecord(entry)) {
      compactParts[cid] = 0;
      hasAnyCompact = true;
    } else {
      compactParts[cid] = entry;
    }
  }

  if (hasAnyCompact || (hasLegacy && isCompactNoAdRecord(legacy))) {
    const out: Record<string, unknown> = {};
    if (firstCid) out.f = firstCid;
    if (hasLegacy) out.l = isCompactNoAdRecord(legacy) ? 0 : legacy;
    out.p = compactParts;
    return JSON.stringify(out);
  }

  return JSON.stringify(cache);
}
