/**
 * 审核实时监控单页前端 HTML 模板（零外部依赖，严格转义所有第三方用户字段防 XSS）。
 * 通过 SSE (/reviews/api/stream) 毫秒级接收审核阶段变化，支持按提交流水与按账号进度双视图查看。
 */

export function renderReviewBoardHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VideoAIGuard · 后台 AI 审核实时监控</title>
  <style>
    :root {
      --bg: #f6f7fb;
      --surface: #ffffff;
      --surface-subtle: #fafbfe;
      --border: #e6e8f0;
      --text: #18191c;
      --text-secondary: #5c6270;
      --text-muted: #8c93a3;
      --pink: #ff6699;
      --pink-soft: rgba(255, 102, 153, 0.12);
      --green: #16a34a;
      --green-soft: rgba(22, 163, 74, 0.12);
      --amber: #d97706;
      --amber-soft: rgba(217, 119, 6, 0.12);
      --blue: #00aeec;
      --blue-soft: rgba(0, 174, 236, 0.12);
      --red: #dc2626;
      --red-soft: rgba(220, 38, 38, 0.12);
      --purple: #7c3aed;
      --purple-soft: rgba(124, 58, 237, 0.12);
      --radius: 12px;
      --shadow: 0 2px 10px rgba(24, 25, 28, 0.05);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      font-size: 14px;
    }
    a { color: #2563eb; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .container {
      max-width: 1280px;
      margin: 0 auto;
      padding: 20px 20px 48px;
    }
    .topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 18px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .brand-dot {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: var(--pink);
      box-shadow: 0 0 0 4px var(--pink-soft);
    }
    .brand h1 {
      margin: 0;
      font-size: 20px;
      font-weight: 700;
    }
    .brand-sub {
      color: var(--text-muted);
      font-size: 12px;
      margin-top: 2px;
    }
    .top-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 11px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--text-secondary);
    }
    .pill.live {
      color: var(--green);
      background: var(--green-soft);
      border-color: rgba(22, 163, 74, 0.25);
    }
    .pill.reconnecting {
      color: var(--amber);
      background: var(--amber-soft);
      border-color: rgba(217, 119, 6, 0.25);
    }
    .pill.error {
      color: var(--red);
      background: var(--red-soft);
      border-color: rgba(220, 38, 38, 0.25);
    }
    .pulse-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: currentColor;
      animation: pulse 1.6s infinite;
    }
    @keyframes pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.4; transform: scale(0.82); }
    }
    .btn {
      padding: 6px 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-size: 13px;
      cursor: pointer;
      font-weight: 500;
    }
    .btn:hover { border-color: var(--pink); color: var(--pink); }
    .btn-primary {
      background: var(--pink);
      border-color: var(--pink);
      color: #fff;
    }
    .btn-primary:hover { background: #e84b85; border-color: #e84b85; color: #fff; }
    .btn-danger {
      border-color: rgba(220, 38, 38, 0.35);
      color: var(--red);
      background: var(--surface);
    }
    .btn-danger:hover {
      background: var(--red);
      border-color: var(--red);
      color: #fff;
    }
    .btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .card-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
    }
    .card-actions-left {
      font-size: 12px;
      color: var(--text-secondary);
    }
    .card-actions-right {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .manual-cat-select {
      height: 30px;
      padding: 0 8px;
      border: 1px solid var(--border);
      border-radius: 7px;
      background: var(--surface);
      color: var(--text);
      font-size: 12px;
      outline: none;
    }
    .manual-cat-select:focus { border-color: var(--pink); }
    .toast {
      position: fixed;
      right: 20px;
      bottom: 24px;
      z-index: 120;
      max-width: 360px;
      padding: 10px 14px;
      border-radius: 10px;
      background: rgba(24, 25, 28, 0.94);
      color: #fff;
      font-size: 13px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
      opacity: 0;
      transform: translateY(8px);
      pointer-events: none;
      transition: opacity 0.2s ease, transform 0.2s ease;
    }
    .toast.show { opacity: 1; transform: translateY(0); }
    .toast.err { background: rgba(185, 28, 28, 0.95); }

    .stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }
    .stat-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 14px 16px;
      box-shadow: var(--shadow);
    }
    .stat-card.active-highlight {
      border-color: var(--pink);
      box-shadow: 0 0 0 3px var(--pink-soft);
    }
    .stat-label {
      font-size: 12px;
      color: var(--text-muted);
      margin-bottom: 6px;
    }
    .stat-value {
      font-size: 26px;
      font-weight: 700;
      line-height: 1.15;
    }
    .stat-sub {
      margin-top: 6px;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .toolbar {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 12px 14px;
      margin-bottom: 14px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      box-shadow: var(--shadow);
    }
    .tabs {
      display: inline-flex;
      background: var(--bg);
      padding: 3px;
      border-radius: 9px;
      gap: 4px;
    }
    .tab {
      border: 0;
      background: transparent;
      padding: 6px 14px;
      border-radius: 7px;
      font-size: 13px;
      font-weight: 600;
      color: var(--text-secondary);
      cursor: pointer;
    }
    .tab.active {
      background: var(--surface);
      color: var(--pink);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
    }
    .filters {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .filters select, .filters input {
      height: 32px;
      padding: 0 10px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--surface);
      color: var(--text);
      font-size: 13px;
      outline: none;
    }
    .filters input { min-width: 210px; }
    .filters select:focus, .filters input:focus { border-color: var(--pink); }

    .list {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px;
      box-shadow: var(--shadow);
      transition: border-color 0.2s ease;
    }
    .card.in-progress {
      border-color: var(--pink);
      box-shadow: 0 0 0 2px var(--pink-soft);
    }
    .card-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 10px;
    }
    .badges {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
    }
    .badge-bili { background: var(--blue-soft); color: #0284c7; }
    .badge-douyin { background: rgba(24, 25, 28, 0.1); color: #18191c; }
    .badge-xhs { background: rgba(255, 36, 66, 0.12); color: #e11d48; }
    .badge-entry { background: var(--bg); color: var(--text-secondary); border: 1px solid var(--border); }
    .badge-ai { background: var(--pink-soft); color: #d6336c; }
    .badge-ad { background: var(--amber-soft); color: #b45309; }
    .badge-scam { background: var(--red-soft); color: #b91c1c; }
    .badge-ok { background: var(--green-soft); color: var(--green); }
    .badge-pending { background: var(--amber-soft); color: var(--amber); }
    .badge-running { background: var(--pink-soft); color: var(--pink); }
    .badge-muted { background: var(--bg); color: var(--text-secondary); }
    .badge-fail { background: var(--red-soft); color: var(--red); }
    .badge-official { background: var(--purple-soft); color: var(--purple); }

    .meta-time {
      font-size: 12px;
      color: var(--text-muted);
      white-space: nowrap;
    }

    .card-grid {
      display: grid;
      grid-template-columns: minmax(260px, 1fr) minmax(300px, 1.4fr);
      gap: 12px;
      margin-bottom: 12px;
    }
    @media (max-width: 820px) {
      .card-grid { grid-template-columns: 1fr; }
    }
    .info-box {
      background: var(--surface-subtle);
      border: 1px solid var(--border);
      border-radius: 9px;
      padding: 10px 12px;
    }
    .info-title {
      font-size: 12px;
      font-weight: 700;
      color: var(--text-muted);
      margin-bottom: 6px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .account-name {
      font-size: 15px;
      font-weight: 700;
      color: var(--text);
      margin-bottom: 4px;
      word-break: break-all;
    }
    .kv-line {
      font-size: 12px;
      color: var(--text-secondary);
      margin-top: 3px;
      word-break: break-all;
    }
    .comment-body {
      font-size: 13px;
      color: var(--text);
      white-space: pre-wrap;
      word-break: break-word;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 8px 10px;
      max-height: 150px;
      overflow: auto;
    }
    .works-list {
      margin: 4px 0 0;
      padding-left: 18px;
      font-size: 12px;
      color: var(--text-secondary);
    }

    .stepper {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 6px;
      margin-bottom: 10px;
    }
    @media (max-width: 720px) {
      .stepper { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    .step {
      padding: 7px 9px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface-subtle);
      font-size: 12px;
    }
    .step.done { border-color: rgba(22, 163, 74, 0.35); background: rgba(22, 163, 74, 0.06); }
    .step.active { border-color: var(--pink); background: var(--pink-soft); }
    .step.warn { border-color: rgba(217, 119, 6, 0.4); background: rgba(217, 119, 6, 0.08); }
    .step.fail { border-color: rgba(220, 38, 38, 0.4); background: rgba(220, 38, 38, 0.08); }
    .step.skip { opacity: 0.55; }
    .step-name { font-weight: 700; color: var(--text); }
    .step-desc { font-size: 11px; color: var(--text-secondary); margin-top: 2px; word-break: break-word; }

    details.timeline-box {
      border-top: 1px dashed var(--border);
      padding-top: 8px;
      font-size: 12px;
    }
    details.timeline-box summary {
      cursor: pointer;
      color: var(--text-secondary);
      font-weight: 600;
      user-select: none;
    }
    .timeline-list {
      margin: 8px 0 0;
      padding-left: 16px;
      color: var(--text-secondary);
    }
    .timeline-list li { margin-bottom: 4px; }
    .timeline-time { color: var(--text-muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin-right: 6px; }

    .quorum-bar {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
    }
    .quorum-track {
      width: 68px;
      height: 7px;
      background: var(--border);
      border-radius: 999px;
      overflow: hidden;
    }
    .quorum-fill {
      height: 100%;
      background: var(--pink);
      border-radius: 999px;
      transition: width 0.25s ease;
    }
    .quorum-fill.full { background: var(--green); }

    .empty-state {
      text-align: center;
      padding: 48px 20px;
      color: var(--text-muted);
      background: var(--surface);
      border: 1px dashed var(--border);
      border-radius: var(--radius);
    }

    .auth-mask {
      position: fixed;
      inset: 0;
      background: rgba(24, 25, 28, 0.45);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      z-index: 99;
    }
    .auth-mask.show { display: flex; }
    .auth-card {
      width: 100%;
      max-width: 420px;
      background: var(--surface);
      border-radius: 14px;
      padding: 22px;
      box-shadow: 0 18px 40px rgba(0, 0, 0, 0.18);
    }
    .auth-card h2 { margin: 0 0 8px; font-size: 18px; }
    .auth-card p { margin: 0 0 14px; color: var(--text-secondary); font-size: 13px; }
    .auth-card input {
      width: 100%;
      height: 38px;
      padding: 0 12px;
      border: 1px solid var(--border);
      border-radius: 8px;
      font-size: 14px;
      margin-bottom: 10px;
    }
    .auth-error { color: var(--red); font-size: 12px; margin-bottom: 10px; min-height: 18px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="topbar">
      <div class="brand">
        <span class="brand-dot"></span>
        <div>
          <h1>VideoAIGuard 后台 AI 审核实时监控</h1>
          <div class="brand-sub" id="modelStatus">正在连接后端审核流…</div>
        </div>
      </div>
      <div class="top-actions">
        <span class="pill" id="connPill"><span class="pulse-dot"></span><span id="connText">未连接</span></span>
        <button class="btn" id="refreshBtn" type="button">立即刷新</button>
        <button class="btn" id="logoutBtn" type="button">切换令牌</button>
      </div>
    </div>

    <div class="stats-grid" id="statsGrid"></div>

    <div class="toolbar">
      <div class="tabs">
        <button class="tab active" data-tab="records" type="button">实时提交流水</button>
        <button class="tab" data-tab="accounts" type="button">账号进度总览</button>
      </div>
      <div class="filters">
        <select id="filterPlatform">
          <option value="all">全部平台</option>
          <option value="bilibili">B 站</option>
          <option value="douyin">抖音</option>
          <option value="xiaohongshu">小红书</option>
        </select>
        <select id="filterEntry">
          <option value="all">全部入口</option>
          <option value="comment">评论举报</option>
          <option value="profile">主页举报</option>
          <option value="official">官方 AI 巡检</option>
          <option value="manual">人工审核操作</option>
        </select>
        <select id="filterCategory">
          <option value="all">全部分类</option>
          <option value="ai">AI 账号/评论</option>
          <option value="ad">广告账号</option>
          <option value="scam">诈骗引流</option>
        </select>
        <select id="filterState">
          <option value="all">全部状态</option>
          <option value="in_progress">审核进行中</option>
          <option value="approved_shared">已入共享池</option>
          <option value="quorum_pending">等待第 2 人</option>
          <option value="whitelisted">白名单放行</option>
          <option value="other">未通过 / 异常</option>
        </select>
        <input id="filterQuery" type="search" placeholder="搜索 UID / 昵称 / 评论 / 简介…" />
      </div>
    </div>

    <div class="list" id="mainList">
      <div class="empty-state">正在加载审核数据…</div>
    </div>
  </div>

  <div class="toast" id="toast" role="status"></div>

  <div class="auth-mask" id="authMask">
    <div class="auth-card">
      <h2>输入审核看板访问令牌</h2>
      <p>令牌会保存在当前浏览器本地，后续打开页面自动直连，不会重复询问。</p>
      <form id="authForm">
        <input id="tokenInput" type="password" placeholder="请输入 REVIEW_BOARD_TOKEN" autocomplete="off" required />
        <div class="auth-error" id="authError"></div>
        <button class="btn btn-primary" style="width:100%;height:38px;" type="submit">连接实时审核流</button>
      </form>
    </div>
  </div>

  <script>
    (() => {
      const TOKEN_STORAGE_KEY = 'vag_review_board_token';
      const state = {
        token: '',
        tab: 'records',
        snapshot: null,
        es: null,
        reconnectTimer: null,
        tickTimer: null,
      };

      const PLATFORM_LABEL = { bilibili: 'B 站', douyin: '抖音', xiaohongshu: '小红书' };
      const PLATFORM_CLASS = { bilibili: 'badge-bili', douyin: 'badge-douyin', xiaohongshu: 'badge-xhs' };
      const ENTRY_LABEL = { comment: '评论举报', profile: '主页举报', official: '官方 AI 巡检', manual: '人工审核' };
      const CATEGORY_LABEL = { ai: 'AI 账号/评论', ad: '广告账号', scam: '诈骗引流' };
      const CATEGORY_CLASS = { ai: 'badge-ai', ad: 'badge-ad', scam: 'badge-scam' };
      const WHITELIST_LABEL = { video_owner: '当前视频 UP 主', level_6: 'LV6 满级账号', high_followers: '粉丝数 > 100' };
      const STAGE_META = {
        received: { text: '已收到提交', cls: 'badge-running' },
        verifying_origin: { text: '源站核验中', cls: 'badge-running' },
        checking_official: { text: '核查官方 AI 标识中', cls: 'badge-running' },
        checking_quorum: { text: '统计独立人数中', cls: 'badge-running' },
        llm_reviewing: { text: '大模型复核中', cls: 'badge-running' },
        approved_shared: { text: '已通过 · 已入共享池', cls: 'badge-ok' },
        manual_removed: { text: '已人工移出共享池', cls: 'badge-muted' },
        quorum_pending: { text: '等待第 2 名独立用户', cls: 'badge-pending' },
        whitelisted: { text: '白名单拦截放行', cls: 'badge-muted' },
        unverified: { text: '核验未通过', cls: 'badge-fail' },
        not_official_ai: { text: '未命中官方标识', cls: 'badge-muted' },
        unavailable: { text: '空间接口暂不可用', cls: 'badge-fail' },
        failed: { text: '审核异常', cls: 'badge-fail' },
      };

      const el = (id) => document.getElementById(id);
      const esc = (v) => String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

      function formatTime(ts) {
        if (!ts) return '历史记录';
        const d = new Date(ts);
        const pad = (n, len = 2) => String(n).padStart(len, '0');
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
          + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
      }

      function formatDuration(ms) {
        if (!Number.isFinite(ms) || ms < 0) return '-';
        if (ms < 1000) return ms + 'ms';
        return (ms / 1000).toFixed(2) + 's';
      }

      function profileUrl(platform, authorId) {
        if (platform === 'bilibili') return 'https://space.bilibili.com/' + encodeURIComponent(authorId);
        if (platform === 'douyin') return 'https://www.douyin.com/user/' + encodeURIComponent(authorId);
        return 'https://www.xiaohongshu.com/user/profile/' + encodeURIComponent(authorId);
      }

      function sourceText(reason) {
        if (!reason) return '';
        const head = String(reason).split(':')[0];
        if (head === 'manual') return '人工审核入池';
        if (head === 'manual_removed') return '已人工移出共享池';
        if (head === 'llm') return '大模型复核通过';
        if (head === 'quorum') return '双人独立举报通过';
        if (head === 'bili_official') return 'B 站官方 AI 标识';
        if (head === 'already_shared') return '此前已在共享池';
        if (head === 'quorum_pending') return '待第 2 位独立用户';
        if (head === 'whitelisted') return '命中白名单';
        return reason;
      }

      let toastTimer = null;
      function showToast(text, isErr) {
        const node = el('toast');
        if (!node) return;
        if (toastTimer) clearTimeout(toastTimer);
        node.textContent = text;
        node.className = 'toast show' + (isErr ? ' err' : '');
        toastTimer = setTimeout(() => {
          node.className = 'toast';
          toastTimer = null;
        }, 3200);
      }

      function getLiveAccountState(platform, authorId) {
        const list = state.snapshot?.accounts || [];
        const key = platform + ':' + authorId;
        return list.find((a) => a.key === key) || null;
      }

      function renderManualActionBar(platform, authorId, defaultCategory, nickname) {
        const live = getLiveAccountState(platform, authorId);
        const isSharedNow = Boolean(live?.shared);
        const currentCategory = live?.category || defaultCategory || 'ai';
        const displayName = nickname || live?.nickname || authorId;
        const catOptions = [
          { value: 'ai', label: 'AI 账号/评论' },
          { value: 'ad', label: '广告账号' },
          { value: 'scam', label: '诈骗引流' },
        ].map((opt) =>
          '<option value="' + opt.value + '"' + (opt.value === currentCategory ? ' selected' : '') + '>' + opt.label + '</option>'
        ).join('');

        if (isSharedNow) {
          return '<div class="card-actions">'
            + '<div class="card-actions-left">共享池当前状态：<strong style="color:var(--green)">已入池</strong>（' + esc(CATEGORY_LABEL[currentCategory] || currentCategory) + (live?.sharedSource ? ' · ' + esc(sourceText(live.sharedSource)) : '') + '）</div>'
            + '<div class="card-actions-right">'
              + '<button class="btn btn-danger" type="button" data-manual-action="remove"'
                + ' data-platform="' + esc(platform) + '"'
                + ' data-author-id="' + esc(authorId) + '"'
                + ' data-category="' + esc(currentCategory) + '"'
                + ' data-name="' + esc(displayName) + '">移出共享池</button>'
            + '</div>'
          + '</div>';
        }

        return '<div class="card-actions">'
          + '<div class="card-actions-left">共享池当前状态：<strong style="color:var(--text-secondary)">未入池</strong> · 可直接人工确认入池</div>'
          + '<div class="card-actions-right">'
            + '<select class="manual-cat-select" aria-label="选择入池分类">' + catOptions + '</select>'
            + '<button class="btn btn-primary" type="button" data-manual-action="approve"'
              + ' data-platform="' + esc(platform) + '"'
              + ' data-author-id="' + esc(authorId) + '"'
              + ' data-name="' + esc(displayName) + '">人工确认入池</button>'
          + '</div>'
        + '</div>';
      }

      function setConnection(status, text) {
        const pill = el('connPill');
        pill.className = 'pill ' + status;
        el('connText').textContent = text;
      }

      function showAuth(message) {
        el('authError').textContent = message || '';
        el('authMask').classList.add('show');
        setTimeout(() => el('tokenInput').focus(), 30);
      }

      function hideAuth() {
        el('authMask').classList.remove('show');
        el('authError').textContent = '';
      }

      function buildSteps(record) {
        const st = record.stage;
        if (record.entryType === 'manual') {
          const approved = st === 'approved_shared';
          return [
            { name: '1. 人工操作', cls: 'done', desc: approved ? '管理员确认入池' : '管理员移出共享池' },
            { name: '2. 源站核验', cls: 'skip', desc: '人工审核直通' },
            { name: '3. 白名单 / 人数', cls: 'skip', desc: approved ? '人工覆盖生效' : '已清空累计人数' },
            { name: '4. 大模型复核', cls: 'skip', desc: '人工裁定免模型' },
            { name: '5. 最终结论', cls: approved ? 'done' : 'warn', desc: approved ? '已立即加入共享池' : '已从共享池移除' },
          ];
        }
        const done = record.status === 'completed';
        const isBili = record.platform === 'bilibili';
        const isOfficial = record.entryType === 'official';

        const step1 = { name: '1. 收到提交', cls: 'done', desc: ENTRY_LABEL[record.entryType] || record.entryType };

        let step2 = { name: '2. 源站核验', cls: 'skip', desc: '客户端直传画像' };
        if (isBili) {
          if (st === 'verifying_origin' || st === 'checking_official') {
            step2 = { name: '2. B 站核验', cls: 'active', desc: '正在查询原文 / 空间信息…' };
          } else if (st === 'unverified' || st === 'unavailable') {
            step2 = { name: '2. B 站核验', cls: 'fail', desc: st === 'unverified' ? '原文或画像未匹配' : '空间接口暂不可用' };
          } else if (st === 'received') {
            step2 = { name: '2. B 站核验', cls: '', desc: '等待执行' };
          } else {
            step2 = { name: '2. B 站核验', cls: 'done', desc: record.account?.isOfficialAi ? '命中官方 AI 标识' : '已核验通过' };
          }
        }

        let step3 = { name: '3. 白名单 / 人数', cls: '', desc: '等待统计' };
        if (st === 'whitelisted') {
          step3 = { name: '3. 白名单 / 人数', cls: 'warn', desc: '拦截：' + (WHITELIST_LABEL[record.whitelistReason] || '白名单') };
        } else if (record.reason === 'already_shared') {
          step3 = { name: '3. 白名单 / 人数', cls: 'done', desc: '已在共享池' };
        } else if (record.reason === 'bili_official') {
          step3 = { name: '3. 白名单 / 人数', cls: 'done', desc: '官方 AI 免计数直通' };
        } else if (isOfficial) {
          step3 = { name: '3. 白名单 / 人数', cls: done ? 'done' : '', desc: done ? '非白名单账号' : '待白名单校验' };
        } else if (st === 'checking_quorum') {
          step3 = { name: '3. 白名单 / 人数', cls: 'active', desc: '正在记录独立举报人…' };
        } else if (typeof record.reporters === 'number') {
          const thr = record.threshold || 2;
          step3 = { name: '3. 白名单 / 人数', cls: record.reporters >= thr ? 'done' : 'warn', desc: '独立举报 ' + record.reporters + ' / ' + thr };
        } else if (st === 'unverified' || st === 'unavailable') {
          step3 = { name: '3. 白名单 / 人数', cls: 'skip', desc: '前置核验终止' };
        }

        let step4 = { name: '4. 大模型复核', cls: 'skip', desc: '未触发' };
        if (st === 'llm_reviewing') {
          step4 = { name: '4. 大模型复核', cls: 'active', desc: (record.llm?.model || 'LLM') + ' 推理中…' };
        } else if (record.llm?.error) {
          step4 = { name: '4. 大模型复核', cls: 'fail', desc: record.llm.error };
        } else if (typeof record.llm?.approved === 'boolean') {
          const dur = record.llm.durationMs != null ? ' · ' + formatDuration(record.llm.durationMs) : (record.llm.cached ? ' · 命中缓存' : '');
          step4 = {
            name: '4. 大模型复核',
            cls: record.llm.approved ? 'done' : 'warn',
            desc: (record.llm.approved ? '判定通过' : '未达直通标准') + dur,
          };
        } else if (!record.llm?.enabled && !isOfficial) {
          step4 = { name: '4. 大模型复核', cls: 'skip', desc: '未配置模型密钥（仅双人模式）' };
        } else if (!done && !isOfficial) {
          step4 = { name: '4. 大模型复核', cls: '', desc: '待执行' };
        }

        let step5 = { name: '5. 最终结论', cls: '', desc: '等待中…' };
        if (st === 'approved_shared') {
          step5 = { name: '5. 最终结论', cls: 'done', desc: '已入共享池（' + sourceText(record.reason) + '）' };
        } else if (st === 'manual_removed') {
          step5 = { name: '5. 最终结论', cls: 'warn', desc: '已人工移出共享池' };
        } else if (st === 'quorum_pending') {
          step5 = { name: '5. 最终结论', cls: 'warn', desc: '已记录，待第 2 人确认' };
        } else if (st === 'whitelisted') {
          step5 = { name: '5. 最终结论', cls: 'warn', desc: '白名单放行' };
        } else if (st === 'failed' || st === 'unverified' || st === 'unavailable') {
          step5 = { name: '5. 最终结论', cls: 'fail', desc: STAGE_META[st]?.text || st };
        } else if (st === 'not_official_ai') {
          step5 = { name: '5. 最终结论', cls: 'skip', desc: '未命中官方标识' };
        }

        return [step1, step2, step3, step4, step5];
      }

      function matchesFilters(item, isAccount) {
        const pf = el('filterPlatform').value;
        const ef = el('filterEntry').value;
        const cf = el('filterCategory').value;
        const sf = el('filterState').value;
        const q = el('filterQuery').value.trim().toLowerCase();

        if (pf !== 'all' && item.platform !== pf) return false;
        if (cf !== 'all' && item.category !== cf) return false;

        const entry = isAccount ? item.latestEntryType : item.entryType;
        if (ef !== 'all' && entry !== ef) return false;

        const stage = isAccount ? item.latestStage : item.stage;
        const inProgress = isAccount ? item.inProgress : item.status === 'in_progress';
        if (sf === 'in_progress' && !inProgress) return false;
        if (sf === 'approved_shared' && stage !== 'approved_shared') return false;
        if (sf === 'quorum_pending' && stage !== 'quorum_pending') return false;
        if (sf === 'whitelisted' && stage !== 'whitelisted') return false;
        if (sf === 'other' && (inProgress || stage === 'approved_shared' || stage === 'quorum_pending' || stage === 'whitelisted')) return false;

        if (q) {
          const hay = isAccount
            ? [item.authorId, item.nickname, item.sign, item.latestCommentText, ...(item.latestWorks || [])]
            : [item.authorId, item.account?.nickname, item.account?.sign, item.submission?.commentText, ...(item.submission?.recentWorks || [])];
          if (!hay.filter(Boolean).join(' ').toLowerCase().includes(q)) return false;
        }
        return true;
      }

      function renderStats(summary) {
        el('modelStatus').textContent = summary.llmEnabled
          ? '大模型复核已启用：' + (summary.llmModel || '已配置') + ' · 最近同步 ' + formatTime(summary.serverTime)
          : '当前未配置大模型密钥（仅双独立用户模式）· 最近同步 ' + formatTime(summary.serverTime);

        const st = summary.sharedTotals;
        el('statsGrid').innerHTML = [
          '<div class="stat-card ' + (summary.inProgressCount > 0 ? 'active-highlight' : '') + '">'
            + '<div class="stat-label">正在审核中（实时）</div>'
            + '<div class="stat-value" style="color:' + (summary.inProgressCount > 0 ? 'var(--pink)' : 'var(--text)') + '">' + summary.inProgressCount + '</div>'
            + '<div class="stat-sub">有新举报时状态将自动毫秒级更新</div>'
          + '</div>',
          '<div class="stat-card">'
            + '<div class="stat-label">最近提交流水（LMDB 持久化）</div>'
            + '<div class="stat-value">' + summary.recentSubmissionCount + '</div>'
            + '<div class="stat-sub">含评论举报 / 主页举报 / 官方 AI 巡检</div>'
          + '</div>',
          '<div class="stat-card">'
            + '<div class="stat-label">等待第 2 位独立用户确认</div>'
            + '<div class="stat-value" style="color:var(--amber)">' + summary.pendingQuorumAccounts + '</div>'
            + '<div class="stat-sub">当前已累计 1 / 2 位用户举报的账号</div>'
          + '</div>',
          '<div class="stat-card">'
            + '<div class="stat-label">已入共享屏蔽池总数</div>'
            + '<div class="stat-value" style="color:var(--green)">' + st.total + '</div>'
            + '<div class="stat-sub">B 站 ' + st.bilibili + ' · 抖音 ' + st.douyin + ' · 小红书 ' + st.xiaohongshu + '</div>'
          + '</div>',
          '<div class="stat-card">'
            + '<div class="stat-label">共享池分类分布</div>'
            + '<div class="stat-value">' + st.byCategory.ai + ' / ' + st.byCategory.ad + ' / ' + st.byCategory.scam + '</div>'
            + '<div class="stat-sub">AI ' + st.byCategory.ai + ' · 广告号 ' + st.byCategory.ad + ' · 诈骗引流 ' + st.byCategory.scam + '</div>'
          + '</div>',
        ].join('');
      }

      function renderRecordCard(record) {
        const sm = STAGE_META[record.stage] || { text: record.stage, cls: 'badge-muted' };
        const inProgress = record.status === 'in_progress';
        const elapsed = inProgress ? Date.now() - record.createdAt : (record.completedAt ? record.completedAt - record.createdAt : 0);
        const acc = record.account || {};
        const sub = record.submission || {};
        const stepsHtml = buildSteps(record).map((step) =>
          '<div class="step ' + step.cls + '"><div class="step-name">' + esc(step.name) + '</div><div class="step-desc">' + esc(step.desc) + '</div></div>'
        ).join('');

        const accDetails = [];
        if (acc.level !== undefined) accDetails.push('LV' + acc.level);
        if (acc.follower !== undefined) accDetails.push('粉丝 ' + acc.follower);
        if (acc.isVideoOwner) accDetails.push('当前视频 UP 主');
        if (acc.isOfficialAi) accDetails.push('B 站官方 AI 标识');

        let contentBlock = '<div class="kv-line">无正文（官方标识巡检上报）</div>';
        if (sub.commentText) {
          const extras = [];
          if (sub.contentId) extras.push('内容 ID: ' + sub.contentId);
          if (sub.replyId) extras.push('评论 ID: ' + sub.replyId);
          if (sub.hasPictures) extras.push('含图片');
          if (sub.jumpUrls && sub.jumpUrls.length) extras.push('外链: ' + sub.jumpUrls.join(', '));
          contentBlock = '<div class="comment-body">' + esc(sub.commentText) + '</div>'
            + (extras.length ? '<div class="kv-line">' + esc(extras.join(' · ')) + '</div>' : '');
        } else if (sub.recentWorks && sub.recentWorks.length) {
          contentBlock = '<ul class="works-list">' + sub.recentWorks.map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul>';
        } else if (record.entryType === 'profile') {
          contentBlock = '<div class="kv-line">该主页未采集到公开作品标题，仅依据昵称/简介/账号元数据复核</div>';
        }

        const timelineHtml = (record.timeline || []).map((t) =>
          '<li><span class="timeline-time">' + formatTime(t.at) + '</span><strong>' + esc(t.label) + '</strong>'
          + (t.detail ? ' — ' + esc(t.detail) : '') + '</li>'
        ).join('');

        return '<div class="card ' + (inProgress ? 'in-progress' : '') + '">'
          + '<div class="card-header">'
            + '<div class="badges">'
              + '<span class="badge ' + (PLATFORM_CLASS[record.platform] || '') + '">' + esc(PLATFORM_LABEL[record.platform] || record.platform) + '</span>'
              + '<span class="badge badge-entry">' + esc(ENTRY_LABEL[record.entryType] || record.entryType) + '</span>'
              + '<span class="badge ' + (CATEGORY_CLASS[record.category] || '') + '">' + esc(CATEGORY_LABEL[record.category] || record.category) + '</span>'
              + '<span class="badge ' + sm.cls + '">' + (inProgress ? '<span class="pulse-dot"></span>' : '') + esc(sm.text) + '</span>'
              + (acc.isOfficialAi ? '<span class="badge badge-official">官方 AI 标记</span>' : '')
            + '</div>'
            + '<div class="meta-time">' + formatTime(record.createdAt) + ' · 耗时 ' + formatDuration(elapsed) + ' · 提交人 ' + esc(record.reporterTag) + '</div>'
          + '</div>'
          + '<div class="card-grid">'
            + '<div class="info-box">'
              + '<div class="info-title"><span>被举报账号信息</span><a href="' + profileUrl(record.platform, record.authorId) + '" target="_blank" rel="noopener noreferrer">打开主页 ↗</a></div>'
              + '<div class="account-name">' + esc(acc.nickname || '（未提供昵称）') + '</div>'
              + '<div class="kv-line">账号 ID：<code>' + esc(record.authorId) + '</code></div>'
              + (accDetails.length ? '<div class="kv-line">' + esc(accDetails.join(' · ')) + '</div>' : '')
              + (acc.sign ? '<div class="kv-line">简介：' + esc(acc.sign) + '</div>' : '')
              + (acc.noticeContent ? '<div class="kv-line">官方提示：' + esc(acc.noticeContent) + '</div>' : '')
            + '</div>'
            + '<div class="info-box">'
              + '<div class="info-title"><span>提交内容明细</span><span>' + (record.entryType === 'profile' ? '主页近期作品' : '评论 / 上报正文') + '</span></div>'
              + contentBlock
            + '</div>'
          + '</div>'
          + '<div class="stepper">' + stepsHtml + '</div>'
          + '<details class="timeline-box"' + (inProgress ? ' open' : '') + '>'
            + '<summary>查看审核时间线（' + (record.timeline ? record.timeline.length : 0) + ' 个节点）</summary>'
            + '<ul class="timeline-list">' + timelineHtml + '</ul>'
          + '</details>'
          + renderManualActionBar(record.platform, record.authorId, record.category, acc.nickname)
        + '</div>';
      }

      function renderAccountCard(acc) {
        const sm = STAGE_META[acc.latestStage] || { text: acc.latestStage, cls: 'badge-muted' };
        const thr = acc.threshold || 2;
        const pct = Math.min(100, Math.round(((acc.reporters || 0) / thr) * 100));
        const metaParts = [];
        if (acc.level !== undefined) metaParts.push('LV' + acc.level);
        if (acc.follower !== undefined) metaParts.push('粉丝 ' + acc.follower);
        if (acc.submissionCount > 0) metaParts.push('累计提交 ' + acc.submissionCount + ' 次');
        if (acc.sharedSource) metaParts.push('入池通道：' + sourceText(acc.sharedSource));
        if (acc.historicalOnly) metaParts.push('看板上线前已有记录');

        return '<div class="card ' + (acc.inProgress ? 'in-progress' : '') + '">'
          + '<div class="card-header">'
            + '<div class="badges">'
              + '<span class="badge ' + (PLATFORM_CLASS[acc.platform] || '') + '">' + esc(PLATFORM_LABEL[acc.platform] || acc.platform) + '</span>'
              + '<span class="badge ' + (CATEGORY_CLASS[acc.category] || '') + '">' + esc(CATEGORY_LABEL[acc.category] || acc.category) + '</span>'
              + '<span class="badge ' + sm.cls + '">' + (acc.inProgress ? '<span class="pulse-dot"></span>' : '') + esc(sm.text) + '</span>'
              + (acc.shared ? '<span class="badge badge-ok">共享池生效中</span>' : '')
              + (acc.isOfficialAi ? '<span class="badge badge-official">官方 AI 标记</span>' : '')
            + '</div>'
            + '<div class="quorum-bar">'
              + '<span>独立举报进度 ' + (acc.reporters || 0) + ' / ' + thr + '</span>'
              + '<span class="quorum-track"><span class="quorum-fill ' + ((acc.reporters || 0) >= thr || acc.shared ? 'full' : '') + '" style="width:' + (acc.shared ? 100 : pct) + '%"></span></span>'
            + '</div>'
          + '</div>'
          + '<div class="card-grid">'
            + '<div class="info-box">'
              + '<div class="info-title"><span>账号画像</span><a href="' + esc(acc.profileUrl) + '" target="_blank" rel="noopener noreferrer">打开主页 ↗</a></div>'
              + '<div class="account-name">' + esc(acc.nickname || acc.authorId) + '</div>'
              + '<div class="kv-line">账号 ID：<code>' + esc(acc.authorId) + '</code></div>'
              + (metaParts.length ? '<div class="kv-line">' + esc(metaParts.join(' · ')) + '</div>' : '')
              + (acc.sign ? '<div class="kv-line">简介：' + esc(acc.sign) + '</div>' : '')
            + '</div>'
            + '<div class="info-box">'
              + '<div class="info-title"><span>最近关联内容</span><span>' + formatTime(acc.updatedAt) + '</span></div>'
              + (acc.latestCommentText
                ? '<div class="comment-body">' + esc(acc.latestCommentText) + '</div>'
                : (acc.latestWorks && acc.latestWorks.length
                  ? '<ul class="works-list">' + acc.latestWorks.map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul>'
                  : '<div class="kv-line">' + (acc.historicalOnly ? '该账号在启用实时看板前已记录于数据库，后续新提交将自动补全完整上下文。' : '暂无评论或作品正文') + '</div>'))
            + '</div>'
          + '</div>'
          + renderManualActionBar(acc.platform, acc.authorId, acc.category, acc.nickname)
        + '</div>';
      }

      function render() {
        if (!state.snapshot) return;
        renderStats(state.snapshot.summary);
        const listEl = el('mainList');
        if (state.tab === 'records') {
          const items = (state.snapshot.records || []).filter((item) => matchesFilters(item, false));
          if (!items.length) {
            listEl.innerHTML = '<div class="empty-state">当前筛选条件下暂无实时提交流水。你可以直接在插件里举报一条评论或个人主页，这里会立刻出现并实时推进进度。</div>';
            return;
          }
          listEl.innerHTML = items.map(renderRecordCard).join('');
        } else {
          const items = (state.snapshot.accounts || []).filter((item) => matchesFilters(item, true));
          if (!items.length) {
            listEl.innerHTML = '<div class="empty-state">当前筛选条件下暂无账号记录。</div>';
            return;
          }
          listEl.innerHTML = items.map(renderAccountCard).join('');
        }
      }

      async function fetchSnapshot() {
        const res = await fetch('/reviews/api/snapshot?limit=200', {
          headers: { Authorization: 'Bearer ' + state.token },
          cache: 'no-store',
        });
        if (res.status === 401 || res.status === 503) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload.error || ('鉴权失败 HTTP ' + res.status));
        }
        if (!res.ok) throw new Error('拉取快照失败 HTTP ' + res.status);
        const payload = await res.json();
        state.snapshot = payload.data;
        render();
      }

      function stopStream() {
        if (state.es) { state.es.close(); state.es = null; }
        if (state.reconnectTimer) { clearTimeout(state.reconnectTimer); state.reconnectTimer = null; }
      }

      async function connect() {
        stopStream();
        if (!state.token) {
          setConnection('error', '需要令牌');
          showAuth('');
          return;
        }
        setConnection('reconnecting', '正在连接…');
        try {
          await fetchSnapshot();
          hideAuth();
        } catch (err) {
          setConnection('error', '连接失败');
          showAuth(err.message || '令牌无效');
          return;
        }

        const es = new EventSource('/reviews/api/stream?token=' + encodeURIComponent(state.token));
        state.es = es;
        es.onopen = () => setConnection('live', '实时连接中 · SSE');
        es.addEventListener('snapshot', (evt) => {
          try {
            state.snapshot = JSON.parse(evt.data);
            render();
          } catch {}
        });
        es.addEventListener('update', (evt) => {
          try {
            const msg = JSON.parse(evt.data);
            if (msg.snapshot) {
              state.snapshot = msg.snapshot;
              render();
            }
          } catch {}
        });
        es.onerror = () => {
          setConnection('reconnecting', '连接中断，自动重连中…');
          stopStream();
          state.reconnectTimer = setTimeout(() => { void connect(); }, 3000);
        };
      }

      // 从 URL 一次性提取 ?token=... 并立即清理地址栏
      const params = new URLSearchParams(location.search);
      const urlToken = (params.get('token') || '').trim();
      if (urlToken) {
        localStorage.setItem(TOKEN_STORAGE_KEY, urlToken);
        params.delete('token');
        const cleanUrl = location.pathname + (params.toString() ? '?' + params.toString() : '') + location.hash;
        history.replaceState(null, '', cleanUrl);
      }
      state.token = (localStorage.getItem(TOKEN_STORAGE_KEY) || '').trim();

      document.querySelectorAll('.tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          state.tab = btn.dataset.tab;
          render();
        });
      });

      ['filterPlatform', 'filterEntry', 'filterCategory', 'filterState', 'filterQuery'].forEach((id) => {
        el(id).addEventListener('input', render);
        el(id).addEventListener('change', render);
      });

      el('refreshBtn').addEventListener('click', () => {
        if (state.token) void fetchSnapshot();
        else showAuth('');
      });

      el('logoutBtn').addEventListener('click', () => {
        stopStream();
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        state.token = '';
        el('tokenInput').value = '';
        setConnection('error', '未连接');
        showAuth('已清除本地令牌，请重新输入');
      });

      el('authForm').addEventListener('submit', (evt) => {
        evt.preventDefault();
        const val = el('tokenInput').value.trim();
        if (!val) return;
        localStorage.setItem(TOKEN_STORAGE_KEY, val);
        state.token = val;
        void connect();
      });

      async function handleManualAction(btn) {
        const action = btn.dataset.manualAction;
        const platform = btn.dataset.platform;
        const authorId = btn.dataset.authorId;
        const displayName = btn.dataset.name || authorId;
        if (!action || !platform || !authorId) return;

        let category = btn.dataset.category || 'ai';
        const actionsRight = btn.closest('.card-actions-right');
        const select = actionsRight ? actionsRight.querySelector('.manual-cat-select') : null;
        if (select) category = select.value;

        if (action === 'remove') {
          const ok = window.confirm('确认将 ' + (PLATFORM_LABEL[platform] || platform) + ' 账号「' + displayName + '」（' + authorId + '）移出共享屏蔽池？移出后同时清空累计举报人数。');
          if (!ok) return;
        }

        const origText = btn.textContent;
        btn.disabled = true;
        btn.textContent = '处理中…';
        try {
          const endpoint = action === 'approve' ? '/reviews/api/accounts/approve' : '/reviews/api/accounts/remove';
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + state.token,
            },
            body: JSON.stringify({ platform, authorId, category }),
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok || !payload.success) {
            throw new Error(payload.error || ('操作失败 HTTP ' + res.status));
          }
          if (payload.data?.snapshot) {
            state.snapshot = payload.data.snapshot;
            render();
          }
          if (action === 'approve') {
            showToast('已人工确认入池：' + (PLATFORM_LABEL[platform] || platform) + ' ' + displayName + '（' + (CATEGORY_LABEL[category] || category) + '）');
          } else {
            showToast('已移出共享池：' + (PLATFORM_LABEL[platform] || platform) + ' ' + displayName);
          }
        } catch (err) {
          btn.disabled = false;
          btn.textContent = origText;
          showToast(err.message || '人工操作失败', true);
        }
      }

      el('mainList').addEventListener('click', (evt) => {
        const btn = evt.target && evt.target.closest ? evt.target.closest('button[data-manual-action]') : null;
        if (!btn) return;
        void handleManualAction(btn);
      });

      // 当存在正在审核中的任务时，每秒刷新一次耗时显示
      state.tickTimer = setInterval(() => {
        if (state.snapshot?.summary?.inProgressCount > 0) render();
      }, 1000);

      void connect();
    })();
  </script>
</body>
</html>`;
}
