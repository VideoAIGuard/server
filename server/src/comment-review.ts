/**
 * 核对用户举报的 B 站 / 抖音 / 小红书评论与个人主页画像，执行白名单硬保护与双通道发布：
 * - B 站白名单硬保护：视频 UP 主 / LV6 满级老号 / 粉丝数 > 100 的账号禁止标记屏蔽。
 * - 未配置 LLM 密钥：2 名独立用户举报同一作者即发布。
 * - 已配置 LLM 密钥：按对应平台和分类执行 LLM 复核与 2 名独立用户仲裁双通道，任一通过即发布。
 * - 全流程实时写入审核流水并广播阶段进度，供实时审核监控前端查看。
 */
import Anthropic from '@anthropic-ai/sdk';
import type { Request, Response } from 'express';
import { apiError } from './api-access';
import {
  createSocialCommentLmdbStore,
  isSharedAiCommentUid,
  publishSharedAiCommentUid,
  readCommentVerdict,
  recordCommentReporter,
  saveCommentVerdict,
} from './db';
import { checkRateLimit } from './rateLimit';
import {
  evaluateDualChannelReview,
  evaluateOfficialAiAccountReport,
  evaluateProfileReview,
  evaluateSocialCommentReview,
  extractVerifiedComment,
  fetchBilibiliSpaceAccountInfo,
  fetchVerifiedBilibiliComment,
  isLlmReviewConfigured,
  parseBilibiliLevel,
  parseCommentReport,
  parseOfficialAiAccountReport,
  parseProfileReport,
  parseSocialCommentReport,
  sha256Hex,
  type BilibiliReply,
  type CommentReviewStore,
  type DualChannelReviewResult,
  type OfficialAiReviewResult,
  type SocialCommentPlatform,
} from './comment-review-core';
import { getEnvReviewModelConfig, reviewComment, reviewProfile, reviewSocialComment } from './comment-review-model';
import { pushOpsLog, setReviewQueueDepth } from './ops-metrics';
import { startReviewAudit, updateReviewAudit, type ReviewAuditRecord } from './review-audit';
import {
  getEffectiveBilibiliCookie,
  getEffectiveMaxConcurrent,
  getEffectiveQuorumThreshold,
  getEffectiveRateLimitMax,
} from './runtime-config';

export { extractVerifiedComment, parseBilibiliLevel, type BilibiliReply };

const reviewInFlight = new Map<string, Promise<DualChannelReviewResult>>();
const officialInFlight = new Map<string, Promise<OfficialAiReviewResult>>();

function syncQueueMetrics(): void {
  setReviewQueueDepth(reviewInFlight.size, officialInFlight.size);
}

const lmdbStore: CommentReviewStore = {
  isShared: (uid) => isSharedAiCommentUid(uid),
  publishUid: (uid, source) => publishSharedAiCommentUid(uid, source),
  recordReporter: (uid, reporterId, _threshold, category) => (
    recordCommentReporter(uid, reporterId, getEffectiveQuorumThreshold(), category)
  ),
  readVerdict: (key) => readCommentVerdict(key),
  saveVerdict: (key, uid, approved, category) => saveCommentVerdict(key, uid, approved, category),
};

/** 包装存储层的 recordReporter 与 readVerdict，使人数统计与缓存命中阶段可实时推送到看板。 */
function wrapStoreWithAudit(store: CommentReviewStore, audit: ReviewAuditRecord): CommentReviewStore {
  return {
    isShared: (uid) => store.isShared(uid),
    publishUid: (uid, source, category) => store.publishUid(uid, source, category),
    recordReporter: async (uid, reporterId, _threshold, category) => {
      const effectiveThreshold = getEffectiveQuorumThreshold();
      const result = await store.recordReporter(uid, reporterId, effectiveThreshold, category);
      updateReviewAudit(audit, {
        stage: 'checking_quorum',
        label: '独立举报人计数完成',
        detail: `当前已累计 ${result.reporters} / ${effectiveThreshold} 位独立用户举报`,
        reporters: result.reporters,
        threshold: effectiveThreshold,
      });
      return result;
    },
    readVerdict: async (key) => {
      const verdict = await store.readVerdict(key);
      if (verdict !== undefined) {
        updateReviewAudit(audit, {
          stage: 'llm_reviewing',
          label: '命中历史大模型复核结论',
          detail: verdict ? '历史判定：通过' : '历史判定：未达单人直通标准',
          llm: { cached: true, approved: verdict },
        });
      }
      return verdict;
    },
    saveVerdict: (key, uid, approved, category) => store.saveVerdict(key, uid, approved, category),
  };
}

