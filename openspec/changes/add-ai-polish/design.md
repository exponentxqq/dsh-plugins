# Design

## Context

- profile 第三方插件 `dsh-better-input@0.2.6` 已被 dsh 0.3.0-rc.2 拒载（client-ui 依赖钉 0.2.x 线，启动即警告）；本仓基线 `scripts/dsh-baseline.mjs:20` 与运行时一致（0.3.0-rc.2），新插件在受门禁保障的基线上开发。
- DSH 官方面已核验（cordis_inspect + 安装源码双证据）：host `ctx.llm` 存在 `prepareCall(config, signal?, configure?)` 与一次性 `PreparedLlmCall.stream(options)`（`dsh-llm/lib/types/index.d.ts:85-110,408`）；`conversation.input.right` / `conversation.input.dock` / `settings.section` 座位可用且标准 props 含 `useInput`（草稿/`draftRev`/`phase`/`occurrences`）与 `inputActions.setDraft`（`dsh-client-ui-conversation/lib/types/client/contract/slots.d.ts:349-398,514-520`）；`setDraft` 纯文本替换会移除引用胶囊、草稿变更自动持久化（`facade.ts:272-280,969-977`）。
- 栈识别（主会话判定 + 用户确认）：本仓为 DSH 插件仓（pnpm workspace 单仓多包），触达面 = 新增双端插件；writer skill = **dsh-plugin-writer**（证据：`pnpm-workspace.yaml:1-12`、`scripts/gen-plugin.mjs:70-88`、`templates/default/template.json:4-16`），其插件结构/双端形态/复用优先/任务拆分规范是本设计硬约束。
- 完整代码级蓝图（触达面逐文件清单、证据锚、接口签名、逐任务组实现要点）见随本变更入库的 `code-design.md` 副本（第 1-5 节 + 三个附录），本文件承载其深度契约断言与决策结论。

## Goals / Non-Goals

**Goals:**
- 双端插件 `dsh-plugin-ai-polish`：宿主半（`/ai-polish` Connection RPC + `ctx.llm` 一次性调用 + volatile Config）、浏览器半（输入区触发按钮 + 对比面板 + 设置分节）。
- 防覆盖采纳语义与 7 项完整设置（见 specs delta）。
- 变更内闭环到「v1.8.0 已发布、profile 按 tag 安装、better-input 已移除」的可验证终态。

**Non-Goals:**
- 不复刻 better-input 其余功能面（模板/文件输入/转 Markdown/语音/OCR）。
- 不修改 DSH 官方包、不进 workspace-config 四包矩阵、不改 DSH 基线。
- 不做保留引用芯片的润色（当前公开 API 不可行，见 D6）。

## Decisions

