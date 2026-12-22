/**
 * 双版本审核数据看板前端页面生成器（仅运行于自建服务器版后端）：
 * - renderPublicBoardHtml()：GET /reviews 公开只读展示版（数据概览、单调样条趋势曲线+交互浮层、环形分类与入池通道分布、分页共享池账号目录与实时动态）。
 * - renderAdminBoardHtml()：GET /reviews/admin 管理员控制台（HttpOnly 会话登录、人工审核入池/移出、趋势分析、后端运维监控与三层环境变量图形化配置中心）。
 */
import { SHARED_BOARD_CSS, SHARED_CHART_JS } from './review-board-charts';

const SHARED_FORMATTERS_JS = `
  const PLATFORM_LABEL = { bilibili: 'B 站', douyin: '抖音', xiaohongshu: '小红书' };
  const PLATFORM_CLASS = { bilibili: 'badge-bili', douyin: 'badge-douyin', xiaohongshu: 'badge-xhs' };
  const ENTRY_LABEL = { comment: '评论举报', profile: '主页举报', official: '官方 AI 巡检', manual: '人工审核' };
  const CATEGORY_LABEL = { ai: 'AI 账号/评论', ad: '广告账号', scam: '诈骗引流' };
  const CATEGORY_CLASS = { ai: 'badge-ai', ad: 'badge-ad', scam: 'badge-scam' };
  const WHITELIST_LABEL = { video_owner: '当前视频 UP 主', level_6: 'LV6 满级账号', high_followers: '粉丝数 > 100' };
  const STAGE_META = {
    received: { text: '已收到提交', cls: 'badge-running' },
    verifying_origin: { text: '源站核验中', cls: 'badge-running' },
    checking_official: { text: '核查官方 AI 标识', cls: 'badge-running' },
    checking_quorum: { text: '统计独立人数', cls: 'badge-running' },
    llm_reviewing: { text: '大模型复核中', cls: 'badge-running' },
    approved_shared: { text: '已入共享池', cls: 'badge-ok' },
    manual_removed: { text: '已人工移出', cls: 'badge-muted' },
    quorum_pending: { text: '待第 2 位独立用户', cls: 'badge-pending' },
    whitelisted: { text: '白名单放行', cls: 'badge-muted' },
    unverified: { text: '核验未通过', cls: 'badge-fail' },
    not_official_ai: { text: '非官方 AI 账号', cls: 'badge-muted' },
    unavailable: { text: '源站暂不可用', cls: 'badge-fail' },
    failed: { text: '审核异常', cls: 'badge-fail' },
  };

  function sourceText(reason) {
    if (!reason) return '历史归档';
    const raw = String(reason).trim();
    const head = raw.split(':')[0];
    if (head === 'llm') return '大模型复核';
    if (head === 'quorum') return '双人独立举报';
    if (head === 'bili_official') return 'B 站官方 AI 标识';
    if (head === 'manual') return '人工审核入池';
    if (head === 'manual_removed') return '已人工移出';
    if (head === 'already_shared') return '此前已在共享池';
    if (head === 'quorum_pending') return '待第 2 位独立用户';
    if (head === 'whitelisted') return '命中白名单';
    if (head === 'unverified') return '原文未匹配';
    if (head === 'not_official_ai') return '非官方 AI 账号';
    if (head === 'unavailable') return '源站暂不可用';
    if (head === 'error') return '复核异常';
    if (head === 'legacy' || head === '1' || head === 'true') return '历史归档';
    return '历史归档';
  }

  function compactId(id, maxLen = 22) {
    const s = String(id || '');
    if (s.length <= maxLen) return s;
    const head = Math.ceil((maxLen - 1) * 0.6);
    const tail = Math.max(4, maxLen - 1 - head);
    return s.slice(0, head) + '…' + s.slice(-tail);
  }

  function formatTime(ts) {
    if (!ts) return '历史累计';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
      + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function formatDuration(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '暂无';
    if (ms < 1000) return ms + 'ms';
    return (ms / 1000).toFixed(2) + 's';
  }

  function renderDistributionBars(st, ch) {
    const total = Math.max(0, st.total || 0);
    const catSegs = [
      { label: 'AI 账号/评论', value: st.byCategory.ai || 0, color: '#ff6699' },
      { label: '广告账号', value: st.byCategory.ad || 0, color: '#f59e0b' },
      { label: '诈骗引流', value: st.byCategory.scam || 0, color: '#ef4444' },
    ];
    const catLegendHtml = catSegs.map((s) => {
      const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
      return '<div><div class="bar-row-head"><span>' + s.label + '</span><span class="bar-row-val">' + s.value + '<span class="bar-row-pct">(' + pct + '%)</span></span></div>'
        + '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%;background:' + s.color + '"></div></div></div>';
    }).join('');

    const channelItems = [
      { label: '大模型复核', value: ch.llm || 0, color: '#6366f1' },
      { label: '双人独立举报', value: ch.quorum || 0, color: '#0ea5e9' },
      { label: 'B 站官方 AI 标识', value: ch.bili_official || 0, color: '#8b5cf6' },
      { label: '人工审核入池', value: ch.manual || 0, color: '#16a34a' },
      { label: '历史归档', value: ch.other || 0, color: '#94a3b8' },
    ].filter((c, idx) => idx < 4 || c.value > 0);
    const channelTotal = Math.max(1, total);
    const channelBarsHtml = channelItems.map((c) => {
      const pct = total > 0 ? Math.round((c.value / channelTotal) * 100) : 0;
      return '<div><div class="bar-row-head"><span>' + c.label + '</span><span class="bar-row-val">' + c.value + '<span class="bar-row-pct">(' + pct + '%)</span></span></div>'
        + '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%;background:' + c.color + '"></div></div></div>';
    }).join('');

    return { catSegs, catLegendHtml, channelBarsHtml };
  }
`;

