/**
 * 看板共享样式与前端纯 SVG 高级可视化组件脚本片段（零外部 CDN 依赖）：
 * - 平滑三次贝塞尔双曲线面积图（支持 24 小时 / 14 天切换与悬停浮层提示）
 * - 环形占比图（Donut Chart）
 * - 水平分组进度条
 */

export const SHARED_BOARD_CSS = `
  :root {
    --bg: #f5f6fa;
    --surface: #ffffff;
    --surface-subtle: #fafbfe;
    --border: #e6e8f0;
    --text: #18191c;
    --text-secondary: #585f6e;
    --text-muted: #8b93a4;
    --pink: #ff6699;
    --pink-dark: #e84b85;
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
    --radius: 14px;
    --shadow: 0 2px 12px rgba(24, 25, 28, 0.05);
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
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
    background: rgba(24, 25, 28, 0.05);
    padding: 1px 5px;
    border-radius: 4px;
  }
  .container {
    max-width: 1320px;
    margin: 0 auto;
    padding: 20px 20px 56px;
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
    width: 36px;
    height: 36px;
    border-radius: 10px;
    background: linear-gradient(135deg, #ff6699, #e84b85);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 15px;
    box-shadow: 0 4px 12px rgba(255, 102, 153, 0.35);
    flex-shrink: 0;
  }
  .brand h1 { margin: 0; font-size: 20px; font-weight: 700; }
  .brand-sub { color: var(--text-muted); font-size: 12px; margin-top: 2px; }
  .top-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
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
  .pill.live { color: var(--green); background: var(--green-soft); border-color: rgba(22, 163, 74, 0.25); }
  .pill.reconnecting { color: var(--amber); background: var(--amber-soft); border-color: rgba(217, 119, 6, 0.25); }
  .pill.error { color: var(--red); background: var(--red-soft); border-color: rgba(220, 38, 38, 0.25); }
  .pulse-dot {
    width: 8px; height: 8px; border-radius: 50%; background: currentColor;
    animation: pulse 1.6s infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.4; transform: scale(0.8); }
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
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .btn:hover { border-color: var(--pink); color: var(--pink); text-decoration: none; }
  .btn-primary { background: var(--pink); border-color: var(--pink); color: #fff; }
  .btn-primary:hover { background: var(--pink-dark); border-color: var(--pink-dark); color: #fff; }
  .btn-danger { border-color: rgba(220, 38, 38, 0.35); color: var(--red); background: var(--surface); }
  .btn-danger:hover { background: var(--red); border-color: var(--red); color: #fff; }
  .btn-sm { padding: 4px 10px; font-size: 12px; }
  .btn:disabled { opacity: 0.55; cursor: not-allowed; }

  .stats-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 12px;
    margin-bottom: 16px;
  }
  .stat-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 15px 16px;
    box-shadow: var(--shadow);
  }
  .stat-card.active-highlight {
    border-color: var(--pink);
    box-shadow: 0 0 0 3px var(--pink-soft);
  }
  .stat-label { font-size: 12px; color: var(--text-muted); margin-bottom: 6px; }
  .stat-value { font-size: 26px; font-weight: 700; line-height: 1.15; letter-spacing: -0.02em; }
  .stat-sub { margin-top: 6px; font-size: 12px; color: var(--text-secondary); }

  .charts-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.85fr) minmax(300px, 1fr);
    gap: 14px;
    margin-bottom: 16px;
  }
  @media (max-width: 960px) {
    .charts-grid { grid-template-columns: 1fr; }
  }
  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px;
    box-shadow: var(--shadow);
  }
  .panel-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
  }
  .panel-title { font-size: 15px; font-weight: 700; margin: 0; }
  .panel-sub { font-size: 12px; color: var(--text-muted); }

  .seg-control {
    display: inline-flex;
    background: var(--bg);
    padding: 3px;
    border-radius: 8px;
    gap: 3px;
  }
  .seg-btn {
    border: 0;
    background: transparent;
    padding: 4px 10px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    cursor: pointer;
  }
  .seg-btn.active { background: var(--surface); color: var(--pink); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08); }

  .chart-wrap { position: relative; width: 100%; }
  .chart-svg { width: 100%; height: auto; display: block; overflow: visible; }
  .chart-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    margin-top: 8px;
    font-size: 12px;
    color: var(--text-secondary);
  }
  .legend-item { display: inline-flex; align-items: center; gap: 6px; }
  .legend-swatch { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
  .donut-layout {
    display: grid;
    grid-template-columns: 148px 1fr;
    gap: 14px;
    align-items: center;
  }
  @media (max-width: 480px) {
    .donut-layout { grid-template-columns: 1fr; justify-items: center; }
  }
  .metric-bars { display: flex; flex-direction: column; gap: 9px; margin-top: 12px; }
  .bar-row-head { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 4px; color: var(--text-secondary); }
  .bar-track { width: 100%; height: 8px; background: var(--bg); border-radius: 999px; overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 999px; transition: width 0.3s ease; }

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
  .tabs { display: inline-flex; background: var(--bg); padding: 3px; border-radius: 9px; gap: 4px; flex-wrap: wrap; }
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
  .tab.active { background: var(--surface); color: var(--pink); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08); }
  .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .filters select, .filters input, .input {
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
    font-size: 13px;
    outline: none;
  }
  .filters input { min-width: 200px; }
  .filters select:focus, .filters input:focus, .input:focus { border-color: var(--pink); }

  .list { display: flex; flex-direction: column; gap: 12px; }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 15px 16px;
    box-shadow: var(--shadow);
  }
  .card.in-progress { border-color: var(--pink); box-shadow: 0 0 0 2px var(--pink-soft); }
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
  .badge-override { background: var(--purple-soft); color: var(--purple); }
  .badge-env { background: var(--blue-soft); color: #0369a1; }
  .meta-time { font-size: 12px; color: var(--text-muted); white-space: nowrap; }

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
  .account-name { font-size: 15px; font-weight: 700; color: var(--text); margin-bottom: 4px; word-break: break-all; }
  .kv-line { font-size: 12px; color: var(--text-secondary); margin-top: 3px; word-break: break-all; }
  .comment-body {
    font-size: 13px; color: var(--text); white-space: pre-wrap; word-break: break-word;
    background: var(--surface); border: 1px solid var(--border); border-radius: 7px;
    padding: 8px 10px; max-height: 150px; overflow: auto;
  }
  .works-list { margin: 4px 0 0; padding-left: 18px; font-size: 12px; color: var(--text-secondary); }

  .stepper { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; margin-bottom: 10px; }
  @media (max-width: 720px) { .stepper { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .step { padding: 7px 9px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface-subtle); font-size: 12px; }
  .step.done { border-color: rgba(22, 163, 74, 0.35); background: rgba(22, 163, 74, 0.06); }
  .step.active { border-color: var(--pink); background: var(--pink-soft); }
  .step.warn { border-color: rgba(217, 119, 6, 0.4); background: rgba(217, 119, 6, 0.08); }
  .step.fail { border-color: rgba(220, 38, 38, 0.4); background: rgba(220, 38, 38, 0.08); }
  .step.skip { opacity: 0.55; }
  .step-name { font-weight: 700; color: var(--text); }
  .step-desc { font-size: 11px; color: var(--text-secondary); margin-top: 2px; word-break: break-word; }

  .quorum-bar { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; }
  .quorum-track { width: 68px; height: 7px; background: var(--border); border-radius: 999px; overflow: hidden; }
  .quorum-fill { height: 100%; background: var(--pink); border-radius: 999px; transition: width 0.25s ease; }
  .quorum-fill.full { background: var(--green); }

  .empty-state {
    text-align: center;
    padding: 44px 20px;
    color: var(--text-muted);
    background: var(--surface);
    border: 1px dashed var(--border);
    border-radius: var(--radius);
  }
  .toast {
    position: fixed;
    right: 20px;
    bottom: 24px;
    z-index: 120;
    max-width: 380px;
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
`;