| # | 决策 | 被否方案与理由（反例） |
| --- | --- | --- |
| D1 | 双端一包（宿主半 + 浏览器半，`dsh.client` 声明 + 裸包名 patch 行 + `exports["./client"]`） | host-only：工具/命令触达不到 composer 草稿；纯 client：拿不到宿主凭证路由；拆两包：违反「双端 = 一包两面」writer 约束 |
| D2 | LLM 调用面：`prepareCall({provider, model}, signal, configure)` + `prepared.stream({...config, messages:[单条 user], system, signal})`，无工具无历史、无状态不写会话日志 | Agent 轮次（写日志+loop 开销）；浏览器直调 fetch（需新凭证）；复用 experimental-translator（翻译固定语义且改官方包） |
| D3 | Remote 通道：自建 Connection RPC `/ai-polish`（`connection.rpc.handle/call`，web-ux 范式），三端点 `list-routes`/`resolve-efforts`/`polish` | Typert Remote + api-remotes（better-input 0.2.x 路线：需生成链、`ctx.remote.llm` 仅 3 处 `@Remote` 不含 `prepareCall`/`stream`，`dsh-llm/src/index.ts:464,536,624`；api-remotes 能力集构建期固定） |
| D4 | 配置读写：7 项 `.volatile()` Schemastery（命名空间 = profile entry id `ai-polish`），设置页 `ctx.configForms.get('ai-polish')` | 自建设置 RPC（better-input 路线，丢 ConfigForm 修订栅栏）；非 volatile（编辑重启插件，`dsh-settings/src/index.ts:388-391` 拒非 volatile 写入）。Schemastery 必须 `@deepseek-ai/schemastery`（catalog 裸名是另一个包，volatile 协议 symbol 不识别——质疑修正 A2） |
| D5 | UI 座位：触发 `conversation.input.right`（order 20）、对比面板 `conversation.input.dock`（order 30，流式布局不用浮层）、设置 `settings.section`（order 70） | overlay/模态（需 portal、遮挡编辑区）；composer.dock 状态行（语义混杂）；插件配置页（无独立分节） |
| D6 | 写回与引用（R2 用户裁决）：显式采纳 + `draftRev`/原文双校验；**含引用/命令草稿允许润色，采纳前警告「将移除 N 个引用」，采纳后降级纯文本** | 原设计「含引用禁用润色」被用户裁决推翻（安全但功能面窄）；结果自动写回（违反防覆盖）；选区替换保留引用（无公开「全选+保留胶囊重写」API，`facade.ts:272-280`） |
| D7 | 一元返回：宿主收集完整流后返回 `{ text, provider, model }`；`PolishResult` 携带实际路由供面板显示（质疑修正 A4） | 流式增量推浏览器（协议复杂、中途采纳截断）；不显示实际路由（用户无从得知草稿去向） |
| D8 | 上限/超时：输入超限发起前拒绝、输出超限中止并整体失败（不截断残缺结果）、超时 60s 宿主常量；宿主对 `disabled/empty/too-long/no-route` 兜底校验（RPC 可被直接调用） | 超限自动截断（残缺结果可能被采纳）；仅前端禁用（可绕过）；timeout 第 8 设置键（超 D4 已定 7 项） |
| D9 | 矩阵解耦：独立安装、不贡献 workspace-config 分节、README/AGENTS 仅更新清单与计数并澄清矩阵语义 | 贡献分节（holder 依赖+矩阵耦合）；新建 holder（重复入口） |
| D10 | 路由优先级：配置成对 → `agentDefaultModel.currentSelection()` → `no-route`（**无第三级目录回落**，质疑修正 A4；better-input 空路由直接抛错先例） | 「首个可用路由」回落（目录顺序的隐式选择，草稿静默发往用户未选的提供商且无透明度） |
| D11 | 发布与移除（R1/R3 裁决）：`v1.8.0`（tag 不可变，新插件必须新 tag；semver 新增能力取 minor）；dotfiles profile 变更与既有 0.3.0-rc.2 升级未提交改动**分开提交** | 不升版本（v1.7.0 已指向旧提交，release 拒重复 tag）；混提交（回滚粒度粗） |

**执行环境**：直用主工作区。布局：根仓 `/home/xuqinqin/develop/person/dsh-plugins` @ `feature/add-ai-polish`（主检出即执行检出）；子仓 dotfiles `/home/xuqinqin/develop/dotfiles` @ `master`（G7 触达，既有 3 个未提交升级改动按 D11 分开提交错开）；装配：复用主检出既有完整 `pnpm install` 装配；装载指纹：`docker exec dsh dsh plugin --profile web list` 出现 `dsh-plugin-ai-polish` 且 `docker exec dsh dsh --profile web --dump-config` 可装配 `ai-polish` 命名空间配置；创建于 2026-12-16

**触达面清单**（逐文件与关键改动点见 `code-design.md` ①，共 35 项）：根仓 `plugins/ai-polish/`（manifest/patch/build/tsconfig/`src/contract.ts`/`src/config.ts`/宿主入口+host 五模块/client 七模块+三 CSS module/15 测试文件/README/artifacts/lib 产物）+ 根仓既有（`README.md`、`AGENTS.md`、`docs/README.md`、`pnpm-lock.yaml`）；子仓 dotfiles `dsh/profiles/web/{package.json,pnpm-lock.yaml,cordis.patch.yml}`；容器 profile（`dsh plugin add/remove` 驱动，不手改 `node_modules/`）。

