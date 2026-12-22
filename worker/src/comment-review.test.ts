/** 验证 Cloudflare Worker 健康检查、三分类共享屏蔽名单读取与 KV 双用户复核存储。 */
import { describe, expect, it } from 'vitest';
import worker, {
  createKvCommentStore,
  listKvSharedAiCommentEntries,
  listKvSharedAiCommentUids,
  type Env,
} from './index';

function createMemoryKv(): KVNamespace {
  const map = new Map<string, { value: string; metadata?: unknown }>();
  return {
    get: async (key: string) => map.get(key)?.value ?? null,
    put: async (key: string, value: string, options?: { metadata?: unknown }) => {
      map.set(key, { value, metadata: options?.metadata });
    },
    delete: async (key: string) => { map.delete(key); },
    list: async ({ prefix = '' }: { prefix?: string } = {}) => ({
      keys: [...map.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .map(([name, item]) => ({ name, metadata: item.metadata })),
      list_complete: true,
      cacheStatus: null,
    }),
  } as unknown as KVNamespace;
}

describe('Cloudflare Worker 功能同步与三分类评论复核', () => {
  it('GET /health 与 / 健康检查及 /api/session 返回标准结构', async () => {
    const env: Env = { VIDEO_AD_GUARD_KV: createMemoryKv() };
    const health = await worker.fetch(new Request('https://cf.example.com/health'), env);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({
      success: true,
      data: { service: 'videoaiguard-server', version: 1 },
    });

    const root = await worker.fetch(new Request('https://cf.example.com/'), env);
    expect(root.status).toBe(200);
    expect(await root.json()).toEqual({
      success: true,
      data: { service: 'videoaiguard-server', version: 1 },
    });

    const session = await worker.fetch(new Request('https://cf.example.com/api/session'), env);
    expect(session.status).toBe(200);
    expect(await session.json()).toEqual({ success: true });
  });

  it('KV 双用户计数达到 2 名独立用户自动发布，并由 GET /api/ai-comment-blocklist 返回 uids 与分类 entries', async () => {
    const kv = createMemoryKv();
    const store = createKvCommentStore(kv);
    const uid = '3546999999999999';

    expect(await store.recordReporter(uid, 'user-1', 2, 'scam')).toEqual({ reporters: 1, published: false });
    expect(await store.recordReporter(uid, 'user-1', 2, 'scam')).toEqual({ reporters: 1, published: false });
    expect(await store.isShared(uid)).toBe(false);

    expect(await store.recordReporter(uid, 'user-2', 2, 'scam')).toEqual({ reporters: 2, published: true });
    expect(await store.isShared(uid)).toBe(true);
    expect(await listKvSharedAiCommentUids(kv)).toEqual([uid]);
    expect(await listKvSharedAiCommentEntries(kv)).toEqual([{ uid, category: 'scam' }]);

    const env: Env = { VIDEO_AD_GUARD_KV: kv };
    const listRes = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist'), env);
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toEqual({
      success: true,
      data: { uids: [uid], entries: [{ uid, category: 'scam' }] },
    });

    // 已在共享名单中的作者直接返回 shared: true
    const alreadyRes = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-VAG-Client-Version': '2.0.3' },
      body: JSON.stringify({ aid: '100', replyId: '200', uid, text: '测试评论', category: 'ad' }),
    }), env);
    expect(alreadyRes.status).toBe(200);
    expect(await alreadyRes.json()).toMatchObject({
      success: true,
      data: { shared: true, reason: 'already_shared', category: 'ad' },
    });
  });

  it('POST /api/ai-comment-blocklist 拒绝残缺字段和非法分类，并静默忽略低版本写入', async () => {
    const env: Env = { VIDEO_AD_GUARD_KV: createMemoryKv() };
    const oldRes = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-VAG-Client-Version': '1.9.8' },
      body: JSON.stringify({ aid: '100', replyId: '200', uid: '300', text: '测试', category: 'ai' }),
    }), env);
    expect(oldRes.status).toBe(200);
    expect(await oldRes.json()).toEqual({
      success: true,
      data: { ignored: true, reason: 'client_version_too_old', minVersion: '2.0.3' },
    });

    const missingRes = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-VAG-Client-Version': '2.0.3' },
      body: JSON.stringify({ uid: '123' }),
    }), env);
    expect(missingRes.status).toBe(400);

    const badCategoryRes = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-VAG-Client-Version': '2.0.3' },
      body: JSON.stringify({ aid: '100', replyId: '200', uid: '300', text: '测试', category: 'unknown' }),
    }), env);
    expect(badCategoryRes.status).toBe(400);
  });

  it('POST /api/ai-comment-blocklist/official 校验 UID 并对已共享账号直接返回 already_shared', async () => {
    const kv = createMemoryKv();
    const store = createKvCommentStore(kv);
    await store.publishUid('3747581299526926', 'bili_official:ai', 'ai');
    const env: Env = { VIDEO_AD_GUARD_KV: kv };

    const badUidRes = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist/official', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-VAG-Client-Version': '2.0.3' },
      body: JSON.stringify({ uid: 'not-a-uid' }),
    }), env);
    expect(badUidRes.status).toBe(400);

    const alreadyRes = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist/official', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-VAG-Client-Version': '2.0.3' },
      body: JSON.stringify({ uid: '3747581299526926' }),
    }), env);
    expect(alreadyRes.status).toBe(200);
    expect(await alreadyRes.json()).toEqual({
      success: true,
      data: { shared: true, reason: 'already_shared', category: 'ai' },
    });
  });

  it('GET / POST /api/ai-comment-blocklist/(douyin|xiaohongshu) 平台隔离存储并支持双独立用户入池', async () => {
    const kv = createMemoryKv();
    const env: Env = { VIDEO_AD_GUARD_KV: kv };
    const secUid = 'MS4wLjABAAAA_douyin_spam_user_00000001';

    const r1 = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist/douyin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-VAG-Client-Version': '2.0.3',
        'X-VAG-Install': '11111111-1111-4111-8111-111111111111',
      },
      body: JSON.stringify({
        contentId: '7721387154357666587',
        authorId: secUid,
        text: '看我主页置顶领资料',
        category: 'ad',
      }),
    }), env);
    expect(r1.status).toBe(200);
    expect(await r1.json()).toMatchObject({
      success: true,
      data: { shared: false, reason: 'quorum_pending', category: 'ad', reporters: 1, threshold: 2 },
    });

    const r2 = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist/douyin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-VAG-Client-Version': '2.0.3',
        'X-VAG-Install': '22222222-2222-4222-8222-222222222222',
      },
      body: JSON.stringify({
        contentId: '7721387154357666587',
        authorId: secUid,
        text: '看我主页置顶领资料',
        category: 'ad',
      }),
    }), env);
    expect(r2.status).toBe(200);
    expect(await r2.json()).toMatchObject({
      success: true,
      data: { shared: true, reason: 'quorum', category: 'ad', reporters: 2, threshold: 2 },
    });

    // 抖音列表返回该作者，小红书列表和 B 站列表为空（严格平台隔离）
    const dyList = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist/douyin'), env);
    expect(await dyList.json()).toEqual({
      success: true,
      data: {
        platform: 'douyin',
        authors: [secUid],
        uids: [secUid],
        entries: [{ uid: secUid, authorId: secUid, category: 'ad' }],
      },
    });

    const xhsList = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist/xiaohongshu'), env);
    expect(await xhsList.json()).toEqual({
      success: true,
      data: { platform: 'xiaohongshu', authors: [], uids: [], entries: [] },
    });
  });

  it('POST /api/ai-comment-blocklist/profile 支持三平台个人主页双通道复核并同步进对应平台共享名单', async () => {
    const kv = createMemoryKv();
    const env: Env = { VIDEO_AD_GUARD_KV: kv };
    const xhsUid = '698956ea0000000019038888';

    const p1 = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist/profile', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-VAG-Client-Version': '2.0.3',
        'X-VAG-Install': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      },
      body: JSON.stringify({
        platform: 'xiaohongshu',
        authorId: xhsUid,
        category: 'scam',
        nickname: '免费福利小助手',
        sign: '加绿泡泡看置顶',
        recentWorks: ['日结兼职刷单'],
      }),
    }), env);
    expect(p1.status).toBe(200);
    expect(await p1.json()).toMatchObject({
      success: true,
      data: { shared: false, reason: 'quorum_pending', category: 'scam', reporters: 1, threshold: 2 },
    });

    const p2 = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist/profile', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-VAG-Client-Version': '2.0.3',
        'X-VAG-Install': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      },
      body: JSON.stringify({
        platform: 'xiaohongshu',
        authorId: xhsUid,
        category: 'scam',
        nickname: '免费福利小助手',
        sign: '加绿泡泡看置顶',
        recentWorks: ['日结兼职刷单'],
      }),
    }), env);
    expect(p2.status).toBe(200);
    expect(await p2.json()).toMatchObject({
      success: true,
      data: { shared: true, reason: 'quorum', category: 'scam', reporters: 2, threshold: 2 },
    });

    const xhsList = await worker.fetch(new Request('https://cf.example.com/api/ai-comment-blocklist/xiaohongshu'), env);
    expect(await xhsList.json()).toEqual({
      success: true,
      data: {
        platform: 'xiaohongshu',
        authors: [xhsUid],
        uids: [xhsUid],
        entries: [{ uid: xhsUid, authorId: xhsUid, category: 'scam' }],
      },
    });
  });
});
