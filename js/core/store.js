/* B10-EXT-W2 · 跨模块可变状态的单一真源。
 *
 * 背景：app.js 与若干 domain/core 模块都要读写同一批「会被整体重新赋值」的状态
 * （DATA / SYNC / SYNC_ST / MANUAL）。拆模块初期靠 setXxxDeps 注入 getter/setter
 * 打环：app.js 在 init() 里把 `() => DATA` / `(v) => {DATA=v}` 逐个注进模块。
 * 这套机制能跑，但有两个毛病：
 *   1) 隐式环 + 初始化顺序耦合——模块函数若在 init() 注入前被调用就拿空依赖；
 *   2) 同一份状态有两套访问路径（app 用裸变量、模块用 getXxx），容易分叉。
 *
 * 本模块用 ES Module 的 live binding 收口这四个状态：谁 import `DATA` 都读到
 * 同一个当前值，重新赋值统一走 setXxx()（ESM 的 import 绑定是只读的，不能在
 * 导入方直接 `DATA = ...`，所以 setter 是唯一写入口）。
 *
 * 注意：这里只收「跨模块共享的可变状态」。app.js 内部独占的 UI / NOTIFY /
 * SYNC_MEM_TOKEN 等没有跨模块读者，留在 app.js，不进 store（收口无意义的
 * 状态只会增加间接层）。函数型依赖（toast/renderHome/saveLocal/stampOf 等）也
 * 不是状态，仍走各自的 setXxxDeps 注入——D0 注入完整性门禁要求 setFetchDeps
 * 定义/调用成对，本改动不动这条铁律。
 *
 * 对应条目见 /workspace/项目代码结构审查与改进建议.md 的 W-2。
 */

/** @typedef {{products:any[], trades:any[], settings:any, tomb?:any}} DataShape
 *  tomb：删除墓碑表，运行时由 migrate-core.js 的 tombstones() 惰性初始化，故为可选字段。 */

/** @type {DataShape} */
export let DATA = { products: [], trades: [], settings: { hideAmount: false } };
export function setData(v) { DATA = v; }

/** @type {{owner:string, repo:string, path:string, sha:string, auto:boolean}} */
export let SYNC = { owner: "Tommyface", repo: "licai-data", path: "licai-data.json", sha: "", auto: true };
export function setSync(v) { SYNC = v; }

/** @type {{dirtyAt:number, pushAt:number, err:string, nextAt:number, retryN:number}} */
export let SYNC_ST = { dirtyAt: 0, pushAt: 0, err: "", nextAt: 0, retryN: 0 };
export function setSyncSt(v) { SYNC_ST = v; }

/** @type {any} */
export let MANUAL = {};
export function setMANUAL(v) { MANUAL = v; }

/* P1-W1：数据版本号。每次 saveLocal（任何对 DATA 的持久化改动）+1，
   position() 的结果缓存据此失效；同步逻辑用它判断「payload 生成后有没有新编辑」。
   原先是 app.js 的私有 let _POS_VER（app 写 / position 读 / 同步逻辑读），
   收益计算核心拆到 portfolio-core.js 后成为跨模块共享状态，按 W2 模式收口到这里：
   app.js 写走 bumpPosVer()，各读点 import 这个 live binding，语义逐字不变。 */
export let POS_VER = 0;
export function bumpPosVer() { POS_VER++; }

/* P1-W1 第四刀：网页版内存态 token。App 内 token 走本机加密区（第四槽），
   网页版没有原生侧，只能在内存里存这一份，刷新即失、绝不落盘不回显。
   原先是 app.js 私有 let SYNC_MEM_TOKEN（saveSyncCfg 写 / setGhDeps.getToken 读 /
   syncCfgOk 读）；GitHub 同步块拆到 gh-sync.js 后成为跨模块共享状态，按 W2 模式
   收口到这里：各读写点 import 这个 live binding，写统一走 setSYNC_MEM_TOKEN，
   语义逐字不变。注意：gh-proxy.js 的 ghReq 内那份同名局部变量是 getToken() 的
   返回值，与这里无关（字面量断言扫的是 ghReq 函数体）。 */
export let SYNC_MEM_TOKEN = "";
export function setSYNC_MEM_TOKEN(v) { SYNC_MEM_TOKEN = v; }
