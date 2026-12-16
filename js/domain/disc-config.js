/* P1-W1 第三刀：底层配置与申赎规则（T1）—— app.js 1577–2009 整块逐字迁出。
   口径全在 js/core/disc.js；本模块只做三件事：把字段拼成卡、把表单收进 DATA、把缺失如实显示出来。
   DATA 走 store.js live binding；app.js 私有的 saveLocal / 各 render 函数 / autoPush / webankHintHtml / UI / RULES_QUOTES
   通过 setDiscConfigDeps 反向注入（延续 W2 的 setXxxDeps 模式，打断 app.js ↔ 本模块的隐式环）。 */
import { esc, toast, uid } from "../core/util.js";
import { openSheet, closeSheet } from "../ui/sheet.js";
import { ORG_NAME, regCodeOf, fetchStatus } from "../core/orgs.js";
import { parseProductInput, rowAddable } from "../core/paste.js";
import WEBANK_SHELF from "../core/webank-shelf.js";
import { matchShelf } from "../core/webank.js";
import {
  DISC_TIERS, normDisc, discGaps, discHasContent, feeRateFor,
  DISC_TIER_LABEL, DISC_GAP_LABEL, parseDiscForm,
  rulesDue, rulesFeedReg, RULES_COOLDOWN_DAYS,
} from "../core/disc.js";
import { rulesOrgOk } from "../core/native-fetch.js";
import { nativeFetchAvailable, bridgeMissingMsg } from "../core/native-shell.js";
import { DATA } from "../core/store.js";

/* 本地 DOM 取元素器：与 util.js 的 $ 同义（getElementById），但显式标注返回 any。
   原块在 app.js 里不受 tsc 检查，迁到 js/ 后需此标注才能过 strict:false 的属性访问。
   调用点逐字不变。 */
const $ = (id) => /** @type {any} */ (document.getElementById(id));

/* app 层依赖注入槽：默认空实现，init 里 setDiscConfigDeps 覆盖。
   UI / RULES_QUOTES 会被重新赋值或原地改，用 getter 延迟取值拿最新版本。 */
let _saveLocal = () => {};
let _renderProdDetail = () => {};
let _renderProd = () => {};
let _renderHome = () => {};
let _autoPush = () => {};
let _webankHintHtml = (/** @type {any} */ code) => "";
let _getUI = () => ({});
let _getRulesQuotes = () => ({});
export function setDiscConfigDeps(deps) {
  if (deps.saveLocal) _saveLocal = deps.saveLocal;
  if (deps.renderProdDetail) _renderProdDetail = deps.renderProdDetail;
  if (deps.renderProd) _renderProd = deps.renderProd;
  if (deps.renderHome) _renderHome = deps.renderHome;
  if (deps.autoPush) _autoPush = deps.autoPush;
  if (deps.webankHintHtml) _webankHintHtml = deps.webankHintHtml;
  if (deps.getUI) _getUI = deps.getUI;
  if (deps.getRulesQuotes) _getRulesQuotes = deps.getRulesQuotes;
}

export const DISC_STATUS_TEXT = { none: "未录入", manual: "手工录入", auto: "检索回填" };
/* 有内容却没出处 = 脏数据指示器，不是「未录入」：
   前端写入路径（parseDiscForm）本来就不允许这种组合存进去，会出现只可能是
   手工改过的数据或别的设备推上来的快照。说成「未录入」是撒谎（屏幕上明明有值），
   说成「手工录入」更糟 —— 那等于给一条追不到处的规则盖了可信的章。
   「有没有内容」的判据本身在 js/core/disc.js 的 discHasContent()，体检页共用它。 */
export function discStatusText(p) {
  const d = normDisc(p && p.disc);
  if (!discHasContent(d)) return DISC_STATUS_TEXT.none;
  if (!d.source) return "缺出处";
  return DISC_STATUS_TEXT[d.status] || DISC_STATUS_TEXT.none;
}

/* 定期报告·持有资产实况（holdings）：从定期投资报告披露的「报告期末持有资产情况」。
   这是判断底层风险的主要依据，与上面「说明书披露范围」互补。只展示结构化值 + 出处链接；
   每条占比是百分数本身，null 表示该列没抽到 / 原文没给，绝不显示成 0。 */
