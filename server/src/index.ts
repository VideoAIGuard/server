/**
 * VideoAIGuard 自建缓存服务：提供共享缓存及人工文案标注。
 * 扩展的所有共享请求从这里鉴权并直接读写本地 LMDB。
 *
 * 路由：
 *   GET  /api/cache/:bvid    - 查询广告缓存（仅返回 accurate 记录）
 *   POST /api/cache          - 保存/更新广告缓存
 *   GET  /api/ai-script/:bvid - 查询 AI 感评分
 *   POST /api/ai-script       - 保存/更新 AI 感评分
 *   POST /api/ai-script-label - 保存/覆盖人工文案标注
 *   POST /api/batch           - 批量查询（首页卡片标注）
 *   GET  /health             - 健康检查（部署探活与客户端测试用）
 *   GET  /                   - 兼容旧探活路径
 */

import express from 'express';
import { AI_SCRIPT_KV_PREFIX, kvGet, kvPut, initDb, listSharedAiCommentEntries, listSharedSocialCommentEntries } from './db';
import { apiError, enrollment, protectedApi } from './api-access';
import { postCommentReview, postOfficialAiAccountReview, postProfileReview, postSocialCommentReview } from './comment-review';
import { BRAND_ICON_PNG } from './brand-icon';
import { createReviewBoardRouter } from './review-board-routes';
import { parseSocialPlatform } from './comment-review-core';
import {
  buildIgnoredOldClientResponse,
  extractWriteClientVersion,
  isWriteApiRequest,
  isWriteClientVersionAllowed,
} from './client-version';
import { getEffectiveMinWriteClientVersion } from './runtime-config';
import { maybeCleanupRateLimit, checkRateLimit, RATE_LIMITS } from './rateLimit';
import { AI_SCRIPT_LABEL_PREFIX, isValidCid, mergePartCache, parseAdPartCache, PartCache, readLabelCache, selectVideoRecord, serializeAdPartCache } from './part-cache';
import {
  AdRecord,
  AiScriptRecord,
  DATA_VERSION,
  MAX_BATCH_BVIDS,
  isValidBvid,
  validateAiScriptBody,
  validateSaveBody,
} from './validate';

const app = express();
const PORT = Number(process.env.PORT) || 8787;
const BIND_ADDRESS = process.env.CACHE_BIND_ADDRESS || undefined;

/** 解析 CACHE_TRUST_PROXY 环境变量，兼容网段列表（如 loopback, uniquelocal）、反代跳数（如 1）与布尔值。 */
function parseTrustProxy(raw?: string): string | number | boolean | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

// 只信任运维明确配置的反代地址。反代必须覆盖客户端提交的代理头。
const trustProxy = parseTrustProxy(process.env.CACHE_TRUST_PROXY);
if (trustProxy !== undefined) app.set('trust proxy', trustProxy);
app.disable('x-powered-by');
app.use(['/auth', '/api'], (req, res, next) => {
  if (process.env.NODE_ENV === 'production' && !req.secure) return apiError(res, 426, '共享服务需要 HTTPS');
  next();
});
app.use('/auth', enrollment);
app.use('/api', protectedApi);
// 写入请求最小客户端版本门禁：低于最小版本时静默返回 200，不入库也不触发后续复核
app.use('/api', (req, res, next) => {
  const fullPath = req.originalUrl.split('?', 1)[0] || `/api${req.path}`;
  if (!isWriteApiRequest(req.method, fullPath)) return next();
  const minVersion = getEffectiveMinWriteClientVersion();
  const version = extractWriteClientVersion(
    (name) => req.header(name),
    req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null,
  );
  if (!isWriteClientVersionAllowed(version, minVersion)) {
    res.json(buildIgnoredOldClientResponse(minVersion));
    return;
  }
  next();
});
app.get('/api/session', (_req, res) => {
  res.json({ success: true });
});

function errorResponse(res: express.Response, message: string, status = 400): void {
  res.status(status).json({ success: false, error: message });
}

