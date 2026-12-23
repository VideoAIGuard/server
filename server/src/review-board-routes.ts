/**
 * 审核展示看板与 Admin 运维管理路由（挂载于 /reviews，独立于扩展 /api 签名中间件）：
 *
 * 公开只读版（面向好奇用户，零操作、零敏感信息）：
 *   GET  /reviews                          公开展示看板页面（含趋势曲线、共享池数据量、账号列表）
 *   GET  /reviews/api/public/snapshot      公开只读脱敏快照
 *   GET  /reviews/api/public/stream        公开只读 SSE 实时流
 *
 * 管理员版本（/reviews/admin，现代 HttpOnly Cookie Session 权限控制）：
 *   GET  /reviews/admin                    Admin 管理后台页面（内置登录页与四大管理视图）
 *   POST /reviews/admin/api/login          密码登录并签发 HttpOnly 会话 Cookie
 *   POST /reviews/admin/api/logout         退出登录并吊销服务端会话
 *   GET  /reviews/admin/api/me             查询当前登录态
 *   GET  /reviews/admin/api/snapshot       全量管理员审核快照
 *   GET  /reviews/admin/api/stream         管理员 SSE 实时流
 *   POST /reviews/admin/api/accounts/approve 人工确认立即入共享池
 *   POST /reviews/admin/api/accounts/remove  人工移出共享池并清空举报计数
 *   GET  /reviews/admin/api/ops            服务器运行态、LMDB 库存与运维日志
 *   POST /reviews/admin/api/ops/test-llm   实测当前生效的大模型接口连通性
 *   GET  /reviews/admin/api/config         多层环境变量配置视图（default / .env / LMDB 覆写）
 *   PUT  /reviews/admin/api/config/:key    更新 Layer 3 运行时配置（热生效）
 *   DELETE /reviews/admin/api/config/:key  清除 Layer 3 覆写回退下层配置
 */
import express, { type Request, type Response, type Router } from 'express';
import {
  authenticateAdminRequest,
  clearLoginFailure,
  createAdminSession,
  destroyAdminSession,
  isLoginRateLimited,
  recordLoginFailure,
  verifyAdminPassword,
} from './admin-auth';
import {
  parseCommentCategory,
  parseProfilePlatform,
  type CommentBlockCategory,
  type ProfileReviewPlatform,
} from './comment-review-core';
import { testReviewModelConnectivity } from './comment-review-model';
import { manualApproveSharedComment, manualRemoveSharedComment } from './db';
import { adjustSseClientCount, buildOpsSnapshot, pushOpsLog } from './ops-metrics';
import {
  buildPublicReviewBoardSnapshot,
  buildReviewBoardSnapshot,
  recordManualReviewAction,
  subscribeReviewAudit,
} from './review-audit';
import { renderAdminBoardHtml, renderPublicBoardHtml } from './review-board-page';
import {
  clearRuntimeConfigItem,
  getConfiguredAdminPassword,
  isPublicBoardEnabled,
  listLayeredConfigView,
  updateRuntimeConfigItem,
} from './runtime-config';

const HEARTBEAT_MS = 20_000;
const MAX_PUBLIC_SSE = 80;
let activePublicSse = 0;

function parseAuthorIdForPlatform(platform: ProfileReviewPlatform, raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (platform === 'bilibili') return /^[1-9]\d{0,19}$/.test(trimmed) ? trimmed : null;
  return /^[\w-]{4,128}$/.test(trimmed) ? trimmed : null;
}

function requireHttpsInProd(req: Request, res: Response, next: express.NextFunction): void {
  if (process.env.NODE_ENV === 'production' && !req.secure) {
    res.status(426).json({ success: false, error: '看板接口需要 HTTPS 访问' });
    return;
  }
  next();
}

function requireAdminAuth(req: Request, res: Response, next: express.NextFunction): void {
  if (process.env.NODE_ENV === 'production' && !req.secure) {
    res.status(426).json({ success: false, error: '管理后台需要 HTTPS 访问' });
    return;
  }
  if (!getConfiguredAdminPassword()) {
    res.status(503).json({ success: false, error: '服务端未在 .env 中配置 ADMIN_PASSWORD，管理后台未启用' });
    return;
  }
  const auth = authenticateAdminRequest(req);
  if (!auth.authenticated) {
    res.status(401).json({ success: false, error: '请先登录管理员账号' });
    return;
  }
  next();
}

function requirePublicEnabled(req: Request, res: Response, next: express.NextFunction): void {
  if (!isPublicBoardEnabled()) {
    res.status(503).json({ success: false, error: '公开数据看板当前已由管理员暂停开放' });
    return;
  }
  next();
}