export function holdingsCard(d) {
  const h = d && d.holdings;
  if (!h) return "";
  let out = `<details style="margin-top:10px"><summary style="cursor:pointer">定期报告 · 持有资产实况</summary>`;
  if (h.assetClasses && h.assetClasses.length) {
    out += `<table class="navtbl" style="margin-top:8px">
      <thead><tr><th>报告期末资产分类</th><th>穿透前占比</th><th>穿透后占比</th></tr></thead><tbody>
      ${h.assetClasses.map(a => `<tr><td>${esc(a.category)}</td>
        <td>${a.beforePct === null ? `<span class="muted">未披露</span>` : a.beforePct + "%"}</td>
        <td>${a.afterPct === null ? `<span class="muted">未披露</span>` : a.afterPct + "%"}</td></tr>`).join("")}
      </tbody></table>`;
  }
  if (h.topHoldings && h.topHoldings.length) {
    out += `<table class="navtbl" style="margin-top:8px">
      <thead><tr><th>报告期末持有前十项资产（穿透前）</th><th>持有金额（元）</th><th>占净资产比例</th></tr></thead><tbody>
      ${h.topHoldings.map(t => `<tr><td>${esc(t.name)}</td>
        <td>${t.amount === null ? `<span class="muted">未披露</span>` : Number(t.amount).toLocaleString("zh-CN")}</td>
        <td>${t.pct === null ? `<span class="muted">未披露</span>` : t.pct + "%"}</td></tr>`).join("")}
      </tbody></table>`;
  }
  const meta = [];
  if (h.asOf) meta.push("报告期末 " + esc(h.asOf));
  if (h.leveragePct !== null && h.leveragePct !== undefined) meta.push("穿透后杠杆率 " + h.leveragePct + "%");
  if (h.custodian) meta.push("托管人 " + esc(h.custodian));
  const src = h.source && h.source.url
    ? `<div class="tip" style="margin-top:8px">出处：${esc(DISC_TIER_LABEL[h.source.tier] || h.source.tier)}`
      + `${h.source.publishedAt ? " · 披露 " + esc(h.source.publishedAt) : ""}`
      + `｜<a href="${esc(h.source.url)}" target="_blank" rel="noopener">${esc(h.source.url.slice(0, 60))}${h.source.url.length > 60 ? "…" : ""}</a></div>`
    : "";
  out += `<div class="tip" style="margin-top:8px">${meta.join(" · ")}</div>${src}
    <div class="cap" style="padding:6px 0 0">持有资产是定期投资报告披露的事实口径：穿透前 / 穿透后两列分母不同，各自占产品总资产；null 表示该列没抽到或原文没给，与 0 不同义。</div></details>`;
  return out;
}

/* 一张卡：有值就照录展示，没值就写「未披露」并说清它挡住后面哪一步。
   不猜、不填默认值 —— 未披露的赎回费在换仓建议里只能是「信息不足」，
   这里若显示成 0%，用户会以为赎回不要钱。 */