// 站点图标（供浏览器标签页 favicon 与看板左上角品牌徽标复用）
app.get(['/favicon.ico', '/favicon.png'], (_req, res) => {
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(BRAND_ICON_PNG);
});

// 健康检查（/health 为标准探活路径，保留 / 兼容）
app.get(['/', '/health'], (_req, res) => {
  res.json({ success: true, data: { service: 'videoaiguard-server', version: DATA_VERSION } });
});

// 公开只读看板（/reviews）与 Admin 运维控制台（/reviews/admin，使用 ADMIN_PASSWORD 登录）
app.use('/reviews', createReviewBoardRouter());

// GET /api/cache/:bvid
app.get('/api/cache/:bvid', (req, res) => {
  maybeCleanupRateLimit();
  const { bvid } = req.params;
  if (!isValidBvid(bvid)) {
    return errorResponse(res, '无效的 BV 号格式', 400);
  }
  if (!checkRateLimit(`get:${req.ip}`, RATE_LIMITS.getCache)) {
    return errorResponse(res, '请求过于频繁', 429);
  }

  const value = kvGet(bvid);
  if (!value) {
    return res.json({ success: true, data: null, exists: false });
  }
  try {
    const cache = parseAdPartCache<AdRecord>(value, bvid);
    const record = selectVideoRecord(cache);
    const data = record?.accuracy === 'accurate' ? record : null;
    return res.json({ success: true, data, exists: data !== null, parts: req.query.parts === '1' ? cache.parts : undefined });
  } catch {
    return errorResponse(res, '缓存数据格式错误', 500);
  }
});

// POST /api/cache：与 Worker 一致，已有记录合并覆盖
app.post(['/api/cache', '/api/cache/part'], (req, res) => {
  maybeCleanupRateLimit();
  if (!checkRateLimit(`save:${req.ip}`, RATE_LIMITS.saveCache)) {
    return errorResponse(res, '请求过于频繁', 429);
  }

  const cid: unknown = req.path.endsWith('/part') ? req.body?.cid : undefined;
  const validated = validateSaveBody(req.body ?? {});
  if (!validated || (req.path.endsWith('/part') && !isValidCid(cid))) {
    return errorResponse(res, '数据格式非法或字段超限', 400);
  }

  const existingValue = kvGet(validated.bvid);
  const cache = mergePartCache<AdRecord>(
    parseAdPartCache<AdRecord>(existingValue, validated.bvid),
    { ...validated, version: DATA_VERSION },
    isValidCid(cid) ? cid : undefined,
    req.body.page === 1,
  );
  kvPut(validated.bvid, serializeAdPartCache(cache));
  res.json({ success: true, data: { bvid: validated.bvid, cid, accuracy: validated.accuracy } });
});

// GET /api/ai-script/:bvid
app.get('/api/ai-script/:bvid', (req, res) => {
  maybeCleanupRateLimit();
  const { bvid } = req.params;
  if (!isValidBvid(bvid)) {
    return errorResponse(res, '无效的 BV 号格式', 400);
  }
  if (!checkRateLimit(`ai:get:${req.ip}`, RATE_LIMITS.getAiScript)) {
    return errorResponse(res, '请求过于频繁', 429);
  }

  try {
    const value = kvGet(AI_SCRIPT_KV_PREFIX + bvid);
    const cache: PartCache<AiScriptRecord> = value === null ? {} : JSON.parse(value);
    const labels = readLabelCache(kvGet(AI_SCRIPT_LABEL_PREFIX + bvid));
    const data = selectVideoRecord(cache);
    const includeParts = req.query.parts === '1';
    return res.json({
      success: true, data, exists: data !== null, aiScriptLabel: labels.isAiScript,
      parts: includeParts ? cache.parts : undefined,
      aiScriptLabelParts: includeParts ? labels.parts : undefined,
    });
  } catch {
    return errorResponse(res, '缓存数据格式错误', 500);
  }
});

