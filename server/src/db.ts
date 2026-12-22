/** LMDB 缓存：直接用视频键查找 JSON 字符串，与 Worker 共用记录格式。 */

import { open, type RootDatabase } from 'lmdb';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseStoredCommentCategory,
  type CommentBlockCategory,
  type CommentReviewStore,
  type SharedCommentEntry,
  type SocialCommentPlatform,
} from './comment-review-core';

const DB_PATH = process.env.DB_PATH || join(process.cwd(), 'data', 'cache.lmdb');

// AI 文案评分的键前缀，与 Worker 保持一致
export const AI_SCRIPT_KV_PREFIX = 'ai:';
const AI_COMMENT_SHARED_PREFIX = 'comment-ai-reviewed:';
const AI_COMMENT_VERDICT_PREFIX = 'comment-ai-verdict:';
const AI_COMMENT_REPORTERS_PREFIX = 'comment-ai-reporters:';
const REVIEW_AUDIT_PREFIX = 'review-audit:';
const REVIEW_AUDIT_END = 'review-audit;';
const REVIEW_METRICS_HOUR_PREFIX = 'review-metrics:hour:';
const REVIEW_METRICS_HOUR_END = 'review-metrics:hour;';
const REVIEW_METRICS_DAY_PREFIX = 'review-metrics:day:';
const REVIEW_METRICS_DAY_END = 'review-metrics:day;';
const RUNTIME_CONFIG_PREFIX = 'runtime-config:';
const RUNTIME_CONFIG_END = 'runtime-config;';
const API_NONCE_PREFIX = 'api-nonce:';

let db: RootDatabase<string, string> | undefined;
let activeDbPath = DB_PATH;

/** 运行时和迁移脚本按相同的目录结构和编码打开 LMDB。 */
export function openCacheDb(path: string): RootDatabase<string, string> {
  return open<string, string>({ path, noSubdir: false, encoding: 'string' });
}

/** 启动时打开数据库，同一进程复用一个连接。 */
export function initDb(dbPath = DB_PATH): RootDatabase<string, string> {
  if (!db) {
    activeDbPath = dbPath;
    db = openCacheDb(dbPath);
  }
  return db;
}

export function getActiveDbPath(): string {
  return activeDbPath;
}

export function isDbInitialized(): boolean {
  return db !== undefined;
}

function getDb(): RootDatabase<string, string> {
  if (!db) throw new Error('缓存数据库尚未初始化');
  return db;
}

export function kvGet(key: string): string | null {
  return getDb().get(key) ?? null;
}

export function kvPut(key: string, value: string): void {
  getDb().putSync(key, value);
}

/** 授权一个安装。并行验证同一安装时，只接受首次通过的公钥。 */
export function approveApiInstallation(id: string, publicKey: string): boolean {
  const store = getDb();
  return store.transactionSync(() => {
    const key = 'api-install:' + id;
    if (store.get(key) !== undefined) return false;
    store.putSync(key, publicKey);
    return true;
  });
}

/** 签名验过后原子消费随机数，重启或并行请求也只能使用一次。 */
export function consumeApiNonce(id: string, timestamp: number, nonce: string, now: number): boolean {
  const store = getDb();
  return store.transactionSync(() => {
    const prefix = API_NONCE_PREFIX + String(timestamp).padStart(13, '0');
    const key = `${prefix}:${id}:${nonce}`;
    if (store.get(key) !== undefined) return false;
    // 每次只清理一批已经永远无法通过时间窗检查的签名。
    const cutoff = API_NONCE_PREFIX + String(now - 60_000).padStart(13, '0');
    const expired = Array.from(store.getKeys({ start: API_NONCE_PREFIX, end: cutoff, limit: 64 }));
    for (const old of expired) {
      store.removeSync(old);
    }
    store.putSync(key, '1');
    return true;
  });
}

/** 判断作者是否已进入共享屏蔽名单。 */
export function isSharedAiCommentUid(uid: string): boolean {
  return kvGet(AI_COMMENT_SHARED_PREFIX + uid) !== null;
}