export function discCard(p, pos) {
  const d = normDisc(p.disc);
  const gaps = discGaps(p.disc);
  const rows = [];
  rows.push(`<tr><td>最短持有 / 封闭</td><td>${d.lockDays === null
    ? `<span class="muted">未披露</span>` : d.lockDays === 0
      ? "无持有期限制" : d.lockDays + " 天"}</td></tr>`);
  rows.push(`<tr><td>开放与赎回安排</td><td>${d.openRule ? esc(d.openRule) : `<span class="muted">未披露</span>`}</td></tr>`);
  rows.push(`<tr><td>赎回费分档</td><td>${d.feeRedeem.length
    ? d.feeRedeem.map(f => `${f.from}–${f.to === null ? "不限" : f.to} 天 <b>${f.ratePct}%</b>`).join("<br>")
    : `<span class="muted">未披露 · 换仓成本算不了</span>`}</td></tr>`);
  rows.push(`<tr><td>底层资产配置</td><td>${d.assets.length
    ? d.assets.map(a => `${esc(a.name)}${a.pct === null ? "" : " <b>" + a.pct + "%</b>"}`).join("<br>")
    : `<span class="muted">未披露</span>`}</td></tr>`);
  rows.push(`<tr><td>投资范围（短引）</td><td>${d.investScope ? esc(d.investScope) : `<span class="muted">未披露</span>`}</td></tr>`);
  /* 已持仓时把「当前落在哪一档」直接说出来了，用户才看得见录进去的东西有没有被用上。
     这里只取档、不给建议 —— 建议是下面 T7a「现在赎的话」与 T7b「换到另一只的话」两张卡的事。 */
  const holdRate = pos && pos.shares > 0 && typeof pos.holdDays === "number"
    ? feeRateFor(p.disc, pos.holdDays) : null;
  /* 把「录进去的档位真的被取到了」显示出来：只显示落在哪一档，不显示任何建议。
     越界一步就会让用户以为换仓结论已经出来了 —— 结论有它自己的两张卡（v74 / v75）。 */
  const holdLine = typeof holdRate === "number"
    ? `<div class="tip" style="margin-top:8px">按当前持有 ${Math.floor(pos.holdDays)} 天，赎回费落在 <b>${holdRate}%</b> 这一档（仅取档展示，判断在下面的卡里）。</div>`
    : "";
  const src = d.source
    ? `<div class="tip" style="margin-top:8px">出处：${esc(DISC_TIER_LABEL[d.source.tier] || d.source.tier)}`
      + `${d.source.publishedAt ? " · 披露 " + esc(d.source.publishedAt) : ""}`
      + `｜<a href="${esc(d.source.url)}" target="_blank" rel="noopener">${esc(d.source.url.slice(0, 60))}${d.source.url.length > 60 ? "…" : ""}</a></div>`
    : "";
  const warn = gaps.length && discHasContent(d)
    ? `<div class="tip" style="margin-top:8px">⚠️ 还缺 ${gaps.length} 项（${gaps.map(g => esc(DISC_GAP_LABEL[g] || g)).join("、")}），缺失项在持仓分析里只会得到「信息不足」，不会由模型补猜。</div>`
    : "";
  /* 还缺东西时得说清「这几项会不会自己补上、什么时候补」：
     只报缺口不报下一步，用户会以为得天天手工催；反过来在网页版上说「等下次同步」
     就是撒谎 —— 这一版根本没有本机抓取。 */
  let autoTip = "";
  if (gaps.length && rulesOrgOk(p)) {
    if (!nativeFetchAvailable()) {
      autoTip = `<div class="tip" style="margin-top:8px">${esc(bridgeMissingMsg("网页版没有本机抓取，规则自动回填用不了：这几项请照说明书手工录入。"))}</div>`;
    } else if (rulesDue(p)) {
      autoTip = `<div class="tip" style="margin-top:8px">下一次本机抓取会顺带去官网档案补这几项（北银 / 农银几秒，徽银要在产品列表里翻页找，可能要一两分钟）。</div>`;
    } else if (p.rulesAt) {
      autoTip = `<div class="tip" style="margin-top:8px">上一次官网检索是 ${esc(String(p.rulesAt).slice(0, 10))}，${RULES_COOLDOWN_DAYS} 天内不重复翻页；这几项要是官网档案里本来就没有（赎回费分档在说明书 PDF 里），只能手工补。</div>`;
    } else {
      autoTip = `<div class="tip" style="margin-top:8px">这几项已经录齐到不用再去官网检索；要继续手工核对就照披露原文改。</div>`;
    }
  }
  /* v81 第 4 步：云端规则 feed 带回来的披露原文摘录（内存态，不进 DATA）。
     用 <details> 折叠、纯 HTML 无内联 handler —— handlers.test.mjs 的桥接扫描
     只认 on*="fn(...)" 里的第一个函数名，这里不新增任何入口名。
     没有摘录就整块不渲染，绝不留一个点开是空的「原文摘录」。 */
  const qReg = rulesFeedReg(p);
  const q = qReg ? _getRulesQuotes()[qReg] : null;
  const qKeys = q && typeof q === "object"
    ? Object.keys(q).filter(k => q[k] !== null && q[k] !== undefined && String(q[k]) !== "") : [];
  const qRows = qKeys.map(k =>
    `<tr><td style="white-space:nowrap">${esc(DISC_GAP_LABEL[k] || k)}</td><td style="white-space:pre-wrap;word-break:break-all">${esc(String(q[k]))}</td></tr>`).join("");
  const quoteHtml = qKeys.length
    ? `<details style="margin-top:10px"><summary style="cursor:pointer">披露原文摘录（${qKeys.length} 项）</summary>
      <table class="navtbl" style="margin-top:8px"><tbody>${qRows}</tbody></table>
      <div class="cap" style="padding:6px 0 0">摘录只作核对用，机器仍按上表结构化字段判断；原文与结构化值不一致时请照披露原文手工改。</div></details>`
    : "";
  return `<table class="navtbl"><thead><tr><th>披露项</th><th>录入内容</th></tr></thead><tbody>${rows.join("")}</tbody></table>
    ${src}${holdLine}${warn}${autoTip}${quoteHtml}${holdingsCard(d)}
    <div class="cap" style="padding:6px 0 0">口径为照录披露原文：null 表示未披露，与「0」不同义；占比与费率均为百分数本身。</div>`;
}

