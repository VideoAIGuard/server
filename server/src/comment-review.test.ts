/** 验证评论核验、白名单硬保护、三分类（AI/广告号/诈骗引流）复核与双通道逻辑。 */
import { describe, expect, it } from 'vitest';
import {
  AD_SYSTEM_PROMPT,
  AI_SYSTEM_PROMPT,
  BILIBILI_OFFICIAL_AI_NOTICE_ID,
  BILIBILI_PROFILE_AI_SYSTEM_PROMPT,
  DOUYIN_AD_SYSTEM_PROMPT,
  DOUYIN_AI_SYSTEM_PROMPT,
  DOUYIN_PROFILE_AD_SYSTEM_PROMPT,
  DOUYIN_PROFILE_AI_SYSTEM_PROMPT,
  DOUYIN_PROFILE_SCAM_SYSTEM_PROMPT,
  DOUYIN_SCAM_SYSTEM_PROMPT,
  SCAM_SYSTEM_PROMPT,
  XIAOHONGSHU_AD_SYSTEM_PROMPT,
  XIAOHONGSHU_AI_SYSTEM_PROMPT,
  XIAOHONGSHU_PROFILE_AD_SYSTEM_PROMPT,
  XIAOHONGSHU_PROFILE_AI_SYSTEM_PROMPT,
  XIAOHONGSHU_PROFILE_SCAM_SYSTEM_PROMPT,
  XIAOHONGSHU_SCAM_SYSTEM_PROMPT,
  buildProfileReviewPayload,
  buildSocialReviewPayload,
  checkCommentWhitelist,
  evaluateDualChannelReview,
  evaluateOfficialAiAccountReport,
  evaluateProfileReview,
  evaluateSocialCommentReview,
  extractVerifiedComment,
  fetchBilibiliFollowerCount,
  getProfileSystemPrompt,
  getSocialSystemPrompt,
  getSystemPromptForCategory,
  isBilibiliOfficialAiNotice,
  isLlmReviewConfigured,
  parseBilibiliLevel,
  parseCommentReport,
  parseOfficialAiAccountReport,
  parseProfileReport,
  parseSocialCommentReport,
  parseStoredCommentCategory,
  type BilibiliReply,
  type CommentBlockCategory,
  type CommentReport,
  type CommentReviewStore,
  type VerifiedComment,
} from './comment-review-core';
import { buildReviewPayload, parseReviewVerdict } from './comment-review-model';

function createMemoryStore(): CommentReviewStore & { shared: Map<string, string> } {
  const shared = new Map<string, string>();
  const reporters = new Map<string, Set<string>>();
  const verdicts = new Map<string, boolean>();
  return {
    shared,
    isShared: (uid) => shared.has(uid),
    publishUid: (uid, source) => { shared.set(uid, source); },
    recordReporter: (uid, reporterId, threshold, category: CommentBlockCategory = 'ai') => {
      let set = reporters.get(uid);
      if (!set) reporters.set(uid, set = new Set());
      set.add(reporterId);
      const published = set.size >= threshold;
      if (published && !shared.has(uid)) shared.set(uid, `quorum:${category}`);
      return { reporters: set.size, published };
    },
    readVerdict: (key) => verdicts.get(key),
    saveVerdict: (key, uid, approved, category: CommentBlockCategory = 'ai') => {
      verdicts.set(key, approved);
      if (approved) shared.set(uid, `llm:${category}`);
    },
  };
}

function makeVerified(overrides: Partial<VerifiedComment> = {}): VerifiedComment {
  return {
    text: sampleReport.text,
    nickname: '某条大肥鱼',
    sign: '',
    level: 2,
    isSeniorMember: false,
    follower: 5,
    isVideoOwner: false,
    jumpUrls: [],
    hasPictures: false,
    ...overrides,
  };
}

const sampleReport: CommentReport = {
  aid: '117681416116825',
  replyId: '321368054529',
  uid: '123456',
  text: '这段视频逻辑非常清晰，从三个维度总结一下。',
  category: 'ai',
};

