/// <reference path="../b10-bridge-globals.d.ts" />
/* B10-EXT-W2：备份流程（从 app.js 5060-5188 整段迁出，函数体逐字未改，
   仅三处状态写回改为 setData/setSync/setSyncSt —— 模块内 let 赋值影响不到 app.js 的 let）。
   静态 import：bkEncrypt/bkDecrypt ← backup-crypto.js；setUpdState ← app-update.js；
   AIX_LS/LGM_LS ← auth-keys.js。
   反向注入（打断 app.js ↔ 本模块的环）：所有 app.js 常量/状态/渲染函数经 setBackupDeps 注入。
   __bkDone/__bkLlmDone 是 bkCall 内的动态回话赋值，随簇搬入，verify-web 第3项扫闭包。 */
import { bkEncrypt, bkDecrypt } from "./backup-crypto.js";
import { setUpdState } from "./app-update.js";
import { AIX_LS, LGM_LS } from "../core/auth-keys.js";

/* 反向注入槽：app.js 启动时 setBackupDeps 一次。 */
let APP_VER = "", LS_DATA = "", LS_SYNC = "", LS_ST = "", LS_NOTIFY = "", LS_MANUAL = "", LS_UPD = "";
let toast = /** @type {any} */ (() => {}), today = /** @type {any} */ (() => ""), esc = /** @type {any} */ ((s) => s);
let applyCalendarConfig = /** @type {any} */ (() => {}), saveLocal = /** @type {any} */ (() => {});
let renderHome = /** @type {any} */ (() => {}), renderTrade = /** @type {any} */ (() => {}), renderProd = /** @type {any} */ (() => {}), renderSet = /** @type {any} */ (() => {});
let getLlmBridge = () => null;
let getSync = () => ({ owner: "" });
/* owner 只读占位：注入后经 getter 延迟取 app.js 的 SYNC.owner，保留 SYNC.owner 字面（测试/契约按字面断言）。 */
const SYNC = { get owner() { try { return getSync().owner || ""; } catch (e) { return ""; } } };
let getSyncSt = () => ({});
let setData = /** @type {any} */ (() => {}), setSync = /** @type {any} */ (() => {}), setSyncSt = /** @type {any} */ (() => {});

export function setBackupDeps(deps = {}) {
  const d = deps;
  if (typeof d.APP_VER === "string") APP_VER = d.APP_VER;
  if (typeof d.LS_DATA === "string") LS_DATA = d.LS_DATA;
  if (typeof d.LS_SYNC === "string") LS_SYNC = d.LS_SYNC;
  if (typeof d.LS_ST === "string") LS_ST = d.LS_ST;
  if (typeof d.LS_NOTIFY === "string") LS_NOTIFY = d.LS_NOTIFY;
  if (typeof d.LS_MANUAL === "string") LS_MANUAL = d.LS_MANUAL;
  if (typeof d.LS_UPD === "string") LS_UPD = d.LS_UPD;
  if (typeof d.toast === "function") toast = d.toast;
  if (typeof d.today === "function") today = d.today;
  if (typeof d.esc === "function") esc = d.esc;
  if (typeof d.applyCalendarConfig === "function") applyCalendarConfig = d.applyCalendarConfig;
  if (typeof d.saveLocal === "function") saveLocal = d.saveLocal;
  if (typeof d.renderHome === "function") renderHome = d.renderHome;
  if (typeof d.renderTrade === "function") renderTrade = d.renderTrade;
  if (typeof d.renderProd === "function") renderProd = d.renderProd;
  if (typeof d.renderSet === "function") renderSet = d.renderSet;
  if (typeof d.getLlmBridge === "function") getLlmBridge = d.getLlmBridge;
  if (typeof d.getSync === "function") getSync = d.getSync;
  if (typeof d.getSyncSt === "function") getSyncSt = d.getSyncSt;
  if (typeof d.setData === "function") setData = d.setData;
  if (typeof d.setSync === "function") setSync = d.setSync;
  if (typeof d.setSyncSt === "function") setSyncSt = d.setSyncSt;
}

/* App 加密槽桥：判「方法在不在」，与 gh 桥同一口径。
   出口归属遵守 OWNERS 表：SYNC/LEDGERME/AIXHUB 三槽走 NavBridge.__bkDone，
   LLM 槽走 LlmBridge.__bkLlmDone —— 旧壳可能只有其一，逐槽如实降级。 */
function bkBridge() {
  try { return !!(window.NativeNav && typeof window.NativeNav.backupSecrets === "function"); }
  catch (e) { return false; }
}
function llmBkBridge() {
  try { const b = getLlmBridge(); return !!(b && typeof b.backupLlmSecret === "function"); }
  catch (e) { return false; }
}
function bkCall(fn, args, onDone) {
  const id = "bk" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const t = setTimeout(() => { try { delete window.__bkDone; delete window.__bkLlmDone; } catch (e) { } onDone(null); }, 8000);
  window.__bkDone = window.__bkLlmDone = function (rid, res) {
    if (rid !== id) return;
    clearTimeout(t);
    try { delete window.__bkDone; delete window.__bkLlmDone; } catch (e) { }
    onDone(res || null);
  };
  try { fn(id, ...args); }
  catch (e) { clearTimeout(t); try { delete window.__bkDone; delete window.__bkLlmDone; } catch (e2) { } onDone(null); }
}
/* 导出：两桥拼装四槽（LLM 槽拿不到就缺着，由调用方如实提示） */
async function bkFetchSlots() {
  if (!bkBridge()) return null;
  const r = await new Promise(res => bkCall(window.NativeNav.backupSecrets, [], res));
  if (!r || !r.ok) return null;
  const out = Object.assign({}, r.secrets || {});
  return out;
}
/* 回填：两桥分发，返回实际写入槽数 */
async function bkRestoreSlots(slots) {
  let n = 0;
  if (bkBridge()) {
    const r = await new Promise(res => bkCall(window.NativeNav.restoreSecrets,
      [JSON.stringify({ sync: slots.sync || "", ledgerme: slots.ledgerme || "", aixhub: slots.aixhub || "" })], res));
    if (r && r.ok) n += r.restored || 0;
  }
  return n;
}