/* 录入 / 编辑表单（独立一张 sheet，不塞进「添加产品」：
   添加时手上通常只有代码，披露文件是之后另找时间读的。） */
/* 从产品详情进来时先关掉那一层：closeSheet + openSheet 必须在同一个同步拍里，
   弹层才是「替换」而不是叠加（openSheet 里靠 sheetPopPending 补压哨兵）。
   入口名写成 onclick 的第一个调用，是因为 handlers.test.mjs 的桥接扫描只认
   on*="fn(...)" 里的第一个函数名 —— 用「closeSheet();openDisc(...)」这种多语句，
   openDisc 会被判成挂了 window 却没人调的多余名字。 */
export function openDisc(pid) {
  closeSheet();
  const p = DATA.products.find(x => x.id === pid);
  if (!p) return toast("产品不存在，请刷新后重试");
  const d = normDisc(p.disc);
  const feeText = d.feeRedeem.map(f => `${f.from}${f.to === null ? "+" : "-" + f.to} ${f.ratePct}`).join("\n");
  const asText = d.assets.map(a => `${a.name}${a.pct === null ? "" : " " + a.pct}`).join("\n");
  const tierOpt = DISC_TIERS.map(t => `<option value="${t}"${d.source && d.source.tier === t ? " selected" : ""}>${esc(DISC_TIER_LABEL[t] || t)}</option>`).join("");
  openSheet(`<div class="sheet-t"><h3>底层配置与申赎规则</h3><button class="x" onclick="closeSheet()">✕</button></div>
    <div class="note b" style="margin-bottom:12px">
      给 <b>${esc(prodLabel(p))}</b> 录入披露原文里的规则。<br>
      只照录，不概括：<b>留空就是「未披露」</b>，后面的持仓分析遇到空项只会输出「信息不足」，
      不会替它猜一个数 —— 所以宁可不填，也别填一个看着像的。
    </div>
    <div class="field"><label>最短持有 / 封闭天数</label>
      <input id="dLock" inputmode="numeric" placeholder="如 7；开放式无持有期填 0" value="${d.lockDays === null ? "" : d.lockDays}">
      <div class="tip">「XX 天持有期」就填 XX；确需表达「没有持有期」请填 0，留空是未披露</div>
    </div>
    <div class="field"><label>开放与赎回安排</label>
      <input id="dOpen" placeholder="如 每周二开放赎回，T+1 到账" value="${esc(d.openRule)}">
    </div>
    <div class="field"><label>赎回费分档（每行一档）</label>
      <textarea id="dFee" rows="4" placeholder="0-7 1.50&#10;7-30 0.50&#10;30+ 0">${esc(feeText)}</textarea>
      <div class="tip">写成「起始-结束 费率%」，最后一档没有上限就写「30+ 0」；区间必须首尾相接，有空洞会被拦下</div>
    </div>
    <div class="field"><label>底层资产配置（每行一项）</label>
      <textarea id="dAssets" rows="4" placeholder="非标准化债权类资产 42.5&#10;同业存单 30&#10;债券 27.5">${esc(asText)}</textarea>
      <div class="tip">写成「名称 占比%」；名称照披露原文（如「现金及银行存款」「非标准化债权类资产」「信托」）</div>
    </div>
    <div class="field"><label>投资范围（只摘关键句）</label>
      <textarea id="dScope" rows="3" placeholder="如 固定收益类资产不低于 80%…">${esc(d.investScope)}</textarea>
    </div>
    <div class="note" style="margin:6px 0 10px">出处是必填项：填了内容就得说清从哪来，否则保存会被拦下。</div>
    <div class="field"><label>披露页链接</label>
      <input id="dUrl" placeholder="https://…" value="${esc(d.source ? d.source.url : "")}">
    </div>
    <div class="field"><label>来源类型</label>
      <select id="dTier">${tierOpt}</select>
    </div>
    <div class="field"><label>披露日期（页面上写的那个日期）</label>
      <input id="dPub" placeholder="如 2026-09-30" value="${esc(d.source ? d.source.publishedAt : "")}">
    </div>
    <div class="row-btn">
      <button class="btn gh" style="flex:1" onclick="closeSheet()">取消</button>
      <button class="btn pri" style="flex:1" onclick="saveDisc('${p.id}')">保存</button>
    </div>`);
}

