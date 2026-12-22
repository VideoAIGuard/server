/**
 * 核对用户举报的 B 站评论，执行白名单硬保护，并按分类（AI / 广告号 / 诈骗引流）双通道发布：
 * - 白名单硬保护：视频 UP 主 / LV6 满级老号 / 粉丝数 > 100 的账号禁止标记屏蔽。
 * - 未配置 LLM 密钥：2 名独立用户举报同一作者（经 B 站原文核验）即发布。
 * - 已配置 LLM 密钥：按对应分类执行 LLM 复核与 2 名独立用户仲裁双通道，任一通过即发布。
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

export { extractVerifiedComment, parseBilibiliLevel, type BilibiliReply };

const MAX_CONCURRENT = 2;
const reviewInFlight = new Map<string, Promise<DualChannelReviewResult>>();
const officialInFlight = new Map<string, Promise<OfficialAiReviewResult>>();

const lmdbStore: CommentReviewStore = {
  isShared: (uid) => isSharedAiCommentUid(uid),
  publishUid: (uid, source) => publishSharedAiCommentUid(uid, source),
  recordReporter: (uid, reporterId, threshold, category) => recordCommentReporter(uid, reporterId, threshold, category),
  readVerdict: (key) => readCommentVerdict(key),
  saveVerdict: (key, uid, approved, category) => saveCommentVerdict(key, uid, approved, category),
};

export async function postCommentReview(req: Request, res: Response): Promise<void> {
  const report = parseCommentReport(req.body);
  if (!report) return apiError(res, 400, '需要有效的视频编号、评论编号、作者 UID、评论原文与合法分类');
  const reporterId = String(res.locals.installId || '');
  if (!checkRateLimit(`comment:install:${reporterId}`, { max: 10, windowMs: 60_000 })) {
    return apiError(res, 429, '举报过于频繁');
  }

  const digest = await sha256Hex(report.text);
  const verdictKey = `${report.category}:${report.aid}:${report.replyId}:${report.uid}:${digest}`;
  const inFlightKey = `${verdictKey}:${reporterId}`;

  let job = reviewInFlight.get(inFlightKey);
  if (!job) {
    if (reviewInFlight.size >= MAX_CONCURRENT) return apiError(res, 429, '复核繁忙，请稍后重试');
    const llmEnabled = isLlmReviewConfigured(getEnvReviewModelConfig());
    job = evaluateDualChannelReview({
      store: lmdbStore,
      report,
      reporterId,
      verdictKey,
      verifyComment: (item) => fetchVerifiedBilibiliComment(item, process.env.BILIBILI_REVIEW_COOKIE),
      checkOfficialAi: async (uid) => {
        const info = await fetchBilibiliSpaceAccountInfo(uid, AbortSignal.timeout(6_000), process.env.BILIBILI_REVIEW_COOKIE);
        return info?.isOfficialAi === true;
      },
      reviewWithLlm: llmEnabled ? (comment, category) => reviewComment(comment, category) : undefined,
    }).finally(() => reviewInFlight.delete(inFlightKey));
    reviewInFlight.set(inFlightKey, job);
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
  if (!checkRateLimit(`comment:official:install:${reporterId}`, { max: 10, windowMs: 60_000 })) {
    return apiError(res, 429, '官方标识上报过于频繁');
  }

  let job = officialInFlight.get(report.uid);
  if (!job) {
    if (officialInFlight.size >= MAX_CONCURRENT) return apiError(res, 429, '复核繁忙，请稍后重试');
    job = evaluateOfficialAiAccountReport({
      store: lmdbStore,
      uid: report.uid,
      verifySpaceAccount: (uid) => fetchBilibiliSpaceAccountInfo(
        uid,
        AbortSignal.timeout(6_000),
        process.env.BILIBILI_REVIEW_COOKIE,
      ),
    }).finally(() => officialInFlight.delete(report.uid));
    officialInFlight.set(report.uid, job);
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
  if (!checkRateLimit(`comment:social:${platform}:install:${reporterId}`, { max: 10, windowMs: 60_000 })) {
    return apiError(res, 429, '举报过于频繁');
  }

  const digest = await sha256Hex(report.text);
  const verdictKey = `${report.category}:${report.contentId}:${report.commentId ?? 'none'}:${report.authorId}:${digest}`;
  const inFlightKey = `social:${platform}:${verdictKey}:${reporterId}`;

  let job = reviewInFlight.get(inFlightKey);
  if (!job) {
    if (reviewInFlight.size >= MAX_CONCURRENT) return apiError(res, 429, '复核繁忙，请稍后重试');
    const llmEnabled = isLlmReviewConfigured(getEnvReviewModelConfig());
    const store = createSocialCommentLmdbStore(platform);
    job = evaluateSocialCommentReview({
      store,
      report,
      reporterId,
      verdictKey,
      reviewWithLlm: llmEnabled ? (item) => reviewSocialComment(item) : undefined,
    }).finally(() => reviewInFlight.delete(inFlightKey));
    reviewInFlight.set(inFlightKey, job);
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
  if (!checkRateLimit(`profile:${report.platform}:install:${reporterId}`, { max: 10, windowMs: 60_000 })) {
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
    if (reviewInFlight.size >= MAX_CONCURRENT) return apiError(res, 429, '复核繁忙，请稍后重试');
    const llmEnabled = isLlmReviewConfigured(getEnvReviewModelConfig());
    const store = report.platform === 'bilibili'
      ? lmdbStore
      : createSocialCommentLmdbStore(report.platform);
    job = evaluateProfileReview({
      store,
      report,
      reporterId,
      verdictKey,
      fetchBilibiliSpaceAccount: report.platform === 'bilibili'
        ? (uid) => fetchBilibiliSpaceAccountInfo(uid, AbortSignal.timeout(6_000), process.env.BILIBILI_REVIEW_COOKIE)
        : undefined,
      reviewWithLlm: llmEnabled ? (item) => reviewProfile(item) : undefined,
    }).finally(() => reviewInFlight.delete(inFlightKey));
    reviewInFlight.set(inFlightKey, job);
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
