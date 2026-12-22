/**
 * 审核流水记录与实时状态广播模块：
 * - 追踪三平台（B 站 / 抖音 / 小红书）评论举报、个人主页举报与官方 AI 账号巡检的完整审核进度；
 * - 持久化最近 500 条审核流水到 LMDB，并结合现有共享屏蔽名单与独立举报人计数聚合生成账号级进度视图；
 * - 每次阶段切换即时通过 EventEmitter 广播，供 SSE 实时流推送到监控前端。
 */
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  listCommentReporterCounts,
  listReviewAuditJsons,
  listSharedCommentStates,
  saveReviewAuditJson,
} from './db';
import {
  isLlmReviewConfigured,
  type CommentBlockCategory,
  type ProfileReviewPlatform,
  type WhitelistReason,
} from './comment-review-core';
import { getEnvReviewModelConfig } from './comment-review-model';

export type ReviewEntryType = 'comment' | 'profile' | 'official' | 'manual';

export type ReviewAuditStage =
  | 'received'
  | 'verifying_origin'
  | 'checking_official'
  | 'checking_quorum'
  | 'llm_reviewing'
  | 'approved_shared'
  | 'manual_removed'
  | 'quorum_pending'
  | 'whitelisted'
  | 'unverified'
  | 'not_official_ai'
  | 'unavailable'
  | 'failed';

export interface ReviewTimelineStep {
  at: number;
  stage: ReviewAuditStage;
  label: string;
  detail?: string;
}

export interface ReviewAuditAccountInfo {
  nickname?: string;
  sign?: string;
  level?: number | null;
  follower?: number | null;
  isVideoOwner?: boolean;
  isOfficialAi?: boolean;
  noticeContent?: string;
}

export interface ReviewAuditSubmissionInfo {
  contentId?: string;
  replyId?: string;
  rootId?: string;
  commentText?: string;
  jumpUrls?: string[];
  hasPictures?: boolean;
  recentWorks?: string[];
}

export interface ReviewAuditLlmInfo {
  enabled: boolean;
  model?: string;
  cached?: boolean;
  approved?: boolean;
  durationMs?: number;
  error?: string;
}

export interface ReviewAuditRecord {
  id: string;
  platform: ProfileReviewPlatform;
  entryType: ReviewEntryType;
  category: CommentBlockCategory;
  authorId: string;
  reporterTag: string;
  account: ReviewAuditAccountInfo;
  submission: ReviewAuditSubmissionInfo;
  stage: ReviewAuditStage;
  status: 'in_progress' | 'completed';
  shared: boolean;
  reason?: string;
  whitelistReason?: WhitelistReason;
  reporters?: number;
  threshold?: number;
  llm: ReviewAuditLlmInfo;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  timeline: ReviewTimelineStep[];
}

export interface ReviewAccountSummary {
  key: string;
  platform: ProfileReviewPlatform;
  authorId: string;
  profileUrl: string;
  nickname: string;
  sign: string;
  level?: number | null;
  follower?: number | null;
  isOfficialAi?: boolean;
  category: CommentBlockCategory;
  shared: boolean;
  sharedSource?: string;
  reporters: number;
  threshold: number;
  submissionCount: number;
  inProgress: boolean;
  latestStage: ReviewAuditStage;
  latestEntryType?: ReviewEntryType;
  latestReason?: string;
  latestWhitelistReason?: WhitelistReason;
  latestCommentText?: string;
  latestWorks?: string[];
  updatedAt?: number;
  historicalOnly?: boolean;
}

export interface ReviewBoardSummary {
  serverTime: number;
  llmEnabled: boolean;
  llmModel?: string;
  inProgressCount: number;
  recentSubmissionCount: number;
  pendingQuorumAccounts: number;
  sharedTotals: {
    total: number;
    bilibili: number;
    douyin: number;
    xiaohongshu: number;
    byCategory: Record<CommentBlockCategory, number>;
  };
}

