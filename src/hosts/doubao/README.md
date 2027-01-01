# 豆包宿主适配（占位）

> 状态：**占位，本阶段未实现**（对应任务书阶段四）。

将来这一层只做三件事：把豆包的插件声明转换成 `src/core/` 的统一请求、把
`generate_image` 之类的工具注册到豆包宿主、提供凭据与模型选择的配置界面。

**这一层不直接调用火山方舟 API**：所有模型调用一律委托给 `src/core/`，透明参数由
`src/core/providers/doubao.ts` 翻译成 `background: "transparent"` + `output_format: "png"`
（与千问的 `force_rgba` 不通用，各 Provider 各自翻译自己的请求体）。
