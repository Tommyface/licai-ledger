/* B10 类型声明：原生注入的 window 动态桥属性。
   app.js 不在 jsconfig.json 的 include 里，函数拆进 js/ 后这些属性才进 tsc 视野。
   这里只补类型，不产生任何运行时代码；桥的存在与否仍由各模块运行时探测。 */
interface Window {
  NativeUpdate?: any;
  NativeNav?: any;
  /* B10-EXT-W1：LLM 三个 Java 回调（LlmBridge 拼出的 JS，模块顶层挂载） */
  __llmChunk?: any;
  __llmDone?: any;
  __llmCfg?: any;
  /* B10-EXT-W2：备份回话回调（bkCall 内动态赋值） */
  __bkDone?: any;
  __bkLlmDone?: any;
  /* B10-EXT-W4：本机抓取/登录回话回调 */
  __aixDone?: any;
  __navDone?: any;
  __nativeAutoFetch?: any;
}