**接口与数据形状**（完整签名见 `code-design.md` ③）：`CHANNEL='/ai-polish'`、三端点、`SLOT_IDS/SLOT_ORDERS`、7 配置键与默认值（12000/24000）、11 个稳定失败码、`RouteOption/RouteList/EffortOption/EffortsResult/PolishRequest/PolishResult{text,provider,model}` 与手写 parser；宿主 `runPolish(ports, request, signal)` 十步执行序；client `PolishController` 状态机（idle/loading/ready/error + `originalRev` 防覆盖）与三槽位注册表。

**阶段 1.72 方案质疑结论**：部分修正（翻案 0 / 修正 7 / 记录 10，覆盖 35/35 触达面 + ③④ 全项；路由 zai-coding-cn/glm-5.4 ROUTE-ACK）。方向级决策（D1–D3、configForms 写入、防覆盖、移除闭环）全部幸存；7 条修正级已并入本设计与 tasks（A1 react 族 devDeps + `@deepseek-ai/schemastery` 包名 + inject 补 `dsh-client-ui-session`；A3 tsconfig 显式切分；A4 删路由第三级 + 结果带路由；A5 G1 验证 `@deepseek-ai/dsh-client-config` 类型可解析性、可解析则 `SyncedConfig` 读值否则 fail-closed；A6 冒烟后恢复默认 + G7 断言配置块为默认；A7 删 `cjsRequireShim`）。记录级 10 条（B1–B10）随 `code-design.md` 附录入库为遗留风险。关键证据：`scripts/gen-plugin.mjs:439-445`、`pnpm-workspace.yaml:34`、`better-input/lib/index.js:1558-1592`、`dsh-client-modules/README.zh.md:52-54`、`plugins/web-ux/build.mjs:17-19`。

**阶段 1.75 界面演示**：触发（C1∧C2∧C3 成立、排除表未命中），分档 L2，产物 `demos/composer-polish-l2.html`（26.5KB 零外链零 JS，DSH 宿主暗色 token 同构），自检通过（状态互斥/无横向溢出/控制台零消息；主会话模型无读图能力——程序化断言替代视觉核对，如实留痕）；用户于 2026-12-16 16:17 **确认**，R2 裁决后演示页随动复验通过。

## Risks / Trade-offs

- [client `configForms`/`connection` 未被 cordis_inspect 编目（证据缺口）] → G1 增类型可解析性验证、G5 真机冒烟实测；不可解析按 A5 备选路径（fail-closed）。
- [真机冒烟前置：浏览器当前停在登录页] → G5 先登录；无法登录则如实记录缺口，不以单测替代 UI 断言。
- [`dsh plugin add` 可能重写 profile manifest 丢 `pnpm.overrides`] → G5/G7 每次操作后 JSON 断言复核保留字段（dotfiles README:355-356 记载）。
- [dotfiles 已有 3 个未提交升级改动] → G7 前请用户先提交/确认既有改动，ai-polish 变更独立提交（R3）。
- [Markdown 围栏输出 / 面板高度 / useInput 全量订阅等记录级风险（B2–B5）] → 实现期以测试用例与样式上限处理，留痕见 `code-design.md` 附录。
- 超时 60s 不可配（B1，D4 范围裁决）；保留引用的润色受公开 API 限制不可行（D6 裁决，未来另立变更）。

## Migration Plan

G1–G4 仓内开发与门禁 → G5 link: 安装冒烟（设置恢复默认）→ G6 `pnpm release 1.8.0` + 推 tag（用户授权）→ G7 按 tag 安装 + 移除 better-input + 断言。回滚：profile 改回旧 tag 重装；better-input 不可逆恢复（已拒载无功能损失）。
