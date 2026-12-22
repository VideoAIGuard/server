/**
 * 现代 Admin 会话鉴权模块：
 * - 密码仅从服务端 .env 读取（ADMIN_PASSWORD，兼容旧 REVIEW_BOARD_TOKEN），使用恒定时间比对；
 * - 登录成功后签发服务端可吊销的 HMAC-SHA256 签名会话，写入 HttpOnly + SameSite=Strict Cookie；
 * - 内置按 IP 维度的登录防爆破限流（15 分钟最多 10 次失败），并兼容 Authorization: Bearer 供脚本调用。
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { getConfiguredAdminPassword } from './runtime-config';

export const ADMIN_SESSION_COOKIE = 'vag_admin_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES = 10;

interface AdminSessionRecord {
  sid: string;
  createdAt: number;
  expiresAt: number;
  ip: string;
}

const activeSessions = new Map<string, AdminSessionRecord>();
const loginFailures = new Map<string, { count: number; resetAt: number }>();

/** 恒定时间比对两个字符串，防止时序侧信道泄露。 */
export function safeEqualString(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function signSessionId(sid: string, secret: string): string {
  const sig = createHmac('sha256', `vag-admin-session:${secret}`).update(sid).digest('hex');
  return `${sid}.${sig}`;
}

function parseCookies(header?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function cleanupExpiredSessions(now = Date.now()): void {
  for (const [sid, rec] of activeSessions.entries()) {
    if (rec.expiresAt <= now) activeSessions.delete(sid);
  }
}

/** 检查 IP 是否触发登录防爆破锁定。 */
export function isLoginRateLimited(ip: string, now = Date.now()): boolean {
  const rec = loginFailures.get(ip);
  if (!rec) return false;
  if (rec.resetAt <= now) {
    loginFailures.delete(ip);
    return false;
  }
  return rec.count >= MAX_LOGIN_FAILURES;
}

export function recordLoginFailure(ip: string, now = Date.now()): void {
  const rec = loginFailures.get(ip);
  if (!rec || rec.resetAt <= now) {
    loginFailures.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    rec.count += 1;
  }
}

export function clearLoginFailure(ip: string): void {
  loginFailures.delete(ip);
}

/** 校验管理员密码是否与 .env 中配置一致。 */
export function verifyAdminPassword(provided: string): boolean {
  const expected = getConfiguredAdminPassword();
  return safeEqualString(expected, provided.trim());
}

/** 创建服务端会话并设置 HttpOnly Cookie。 */
export function createAdminSession(res: Response, ip: string): { expiresAt: number } {
  const secret = getConfiguredAdminPassword();
  const now = Date.now();
  cleanupExpiredSessions(now);
  const sid = randomBytes(24).toString('hex');
  const expiresAt = now + SESSION_TTL_MS;
  activeSessions.set(sid, { sid, createdAt: now, expiresAt, ip });

  const token = signSessionId(sid, secret);
  const parts = [
    `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/reviews/admin',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
  return { expiresAt };
}

/** 吊销当前请求携带的会话并清除 Cookie。 */
export function destroyAdminSession(req: Request, res: Response): void {
  const cookies = parseCookies(req.get('cookie'));
  const raw = cookies[ADMIN_SESSION_COOKIE];
  if (raw) {
    const sid = raw.split('.')[0];
    if (sid) activeSessions.delete(sid);
  }
  const parts = [
    `${ADMIN_SESSION_COOKIE}=`,
    'Path=/reviews/admin',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
  ];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

/** 从 HttpOnly Session Cookie 或 Authorization: Bearer 验证当前请求是否为合法管理员。 */
export function authenticateAdminRequest(req: Request): { authenticated: true; expiresAt?: number; via: 'session' | 'bearer' } | { authenticated: false } {
  const secret = getConfiguredAdminPassword();
  if (!secret) return { authenticated: false };

  // 1. 优先校验 HttpOnly Cookie 会话
  const cookies = parseCookies(req.get('cookie'));
  const raw = cookies[ADMIN_SESSION_COOKIE];
  if (raw) {
    const [sid, sig] = raw.split('.');
    if (sid && sig) {
      const expectedToken = signSessionId(sid, secret);
      if (safeEqualString(expectedToken, raw)) {
        const session = activeSessions.get(sid);
        if (session && session.expiresAt > Date.now()) {
          return { authenticated: true, expiresAt: session.expiresAt, via: 'session' };
        }
        activeSessions.delete(sid);
      }
    }
  }

  // 2. 兼容 Bearer 令牌（用于运维脚本与自动化测试）
  const authHeader = req.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (safeEqualString(secret, token)) {
      return { authenticated: true, via: 'bearer' };
    }
  }

  return { authenticated: false };
}

/** 仅测试用：重置内存会话与登录失败计数。 */
export function clearAdminAuthStateForTest(): void {
  activeSessions.clear();
  loginFailures.clear();
}
