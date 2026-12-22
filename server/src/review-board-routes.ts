/**
 * 审核实时监控面板路由（独立于扩展 /api 签名中间件，使用 REVIEW_BOARD_TOKEN 鉴权）：
 * - GET  /reviews                      渲染实时监控单页前端
 * - GET  /reviews/api/snapshot         返回当前全量统计、实时提交流水与按账号聚合进度
 * - GET  /reviews/api/stream           Server-Sent Events (SSE) 实时推送每条提交的阶段变更
 * - POST /reviews/api/accounts/approve 管理员人工确认账号立即入共享池
 * - POST /reviews/api/accounts/remove  管理员人工将已入池账号移出共享池
 */
import { timingSafeEqual } from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import {
  parseCommentCategory,
  parseProfilePlatform,
  type CommentBlockCategory,
  type ProfileReviewPlatform,
} from './comment-review-core';
import { manualApproveSharedComment, manualRemoveSharedComment } from './db';
import { buildReviewBoardSnapshot, recordManualReviewAction, subscribeReviewAudit } from './review-audit';
import { renderReviewBoardHtml } from './review-board-page';

const HEARTBEAT_MS = 20_000;

function configuredBoardToken(): string {
  return (process.env.REVIEW_BOARD_TOKEN || '').trim();
}

function extractRequestToken(req: Request): string {
  const authHeader = req.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const queryToken = req.query.token;
  if (typeof queryToken === 'string') return queryToken.trim();
  return '';
}

/** 恒定时间比对管理看板令牌，防止时序侧信道泄露。 */
export function verifyReviewBoardToken(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function parseAuthorIdForPlatform(platform: ProfileReviewPlatform, raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (platform === 'bilibili') return /^[1-9]\d{0,19}$/.test(trimmed) ? trimmed : null;
  return /^[\w-]{4,128}$/.test(trimmed) ? trimmed : null;
}

function requireBoardAuth(req: Request, res: Response, next: express.NextFunction): void {
  if (process.env.NODE_ENV === 'production' && !req.secure) {
    res.status(426).json({ success: false, error: '管理看板需要 HTTPS 访问' });
    return;
  }
  const expected = configuredBoardToken();
  if (!expected) {
    res.status(503).json({ success: false, error: '服务端未配置 REVIEW_BOARD_TOKEN，审核看板未启用' });
    return;
  }
  const provided = extractRequestToken(req);
  if (!verifyReviewBoardToken(expected, provided)) {
    res.status(401).json({ success: false, error: '访问令牌无效或缺失' });
    return;
  }
  next();
}

export function createReviewBoardRouter(): Router {
  const router = express.Router();
  const jsonBody = express.json({ limit: '16kb' });

  router.get('/', (req, res) => {
    if (process.env.NODE_ENV === 'production' && !req.secure) {
      res.status(426).send('管理看板需要 HTTPS 访问');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.send(renderReviewBoardHtml());
  });

  router.get('/api/snapshot', requireBoardAuth, (req, res) => {
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 500) : 200;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: buildReviewBoardSnapshot(limit) });
  });

  router.post('/api/accounts/approve', requireBoardAuth, jsonBody, (req, res) => {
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

  router.post('/api/accounts/remove', requireBoardAuth, jsonBody, (req, res) => {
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

  router.get('/api/stream', requireBoardAuth, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    // 连接建立后立即推送一次全量快照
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

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    });
  });

  return router;
}
