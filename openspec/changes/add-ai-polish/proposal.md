# Proposal

## Why

profile 中的第三方插件 `dsh-better-input@0.2.6` 已与当前 DSH 运行时（0.3.0-rc.2）不兼容——其依赖的 `@deepseek-ai/dsh-client-ui-*` 范围钉在 0.2.x 线，profile 启动已拒绝装载它，输入增强功能实际处于缺失状态，且每次启动打印不兼容警告。用户需要一个仓内可控、随本仓基线演进（与运行时一致的 0.3.0-rc.2）的 AI 润色能力，并在完成后清理这个已死的依赖。

## What Changes

- 新增双端插件 `dsh-plugin-ai-polish`（目录 `plugins/ai-polish/`）：输入框草稿的 AI 润色——输入区触发按钮 → 宿主 LLM 一次性改写（复用 dsh 已配置模型路由，无需额外凭证）→ 原文/结果双栏对比 → 用户显式采纳写回草稿。
- 润色结果**不自动覆盖**草稿：采纳前校验草稿未被编辑（防覆盖保护）；请求期间草稿被改则结果标记过期并停用采纳。
- 草稿含 `@file` 引用胶囊 / 已认领命令时**允许润色，采纳前警告**（采纳后引用芯片/命令认领降级为纯文本字样；用户裁决 R2）。
- 7 项完整设置（volatile 配置 + 设置页分节）：启用开关 / 提供商 / 模型 / 自定义润色提示词 / 思考强度 / 输入字符上限 / 输出字符上限。
- 发布 `v1.8.0`（根仓版本单点；新 tag 是新插件的 profile 安装锚点），profile 按 tag 安装新插件并移除 `dsh-better-input`（含 dotfiles profile 补丁中的孤儿配置行清理）。
- 更新根仓 README / AGENTS / docs 索引的插件清单与计数；ai-polish 独立安装，不进入「统一工作区配置四包同装」矩阵。
- 移除 `dsh-better-input` 的其余功能面（提示词模板、文件输入与转 Markdown、语音输入、OCR）**不在**本变更范围。

## Capabilities

### New Capabilities

- `dsh-ai-polish`: 输入草稿 AI 润色能力——触发与门禁、一次性 LLM 改写、原文/结果对比与显式采纳、防覆盖与过期保护、含引用草稿的覆盖警告、7 项 volatile 设置、失败码与保留原文语义、profile 闭环（安装新插件并移除已拒载的 dsh-better-input）。

### Modified Capabilities

（无——四包安装矩阵、其他既有 capability 的需求均不变。）

## Impact

- **根仓 `dsh-plugins`**：新增 `plugins/ai-polish/`（宿主半 + 浏览器半 + 测试 + README + artifacts）、`pnpm-lock.yaml` importer、根 README/AGENTS/docs 索引计数、release v1.8.0（tag + 递归重建产物）。
- **子仓 `dotfiles`**：`dsh/profiles/web/{package.json,pnpm-lock.yaml,cordis.patch.yml}`（安装 spec、移除 better-input 依赖与孤儿配置行；保留 `pnpm.overrides` 与 `patchedDependencies`）；与既有未提交的 0.3.0-rc.2 升级改动分开提交（用户裁决 R3）。
- **容器 profile**（`/home/docker/.dsh/profiles/web`，bind mount 同源）：`dsh plugin add/remove` 驱动，不手改 `node_modules/`。
- 无公共 API 破坏性变更；宿主 LLM 调用为无状态单次请求（不写会话日志、不注入工具、不创建 Agent 轮次）。