function whitelistReasonLabel(reason?: string): string {
  if (reason === 'video_owner') return '当前视频 UP 主';
  if (reason === 'level_6') return 'LV6 满级账号';
  if (reason === 'high_followers') return '粉丝数超过 100';
  return '白名单保护';
}

function finishDualChannelAudit(audit: ReviewAuditRecord, result: DualChannelReviewResult): void {
  if (result.status === 'unverified') {
    updateReviewAudit(audit, {
      stage: 'unverified',
      label: '核验未通过',
      detail: audit.entryType === 'profile' ? '未采集到足够的主页画像信息' : '源站未返回匹配的作者和评论原文',
      status: 'completed',
      shared: false,
      reason: 'unverified',
    });
    return;
  }
  if (result.status === 'whitelisted') {
    updateReviewAudit(audit, {
      stage: 'whitelisted',
      label: '白名单拦截放行',
      detail: `命中白名单规则：${whitelistReasonLabel(result.whitelistReason)}`,
      status: 'completed',
      shared: false,
      reason: 'whitelisted',
      whitelistReason: result.whitelistReason,
    });
    return;
  }
  if (result.shared) {
    const detailMap: Record<string, string> = {
      already_shared: '该账号此前已在共享屏蔽名单中',
      bili_official: '命中 B 站官方 AI 账号标识，免模型直接入池',
      quorum: `已达 ${result.reporters ?? 2} / ${result.threshold ?? 2} 位独立用户举报，自动入池`,
      llm: '大模型复核判定通过，已加入共享屏蔽名单',
    };
    updateReviewAudit(audit, {
      stage: 'approved_shared',
      label: '审核通过 · 已加入共享名单',
      detail: detailMap[result.reason] ?? '已加入共享屏蔽名单',
      status: 'completed',
      shared: true,
      reason: result.reason,
      reporters: result.reporters,
      threshold: result.threshold,
    });
    return;
  }
  updateReviewAudit(audit, {
    stage: 'quorum_pending',
    label: '已记录举报 · 等待第 2 位独立用户',
    detail: audit.llm.enabled
      ? `大模型判定未达单人直通标准，当前举报人数 ${result.reporters ?? 1} / ${result.threshold ?? 2}`
      : `当前未启用大模型复核，等待第 2 位独立用户确认（${result.reporters ?? 1} / ${result.threshold ?? 2}）`,
    status: 'completed',
    shared: false,
    reason: result.reason,
    reporters: result.reporters,
    threshold: result.threshold,
  });
}

function failAudit(audit: ReviewAuditRecord, error: unknown): void {
  const message = error instanceof Anthropic.APIError
    ? `模型接口错误 HTTP ${error.status ?? 'unknown'} (${error.name})`
    : error instanceof Error
      ? `${error.name}: ${error.message}`.slice(0, 180)
      : '未知异常';
  updateReviewAudit(audit, {
    stage: 'failed',
    label: '审核异常中断',
    detail: message,
    status: 'completed',
    shared: false,
    reason: 'error',
    llm: { error: message },
  });
}