// POST /api/ai-script：旧客户端写整条，新客户端更新当前分 P。
app.post(['/api/ai-script', '/api/ai-script/part'], (req, res) => {
  maybeCleanupRateLimit();
  if (!checkRateLimit(`ai:save:${req.ip}`, RATE_LIMITS.saveAiScript)) {
    return errorResponse(res, '请求过于频繁', 429);
  }

  const cid: unknown = req.path.endsWith('/part') ? req.body?.cid : undefined;
  const validated = validateAiScriptBody(req.body ?? {});
  if (!validated || (req.path.endsWith('/part') && !isValidCid(cid))) {
    return errorResponse(res, '数据格式非法或字段超限', 400);
  }

  const key = AI_SCRIPT_KV_PREFIX + validated.bvid;
  const value = kvGet(key);
  const cache = mergePartCache<AiScriptRecord>(
    value === null ? {} : JSON.parse(value),
    { ...validated, version: DATA_VERSION },
    isValidCid(cid) ? cid : undefined,
    req.body.page === 1,
  );
  kvPut(key, JSON.stringify(cache));
  res.json({ success: true, data: { bvid: validated.bvid, cid } });
});

// 每个分 P 只保留最后一次成功写入的人工标注。
app.post(['/api/ai-script-label', '/api/ai-script-label/part'], (req, res) => {
  maybeCleanupRateLimit();
  if (!checkRateLimit(`ai:label:${req.ip}`, RATE_LIMITS.saveAiScript)) {
    return errorResponse(res, '请求过于频繁', 429);
  }

  const { bvid, isAiScript, page } = req.body ?? {};
  const cid: unknown = req.path.endsWith('/part') ? req.body?.cid : undefined;
  if (!isValidBvid(bvid) || typeof isAiScript !== 'boolean' || (req.path.endsWith('/part') && !isValidCid(cid))) {
    return errorResponse(res, '标注数据格式错误', 400);
  }

  const key = AI_SCRIPT_LABEL_PREFIX + bvid;
  const cache = mergePartCache(readLabelCache(kvGet(key)), { isAiScript }, isValidCid(cid) ? cid : undefined, page === 1);
  kvPut(key, JSON.stringify(cache.parts ? cache : isAiScript));
  res.json({ success: true, data: { bvid, cid, isAiScript } });
});

// 客户端下载已发布的共享名单（同时返回 uids 兼容旧版客户端与带分类的 entries）。
app.get('/api/ai-comment-blocklist', (req, res) => {
  maybeCleanupRateLimit();
  if (!checkRateLimit(`ai-comment:get:${req.ip}`, RATE_LIMITS.getAiCommentBlocklist)) {
    return errorResponse(res, '请求过于频繁', 429);
  }
  const entries = listSharedAiCommentEntries();
  res.json({ success: true, data: { uids: entries.map(entry => entry.uid), entries } });
});

app.post('/api/ai-comment-blocklist', async (req, res) => {
  maybeCleanupRateLimit();
  if (!checkRateLimit(`ai-comment:save:${req.ip}`, RATE_LIMITS.saveAiCommentBlocklist)) {
    return errorResponse(res, '请求过于频繁', 429);
  }
  await postCommentReview(req, res);
});

app.post('/api/ai-comment-blocklist/official', async (req, res) => {
  maybeCleanupRateLimit();
  if (!checkRateLimit(`ai-comment:official:${req.ip}`, RATE_LIMITS.saveOfficialAiAccount)) {
    return errorResponse(res, '请求过于频繁', 429);
  }
  await postOfficialAiAccountReview(req, res);
});

app.post('/api/ai-comment-blocklist/profile', async (req, res) => {
  maybeCleanupRateLimit();
  if (!checkRateLimit(`ai-comment:profile:${req.ip}`, RATE_LIMITS.saveProfileBlocklist)) {
    return errorResponse(res, '请求过于频繁', 429);
  }
  await postProfileReview(req, res);
});