export function saveDisc(pid) {
  const p = DATA.products.find(x => x.id === pid);
  if (!p) return toast("产品不存在，请刷新后重试");
  const { disc, errors } = parseDiscForm({
    lockDays: $("dLock").value,
    openRule: $("dOpen").value,
    feeRedeem: $("dFee").value,
    assets: $("dAssets").value,
    investScope: $("dScope").value,
    sourceUrl: $("dUrl").value,
    sourceTier: $("dTier").value,
    sourceTitle: "",
    sourcePublishedAt: $("dPub").value
  });
  /* 有错就一条都不存：半截保存会让产品看起来「有配置」，
     而 T7 会拿着缺档的规则算出看不出错的建议。 */
  if (errors.length) return toast(errors[0], 4200);
  p.disc = disc;
  _saveLocal(); closeSheet();
  toast(disc.status === "none" ? "已清空该项配置（按未披露处理）" : "底层配置已保存", 2000);
  _renderProdDetail();
  _autoPush();
}

/* B10-EXT-W1：LLM 整簇（含三个 window.__llm* 回调）已逐字迁往 js/domain/llm-ui.js，import 时回调即挂载。 */

/* 粘贴内容到产品键：纯函数已拆到 js/core/paste.js（可被 node --test 直接测）。
   这里只保留依赖 DATA / DOM 的去重、预览与落库。 */

/* 产品显示名：链接添加的骨架产品名称是空的（留给云端回填），列表要有兜底 */
export function prodLabel(p) {
  if (!p) return "未命名产品";
  return p.name || p.code || p.prodCode || "未命名产品";
}
/* 同代码去重 */
export function findDupProduct(r) {
  const c = String(r.code || "").toUpperCase(), pc = String(r.prodCode || "").toUpperCase();
  const bp = String((r && r.bocPid) || "").toUpperCase();   /* v135 中行手机银行代码同场查重 */
  return DATA.products.find(p =>
    (c && regCodeOf(p).toUpperCase() === c) ||
    (pc && String(p.prodCode || "").toUpperCase() === pc) ||
    (bp && String(p.bocPid || "").toUpperCase() === bp)) || null;
}

