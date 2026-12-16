/* B10-EXT-W3：秒讯 / 净值账本的登录态键（单一真源）。
   从 app.js 3707-3716 整段迁出，键值逐字未改。
   三处消费者：native-auth.js（秒讯/账本桩）、native-fetch.js（抓取时间戳）、backup-flow.js（备份收集/回填）。
   两个 LEGACY 明文键「只删不读」——aixhubPurgeLegacy/ledgermePurgeLegacy 装载即删。 */
export const AIX_LS = {
  email: "licai.aixhubEmail",
  at: "licai.aixhubAt", lic: "licai.aixhubLic", chk: "licai.aixhubChk"
};
export const AIX_LEGACY_TOKEN = "licai.aixhubToken";   /* 历史遗留的明文键，见到就删，不读不传 */
export const LGM_LS = {
  user: "licai.ledgermeUser",
  name: "licai.ledgermeName", at: "licai.ledgermeAt", chk: "licai.ledgermeChk"
};
export const LGM_LEGACY_COOKIE = "licai.ledgermeCookie";   /* 同上：只删不读 */
