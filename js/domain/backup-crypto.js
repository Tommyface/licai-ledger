// @ts-check
/* ============================================================
   v103 全量备份 / 恢复 · 加密核心（B9 · T2 从 app.js 原样拆出）
   容器 = { magic, v, kdf, salt, iv, ct }；载荷 = { web, slots?, llmCfg?, meta }。
   口令 PBKDF2(SHA-256, 60 万次) 派生 AES-GCM-256 密钥，口令不存任何地方 ——
   忘了就解不开，这是特性不是缺陷。App 加密槽（PAT/模型Key/账本Cookie/秒讯）
   经 NavBridge.backupSecrets/restoreSecrets 受控出入，页面其余路径永远拿不到值。

   纯函数模块：零项目内依赖，只用 Web Crypto + btoa/atob。格式常量与算法
   一个字没改（magic / v / kdf / salt16B / iv12B / ct 分片）。
   App 侧的 bkBridge / bkFetchSlots / exportFullBackup / importFullBackup 与
   window.__bkDone / __bkLlmDone 回调仍留在 app.js 运行时区。
   ============================================================ */
export const BK_MAGIC = "licai-full-backup";
export const BK_VER = 1;
export const BK_ITER = 600000;

export function b64u(u8) {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function ub64(s) {
  const b = atob(s), u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}
export async function bkDerive(pass, salt, iter) {
  const km = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" },
    km, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function bkEncrypt(obj, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await bkDerive(pass, salt, BK_ITER);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return JSON.stringify({
    magic: BK_MAGIC, v: BK_VER, kdf: { name: "PBKDF2-SHA256", iter: BK_ITER },
    salt: b64u(salt), iv: b64u(iv), ct: b64u(new Uint8Array(ct))
  });
}
export async function bkDecrypt(container, pass) {
  const o = typeof container === "string" ? JSON.parse(container) : container;
  if (!o || o.magic !== BK_MAGIC) throw new Error("不是本台账的全量备份文件");
  if (o.v !== BK_VER) throw new Error("备份版本不支持（v" + o.v + "）");
  const key = await bkDerive(pass, ub64(o.salt), (o.kdf || {}).iter || BK_ITER);
  let pt;
  try {
    pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: ub64(o.iv) }, key, ub64(o.ct));
  } catch (e) {
    throw new Error("口令不对，或文件已损坏");
  }
  return JSON.parse(new TextDecoder().decode(pt));
}