export interface ReviewBoardSnapshot {
  summary: ReviewBoardSummary;
  records: ReviewAuditRecord[];
  accounts: ReviewAccountSummary[];
}

const MAX_AUDIT_RECORDS = 500;
const QUORUM_THRESHOLD = 2;
const PLATFORMS: readonly ProfileReviewPlatform[] = ['bilibili', 'douyin', 'xiaohongshu'];

const emitter = new EventEmitter();
emitter.setMaxListeners(100);

const activeRecords = new Map<string, ReviewAuditRecord>();

/** 将安装 ID 哈希为 8 位脱敏短标签，避免在看板暴露原始客户端标识。 */
export function anonymizeReporter(reporterId: string): string {
  const normalized = reporterId.trim();
  if (!normalized) return 'inst_unknown';
  const digest = createHash('sha256').update(normalized).digest('hex').slice(0, 8);
  return `inst_${digest}`;
}

/** 构造三平台账号主页直达链接。 */
export function buildAccountProfileUrl(platform: ProfileReviewPlatform, authorId: string): string {
  if (platform === 'bilibili') return `https://space.bilibili.com/${encodeURIComponent(authorId)}`;
  if (platform === 'douyin') return `https://www.douyin.com/user/${encodeURIComponent(authorId)}`;
  return `https://www.xiaohongshu.com/user/profile/${encodeURIComponent(authorId)}`;
}

function createRecordId(now: number): string {
  return `${String(now).padStart(13, '0')}-${randomBytes(4).toString('hex')}`;
}

function persistAndBroadcast(record: ReviewAuditRecord): void {
  try {
    saveReviewAuditJson(record.id, JSON.stringify(record), MAX_AUDIT_RECORDS);
  } catch (error) {
    console.warn('保存审核流水失败', error instanceof Error ? error.message : '未知错误');
  }
  emitter.emit('update', record);
}

/** 创建一个新的实时审核流水记录，状态初始化为 received 并立即广播。 */
export function startReviewAudit(input: {
  platform: ProfileReviewPlatform;
  entryType: ReviewEntryType;
  category: CommentBlockCategory;
  authorId: string;
  reporterId: string;
  account?: ReviewAuditAccountInfo;
  submission?: ReviewAuditSubmissionInfo;
}): ReviewAuditRecord {
  const now = Date.now();
  const modelConfig = getEnvReviewModelConfig();
  const llmEnabled = isLlmReviewConfigured(modelConfig);
  const record: ReviewAuditRecord = {
    id: createRecordId(now),
    platform: input.platform,
    entryType: input.entryType,
    category: input.category,
    authorId: input.authorId,
    reporterTag: anonymizeReporter(input.reporterId),
    account: { ...(input.account ?? {}) },
    submission: { ...(input.submission ?? {}) },
    stage: 'received',
    status: 'in_progress',
    shared: false,
    threshold: QUORUM_THRESHOLD,
    llm: {
      enabled: llmEnabled,
      model: llmEnabled ? modelConfig.model?.trim() : undefined,
    },
    createdAt: now,
    updatedAt: now,
    timeline: [
      {
        at: now,
        stage: 'received',
        label: '已收到提交',
        detail: input.entryType === 'profile'
          ? '来自个人主页举报入口'
          : input.entryType === 'official'
            ? '来自 B 站官方 AI 账号巡检'
            : '来自评论区举报入口',
      },
    ],
  };
  activeRecords.set(record.id, record);
  persistAndBroadcast(record);
  return record;
}