describe('评论核验、白名单与三分类双通道复核', () => {
  it('提取 B 站评论全字段（昵称、等级、签名、外链、配图、粉丝数与 UP 主标记）', () => {
    const reply: BilibiliReply = {
      oid_str: '117681416116825',
      rpid_str: '321368054529',
      mid_str: '123456',
      member: {
        mid: '123456',
        uname: ' 某条大肥鱼 ',
        sign: ' 主页看福利短链 ',
        is_senior_member: 0,
        level_info: { current_level: 2 },
      },
      content: {
        message: '这段视频逻辑非常清晰，从三个维度总结一下。',
        jump_url: {
          'https://example.com/promo': { title: '点我看详情', pc_url: 'https://example.com/promo' },
        },
        pictures: [{ img_src: 'https://i0.hdslb.com/demo.jpg' }],
      },
    };
    const verified = extractVerifiedComment(reply, sampleReport, { upperMid: '999999', follower: 12 });
    expect(verified).toEqual({
      text: '这段视频逻辑非常清晰，从三个维度总结一下。',
      nickname: '某条大肥鱼',
      sign: '主页看福利短链',
      level: 2,
      isSeniorMember: false,
      follower: 12,
      isVideoOwner: false,
      jumpUrls: [{ title: '点我看详情', url: 'https://example.com/promo' }],
      hasPictures: true,
    });
    expect(JSON.parse(buildReviewPayload(verified!, 'scam'))).toEqual({
      category: 'scam',
      nickname: '某条大肥鱼',
      level: 2,
      follower: 12,
      sign: '主页看福利短链',
      comment: '这段视频逻辑非常清晰，从三个维度总结一下。',
      jumpUrls: [{ title: '点我看详情', url: 'https://example.com/promo' }],
      hasPictures: true,
    });
  });

  it('校验三分类参数解析、存储分类还原与专属 Prompt 分发', () => {
    expect(parseCommentReport({ aid: '100', replyId: '200', uid: '300', text: '测试' })?.category).toBe('ai');
    expect(parseCommentReport({ aid: '100', replyId: '200', uid: '300', text: '测试', category: 'ad' })?.category).toBe('ad');
    expect(parseCommentReport({ aid: '100', replyId: '200', uid: '300', text: '测试', category: 'scam' })?.category).toBe('scam');
    expect(parseCommentReport({ aid: '100', replyId: '200', uid: '300', text: '测试', category: 'invalid' as CommentBlockCategory })).toBeNull();

    expect(parseStoredCommentCategory('legacy')).toBe('ai');
    expect(parseStoredCommentCategory('1')).toBe('ai');
    expect(parseStoredCommentCategory('llm:ad')).toBe('ad');
    expect(parseStoredCommentCategory('quorum:scam')).toBe('scam');

    expect(getSystemPromptForCategory('ai')).toBe(AI_SYSTEM_PROMPT);
    expect(getSystemPromptForCategory('ad')).toBe(AD_SYSTEM_PROMPT);
    expect(getSystemPromptForCategory('scam')).toBe(SCAM_SYSTEM_PROMPT);
  });

  it('白名单硬保护：视频 UP 主、LV6 满级或粉丝数 > 100 均不可标记屏蔽', async () => {
    expect(checkCommentWhitelist({ isVideoOwner: true, level: 3, follower: 10 })).toBe('video_owner');
    expect(checkCommentWhitelist({ isVideoOwner: false, level: 6, follower: 5 })).toBe('level_6');
    expect(checkCommentWhitelist({ isVideoOwner: false, level: 4, follower: 101 })).toBe('high_followers');
    expect(checkCommentWhitelist({ isVideoOwner: false, level: 5, follower: 100 })).toBeNull();
    expect(checkCommentWhitelist({ isVideoOwner: false, level: 2, follower: 0 })).toBeNull();

    const store = createMemoryStore();
    let llmCalled = false;
    const lv6 = await evaluateDualChannelReview({
      store,
      report: { ...sampleReport, category: 'ad' },
      reporterId: 'install-A',
      verdictKey: 'k-wl-lv6',
      verifyComment: async () => makeVerified({ level: 6, follower: 2 }),
      reviewWithLlm: async () => { llmCalled = true; return true; },
    });
    expect(lv6).toEqual({ status: 'whitelisted', whitelistReason: 'level_6', category: 'ad' });
    expect(llmCalled).toBe(false);
    expect(store.shared.size).toBe(0);

    const highFans = await evaluateDualChannelReview({
      store,
      report: { ...sampleReport, category: 'scam' },
      reporterId: 'install-B',
      verdictKey: 'k-wl-fans',
      verifyComment: async () => makeVerified({ level: 4, follower: 150 }),
      reviewWithLlm: async () => { llmCalled = true; return true; },
    });
    expect(highFans).toEqual({ status: 'whitelisted', whitelistReason: 'high_followers', category: 'scam' });
    expect(llmCalled).toBe(false);
    expect(store.shared.size).toBe(0);

    const owner = await evaluateDualChannelReview({
      store,
      report: { ...sampleReport, category: 'ad' },
      reporterId: 'install-C',
      verdictKey: 'k-wl-owner',
      verifyComment: async () => makeVerified({ isVideoOwner: true, level: 3, follower: 10 }),
    });
    expect(owner).toEqual({ status: 'whitelisted', whitelistReason: 'video_owner', category: 'ad' });
    expect(store.shared.size).toBe(0);
  });

  it('作者或原文不一致时拒绝通过核验', () => {
    const reply: BilibiliReply = {
      oid_str: '100',
      rpid_str: '200',
      mid_str: '300',
      member: { mid: '300', uname: '路人', level_info: { current_level: 5 } },
      content: { message: '真实原文' },
    };
    expect(extractVerifiedComment(reply, { aid: '100', replyId: '200', uid: '300', text: '被篡改原文' })).toBeNull();
    expect(extractVerifiedComment(reply, { aid: '100', replyId: '200', uid: '999', text: '真实原文' })).toBeNull();
  });

  it('只接受 0~6 的整数作为合法账号等级', () => {
    for (const valid of [0, 1, 2, 3, 4, 5, 6]) {
      expect(parseBilibiliLevel(valid)).toBe(valid);
    }
    for (const invalid of [-1, 7, 2.5, '3', null, undefined]) {
      expect(parseBilibiliLevel(invalid)).toBeNull();
    }
  });

  it('只解析模型返回的极简 verdict 字段，并正确检测 LLM 可选配置状态', () => {
    expect(parseReviewVerdict('{"verdict":"strongly_suspected"}')).toBe(true);
    expect(parseReviewVerdict('{"verdict":"uncertain"}')).toBe(false);
    expect(() => parseReviewVerdict('{"verdict":"unknown"}')).toThrow('无效的评论复核结果');
    expect(() => parseReviewVerdict('not json')).toThrow('没有返回有效 JSON');

    expect(isLlmReviewConfigured({ baseUrl: 'https://api.minimaxi.com/anthropic', apiKey: '', model: 'MiniMax-M3.1-Flash' })).toBe(false);
    expect(isLlmReviewConfigured({ baseUrl: 'https://api.minimaxi.com/anthropic', apiKey: 'sk-test', model: 'MiniMax-M3.1-Flash' })).toBe(true);
  });

  it('未配置 LLM 时回退为 2 名独立用户标记发布，并保存举报分类', async () => {
    const store = createMemoryStore();
    const adReport: CommentReport = { ...sampleReport, category: 'ad' };
    const verify = async () => makeVerified({ level: 3, follower: 10 });

    const first = await evaluateDualChannelReview({
      store, report: adReport, reporterId: 'install-A', verdictKey: 'k1', verifyComment: verify,
    });
    expect(first).toEqual({ status: 'ok', shared: false, reason: 'quorum_pending', category: 'ad', reporters: 1, threshold: 2 });
    expect(store.shared.has(adReport.uid)).toBe(false);

    // 同一用户再次举报仍为 1 人，不发布
    const repeat = await evaluateDualChannelReview({
      store, report: adReport, reporterId: 'install-A', verdictKey: 'k1', verifyComment: verify,
    });
    expect(repeat).toEqual({ status: 'ok', shared: false, reason: 'quorum_pending', category: 'ad', reporters: 1, threshold: 2 });

    // 第二名独立用户举报达到 2 人门槛，立即发布并记录 ad 分类
    const second = await evaluateDualChannelReview({
      store, report: adReport, reporterId: 'install-B', verdictKey: 'k1', verifyComment: verify,
    });
    expect(second).toEqual({ status: 'ok', shared: true, reason: 'quorum', category: 'ad', reporters: 2, threshold: 2 });
    expect(store.shared.get(adReport.uid)).toBe('quorum:ad');
  });

  it('已配置 LLM 时按对应分类调用模型，通过即发布，不确定时由第二名用户兜底', async () => {
    const scamReport: CommentReport = { ...sampleReport, category: 'scam' };
    const verify = async () => makeVerified({ level: 1, follower: 0 });

    const storeLlm = createMemoryStore();
    const seenCategories: CommentBlockCategory[] = [];
    const hitLlm = await evaluateDualChannelReview({
      store: storeLlm,
      report: scamReport,
      reporterId: 'install-A',
      verdictKey: 'k-llm',
      verifyComment: verify,
      reviewWithLlm: async (_comment, cat) => { seenCategories.push(cat); return true; },
    });
    expect(hitLlm).toEqual({ status: 'ok', shared: true, reason: 'llm', category: 'scam', reporters: 1, threshold: 2 });
    expect(seenCategories).toEqual(['scam']);
    expect(storeLlm.shared.get(scamReport.uid)).toBe('llm:scam');

    // 已在共享名单中再次举报不再触发核验或 LLM
    const already = await evaluateDualChannelReview({
      store: storeLlm,
      report: scamReport,
      reporterId: 'install-C',
      verdictKey: 'k-llm',
      verifyComment: async () => { throw new Error('不应重复核验'); },
      reviewWithLlm: async () => { throw new Error('不应重复调用模型'); },
    });
    expect(already).toEqual({ status: 'ok', shared: true, reason: 'already_shared', category: 'scam' });

    // 双通道互补：LLM 首报判定 uncertain，第二名独立用户举报仍可触发通道 A 发布
    const storeDual = createMemoryStore();
    let dualLlmCalls = 0;
    const firstUncertain = await evaluateDualChannelReview({
      store: storeDual,
      report: sampleReport,
      reporterId: 'install-1',
      verdictKey: 'k-dual',
      verifyComment: verify,
      reviewWithLlm: async () => { dualLlmCalls += 1; return false; },
    });
    expect(firstUncertain).toEqual({ status: 'ok', shared: false, reason: 'quorum_pending', category: 'ai', reporters: 1, threshold: 2 });
    expect(dualLlmCalls).toBe(1);

    const secondQuorum = await evaluateDualChannelReview({
      store: storeDual,
      report: sampleReport,
      reporterId: 'install-2',
      verdictKey: 'k-dual',
      verifyComment: verify,
      reviewWithLlm: async () => { dualLlmCalls += 1; return false; },
    });
    expect(secondQuorum).toEqual({ status: 'ok', shared: true, reason: 'quorum', category: 'ai', reporters: 2, threshold: 2 });
    expect(dualLlmCalls).toBe(1);
  });

  it('B 站核验未通过时返回 unverified 且不计入举报人数', async () => {
    const store = createMemoryStore();
    const res = await evaluateDualChannelReview({
      store,
      report: sampleReport,
      reporterId: 'install-A',
      verdictKey: 'k-bad',
      verifyComment: async () => null,
    });
    expect(res).toEqual({ status: 'unverified' });
    expect(store.shared.size).toBe(0);
  });

  it('B 站官方 AI 账号标记（sys_notice.id === 78）：AI 举报直通免 LLM，独立接口严格执行白名单保护', async () => {
    expect(isBilibiliOfficialAiNotice({ id: BILIBILI_OFFICIAL_AI_NOTICE_ID, content: '此账号疑为AI账号，请注意甄别内容真实性' })).toBe(true);
    expect(isBilibiliOfficialAiNotice({ id: 0, content: '此账号疑为AI账号' })).toBe(true);
    expect(isBilibiliOfficialAiNotice({})).toBe(false);
    expect(isBilibiliOfficialAiNotice({ id: 12, content: '普通提醒' })).toBe(false);

    expect(parseOfficialAiAccountReport({ uid: '3747581299526926' })).toEqual({ uid: '3747581299526926' });
    expect(parseOfficialAiAccountReport({ uid: '0' })).toBeNull();
    expect(parseOfficialAiAccountReport({ uid: 'abc' })).toBeNull();

    // 1. AI 举报命中官方标识时，直接发布并跳过 LLM
    const storeFast = createMemoryStore();
    let llmCalled = false;
    const fastRes = await evaluateDualChannelReview({
      store: storeFast,
      report: { ...sampleReport, category: 'ai' },
      reporterId: 'install-A',
      verdictKey: 'k-official',
      verifyComment: async () => makeVerified({ level: 2, follower: 3 }),
      checkOfficialAi: async () => true,
      reviewWithLlm: async () => { llmCalled = true; return false; },
    });
    expect(fastRes).toEqual({ status: 'ok', shared: true, reason: 'bili_official', category: 'ai' });
    expect(llmCalled).toBe(false);
    expect(storeFast.shared.get(sampleReport.uid)).toBe('bili_official:ai');

    // 2. 独立官方复核接口：普通低等级低粉官方 AI 号直接发布
    const storeOfficial = createMemoryStore();
    const okOfficial = await evaluateOfficialAiAccountReport({
      store: storeOfficial,
      uid: '3747581299526926',
      verifySpaceAccount: async (uid) => ({
        uid, nickname: '琉鱼LV666', level: 2, follower: 1, isOfficialAi: true, noticeContent: '此账号疑为AI账号，请注意甄别内容真实性',
      }),
    });
    expect(okOfficial).toEqual({ status: 'ok', shared: true, reason: 'bili_official', category: 'ai' });
    expect(storeOfficial.shared.get('3747581299526926')).toBe('bili_official:ai');

    // 3. 已发布账号直接返回 already_shared
    const again = await evaluateOfficialAiAccountReport({
      store: storeOfficial,
      uid: '3747581299526926',
      verifySpaceAccount: async () => { throw new Error('不应重复请求空间接口'); },
    });
    expect(again).toEqual({ status: 'ok', shared: true, reason: 'already_shared', category: 'ai' });

    // 4. 白名单硬保护：即使带官方标，LV6 或粉丝 > 100 仍不入共享名单
    const wlLevel = await evaluateOfficialAiAccountReport({
      store: storeOfficial,
      uid: '888001',
      verifySpaceAccount: async (uid) => ({
        uid, nickname: '满级号', level: 6, follower: 5, isOfficialAi: true, noticeContent: '此账号疑为AI账号',
      }),
    });
    expect(wlLevel).toEqual({ status: 'whitelisted', whitelistReason: 'level_6', category: 'ai' });
    expect(storeOfficial.shared.has('888001')).toBe(false);

    const wlFans = await evaluateOfficialAiAccountReport({
      store: storeOfficial,
      uid: '888002',
      verifySpaceAccount: async (uid) => ({
        uid, nickname: '大号', level: 3, follower: 250, isOfficialAi: true, noticeContent: '此账号疑为AI账号',
      }),
    });
    expect(wlFans).toEqual({ status: 'whitelisted', whitelistReason: 'high_followers', category: 'ai' });
    expect(storeOfficial.shared.has('888002')).toBe(false);

    // 5. 未带官方标识或接口不可用时均不发布
    const notOfficial = await evaluateOfficialAiAccountReport({
      store: storeOfficial,
      uid: '888003',
      verifySpaceAccount: async (uid) => ({
        uid, nickname: '路人', level: 2, follower: 0, isOfficialAi: false, noticeContent: '',
      }),
    });
    expect(notOfficial).toEqual({ status: 'not_official_ai', shared: false, reason: 'not_official_ai', category: 'ai' });

    const unavailable = await evaluateOfficialAiAccountReport({
      store: storeOfficial,
      uid: '888004',
      verifySpaceAccount: async () => null,
    });
    expect(unavailable).toEqual({ status: 'unavailable', shared: false, reason: 'unavailable', category: 'ai' });
  });

  it('抖音与小红书评论复核：各自使用独立 Prompt 与字段、不设白名单，支持单用户+LLM 或双独立用户入池', async () => {
    // 校验三平台 Prompt 严格分离，且抖音/小红书 Prompt 不含 B 站 LV 等级概念
    expect(getSocialSystemPrompt('douyin', 'ai')).toBe(DOUYIN_AI_SYSTEM_PROMPT);
    expect(getSocialSystemPrompt('douyin', 'ad')).toBe(DOUYIN_AD_SYSTEM_PROMPT);
    expect(getSocialSystemPrompt('douyin', 'scam')).toBe(DOUYIN_SCAM_SYSTEM_PROMPT);
    expect(getSocialSystemPrompt('xiaohongshu', 'ai')).toBe(XIAOHONGSHU_AI_SYSTEM_PROMPT);
    expect(getSocialSystemPrompt('xiaohongshu', 'ad')).toBe(XIAOHONGSHU_AD_SYSTEM_PROMPT);
    expect(getSocialSystemPrompt('xiaohongshu', 'scam')).toBe(XIAOHONGSHU_SCAM_SYSTEM_PROMPT);
    for (const prompt of [
      DOUYIN_AI_SYSTEM_PROMPT, DOUYIN_AD_SYSTEM_PROMPT, DOUYIN_SCAM_SYSTEM_PROMPT,
      XIAOHONGSHU_AI_SYSTEM_PROMPT, XIAOHONGSHU_AD_SYSTEM_PROMPT, XIAOHONGSHU_SCAM_SYSTEM_PROMPT,
    ]) {
      expect(prompt).not.toContain('level');
      expect(prompt).not.toContain('LV');
    }

    const dyReport = parseSocialCommentReport('douyin', {
      contentId: '7721387154357666587',
      commentId: '7721394378488922895',
      authorId: 'MS4wLjABAAAA_bot_sec_uid_000000000001',
      text: '不是你不努力，而是你还没用对方法——欢迎看我主页置顶。',
      nickname: '某推广助手',
      sign: '主页看置顶领资料',
      follower: 9999,
      isAuthor: true,
      category: 'ad',
    });
    expect(dyReport).not.toBeNull();
    expect(parseSocialCommentReport('douyin', { contentId: 'bad', authorId: 'short', text: 'hi' })).toBeNull();
    // 抖音输入只传抖音有效字段，不含 level / follower
    expect(JSON.parse(buildSocialReviewPayload(dyReport!))).toEqual({
      category: 'ad',
      nickname: '某推广助手',
      sign: '主页看置顶领资料',
      comment: '不是你不努力，而是你还没用对方法——欢迎看我主页置顶。',
      hasPictures: false,
    });

    // 1. 抖音无白名单限制，单用户 + LLM 通过立即发布
    const dyStore = createMemoryStore();
    const llmPass = await evaluateSocialCommentReview({
      store: dyStore,
      report: dyReport!,
      reporterId: 'install-1',
      verdictKey: 'dy-k1',
      reviewWithLlm: async () => true,
    });
    expect(llmPass).toEqual({ status: 'ok', shared: true, reason: 'llm', category: 'ad', reporters: 1, threshold: 2 });
    expect(dyStore.shared.get(dyReport!.authorId)).toBe('llm:ad');

    // 2. 小红书输入只传小红书有效字段（无 level / follower / sign），且无白名单拦截
    const xhsReport = parseSocialCommentReport('xiaohongshu', {
      contentId: '6b27935e0000000028023b4d',
      commentId: '6b27ab1a000000002c001c01',
      authorId: '698956ea0000000019031991',
      text: '看完深有同感，真正拉开差距的从来是行动力。',
      nickname: '生活笔记助手',
      isAuthor: true,
      category: 'ai',
    });
    expect(xhsReport).not.toBeNull();
    expect(JSON.parse(buildSocialReviewPayload(xhsReport!))).toEqual({
      category: 'ai',
      nickname: '生活笔记助手',
      comment: '看完深有同感，真正拉开差距的从来是行动力。',
      hasPictures: false,
    });
    const xhsStore = createMemoryStore();
    const first = await evaluateSocialCommentReview({
      store: xhsStore,
      report: xhsReport!,
      reporterId: 'install-A',
      verdictKey: 'xhs-k1',
      reviewWithLlm: async () => false,
    });
    expect(first).toEqual({ status: 'ok', shared: false, reason: 'quorum_pending', category: 'ai', reporters: 1, threshold: 2 });

    const second = await evaluateSocialCommentReview({
      store: xhsStore,
      report: xhsReport!,
      reporterId: 'install-B',
      verdictKey: 'xhs-k1',
      reviewWithLlm: async () => false,
    });
    expect(second).toEqual({ status: 'ok', shared: true, reason: 'quorum', category: 'ai', reporters: 2, threshold: 2 });
    expect(xhsStore.shared.get(xhsReport!.authorId)).toBe('quorum:ai');
  });

  it('三平台个人主页画像复核：独立 Prompt 隔离字段、B 站保留白名单与官方直通、抖音小红书走双通道', async () => {
    expect(getProfileSystemPrompt('bilibili', 'ai')).toBe(BILIBILI_PROFILE_AI_SYSTEM_PROMPT);
    for (const prompt of [
      DOUYIN_PROFILE_AI_SYSTEM_PROMPT, DOUYIN_PROFILE_AD_SYSTEM_PROMPT, DOUYIN_PROFILE_SCAM_SYSTEM_PROMPT,
      XIAOHONGSHU_PROFILE_AI_SYSTEM_PROMPT, XIAOHONGSHU_PROFILE_AD_SYSTEM_PROMPT, XIAOHONGSHU_PROFILE_SCAM_SYSTEM_PROMPT,
    ]) {
      expect(prompt).not.toContain('level');
      expect(prompt).not.toContain('LV');
    }

    // 1. B 站主页：使用客户端上报字段直接执行白名单保护与双通道复核，无需服务端爬取
    const biliStore = createMemoryStore();
    expect(parseProfileReport({ platform: 'bilibili', authorId: '3747581299526926', category: 'ai' })).toBeNull();
    const biliAiReport = parseProfileReport({
      platform: 'bilibili',
      authorId: '3747581299526926',
      category: 'ai',
      nickname: '琉鱼LV666',
      sign: '吃白饭',
      level: 2,
      follower: 4,
    });
    expect(biliAiReport).not.toBeNull();
    const biliLlmHit = await evaluateProfileReview({
      store: biliStore,
      report: biliAiReport!,
      reporterId: 'install-1',
      verdictKey: 'p-bili-1',
      reviewWithLlm: async () => true,
    });
    expect(biliLlmHit).toEqual({ status: 'ok', shared: true, reason: 'llm', category: 'ai', reporters: 1, threshold: 2 });

    const biliWlReport = parseProfileReport({
      platform: 'bilibili',
      authorId: '2',
      category: 'ad',
      nickname: '碧诗',
      level: 6,
      follower: 1000000,
    });
    const biliWl = await evaluateProfileReview({
      store: biliStore,
      report: biliWlReport!,
      reporterId: 'install-1',
      verdictKey: 'p-bili-wl',
    });
    expect(biliWl).toEqual({ status: 'whitelisted', whitelistReason: 'level_6', category: 'ad' });

    // 2. 抖音主页：Payload 不含 level，单用户 + LLM 通过立即写入抖音共享池
    const dyProfile = parseProfileReport({
      platform: 'douyin',
      authorId: 'MS4wLjABAAAA_profile_bot_00000001',
      category: 'scam',
      nickname: '同城夜聊福利',
      sign: '点主页置顶看惊喜 纸飞机同步',
      follower: 280,
      recentWorks: ['私信发福利', '同城加群'],
    });
    expect(dyProfile).not.toBeNull();
    expect(JSON.parse(buildProfileReviewPayload(dyProfile!))).toEqual({
      category: 'scam',
      nickname: '同城夜聊福利',
      sign: '点主页置顶看惊喜 纸飞机同步',
      follower: 280,
      recentWorks: ['私信发福利', '同城加群'],
    });
    const dyStore = createMemoryStore();
    const dyHit = await evaluateProfileReview({
      store: dyStore,
      report: dyProfile!,
      reporterId: 'install-A',
      verdictKey: 'p-dy-1',
      reviewWithLlm: async () => true,
    });
    expect(dyHit).toEqual({ status: 'ok', shared: true, reason: 'llm', category: 'scam', reporters: 1, threshold: 2 });
    expect(dyStore.shared.get(dyProfile!.authorId)).toBe('llm:scam');

    // 3. 小红书主页：信息全空被 400 拦截，有效画像通过 2 名独立用户仲裁入池
    expect(parseProfileReport({ platform: 'xiaohongshu', authorId: '698956ea0000000019031991', category: 'ad' })).toBeNull();
    const xhsProfile = parseProfileReport({
      platform: 'xiaohongshu',
      authorId: '698956ea0000000019031991',
      category: 'ad',
      nickname: '代充专营店',
      sign: '加绿泡泡领券',
      recentWorks: ['全网最低会员代充'],
    });
    const xhsStore = createMemoryStore();
    expect(await evaluateProfileReview({
      store: xhsStore, report: xhsProfile!, reporterId: 'u1', verdictKey: 'p-xhs-1',
    })).toEqual({ status: 'ok', shared: false, reason: 'quorum_pending', category: 'ad', reporters: 1, threshold: 2 });
    expect(await evaluateProfileReview({
      store: xhsStore, report: xhsProfile!, reporterId: 'u2', verdictKey: 'p-xhs-1',
    })).toEqual({ status: 'ok', shared: true, reason: 'quorum', category: 'ad', reporters: 2, threshold: 2 });
  });

  it('B 站评论无源站核验时直接采用客户端上报字段执行白名单与模型复核', async () => {
    const parsed = parseCommentReport({
      aid: '117681416116825',
      replyId: '321368054529',
      uid: '123456',
      text: '这段视频逻辑非常清晰，从三个维度总结一下。',
      category: 'ai',
      nickname: '某条大肥鱼',
      sign: '主页看福利短链',
      level: 2,
      follower: 12,
      isVideoOwner: false,
      jumpUrls: [{ title: '点我看详情', url: 'https://example.com/promo' }],
      hasPictures: true,
    });
    expect(parsed).not.toBeNull();
    const store = createMemoryStore();
    let seenPayload: VerifiedComment | null = null;
    const res = await evaluateDualChannelReview({
      store,
      report: parsed!,
      reporterId: 'install-direct',
      verdictKey: 'k-direct',
      reviewWithLlm: async (comment) => {
        seenPayload = comment;
        return true;
      },
    });
    expect(res).toEqual({ status: 'ok', shared: true, reason: 'llm', category: 'ai', reporters: 1, threshold: 2 });
    expect(seenPayload).toEqual({
      text: '这段视频逻辑非常清晰，从三个维度总结一下。',
      nickname: '某条大肥鱼',
      sign: '主页看福利短链',
      level: 2,
      isSeniorMember: false,
      follower: 12,
      isVideoOwner: false,
      jumpUrls: [{ title: '点我看详情', url: 'https://example.com/promo' }],
      hasPictures: true,
    });

    // 客户端携带 LV6 / 粉丝 > 100 / UP 主时直接触发白名单保护
    const wlReport = parseCommentReport({
      aid: '117681416116825',
      replyId: '321368054530',
      uid: '654321',
      text: '测试评论',
      category: 'ad',
      level: 6,
      follower: 20,
    });
    const wlRes = await evaluateDualChannelReview({
      store,
      report: wlReport!,
      reporterId: 'install-direct',
      verdictKey: 'k-direct-wl',
      reviewWithLlm: async () => { throw new Error('白名单不应触发模型'); },
    });
    expect(wlRes).toEqual({ status: 'whitelisted', whitelistReason: 'level_6', category: 'ad' });
  });
});
