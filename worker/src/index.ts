/** Cloudflare Worker 公共缓存与 AI 评论双通道复核接口，与 server/ 保持协议功能一致。 */
import { AI_SCRIPT_LABEL_PREFIX, isValidCid, mergePartCache, parseAdPartCache, type PartCache, readLabelCache, selectVideoRecord, serializeAdPartCache } from '../../server/src/part-cache';
import {
  type AdRecord, type AiScriptRecord, DATA_VERSION, isValidBvid,
  MAX_BATCH_BVIDS, MAX_BODY_SIZE, validateAiScriptBody, validateSaveBody,
} from '../../server/src/validate';
import {
  evaluateDualChannelReview,
  evaluateOfficialAiAccountReport,
  evaluateProfileReview,
  evaluateSocialCommentReview,
  fetchBilibiliSpaceAccountInfo,
  isLlmReviewConfigured,
  parseCommentReport,
  parseOfficialAiAccountReport,
  parseProfileReport,
  parseSocialCommentReport,
  parseSocialPlatform,
  parseStoredCommentCategory,
  reviewCommentWithFetch,
  reviewProfileWithFetch,
  reviewSocialCommentWithFetch,
  sha256Hex,
  type CommentBlockCategory,
  type CommentReviewStore,
  type SharedCommentEntry,
  type SocialCommentPlatform,
} from '../../server/src/comment-review-core';
import {
  buildIgnoredOldClientResponse,
  DEFAULT_MIN_WRITE_CLIENT_VERSION,
  extractWriteClientVersion,
  isWriteApiRequest,
  isWriteClientVersionAllowed,
} from '../../server/src/client-version';

export interface Env {
  VIDEO_AD_GUARD_KV: KVNamespace;
  MINIMAX_BASE_URL?: string;
  MINIMAX_API_KEY?: string;
  MINIMAX_MODEL?: string;
  COMMENT_REVIEW_EFFORT?: string;
  BILIBILI_REVIEW_COOKIE?: string;
  MIN_WRITE_CLIENT_VERSION?: string;
}

const AI_SCRIPT_KV_PREFIX = 'ai:';
const AI_COMMENT_SHARED_PREFIX = 'comment-ai-reviewed:';
const AI_COMMENT_VERDICT_PREFIX = 'comment-ai-verdict:';
const AI_COMMENT_REPORTERS_PREFIX = 'comment-ai-reporters:';
const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Client-Version, X-VAG-Client, X-VAG-Client-Version, X-VAG-Install, X-VAG-Time, X-VAG-Nonce, X-VAG-Signature',
};

export function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS_HEADERS, ...extraHeaders },
  });
}

export function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ success: false, error: message }, status);
}

/** 基于 Cloudflare KV 构造评论复核存储适配器（通过 metadata 记录分类，免额外读配额）。 */
export function createKvCommentStore(kv: KVNamespace): CommentReviewStore {
  return {
    async isShared(uid: string): Promise<boolean> {
      return (await kv.get(AI_COMMENT_SHARED_PREFIX + uid)) !== null;
    },
    async publishUid(uid: string, source: string, category: CommentBlockCategory = 'ai'): Promise<void> {
      await kv.put(AI_COMMENT_SHARED_PREFIX + uid, source, { metadata: { category } });
    },
    async recordReporter(
      uid: string,
      reporterId: string,
      threshold: number,
      category: CommentBlockCategory = 'ai',
    ): Promise<{ reporters: number; published: boolean }> {
      const key = AI_COMMENT_REPORTERS_PREFIX + uid;
      const raw = await kv.get(key);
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
        await kv.put(key, JSON.stringify(list));
      }
      const published = list.length >= threshold;
      if (published && (await kv.get(AI_COMMENT_SHARED_PREFIX + uid)) === null) {
        await kv.put(AI_COMMENT_SHARED_PREFIX + uid, `quorum:${category}`, { metadata: { category } });
      }
      return { reporters: list.length, published };
    },
    async readVerdict(key: string): Promise<boolean | undefined> {
      const value = await kv.get(AI_COMMENT_VERDICT_PREFIX + key);
      return value === null ? undefined : value === '1';
    },
    async saveVerdict(
      key: string,
      uid: string,
      approved: boolean,
      category: CommentBlockCategory = 'ai',
    ): Promise<void> {
      await kv.put(AI_COMMENT_VERDICT_PREFIX + key, approved ? '1' : '0');
      if (approved) {
        await kv.put(AI_COMMENT_SHARED_PREFIX + uid, `llm:${category}`, { metadata: { category } });
      }
    },
  };
}