/** 推进一条审核记录的当前阶段，合并补充的账号/提交/大模型字段并即时推送。 */
export function updateReviewAudit(
  record: ReviewAuditRecord,
  patch: {
    stage?: ReviewAuditStage;
    label?: string;
    detail?: string;
    status?: 'in_progress' | 'completed';
    shared?: boolean;
    reason?: string;
    whitelistReason?: WhitelistReason;
    reporters?: number;
    threshold?: number;
    account?: Partial<ReviewAuditAccountInfo>;
    submission?: Partial<ReviewAuditSubmissionInfo>;
    llm?: Partial<ReviewAuditLlmInfo>;
  },
): ReviewAuditRecord {
  const now = Date.now();
  if (patch.account) {
    for (const [k, v] of Object.entries(patch.account)) {
      if (v !== undefined) (record.account as unknown as Record<string, unknown>)[k] = v;
    }
  }
  if (patch.submission) {
    for (const [k, v] of Object.entries(patch.submission)) {
      if (v !== undefined) (record.submission as unknown as Record<string, unknown>)[k] = v;
    }
  }
  if (patch.llm) {
    for (const [k, v] of Object.entries(patch.llm)) {
      if (v !== undefined) (record.llm as unknown as Record<string, unknown>)[k] = v;
    }
  }
  if (patch.stage) record.stage = patch.stage;
  if (patch.status) record.status = patch.status;
  if (patch.shared !== undefined) record.shared = patch.shared;
  if (patch.reason !== undefined) record.reason = patch.reason;
  if (patch.whitelistReason !== undefined) record.whitelistReason = patch.whitelistReason;
  if (patch.reporters !== undefined) record.reporters = patch.reporters;
  if (patch.threshold !== undefined) record.threshold = patch.threshold;

  record.updatedAt = now;
  if (patch.status === 'completed') {
    record.completedAt = now;
    activeRecords.delete(record.id);
  }
  if (patch.stage && patch.label) {
    record.timeline.push({
      at: now,
      stage: patch.stage,
      label: patch.label,
      detail: patch.detail,
    });
  }
  persistAndBroadcast(record);
  return record;
}

/** 记录一次管理员人工审核操作（立即入池或移出共享池），继承已有画像信息并即时广播。 */
export function recordManualReviewAction(input: {
  platform: ProfileReviewPlatform;
  authorId: string;
  action: 'approve' | 'remove';
  category: CommentBlockCategory;
  note?: string;
}): ReviewAuditRecord {
  const now = Date.now();
  const modelConfig = getEnvReviewModelConfig();
  const llmEnabled = isLlmReviewConfigured(modelConfig);

  // 从历史流水回填已采集过的账号画像，便于人工操作流水保持完整上下文
  const prior = listRecentReviewAudits(300).find(
    (item) => item.platform === input.platform && item.authorId === input.authorId,
  );
  const categoryLabel = input.category === 'ad' ? '广告账号' : input.category === 'scam' ? '诈骗引流' : 'AI 账号/评论';
  const stage: ReviewAuditStage = input.action === 'approve' ? 'approved_shared' : 'manual_removed';
  const label = input.action === 'approve' ? '人工确认 · 立即加入共享池' : '人工移出 · 已从共享池移除';
  const detailBase = input.action === 'approve'
    ? `管理员人工确认为「${categoryLabel}」并立即入池`
    : '管理员已将该账号移出共享屏蔽池并清空累计举报计数';
  const detail = input.note?.trim() ? `${detailBase}（备注：${input.note.trim().slice(0, 120)}）` : detailBase;

  const record: ReviewAuditRecord = {
    id: createRecordId(now),
    platform: input.platform,
    entryType: 'manual',
    category: input.category,
    authorId: input.authorId,
    reporterTag: 'admin_manual',
    account: prior ? { ...prior.account } : {},
    submission: prior ? { ...prior.submission } : {},
    stage,
    status: 'completed',
    shared: input.action === 'approve',
    reason: input.action === 'approve' ? 'manual' : 'manual_removed',
    threshold: QUORUM_THRESHOLD,
    llm: {
      enabled: llmEnabled,
      model: llmEnabled ? modelConfig.model?.trim() : undefined,
    },
    createdAt: now,
    updatedAt: now,
    completedAt: now,
    timeline: [
      {
        at: now,
        stage,
        label,
        detail,
      },
    ],
  };
  persistAndBroadcast(record);
  return record;
}