export async function postCommentReview(req: Request, res: Response): Promise<void> {
  const report = parseCommentReport(req.body);
  if (!report) return apiError(res, 400, '需要有效的视频编号、评论编号、作者 UID、评论原文与合法分类');
  const reporterId = String(res.locals.installId || '');
  if (!checkRateLimit(`comment:install:${reporterId}`, { max: getEffectiveRateLimitMax(), windowMs: 60_000 })) {
    return apiError(res, 429, '举报过于频繁');
  }

  const digest = await sha256Hex(report.text);
  const verdictKey = `${report.category}:${report.aid}:${report.replyId}:${report.uid}:${digest}`;
  const inFlightKey = `${verdictKey}:${reporterId}`;

  let job = reviewInFlight.get(inFlightKey);
  if (!job) {
    if (reviewInFlight.size >= getEffectiveMaxConcurrent()) return apiError(res, 429, '复核繁忙，请稍后重试');
    const llmConfig = getEnvReviewModelConfig();
    const llmEnabled = isLlmReviewConfigured(llmConfig);
    const biliCookie = getEffectiveBilibiliCookie();
    const audit = startReviewAudit({
      platform: 'bilibili',
      entryType: 'comment',
      category: report.category,
      authorId: report.uid,
      reporterId,
      submission: {
        contentId: report.aid,
        replyId: report.replyId,
        rootId: report.rootId,
        commentText: report.text,
      },
    });
    const auditedStore = wrapStoreWithAudit(lmdbStore, audit);
    job = evaluateDualChannelReview({
      store: auditedStore,
      report,
      reporterId,
      verdictKey,
      verifyComment: async (item) => {
        updateReviewAudit(audit, {
          stage: 'verifying_origin',
          label: '向 B 站核验评论原文与账号信息',
          detail: `视频 aid ${item.aid} · 评论 ${item.replyId}`,
        });
        const verified = await fetchVerifiedBilibiliComment(item, biliCookie);
        if (verified) {
          updateReviewAudit(audit, {
            account: {
              nickname: verified.nickname,
              sign: verified.sign,
              level: verified.level,
              follower: verified.follower,
              isVideoOwner: verified.isVideoOwner,
            },
            submission: {
              commentText: verified.text,
              jumpUrls: verified.jumpUrls.map((link) => (link.title ? `${link.title} (${link.url})` : link.url)),
              hasPictures: verified.hasPictures,
            },
          });
        }
        return verified;
      },
      checkOfficialAi: async (uid) => {
        updateReviewAudit(audit, {
          stage: 'checking_official',
          label: '检查 B 站官方 AI 账号标识',
        });
        const info = await fetchBilibiliSpaceAccountInfo(uid, AbortSignal.timeout(6_000), biliCookie);
        if (info) {
          updateReviewAudit(audit, {
            account: {
              nickname: info.nickname || undefined,
              sign: info.sign || undefined,
              level: info.level,
              follower: info.follower,
              isOfficialAi: info.isOfficialAi,
              noticeContent: info.noticeContent || undefined,
            },
          });
        }
        return info?.isOfficialAi === true;
      },
      reviewWithLlm: llmEnabled
        ? async (comment, category) => {
          updateReviewAudit(audit, {
            stage: 'llm_reviewing',
            label: '大模型复核中',
            detail: `模型 ${llmConfig.model?.trim() || 'LLM'} · B 站评论(${category})`,
          });
          const startedAt = Date.now();
          const approved = await reviewComment(comment, category);
          updateReviewAudit(audit, {
            llm: {
              cached: false,
              approved,
              durationMs: Date.now() - startedAt,
            },
          });
          return approved;
        }
        : undefined,
    })
      .then((result) => {
        finishDualChannelAudit(audit, result);
        return result;
      })
      .catch((error) => {
        failAudit(audit, error);
        pushOpsLog('warn', 'review:bilibili', `UID ${report.uid} 评论复核失败: ${error instanceof Error ? error.message : '未知错误'}`);
        throw error;
      })
      .finally(() => {
        reviewInFlight.delete(inFlightKey);
        syncQueueMetrics();
      });
    reviewInFlight.set(inFlightKey, job);
    syncQueueMetrics();
  }

  try {
    const result = await job;
    if (result.status === 'unverified') return apiError(res, 422, 'B 站未返回匹配的作者和评论原文');
    if (result.status === 'whitelisted') {
      res.json({
        success: true,
        data: {
          shared: false,
          reason: 'whitelisted',
          whitelistReason: result.whitelistReason,
          category: result.category,
        },
      });
      return;
    }
    res.json({
      success: true,
      data: {
        shared: result.shared,
        reason: result.reason,
        category: result.category,
        reporters: result.reporters,
        threshold: result.threshold,
      },
    });
  } catch (error) {
    const detail = error instanceof Anthropic.APIError
      ? { type: error.name, status: error.status, requestId: error.requestID }
      : { type: error instanceof Error ? error.name : 'UnknownError', message: error instanceof Error ? error.message : '' };
    console.warn('评论复核失败', detail);
    apiError(res, 502, '评论复核暂不可用');
  }
}

