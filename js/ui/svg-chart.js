/* B10-T2：内联 SVG 双轴折线图（从 app.js 整块迁出，函数体与注释逐字未改）。
   静态依赖：esc（js/core/util.js）。月报渲染层仍由 app.js 经 configureMonthlyView 注入本函数。
   画图这一层不认识钱：fmt 必须由调用方传已遮过的文本。 */
import { esc } from "../core/util.js";

/* 内联 SVG 双轴折线图：vals 走左轴（净值），ov 走右轴（叠加指标） */
/* 纵轴标签格式化：净值图用四位小数（默认），月报的累计收益用元。
   fmt 由调用方传入，且必须是「已经遮过」的文本 —— 画图这一层不认识钱。 */
export function svgChart(dates, vals, ov, fmt) {
  const W = 640, H = 230, L = 50, R = 58, T = 16, B = 26;
  const lab = fmt || (v => v.toFixed(4));
  const iw = W - L - R, ih = H - T - B;
  const n = vals.length;
  if (!n) return `<div class="empty">该区间内没有净值数据</div>`;
  let nMin = vals[0], nMax = vals[0];
  for (const v of vals) { if (v < nMin) nMin = v; if (v > nMax) nMax = v; }
  const span = (nMax - nMin) || Math.max(nMax * 0.004, 0.0008);
  const lo = nMin - span * 0.18, hi = nMax + span * 0.18;
  const Yn = v => T + (1 - (v - lo) / (hi - lo)) * ih;
  const X = i => (n === 1 ? L + iw / 2 : L + i / (n - 1) * iw);

  /* 叠加序列的右轴域（必须含 0，否则看不出正负） */
  let oLo = 0, oHi = 0, hasOv = false, Yo = (v) => T;
  if (ov) {
    let mn = Infinity, mx = -Infinity, cnt = 0;
    for (const v of ov) if (v !== null && isFinite(v)) { cnt++; if (v < mn) mn = v; if (v > mx) mx = v; }
    if (cnt >= 2) {
      hasOv = true;
      oLo = Math.min(0, mn); oHi = Math.max(0, mx);
      if (oHi - oLo < 1e-9) oHi = oLo + 1;
      Yo = v => T + (1 - (v - oLo) / (oHi - oLo)) * ih;
    }
  }
  const navPts = [];
  for (let i = 0; i < n; i++) navPts.push(X(i).toFixed(1) + "," + Yn(vals[i]).toFixed(1));
  const area = `${L},${(T + ih).toFixed(1)} ` + navPts.join(" ") + ` ${(L + iw).toFixed(1)},${(T + ih).toFixed(1)}`;

  let g = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" style="display:block">`;
  g += `<polygon points="${area}" fill="rgba(91,91,214,.10)" stroke="none"/>`;
  if (hasOv) {
    const op = [];
    for (let i = 0; i < n; i++) {
      const v = ov[i];
      if (v === null || !isFinite(v)) continue;
      op.push(X(i).toFixed(1) + "," + Yo(v).toFixed(1));
    }
    if (oLo < 0 && oHi > 0) {
      const y0 = Yo(0).toFixed(1);
      g += `<line x1="${L}" y1="${y0}" x2="${L + iw}" y2="${y0}" stroke="#d9dbe6" stroke-width="0.8" stroke-dasharray="3 3"/>`;
    }
    g += `<polyline points="${op.join(" ")}" fill="none" stroke="#f0a020" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  g += `<polyline points="${navPts.join(" ")}" fill="none" stroke="#5b5bd6" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  g += `<circle cx="${X(n - 1).toFixed(1)}" cy="${Yn(vals[n - 1]).toFixed(1)}" r="3" fill="#5b5bd6"/>`;
  /* 左轴：净值 */
  g += `<text x="${L - 8}" y="${T + 4}" text-anchor="end" font-size="10" fill="#9aa0bb">${lab(nMax)}</text>`;
  g += `<text x="${L - 8}" y="${T + ih}" text-anchor="end" font-size="10" fill="#9aa0bb">${lab(nMin)}</text>`;
  /* 右轴：叠加指标 */
  if (hasOv) {
    g += `<text x="${L + iw + 8}" y="${T + 4}" font-size="10" fill="#e08b00">${oHi.toFixed(2)}</text>`;
    g += `<text x="${L + iw + 8}" y="${T + ih}" font-size="10" fill="#e08b00">${oLo.toFixed(2)}</text>`;
  }
  /* 横轴日期 */
  g += `<text x="${L}" y="${H - 8}" font-size="10" fill="#9aa0bb">${esc(dates[0].slice(5))}</text>`;
  g += `<text x="${L + iw}" y="${H - 8}" text-anchor="end" font-size="10" fill="#9aa0bb">${esc(dates[n - 1].slice(5))}</text>`;
  g += `</svg>`;
  return g;
}