/** 读取最近审核记录（优先使用内存中的实时进行态，合并 LMDB 历史流水）。 */
export function listRecentReviewAudits(limit = 200): ReviewAuditRecord[] {
  const merged = new Map<string, ReviewAuditRecord>();
  for (const raw of listReviewAuditJsons(limit)) {
    try {
      const parsed = JSON.parse(raw) as ReviewAuditRecord;
      if (parsed?.id) merged.set(parsed.id, parsed);
    } catch {
      // 忽略损坏单条流水
    }
  }
  for (const record of activeRecords.values()) {
    merged.set(record.id, record);
  }
  return Array.from(merged.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit);
}

/** 订阅实时审核状态变更事件，返回取消订阅函数。 */
export function subscribeReviewAudit(listener: (record: ReviewAuditRecord) => void): () => void {
  emitter.on('update', listener);
  return () => {
    emitter.off('update', listener);
  };
}

/** 汇总全量看板快照：统计概览 + 实时提交流水 + 按账号聚合的审核进度总览。 */
export function buildReviewBoardSnapshot(limit = 200): ReviewBoardSnapshot {
  const records = listRecentReviewAudits(limit);
  const modelConfig = getEnvReviewModelConfig();
  const llmEnabled = isLlmReviewConfigured(modelConfig);

  const sharedByPlatform = {
    bilibili: listSharedCommentStates('bilibili'),
    douyin: listSharedCommentStates('douyin'),
    xiaohongshu: listSharedCommentStates('xiaohongshu'),
  };
  const reporterCountsByPlatform = {
    bilibili: listCommentReporterCounts('bilibili'),
    douyin: listCommentReporterCounts('douyin'),
    xiaohongshu: listCommentReporterCounts('xiaohongshu'),
  };

  const byCategory: Record<CommentBlockCategory, number> = { ai: 0, ad: 0, scam: 0 };
  const sharedLookup = new Map<string, { category: CommentBlockCategory; source: string }>();
  for (const platform of PLATFORMS) {
    for (const item of sharedByPlatform[platform]) {
      byCategory[item.category] += 1;
      sharedLookup.set(`${platform}:${item.authorId}`, {
        category: item.category,
        source: item.source,
      });
    }
  }

  const accountsMap = new Map<string, ReviewAccountSummary>();

  // 1. 先从最近审核流水聚合，保留完整账号画像、提交内容与最新审核阶段
  for (const record of records) {
    const key = `${record.platform}:${record.authorId}`;
    const sharedEntry = sharedLookup.get(key);
    const liveReporters = reporterCountsByPlatform[record.platform].get(record.authorId) ?? 0;
    const existing = accountsMap.get(key);
    if (!existing) {
      accountsMap.set(key, {
        key,
        platform: record.platform,
        authorId: record.authorId,
        profileUrl: buildAccountProfileUrl(record.platform, record.authorId),
        nickname: record.account.nickname || '',
        sign: record.account.sign || '',
        level: record.account.level,
        follower: record.account.follower,
        isOfficialAi: record.account.isOfficialAi,
        category: sharedEntry?.category ?? record.category,
        shared: Boolean(sharedEntry),
        sharedSource: sharedEntry?.source,
        reporters: sharedEntry ? Math.max(liveReporters, record.reporters ?? 0) : liveReporters,
        threshold: record.threshold ?? QUORUM_THRESHOLD,
        submissionCount: 1,
        inProgress: record.status === 'in_progress',
        latestStage: record.stage,
        latestEntryType: record.entryType,
        latestReason: record.reason,
        latestWhitelistReason: record.whitelistReason,
        latestCommentText: record.submission.commentText,
        latestWorks: record.submission.recentWorks,
        updatedAt: record.updatedAt,
      });
    } else {
      existing.submissionCount += 1;
      if (record.status === 'in_progress') existing.inProgress = true;
      if (!existing.nickname && record.account.nickname) existing.nickname = record.account.nickname;
      if (!existing.sign && record.account.sign) existing.sign = record.account.sign;
      if (existing.level === undefined && record.account.level !== undefined) existing.level = record.account.level;
      if (existing.follower === undefined && record.account.follower !== undefined) existing.follower = record.account.follower;
      if (!existing.latestCommentText && record.submission.commentText) existing.latestCommentText = record.submission.commentText;
      if ((!existing.latestWorks || existing.latestWorks.length === 0) && record.submission.recentWorks?.length) {
        existing.latestWorks = record.submission.recentWorks;
      }
      if (record.reporters !== undefined) existing.reporters = Math.max(existing.reporters, record.reporters);
    }
  }

  // 2. 补充 LMDB 中已有独立举报记录但尚无流水的待复核账号（如本看板上线前累计到 1/2 的账号）
  for (const platform of PLATFORMS) {
    for (const [authorId, reporters] of reporterCountsByPlatform[platform].entries()) {
      const key = `${platform}:${authorId}`;
      if (accountsMap.has(key)) continue;
      const sharedEntry = sharedLookup.get(key);
      accountsMap.set(key, {
        key,
        platform,
        authorId,
        profileUrl: buildAccountProfileUrl(platform, authorId),
        nickname: '',
        sign: '',
        category: sharedEntry?.category ?? 'ai',
        shared: Boolean(sharedEntry),
        sharedSource: sharedEntry?.source,
        reporters,
        threshold: QUORUM_THRESHOLD,
        submissionCount: reporters,
        inProgress: false,
        latestStage: sharedEntry ? 'approved_shared' : 'quorum_pending',
        latestReason: sharedEntry ? sharedEntry.source.split(':')[0] : 'quorum_pending',
        historicalOnly: true,
      });
    }
  }

  // 3. 补充已在共享名单中的历史账号，让管理员能一站式看到已入池全貌
  for (const platform of PLATFORMS) {
    for (const item of sharedByPlatform[platform]) {
      const key = `${platform}:${item.authorId}`;
      if (accountsMap.has(key)) continue;
      accountsMap.set(key, {
        key,
        platform,
        authorId: item.authorId,
        profileUrl: buildAccountProfileUrl(platform, item.authorId),
        nickname: '',
        sign: '',
        category: item.category,
        shared: true,
        sharedSource: item.source,
        reporters: reporterCountsByPlatform[platform].get(item.authorId) ?? 0,
        threshold: QUORUM_THRESHOLD,
        submissionCount: 0,
        inProgress: false,
        latestStage: 'approved_shared',
        latestReason: item.source.split(':')[0] || 'llm',
        historicalOnly: true,
      });
    }
  }

  const accounts = Array.from(accountsMap.values()).sort((a, b) => {
    if (a.inProgress !== b.inProgress) return a.inProgress ? -1 : 1;
    const ta = a.updatedAt ?? 0;
    const tb = b.updatedAt ?? 0;
    if (ta !== tb) return tb - ta;
    if (a.shared !== b.shared) return a.shared ? 1 : -1;
    return a.key.localeCompare(b.key);
  });

  const pendingQuorumAccounts = accounts.filter(a => !a.shared && a.latestStage === 'quorum_pending').length;

  return {
    summary: {
      serverTime: Date.now(),
      llmEnabled,
      llmModel: llmEnabled ? modelConfig.model?.trim() : undefined,
      inProgressCount: activeRecords.size,
      recentSubmissionCount: records.length,
      pendingQuorumAccounts,
      sharedTotals: {
        total: sharedByPlatform.bilibili.length + sharedByPlatform.douyin.length + sharedByPlatform.xiaohongshu.length,
        bilibili: sharedByPlatform.bilibili.length,
        douyin: sharedByPlatform.douyin.length,
        xiaohongshu: sharedByPlatform.xiaohongshu.length,
        byCategory,
      },
    },
    records,
    accounts,
  };
}

/** 仅测试用：重置内存中的进行态集合。 */
export function clearActiveReviewAuditsForTest(): void {
  activeRecords.clear();
}
