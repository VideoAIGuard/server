/**
 * 看板共享样式与前端纯 SVG 精致可视化组件脚本（零外部 CDN 依赖）：
 * - 单调三次样条（Fritsch-Carlson）双曲线面积图：数学保证永不穿破 Y=0 基准线，自动转本地时区，带垂直准星与交互悬浮浮层
 * - 精致环形占比图（Donut Chart）与分组进度条
 * - 统一高对比度色板、tabular-nums 等宽数字、自定义下拉箭头与响应式栅格
 */

export const SHARED_BOARD_CSS = `
  :root {
    --bg: #f4f6fa;
    --surface: #ffffff;
    --surface-subtle: #f8f9fc;
    --border: #e5e8f0;
    --border-strong: #d5dae6;
    --text: #151821;
    --text-secondary: #4a5160;
    --text-muted: #687082;
    --pink: #ff6699;
    --pink-dark: #e0457d;
    --pink-text: #c92a67;
    --pink-soft: rgba(255, 102, 153, 0.11);
    --green: #15803d;
    --green-bright: #16a34a;
    --green-soft: rgba(22, 163, 74, 0.11);
    --amber: #b45309;
    --amber-bright: #d97706;
    --amber-soft: rgba(217, 119, 6, 0.12);
    --blue: #0284c7;
    --blue-bright: #00aeec;
    --blue-soft: rgba(0, 174, 236, 0.11);
    --indigo: #4f46e5;
    --red: #b91c1c;
    --red-bright: #dc2626;
    --red-soft: rgba(220, 38, 38, 0.11);
    --purple: #6d28d9;
    --purple-soft: rgba(124, 58, 237, 0.11);
    --radius: 14px;
    --radius-sm: 9px;
    --shadow: 0 1px 3px rgba(15, 23, 42, 0.04), 0 4px 14px rgba(15, 23, 42, 0.035);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.5;
    font-size: 14px;
    -webkit-font-smoothing: antialiased;
  }
  a { color: #2563eb; text-decoration: none; }
  a:hover { text-decoration: underline; }
  code, .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
  }
  code {
    background: rgba(15, 23, 42, 0.055);
    padding: 2px 6px;
    border-radius: 5px;
    color: var(--text);
  }
  .num { font-variant-numeric: tabular-nums; }

  .container {
    max-width: 1280px;
    margin: 0 auto;
    padding: 22px 20px 56px;
  }
  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 18px;
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .brand-logo {
    width: 38px;
    height: 38px;
    border-radius: 11px;
    background: linear-gradient(135deg, #ff6699, #e0457d);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 15px;
    letter-spacing: -0.02em;
    box-shadow: 0 4px 12px rgba(224, 69, 125, 0.28);
    flex-shrink: 0;
  }
  .brand h1 { margin: 0; font-size: 19px; font-weight: 700; letter-spacing: -0.015em; }
  .brand-sub { color: var(--text-muted); font-size: 12.5px; margin-top: 2px; }
  .top-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 34px;
    padding: 0 12px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 600;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--text-secondary);
    white-space: nowrap;
  }
  .pill.live { color: var(--green); background: var(--green-soft); border-color: rgba(22, 163, 74, 0.22); }
  .pill.reconnecting { color: var(--amber); background: var(--amber-soft); border-color: rgba(217, 119, 6, 0.25); }
  .pill.error { color: var(--red); background: var(--red-soft); border-color: rgba(220, 38, 38, 0.25); }
  .pulse-dot {
    width: 7px; height: 7px; border-radius: 50%; background: currentColor;
    animation: pulse 1.8s ease-in-out infinite;
    flex-shrink: 0;
  }
  @keyframes pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.35; transform: scale(0.82); }
  }

  .btn {
    height: 34px;
    padding: 0 13px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    font-size: 13px;
    cursor: pointer;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    white-space: nowrap;
    transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
  }
  .btn:hover { border-color: var(--pink); color: var(--pink-text); text-decoration: none; background: #fff9fb; }
  .btn-primary { background: var(--pink); border-color: var(--pink); color: #fff; font-weight: 600; }
  .btn-primary:hover { background: var(--pink-dark); border-color: var(--pink-dark); color: #fff; }
  .btn-danger { border-color: rgba(220, 38, 38, 0.3); color: var(--red); background: var(--surface); }
  .btn-danger:hover { background: var(--red-bright); border-color: var(--red-bright); color: #fff; }
  .btn-ghost { background: transparent; border-color: transparent; color: var(--text-muted); padding: 0 6px; height: 24px; font-size: 12px; }
  .btn-ghost:hover { background: rgba(15, 23, 42, 0.06); border-color: transparent; color: var(--text); }
  .btn-sm { height: 30px; padding: 0 10px; font-size: 12px; border-radius: 7px; }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; pointer-events: none; }

  .stats-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin-bottom: 16px;
  }
  @media (max-width: 1024px) {
    .stats-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (max-width: 560px) {
    .stats-grid { grid-template-columns: 1fr; }
  }
  .stat-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px 18px;
    box-shadow: var(--shadow);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .stat-card.active-highlight {
    border-color: var(--pink);
    box-shadow: 0 0 0 3px var(--pink-soft);
  }
  .stat-label { font-size: 12.5px; color: var(--text-muted); font-weight: 500; margin-bottom: 8px; }
  .stat-value {
    font-size: 27px;
    font-weight: 700;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
    display: flex;
    align-items: baseline;
    gap: 6px;
    flex-wrap: wrap;
  }
  .stat-slash { color: var(--border-strong); font-weight: 400; font-size: 20px; }
  .stat-sub { margin-top: 8px; font-size: 12px; color: var(--text-muted); }

  .charts-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.75fr) minmax(320px, 1fr);
    gap: 14px;
    margin-bottom: 16px;
    align-items: stretch;
  }
  @media (max-width: 980px) {
    .charts-grid { grid-template-columns: 1fr; }
  }
  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 18px;
    box-shadow: var(--shadow);
    display: flex;
    flex-direction: column;
  }
  .panel-header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 14px;
  }
  .panel-title { font-size: 15px; font-weight: 700; margin: 0; color: var(--text); }
  .panel-sub { font-size: 12px; color: var(--text-muted); margin-top: 2px; }

  .seg-control {
    display: inline-flex;
    background: var(--bg);
    padding: 3px;
    border-radius: 9px;
    gap: 2px;
    border: 1px solid var(--border);
  }
  .seg-btn {
    border: 0;
    background: transparent;
    padding: 5px 11px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    cursor: pointer;
    transition: all 0.15s ease;
  }
  .seg-btn.active {
    background: var(--surface);
    color: var(--pink-text);
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
  }

  .chart-wrap {
    position: relative;
    width: 100%;
    flex: 1;
    display: flex;
    align-items: center;
  }
  .chart-svg { width: 100%; height: auto; display: block; overflow: visible; user-select: none; }
  .chart-tooltip {
    position: absolute;
    pointer-events: none;
    z-index: 20;
    min-width: 164px;
    padding: 9px 12px;
    border-radius: 10px;
    background: rgba(21, 24, 33, 0.94);
    color: #fff;
    font-size: 12px;
    line-height: 1.55;
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.22);
    opacity: 0;
    transform: translate(-50%, -100%);
    transition: opacity 0.12s ease;
    white-space: nowrap;
  }
  .chart-tooltip.show { opacity: 1; }
  .chart-tooltip-title { font-weight: 700; margin-bottom: 4px; color: #f8fafc; font-variant-numeric: tabular-nums; }
  .chart-tooltip-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; font-variant-numeric: tabular-nums; }
  .chart-tooltip-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; margin-right: 6px; }

  .chart-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-secondary);
  }
  .chart-legend-group { display: flex; flex-wrap: wrap; gap: 16px; }
  .legend-item { display: inline-flex; align-items: center; gap: 6px; font-weight: 500; }
  .legend-line { width: 16px; height: 2.5px; border-radius: 2px; display: inline-block; }
  .legend-line-dashed { width: 16px; height: 0; border-top: 2px dashed #16a34a; display: inline-block; }

  .donut-layout {
    display: grid;
    grid-template-columns: 136px 1fr;
    gap: 16px;
    align-items: center;
  }
  @media (max-width: 480px) {
    .donut-layout { grid-template-columns: 1fr; justify-items: center; }
  }
  .section-divider {
    margin: 14px 0 10px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .metric-bars { display: flex; flex-direction: column; gap: 9px; }
  .bar-row-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 12px;
    margin-bottom: 4px;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }
  .bar-row-val { font-weight: 600; color: var(--text); }
  .bar-row-pct { color: var(--text-muted); font-weight: 400; margin-left: 3px; }
  .bar-track { width: 100%; height: 7px; background: #eef0f6; border-radius: 999px; overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 999px; transition: width 0.3s ease; }

  .toolbar {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 10px 14px;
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
    align-items: center;
    background: var(--bg);
    padding: 3px;
    border-radius: 8px;
    border: 1px solid var(--border);
    gap: 2px;
    height: 32px;
  }
  .tab {
    border: 0;
    background: transparent;
    height: 24px;
    padding: 0 12px;
    border-radius: 5px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-secondary);
    cursor: pointer;
    white-space: nowrap;
    transition: all 0.15s ease;
  }
  .tab.active {
    background: var(--surface);
    color: var(--pink-text);
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
  }
  .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  select, .filters input, .input {
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background-color: var(--surface);
    color: var(--text);
    font-size: 13px;
    outline: none;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }
  select {
    cursor: pointer;
    width: auto;
    flex: 0 0 auto;
    line-height: 30px;
    appearance: none;
    -webkit-appearance: none;
    padding-right: 30px;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23636c7e' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 10px center;
    background-size: 12px 12px;
  }
  .filters input { min-width: 190px; }
  select:focus, .filters input:focus, .input:focus {
    border-color: var(--pink);
    box-shadow: 0 0 0 3px var(--pink-soft);
  }

  .list { display: flex; flex-direction: column; gap: 12px; }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px 18px;
    box-shadow: var(--shadow);
  }
  .card.in-progress { border-color: var(--pink); box-shadow: 0 0 0 3px var(--pink-soft); }
  .card-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }
  .badges { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    line-height: 1.45;
  }
  .badge-bili { background: var(--blue-soft); color: var(--blue); }
  .badge-douyin { background: rgba(21, 24, 33, 0.08); color: #1f2430; }
  .badge-xhs { background: rgba(225, 29, 72, 0.1); color: #be123c; }
  .badge-entry { background: var(--surface-subtle); color: var(--text-secondary); border: 1px solid var(--border); font-weight: 500; }
  .badge-ai { background: var(--pink-soft); color: var(--pink-text); }
  .badge-ad { background: var(--amber-soft); color: var(--amber); }
  .badge-scam { background: var(--red-soft); color: var(--red); }
  .badge-ok { background: var(--green-soft); color: var(--green); }
  .badge-pending { background: var(--amber-soft); color: var(--amber); }
  .badge-running { background: var(--pink-soft); color: var(--pink-text); }
  .badge-muted { background: #eef0f6; color: var(--text-secondary); }
  .badge-fail { background: var(--red-soft); color: var(--red); }
  .badge-official { background: var(--purple-soft); color: var(--purple); }
  .badge-override { background: var(--purple-soft); color: var(--purple); }
  .badge-env { background: var(--blue-soft); color: var(--blue); }
  .meta-time { font-size: 12px; color: var(--text-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }

  .card-grid {
    display: grid;
    grid-template-columns: minmax(250px, 1fr) minmax(280px, 1.35fr);
    gap: 12px;
    margin-bottom: 10px;
  }
  @media (max-width: 820px) { .card-grid { grid-template-columns: 1fr; } }
  .info-box {
    background: var(--surface-subtle);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 11px 13px;
  }
  .info-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
    margin-bottom: 6px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .account-name { font-size: 15px; font-weight: 700; color: var(--text); margin-bottom: 4px; word-break: break-all; }
  .kv-line { font-size: 12.5px; color: var(--text-secondary); margin-top: 3px; word-break: break-word; }
  .comment-body {
    font-size: 13px; color: var(--text); white-space: pre-wrap; word-break: break-word;
    background: var(--surface); border: 1px solid var(--border); border-radius: 8px;
    padding: 8px 10px; max-height: 150px; overflow: auto;
  }
  .works-list { margin: 4px 0 0; padding-left: 18px; font-size: 12.5px; color: var(--text-secondary); }

  .stepper { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-bottom: 10px; }
  @media (max-width: 720px) { .stepper { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .step { padding: 7px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface-subtle); font-size: 12px; }
  .step.done { border-color: rgba(22, 163, 74, 0.3); background: rgba(22, 163, 74, 0.055); }
  .step.active { border-color: var(--pink); background: var(--pink-soft); }
  .step.warn { border-color: rgba(217, 119, 6, 0.35); background: rgba(217, 119, 6, 0.07); }
  .step.fail { border-color: rgba(220, 38, 38, 0.35); background: rgba(220, 38, 38, 0.07); }
  .step.skip { opacity: 0.6; }
  .step-name { font-weight: 600; color: var(--text); }
  .step-desc { font-size: 11.5px; color: var(--text-secondary); margin-top: 2px; word-break: break-word; }

  .quorum-bar { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .quorum-track { width: 68px; height: 7px; background: #e8ebf3; border-radius: 999px; overflow: hidden; }
  .quorum-fill { height: 100%; background: var(--pink); border-radius: 999px; transition: width 0.25s ease; }
  .quorum-fill.full { background: var(--green-bright); }

  .id-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 240px;
    vertical-align: middle;
  }
  .id-chip code {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 200px;
    display: inline-block;
    vertical-align: middle;
  }

  .pagination {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 16px;
    border-top: 1px solid var(--border);
    background: var(--surface-subtle);
    font-size: 12.5px;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }
  .pagination-btns { display: flex; align-items: center; gap: 6px; }

  .empty-state {
    text-align: center;
    padding: 44px 20px;
    color: var(--text-muted);
    background: var(--surface);
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius);
  }
  .toast {
    position: fixed;
    right: 20px;
    bottom: 24px;
    z-index: 120;
    max-width: 380px;
    padding: 10px 15px;
    border-radius: 10px;
    background: rgba(21, 24, 33, 0.94);
    color: #fff;
    font-size: 13px;
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.22);
    opacity: 0;
    transform: translateY(8px);
    pointer-events: none;
    transition: opacity 0.2s ease, transform 0.2s ease;
  }
  .toast.show { opacity: 1; transform: translateY(0); }
  .toast.err { background: rgba(185, 28, 28, 0.95); }
`;

