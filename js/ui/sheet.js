// @ts-check
/* ============================================================
   弹层基础（B9 · T1 从 app.js 原样拆出，机制不变）
   ------------------------------------------------------------
   v56：弹层（二级页面）要能被手机返回手势 / 返回键关掉。
   做法是「打开时往历史里压一条哨兵条目」：
     · 手势返回 → 壳走 goBack()（MainActivity.onBackPressed 一直是
       「canGoBack 就 goBack，否则退出 App」）→ 触发这里的 popstate → 把弹层收掉；
     · 点 ✕ / 点遮罩 → closeSheet() 自己把那条哨兵退掉（sheetPopPending 记着这次退栈）。
   为什么只压一条、不做成栈：本 App 的弹层是互相替换的（在弹层里再开弹层
   其实是把 innerHTML 换掉），本来就没有两层可退；压两条会让一次手势只关掉一半。
   为什么要 sheetWantPush 这一层：history.back() 是异步的。同一拍里
   「先关再开」（保存完重开表单、翻月份）如果立刻 pushState，那条迟到的 back
   会落在新哨兵身上，把刚打开的弹层又自己关掉 —— 手机上表现成「点开就闪回首页」。
   所以补压必须等 back 落地（popstate）之后做，而且只在弹层确实还开着时做。
   pushState 在少数环境（隐私模式、file:// 直开）会抛，抛了就退回旧行为：
   标记不置位，closeSheet 也绝不 history.back() —— 否则等于把整个页面退走。

   四个状态变量随机制一起搬进本模块自持；app.js 不再声明，也不再直接挂 popstate。
   只搬「打开 / 关闭机制」，各业务弹层的 HTML 字符串仍留在 app.js。
   ============================================================ */
import { $ } from "../core/util.js";

let sheetSentinel = 0;      /* 当前压在历史里的那条哨兵序号；0 = 没压 */
let sheetSeq = 0;
let sheetPopPending = false; /* closeSheet 喊了 back，还没落地 */
let sheetWantPush = false;   /* 退栈落地后要补压一条（这一拍里又开了弹层） */

export function sheetPush() {
  const seq = ++sheetSeq;
  try { history.pushState({ licaiSheet: seq }, ""); sheetSentinel = seq; }
  catch (e) { sheetSentinel = 0; }        /* 压不上就彻底走旧行为，别留半套 */
}
export function openSheet(html) {
  $("sheet").innerHTML = html; $("mask").classList.add("show");
  if (sheetSentinel) return;              /* 已经有一条了：弹层是替换式的，不叠加 */
  if (sheetPopPending) { sheetWantPush = true; return; }
  sheetPush();
}
/* ★ v115：重绘一个已经打开着的弹层，用 openSheet()，**绝不要先 closeSheet()**。
   这里踩过一个很贵的坑：三个 render*Sheet 的开头都写着 closeSheet()，
   而 closeSheet() 是「退一格历史」。弹层每重绘一次就退一格。
   浏览器里 pushState 的退栈是同文档的，看不出问题；真机 WebView 上 goBack 落到
   初始导航条目会**重新加载文档**（MainActivity 里那条「goBack 落回本页」的注释
   记的就是这个），JS 上下文一重建，正在跑的那一发就没人接得住了 ——
   用户看到的就是「切页面就把请求打断了」。
   openSheet 本身已经做了三件事：换内容、显示遮罩、该压哨兵时压一条。够用。 */
export function closeSheet() {
  $("mask").classList.remove("show");
  if (!sheetSentinel) return;
  sheetSentinel = 0; sheetPopPending = true;
  history.back();
}

/** app.js 在启动早期调用一次；popstate 监听随弹层机制一起搬进模块。 */
export function installSheetPopstate() {
  window.addEventListener("popstate", () => {
    sheetPopPending = false;
    if (sheetSentinel) {                    /* 用户真按了返回：收下这一层弹层 */
      sheetSentinel = 0;
      $("mask").classList.remove("show");
    }
    /* 上面那次 back 是我们自己要的，且这一拍里又开了新弹层 → 现在才补压哨兵 */
    if (sheetWantPush) {
      sheetWantPush = false;
      if ($("mask").classList.contains("show")) sheetPush();
    }
  });
}
