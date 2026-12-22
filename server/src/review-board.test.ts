/** 公开数据看板、Admin 会话鉴权、人工审核操作、运维指标与多层环境变量系统全链路测试。 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearAdminAuthStateForTest } from './admin-auth';
import {
  closeDb,
  createSocialCommentLmdbStore,
  initDb,
  publishSharedAiCommentUid,
  recordCommentReporter,
} from './db';
import { app } from './index';
import {
  buildReviewBoardSnapshot,
  clearActiveReviewAuditsForTest,
  startReviewAudit,
  subscribeReviewAudit,
  updateReviewAudit,
} from './review-audit';
import { resolveLayeredConfig } from './runtime-config';

describe('公开看板 (/reviews) 与 Admin 运维后台 (/reviews/admin)', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'vag-review-board-'));
  const prevAdminPassword = process.env.ADMIN_PASSWORD;
  const prevQuorum = process.env.REVIEW_QUORUM_THRESHOLD;

  beforeAll(() => {
    initDb(join(tempDir, 'cache.lmdb'));
  });

  beforeEach(() => {
    clearAdminAuthStateForTest();
  });

  afterAll(async () => {
    clearActiveReviewAuditsForTest();
    clearAdminAuthStateForTest();
    if (prevAdminPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevAdminPassword;
    if (prevQuorum === undefined) delete process.env.REVIEW_QUORUM_THRESHOLD;
    else process.env.REVIEW_QUORUM_THRESHOLD = prevQuorum;
    await closeDb();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('公开只读看板无需密码即可访问，返回趋势曲线与脱敏共享池数据，不泄露提交人标识', async () => {
    publishSharedAiCommentUid('990001', 'llm:ai');
    recordCommentReporter('990002', 'reporter-hist-1', 2, 'ad');

    const htmlRes = await request(app).get('/reviews');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.text).toContain('VideoAIGuard 共享审核实时数据看板');
    expect(htmlRes.text).not.toContain('人工确认入池');

    const snapRes = await request(app).get('/reviews/api/public/snapshot');
    expect(snapRes.status).toBe(200);
    expect(snapRes.body.success).toBe(true);
    expect(snapRes.body.data.analytics.hourly24).toHaveLength(24);
    expect(snapRes.body.data.analytics.daily14).toHaveLength(14);
    expect(snapRes.body.data.summary.sharedTotals.bilibili).toBeGreaterThanOrEqual(1);
    expect(snapRes.body.data.summary.llmModel).toBeUndefined();
  });

  it('Admin 后台采用现代 HttpOnly Cookie 会话登录，未登录拒绝访问，登出后立即吊销会话', async () => {
    delete process.env.ADMIN_PASSWORD;

    const adminPageRes = await request(app).get('/reviews/admin');
    expect(adminPageRes.status).toBe(200);
    expect(adminPageRes.text).toContain('VideoAIGuard Admin');

    const unconfiguredRes = await request(app).get('/reviews/admin/api/snapshot');
    expect(unconfiguredRes.status).toBe(503);

    process.env.ADMIN_PASSWORD = 'super-strong-admin-pass-2026';

    const unauthRes = await request(app).get('/reviews/admin/api/snapshot');
    expect(unauthRes.status).toBe(401);

    const wrongLogin = await request(app)
      .post('/reviews/admin/api/login')
      .send({ password: 'wrong-password' });
    expect(wrongLogin.status).toBe(401);

    const agent = request.agent(app);
    const okLogin = await agent
      .post('/reviews/admin/api/login')
      .send({ password: 'super-strong-admin-pass-2026' });
    expect(okLogin.status).toBe(200);
    const setCookie = okLogin.headers['set-cookie'];
    expect(Array.isArray(setCookie) ? setCookie.join(';') : String(setCookie)).toContain('HttpOnly');
    expect(Array.isArray(setCookie) ? setCookie.join(';') : String(setCookie)).toContain('SameSite=Strict');

    const meRes = await agent.get('/reviews/admin/api/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.authenticated).toBe(true);

    const snapRes = await agent.get('/reviews/admin/api/snapshot');
    expect(snapRes.status).toBe(200);
    expect(snapRes.body.success).toBe(true);

    const opsRes = await agent.get('/reviews/admin/api/ops');
    expect(opsRes.status).toBe(200);
    expect(opsRes.body.data.database.totalKeys).toBeGreaterThan(0);
    expect(opsRes.body.data.memory.processRssBytes).toBeGreaterThan(0);

    // 登出后同一会话 Cookie 立即失效
    const logoutRes = await agent.post('/reviews/admin/api/logout');
    expect(logoutRes.status).toBe(200);
    const afterLogout = await agent.get('/reviews/admin/api/snapshot');
    expect(afterLogout.status).toBe(401);
  });

  it('支持实时审核流水广播、趋势桶累加、人工确认入池与人工移出共享池', async () => {
    process.env.ADMIN_PASSWORD = 'super-strong-admin-pass-2026';
    const agent = request.agent(app);
    await agent.post('/reviews/admin/api/login').send({ password: 'super-strong-admin-pass-2026' });

    const receivedStages: string[] = [];
    const unsubscribe = subscribeReviewAudit((record) => {
      receivedStages.push(record.stage);
    });

    const audit = startReviewAudit({
      platform: 'xiaohongshu',
      entryType: 'profile',
      category: 'scam',
      authorId: '654852070000000030031079',
      reporterId: 'install-alpha',
      account: { nickname: '测试引流号', sign: '看主页加绿泡泡', follower: 12 },
      submission: { recentWorks: ['副业日结300+私聊'] },
    });
    updateReviewAudit(audit, {
      stage: 'checking_quorum',
      label: '独立举报人计数完成',
      reporters: 1,
      threshold: 2,
    });
    updateReviewAudit(audit, {
      stage: 'llm_reviewing',
      label: '大模型复核中',
    });
    createSocialCommentLmdbStore('xiaohongshu').publishUid('654852070000000030031079', 'llm:scam', 'scam');
    updateReviewAudit(audit, {
      stage: 'approved_shared',
      label: '审核通过 · 已加入共享名单',
      status: 'completed',
      shared: true,
      reason: 'llm',
      llm: { approved: true, durationMs: 820 },
    });
    unsubscribe();

    expect(receivedStages).toEqual(['received', 'checking_quorum', 'llm_reviewing', 'approved_shared']);
    const snap = buildReviewBoardSnapshot(50);
    const totalHourlySubmitted = snap.analytics.hourly24.reduce((s, b) => s + b.submitted, 0);
    expect(totalHourlySubmitted).toBeGreaterThanOrEqual(1);

    // 管理员人工确认入池
    const approveRes = await agent
      .post('/reviews/admin/api/accounts/approve')
      .send({ platform: 'douyin', authorId: 'MS4wLjABAAAA_manual_test_001', category: 'scam' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.shared).toBe(true);

    // 管理员人工移出共享池
    const removeRes = await agent
      .post('/reviews/admin/api/accounts/remove')
      .send({ platform: 'douyin', authorId: 'MS4wLjABAAAA_manual_test_001' });
    expect(removeRes.status).toBe(200);
    expect(removeRes.body.data.removed).toBe(true);
    expect(removeRes.body.data.shared).toBe(false);

    const afterRemove = buildReviewBoardSnapshot(50);
    const dyAcc = afterRemove.accounts.find((a) => a.key === 'douyin:MS4wLjABAAAA_manual_test_001');
    expect(dyAcc?.shared).toBe(false);
    expect(afterRemove.records[0].stage).toBe('manual_removed');

    // 管理员直接排除「待第 2 人」等待中的账号（即使此前已有 quorum_pending 历史流水），立即清空累计举报计数且不回弹
    const pendingAudit = startReviewAudit({
      platform: 'bilibili',
      entryType: 'comment',
      category: 'ai',
      authorId: '990099',
      reporterId: 'reporter-malicious-1',
      submission: { commentText: '疑似误报评论' },
    });
    recordCommentReporter('990099', 'reporter-malicious-1', 2, 'ai');
    updateReviewAudit(pendingAudit, {
      stage: 'quorum_pending',
      label: '待第 2 人确认',
      status: 'completed',
      shared: false,
      reason: 'quorum_pending',
      reporters: 1,
      threshold: 2,
    });
    const dismissRes = await agent
      .post('/reviews/admin/api/accounts/dismiss')
      .send({ platform: 'bilibili', authorId: '990099', category: 'ai' });
    expect(dismissRes.status).toBe(200);
    expect(dismissRes.body.data.dismissed).toBe(true);
    expect(dismissRes.body.data.shared).toBe(false);
    const afterDismiss = buildReviewBoardSnapshot(50);
    const dismissedAcc = afterDismiss.accounts.find((a) => a.key === 'bilibili:990099');
    expect(dismissedAcc?.reporters).toBe(0);
    expect(dismissedAcc?.latestStage).toBe('manual_dismissed');
    expect(afterDismiss.records[0].stage).toBe('manual_dismissed');
  });

  it('三层环境变量系统按 override > env > default 生效，支持热更新、清除覆写、脱敏与只读保护', async () => {
    process.env.ADMIN_PASSWORD = 'super-strong-admin-pass-2026';
    process.env.REVIEW_QUORUM_THRESHOLD = '3';

    const agent = request.agent(app);
    await agent.post('/reviews/admin/api/login').send({ password: 'super-strong-admin-pass-2026' });

    // 初始命中 Layer 2 (.env)
    expect(resolveLayeredConfig('REVIEW_QUORUM_THRESHOLD')).toEqual({ value: '3', source: 'env' });

    // 热写入 Layer 3 (LMDB override)
    const putRes = await agent
      .put('/reviews/admin/api/config/REVIEW_QUORUM_THRESHOLD')
      .send({ value: '5' });
    expect(putRes.status).toBe(200);
    expect(resolveLayeredConfig('REVIEW_QUORUM_THRESHOLD')).toEqual({ value: '5', source: 'override' });

    // 热关闭公开看板，验证 /reviews 立即返回 503，再恢复开启
    const offRes = await agent
      .put('/reviews/admin/api/config/PUBLIC_BOARD_ENABLED')
      .send({ value: 'false' });
    expect(offRes.status).toBe(200);
    const blockedPublic = await request(app).get('/reviews/api/public/snapshot');
    expect(blockedPublic.status).toBe(503);

    await agent.delete('/reviews/admin/api/config/PUBLIC_BOARD_ENABLED');
    const restoredPublic = await request(app).get('/reviews/api/public/snapshot');
    expect(restoredPublic.status).toBe(200);

    // 清除 Layer 3 覆写后立即回退到 Layer 2 (.env)
    const delRes = await agent.delete('/reviews/admin/api/config/REVIEW_QUORUM_THRESHOLD');
    expect(delRes.status).toBe(200);
    expect(resolveLayeredConfig('REVIEW_QUORUM_THRESHOLD')).toEqual({ value: '3', source: 'env' });

    // 敏感字段脱敏且只读基础设施键禁止网页修改
    const cfgRes = await agent.get('/reviews/admin/api/config');
    expect(cfgRes.status).toBe(200);
    const pwdItem = cfgRes.body.data.items.find((i: { key: string }) => i.key === 'ADMIN_PASSWORD');
    expect(pwdItem.editable).toBe(false);
    expect(pwdItem.effectiveValue).not.toContain('super-strong-admin-pass-2026');

    const denyPort = await agent.put('/reviews/admin/api/config/PORT').send({ value: '9999' });
    expect(denyPort.status).toBe(400);
  });
});