export function openLinkAdd() {
  openSheet(`<div class="sheet-t"><h3>粘贴添加产品</h3><button class="x" onclick="closeSheet()">✕</button></div>
    <div class="note b" style="margin-bottom:12px">
      把<b>产品页面链接</b>（银行 App / 微信里复制的那条）粘进来即可。<b>一行一只，可以一次贴很多行。</b><br>
      链接里带产品代码或登记编码时自动识别；若贴的是公众号文章之类的链接，
      请把<b>登记编码</b>或<b>产品代码</b>一并贴上。只有代码时<b>让它单独占一行</b>
      （如 <b>25112035B</b>），和别的文字混在一行时可能认不出来。
    </div>
    <div class="field"><label>粘贴链接 / 代码 / 含代码的文本（可多行）</label>
      <textarea id="lkInput" rows="5" oninput="previewLink()" placeholder="每行一只产品，例如：&#10;https://…?PROD_CODE=YJ01251204A&#10;https://…?prodRegCode=Z7008926000006&#10;25112035B（二维码里的产品代码，单独一行）"
        style="width:100%;padding:11px 12px;border:1.5px solid var(--line);border-radius:11px;font-size:13px;font-family:inherit;color:var(--ink);outline:none;resize:vertical"></textarea>
    </div>
    <button class="btn gh full" onclick="qrPick()">📱 扫二维码添加（微众分享海报）</button>
    <input type="file" id="qrFile" accept="image/*" style="display:none" onchange="qrShot(this)">
    <div class="tip">在微众 App 产品页点「分享」生成海报，截图后在这里选图：二维码里带着该产品的销售代码，本机解开后自动反查发行方并填好机构，图片不上传。</div>
    <div id="lkPreview"></div>
    <div class="field"><label>产品名称 <span class="muted">（可留空，云端抓到后自动补全；多行粘贴时不套用）</span></label>
      <input id="lkName" placeholder="留空即可">
    </div>
    <div class="field"><label>发行机构 <span class="muted">（识别不出机构的行靠它兜底）</span></label>
      <input id="lkInst" placeholder="如 北银理财有限责任公司" oninput="previewLink()">
      <div class="tip">云端靠这个字段选数据源：填理财公司全名（含「理财」即可），识别出代码时会自动补上</div>
    </div>
    <div class="row-btn">
      <button class="btn gh" style="flex:1" onclick="closeSheet()">取消</button>
      <button class="btn pri" style="flex:1" id="lkSave" onclick="saveFromLink()">确认添加</button>
    </div>`);
  _getUI().linkParsed = null; _getUI().linkRows = null;
  previewLink();
}

/* 多行粘贴：每行当一个产品解析，**每行都有结果**（不认识的不会被静默丢掉）。
   单行仍走原来那套更详细的说明，老用户看到的东西不变。
   ★ 批内同码也要标成 dup：预览算「可添加几只」时如果只看 DATA、不看本批，
     两行相同的代码会被数成 2 只，而保存循环里的 findDupProduct 只会落 1 只
     （2026-10-30 审计抓到的不同源）。 */
export function parseProductLines(text) {
  const rows = [];
  const seen = new Map();           /* 本批已出现的产品键 -> 首次出现的行号 */
  String(text == null ? "" : text).split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const r = parseProductInput(line);
    if (!r.ok) { rows.push({ ln: i + 1, raw: line, r, status: "bad", key: "", note: r.msg }); return; }
    /* v135：中行链接行只有 bocPid（prodCode 故意留空），key 带 BOC: 前缀防
       与其它键空间撞车，批内同 bocPid 也要标 dup。 */
    const key = r.bocPid ? "BOC:" + r.bocPid : (r.prodCode || r.code || "").toUpperCase();
    const dup = findDupProduct(r);
    const twin = key && seen.get(key);
    if (key && !seen.has(key)) seen.set(key, i + 1);
    rows.push({
      ln: i + 1, raw: line, r,
      status: (dup || twin) ? "dup" : "add",
      key: r.bocPid ? "BOC:" + r.bocPid : (r.prodCode || r.code),
      inst: ORG_NAME[r.org] || "",
      note: dup ? `已存在「${prodLabel(dup)}」`
        : twin ? `与本批第 ${twin} 行同码，只加一次`
        : (ORG_NAME[r.org] || (r.code ? "有登记编码，机构可留空（中国理财网按编码取）"
          : "机构未识别：云端会先拿代码去微众/网商货架反查，查到就能取净值；"
            + "查不到则要手填发行机构，并补登记编码（Z 开头）")),
    });
  });
  return rows;
}

/* 按钮文案跟着预览走：写「确认添加 N 只」就只会加这 N 只。
   why：一只都加不了时说明原因（缺机构、已存在），别让用户点下去才知道。 */
export function setLinkSave(n, why) {
  const b = $("lkSave"); if (!b) return;
  b.textContent = n ? `确认添加 ${n} 只` : (why || "没有可添加的产品");
  b.disabled = !n;
}