/** 复核前端低频巡检上报的 B 站官方 AI 账号标识（sys_notice.id === 78），通过白名单校验后入共享池。 */
export async function postOfficialAiAccountReview(req: Request, res: Response): Promise<void> {
  const report = parseOfficialAiAccountReport(req.body);
  if (!report) return apiError(res, 400, '需要有效的作者 UID');
  const reporterId = String(res.locals.installId || '');
  if (!checkRateLimit(`comment:official:install:${reporterId}`, { max: getEffectiveRateLimitMax(), windowMs: 60_000 })) {
    return apiError(res, 429, '官方标识上报过于频繁');
  }

  let job = officialInFlight.get(report.uid);
  if (!job) {
    if (officialInFlight.size >= getEffectiveMaxConcurrent()) return apiError(res, 429, '复核繁忙，请稍后重试');
    const biliCookie = getEffectiveBilibiliCookie();
    const audit = startReviewAudit({
      platform: 'bilibili',
      entryType: 'official',
      category: 'ai',
      authorId: report.uid,
      reporterId,
    });
    job = evaluateOfficialAiAccountReport({
      store: lmdbStore,
      uid: report.uid,
      verifySpaceAccount: async (uid) => {
        updateReviewAudit(audit, {
          stage: 'verifying_origin',
          label: '向 B 站核验空间官方 AI 标识',
          detail: `UID ${uid}`,
        });
        const info = await fetchBilibiliSpaceAccountInfo(
          uid,
          AbortSignal.timeout(6_000),
          biliCookie,
        );
        if (info) {
          updateReviewAudit(audit, {
            account: {
              nickname: info.nickname,
              sign: info.sign,
              level: info.level,
              follower: info.follower,
              isOfficialAi: info.isOfficialAi,
              noticeContent: info.noticeContent || undefined,
            },
          });
        }
        return info;
      },
    })
      .then((result) => {
        if (result.status === 'whitelisted') {
          updateReviewAudit(audit, {
            stage: 'whitelisted',
            label: '白名单拦截放行',
            detail: `命中白名单规则：${whitelistReasonLabel(result.whitelistReason)}`,
            status: 'completed',
            shared: false,
            reason: 'whitelisted',
            whitelistReason: result.whitelistReason,
          });
        } else if (result.status === 'unavailable') {
          updateReviewAudit(audit, {
            stage: 'unavailable',
            label: 'B 站空间接口暂不可用',
            detail: '未能拉取账号空间信息',
            status: 'completed',
            shared: false,
            reason: 'unavailable',
          });
        } else if (result.status === 'not_official_ai') {
          updateReviewAudit(audit, {
            stage: 'not_official_ai',
            label: '未命中官方 AI 标识',
            detail: '空间 sys_notice 非 AI 账号提示',
            status: 'completed',
            shared: false,
            reason: 'not_official_ai',
          });
        } else {
          updateReviewAudit(audit, {
            stage: 'approved_shared',
            label: '审核通过 · 已加入共享名单',
            detail: result.reason === 'already_shared'
              ? '该账号此前已在共享屏蔽名单中'
              : '服务端复核确认命中 B 站官方 AI 账号标识，已入共享池',
            status: 'completed',
            shared: true,
            reason: result.reason,
          });
        }
        return result;
      })
      .catch((error) => {
        failAudit(audit, error);
        pushOpsLog('warn', 'review:official', `UID ${report.uid} 官方标识复核失败: ${error instanceof Error ? error.message : '未知错误'}`);
        throw error;
      })
      .finally(() => {
        officialInFlight.delete(report.uid);
        syncQueueMetrics();
      });
    officialInFlight.set(report.uid, job);
    syncQueueMetrics();
  }

  try {
    const result = await job;
    if (result.status === 'whitelisted') {
      res.json({
        success: true,
        data: {
          shared: false,
          reason: 'whitelisted',
          whitelistReason: result.whitelistReason,
          category: result.category,
        },
      });
      return;
    }
    res.json({
      success: true,
      data: {
        shared: result.shared,
        reason: result.reason,
        category: result.category,
      },
    });
  } catch (error) {
    console.warn('官方 AI 账号复核失败', error instanceof Error ? error.message : '未知错误');
    apiError(res, 502, '官方 AI 账号复核暂不可用');
  }
}