export function createReviewBoardRouter(): Router {
  const router = express.Router();
  const jsonBody = express.json({ limit: '16kb' });

  // ==================== 公开只读版本 (/reviews) ====================
  router.get('/', (req, res) => {
    if (process.env.NODE_ENV === 'production' && !req.secure) {
      res.status(426).send('请通过 HTTPS 访问');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (!isPublicBoardEnabled()) {
      res.status(503).send('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>VideoAIGuard 数据看板</title><link rel="icon" type="image/png" href="/favicon.png"></head><body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#f6f7fb;color:#555;"><div style="text-align:center;"><h2>公开数据看板当前暂未开放</h2><p>管理员已在后台临时关闭公开展示，请稍后再试。</p></div></body></html>');
      return;
    }
    res.send(renderPublicBoardHtml());
  });

  router.get('/api/public/snapshot', requireHttpsInProd, requirePublicEnabled, (req, res) => {
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 200) : 100;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: buildPublicReviewBoardSnapshot(limit) });
  });

  router.get('/api/public/stream', requireHttpsInProd, requirePublicEnabled, (req, res) => {
    if (activePublicSse >= MAX_PUBLIC_SSE) {
      res.status(503).json({ success: false, error: '公开实时连接数已满，请稍后刷新' });
      return;
    }
    activePublicSse += 1;
    adjustSseClientCount('public', 1);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('snapshot', buildPublicReviewBoardSnapshot(100));

    const unsubscribe = subscribeReviewAudit(() => {
      sendEvent('update', { snapshot: buildPublicReviewBoardSnapshot(100) });
    });

    const heartbeat = setInterval(() => {
      if (res.writableEnded) return;
      res.write(`: ping ${Date.now()}\n\n`);
    }, HEARTBEAT_MS);

    let closed = false;
    req.on('close', () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      activePublicSse = Math.max(0, activePublicSse - 1);
      adjustSseClientCount('public', -1);
      res.end();
    });
  });

  // ==================== 管理员版本 (/reviews/admin) ====================
  router.get(['/admin', '/admin/'], (req, res) => {
    if (process.env.NODE_ENV === 'production' && !req.secure) {
      res.status(426).send('管理后台需要 HTTPS 访问');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.send(renderAdminBoardHtml());
  });

  router.post('/admin/api/login', requireHttpsInProd, jsonBody, (req, res) => {
    if (!getConfiguredAdminPassword()) {
      res.status(503).json({ success: false, error: '服务端未在 .env 中配置 ADMIN_PASSWORD' });
      return;
    }
    const ip = req.ip || 'unknown';
    if (isLoginRateLimited(ip)) {
      res.status(429).json({ success: false, error: '密码错误次数过多，请 15 分钟后再试' });
      return;
    }
    const password = typeof (req.body as Record<string, unknown>)?.password === 'string'
      ? String((req.body as Record<string, unknown>).password)
      : '';
    if (!verifyAdminPassword(password)) {
      recordLoginFailure(ip);
      pushOpsLog('warn', 'admin:auth', `来自 ${ip} 的管理员登录失败`);
      res.status(401).json({ success: false, error: '管理员密码不正确' });
      return;
    }
    clearLoginFailure(ip);
    const { expiresAt } = createAdminSession(res, ip);
    pushOpsLog('info', 'admin:auth', `管理员已登录（来源 ${ip}）`);
    res.json({ success: true, data: { authenticated: true, expiresAt } });
  });

  router.post('/admin/api/logout', requireHttpsInProd, (req, res) => {
    destroyAdminSession(req, res);
    pushOpsLog('info', 'admin:auth', '管理员已退出登录');
    res.json({ success: true });
  });

  router.get('/admin/api/me', requireHttpsInProd, (req, res) => {
    const configured = Boolean(getConfiguredAdminPassword());
    const auth = authenticateAdminRequest(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      success: true,
      data: {
        configured,
        authenticated: auth.authenticated,
        expiresAt: auth.authenticated ? auth.expiresAt : undefined,
      },
    });
  });

  router.get('/admin/api/snapshot', requireAdminAuth, (req, res) => {
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 500) : 200;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: buildReviewBoardSnapshot(limit) });
  });

  router.post('/admin/api/accounts/approve', requireAdminAuth, jsonBody, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const platform = parseProfilePlatform(body.platform);
    const authorId = platform ? parseAuthorIdForPlatform(platform, body.authorId) : null;
    const category: CommentBlockCategory = body.category === undefined
      ? 'ai'
      : (parseCommentCategory(body.category) ?? 'ai');
    if (!platform || !authorId || (body.category !== undefined && parseCommentCategory(body.category) === null)) {
      res.status(400).json({ success: false, error: '需要合法的平台（bilibili/douyin/xiaohongshu）、账号 ID 与分类' });
      return;
    }
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 120) : undefined;
    manualApproveSharedComment(platform, authorId, category);
    recordManualReviewAction({ platform, authorId, action: 'approve', category, note });
    pushOpsLog('info', 'admin:manual', `人工入池 ${platform}:${authorId} (${category})`);
    res.json({
      success: true,
      data: {
        platform,
        authorId,
        category,
        shared: true,
        snapshot: buildReviewBoardSnapshot(200),
      },
    });
  });

  router.post('/admin/api/accounts/remove', requireAdminAuth, jsonBody, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const platform = parseProfilePlatform(body.platform);
    const authorId = platform ? parseAuthorIdForPlatform(platform, body.authorId) : null;
    if (!platform || !authorId) {
      res.status(400).json({ success: false, error: '需要合法的平台（bilibili/douyin/xiaohongshu）与账号 ID' });
      return;
    }
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 120) : undefined;
    const category: CommentBlockCategory = parseCommentCategory(body.category) ?? 'ai';
    const { removed } = manualRemoveSharedComment(platform, authorId);
    recordManualReviewAction({ platform, authorId, action: 'remove', category, note });
    pushOpsLog('info', 'admin:manual', `人工移出共享池 ${platform}:${authorId}`);
    res.json({
      success: true,
      data: {
        platform,
        authorId,
        removed,
        shared: false,
        snapshot: buildReviewBoardSnapshot(200),
      },
    });
  });

  router.post('/admin/api/accounts/dismiss', requireAdminAuth, jsonBody, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const platform = parseProfilePlatform(body.platform);
    const authorId = platform ? parseAuthorIdForPlatform(platform, body.authorId) : null;
    if (!platform || !authorId) {
      res.status(400).json({ success: false, error: '需要合法的平台（bilibili/douyin/xiaohongshu）与账号 ID' });
      return;
    }
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 120) : undefined;
    const category: CommentBlockCategory = parseCommentCategory(body.category) ?? 'ai';
    manualRemoveSharedComment(platform, authorId);
    recordManualReviewAction({ platform, authorId, action: 'dismiss', category, note });
    pushOpsLog('info', 'admin:manual', `人工排除待审核账号 ${platform}:${authorId}`);
    res.json({
      success: true,
      data: {
        platform,
        authorId,
        dismissed: true,
        shared: false,
        snapshot: buildReviewBoardSnapshot(200),
      },
    });
  });

  // 运维状态监控与大模型实测探活
  router.get('/admin/api/ops', requireAdminAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: buildOpsSnapshot() });
  });

  router.post('/admin/api/ops/test-llm', requireAdminAuth, async (_req, res) => {
    const result = await testReviewModelConnectivity();
    pushOpsLog(
      result.ok ? 'info' : 'warn',
      'ops:llm-ping',
      result.ok
        ? `大模型连通性探测通过（${result.model} · ${result.latencyMs}ms）`
        : `大模型连通性探测失败：${result.error || '未知错误'}`,
    );
    res.json({ success: true, data: result });
  });

  // 多层环境变量图形化配置接口（Layer 1 默认值 -> Layer 2 .env -> Layer 3 LMDB 运行时热覆写）
  router.get('/admin/api/config', requireAdminAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: { items: listLayeredConfigView() } });
  });

  router.put('/admin/api/config/:key', requireAdminAuth, jsonBody, (req, res) => {
    const key = String(req.params.key || '').trim();
    const rawValue = (req.body as Record<string, unknown>)?.value;
    const updated = updateRuntimeConfigItem(key, rawValue);
    if (!updated.ok) {
      res.status(400).json({ success: false, error: updated.error });
      return;
    }
    pushOpsLog('info', 'admin:config', `已更新运行时配置覆写：${key}`);
    res.json({ success: true, data: { key, items: listLayeredConfigView() } });
  });

  router.delete('/admin/api/config/:key', requireAdminAuth, (req, res) => {
    const key = String(req.params.key || '').trim();
    const cleared = clearRuntimeConfigItem(key);
    if (!cleared.ok) {
      res.status(400).json({ success: false, error: cleared.error });
      return;
    }
    pushOpsLog('info', 'admin:config', `已清除运行时配置覆写（回退 .env / 默认值）：${key}`);
    res.json({ success: true, data: { key, existed: cleared.existed, items: listLayeredConfigView() } });
  });

  router.get('/admin/api/stream', requireAdminAuth, (req, res) => {
    adjustSseClientCount('admin', 1);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('snapshot', buildReviewBoardSnapshot(200));

    const unsubscribe = subscribeReviewAudit((record) => {
      sendEvent('update', {
        record,
        snapshot: buildReviewBoardSnapshot(200),
      });
    });

    const heartbeat = setInterval(() => {
      if (res.writableEnded) return;
      res.write(`: ping ${Date.now()}\n\n`);
    }, HEARTBEAT_MS);

    let closed = false;
    req.on('close', () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      adjustSseClientCount('admin', -1);
      res.end();
    });
  });

  return router;
}