/** 直接将作者发布到共享屏蔽名单。 */
export function publishSharedAiCommentUid(uid: string, source = 'llm:ai'): void {
  kvPut(AI_COMMENT_SHARED_PREFIX + uid, source);
}

/**
 * 原子记录独立举报人；同一作者累计达到 threshold 名不同用户举报时自动发布至共享名单并记录分类。
 */
export function recordCommentReporter(
  uid: string,
  reporterId: string,
  threshold = 2,
  category: CommentBlockCategory = 'ai',
): { reporters: number; published: boolean } {
  const store = getDb();
  return store.transactionSync(() => {
    const key = AI_COMMENT_REPORTERS_PREFIX + uid;
    const raw = store.get(key);
    let list: string[] = [];
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list = parsed.filter((item): item is string => typeof item === 'string');
      } catch {
        list = [];
      }
    }
    if (!list.includes(reporterId)) {
      list.push(reporterId);
      store.putSync(key, JSON.stringify(list));
    }
    const published = list.length >= threshold;
    if (published && store.get(AI_COMMENT_SHARED_PREFIX + uid) === undefined) {
      store.putSync(AI_COMMENT_SHARED_PREFIX + uid, `quorum:${category}`);
    }
    return { reporters: list.length, published };
  });
}

/** 保存新增举报的复核判定，通过时在同一事务内发布作者并记录屏蔽分类。 */
export function saveCommentVerdict(
  key: string,
  uid: string,
  approved: boolean,
  category: CommentBlockCategory = 'ai',
): void {
  const store = getDb();
  store.transactionSync(() => {
    store.putSync(AI_COMMENT_VERDICT_PREFIX + key, approved ? '1' : '0');
    if (approved) store.putSync(AI_COMMENT_SHARED_PREFIX + uid, `llm:${category}`);
  });
}

export function readCommentVerdict(key: string): boolean | undefined {
  const value = kvGet(AI_COMMENT_VERDICT_PREFIX + key);
  return value === null ? undefined : value === '1';
}

/** 读取已发布的共享屏蔽作者及对应分类。 */
export function listSharedAiCommentEntries(): SharedCommentEntry[] {
  const entries: SharedCommentEntry[] = [];
  for (const { key, value } of getDb().getRange({ start: AI_COMMENT_SHARED_PREFIX, end: 'comment-ai-reviewed;' })) {
    entries.push({
      uid: key.slice(AI_COMMENT_SHARED_PREFIX.length),
      category: parseStoredCommentCategory(value),
    });
  }
  return entries;
}

/** 读取已发布的共享作者 UID 列表（兼容旧客户端）。 */
export function listSharedAiCommentUids(): string[] {
  return listSharedAiCommentEntries().map(entry => entry.uid);
}

/** 按社交平台构造独立前缀的 LMDB 评论复核存储（抖音、小红书与 B 站互不混用）。 */
export function createSocialCommentLmdbStore(platform: SocialCommentPlatform): CommentReviewStore {
  const sharedPrefix = `social-comment-reviewed:${platform}:`;
  const verdictPrefix = `social-comment-verdict:${platform}:`;
  const reportersPrefix = `social-comment-reporters:${platform}:`;
  return {
    isShared: (authorId) => kvGet(sharedPrefix + authorId) !== null,
    publishUid: (authorId, source) => kvPut(sharedPrefix + authorId, source),
    recordReporter: (authorId, reporterId, threshold = 2, category: CommentBlockCategory = 'ai') => {
      const store = getDb();
      return store.transactionSync(() => {
        const key = reportersPrefix + authorId;
        const raw = store.get(key);
        let list: string[] = [];
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) list = parsed.filter((item): item is string => typeof item === 'string');
          } catch {
            list = [];
          }
        }
        if (!list.includes(reporterId)) {
          list.push(reporterId);
          store.putSync(key, JSON.stringify(list));
        }
        const published = list.length >= threshold;
        if (published && store.get(sharedPrefix + authorId) === undefined) {
          store.putSync(sharedPrefix + authorId, `quorum:${category}`);
        }
        return { reporters: list.length, published };
      });
    },
    readVerdict: (key) => {
      const value = kvGet(verdictPrefix + key);
      return value === null ? undefined : value === '1';
    },
    saveVerdict: (key, authorId, approved, category: CommentBlockCategory = 'ai') => {
      const store = getDb();
      store.transactionSync(() => {
        store.putSync(verdictPrefix + key, approved ? '1' : '0');
        if (approved) store.putSync(sharedPrefix + authorId, `llm:${category}`);
      });
    },
  };
}