// 抖音 / 小红书独立共享评论名单读取与双通道提交
app.get(['/api/ai-comment-blocklist/douyin', '/api/ai-comment-blocklist/xiaohongshu'], (req, res) => {
  maybeCleanupRateLimit();
  const platform = parseSocialPlatform(req.path.split('/').pop());
  if (!platform) return errorResponse(res, '不支持的平台', 404);
  if (!checkRateLimit(`ai-comment:social:get:${platform}:${req.ip}`, RATE_LIMITS.getAiCommentBlocklist)) {
    return errorResponse(res, '请求过于频繁', 429);
  }
  const entries = listSharedSocialCommentEntries(platform);
  const authors = entries.map(entry => entry.uid);
  res.json({
    success: true,
    data: {
      platform,
      authors,
      uids: authors,
      entries: entries.map(entry => ({ uid: entry.uid, authorId: entry.uid, category: entry.category })),
    },
  });
});

app.post(['/api/ai-comment-blocklist/douyin', '/api/ai-comment-blocklist/xiaohongshu'], async (req, res) => {
  maybeCleanupRateLimit();
  const platform = parseSocialPlatform(req.path.split('/').pop());
  if (!platform) return errorResponse(res, '不支持的平台', 404);
  if (!checkRateLimit(`ai-comment:social:save:${platform}:${req.ip}`, RATE_LIMITS.saveAiCommentBlocklist)) {
    return errorResponse(res, '请求过于频繁', 429);
  }
  await postSocialCommentReview(platform, req, res);
});

// POST /api/batch：批量查询广告与 AI 感评分（首页卡片标注用）
app.post('/api/batch', (req, res) => {
  maybeCleanupRateLimit();
  if (!checkRateLimit(`batch:${req.ip}`, RATE_LIMITS.getBatch)) {
    return errorResponse(res, '请求过于频繁', 429);
  }

  const rawBvids = (req.body as Record<string, unknown>)?.bvids;
  if (!Array.isArray(rawBvids) || rawBvids.length === 0 || rawBvids.length > MAX_BATCH_BVIDS) {
    return errorResponse(res, `bvids 必须是 1~${MAX_BATCH_BVIDS} 个 BV 号数组`, 400);
  }

  const bvids = [...new Set(rawBvids)] as string[];
  if (bvids.some((bvid) => !isValidBvid(bvid))) {
    return errorResponse(res, '包含非法的 BV 号', 400);
  }

  const data: Record<string, { ad: AdRecord | null; aiScript: AiScriptRecord | null; aiScriptLabel?: boolean }> = {};
  for (const bvid of bvids) {
    let ad: AdRecord | null = null;
    const adValue = kvGet(bvid);
    if (adValue) {
      try {
        const record = selectVideoRecord(parseAdPartCache<AdRecord>(adValue, bvid), true);
        if (record?.accuracy === 'accurate') ad = record;
      } catch {
        // 损坏记录按无数据处理
      }
    }

    let aiScript: AiScriptRecord | null = null;
    const aiValue = kvGet(AI_SCRIPT_KV_PREFIX + bvid);
    if (aiValue) {
      try {
        aiScript = selectVideoRecord(JSON.parse(aiValue) as PartCache<AiScriptRecord>, true);
      } catch {
        // 损坏记录按无数据处理
      }
    }

    const labels = readLabelCache(kvGet(AI_SCRIPT_LABEL_PREFIX + bvid));
    const firstLabel = labels.firstCid ? labels.parts?.[labels.firstCid]?.isAiScript : undefined;
    data[bvid] = { ad, aiScript, aiScriptLabel: firstLabel ?? labels.isAiScript };
  }

  res.json({ success: true, data });
});

// 404 兜底
app.use((_req, res) => {
  errorResponse(res, '未找到接口', 404);
});

app.use((error: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status = error.status && error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 500) console.error('缓存 API 请求处理失败', error);
  apiError(res, status, status === 500 ? '服务器内部错误' : '无效的请求体');
});

// 启动（被 import 时不自动监听，便于测试）
if (require.main === module) {
  initDb();
  app.listen({ port: PORT, host: BIND_ADDRESS }, () => {
    console.log(`【VideoAIGuard】自建缓存服务已启动: http://${BIND_ADDRESS || '0.0.0.0'}:${PORT}`);
  });
}

export { app, initDb, parseTrustProxy };