/** 复核抖音或小红书用户上报的评论（单用户+LLM 通过，或双独立用户举报入该平台共享池）。 */
export async function postSocialCommentReview(
  platform: SocialCommentPlatform,
  req: Request,
  res: Response,
): Promise<void> {
  const report = parseSocialCommentReport(platform, req.body);
  if (!report) return apiError(res, 400, '需要有效的作品编号、作者标识、评论原文与合法分类');
  const reporterId = String(res.locals.installId || '');
  if (!checkRateLimit(`comment:social:${platform}:install:${reporterId}`, { max: getEffectiveRateLimitMax(), windowMs: 60_000 })) {
    return apiError(res, 429, '举报过于频繁');
  }

  const digest = await sha256Hex(report.text);
  const verdictKey = `${report.category}:${report.contentId}:${report.commentId ?? 'none'}:${report.authorId}:${digest}`;
  const inFlightKey = `social:${platform}:${verdictKey}:${reporterId}`;

  let job = reviewInFlight.get(inFlightKey);
  if (!job) {
    if (reviewInFlight.size >= getEffectiveMaxConcurrent()) return apiError(res, 429, '复核繁忙，请稍后重试');
    const llmConfig = getEnvReviewModelConfig();
    const llmEnabled = isLlmReviewConfigured(llmConfig);
    const audit = startReviewAudit({
      platform,
      entryType: 'comment',
      category: report.category,
      authorId: report.authorId,
      reporterId,
      account: {
        nickname: report.nickname || undefined,
        sign: report.sign || undefined,
        follower: report.follower,
      },
      submission: {
        contentId: report.contentId,
        replyId: report.commentId,
        commentText: report.text,
        hasPictures: report.hasPictures,
      },
    });
    const store = wrapStoreWithAudit(createSocialCommentLmdbStore(platform), audit);
    job = evaluateSocialCommentReview({
      store,
      report,
      reporterId,
      verdictKey,
      reviewWithLlm: llmEnabled
        ? async (item) => {
          updateReviewAudit(audit, {
            stage: 'llm_reviewing',
            label: '大模型复核中',
            detail: `模型 ${llmConfig.model?.trim() || 'LLM'} · ${platform === 'douyin' ? '抖音' : '小红书'}评论(${item.category})`,
          });
          const startedAt = Date.now();
          const approved = await reviewSocialComment(item);
          updateReviewAudit(audit, {
            llm: {
              cached: false,
              approved,
              durationMs: Date.now() - startedAt,
            },
          });
          return approved;
        }
        : undefined,
    })
      .then((result) => {
        finishDualChannelAudit(audit, result);
        return result;
      })
      .catch((error) => {
        failAudit(audit, error);
        pushOpsLog('warn', `review:${platform}`, `评论复核失败: ${error instanceof Error ? error.message : '未知错误'}`);
        throw error;
      })
      .finally(() => {
        reviewInFlight.delete(inFlightKey);
        syncQueueMetrics();
      });
    reviewInFlight.set(inFlightKey, job);
    syncQueueMetrics();
  }

  try {
    const result = await job;
    if (result.status === 'whitelisted') {
      res.json({
        success: true,
        data: {
          shared: false,
          reason: 'whitelisted',
          whitelistReason: result.whitelistReason,
          category: result.category,
        },
      });
      return;
    }
    if (result.status === 'unverified') return apiError(res, 422, '评论信息无效');
    res.json({
      success: true,
      data: {
        shared: result.shared,
        reason: result.reason,
        category: result.category,
        reporters: result.reporters,
        threshold: result.threshold,
      },
    });
  } catch (error) {
    const detail = error instanceof Anthropic.APIError
      ? { type: error.name, status: error.status, requestId: error.requestID }
      : { type: error instanceof Error ? error.name : 'UnknownError', message: error instanceof Error ? error.message : '' };
    console.warn(`社交平台(${platform})评论复核失败`, detail);
    apiError(res, 502, '评论复核暂不可用');
  }
}