/** 读取指定社交平台（douyin / xiaohongshu）已发布的共享屏蔽作者及分类。 */
export function listSharedSocialCommentEntries(platform: SocialCommentPlatform): SharedCommentEntry[] {
  const prefix = `social-comment-reviewed:${platform}:`;
  const end = `social-comment-reviewed:${platform};`;
  const entries: SharedCommentEntry[] = [];
  for (const { key, value } of getDb().getRange({ start: prefix, end })) {
    entries.push({
      uid: key.slice(prefix.length),
      category: parseStoredCommentCategory(value),
    });
  }
  return entries;
}

export interface SharedCommentStoredState {
  authorId: string;
  category: CommentBlockCategory;
  source: string;
}

/** 读取指定平台已入共享池的完整记录（含入池通道来源，供实时审核看板展示）。 */
export function listSharedCommentStates(
  platform: 'bilibili' | SocialCommentPlatform,
): SharedCommentStoredState[] {
  const prefix = platform === 'bilibili' ? AI_COMMENT_SHARED_PREFIX : `social-comment-reviewed:${platform}:`;
  const end = platform === 'bilibili' ? 'comment-ai-reviewed;' : `social-comment-reviewed:${platform};`;
  const list: SharedCommentStoredState[] = [];
  for (const { key, value } of getDb().getRange({ start: prefix, end })) {
    list.push({
      authorId: key.slice(prefix.length),
      category: parseStoredCommentCategory(value),
      source: value,
    });
  }
  return list;
}

/** 人工审核确认：立即将指定平台账号写入共享屏蔽名单，来源标记为 manual:<category>。 */
export function manualApproveSharedComment(
  platform: 'bilibili' | SocialCommentPlatform,
  authorId: string,
  category: CommentBlockCategory,
): void {
  const sharedKey = platform === 'bilibili'
    ? AI_COMMENT_SHARED_PREFIX + authorId
    : `social-comment-reviewed:${platform}:${authorId}`;
  kvPut(sharedKey, `manual:${category}`);
}

/** 人工移出共享池：原子移除共享屏蔽名单记录并清空累计独立举报人计数，防止残留计数立即再次触发入池。 */
export function manualRemoveSharedComment(
  platform: 'bilibili' | SocialCommentPlatform,
  authorId: string,
): { removed: boolean } {
  const store = getDb();
  const sharedKey = platform === 'bilibili'
    ? AI_COMMENT_SHARED_PREFIX + authorId
    : `social-comment-reviewed:${platform}:${authorId}`;
  const reportersKey = platform === 'bilibili'
    ? AI_COMMENT_REPORTERS_PREFIX + authorId
    : `social-comment-reporters:${platform}:${authorId}`;
  return store.transactionSync(() => {
    const existed = store.get(sharedKey) !== undefined;
    if (existed) store.removeSync(sharedKey);
    if (store.get(reportersKey) !== undefined) store.removeSync(reportersKey);
    return { removed: existed };
  });
}

/** 读取指定平台所有已记录的独立举报人计数（含尚未达到 2 人阈值的待复核账号）。 */
export function listCommentReporterCounts(
  platform: 'bilibili' | SocialCommentPlatform,
): Map<string, number> {
  const prefix = platform === 'bilibili' ? AI_COMMENT_REPORTERS_PREFIX : `social-comment-reporters:${platform}:`;
  const end = platform === 'bilibili' ? 'comment-ai-reporters;' : `social-comment-reporters:${platform};`;
  const counts = new Map<string, number>();
  for (const { key, value } of getDb().getRange({ start: prefix, end })) {
    let reporters = 0;
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) reporters = parsed.length;
    } catch {
      reporters = 0;
    }
    if (reporters > 0) counts.set(key.slice(prefix.length), reporters);
  }
  return counts;
}