/** 分页枚举 KV 中所有已发布的共享屏蔽作者及分类。 */
export async function listKvSharedAiCommentEntries(kv: KVNamespace): Promise<SharedCommentEntry[]> {
  const entries: SharedCommentEntry[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list<{ category?: string }>({ prefix: AI_COMMENT_SHARED_PREFIX, cursor });
    for (const item of page.keys) {
      entries.push({
        uid: item.name.slice(AI_COMMENT_SHARED_PREFIX.length),
        category: parseStoredCommentCategory(item.metadata?.category),
      });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return entries;
}

/** 分页枚举 KV 中所有已发布的共享 AI 评论作者 UID。 */
export async function listKvSharedAiCommentUids(kv: KVNamespace): Promise<string[]> {
  return (await listKvSharedAiCommentEntries(kv)).map(entry => entry.uid);
}

/** 按社交平台构造独立前缀的 KV 评论复核存储（与 B 站隔离）。 */
export function createKvSocialCommentStore(kv: KVNamespace, platform: SocialCommentPlatform): CommentReviewStore {
  const sharedPrefix = `social-comment-reviewed:${platform}:`;
  const verdictPrefix = `social-comment-verdict:${platform}:`;
  const reportersPrefix = `social-comment-reporters:${platform}:`;
  return {
    async isShared(authorId: string): Promise<boolean> {
      return (await kv.get(sharedPrefix + authorId)) !== null;
    },
    async publishUid(authorId: string, source: string, category: CommentBlockCategory = 'ai'): Promise<void> {
      await kv.put(sharedPrefix + authorId, source, { metadata: { category } });
    },
    async recordReporter(
      authorId: string,
      reporterId: string,
      threshold: number,
      category: CommentBlockCategory = 'ai',
    ): Promise<{ reporters: number; published: boolean }> {
      const key = reportersPrefix + authorId;
      const raw = await kv.get(key);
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
        await kv.put(key, JSON.stringify(list));
      }
      const published = list.length >= threshold;
      if (published && (await kv.get(sharedPrefix + authorId)) === null) {
        await kv.put(sharedPrefix + authorId, `quorum:${category}`, { metadata: { category } });
      }
      return { reporters: list.length, published };
    },
    async readVerdict(key: string): Promise<boolean | undefined> {
      const value = await kv.get(verdictPrefix + key);
      return value === null ? undefined : value === '1';
    },
    async saveVerdict(
      key: string,
      authorId: string,
      approved: boolean,
      category: CommentBlockCategory = 'ai',
    ): Promise<void> {
      await kv.put(verdictPrefix + key, approved ? '1' : '0');
      if (approved) {
        await kv.put(sharedPrefix + authorId, `llm:${category}`, { metadata: { category } });
      }
    },
  };
}

/** 分页枚举 KV 中指定社交平台已发布的共享屏蔽作者及分类。 */
export async function listKvSharedSocialCommentEntries(
  kv: KVNamespace,
  platform: SocialCommentPlatform,
): Promise<SharedCommentEntry[]> {
  const prefix = `social-comment-reviewed:${platform}:`;
  const entries: SharedCommentEntry[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list<{ category?: string }>({ prefix, cursor });
    for (const item of page.keys) {
      entries.push({
        uid: item.name.slice(prefix.length),
        category: parseStoredCommentCategory(item.metadata?.category),
      });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return entries;
}

/** 提取独立举报人标识：优先使用扩展安装 UUID，缺失时回退为请求 IP 哈希。 */
async function resolveReporterId(request: Request): Promise<string> {
  const installId = request.headers.get('X-VAG-Install')?.trim();
  if (installId && UUID_PATTERN.test(installId)) return installId;
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';
  return `ip:${await sha256Hex(ip)}`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
    const url = new URL(request.url);

    // GET /health（及 / 兼容）健康检查，与 server/ 保持完全一致
    if (request.method === 'GET' && (url.pathname === '/health' || url.pathname === '/')) {
      return jsonResponse({ success: true, data: { service: 'videoaiguard-server', version: DATA_VERSION } });
    }

    // 兼容扩展签名注册与会话探活
    if (request.method === 'POST' && url.pathname === '/auth/register') {
      return jsonResponse({ success: true });
    }
    if (request.method === 'GET' && url.pathname === '/api/session') {
      return jsonResponse({ success: true });
    }

    // 写入请求最小客户端版本门禁：低于最小版本或缺失版本号时静默返回 200，不入库也不报错；读取接口不限制
    if (isWriteApiRequest(request.method, url.pathname)) {
      const minVersion = env.MIN_WRITE_CLIENT_VERSION?.trim() || DEFAULT_MIN_WRITE_CLIENT_VERSION;
      let clientVersion = extractWriteClientVersion((name) => request.headers.get(name));
      if (!clientVersion) {
        try {
          const parsed = await request.clone().json() as Record<string, unknown>;
          clientVersion = extractWriteClientVersion(() => null, parsed);
        } catch {
          // 非法或空请求体视为无版本号
        }
      }
      if (!isWriteClientVersionAllowed(clientVersion, minVersion)) {
        return jsonResponse(buildIgnoredOldClientResponse(minVersion));
      }
    }

    // GET /api/ai-comment-blocklist
    if (request.method === 'GET' && url.pathname === '/api/ai-comment-blocklist') {
      const entries = await listKvSharedAiCommentEntries(env.VIDEO_AD_GUARD_KV);
      return jsonResponse({ success: true, data: { uids: entries.map(entry => entry.uid), entries } });
    }

    // POST /api/ai-comment-blocklist（与 server/ 一致的白名单保护 + 三分类双通道复核策略）
    if (request.method === 'POST' && url.pathname === '/api/ai-comment-blocklist') {
      let body: Record<string, unknown>;
      try {
        body = await request.json() as Record<string, unknown>;
      } catch {
        return errorResponse('请求体必须是 JSON', 400);
      }
      const report = parseCommentReport(body);
      if (!report) return errorResponse('需要有效的视频编号、评论编号、作者 UID、评论原文与合法分类', 400);

      const reporterId = await resolveReporterId(request);
      const digest = await sha256Hex(report.text);
      const verdictKey = `${report.category}:${report.aid}:${report.replyId}:${report.uid}:${digest}`;
      const modelConfig = {
        baseUrl: env.MINIMAX_BASE_URL,
        apiKey: env.MINIMAX_API_KEY,
        model: env.MINIMAX_MODEL,
        effort: env.COMMENT_REVIEW_EFFORT,
      };
      const llmEnabled = isLlmReviewConfigured(modelConfig);

      try {
        const result = await evaluateDualChannelReview({
          store: createKvCommentStore(env.VIDEO_AD_GUARD_KV),
          report,
          reporterId,
          verdictKey,
          reviewWithLlm: llmEnabled
            ? (comment, category) => reviewCommentWithFetch(comment, modelConfig, category)
            : undefined,
        });
        if (result.status === 'unverified') return errorResponse('B 站未返回匹配的作者和评论原文', 422);
        if (result.status === 'whitelisted') {
          return jsonResponse({
            success: true,
            data: {
              shared: false,
              reason: 'whitelisted',
              whitelistReason: result.whitelistReason,
              category: result.category,
            },
          });
        }
        return jsonResponse({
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
        console.warn('评论复核失败', error instanceof Error ? error.message : '未知错误');
        return errorResponse('评论复核暂不可用', 502);
      }
    }

    // POST /api/ai-comment-blocklist/official（服务端独立复核 B 站官方 AI 账号标识）
    if (request.method === 'POST' && url.pathname === '/api/ai-comment-blocklist/official') {
      let body: { uid?: unknown };
      try {
        body = await request.json() as { uid?: unknown };
      } catch {
        return errorResponse('请求体必须是 JSON', 400);
      }
      const report = parseOfficialAiAccountReport(body);
      if (!report) return errorResponse('需要有效的作者 UID', 400);

      try {
        const result = await evaluateOfficialAiAccountReport({
          store: createKvCommentStore(env.VIDEO_AD_GUARD_KV),
          uid: report.uid,
          verifySpaceAccount: (uid) => fetchBilibiliSpaceAccountInfo(
            uid,
            AbortSignal.timeout(6_000),
            env.BILIBILI_REVIEW_COOKIE,
          ),
        });
        if (result.status === 'whitelisted') {
          return jsonResponse({
            success: true,
            data: {
              shared: false,
              reason: 'whitelisted',
              whitelistReason: result.whitelistReason,
              category: result.category,
            },
          });
        }
        return jsonResponse({
          success: true,
          data: {
            shared: result.shared,
            reason: result.reason,
            category: result.category,
          },
        });
      } catch (error) {
        console.warn('官方 AI 账号复核失败', error instanceof Error ? error.message : '未知错误');
        return errorResponse('官方 AI 账号复核暂不可用', 502);
      }
    }

    // POST /api/ai-comment-blocklist/profile（三平台个人主页画像双通道复核）
    if (request.method === 'POST' && url.pathname === '/api/ai-comment-blocklist/profile') {
      let body: Record<string, unknown>;
      try {
        body = await request.json() as Record<string, unknown>;
      } catch {
        return errorResponse('请求体必须是 JSON', 400);
      }
      const report = parseProfileReport(body);
      if (!report) return errorResponse('需要有效的平台、作者标识、分类与主页画像信息', 400);

      const reporterId = await resolveReporterId(request);
      const fingerprint = await sha256Hex(JSON.stringify({
        nickname: report.nickname,
        sign: report.sign,
        recentWorks: report.recentWorks,
      }));
      const verdictKey = `profile:${report.platform}:${report.category}:${report.authorId}:${fingerprint}`;
      const modelConfig = {
        baseUrl: env.MINIMAX_BASE_URL,
        apiKey: env.MINIMAX_API_KEY,
        model: env.MINIMAX_MODEL,
        effort: env.COMMENT_REVIEW_EFFORT,
      };
      const llmEnabled = isLlmReviewConfigured(modelConfig);
      const store = report.platform === 'bilibili'
        ? createKvCommentStore(env.VIDEO_AD_GUARD_KV)
        : createKvSocialCommentStore(env.VIDEO_AD_GUARD_KV, report.platform);

      try {
        const result = await evaluateProfileReview({
          store,
          report,
          reporterId,
          verdictKey,
          reviewWithLlm: llmEnabled
            ? (item) => reviewProfileWithFetch(item, modelConfig)
            : undefined,
        });
        if (result.status === 'unverified') return errorResponse('无法获取足够的主页画像信息', 422);
        if (result.status === 'whitelisted') {
          return jsonResponse({
            success: true,
            data: {
              shared: false,
              reason: 'whitelisted',
              whitelistReason: result.whitelistReason,
              category: result.category,
            },
          });
        }
        return jsonResponse({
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
        console.warn(`个人主页(${report.platform})复核失败`, error instanceof Error ? error.message : '未知错误');
        return errorResponse('主页复核暂不可用', 502);
      }
    }

    // GET / POST /api/ai-comment-blocklist/(douyin|xiaohongshu)
    const socialMatch = url.pathname.match(/^\/api\/ai-comment-blocklist\/(douyin|xiaohongshu)$/);
    if (socialMatch) {
      const platform = parseSocialPlatform(socialMatch[1]);
      if (!platform) return errorResponse('不支持的平台', 404);

      if (request.method === 'GET') {
        const entries = await listKvSharedSocialCommentEntries(env.VIDEO_AD_GUARD_KV, platform);
        const authors = entries.map(entry => entry.uid);
        return jsonResponse({
          success: true,
          data: {
            platform,
            authors,
            uids: authors,
            entries: entries.map(entry => ({ uid: entry.uid, authorId: entry.uid, category: entry.category })),
          },
        });
      }

      if (request.method === 'POST') {
        let body: Record<string, unknown>;
        try {
          body = await request.json() as Record<string, unknown>;
        } catch {
          return errorResponse('请求体必须是 JSON', 400);
        }
        const report = parseSocialCommentReport(platform, body);
        if (!report) return errorResponse('需要有效的作品编号、作者标识、评论原文与合法分类', 400);

        const reporterId = await resolveReporterId(request);
        const digest = await sha256Hex(report.text);
        const verdictKey = `${report.category}:${report.contentId}:${report.commentId ?? 'none'}:${report.authorId}:${digest}`;
        const modelConfig = {
          baseUrl: env.MINIMAX_BASE_URL,
          apiKey: env.MINIMAX_API_KEY,
          model: env.MINIMAX_MODEL,
          effort: env.COMMENT_REVIEW_EFFORT,
        };
        const llmEnabled = isLlmReviewConfigured(modelConfig);

        try {
          const result = await evaluateSocialCommentReview({
            store: createKvSocialCommentStore(env.VIDEO_AD_GUARD_KV, platform),
            report,
            reporterId,
            verdictKey,
            reviewWithLlm: llmEnabled
              ? (item) => reviewSocialCommentWithFetch(item, modelConfig)
              : undefined,
          });
          if (result.status === 'whitelisted') {
            return jsonResponse({
              success: true,
              data: {
                shared: false,
                reason: 'whitelisted',
                whitelistReason: result.whitelistReason,
                category: result.category,
              },
            });
          }
          if (result.status === 'unverified') return errorResponse('评论信息无效', 422);
          return jsonResponse({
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
          console.warn(`社交平台(${platform})评论复核失败`, error instanceof Error ? error.message : '未知错误');
          return errorResponse('评论复核暂不可用', 502);
        }
      }
    }

    // GET /api/cache/:bvid
    const cacheMatch = url.pathname.match(/^\/api\/cache\/(?<bvid>.+)$/);
    if (request.method === 'GET' && cacheMatch?.groups?.bvid) {
      const bvid = cacheMatch.groups.bvid;

      if (!isValidBvid(bvid)) {
        return errorResponse('无效的 BV 号格式', 400);
      }

      const value = await env.VIDEO_AD_GUARD_KV.get(bvid);
      if (!value) {
        return jsonResponse({ success: true, data: null, exists: false });
      }

      try {
        const cache = parseAdPartCache<AdRecord>(value, bvid);
        const record = selectVideoRecord(cache);
        const data = record?.accuracy === 'accurate' ? record : null;
        return jsonResponse({
          success: true, data, exists: data !== null,
          parts: url.searchParams.get('parts') === '1' ? cache.parts : undefined,
        });
      } catch {
        return errorResponse('缓存数据格式错误', 500);
      }
    }

    // POST /api/cache
    if (request.method === 'POST' && ['/api/cache', '/api/cache/part'].includes(url.pathname)) {
      const contentLength = request.headers.get('content-length');
      if (contentLength && parseInt(contentLength, 10) > MAX_BODY_SIZE) {
        return errorResponse('请求体过大', 400);
      }

      let body: Record<string, unknown>;
      try {
        body = await request.json() as Record<string, unknown>;
      } catch {
        return errorResponse('请求体必须是 JSON', 400);
      }

      const cid = url.pathname.endsWith('/part') ? body?.cid : undefined;
      const validated = validateSaveBody(body ?? {});
      if (!validated || (url.pathname.endsWith('/part') && !isValidCid(cid))) {
        return errorResponse('数据格式非法或字段超限', 400);
      }

      const existingValue = await env.VIDEO_AD_GUARD_KV.get(validated.bvid);
      const cache = mergePartCache<AdRecord>(
        parseAdPartCache<AdRecord>(existingValue, validated.bvid),
        { ...validated, version: DATA_VERSION },
        isValidCid(cid) ? cid : undefined,
        body.page === 1,
      );
      await env.VIDEO_AD_GUARD_KV.put(
        validated.bvid,
        serializeAdPartCache(cache)
      );

      return jsonResponse({ success: true, data: { bvid: validated.bvid, cid, accuracy: validated.accuracy } });
    }

    // GET /api/ai-script/:bvid
    const aiScriptMatch = url.pathname.match(/^\/api\/ai-script\/(?<bvid>.+)$/);
    if (request.method === 'GET' && aiScriptMatch?.groups?.bvid) {
      const bvid = aiScriptMatch.groups.bvid;

      if (!isValidBvid(bvid)) {
        return errorResponse('无效的 BV 号格式', 400);
      }

      try {
        const [value, labelValue] = await Promise.all([
          env.VIDEO_AD_GUARD_KV.get(AI_SCRIPT_KV_PREFIX + bvid),
          env.VIDEO_AD_GUARD_KV.get(AI_SCRIPT_LABEL_PREFIX + bvid),
        ]);
        const cache: PartCache<AiScriptRecord> = value === null ? {} : JSON.parse(value);
        const labels = readLabelCache(labelValue);
        const data = selectVideoRecord(cache);
        const includeParts = url.searchParams.get('parts') === '1';
        return jsonResponse({
          success: true, data, exists: data !== null, aiScriptLabel: labels.isAiScript,
          parts: includeParts ? cache.parts : undefined,
          aiScriptLabelParts: includeParts ? labels.parts : undefined,
        });
      } catch {
        return errorResponse('缓存数据格式错误', 500);
      }
    }

    // POST /api/ai-script
    if (request.method === 'POST' && [
      '/api/ai-script', '/api/ai-script/part', '/api/ai-script-label', '/api/ai-script-label/part',
    ].includes(url.pathname)) {
      const isLabel = url.pathname.startsWith('/api/ai-script-label');
      const contentLength = request.headers.get('content-length');
      if (contentLength && parseInt(contentLength, 10) > MAX_BODY_SIZE) {
        return errorResponse('请求体过大', 400);
      }

      let body: Record<string, unknown>;
      try {
        body = await request.json() as Record<string, unknown>;
      } catch {
        return errorResponse('请求体必须是 JSON', 400);
      }

      const cid = url.pathname.endsWith('/part') ? body?.cid : undefined;
      if (url.pathname.endsWith('/part') && !isValidCid(cid)) {
        return errorResponse('数据格式非法或字段超限', 400);
      }
      const partCid = isValidCid(cid) ? cid : undefined;
      if (isLabel) {
        const { bvid, isAiScript, page } = body ?? {};
        if (!isValidBvid(bvid) || typeof isAiScript !== 'boolean') {
          return errorResponse('标注数据格式错误', 400);
        }
        const key = AI_SCRIPT_LABEL_PREFIX + bvid;
        const labels = readLabelCache(await env.VIDEO_AD_GUARD_KV.get(key));
        const cache = mergePartCache(labels, { isAiScript }, partCid, page === 1);
        await env.VIDEO_AD_GUARD_KV.put(key, JSON.stringify(cache.parts ? cache : isAiScript));
        return jsonResponse({ success: true, data: { bvid, cid, isAiScript } });
      }

      const validated = validateAiScriptBody(body ?? {});
      if (!validated) return errorResponse('数据格式非法或字段超限', 400);
      const key = AI_SCRIPT_KV_PREFIX + validated.bvid;
      const value = await env.VIDEO_AD_GUARD_KV.get(key);
      const cache = mergePartCache<AiScriptRecord>(
        value === null ? {} : JSON.parse(value),
        { ...validated, version: DATA_VERSION },
        partCid,
        body.page === 1,
      );

      await env.VIDEO_AD_GUARD_KV.put(
        key,
        JSON.stringify(cache)
      );

      return jsonResponse({ success: true, data: { bvid: validated.bvid, cid } });
    }

    // POST /api/batch - 批量查询广告与 AI 文案检测结果（首页卡片标注用）
    if (request.method === 'POST' && url.pathname === '/api/batch') {
      let body: Record<string, unknown>;
      try {
        body = await request.json() as Record<string, unknown>;
      } catch {
        return errorResponse('请求体必须是 JSON', 400);
      }

      const rawBvids = body.bvids;
      if (!Array.isArray(rawBvids) || rawBvids.length === 0 || rawBvids.length > MAX_BATCH_BVIDS) {
        return errorResponse(`bvids 必须是 1~${MAX_BATCH_BVIDS} 个 BV 号数组`, 400);
      }

      // 去重并校验，非法条目直接拒绝
      const bvids = [...new Set(rawBvids as unknown[])] as string[];
      if (bvids.some((bvid) => !isValidBvid(bvid))) {
        return errorResponse('包含非法的 BV 号', 400);
      }

      const data: Record<string, { ad: AdRecord | null; aiScript: AiScriptRecord | null; aiScriptLabel?: boolean }> = {};
      await Promise.all(bvids.map(async (bvid) => {
        const [adValue, aiValue, labelValue] = await Promise.all([
          env.VIDEO_AD_GUARD_KV.get(bvid),
          env.VIDEO_AD_GUARD_KV.get(AI_SCRIPT_KV_PREFIX + bvid),
          env.VIDEO_AD_GUARD_KV.get(AI_SCRIPT_LABEL_PREFIX + bvid),
        ]);

        let ad: AdRecord | null = null;
        if (adValue) {
          try {
            const record = selectVideoRecord(parseAdPartCache<AdRecord>(adValue, bvid), true);
            if (record?.accuracy === 'accurate') ad = record;
          } catch { /* 损坏记录按无数据处理 */ }
        }

        let aiScript: AiScriptRecord | null = null;
        if (aiValue) {
          try {
            aiScript = selectVideoRecord(JSON.parse(aiValue) as PartCache<AiScriptRecord>, true);
          } catch { /* 损坏记录按无数据处理 */ }
        }

        const labels = readLabelCache(labelValue);
        const firstLabel = labels.firstCid ? labels.parts?.[labels.firstCid]?.isAiScript : undefined;
        data[bvid] = { ad, aiScript, aiScriptLabel: firstLabel ?? labels.isAiScript };
      }));

      return jsonResponse({ success: true, data });
    }

    return errorResponse('未找到接口', 404);
  },
};