export const SHARED_CHART_JS = `
  function buildSmoothPath(points) {
    if (!points.length) return '';
    if (points.length === 1) return 'M ' + points[0][0] + ' ' + points[0][1];
    let d = 'M ' + points[0][0].toFixed(1) + ' ' + points[0][1].toFixed(1);
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[Math.max(0, i - 1)];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[Math.min(points.length - 1, i + 2)];
      const cp1x = p1[0] + (p2[0] - p0[0]) / 6;
      const cp1y = p1[1] + (p2[1] - p0[1]) / 6;
      const cp2x = p2[0] - (p3[0] - p1[0]) / 6;
      const cp2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += ' C ' + cp1x.toFixed(1) + ' ' + cp1y.toFixed(1) + ', ' + cp2x.toFixed(1) + ' ' + cp2y.toFixed(1) + ', ' + p2[0].toFixed(1) + ' ' + p2[1].toFixed(1);
    }
    return d;
  }

  function renderTrendSvg(buckets, mode) {
    const w = 720, h = 220, padL = 38, padR = 16, padT = 16, padB = 30;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;
    const list = Array.isArray(buckets) && buckets.length ? buckets : [];
    const maxVal = Math.max(4, ...list.map((b) => Math.max(b.submitted || 0, b.approved || 0, b.pending || 0)));
    const yTicks = 4;

    const toX = (i) => list.length <= 1 ? padL + innerW / 2 : padL + (i / (list.length - 1)) * innerW;
    const toY = (v) => padT + innerH - (Math.max(0, v) / maxVal) * innerH;

    const subPts = list.map((b, i) => [toX(i), toY(b.submitted || 0)]);
    const appPts = list.map((b, i) => [toX(i), toY(b.approved || 0)]);
    const subLine = buildSmoothPath(subPts);
    const appLine = buildSmoothPath(appPts);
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
      gridHtml += '<line x1="' + padL + '" y1="' + y + '" x2="' + (w - padR) + '" y2="' + y + '" stroke="#eef0f6" stroke-width="1" />'
        + '<text x="' + (padL - 8) + '" y="' + (Number(y) + 4) + '" text-anchor="end" fill="#8b93a4" font-size="11">' + val + '</text>';
    }

    const stepX = mode === 'day' ? 2 : 4;
    let xLabelsHtml = '';
    list.forEach((b, i) => {
      if (i % stepX !== 0 && i !== list.length - 1) return;
      const raw = String(b.bucket || '');
      const label = mode === 'day' ? raw.slice(5) : (raw.slice(11, 13) + ':00');
      xLabelsHtml += '<text x="' + toX(i).toFixed(1) + '" y="' + (h - 8) + '" text-anchor="middle" fill="#8b93a4" font-size="11">' + label + '</text>';
    });

    const dotsHtml = list.map((b, i) => {
      const tip = String(b.bucket || '') + ' · 提交 ' + (b.submitted || 0) + ' · 入池 ' + (b.approved || 0) + ' · 待仲裁 ' + (b.pending || 0);
      return '<g>'
        + '<circle cx="' + subPts[i][0].toFixed(1) + '" cy="' + subPts[i][1].toFixed(1) + '" r="3.2" fill="#ff6699" stroke="#fff" stroke-width="1.5"><title>' + tip + '</title></circle>'
        + '<circle cx="' + appPts[i][0].toFixed(1) + '" cy="' + appPts[i][1].toFixed(1) + '" r="3" fill="#16a34a" stroke="#fff" stroke-width="1.5"><title>' + tip + '</title></circle>'
        + '</g>';
    }).join('');

    return '<svg class="chart-svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="审核趋势曲线">'
      + '<defs>'
        + '<linearGradient id="gradPink" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ff6699" stop-opacity="0.28"/><stop offset="100%" stop-color="#ff6699" stop-opacity="0.01"/></linearGradient>'
        + '<linearGradient id="gradGreen" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#16a34a" stop-opacity="0.22"/><stop offset="100%" stop-color="#16a34a" stop-opacity="0.01"/></linearGradient>'
      + '</defs>'
      + gridHtml + xLabelsHtml
      + (subArea ? '<path d="' + subArea + '" fill="url(#gradPink)" />' : '')
      + (appArea ? '<path d="' + appArea + '" fill="url(#gradGreen)" />' : '')
      + (subLine ? '<path d="' + subLine + '" fill="none" stroke="#ff6699" stroke-width="2.5" stroke-linecap="round" />' : '')
      + (appLine ? '<path d="' + appLine + '" fill="none" stroke="#16a34a" stroke-width="2.2" stroke-linecap="round" />' : '')
      + dotsHtml
      + '</svg>';
  }

  function renderDonutSvg(segments, centerLabel, centerValue) {
    const r = 52, cx = 70, cy = 70, circ = 2 * Math.PI * r;
    const total = segments.reduce((sum, s) => sum + (s.value || 0), 0);
    let offset = 0;
    const arcs = total > 0
      ? segments.filter((s) => s.value > 0).map((s) => {
          const frac = s.value / total;
          const dash = frac * circ;
          const html = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="' + s.color + '" stroke-width="18" stroke-dasharray="' + dash.toFixed(2) + ' ' + (circ - dash).toFixed(2) + '" stroke-dashoffset="' + (-offset).toFixed(2) + '" transform="rotate(-90 ' + cx + ' ' + cy + ')"><title>' + s.label + ': ' + s.value + ' (' + Math.round(frac * 100) + '%)</title></circle>';
          offset += dash;
          return html;
        }).join('')
      : '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="#e6e8f0" stroke-width="18" />';
    return '<svg width="140" height="140" viewBox="0 0 140 140">'
      + arcs
      + '<text x="' + cx + '" y="' + (cy - 3) + '" text-anchor="middle" font-size="22" font-weight="700" fill="#18191c">' + centerValue + '</text>'
      + '<text x="' + cx + '" y="' + (cy + 16) + '" text-anchor="middle" font-size="11" fill="#8b93a4">' + centerLabel + '</text>'
      + '</svg>';
  }
`;