/** 写入或更新单条审核进度流水，并自动裁剪超出上限的最早记录。 */
export function saveReviewAuditJson(id: string, payloadJson: string, maxRecords = 500): void {
  const store = getDb();
  store.transactionSync(() => {
    store.putSync(REVIEW_AUDIT_PREFIX + id, payloadJson);
    const keys = Array.from(store.getKeys({ start: REVIEW_AUDIT_PREFIX, end: REVIEW_AUDIT_END }));
    if (keys.length > maxRecords) {
      const excess = keys.length - maxRecords;
      for (let i = 0; i < excess; i += 1) {
        store.removeSync(keys[i]);
      }
    }
  });
}

/** 按时间倒序读取最近持久化的审核进度流水。 */
export function listReviewAuditJsons(limit = 300): string[] {
  const results: string[] = [];
  for (const { value } of getDb().getRange({
    start: REVIEW_AUDIT_END,
    end: REVIEW_AUDIT_PREFIX,
    reverse: true,
    limit,
  })) {
    results.push(value);
  }
  return results;
}

export interface ReviewMetricBucket {
  bucket: string;
  submitted: number;
  approved: number;
  pending: number;
  whitelisted: number;
  failed: number;
  removed: number;
}

/** 原子累加小时与天级审核趋势统计桶，供公开看板与管理面板绘制平滑曲线。 */
export function incrementReviewMetricBuckets(
  hourBucket: string,
  dayBucket: string,
  delta: Partial<Omit<ReviewMetricBucket, 'bucket'>>,
): void {
  const store = getDb();
  const apply = (prefix: string, bucket: string, end: string, maxKeep: number) => {
    const key = prefix + bucket;
    const raw = store.get(key);
    let current: ReviewMetricBucket = {
      bucket,
      submitted: 0,
      approved: 0,
      pending: 0,
      whitelisted: 0,
      failed: 0,
      removed: 0,
    };
    if (raw) {
      try {
        current = { ...current, ...(JSON.parse(raw) as Partial<ReviewMetricBucket>), bucket };
      } catch {
        // 损坏桶重置
      }
    }
    current.submitted += delta.submitted ?? 0;
    current.approved += delta.approved ?? 0;
    current.pending += delta.pending ?? 0;
    current.whitelisted += delta.whitelisted ?? 0;
    current.failed += delta.failed ?? 0;
    current.removed += delta.removed ?? 0;
    store.putSync(key, JSON.stringify(current));

    const keys = Array.from(store.getKeys({ start: prefix, end }));
    if (keys.length > maxKeep) {
      for (let i = 0; i < keys.length - maxKeep; i += 1) {
        store.removeSync(keys[i]);
      }
    }
  };
  store.transactionSync(() => {
    apply(REVIEW_METRICS_HOUR_PREFIX, hourBucket, REVIEW_METRICS_HOUR_END, 168);
    apply(REVIEW_METRICS_DAY_PREFIX, dayBucket, REVIEW_METRICS_DAY_END, 60);
  });
}

/** 读取按时间升序排列的小时或天级统计桶。 */
export function listReviewMetricBuckets(kind: 'hour' | 'day', limit = 48): ReviewMetricBucket[] {
  const prefix = kind === 'hour' ? REVIEW_METRICS_HOUR_PREFIX : REVIEW_METRICS_DAY_PREFIX;
  const end = kind === 'hour' ? REVIEW_METRICS_HOUR_END : REVIEW_METRICS_DAY_END;
  const items: ReviewMetricBucket[] = [];
  for (const { value } of getDb().getRange({ start: end, end: prefix, reverse: true, limit })) {
    try {
      const parsed = JSON.parse(value) as ReviewMetricBucket;
      if (parsed?.bucket) items.push(parsed);
    } catch {
      // 跳过损坏桶
    }
  }
  return items.reverse();
}