export function renderPublicBoardHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VideoAIGuard · 共享审核实时数据看板</title>
  <style>
    ${SHARED_BOARD_CSS}
    .account-table-wrap {
      overflow-x: auto;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
    }
    table.dir-table {
      width: 100%;
      min-width: 760px;
      border-collapse: collapse;
      font-size: 13px;
    }
    table.dir-table th, table.dir-table td {
      padding: 11px 14px;
      text-align: left;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }
    table.dir-table th {
      font-size: 12px;
      color: var(--text-muted);
      background: var(--surface-subtle);
      font-weight: 600;
      white-space: nowrap;
      position: sticky;
      top: 0;
      z-index: 2;
    }
    table.dir-table tbody tr:last-child td { border-bottom: 0; }
    table.dir-table tbody tr:hover td { background: var(--surface-subtle); }
    .acc-cell {
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
    }
    .acc-primary {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .acc-link {
      font-size: 12px;
      color: #2563eb;
      white-space: nowrap;
      font-weight: 500;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="topbar">
      <div class="brand">
        <div class="brand-logo">AI</div>
        <div>
          <h1>VideoAIGuard 共享审核实时数据看板</h1>
          <div class="brand-sub" id="subStatus">公开只读展示 · 实时呈现三平台 AI 评论 / 广告号 / 诈骗引流共享治理数据</div>
        </div>
      </div>
      <div class="top-actions">
        <span class="pill" id="connPill"><span class="pulse-dot"></span><span id="connText">正在连接…</span></span>
        <button class="btn" id="refreshBtn" type="button">刷新数据</button>
        <a class="btn" href="/reviews/admin">管理员后台 →</a>
      </div>
    </div>

    <div class="stats-grid" id="statsGrid"></div>

    <div class="charts-grid">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">实时审核与入池趋势曲线</h2>
            <div class="panel-sub">移动鼠标至曲线任意时段，可查看本地时间下的提交、入池与待仲裁明细</div>
          </div>
          <div class="seg-control">
            <button class="seg-btn active" data-range="hour" type="button">近 24 小时</button>
            <button class="seg-btn" data-range="day" type="button">近 14 天</button>
          </div>
        </div>
        <div class="chart-wrap" id="trendChart"></div>
        <div class="chart-legend">
          <div class="chart-legend-group">
            <span class="legend-item"><span class="legend-swatch" style="background:#ff6699"></span>提交审核量（实线）</span>
            <span class="legend-item"><span class="legend-swatch" style="background:#16a34a"></span>通过入池量（虚线）</span>
          </div>
          <span class="meta-time" id="trendTotalHint"></span>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">共享屏蔽池分布</h2>
            <div class="panel-sub">分类构成与入池通道来源</div>
          </div>
        </div>
        <div class="donut-layout">
          <div id="donutChart"></div>
          <div id="donutLegend" class="metric-bars"></div>
        </div>
        <div class="section-divider">
          <span>入池通道来源</span>
          <span id="channelTotalTag"></span>
        </div>
        <div class="metric-bars" id="channelBars"></div>
      </div>
    </div>

    <div class="toolbar">
      <div class="tabs">
        <button class="tab active" data-tab="accounts" type="button">共享屏蔽池目录</button>
        <button class="tab" data-tab="records" type="button">实时审核动态</button>
      </div>
      <div class="filters">
        <select id="filterPlatform">
          <option value="all">全部平台</option>
          <option value="bilibili">B 站</option>
          <option value="douyin">抖音</option>
          <option value="xiaohongshu">小红书</option>
        </select>
        <select id="filterCategory">
          <option value="all">全部分类</option>
          <option value="ai">AI 账号/评论</option>
          <option value="ad">广告账号</option>
          <option value="scam">诈骗引流</option>
        </select>
        <select id="filterPool">
          <option value="shared">仅看已入共享池</option>
          <option value="all">全部账号（含待仲裁）</option>
          <option value="pending">仅看等待第 2 人</option>
        </select>
        <input id="filterQuery" type="search" placeholder="搜索账号 ID / 昵称…" />
      </div>
    </div>

    <div id="mainContent">
      <div class="empty-state">正在加载公开数据…</div>
    </div>
  </div>

  <div class="toast" id="toast" role="status"></div>

  <script>
    (() => {
      const PAGE_SIZE = 20;
      const state = {
        snapshot: null,
        tab: 'accounts',
        range: 'hour',
        page: 1,
        es: null,
        reconnectTimer: null,
      };

      const el = (id) => document.getElementById(id);
      const esc = (v) => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
      let toastTimer = null;
      function showToast(text) {
        const node = el('toast');
        if (toastTimer) clearTimeout(toastTimer);
        node.textContent = text;
        node.className = 'toast show';
        toastTimer = setTimeout(() => { node.className = 'toast'; toastTimer = null; }, 2200);
      }

      ${SHARED_FORMATTERS_JS}
      ${SHARED_CHART_JS}

      function renderAll() {
        if (!state.snapshot) return;
        const { summary, analytics, accounts, records } = state.snapshot;
        const st = summary.sharedTotals;
        el('subStatus').textContent = '公开只读展示 · 大模型引擎：' + (summary.llmActive ? '运行中' : '双人仲裁模式') + ' · 最近同步 ' + formatTime(summary.serverTime);

        el('statsGrid').innerHTML = [
          '<div class="stat-card"><div class="stat-label">共享屏蔽池总账号数</div><div class="stat-value" style="color:var(--green)">' + st.total + '</div><div class="stat-sub">全网扩展客户端自动同步生效</div></div>',
          '<div class="stat-card"><div class="stat-label">覆盖平台分布</div><div class="stat-value"><span>' + st.bilibili + '</span><span class="stat-slash">/</span><span>' + st.douyin + '</span><span class="stat-slash">/</span><span>' + st.xiaohongshu + '</span></div><div class="stat-sub">B 站 ' + st.bilibili + ' · 抖音 ' + st.douyin + ' · 小红书 ' + st.xiaohongshu + '</div></div>',
          '<div class="stat-card"><div class="stat-label">等待第 2 人仲裁</div><div class="stat-value" style="color:var(--amber-bright)">' + summary.pendingQuorumAccounts + '</div><div class="stat-sub">已累计 1 位独立用户举报</div></div>',
          '<div class="stat-card ' + (summary.inProgressCount > 0 ? 'active-highlight' : '') + '"><div class="stat-label">当前实时审核中</div><div class="stat-value" style="color:' + (summary.inProgressCount > 0 ? 'var(--pink-text)' : 'var(--text)') + '">' + summary.inProgressCount + '</div><div class="stat-sub">大模型平均耗时 ' + formatDuration(analytics.llmStats.avgLatencyMs) + '</div></div>',
        ].join('');

        const buckets = state.range === 'day' ? analytics.daily14 : analytics.hourly24;
        const sumSub = buckets.reduce((s, b) => s + (b.submitted || 0), 0);
        const sumApp = buckets.reduce((s, b) => s + (b.approved || 0), 0);
        el('trendTotalHint').textContent = (state.range === 'day' ? '近 14 天' : '近 24 小时') + '累计提交 ' + sumSub + ' · 入池 ' + sumApp;
        renderTrendChart(el('trendChart'), buckets, state.range, 'pub');

        const { catSegs, catLegendHtml, channelBarsHtml } = renderDistributionBars(st, analytics.sharedByChannel);
        el('donutChart').innerHTML = renderDonutSvg(catSegs, '共享池总数', st.total);
        el('donutLegend').innerHTML = catLegendHtml;
        el('channelTotalTag').textContent = '共 ' + st.total + ' 个账号';
        el('channelBars').innerHTML = channelBarsHtml;

        const pf = el('filterPlatform').value;
        const cf = el('filterCategory').value;
        const pool = el('filterPool').value;
        const q = el('filterQuery').value.trim().toLowerCase();
        el('filterPool').style.display = state.tab === 'accounts' ? '' : 'none';

        if (state.tab === 'accounts') {
          const allRows = (accounts || []).filter((a) => {
            if (pf !== 'all' && a.platform !== pf) return false;
            if (cf !== 'all' && a.category !== cf) return false;
            if (pool === 'shared' && !a.shared) return false;
            if (pool === 'pending' && (a.shared || a.latestStage !== 'quorum_pending')) return false;
            if (q && !(String(a.authorId) + ' ' + String(a.nickname || '')).toLowerCase().includes(q)) return false;
            return true;
          });
          if (!allRows.length) {
            el('mainContent').innerHTML = '<div class="empty-state">当前筛选条件下暂无账号数据。</div>';
            return;
          }
          const totalPages = Math.max(1, Math.ceil(allRows.length / PAGE_SIZE));
          if (state.page > totalPages) state.page = totalPages;
          const startIdx = (state.page - 1) * PAGE_SIZE;
          const pageRows = allRows.slice(startIdx, startIdx + PAGE_SIZE);

          el('mainContent').innerHTML = '<div class="account-table-wrap"><table class="dir-table">'
            + '<thead><tr><th style="width:92px">平台</th><th>账号信息</th><th style="width:128px">分类</th><th style="width:136px">当前状态</th><th style="width:150px">入池通道 / 进度</th><th style="width:150px">更新时间</th></tr></thead><tbody>'
            + pageRows.map((a) => {
              const sm = STAGE_META[a.latestStage] || { text: a.latestStage, cls: 'badge-muted' };
              const meta = [];
              if (a.level !== undefined && a.level !== null) meta.push('LV' + a.level);
              if (a.follower !== undefined && a.follower !== null) meta.push('粉丝 ' + a.follower);
              const hasNickname = Boolean(a.nickname && a.nickname.trim() && a.nickname.trim() !== a.authorId);
              const idChip = '<span class="id-chip"><code title="' + esc(a.authorId) + '">' + esc(compactId(a.authorId, 24)) + '</code>'
                + '<button class="btn btn-ghost" type="button" data-copy-id="' + esc(a.authorId) + '" title="复制账号 ID">复制</button></span>';
              const accHtml = hasNickname
                ? '<div class="acc-cell"><div class="acc-primary"><strong>' + esc(a.nickname) + '</strong><a class="acc-link" href="' + esc(a.profileUrl) + '" target="_blank" rel="noopener noreferrer">主页 ↗</a></div>'
                  + '<div class="kv-line" style="margin-top:0">' + idChip + (meta.length ? ' · ' + esc(meta.join(' · ')) : '') + '</div></div>'
                : '<div class="acc-cell"><div class="acc-primary">' + idChip + '<a class="acc-link" href="' + esc(a.profileUrl) + '" target="_blank" rel="noopener noreferrer">主页 ↗</a></div>'
                  + (meta.length ? '<div class="kv-line" style="margin-top:0">' + esc(meta.join(' · ')) + '</div>' : '') + '</div>';
              const channelHtml = a.shared
                ? '<span class="badge badge-entry">' + esc(sourceText(a.sharedSource)) + '</span>'
                : '<span class="quorum-bar"><span>' + (a.reporters || 0) + ' / ' + (a.threshold || 2) + '</span><span class="quorum-track"><span class="quorum-fill" style="width:' + Math.min(100, Math.round(((a.reporters || 0) / (a.threshold || 2)) * 100)) + '%"></span></span></span>';
              return '<tr>'
                + '<td><span class="badge ' + (PLATFORM_CLASS[a.platform] || '') + '">' + esc(PLATFORM_LABEL[a.platform] || a.platform) + '</span></td>'
                + '<td>' + accHtml + '</td>'
                + '<td><span class="badge ' + (CATEGORY_CLASS[a.category] || '') + '">' + esc(CATEGORY_LABEL[a.category] || a.category) + '</span></td>'
                + '<td><span class="badge ' + (a.shared ? 'badge-ok' : sm.cls) + '">' + (a.shared ? '共享池生效中' : esc(sm.text)) + '</span></td>'
                + '<td>' + channelHtml + '</td>'
                + '<td class="meta-time">' + formatTime(a.updatedAt) + '</td>'
              + '</tr>';
            }).join('')
            + '</tbody></table>'
            + '<div class="pagination">'
              + '<span>共 <strong>' + allRows.length + '</strong> 个账号 · 第 ' + state.page + ' / ' + totalPages + ' 页</span>'
              + '<div class="pagination-btns">'
                + '<button class="btn btn-sm" type="button" data-page="' + (state.page - 1) + '"' + (state.page <= 1 ? ' disabled' : '') + '>上一页</button>'
                + '<button class="btn btn-sm" type="button" data-page="' + (state.page + 1) + '"' + (state.page >= totalPages ? ' disabled' : '') + '>下一页</button>'
              + '</div>'
            + '</div></div>';
        } else {
          const items = (records || []).filter((r) => {
            if (pf !== 'all' && r.platform !== pf) return false;
            if (cf !== 'all' && r.category !== cf) return false;
            if (q && !(String(r.authorId) + ' ' + String(r.account?.nickname || '')).toLowerCase().includes(q)) return false;
            return true;
          });
          if (!items.length) {
            el('mainContent').innerHTML = '<div class="empty-state">暂无近期实时审核动态。有新提交进来时会自动推送显示。</div>';
            return;
          }
          el('mainContent').innerHTML = '<div class="list">' + items.map((r) => {
            const sm = STAGE_META[r.stage] || { text: r.stage, cls: 'badge-muted' };
            const inProgress = r.status === 'in_progress';
            const hasNick = Boolean(r.account?.nickname && r.account.nickname !== r.authorId);
            return '<div class="card ' + (inProgress ? 'in-progress' : '') + '">'
              + '<div class="card-header">'
                + '<div class="badges">'
                  + '<span class="badge ' + (PLATFORM_CLASS[r.platform] || '') + '">' + esc(PLATFORM_LABEL[r.platform] || r.platform) + '</span>'
                  + '<span class="badge badge-entry">' + esc(ENTRY_LABEL[r.entryType] || r.entryType) + '</span>'
                  + '<span class="badge ' + (CATEGORY_CLASS[r.category] || '') + '">' + esc(CATEGORY_LABEL[r.category] || r.category) + '</span>'
                  + '<span class="badge ' + sm.cls + '">' + (inProgress ? '<span class="pulse-dot"></span>' : '') + esc(sm.text) + '</span>'
                + '</div>'
                + '<div class="meta-time">' + formatTime(r.createdAt) + (r.llmDurationMs ? ' · 模型耗时 ' + formatDuration(r.llmDurationMs) : '') + '</div>'
              + '</div>'
              + '<div class="kv-line" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">'
                + '<span>账号：</span>'
                + (hasNick ? '<strong>' + esc(r.account.nickname) + '</strong>' : '')
                + '<span class="id-chip"><code title="' + esc(r.authorId) + '">' + esc(compactId(r.authorId, 26)) + '</code></span>'
                + '<a class="acc-link" href="' + esc(r.profileUrl) + '" target="_blank" rel="noopener noreferrer">主页 ↗</a>'
                + (r.reason && r.reason !== r.stage ? '<span>· 结论：' + esc(sourceText(r.reason)) + '</span>' : '')
              + '</div>'
            + '</div>';
          }).join('') + '</div>';
        }
      }

      async function loadSnapshot() {
        const res = await fetch('/reviews/api/public/snapshot?limit=100', { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const payload = await res.json();
        state.snapshot = payload.data;
        renderAll();
      }

      function connect() {
        if (state.es) { state.es.close(); state.es = null; }
        if (state.reconnectTimer) { clearTimeout(state.reconnectTimer); state.reconnectTimer = null; }
        el('connPill').className = 'pill reconnecting';
        el('connText').textContent = '连接实时流…';

        void loadSnapshot().catch(() => {});
        const es = new EventSource('/reviews/api/public/stream');
        state.es = es;
        es.onopen = () => {
          el('connPill').className = 'pill live';
          el('connText').textContent = '实时数据流 · SSE';
        };
        es.addEventListener('snapshot', (e) => {
          try { state.snapshot = JSON.parse(e.data); renderAll(); } catch {}
        });
        es.addEventListener('update', (e) => {
          try {
            const msg = JSON.parse(e.data);
            if (msg.snapshot) { state.snapshot = msg.snapshot; renderAll(); }
          } catch {}
        });
        es.onerror = () => {
          el('connPill').className = 'pill reconnecting';
          el('connText').textContent = '重连中…';
          es.close();
          state.es = null;
          state.reconnectTimer = setTimeout(connect, 4000);
        };
      }

      document.querySelectorAll('.tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          state.tab = btn.dataset.tab;
          state.page = 1;
          renderAll();
        });
      });
      document.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          state.range = btn.dataset.range;
          renderAll();
        });
      });
      ['filterPlatform', 'filterCategory', 'filterPool', 'filterQuery'].forEach((id) => {
        const handler = () => { state.page = 1; renderAll(); };
        el(id).addEventListener('input', handler);
        el(id).addEventListener('change', handler);
      });
      el('refreshBtn').addEventListener('click', () => void loadSnapshot().then(() => showToast('数据已刷新')));

      el('mainContent').addEventListener('click', (evt) => {
        const pageBtn = evt.target && evt.target.closest ? evt.target.closest('button[data-page]') : null;
        if (pageBtn && !pageBtn.disabled) {
          state.page = Math.max(1, Number(pageBtn.dataset.page || 1));
          renderAll();
          return;
        }
        const copyBtn = evt.target && evt.target.closest ? evt.target.closest('button[data-copy-id]') : null;
        if (copyBtn) {
          const text = copyBtn.dataset.copyId || '';
          if (navigator.clipboard) {
            void navigator.clipboard.writeText(text).then(() => showToast('已复制账号 ID：' + compactId(text, 24)));
          }
        }
      });

      connect();
    })();
  </script>