/* Web 层收集/写回：账本、同步配置、状态键、两套登录态；
   不备份 bdCols（列缓存）与 nativeFetchAt（时间戳）—— 可再生信息不进备份 */
export function bkCollectWeb() {
  const grab = keys => Object.fromEntries(Object.values(keys).map(k => [k, localStorage.getItem(k) || ""]));
  return {
    data: localStorage.getItem(LS_DATA) || "",
    sync: localStorage.getItem(LS_SYNC) || "",
    st: localStorage.getItem(LS_ST) || "",
    notify: localStorage.getItem(LS_NOTIFY) || "",
    manual: localStorage.getItem(LS_MANUAL) || "",
    upd: localStorage.getItem(LS_UPD) || "",
    aix: grab(AIX_LS),
    lgm: grab(LGM_LS)
  };
}

export async function exportFullBackup() {
  const p1 = prompt("设置备份口令（至少 8 位；口令不存任何地方，忘了就解不开）：");
  if (p1 == null) return;
  if (p1.length < 8) return toast("口令至少 8 位", 3200);
  const p2 = prompt("再输一遍口令确认：");
  if (p2 == null) return;
  if (p1 !== p2) return toast("两次口令不一致，已取消", 3200);
  toast("正在打包…", 1600);
  const payload = { web: bkCollectWeb(), meta: { app: APP_VER, ts: new Date().toISOString(), owner: SYNC.owner || "" } };
  const slots = await bkFetchSlots();
  if (slots) payload.slots = slots;
  /* D1：F13 模型接入 UI 已删（B7），文案不再枚举该项密钥；保留逐字断言锚点"不含 App 加密区密钥"。 */
  if (!slots) toast("网页端备份：不含 App 加密区密钥（PAT/Cookie 等）", 4200);
  const container = await bkEncrypt(payload, p1);
  const blob = new Blob([container], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `理财台账全量备份_${today()}.licai`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast(slots ? "已导出全量备份（含密钥，请妥善保管文件与口令）" : "已导出备份（网页层）", 3600);
}

export async function importFullBackup() {
  const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".licai,.json";
  inp.onchange = () => {
    const f = inp.files[0]; if (!f) return;
    const rd = new FileReader();
    rd.onload = async () => {
      try {
        const pass = prompt("输入备份口令：");
        if (pass == null || pass === "") return;
        let payload;
        try { payload = await bkDecrypt(rd.result, pass); }
        catch (e) { return toast(e.message, 4200); }
        const w = payload.web || {};
        if (!w.data) return toast("备份里没有账本数据，文件异常", 4200);
        const meta = payload.meta || {};
        const hasKeys = !!payload.slots;
        if (!confirm(`备份时间：${(meta.ts || "?").slice(0, 19).replace("T", " ")}\n来源版本：${meta.app || "?"} · owner：${meta.owner || "?"}\n内容：账本 + 同步配置${hasKeys ? " + 全部密钥（PAT/Cookie 等）" : "（不含密钥）"}\n\n导入将覆盖本机现有数据与配置，确定？`)) return;
        /* owner：备份带的与当前不同时问一句 —— 改名/迁移场景的第一落点 */
        let owner = "";
        try { owner = (JSON.parse(w.sync || "{}").owner) || ""; } catch (e) { }
        if (owner && SYNC.owner && owner !== SYNC.owner) {
          const useBk = confirm(`备份的同步 owner 是「${owner}」，当前是「${SYNC.owner}」。\n确定=用备份的 owner；取消=保留当前。`);
          if (!useBk) {
            try { const o = JSON.parse(w.sync); o.owner = SYNC.owner; w.sync = JSON.stringify(o); } catch (e) { }
          }
        }
        const put = (k, v) => { if (v != null) try { localStorage.setItem(k, v); } catch (e) { } };
        put(LS_DATA, w.data); put(LS_SYNC, w.sync); put(LS_ST, w.st);
        put(LS_NOTIFY, w.notify); put(LS_MANUAL, w.manual); put(LS_UPD, w.upd);
        setUpdState(w.upd);   /* B10-T3：UPD 状态搬进模块，备份恢复后同步一次 */
        Object.values(AIX_LS).forEach(k => put(k, (w.aix || {})[k] || ""));
        Object.values(LGM_LS).forEach(k => put(k, (w.lgm || {})[k] || ""));
        try { setData(Object.assign({ products: [], trades: [], settings: {} }, JSON.parse(w.data))); } catch (e) { }
        try { setSync(Object.assign(getSync(), JSON.parse(w.sync || "{}"))); } catch (e) { }
        try { setSyncSt(Object.assign(getSyncSt(), JSON.parse(w.st || "{}"))); } catch (e) { }
        applyCalendarConfig(); saveLocal();
        if (hasKeys) {
          const n = await bkRestoreSlots(payload.slots);
          if (n > 0) toast(`密钥已回填 ${n} 项`, 3000);
          else toast("密钥回填失败，可在设置页手动重配", 3600);
        }
        renderHome(); renderTrade(); renderProd(); renderSet();
        toast("已恢复全量备份" + (hasKeys ? "，建议进设置页点「保存并测试」验证同步" : ""), 4200);
      } catch (e) { toast("恢复失败：" + e.message, 4200); }
    };
    rd.readAsText(f);
  };
  inp.click();
}