/** 读取 LMDB 运行时环境变量覆写层（Layer 3）。 */
export function getRuntimeConfigOverride(key: string): string | undefined {
  if (!db) return undefined;
  const value = db.get(RUNTIME_CONFIG_PREFIX + key);
  return value === undefined ? undefined : value;
}

/** 写入单条运行时配置覆写（Layer 3）。 */
export function setRuntimeConfigOverride(key: string, value: string): void {
  kvPut(RUNTIME_CONFIG_PREFIX + key, value);
}

/** 删除单条运行时配置覆写，使其回退至 .env 或代码默认值。 */
export function deleteRuntimeConfigOverride(key: string): boolean {
  const store = getDb();
  const fullKey = RUNTIME_CONFIG_PREFIX + key;
  return store.transactionSync(() => {
    const existed = store.get(fullKey) !== undefined;
    if (existed) store.removeSync(fullKey);
    return existed;
  });
}

/** 列出全部运行时配置覆写。 */
export function listRuntimeConfigOverrides(): Record<string, string> {
  if (!db) return {};
  const result: Record<string, string> = {};
  for (const { key, value } of db.getRange({ start: RUNTIME_CONFIG_PREFIX, end: RUNTIME_CONFIG_END })) {
    result[key.slice(RUNTIME_CONFIG_PREFIX.length)] = value;
  }
  return result;
}

export interface DbInventoryStats {
  dbPath: string;
  diskBytes: number;
  totalKeys: number;
  videoAdCache: number;
  aiScriptCache: number;
  aiScriptLabels: number;
  installedClients: number;
  reviewAudits: number;
  runtimeOverrides: number;
  sharedBilibili: number;
  sharedDouyin: number;
  sharedXiaohongshu: number;
}

/** 统计 LMDB 各业务分区键数量与磁盘占用，供运维监控面板使用。 */
export function collectDbInventory(): DbInventoryStats {
  const stats: DbInventoryStats = {
    dbPath: activeDbPath,
    diskBytes: 0,
    totalKeys: 0,
    videoAdCache: 0,
    aiScriptCache: 0,
    aiScriptLabels: 0,
    installedClients: 0,
    reviewAudits: 0,
    runtimeOverrides: 0,
    sharedBilibili: 0,
    sharedDouyin: 0,
    sharedXiaohongshu: 0,
  };
  try {
    stats.diskBytes += statSync(join(activeDbPath, 'data.mdb')).size;
  } catch {
    // 忽略测试临时目录未落盘情况
  }
  try {
    stats.diskBytes += statSync(join(activeDbPath, 'lock.mdb')).size;
  } catch {
    // 忽略
  }
  for (const key of getDb().getKeys()) {
    stats.totalKeys += 1;
    if (key.startsWith('BV')) stats.videoAdCache += 1;
    else if (key.startsWith(AI_SCRIPT_KV_PREFIX)) stats.aiScriptCache += 1;
    else if (key.startsWith('ai-label:')) stats.aiScriptLabels += 1;
    else if (key.startsWith('api-install:')) stats.installedClients += 1;
    else if (key.startsWith(REVIEW_AUDIT_PREFIX)) stats.reviewAudits += 1;
    else if (key.startsWith(RUNTIME_CONFIG_PREFIX)) stats.runtimeOverrides += 1;
    else if (key.startsWith(AI_COMMENT_SHARED_PREFIX)) stats.sharedBilibili += 1;
    else if (key.startsWith('social-comment-reviewed:douyin:')) stats.sharedDouyin += 1;
    else if (key.startsWith('social-comment-reviewed:xiaohongshu:')) stats.sharedXiaohongshu += 1;
  }
  return stats;
}

/** 测试用：关闭连接。 */
export async function closeDb(): Promise<void> {
  await db?.close();
  db = undefined;
}