export const SHARED_CHART_JS = `
  /** 将后端 UTC 桶键（YYYY-MM-DDTHH 或 YYYY-MM-DD）转为本地时区易读标签。 */
  function formatBucketLocal(bucket, mode) {
    const raw = String(bucket || '');
    if (mode === 'day') {
      const m = raw.match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
      if (!m) return { short: raw.slice(5), full: raw };
      return { short: m[2] + '-' + m[3], full: raw };
    }
    const m = raw.match(/^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2})$/);
    if (!m) return { short: raw.slice(11, 13) + ':00', full: raw };
    const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4])));
    const pad = (n) => String(n).padStart(2, '0');
    const short = pad(dt.getHours()) + ':00';
    const full = dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate()) + ' ' + short;
    return { short, full };
  }

  /**
   * 单调三次样条（Fritsch-Carlson 算法）：
   * 保证曲线在任意相邻点之间单调平滑，绝不出现向下穿破 Y=0 基准线的过冲伪影。
   */
  function buildMonotonePath(points) {
    const n = points.length;
    if (n === 0) return '';
    if (n === 1) return 'M ' + points[0][0].toFixed(1) + ' ' + points[0][1].toFixed(1);
    const dx = [], dy = [], slope = [], m = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i += 1) {
      dx[i] = points[i + 1][0] - points[i][0];
      dy[i] = points[i + 1][1] - points[i][1];
      slope[i] = dx[i] !== 0 ? dy[i] / dx[i] : 0;
    }
    m[0] = slope[0];
    m[n - 1] = slope[n - 2];
    for (let i = 1; i < n - 1; i += 1) {
      if (slope[i - 1] * slope[i] <= 0) {
        m[i] = 0;
      } else {
        m[i] = (slope[i - 1] + slope[i]) / 2;
      }
    }
    for (let i = 0; i < n - 1; i += 1) {
      if (slope[i] === 0) {
        m[i] = 0;
        m[i + 1] = 0;
      } else {
        const a = m[i] / slope[i];
        const b = m[i + 1] / slope[i];
        const s = a * a + b * b;
        if (s > 9) {
          const t = 3 / Math.sqrt(s);
          m[i] = t * a * slope[i];
          m[i + 1] = t * b * slope[i];
        }
      }
    }
    let d = 'M ' + points[0][0].toFixed(1) + ' ' + points[0][1].toFixed(1);
    for (let i = 0; i < n - 1; i += 1) {
      const h = dx[i];
      const cp1x = points[i][0] + h / 3;
      const cp1y = points[i][1] + (m[i] * h) / 3;
      const cp2x = points[i + 1][0] - h / 3;
      const cp2y = points[i + 1][1] - (m[i + 1] * h) / 3;
      d += ' C ' + cp1x.toFixed(1) + ' ' + cp1y.toFixed(1) + ', ' + cp2x.toFixed(1) + ' ' + cp2y.toFixed(1) + ', ' + points[i + 1][0].toFixed(1) + ' ' + points[i + 1][1].toFixed(1);
    }
    return d;
  }

  function renderTrendChart(container, buckets, mode, gradSuffix) {
    const w = 740, h = 232, padL = 40, padR = 26, padT = 18, padB = 34;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;
    const list = Array.isArray(buckets) ? buckets : [];
    const peak = Math.max(0, ...list.map((b) => Math.max(b.submitted || 0, b.approved || 0)));
    const maxVal = peak <= 1 ? 2 : peak <= 3 ? 4 : Math.ceil(peak / 4) * 4;
    const yTicks = maxVal <= 2 ? 2 : 4;

    const toX = (i) => list.length <= 1 ? padL + innerW / 2 : padL + (i / (list.length - 1)) * innerW;
    const toY = (v) => padT + innerH - (Math.max(0, v) / maxVal) * innerH;

    const subPts = list.map((b, i) => [toX(i), toY(b.submitted || 0)]);
    const appPts = list.map((b, i) => [toX(i), toY(b.approved || 0)]);
    const subLine = buildMonotonePath(subPts);
    const appLine = buildMonotonePath(appPts);
    const baseY = (padT + innerH).toFixed(1);
    const subArea = subPts.length
      ? subLine + ' L ' + subPts[subPts.length - 1][0].toFixed(1) + ' ' + baseY + ' L ' + subPts[0][0].toFixed(1) + ' ' + baseY + ' Z'
      : '';
    const appArea = appPts.length
      ? appLine + ' L ' + appPts[appPts.length - 1][0].toFixed(1) + ' ' + baseY + ' L ' + appPts[0][0].toFixed(1) + ' ' + baseY + ' Z'
      : '';

    let gridHtml = '';
    for (let t = 0; t <= yTicks; t += 1) {
      const val = Math.round((maxVal / yTicks) * t);
      const y = toY(val).toFixed(1);
      gridHtml += '<line x1="' + padL + '" y1="' + y + '" x2="' + (w - padR) + '" y2="' + y + '" stroke="' + (t === 0 ? '#d8dde8' : '#eef1f7') + '" stroke-width="1" />'
        + '<text x="' + (padL - 10) + '" y="' + (Number(y) + 4) + '" text-anchor="end" fill="#687082" font-size="11.5">' + val + '</text>';
    }

    // 均匀选取 6~7 个 X 轴标签，确保末位不拥挤
    const labelCount = mode === 'day' ? 7 : 6;
    const labelIndices = new Set();
    if (list.length > 0) {
      for (let k = 0; k < labelCount; k += 1) {
        const idx = Math.round((k * (list.length - 1)) / (labelCount - 1));
        labelIndices.add(idx);
      }
    }
    let xLabelsHtml = '';
    list.forEach((b, i) => {
      if (!labelIndices.has(i)) return;
      const x = toX(i).toFixed(1);
      const lbl = formatBucketLocal(b.bucket, mode).short;
      xLabelsHtml += '<line x1="' + x + '" y1="' + baseY + '" x2="' + x + '" y2="' + (Number(baseY) + 4) + '" stroke="#cbd2e1" stroke-width="1" />'
        + '<text x="' + x + '" y="' + (h - 10) + '" text-anchor="middle" fill="#687082" font-size="11.5">' + lbl + '</text>';
    });

    // 只在非零值节点常驻绘制实心圆点，零值保持简洁平滑基线；交互时由准星高亮双点
    const nonZeroDotsHtml = list.map((b, i) => {
      let s = '';
      if ((b.submitted || 0) > 0) {
        s += '<circle cx="' + subPts[i][0].toFixed(1) + '" cy="' + subPts[i][1].toFixed(1) + '" r="3.6" fill="#ff6699" stroke="#fff" stroke-width="1.8" />';
      }
      if ((b.approved || 0) > 0) {
        s += '<circle cx="' + appPts[i][0].toFixed(1) + '" cy="' + appPts[i][1].toFixed(1) + '" r="3.2" fill="#16a34a" stroke="#fff" stroke-width="1.8" />';
      }
      return s;
    }).join('');

    const slotW = list.length > 1 ? innerW / (list.length - 1) : innerW;
    const hitRectsHtml = list.map((_, i) => {
      const cx = toX(i);
      const rx = Math.max(padL, cx - slotW / 2);
      const rw = Math.min(w - padR, cx + slotW / 2) - rx;
      return '<rect data-hit-idx="' + i + '" x="' + rx.toFixed(1) + '" y="' + padT + '" width="' + Math.max(8, rw).toFixed(1) + '" height="' + innerH + '" fill="transparent" style="cursor:crosshair" />';
    }).join('');

    const gp = 'gradPink_' + gradSuffix;
    const gg = 'gradGreen_' + gradSuffix;

    container.innerHTML = '<svg class="chart-svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="审核趋势曲线">'
      + '<defs>'
        + '<linearGradient id="' + gp + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ff6699" stop-opacity="0.24"/><stop offset="100%" stop-color="#ff6699" stop-opacity="0.01"/></linearGradient>'
        + '<linearGradient id="' + gg + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#16a34a" stop-opacity="0.18"/><stop offset="100%" stop-color="#16a34a" stop-opacity="0.01"/></linearGradient>'
      + '</defs>'
      + gridHtml + xLabelsHtml
      + (subArea ? '<path d="' + subArea + '" fill="url(#' + gp + ')" />' : '')
      + (appArea ? '<path d="' + appArea + '" fill="url(#' + gg + ')" />' : '')
      + (appLine ? '<path d="' + appLine + '" fill="none" stroke="#16a34a" stroke-width="2" stroke-dasharray="4 3" stroke-linecap="round" />' : '')
      + (subLine ? '<path d="' + subLine + '" fill="none" stroke="#ff6699" stroke-width="2.5" stroke-linecap="round" />' : '')
      + nonZeroDotsHtml
      + '<line data-crosshair x1="0" y1="' + padT + '" x2="0" y2="' + baseY + '" stroke="#94a3b8" stroke-width="1" stroke-dasharray="3 3" style="display:none" />'
      + '<circle data-hover-sub cx="0" cy="0" r="5" fill="#ff6699" stroke="#fff" stroke-width="2" style="display:none" />'
      + '<circle data-hover-app cx="0" cy="0" r="4.5" fill="#16a34a" stroke="#fff" stroke-width="2" style="display:none" />'
      + hitRectsHtml
      + '</svg>'
      + '<div class="chart-tooltip" data-tooltip></div>';

    const svg = container.querySelector('svg');
    const tip = container.querySelector('[data-tooltip]');
    const cross = svg.querySelector('[data-crosshair]');
    const hSub = svg.querySelector('[data-hover-sub]');
    const hApp = svg.querySelector('[data-hover-app]');

    const showAt = (idx) => {
      const b = list[idx];
      if (!b) return;
      const sx = subPts[idx][0], sy = subPts[idx][1], ay = appPts[idx][1];
      cross.setAttribute('x1', sx.toFixed(1));
      cross.setAttribute('x2', sx.toFixed(1));
      cross.style.display = '';
      hSub.setAttribute('cx', sx.toFixed(1));
      hSub.setAttribute('cy', sy.toFixed(1));
      hSub.style.display = '';
      hApp.setAttribute('cx', sx.toFixed(1));
      hApp.setAttribute('cy', ay.toFixed(1));
      hApp.style.display = '';

      const lbl = formatBucketLocal(b.bucket, mode).full;
      tip.innerHTML = '<div class="chart-tooltip-title">' + lbl + '</div>'
        + '<div class="chart-tooltip-row"><span><i class="chart-tooltip-dot" style="background:#ff6699"></i>提交审核</span><strong>' + (b.submitted || 0) + '</strong></div>'
        + '<div class="chart-tooltip-row"><span><i class="chart-tooltip-dot" style="background:#16a34a"></i>通过入池</span><strong>' + (b.approved || 0) + '</strong></div>'
        + '<div class="chart-tooltip-row"><span><i class="chart-tooltip-dot" style="background:#d97706"></i>待第 2 人</span><strong>' + (b.pending || 0) + '</strong></div>';

      const rect = svg.getBoundingClientRect();
      const px = (sx / w) * rect.width;
      const py = (Math.min(sy, ay) / h) * rect.height;
      const clampedX = Math.max(88, Math.min(rect.width - 88, px));
      tip.style.left = clampedX.toFixed(0) + 'px';
      tip.style.top = Math.max(66, py - 10).toFixed(0) + 'px';
      tip.classList.add('show');
    };

    const hideTip = () => {
      cross.style.display = 'none';
      hSub.style.display = 'none';
      hApp.style.display = 'none';
      tip.classList.remove('show');
    };

    svg.addEventListener('pointermove', (evt) => {
      const target = evt.target && evt.target.getAttribute ? evt.target.getAttribute('data-hit-idx') : null;
      if (target !== null) showAt(Number(target));
    });
    svg.addEventListener('pointerleave', hideTip);
  }

  function renderDonutSvg(segments, centerLabel, centerValue) {
    const r = 49, cx = 66, cy = 66, circ = 2 * Math.PI * r;
    const total = segments.reduce((sum, s) => sum + (s.value || 0), 0);
    let offset = 0;
    const arcs = total > 0
      ? segments.filter((s) => s.value > 0).map((s) => {
          const frac = s.value / total;
          const gap = segments.filter((x) => x.value > 0).length > 1 ? 1.8 : 0;
          const dash = Math.max(1.5, frac * circ - gap);
          const html = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="' + s.color + '" stroke-width="15" stroke-dasharray="' + dash.toFixed(2) + ' ' + (circ - dash).toFixed(2) + '" stroke-dashoffset="' + (-offset).toFixed(2) + '" transform="rotate(-90 ' + cx + ' ' + cy + ')"><title>' + s.label + ': ' + s.value + ' (' + Math.round(frac * 100) + '%)</title></circle>';
          offset += frac * circ;
          return html;
        }).join('')
      : '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="#e5e8f0" stroke-width="15" />';
    return '<svg width="132" height="132" viewBox="0 0 132 132">'
      + arcs
      + '<text x="' + cx + '" y="' + (cy - 2) + '" text-anchor="middle" font-size="22" font-weight="700" fill="#151821" style="font-variant-numeric:tabular-nums">' + centerValue + '</text>'
      + '<text x="' + cx + '" y="' + (cy + 16) + '" text-anchor="middle" font-size="11.5" fill="#687082">' + centerLabel + '</text>'
      + '</svg>';
  }
`;