export function previewLink() {
  const box = $("lkPreview"); if (!box) return;
  const text = $("lkInput") ? $("lkInput").value : "";
  const rows = parseProductLines(text);
  _getUI().linkRows = rows;
  const single = rows.length === 1 ? rows[0] : null;
  _getUI().linkParsed = single ? single.r : parseProductInput(text);
  const instEl = $("lkInst");
  /* 单行时把识别出的机构自动补上；多行不自动填 —— 各家机构不同，填一个是误导。
     ★ 机构必须落进 inst：云端 detect_org 靠它判机构（见本段顶部契约说明） */
  if (single && single.inst && instEl && !instEl.value.trim()) instEl.value = single.inst;

  if (!rows.length) {
    setLinkSave(0);
    box.innerHTML = `<div class="note" style="margin-bottom:12px">${esc(_getUI().linkParsed.msg || "请粘贴产品链接、产品代码或登记编码")}</div>`;
    return;
  }
  if (single) {
    const r = single.r;
    /* 认不出的一行不能被算成「可添加 1 只」：以前按钮写「确认添加 1 只」、点下去才
       toast「没有可添加的产品」—— 扫微众海报（华夏销售码 25112035B，形态表不认）
       踩到的就是这条。现在解析层已收裸码，这里再兜一道，两者不一致时以「不可加」为准。 */
    if (single.status === "bad") {
      box.innerHTML = `<div class="note" style="margin-bottom:12px">${esc(r.msg || "这一行没认出产品代码或登记编码")}</div>`;
      setLinkSave(0);
      return;
    }
    const dup = single.status === "dup" ? findDupProduct(r) : null;
    /* 机构：形态识别出来的优先，其次取用户在下方「发行机构」栏填的（扫码那条会先填好） */
    const manual = (instEl || {}).value ? String(instEl.value).trim() : "";
    const inst = (r.org && (ORG_NAME[r.org] || r.org)) || manual;
    /* 能不能真加，判据要和 saveFromLink **同一个函数**（js/core/paste.js rowAddable）：
       有机构 / 有登记编码 / 整行裸码 三者之一才放行 —— 按钮不能承诺了再拒绝。 */
    const canAdd = !dup && rowAddable(r, manual);
    const parts = [];
    if (r.code) parts.push(`登记编码 <b>${esc(r.code)}</b>`);
    if (r.prodCode) parts.push(`产品代码 <b>${esc(r.prodCode)}</b>`);
    if (inst) parts.push(`发行机构 <b>${esc(inst)}</b>`);
    box.innerHTML = `<div class="note${dup ? "" : " g"}" style="margin-bottom:12px">
      ${parts.join(" · ")}<br>
      ${dup ? `⚠️ 已存在同代码产品「${esc(prodLabel(dup))}」，无需重复添加`
        : (r.code ? "保存后同步到云端，下一次抓取自动补全产品名称与历史净值。"
          : (inst
            ? "没有登记编码也能抓：云端按「产品代码 + 发行机构」选源，"
              + "在微众/网商货架上的产品还会直接按代码取现值。抓不到时再补登记编码（Z 开头）。"
            : (r.bare
              ? "机构栏留空也能试：云端先拿这个代码去微众/网商货架目录（454 只）反查发行方，"
                + "查到就直接取净值；反查不到再来补「发行机构」或登记编码（Z 开头）。"
              : "⚠️ 机构栏还空着：请在下方「发行机构」填理财公司全名（如「华夏理财」），"
                + "或补登记编码（Z 开头）—— 两个都没有，云端会以「无法识别机构」跳过这只。")))}
    </div>`;
    /* v97：单行录入/扫码命中微众货架 → 预告可匹配字段与代销银行（未命中返回空串） */
    box.innerHTML += _webankHintHtml(r.prodCode || r.code || "");
    setLinkSave(canAdd ? 1 : 0, dup ? "已在台账里" : "先填发行机构");
    return;
  }
  const c = { add: 0, dup: 0, bad: 0 };
  rows.forEach(x => { c[x.status] = (c[x.status] || 0) + 1; });
  /* 多行：机构栏是「兜底」用的，填了就对所有缺机构的行生效；
     判据与保存端同一个函数，且批内同码只算一只（见 parseProductLines） */
  const manualM = (instEl || {}).value ? String(instEl.value).trim() : "";
  const nAdd = rows.filter(x => x.status === "add" && rowAddable(x.r, manualM)).length;
  const nBlocked = rows.filter(x => x.status === "add").length - nAdd;
  /* v97：多行粘贴里统计命中微众稳健货架的只数（只做汇总，不逐行塞卡片） */
  const wbHits = rows.filter(x => matchShelf(WEBANK_SHELF, x.key || "").hit).length;
  const wbLine = wbHits
    ? `<br><span style="color:var(--brand)">其中 ${wbHits} 只命中微众稳健货架，保存后产品详情可动态显示匹配字段与代销银行</span>` : "";
  box.innerHTML = `<div class="note${nAdd ? " g" : ""}" style="margin-bottom:12px">
      <b style="color:var(--brand)">${nAdd}</b> 只可添加&nbsp;&nbsp;
      <b style="color:var(--ink3)">${c.dup}</b> 只已存在&nbsp;&nbsp;
      <b style="color:var(--gold)">${c.bad}</b> 行无法识别
      ${nBlocked ? `&nbsp;&nbsp;<b style="color:var(--gold)">${nBlocked}</b> 只缺机构/编码` : ""}${wbLine}
    </div>
    <div style="max-height:200px;overflow:auto"><table class="navtbl">
      <thead><tr><th>产品键</th><th style="text-align:left">机构 / 说明</th></tr></thead>
      <tbody>${rows.slice(0, 40).map(x => `<tr>
        <td>${esc(x.key || "—")}</td>
        <td style="text-align:left;font-size:11px;color:var(${x.status !== "add" || !rowAddable(x.r, manualM) ? "--gold" : "--ink3"})">${esc(x.note)}</td>
      </tr>`).join("")}</tbody></table></div>
    ${rows.length > 40 ? `<div class="muted" style="font-size:11px;padding:6px 0">只显示前 40 行（共 ${rows.length} 行）</div>` : ""}`;
  setLinkSave(nAdd, nBlocked ? "先填发行机构" : "");
}