/** 复核三平台（B 站 / 抖音 / 小红书）个人主页画像举报，通过后直接写入对应平台共享屏蔽池。 */
export async function postProfileReview(req: Request, res: Response): Promise<void> {
  const report = parseProfileReport(req.body);
  if (!report) return apiError(res, 400, '需要有效的平台、作者标识、分类与主页画像信息');
  const reporterId = String(res.locals.installId || '');
  if (!checkRateLimit(`profile:${report.platform}:install:${reporterId}`, { max: getEffectiveRateLimitMax(), windowMs: 60_000 })) {
    return apiError(res, 429, '举报过于频繁');
  }

  const fingerprint = await sha256Hex(JSON.stringify({
    nickname: report.nickname,
    sign: report.sign,
    recentWorks: report.recentWorks,
  }));
  const verdictKey = `profile:${report.platform}:${report.category}:${report.authorId}:${fingerprint}`;
  const inFlightKey = `${verdictKey}:${reporterId}`;

  let job = reviewInFlight.get(inFlightKey);
  if (!job) {
    if (reviewInFlight.size >= getEffectiveMaxConcurrent()) return apiError(res, 429, '复核繁忙，请稍后重试');
    const llmConfig = getEnvReviewModelConfig();
    const llmEnabled = isLlmReviewConfigured(llmConfig);
    const biliCookie = getEffectiveBilibiliCookie();
    const audit = startReviewAudit({
      platform: report.platform,
      entryType: 'profile',
      category: report.category,
      authorId: report.authorId,
      reporterId,
      account: {
        nickname: report.nickname || undefined,
        sign: report.sign || undefined,
        level: report.level,
        follower: report.follower,
      },
      submission: {
        recentWorks: report.recentWorks,
      },
    });
    const baseStore = report.platform === 'bilibili'
      ? lmdbStore
      : createSocialCommentLmdbStore(report.platform);
    const store = wrapStoreWithAudit(baseStore, audit);
    job = evaluateProfileReview({
      store,
      report,
      reporterId,
      verdictKey,
      fetchBilibiliSpaceAccount: report.platform === 'bilibili'
        ? async (uid) => {
          updateReviewAudit(audit, {
            stage: 'verifying_origin',
            label: '向 B 站回查空间权威画像与白名单字段',
            detail: `UID ${uid}`,
          });
          const info = await fetchBilibiliSpaceAccountInfo(uid, AbortSignal.timeout(6_000), biliCookie);
          if (info) {
            updateReviewAudit(audit, {
              account: {
                nickname: info.nickname || undefined,
                sign: info.sign || undefined,
                level: info.level,
                follower: info.follower,
                isOfficialAi: info.isOfficialAi,
                noticeContent: info.noticeContent || undefined,
              },
            });
          }
          return info;
        }
        : undefined,
      reviewWithLlm: llmEnabled
        ? async (item) => {
          const platformLabel = item.platform === 'bilibili' ? 'B 站' : item.platform === 'douyin' ? '抖音' : '小红书';
          updateReviewAudit(audit, {
            stage: 'llm_reviewing',
            label: '大模型复核中',
            detail: `模型 ${llmConfig.model?.trim() || 'LLM'} · ${platformLabel}主页(${item.category})`,
          });
          const startedAt = Date.now();
          const approved = await reviewProfile(item);
          updateReviewAudit(audit, {
            llm: {
              cached: false,
              approved,
              durationMs: Date.now() - startedAt,
            },
          });
          return approved;
        }
        : undefined,
    })
      .then((result) => {
        finishDualChannelAudit(audit, result);
        return result;
      })
      .catch((error) => {
        failAudit(audit, error);
        pushOpsLog('warn', `profile:${report.platform}`, `主页复核失败: ${error instanceof Error ? error.message : '未知错误'}`);
        throw error;
      })
      .finally(() => {
        reviewInFlight.delete(inFlightKey);
        syncQueueMetrics();
      });
    reviewInFlight.set(inFlightKey, job);
    syncQueueMetrics();
  }

  try {
    const result = await job;
    if (result.status === 'unverified') return apiError(res, 422, '无法获取足够的主页画像信息');
    if (result.status === 'whitelisted') {
      res.json({
        success: true,
        data: {
          shared: false,
          reason: 'whitelisted',
          whitelistReason: result.whitelistReason,
          category: result.category,
        },
      });
      return;
    }
    res.json({
      success: true,
      data: {
        shared: result.shared,
        reason: result.reason,
        category: result.category,
        reporters: result.reporters,
        threshold: result.threshold,
      },
    });
  } catch (error) {
    const detail = error instanceof Anthropic.APIError
      ? { type: error.name, status: error.status, requestId: error.requestID }
      : { type: error instanceof Error ? error.name : 'UnknownError', message: error instanceof Error ? error.message : '' };
    console.warn(`个人主页(${report.platform})复核失败`, detail);
    apiError(res, 502, '主页复核暂不可用');
  }
}
