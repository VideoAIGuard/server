/** 审核实时监控看板测试：覆盖令牌鉴权、全流程流水记录持久化、账号聚合与 SSE 实时推送。 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, initDb, publishSharedAiCommentUid, recordCommentReporter } from './db';
import { app } from './index';
import {
  buildReviewBoardSnapshot,
  clearActiveReviewAuditsForTest,
  startReviewAudit,
  subscribeReviewAudit,
  updateReviewAudit,
} from './review-audit';

describe('审核实时监控看板 (/reviews)', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'vag-review-board-'));
  const prevToken = process.env.REVIEW_BOARD_TOKEN;

  beforeAll(() => {
    initDb(join(tempDir, 'cache.lmdb'));
  });

  afterAll(async () => {
    clearActiveReviewAuditsForTest();
    if (prevToken === undefined) delete process.env.REVIEW_BOARD_TOKEN;
    else process.env.REVIEW_BOARD_TOKEN = prevToken;
    await closeDb();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('未配置 REVIEW_BOARD_TOKEN 时管理快照接口默认关闭（503），页面路由可返回 HTML', async () => {
    delete process.env.REVIEW_BOARD_TOKEN;
    const htmlRes = await request(app).get('/reviews');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.text).toContain('VideoAIGuard 后台 AI 审核实时监控');

    const apiRes = await request(app).get('/reviews/api/snapshot');
    expect(apiRes.status).toBe(503);
  });

  it('配置令牌后拒绝错误令牌（401）并放行正确 Bearer 令牌（200）', async () => {
    process.env.REVIEW_BOARD_TOKEN = 'test-secret-board-token-12345';
    const badRes = await request(app).get('/reviews/api/snapshot').set('Authorization', 'Bearer wrong-token');
    expect(badRes.status).toBe(401);

    const okRes = await request(app).get('/reviews/api/snapshot').set('Authorization', 'Bearer test-secret-board-token-12345');
    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);
    expect(okRes.body.data.summary).toBeDefined();
    expect(Array.isArray(okRes.body.data.records)).toBe(true);
    expect(Array.isArray(okRes.body.data.accounts)).toBe(true);
  });

  it('能实时广播阶段推进并持久化流水，且聚合历史共享名单与 1/2 待复核账号', async () => {
    process.env.REVIEW_BOARD_TOKEN = 'test-secret-board-token-12345';

    // 写入一条历史已共享账号与一条 1/2 待确认账号
    publishSharedAiCommentUid('990001', 'llm:ai');
    recordCommentReporter('990002', 'reporter-hist-1', 2, 'ad');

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

    const snapshot = buildReviewBoardSnapshot(50);
    expect(snapshot.summary.inProgressCount).toBe(0);
    expect(snapshot.records[0].authorId).toBe('654852070000000030031079');
    expect(snapshot.records[0].timeline.length).toBe(4);
    expect(snapshot.records[0].llm.durationMs).toBe(820);

    const xhsAccount = snapshot.accounts.find((a) => a.key === 'xiaohongshu:654852070000000030031079');
    expect(xhsAccount?.nickname).toBe('测试引流号');
    expect(xhsAccount?.shared).toBe(true);
    expect(xhsAccount?.profileUrl).toBe('https://www.xiaohongshu.com/user/profile/654852070000000030031079');

    const histShared = snapshot.accounts.find((a) => a.key === 'bilibili:990001');
    expect(histShared?.shared).toBe(true);
    expect(histShared?.historicalOnly).toBe(true);

    const histPending = snapshot.accounts.find((a) => a.key === 'bilibili:990002');
    expect(histPending?.shared).toBe(false);
    expect(histPending?.reporters).toBe(1);
    expect(histPending?.latestStage).toBe('quorum_pending');
  });
});