export function saveFromLink() {
  if (!$("mask").classList.contains("show")) return;   /* 防快速双击重复添加 */
  /* 用预览时那份解析结果 —— 按钮上写多少只，就只加多少只 */
  const rows = _getUI().linkRows || parseProductLines($("lkInput") ? $("lkInput").value : "");
  const manualInst = ($("lkInst").value || "").trim();
  /* 能落库的行 = 预览里算「可添加」的那些：两边调的是同一个 rowAddable
     （js/core/paste.js），批内同码也已在 parseProductLines 标成 dup。
     剩下只有链接里一个 prodCode 参数、又认不出发行方的仍然挡住 —— 货架反查
     不到的就是一条永远抓不到净值的空记录，不如让用户先补一项。 */
  const adds = rows.filter(x => x.status === "add" && rowAddable(x.r, manualInst));
  if (!adds.length) {
    const dupN = rows.filter(x => x.status === "dup").length;
    const needInst = rows.filter(x => x.status === "add").length;
    return toast(dupN ? `已存在的 ${dupN} 只无需重复添加`
      : (needInst ? `还有 ${needInst} 只认不出发行机构：在「发行机构」栏填理财公司全名（如 招银理财），或补登记编码（Z 开头）`
        : "没有可添加的产品"), 4600);
  }
  const name = ($("lkName").value || "").trim();     /* 允许留空：留给云端 merge_nav 回填 */
  let ok = 0;
  for (const x of adds) {
    const inst = x.inst || manualInst;
    if (findDupProduct(x.r)) continue;               /* 同一批里重复的代码，第二条在这里被挡下 */
    DATA.products.push({
      id: uid(), navHistory: {}, createdAt: Date.now(),
      code: x.r.code || "", prodCode: x.r.prodCode || "",
      bocPid: x.r.bocPid || "",                       /* v135 中行手机银行代码 */
      name: rows.length === 1 ? name : "",           /* 多行粘贴不套用同一个名称 */
      inst, fromLink: true,
    });
    ok++;
  }
  if (!ok) return toast("这些代码已经在台账里了", 3600);
  _saveLocal(); closeSheet();
  if (rows.length === 1 && ok === 1) {
    const st = fetchStatus(DATA.products[DATA.products.length - 1]);
    toast(`已添加${st.ok ? "，" + st.txt : "。" + st.txt}。云端抓取后会自动补全名称与净值`, st.ok ? 3200 : 4400);
  } else {
    const skipped = adds.length - ok;
    toast(`已添加 ${ok} 只` + (skipped ? `，跳过 ${skipped} 只（缺机构或已存在）` : "")
      + "。云端抓取后会自动补全名称与净值", 4400);
  }
  _renderProd(); _renderHome();
  _autoPush();
}