</body>
</html>`;
}

export function renderAdminBoardHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VideoAIGuard Admin · 审核与运维控制台</title>
  <style>
    ${SHARED_BOARD_CSS}
    .login-shell {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .login-card {
      width: 100%;
      max-width: 420px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 28px;
      box-shadow: 0 16px 40px rgba(15, 23, 42, 0.08);
    }
    .login-card h1 { margin: 16px 0 6px; font-size: 20px; }
    .login-card p { margin: 0 0 18px; color: var(--text-secondary); font-size: 13px; }
    .login-card input {
      width: 100%; height: 40px; padding: 0 12px;
      border: 1px solid var(--border); border-radius: 9px;
      font-size: 14px; margin-bottom: 10px; outline: none;
    }
    .login-card input:focus { border-color: var(--pink); box-shadow: 0 0 0 3px var(--pink-soft); }
    .login-err { color: var(--red); font-size: 12px; min-height: 18px; margin-bottom: 10px; }

    .nav-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 16px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 6px;
      box-shadow: var(--shadow);
    }
    .nav-tab {
      border: 0;
      background: transparent;
      padding: 8px 16px;
      border-radius: 9px;
      font-size: 13px;
      font-weight: 600;
      color: var(--text-secondary);
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .nav-tab:hover { color: var(--text); background: var(--surface-subtle); }
    .nav-tab.active { background: var(--pink); color: #fff; }
    .view-section { display: none; }
    .view-section.active { display: block; }

    .quick-add {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 12px 14px;
      margin-bottom: 14px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      box-shadow: var(--shadow);
    }
    .quick-add-title { font-size: 13px; font-weight: 700; margin-right: 4px; white-space: nowrap; }
    .card-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 12px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
    }
    .card-actions-left { font-size: 12.5px; color: var(--text-secondary); }
    .card-actions-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .manual-cat-select {
      height: 30px; padding: 0 26px 0 10px;
      border: 1px solid var(--border); border-radius: 7px;
      background-color: var(--surface); color: var(--text); font-size: 12px;
    }
    details.timeline-box { border-top: 1px dashed var(--border); padding-top: 8px; font-size: 12px; }
    details.timeline-box summary { cursor: pointer; color: var(--text-secondary); font-weight: 600; user-select: none; }
    .timeline-list { margin: 8px 0 0; padding-left: 16px; color: var(--text-secondary); }
    .timeline-list li { margin-bottom: 4px; }
    .timeline-time { color: var(--text-muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin-right: 6px; }

    .ops-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
      gap: 14px;
      margin-bottom: 16px;
    }
    .log-box {
      background: #14171f;
      color: #e5e7eb;
      border-radius: 10px;
      padding: 12px 14px;
      max-height: 320px;
      overflow: auto;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      line-height: 1.65;
    }
    .log-row { border-bottom: 1px solid rgba(255, 255, 255, 0.06); padding: 3px 0; }
    .log-warn { color: #fbbf24; }
    .log-error { color: #f87171; }
    .log-info { color: #93c5fd; }

    .layer-banner {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 16px;
    }
    @media (max-width: 780px) { .layer-banner { grid-template-columns: 1fr; } }
    .layer-pill-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 13px 15px;
      box-shadow: var(--shadow);
    }
    .config-group { margin-bottom: 18px; }
    .config-group-title { font-size: 14px; font-weight: 700; margin: 0 0 10px; color: var(--text); }
    .config-item {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px 16px;
      margin-bottom: 10px;
      box-shadow: var(--shadow);
      display: grid;
      grid-template-columns: minmax(260px, 1.25fr) minmax(280px, 1fr);
      gap: 14px;
      align-items: center;
    }
    @media (max-width: 860px) { .config-item { grid-template-columns: 1fr; } }
    .config-layers-line {
      display: flex; flex-wrap: wrap; gap: 12px;
      margin-top: 6px; font-size: 12px; color: var(--text-muted);
    }
    .config-editor {
      display: flex; flex-wrap: wrap; align-items: center; gap: 8px; justify-content: flex-end;
    }
    .config-editor input, .config-editor select {
      flex: 1 1 180px;
      min-width: 160px;
      height: 34px;
      padding: 0 10px;
      border: 1px solid var(--border);
      border-radius: 8px;
      font-size: 13px;
      background-color: var(--surface);
      outline: none;
    }
    .config-editor select {
      appearance: none;
      -webkit-appearance: none;
      background-image: var(--select-arrow);
      background-repeat: no-repeat;
      background-position: right 10px center;
      padding-right: 28px;
    }
    .config-editor input:focus, .config-editor select:focus {
      border-color: var(--pink);
      box-shadow: 0 0 0 3px var(--pink-soft);
    }
  </style>
</head>
<body>
  <div class="login-shell" id="loginShell">
    <div class="login-card">
      <div class="brand">
        <div class="brand-logo">AI</div>
        <div>
          <strong style="font-size:15px;">VideoAIGuard Admin</strong>
          <div class="brand-sub">HttpOnly 会话鉴权 · 密码来源于服务器 .env</div>
        </div>
      </div>
      <h1>管理员登录</h1>
      <p>输入服务器 <code>.env</code> 中配置的管理员密码以进入审核管理、运维监控与多层环境变量配置中心。</p>
      <form id="loginForm">
        <input id="passwordInput" type="password" placeholder="请输入管理员密码" autocomplete="current-password" required />
        <div class="login-err" id="loginErr"></div>
        <button class="btn btn-primary" style="width:100%;height:40px;" type="submit" id="loginSubmitBtn">登录管理后台</button>
      </form>
      <div style="margin-top:14px;text-align:center;font-size:12.5px;">
        <a href="/reviews">← 返回公开只读数据看板</a>
      </div>
    </div>
  </div>

  <div class="container" id="adminShell" style="display:none;">
    <div class="topbar">
      <div class="brand">
        <div class="brand-logo">AI</div>
        <div>
          <h1>VideoAIGuard Admin 控制台</h1>
          <div class="brand-sub" id="adminSubStatus">已认证管理员会话 · 正在同步状态…</div>
        </div>
      </div>
      <div class="top-actions">
        <span class="pill" id="connPill"><span class="pulse-dot"></span><span id="connText">未连接</span></span>
        <a class="btn" href="/reviews" target="_blank" rel="noopener noreferrer">查看公开版 ↗</a>
        <button class="btn" id="refreshBtn" type="button">立即刷新</button>
        <button class="btn btn-danger" id="logoutBtn" type="button">退出登录</button>
      </div>
    </div>

    <div class="stats-grid" id="statsGrid"></div>

    <div class="nav-tabs">
      <button class="nav-tab active" data-view="reviews" type="button">审核与人工操作</button>
      <button class="nav-tab" data-view="analytics" type="button">数据趋势曲线</button>
      <button class="nav-tab" data-view="ops" type="button">后端运维监控</button>
      <button class="nav-tab" data-view="config" type="button">多层环境变量配置</button>
    </div>

    <!-- View 1: 审核与人工操作 -->
    <section class="view-section active" id="view-reviews">
      <form class="quick-add" id="quickAddForm">
        <span class="quick-add-title">手动直接入池</span>
        <select class="input" id="qaPlatform">
          <option value="bilibili">B 站</option>
          <option value="douyin">抖音</option>
          <option value="xiaohongshu">小红书</option>
        </select>
        <input class="input" id="qaAuthorId" type="text" placeholder="输入 UID / sec_uid / 小红书 ID" required style="min-width:220px;" />
        <select class="input" id="qaCategory">
          <option value="ai">AI 账号/评论</option>
          <option value="ad">广告账号</option>
          <option value="scam">诈骗引流</option>
        </select>
        <input class="input" id="qaNote" type="text" placeholder="可选备注（如：巡检发现）" style="min-width:160px;" />
        <button class="btn btn-primary" type="submit">立即入池</button>
      </form>

      <div class="toolbar">
        <div class="tabs">
          <button class="tab active" data-subtab="records" type="button">实时提交流水</button>
          <button class="tab" data-subtab="accounts" type="button">账号进度总览</button>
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
            <option value="other">未通过 / 移出 / 异常</option>
          </select>
          <input id="filterQuery" type="search" placeholder="搜索 UID / 昵称 / 评论 / 简介…" />
        </div>
      </div>

      <div class="list" id="reviewList">
        <div class="empty-state">正在加载审核数据…</div>
      </div>
    </section>

    <!-- View 2: 数据趋势曲线 -->
    <section class="view-section" id="view-analytics">
      <div class="charts-grid">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">提交与入池趋势曲线</h2>
              <div class="panel-sub">移动鼠标查看本地时间下的提交、入池与待仲裁明细</div>
            </div>
            <div class="seg-control">
              <button class="seg-btn active" data-range="hour" type="button">近 24 小时</button>
              <button class="seg-btn" data-range="day" type="button">近 14 天</button>
            </div>
          </div>
          <div class="chart-wrap" id="adminTrendChart"></div>
          <div class="chart-legend">
            <div class="chart-legend-group">
              <span class="legend-item"><span class="legend-swatch" style="background:#ff6699"></span>提交审核量（实线）</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#16a34a"></span>通过入池量（虚线）</span>
            </div>
            <span class="meta-time" id="adminTrendHint"></span>
          </div>
        </div>
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">分类与入池通道构成</h2>
              <div class="panel-sub">共享池全量账号统计</div>
            </div>
          </div>
          <div class="donut-layout">
            <div id="adminDonutChart"></div>
            <div id="adminDonutLegend" class="metric-bars"></div>
          </div>
          <div class="section-divider">
            <span>入池通道来源</span>
            <span id="adminChannelTotalTag"></span>
          </div>
          <div class="metric-bars" id="adminChannelBars"></div>
        </div>
      </div>
      <div class="stats-grid" id="analyticsExtraGrid" style="grid-template-columns:repeat(3,minmax(0,1fr));"></div>
    </section>

    <!-- View 3: 后端运维监控 -->
    <section class="view-section" id="view-ops">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div style="font-size:13px;color:var(--text-secondary);" id="opsUpdatedText">点击刷新或主动探测大模型接口连通性</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn" id="opsRefreshBtn" type="button">刷新运维指标</button>
          <button class="btn btn-primary" id="opsTestLlmBtn" type="button">一键实测大模型连通性</button>
        </div>
      </div>
      <div id="llmPingBanner" style="display:none;margin-bottom:14px;"></div>
      <div class="ops-grid" id="opsCards"></div>
      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">最近服务运维与审核事件日志（脱敏）</h2>
          <span class="panel-sub">仅保留内存最近 80 条关键事件</span>
        </div>
        <div class="log-box" id="opsLogs">暂无日志</div>
      </div>
    </section>

    <!-- View 4: 多层环境变量配置中心 -->
    <section class="view-section" id="view-config">
      <div class="layer-banner">
        <div class="layer-pill-card" style="border-color:rgba(124,58,237,0.32);">
          <span class="badge badge-override">Layer 3 · 最高优先级</span>
          <div style="font-weight:700;margin-top:6px;">LMDB 运行时热覆写</div>
          <div class="kv-line">在此页面保存后立即生效、免重启，并持久化在 LMDB 中。</div>
        </div>
        <div class="layer-pill-card" style="border-color:rgba(0,174,236,0.32);">
          <span class="badge badge-env">Layer 2 · 中间优先级</span>
          <div style="font-weight:700;margin-top:6px;">服务器 .env 环境变量</div>
          <div class="kv-line">位于 <code>server/.env</code>，清除覆写后自动回退到此层。</div>
        </div>
        <div class="layer-pill-card">
          <span class="badge badge-muted">Layer 1 · 基础兜底</span>
          <div style="font-weight:700;margin-top:6px;">代码内置默认值</div>
          <div class="kv-line">未配置任何覆写与环境变量时使用的安全默认参数。</div>
        </div>
      </div>
      <div id="configGroups">
        <div class="empty-state">正在加载多层配置…</div>
      </div>
    </section>
  </div>

  <div class="toast" id="toast" role="status"></div>

  <script>
    (() => {
      const ACCOUNT_PAGE_SIZE = 20;
      const state = {
        authenticated: false,
        view: 'reviews',
        subtab: 'records',
        range: 'hour',
        accountPage: 1,
        snapshot: null,
        ops: null,
        configItems: null,
        es: null,
        reconnectTimer: null,
        tickTimer: null,
      };

      const el = (id) => document.getElementById(id);
      const esc = (v) => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
      let toastTimer = null;
      function showToast(text, isErr) {
        const node = el('toast');
        if (toastTimer) clearTimeout(toastTimer);
        node.textContent = text;
        node.className = 'toast show' + (isErr ? ' err' : '');
        toastTimer = setTimeout(() => { node.className = 'toast'; toastTimer = null; }, 3200);
      }
      function formatBytes(bytes) {
        if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB'];
        let i = 0, val = bytes;
        while (val >= 1024 && i < units.length - 1) { val /= 1024; i += 1; }
        return val.toFixed(i === 0 ? 0 : 1) + ' ' + units[i];
      }
      function formatUptime(sec) {
        const d = Math.floor(sec / 86400);
        const h = Math.floor((sec % 86400) / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = sec % 60;
        return (d ? d + '天 ' : '') + h + '小时 ' + m + '分 ' + s + '秒';
      }
      function profileUrl(platform, authorId) {
        if (platform === 'bilibili') return 'https://space.bilibili.com/' + encodeURIComponent(authorId);
        if (platform === 'douyin') return 'https://www.douyin.com/user/' + encodeURIComponent(authorId);
        return 'https://www.xiaohongshu.com/user/profile/' + encodeURIComponent(authorId);
      }

      ${SHARED_FORMATTERS_JS}
      ${SHARED_CHART_JS}

      function setShell(loggedIn) {
        state.authenticated = loggedIn;
        el('loginShell').style.display = loggedIn ? 'none' : 'flex';
        el('adminShell').style.display = loggedIn ? 'block' : 'none';
      }
      function stopStream() {
        if (state.es) { state.es.close(); state.es = null; }
        if (state.reconnectTimer) { clearTimeout(state.reconnectTimer); state.reconnectTimer = null; }
      }
      function getLiveAccount(platform, authorId) {
        const key = platform + ':' + authorId;
        return (state.snapshot?.accounts || []).find((a) => a.key === key) || null;
      }

      function renderManualBar(platform, authorId, defaultCategory, nickname) {
        const live = getLiveAccount(platform, authorId);
        const isShared = Boolean(live?.shared);
        const cat = live?.category || defaultCategory || 'ai';
        const name = nickname || live?.nickname || authorId;
        if (isShared) {
          return '<div class="card-actions">'
            + '<div class="card-actions-left">共享池当前状态：<strong style="color:var(--green)">已入池</strong>（' + esc(CATEGORY_LABEL[cat] || cat) + (live?.sharedSource ? ' · ' + esc(sourceText(live.sharedSource)) : '') + '）</div>'
            + '<div class="card-actions-right"><button class="btn btn-danger btn-sm" type="button" data-manual-action="remove" data-platform="' + esc(platform) + '" data-author-id="' + esc(authorId) + '" data-category="' + esc(cat) + '" data-name="' + esc(name) + '">移出共享池</button></div>'
          + '</div>';
        }
        const opts = [['ai','AI 账号/评论'],['ad','广告账号'],['scam','诈骗引流']].map(([v, l]) =>
          '<option value="' + v + '"' + (v === cat ? ' selected' : '') + '>' + l + '</option>'
        ).join('');
        return '<div class="card-actions">'
          + '<div class="card-actions-left">共享池当前状态：<strong>未入池</strong> · 可立即人工确认入池</div>'
          + '<div class="card-actions-right"><select class="manual-cat-select">' + opts + '</select>'
          + '<button class="btn btn-primary btn-sm" type="button" data-manual-action="approve" data-platform="' + esc(platform) + '" data-author-id="' + esc(authorId) + '" data-name="' + esc(name) + '">人工确认入池</button></div>'
        + '</div>';
      }

      function buildSteps(record) {
        const st = record.stage;
        if (record.entryType === 'manual') {
          const ok = st === 'approved_shared';
          return [
            { name: '1. 人工操作', cls: 'done', desc: ok ? '管理员确认入池' : '管理员移出共享池' },
            { name: '2. 源站核验', cls: 'skip', desc: '人工直通' },
            { name: '3. 白名单 / 人数', cls: 'skip', desc: ok ? '人工覆盖生效' : '已清空累计人数' },
            { name: '4. 大模型复核', cls: 'skip', desc: '人工裁定免模型' },
            { name: '5. 最终结论', cls: ok ? 'done' : 'warn', desc: ok ? '已立即加入共享池' : '已从共享池移除' },
          ];
        }
        const done = record.status === 'completed';
        const isBili = record.platform === 'bilibili';
        const isOfficial = record.entryType === 'official';
        const s1 = { name: '1. 收到提交', cls: 'done', desc: ENTRY_LABEL[record.entryType] || record.entryType };
        let s2 = { name: '2. 源站核验', cls: 'skip', desc: '客户端直传画像' };
        if (isBili) {
          if (st === 'verifying_origin' || st === 'checking_official') s2 = { name: '2. B 站核验', cls: 'active', desc: '查询原文/空间信息…' };
          else if (st === 'unverified' || st === 'unavailable') s2 = { name: '2. B 站核验', cls: 'fail', desc: st === 'unverified' ? '原文未匹配' : '接口不可用' };
          else if (st === 'received') s2 = { name: '2. B 站核验', cls: '', desc: '等待执行' };
          else s2 = { name: '2. B 站核验', cls: 'done', desc: record.account?.isOfficialAi ? '命中官方 AI 标识' : '已核验通过' };
        }
        let s3 = { name: '3. 白名单 / 人数', cls: '', desc: '等待统计' };
        if (st === 'whitelisted') s3 = { name: '3. 白名单 / 人数', cls: 'warn', desc: '拦截：' + (WHITELIST_LABEL[record.whitelistReason] || '白名单') };
        else if (record.reason === 'already_shared') s3 = { name: '3. 白名单 / 人数', cls: 'done', desc: '已在共享池' };
        else if (record.reason === 'bili_official') s3 = { name: '3. 白名单 / 人数', cls: 'done', desc: '官方 AI 免计数' };
        else if (isOfficial) s3 = { name: '3. 白名单 / 人数', cls: done ? 'done' : '', desc: done ? '非白名单' : '待校验' };
        else if (typeof record.reporters === 'number') {
          const thr = record.threshold || 2;
          s3 = { name: '3. 白名单 / 人数', cls: record.reporters >= thr ? 'done' : 'warn', desc: '独立举报 ' + record.reporters + ' / ' + thr };
        } else if (st === 'unverified' || st === 'unavailable') {
          s3 = { name: '3. 白名单 / 人数', cls: 'skip', desc: '前置核验终止' };
        }
        let s4 = { name: '4. 大模型复核', cls: 'skip', desc: '未触发' };
        if (st === 'llm_reviewing') s4 = { name: '4. 大模型复核', cls: 'active', desc: (record.llm?.model || 'LLM') + ' 推理中…' };
        else if (record.llm?.error) s4 = { name: '4. 大模型复核', cls: 'fail', desc: record.llm.error };
        else if (typeof record.llm?.approved === 'boolean') {
          const dur = record.llm.durationMs != null ? ' · ' + formatDuration(record.llm.durationMs) : (record.llm.cached ? ' · 命中缓存' : '');
          s4 = { name: '4. 大模型复核', cls: record.llm.approved ? 'done' : 'warn', desc: (record.llm.approved ? '判定通过' : '未达直通标准') + dur };
        } else if (!record.llm?.enabled && !isOfficial) {
          s4 = { name: '4. 大模型复核', cls: 'skip', desc: '仅双人模式' };
        }
        let s5 = { name: '5. 最终结论', cls: '', desc: '等待中…' };
        if (st === 'approved_shared') s5 = { name: '5. 最终结论', cls: 'done', desc: '已入共享池（' + sourceText(record.reason) + '）' };
        else if (st === 'manual_removed') s5 = { name: '5. 最终结论', cls: 'warn', desc: '已人工移出共享池' };
        else if (st === 'quorum_pending') s5 = { name: '5. 最终结论', cls: 'warn', desc: '已记录，待第 2 人' };
        else if (st === 'whitelisted') s5 = { name: '5. 最终结论', cls: 'warn', desc: '白名单放行' };
        else if (st === 'failed' || st === 'unverified' || st === 'unavailable') s5 = { name: '5. 最终结论', cls: 'fail', desc: STAGE_META[st]?.text || st };
        else if (st === 'not_official_ai') s5 = { name: '5. 最终结论', cls: 'skip', desc: '未命中官方标识' };
        return [s1, s2, s3, s4, s5];
      }

      function renderReviewsAndAnalytics() {
        if (!state.snapshot) return;
        const { summary, analytics, records, accounts } = state.snapshot;
        const st = summary.sharedTotals;
        el('adminSubStatus').textContent = (summary.llmEnabled ? '大模型：' + (summary.llmModel || '已启用') : '未配置大模型（纯双人模式）') + ' · 最近同步 ' + formatTime(summary.serverTime);

        el('statsGrid').innerHTML = [
          '<div class="stat-card ' + (summary.inProgressCount > 0 ? 'active-highlight' : '') + '"><div class="stat-label">正在审核中（实时）</div><div class="stat-value" style="color:' + (summary.inProgressCount > 0 ? 'var(--pink-text)' : 'var(--text)') + '">' + summary.inProgressCount + '</div><div class="stat-sub">实时提交流水共 ' + summary.recentSubmissionCount + ' 条</div></div>',
          '<div class="stat-card"><div class="stat-label">等待第 2 位独立用户</div><div class="stat-value" style="color:var(--amber-bright)">' + summary.pendingQuorumAccounts + '</div><div class="stat-sub">可直接在下方人工确认入池</div></div>',
          '<div class="stat-card"><div class="stat-label">共享屏蔽池总账号</div><div class="stat-value" style="color:var(--green)">' + st.total + '</div><div class="stat-sub">B 站 ' + st.bilibili + ' · 抖音 ' + st.douyin + ' · 小红书 ' + st.xiaohongshu + '</div></div>',
          '<div class="stat-card"><div class="stat-label">分类分布（AI / 广告 / 诈骗）</div><div class="stat-value"><span>' + st.byCategory.ai + '</span><span class="stat-slash">/</span><span>' + st.byCategory.ad + '</span><span class="stat-slash">/</span><span>' + st.byCategory.scam + '</span></div><div class="stat-sub">模型平均耗时 ' + formatDuration(analytics.llmStats.avgLatencyMs) + '</div></div>',
        ].join('');

        const pf = el('filterPlatform').value;
        const ef = el('filterEntry').value;
        const cf = el('filterCategory').value;
        const sf = el('filterState').value;
        const q = el('filterQuery').value.trim().toLowerCase();
        const matchItem = (item, isAcc) => {
          if (pf !== 'all' && item.platform !== pf) return false;
          if (cf !== 'all' && item.category !== cf) return false;
          const entry = isAcc ? item.latestEntryType : item.entryType;
          if (ef !== 'all' && entry !== ef) return false;
          const stage = isAcc ? item.latestStage : item.stage;
          const running = isAcc ? item.inProgress : item.status === 'in_progress';
          if (sf === 'in_progress' && !running) return false;
          if (sf === 'approved_shared' && stage !== 'approved_shared') return false;
          if (sf === 'quorum_pending' && stage !== 'quorum_pending') return false;
          if (sf === 'whitelisted' && stage !== 'whitelisted') return false;
          if (sf === 'other' && (running || stage === 'approved_shared' || stage === 'quorum_pending' || stage === 'whitelisted')) return false;
          if (q) {
            const hay = isAcc
              ? [item.authorId, item.nickname, item.sign, item.latestCommentText, ...(item.latestWorks || [])]
              : [item.authorId, item.account?.nickname, item.account?.sign, item.submission?.commentText, ...(item.submission?.recentWorks || [])];
            if (!hay.filter(Boolean).join(' ').toLowerCase().includes(q)) return false;
          }
          return true;
        };

        if (state.subtab === 'records') {
          const list = (records || []).filter((r) => matchItem(r, false));
          el('reviewList').innerHTML = list.length ? list.map((record) => {
            const sm = STAGE_META[record.stage] || { text: record.stage, cls: 'badge-muted' };
            const running = record.status === 'in_progress';
            const elapsed = running ? Date.now() - record.createdAt : (record.completedAt ? record.completedAt - record.createdAt : 0);
            const acc = record.account || {};
            const sub = record.submission || {};
            const accMeta = [];
            if (acc.level !== undefined && acc.level !== null) accMeta.push('LV' + acc.level);
            if (acc.follower !== undefined && acc.follower !== null) accMeta.push('粉丝 ' + acc.follower);
            if (acc.isVideoOwner) accMeta.push('UP 主');
            if (acc.isOfficialAi) accMeta.push('官方 AI 标记');
            let contentHtml = '<div class="kv-line">无正文</div>';
            if (sub.commentText) contentHtml = '<div class="comment-body">' + esc(sub.commentText) + '</div>';
            else if (sub.recentWorks && sub.recentWorks.length) contentHtml = '<ul class="works-list">' + sub.recentWorks.map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul>';
            const stepsHtml = buildSteps(record).map((s) => '<div class="step ' + s.cls + '"><div class="step-name">' + esc(s.name) + '</div><div class="step-desc">' + esc(s.desc) + '</div></div>').join('');
            const tlHtml = (record.timeline || []).map((t) => '<li><span class="timeline-time">' + formatTime(t.at) + '</span><strong>' + esc(t.label) + '</strong>' + (t.detail ? ' — ' + esc(t.detail) : '') + '</li>').join('');
            const hasNick = Boolean(acc.nickname && acc.nickname !== record.authorId);
            return '<div class="card ' + (running ? 'in-progress' : '') + '">'
              + '<div class="card-header"><div class="badges">'
                + '<span class="badge ' + (PLATFORM_CLASS[record.platform] || '') + '">' + esc(PLATFORM_LABEL[record.platform] || record.platform) + '</span>'
                + '<span class="badge badge-entry">' + esc(ENTRY_LABEL[record.entryType] || record.entryType) + '</span>'
                + '<span class="badge ' + (CATEGORY_CLASS[record.category] || '') + '">' + esc(CATEGORY_LABEL[record.category] || record.category) + '</span>'
                + '<span class="badge ' + sm.cls + '">' + (running ? '<span class="pulse-dot"></span>' : '') + esc(sm.text) + '</span>'
              + '</div><div class="meta-time">' + formatTime(record.createdAt) + ' · 耗时 ' + formatDuration(elapsed) + ' · ' + esc(record.reporterTag) + '</div></div>'
              + '<div class="card-grid">'
                + '<div class="info-box"><div class="info-title"><span>被举报账号信息</span><a href="' + profileUrl(record.platform, record.authorId) + '" target="_blank" rel="noopener noreferrer">主页 ↗</a></div>'
                  + (hasNick ? '<div class="account-name">' + esc(acc.nickname) + '</div>' : '')
                  + '<div class="kv-line">ID：<span class="id-chip"><code title="' + esc(record.authorId) + '">' + esc(compactId(record.authorId, 24)) + '</code><button class="btn btn-ghost" type="button" data-copy-id="' + esc(record.authorId) + '">复制</button></span>' + (accMeta.length ? ' · ' + esc(accMeta.join(' · ')) : '') + '</div>'
                  + (acc.sign ? '<div class="kv-line">简介：' + esc(acc.sign) + '</div>' : '')
                + '</div>'
                + '<div class="info-box"><div class="info-title"><span>提交内容</span><span>' + (record.entryType === 'profile' ? '主页近期作品' : '评论 / 动作明细') + '</span></div>' + contentHtml + '</div>'
              + '</div>'
              + '<div class="stepper">' + stepsHtml + '</div>'
              + '<details class="timeline-box"' + (running ? ' open' : '') + '><summary>审核时间线（' + (record.timeline ? record.timeline.length : 0) + ' 个节点）</summary><ul class="timeline-list">' + tlHtml + '</ul></details>'
              + renderManualBar(record.platform, record.authorId, record.category, acc.nickname)
            + '</div>';
          }).join('') : '<div class="empty-state">暂无匹配的实时提交流水。</div>';
        } else {
          const allAccounts = (accounts || []).filter((a) => matchItem(a, true));
          if (!allAccounts.length) {
            el('reviewList').innerHTML = '<div class="empty-state">暂无匹配账号。</div>';
          } else {
            const totalPages = Math.max(1, Math.ceil(allAccounts.length / ACCOUNT_PAGE_SIZE));
            if (state.accountPage > totalPages) state.accountPage = totalPages;
            const pageItems = allAccounts.slice((state.accountPage - 1) * ACCOUNT_PAGE_SIZE, state.accountPage * ACCOUNT_PAGE_SIZE);
            el('reviewList').innerHTML = pageItems.map((acc) => {
              const sm = STAGE_META[acc.latestStage] || { text: acc.latestStage, cls: 'badge-muted' };
              const thr = acc.threshold || 2;
              const pct = Math.min(100, Math.round(((acc.reporters || 0) / thr) * 100));
              const hasNick = Boolean(acc.nickname && acc.nickname !== acc.authorId);
              return '<div class="card ' + (acc.inProgress ? 'in-progress' : '') + '">'
                + '<div class="card-header"><div class="badges">'
                  + '<span class="badge ' + (PLATFORM_CLASS[acc.platform] || '') + '">' + esc(PLATFORM_LABEL[acc.platform] || acc.platform) + '</span>'
                  + '<span class="badge ' + (CATEGORY_CLASS[acc.category] || '') + '">' + esc(CATEGORY_LABEL[acc.category] || acc.category) + '</span>'
                  + '<span class="badge ' + (acc.shared ? 'badge-ok' : sm.cls) + '">' + (acc.shared ? '共享池生效中' : esc(sm.text)) + '</span>'
                + '</div><div class="quorum-bar"><span>独立举报 ' + (acc.reporters || 0) + ' / ' + thr + '</span><span class="quorum-track"><span class="quorum-fill ' + (acc.shared || (acc.reporters || 0) >= thr ? 'full' : '') + '" style="width:' + (acc.shared ? 100 : pct) + '%"></span></span></div></div>'
                + '<div class="card-grid">'
                  + '<div class="info-box"><div class="info-title"><span>账号画像</span><a href="' + esc(acc.profileUrl) + '" target="_blank" rel="noopener noreferrer">主页 ↗</a></div>'
                    + (hasNick ? '<div class="account-name">' + esc(acc.nickname) + '</div>' : '')
                    + '<div class="kv-line">ID：<span class="id-chip"><code title="' + esc(acc.authorId) + '">' + esc(compactId(acc.authorId, 24)) + '</code><button class="btn btn-ghost" type="button" data-copy-id="' + esc(acc.authorId) + '">复制</button></span>' + (acc.level != null ? ' · LV' + acc.level : '') + (acc.follower != null ? ' · 粉丝 ' + acc.follower : '') + '</div>'
                    + (acc.sign ? '<div class="kv-line">简介：' + esc(acc.sign) + '</div>' : '')
                  + '</div>'
                  + '<div class="info-box"><div class="info-title"><span>最近关联内容</span><span>' + formatTime(acc.updatedAt) + '</span></div>'
                    + (acc.latestCommentText ? '<div class="comment-body">' + esc(acc.latestCommentText) + '</div>' : '<div class="kv-line">' + (acc.historicalOnly ? '看板启用前已有库内记录' : '暂无正文') + '</div>')
                  + '</div>'
                + '</div>'
                + renderManualBar(acc.platform, acc.authorId, acc.category, acc.nickname)
              + '</div>';
            }).join('')
            + '<div class="card" style="padding:0;overflow:hidden;"><div class="pagination" style="border-top:0;">'
              + '<span>共 <strong>' + allAccounts.length + '</strong> 个账号 · 第 ' + state.accountPage + ' / ' + totalPages + ' 页</span>'
              + '<div class="pagination-btns">'
                + '<button class="btn btn-sm" type="button" data-acc-page="' + (state.accountPage - 1) + '"' + (state.accountPage <= 1 ? ' disabled' : '') + '>上一页</button>'
                + '<button class="btn btn-sm" type="button" data-acc-page="' + (state.accountPage + 1) + '"' + (state.accountPage >= totalPages ? ' disabled' : '') + '>下一页</button>'
              + '</div></div></div>';
          }
        }

        // 渲染分析视图图表
        const buckets = state.range === 'day' ? analytics.daily14 : analytics.hourly24;
        const sumSub = buckets.reduce((s, b) => s + (b.submitted || 0), 0);
        const sumApp = buckets.reduce((s, b) => s + (b.approved || 0), 0);
        el('adminTrendHint').textContent = (state.range === 'day' ? '近 14 天' : '近 24 小时') + '累计提交 ' + sumSub + ' · 入池 ' + sumApp;
        renderTrendChart(el('adminTrendChart'), buckets, state.range, 'adm');

        const { catSegs, catLegendHtml, channelBarsHtml } = renderDistributionBars(st, analytics.sharedByChannel);
        el('adminDonutChart').innerHTML = renderDonutSvg(catSegs, '共享池总数', st.total);
        el('adminDonutLegend').innerHTML = catLegendHtml;
        el('adminChannelTotalTag').textContent = '共 ' + st.total + ' 个账号';
        el('adminChannelBars').innerHTML = channelBarsHtml;

        const ls = analytics.llmStats;
        const re = analytics.recentByEntry;
        el('analyticsExtraGrid').innerHTML = [
          '<div class="stat-card"><div class="stat-label">近期大模型复核次数</div><div class="stat-value">' + ls.invocations + '</div><div class="stat-sub">通过 ' + ls.approved + ' 次（通过率 ' + (ls.invocations ? Math.round((ls.approved / ls.invocations) * 100) : 0) + '%）</div></div>',
          '<div class="stat-card"><div class="stat-label">大模型平均 / P95 耗时</div><div class="stat-value"><span>' + formatDuration(ls.avgLatencyMs) + '</span><span class="stat-slash">/</span><span>' + formatDuration(ls.p95LatencyMs) + '</span></div><div class="stat-sub">基于最近 200 条审核流水实测统计</div></div>',
          '<div class="stat-card"><div class="stat-label">近期入口分布</div><div class="stat-value"><span>' + re.comment + '</span><span class="stat-slash">/</span><span>' + re.profile + '</span><span class="stat-slash">/</span><span>' + re.official + '</span><span class="stat-slash">/</span><span>' + re.manual + '</span></div><div class="stat-sub">评论 · 主页 · 官方巡检 · 人工操作</div></div>',
        ].join('');
      }

      function renderOps() {
        if (!state.ops) return;
        const o = state.ops;
        const sysUsed = o.memory.systemTotalBytes - o.memory.systemFreeBytes;
        const sysPct = o.memory.systemTotalBytes > 0 ? Math.round((sysUsed / o.memory.systemTotalBytes) * 100) : 0;
        const heapPct = o.memory.processHeapTotalBytes > 0 ? Math.round((o.memory.processHeapUsedBytes / o.memory.processHeapTotalBytes) * 100) : 0;
        el('opsUpdatedText').textContent = '主机 ' + o.platform + '/' + o.arch + ' · Node ' + o.nodeVersion + ' · 更新于 ' + formatTime(o.serverTime);

        el('opsCards').innerHTML = [
          '<div class="panel"><div class="panel-header"><h3 class="panel-title">进程与主机资源</h3><span class="badge badge-ok">运行中</span></div>'
            + '<div class="kv-line">连续运行时长：<strong>' + esc(formatUptime(o.uptimeSeconds)) + '</strong></div>'
            + '<div class="kv-line">CPU 核心：<strong>' + o.cpuCount + ' 核</strong> · Load (1/5/15m)：<code>' + o.loadAvg.join(' / ') + '</code></div>'
            + '<div class="metric-bars" style="margin-top:12px;">'
              + '<div><div class="bar-row-head"><span>进程 Heap 内存</span><span class="bar-row-val">' + formatBytes(o.memory.processHeapUsedBytes) + ' / ' + formatBytes(o.memory.processHeapTotalBytes) + ' (RSS ' + formatBytes(o.memory.processRssBytes) + ')</span></div><div class="bar-track"><div class="bar-fill" style="width:' + heapPct + '%;background:#ff6699"></div></div></div>'
              + '<div><div class="bar-row-head"><span>主机总内存占用</span><span class="bar-row-val">' + formatBytes(sysUsed) + ' / ' + formatBytes(o.memory.systemTotalBytes) + ' (' + sysPct + '%)</span></div><div class="bar-track"><div class="bar-fill" style="width:' + sysPct + '%;background:#0ea5e9"></div></div></div>'
            + '</div></div>',
          '<div class="panel"><div class="panel-header"><h3 class="panel-title">LMDB 存储库存</h3><span class="badge badge-entry">' + formatBytes(o.database.diskBytes) + '</span></div>'
            + '<div class="kv-line">数据目录：<code>' + esc(o.database.dbPath) + '</code></div>'
            + '<div class="kv-line">总键数：<strong class="num">' + o.database.totalKeys.toLocaleString() + '</strong> · 已登记扩展客户端：<strong class="num">' + o.database.installedClients.toLocaleString() + '</strong></div>'
            + '<div class="kv-line">视频广告缓存：<strong class="num">' + o.database.videoAdCache.toLocaleString() + '</strong> · AI 文案评分：<strong class="num">' + o.database.aiScriptCache.toLocaleString() + '</strong> · 人工标注：<strong class="num">' + o.database.aiScriptLabels.toLocaleString() + '</strong></div>'
            + '<div class="kv-line">共享屏蔽池：B 站 <strong>' + o.database.sharedBilibili + '</strong> · 抖音 <strong>' + o.database.sharedDouyin + '</strong> · 小红书 <strong>' + o.database.sharedXiaohongshu + '</strong></div>'
            + '<div class="kv-line">持久化审核流水：<strong>' + o.database.reviewAudits + '</strong> · 运行时覆写配置：<strong>' + o.database.runtimeOverrides + '</strong></div></div>',
          '<div class="panel"><div class="panel-header"><h3 class="panel-title">并发队列与实时连接</h3><span class="badge badge-running">Live</span></div>'
            + '<div class="kv-line">正在执行的评论/主页复核：<strong>' + o.queues.reviewInFlight + '</strong></div>'
            + '<div class="kv-line">正在执行的官方 AI 巡检：<strong>' + o.queues.officialInFlight + '</strong></div>'
            + '<div class="kv-line">公开看板 SSE 在线访客：<strong>' + o.queues.publicSseClients + '</strong></div>'
            + '<div class="kv-line">Admin 后台 SSE 在线连接：<strong>' + o.queues.adminSseClients + '</strong></div></div>',
        ].join('');

        el('opsLogs').innerHTML = (o.recentLogs || []).length
          ? o.recentLogs.map((l) => '<div class="log-row"><span style="color:#6b7280">[' + formatTime(l.at) + ']</span> <span class="log-' + esc(l.level) + '">[' + esc(l.scope) + ']</span> ' + esc(l.message) + '</div>').join('')
          : '<div style="color:#9ca3af;">暂无运维事件日志</div>';
      }

      function renderConfig() {
        if (!state.configItems) return;
        const groups = [
          { key: 'llm', title: '大模型复核配置（热生效）' },
          { key: 'review', title: '审核策略与限流（热生效）' },
          { key: 'board', title: '看板公开访问控制（热生效）' },
          { key: 'infra', title: '基础设施配置（只读 · 需在 .env 与容器配置中修改）' },
        ];
        const sourceBadge = (s) => {
          if (s === 'override') return '<span class="badge badge-override">生效层：运行时覆写 (LMDB)</span>';
          if (s === 'env') return '<span class="badge badge-env">生效层：.env 环境变量</span>';
          return '<span class="badge badge-muted">生效层：代码默认值</span>';
        };
        el('configGroups').innerHTML = groups.map((g) => {
          const items = state.configItems.filter((item) => item.group === g.key);
          if (!items.length) return '';
          return '<div class="config-group"><h3 class="config-group-title">' + g.title + '</h3>' + items.map((item) => {
            let inputHtml = '<span class="badge badge-muted">只读</span>';
            if (item.editable) {
              if (item.type === 'select') {
                inputHtml = '<select data-cfg-input="' + esc(item.key) + '">'
                  + (item.options || []).map((opt) => '<option value="' + esc(opt) + '"' + (opt === item.effectiveValue ? ' selected' : '') + '>' + esc(opt === '' ? '（关闭 / 留空）' : opt) + '</option>').join('')
                  + '</select>';
              } else if (item.type === 'boolean') {
                inputHtml = '<select data-cfg-input="' + esc(item.key) + '">'
                  + '<option value="true"' + (item.effectiveValue !== 'false' ? ' selected' : '') + '>开启 (true)</option>'
                  + '<option value="false"' + (item.effectiveValue === 'false' ? ' selected' : '') + '>关闭 (false)</option>'
                  + '</select>';
              } else if (item.type === 'secret') {
                inputHtml = '<input data-cfg-input="' + esc(item.key) + '" type="password" placeholder="输入新密钥以热覆写（留空保存可清空）" autocomplete="off" />';
              } else if (item.type === 'number') {
                inputHtml = '<input data-cfg-input="' + esc(item.key) + '" type="number" min="' + (item.min ?? 1) + '" max="' + (item.max ?? 999) + '" value="' + esc(item.effectiveValue) + '" />';
              } else {
                inputHtml = '<input data-cfg-input="' + esc(item.key) + '" type="text" value="' + esc(item.effectiveValue) + '" placeholder="输入配置值" />';
              }
              inputHtml += '<button class="btn btn-primary btn-sm" type="button" data-cfg-save="' + esc(item.key) + '">热保存</button>';
              if (item.layers.overrideSet) {
                inputHtml += '<button class="btn btn-sm" type="button" data-cfg-reset="' + esc(item.key) + '">清除覆写</button>';
              }
            }
            return '<div class="config-item">'
              + '<div>'
                + '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><strong>' + esc(item.label) + '</strong><code>' + esc(item.key) + '</code>' + sourceBadge(item.effectiveSource) + '</div>'
                + '<div class="kv-line">' + esc(item.description) + '</div>'
                + '<div class="config-layers-line">'
                  + '<span>当前生效：<strong>' + esc(item.effectiveValue || '（空）') + '</strong></span>'
                  + '<span>.env：' + esc(item.layers.envSet ? item.layers.envValue : '未设置') + '</span>'
                  + '<span>默认值：' + esc(item.layers.defaultValue || '（空）') + '</span>'
                + '</div>'
              + '</div>'
              + '<div class="config-editor">' + inputHtml + '</div>'
            + '</div>';
          }).join('') + '</div>';
        }).join('');
      }

      async function apiFetch(url, options) {
        const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...(options || {}) });
        if (res.status === 401) {
          stopStream();
          setShell(false);
          throw new Error('登录已过期，请重新输入管理员密码');
        }
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || payload.success === false) {
          throw new Error(payload.error || ('请求失败 HTTP ' + res.status));
        }
        return payload.data;
      }

      async function loadSnapshot() {
        state.snapshot = await apiFetch('/reviews/admin/api/snapshot?limit=200');
        renderReviewsAndAnalytics();
      }
      async function loadOps() {
        state.ops = await apiFetch('/reviews/admin/api/ops');
        renderOps();
      }
      async function loadConfig() {
        const data = await apiFetch('/reviews/admin/api/config');
        state.configItems = data.items;
        renderConfig();
      }

      function connectAdminStream() {
        stopStream();
        el('connPill').className = 'pill reconnecting';
        el('connText').textContent = '连接实时流…';
        const es = new EventSource('/reviews/admin/api/stream');
        state.es = es;
        es.onopen = () => {
          el('connPill').className = 'pill live';
          el('connText').textContent = 'Admin 实时流 · SSE';
        };
        es.addEventListener('snapshot', (e) => {
          try { state.snapshot = JSON.parse(e.data); renderReviewsAndAnalytics(); } catch {}
        });
        es.addEventListener('update', (e) => {
          try {
            const msg = JSON.parse(e.data);
            if (msg.snapshot) { state.snapshot = msg.snapshot; renderReviewsAndAnalytics(); }
          } catch {}
        });
        es.onerror = () => {
          el('connPill').className = 'pill reconnecting';
          el('connText').textContent = '重连中…';
          es.close();
          state.es = null;
          state.reconnectTimer = setTimeout(() => { if (state.authenticated) connectAdminStream(); }, 3000);
        };
      }

      async function enterAdmin() {
        setShell(true);
        await Promise.all([loadSnapshot(), loadOps(), loadConfig()]);
        connectAdminStream();
      }

      async function bootstrap() {
        try {
          const res = await fetch('/reviews/admin/api/me', { credentials: 'same-origin', cache: 'no-store' });
          const payload = await res.json();
          if (!payload.data?.configured) {
            el('loginErr').textContent = '服务端未在 .env 中配置 ADMIN_PASSWORD，请先配置后重启服务。';
            setShell(false);
            return;
          }
          if (payload.data?.authenticated) await enterAdmin();
          else setShell(false);
        } catch {
          setShell(false);
        }
      }

      el('loginForm').addEventListener('submit', async (evt) => {
        evt.preventDefault();
        const btn = el('loginSubmitBtn');
        const pwd = el('passwordInput').value;
        el('loginErr').textContent = '';
        btn.disabled = true;
        btn.textContent = '验证中…';
        try {
          const res = await fetch('/reviews/admin/api/login', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: pwd }),
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok || !payload.success) throw new Error(payload.error || ('登录失败 HTTP ' + res.status));
          el('passwordInput').value = '';
          await enterAdmin();
          showToast('管理员登录成功');
        } catch (err) {
          el('loginErr').textContent = err.message || '登录失败';
        } finally {
          btn.disabled = false;
          btn.textContent = '登录管理后台';
        }
      });

      el('logoutBtn').addEventListener('click', async () => {
        stopStream();
        await fetch('/reviews/admin/api/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
        setShell(false);
        showToast('已安全退出登录');
      });

      el('refreshBtn').addEventListener('click', () => {
        if (state.view === 'ops') void loadOps().then(() => showToast('运维指标已刷新'));
        else if (state.view === 'config') void loadConfig().then(() => showToast('分层配置已刷新'));
        else void loadSnapshot().then(() => showToast('审核数据已刷新'));
      });

      document.querySelectorAll('.nav-tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.nav-tab').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          state.view = btn.dataset.view;
          document.querySelectorAll('.view-section').forEach((sec) => sec.classList.remove('active'));
          el('view-' + state.view).classList.add('active');
          if (state.view === 'ops') void loadOps();
          if (state.view === 'config') void loadConfig();
          if (state.view === 'analytics') renderReviewsAndAnalytics();
        });
      });

      document.querySelectorAll('.tab[data-subtab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.tab[data-subtab]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          state.subtab = btn.dataset.subtab;
          state.accountPage = 1;
          renderReviewsAndAnalytics();
        });
      });

      document.querySelectorAll('#view-analytics .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('#view-analytics .seg-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          state.range = btn.dataset.range;
          renderReviewsAndAnalytics();
        });
      });

      ['filterPlatform', 'filterEntry', 'filterCategory', 'filterState', 'filterQuery'].forEach((id) => {
        const handler = () => { state.accountPage = 1; renderReviewsAndAnalytics(); };
        el(id).addEventListener('input', handler);
        el(id).addEventListener('change', handler);
      });

      el('quickAddForm').addEventListener('submit', async (evt) => {
        evt.preventDefault();
        const platform = el('qaPlatform').value;
        const authorId = el('qaAuthorId').value.trim();
        const category = el('qaCategory').value;
        const note = el('qaNote').value.trim();
        if (!authorId) return;
        try {
          const data = await apiFetch('/reviews/admin/api/accounts/approve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ platform, authorId, category, note }),
          });
          if (data.snapshot) { state.snapshot = data.snapshot; renderReviewsAndAnalytics(); }
          el('qaAuthorId').value = '';
          el('qaNote').value = '';
          showToast('已直接人工入池：' + (PLATFORM_LABEL[platform] || platform) + ' ' + compactId(authorId, 20));
        } catch (err) {
          showToast(err.message || '人工入池失败', true);
        }
      });

      el('reviewList').addEventListener('click', async (evt) => {
        const copyBtn = evt.target && evt.target.closest ? evt.target.closest('button[data-copy-id]') : null;
        if (copyBtn) {
          const text = copyBtn.dataset.copyId || '';
          if (navigator.clipboard) {
            void navigator.clipboard.writeText(text).then(() => showToast('已复制账号 ID：' + compactId(text, 24)));
          }
          return;
        }
        const pageBtn = evt.target && evt.target.closest ? evt.target.closest('button[data-acc-page]') : null;
        if (pageBtn && !pageBtn.disabled) {
          state.accountPage = Math.max(1, Number(pageBtn.dataset.accPage || 1));
          renderReviewsAndAnalytics();
          return;
        }
        const btn = evt.target && evt.target.closest ? evt.target.closest('button[data-manual-action]') : null;
        if (!btn) return;
        const action = btn.dataset.manualAction;
        const platform = btn.dataset.platform;
        const authorId = btn.dataset.authorId;
        const name = btn.dataset.name || authorId;
        let category = btn.dataset.category || 'ai';
        const sel = btn.closest('.card-actions-right')?.querySelector('.manual-cat-select');
        if (sel) category = sel.value;

        if (action === 'remove') {
          if (!window.confirm('确认将 ' + (PLATFORM_LABEL[platform] || platform) + ' 账号「' + name + '」（' + authorId + '）移出共享屏蔽池并清空累计举报计数？')) return;
        }
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = '处理中…';
        try {
          const endpoint = action === 'approve' ? '/reviews/admin/api/accounts/approve' : '/reviews/admin/api/accounts/remove';
          const data = await apiFetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ platform, authorId, category }),
          });
          if (data.snapshot) { state.snapshot = data.snapshot; renderReviewsAndAnalytics(); }
          showToast(action === 'approve' ? ('已人工确认入池：' + compactId(name, 20)) : ('已移出共享池：' + compactId(name, 20)));
        } catch (err) {
          btn.disabled = false;
          btn.textContent = orig;
          showToast(err.message || '操作失败', true);
        }
      });

      el('opsRefreshBtn').addEventListener('click', () => {
        void loadOps().then(() => showToast('运维指标已刷新')).catch((e) => showToast(e.message, true));
      });

      el('opsTestLlmBtn').addEventListener('click', async () => {
        const btn = el('opsTestLlmBtn');
        const banner = el('llmPingBanner');
        btn.disabled = true;
        btn.textContent = '正在探测大模型接口…';
        try {
          const res = await apiFetch('/reviews/admin/api/ops/test-llm', { method: 'POST' });
          banner.style.display = 'block';
          banner.innerHTML = res.ok
            ? '<div class="panel" style="border-color:rgba(22,163,74,0.4);background:rgba(22,163,74,0.06);"><strong style="color:var(--green)">大模型连通性正常</strong> · 模型 <code>' + esc(res.model) + '</code> · 实测响应耗时 <strong>' + formatDuration(res.latencyMs) + '</strong></div>'
            : '<div class="panel" style="border-color:rgba(220,38,38,0.4);background:rgba(220,38,38,0.06);"><strong style="color:var(--red)">大模型探测失败</strong>（耗时 ' + formatDuration(res.latencyMs) + '）：' + esc(res.error || '未知错误') + '</div>';
          await loadOps();
        } catch (err) {
          showToast(err.message || '探测失败', true);
        } finally {
          btn.disabled = false;
          btn.textContent = '一键实测大模型连通性';
        }
      });

      el('configGroups').addEventListener('click', async (evt) => {
        const saveBtn = evt.target && evt.target.closest ? evt.target.closest('button[data-cfg-save]') : null;
        if (saveBtn) {
          const key = saveBtn.dataset.cfgSave;
          const input = el('configGroups').querySelector('[data-cfg-input="' + key + '"]');
          if (!input) return;
          saveBtn.disabled = true;
          try {
            const data = await apiFetch('/reviews/admin/api/config/' + encodeURIComponent(key), {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ value: input.value }),
            });
            state.configItems = data.items;
            renderConfig();
            void loadSnapshot();
            showToast('已热更新配置：' + key + '（立即生效，无需重启）');
          } catch (err) {
            saveBtn.disabled = false;
            showToast(err.message || '保存配置失败', true);
          }
          return;
        }
        const resetBtn = evt.target && evt.target.closest ? evt.target.closest('button[data-cfg-reset]') : null;
        if (resetBtn) {
          const key = resetBtn.dataset.cfgReset;
          if (!window.confirm('确认清除 ' + key + ' 的运行时覆写并回退到 .env / 默认值？')) return;
          resetBtn.disabled = true;
          try {
            const data = await apiFetch('/reviews/admin/api/config/' + encodeURIComponent(key), { method: 'DELETE' });
            state.configItems = data.items;
            renderConfig();
            void loadSnapshot();
            showToast('已清除覆写并回退下层配置：' + key);
          } catch (err) {
            resetBtn.disabled = false;
            showToast(err.message || '清除覆写失败', true);
          }
        }
      });

      state.tickTimer = setInterval(() => {
        if (state.authenticated && state.view === 'reviews' && state.snapshot?.summary?.inProgressCount > 0) {
          renderReviewsAndAnalytics();
        }
      }, 1000);

      void bootstrap();
    })();
  </script>
</body>
</html>`;
}
