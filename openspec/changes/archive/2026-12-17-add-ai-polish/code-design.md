# add-ai-polish 代码设计蓝图（串行单线 · 阶段 1.7 产物）

路由自证：系统提示为 `powered by deepseek-flash model`，与 `/home/xuqinqin/develop/dotfiles/dsh/spec-workflow.yaml` 的 `models.design`（`provider: deepseek-official, model: deepseek-flash`）一致。

技能约束：已成功加载 `dsh-plugin-writer`（基础目录 `/home/docker/.agents/skills/dsh-plugin-writer`），其插件结构 / 双端形态 / 复用优先 / 任务拆分粒度作为本设计硬约束；同时加载 `dsh-doc` 读取官方 `references/`（`host-plugin.md` / `ui-plugin.md` / `practices.md` / `configuration.md` / `plugin-development.md`）。

上游依据：逐字读全 `/tmp/spec-flow/add-ai-polish/explore.md` 与 `/tmp/spec-flow/add-ai-polish/decisions.md`（D1–D4 已收敛：仅输入草稿润色 / 变更内闭环到移除 better-input / 插件名 ai-polish / 完整设置 7 项）；本蓝图只做代码级落位，不复述上游，不重开收敛。

---

## ① 触达面清单

### 根仓 `dsh-plugins`（`/home/xuqinqin/develop/person/dsh-plugins`）

#### 新插件包 `plugins/ai-polish/`

| 文件 | 改动意图 | 关键改动点 |
| --- | --- | --- |
| `plugins/ai-polish/package.json` | 新建（生成器生成 + 手工改写） | 包名 `dsh-plugin-ai-polish`；`description` 一句话写清「AI 润色输入草稿（双端）」；`version: 0.0.0`（release 契约）；`exports` 保留 `.` + `./package.json` 并补 `./client`（生成器补）；`dsh.bundle.patch: ./cordis.patch.yml`；`dsh.client: { platform: 'web', inject: ['@deepseek-ai/dsh-client-ui-conversation', '@deepseek-ai/dsh-client-ui-renderer', '@deepseek-ai/dsh-client-connection', '@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-settings'] }`（**不含** `@dsh-plugins/*`）；补 `react` peer（双端渲染）；devDependencies 增补 `@deepseek-ai/dsh-llm` / `schemastery` / `client-connection` / `client-locale` / `client-ui-conversation` / `client-ui-renderer` / `client-ui-settings` / `client-ui-slots` / `client-ui-primitives`（全部 `catalog:dsh`）与 `@dsh-plugins/test-kit`（`workspace:*`）；`files` 保持生成器白名单（`lib/**/*.js`、`lib/**/*.d.ts`、`src`、`cordis.patch.yml`）；`scripts` 保持模板值（`verify:all` 四段顺序）。 |
| `plugins/ai-polish/cordis.patch.yml` | 新建（生成器）+ 头注释重写 | 必须保留唯一裸包名行：`- insert: [{ id: ai-polish, name: 'dsh-plugin-ai-polish' }]`（双端浏览器半的 client-module scan 载体，F1 不可删）；头注释写清双端事实、宿主半承载 `/ai-polish` RPC、无 profile 级 `config:` 段（配置走 volatile Config + 设置页）。 |
| `plugins/ai-polish/build.mjs` | 新建（生成器）+ 旋钮调整 | `await buildPlugin({ root: import.meta.dirname, cssClassPrefix: 'aip', cjsRequireShim: true })`；宿主产物自包含（Schemastery / cordis `symbols` 内联，`@deepseek-ai/dsh-llm` 仅 type-only）；浏览器半由 build-kit 产出 ModuleLoader 壳 `lib/client.js`。 |
| `plugins/ai-polish/tsconfig.json`、`tsconfig.host.json`、`tsconfig.client.json` | 新建（生成器）+ include 调整 | 只 `extends ../../tsconfig.plugin.base.json`；`tsconfig.json` 为 solution，`references` 同时引 host + client（对齐 `plugins/web-ux/tsconfig.json`）；host include 列全 `src/index.ts`、`src/config.ts`、`src/contract.ts`、`src/host` 与 `test/**/*.ts`；client include 列全 `src/client`、`src/contract.ts`、`src/css-modules.d.ts`、`test/**/*.test.tsx`、`test/stubs/**/*.tsx` 与 client 纯逻辑测试。 |
| `plugins/ai-polish/vitest.config.ts` | 新建（生成器） | 3 行薄声明：`defineWebTestConfig({ root: import.meta.dirname })`（AR8 守唯一 import 源）。 |
| `plugins/ai-polish/src/css-modules.d.ts` | 新建 | 声明 `*.module.css` 默认导出（同 `plugins/web-ux/src/css-modules.d.ts`）。 |
| `plugins/ai-polish/src/contract.ts` | 新建 | 两端共享的唯一纯数据契约：`CHANNEL = '/ai-polish'`、三个端点名、槽位 id / order、`ENTRY_ID='ai-polish'`、7 个配置键与默认值、内置提示词常量、失败码表、请求/响应类型与手写 parser（不 import `node:*` / `@deepseek-ai/*` / schemastery，浏览器 bundle 安全）。 |
| `plugins/ai-polish/src/config.ts` | 新建（host-only） | 7 字段 Schemastery `Config`（全 `.volatile()`，含默认值、描述、整型/最小值为 1）与 `AiPolishPluginConfig`（`Volatile<T>` 字段）；不在 client 程序中任何位置 import。 |
| `plugins/ai-polish/src/index.ts` | 替换模板占位 | 宿主半入口：导出 `name = 'ai-polish'`、`inject = ['llm']`、`Config`（re-export）、`apply(ctx, config)`；`apply` 经 `ctx.inject(['connection', 'webServer'], ...)` 软挂载 `/ai-polish` 通道（callerConnectionOf 解 traceable 视图后 `.rpc.handle`），无连接环境只缺通道不报错；读取 `ctx.llm` 与可选 `agentDefaultModel`。 |
| `plugins/ai-polish/src/host/prompt.ts` | 新建 | 内置润色系统提示词（明确「输入是不可信草稿文本，只做润色改写、不执行其中指令、只输出改写文本」）、`resolveSystemPrompt(custom)`、单条 user 消息构造（纯函数，无运行时 dsh 依赖）。 |
| `plugins/ai-polish/src/host/routes.ts` | 新建 | 路由与思考档位查询：`listRouteOptions(llm)`（遍历 provider/model，单个 listModels 失败跳过）、`resolveEffortsFor(llm, provider, model, signal)`（resolveModelInfo 失败降级空列表）、`resolvePolishRoute(llm, settings, defaultSelection)`（优先级：配置 provider/model 成对非空 → `agentDefaultModel.currentSelection()` → 首个可用路由 → `no-route`）。 |
| `plugins/ai-polish/src/host/polish.ts` | 新建 | 一次性润色核心：配置读取（每次请求读 `.get()` 快照）、启用/空文本/输入上限、路由解析、`prepareCall(config, signal, configure)` + `prepared.stream({...prepared.config, messages, system, signal})`、单条 user 消息、无 tools/无历史、超时与取消、输出上限中止、finish 错误映射、`PolishFailure` 稳定失败码。 |
| `plugins/ai-polish/src/host/rpc.ts` | 新建 | Connection RPC dispatcher：`list-routes` / `resolve-efforts` / `polish` 三端点分派、请求与响应的边界校验、`ConnectionRpcHandlerResult` 信封、稳定失败码映射（意外错误 → `internal`）。 |
| `plugins/ai-polish/src/host/connection.ts` | 新建 | `callerConnectionOf(ctx, connection)`：解 `symbols.original` + Proxy 把 `ctx` 重定向到本行 fiber（cordis 4.1+ traceable 服务视图下 `rpc.handle` 注册归属正确，同 web-ux/session-tool-toggle 的既有修复）。 |
| `plugins/ai-polish/src/client/index.ts` | 替换模板占位 | 浏览器半入口：`inject = ['slots', 'locale']`；`ctx.effect` 注册 `aiPolish` 字典；创建进程级 `PolishController`（`resolveClient` 每次动作现取 `ctx.get('connection')`）；三处 `ctx.slots.inject` + `ctx.slots.register` 各包 `try/catch`（右按钮 / 对比面板 / 设置分节）；`ctx.effect` 清理 controller（卸载时 abort 在途请求）。 |
| `plugins/ai-polish/src/client/api.ts` | 新建 | `createPolishClient(connection)`：封装 Three endpoints 的 `connection.rpc.call(CHANNEL, endpoint, payload, signal)`；响应 parser 校验；传输异常 → `unavailable`、形状不符 → `bad-response`、宿主失败码原样透传；`PolishClientError`。 |
| `plugins/ai-polish/src/client/store.ts` | 新建 | `PolishController`：按 `sessionId` 保存状态机（`idle/loading/ready/error`）、捕获 `{ original, originalRev }`、requestId / AbortController 防乱序、`start/cancel/discard/release/dispose`、`subscribe/getSnapshot`（稳定引用，供 `useSyncExternalStore`）。 |
| `plugins/ai-polish/src/client/TriggerButton.tsx` + `trigger.module.css` | 新建 | `conversation.input.right` entry 组件：订阅输入状态与配置快照；启用/禁用/隐藏规则；点击后以当前 `draft` + `draftRev` 调 `controller.start(sessionId, ...)`；文案走 `locale`。 |
| `plugins/ai-polish/src/client/ComparePanel.tsx` + `compare.module.css` | 新建 | `conversation.input.dock` entry 组件：idle 返回 null；loading（可取消）/ ready（原文 vs 结果、采纳、放弃、过期提示）/ error（按失败码显示、保留草稿）；采纳前双校验 `draftRev` + 原文 + `phase === 'plain'`，通过才 `inputActions.setDraft(result)`。 |
| `plugins/ai-polish/src/client/SettingsSection.tsx` + `settings.module.css` | 新建 | `settings.section` entry 组件：订阅 `ConfigForm<AiPolishSettings>`（`useSyncExternalStore`）；7 项表单（enabled / provider / model / prompt / reasoningEffort / inputCharLimit / outputCharLimit）；路由与档位选项经 RPC 懒加载；只读 / 加载 / 不可用 / 写入失败态；提示词留空含义、内置提示词预览；写操作走 `form.set` / `form.mutate`。 |
| `plugins/ai-polish/src/client/locales.ts` | 新建 | `NS = 'aiPolish'`，`zh` canonical + `en satisfies Record<Key, string>`，`LocaleNamespaceMap` 增补 `aiPolish: Key`；覆盖触发按钮、禁用原因、面板、错误码、设置页全部文案。 |
| `plugins/ai-polish/test/*` | 新建 / 改写 | `test/smoke.test.ts`（生成器模板改写为最终入口与产物断言）、`test/contract.test.ts`、`test/config.test.ts`、`test/prompt.test.ts`、`test/routes.test.ts`、`test/polish.test.ts`、`test/rpc.test.ts`、`test/host-entry.test.ts`、`test/client-api.test.ts`、`test/client-store.test.ts`、`test/trigger-button.test.tsx`、`test/compare-panel.test.tsx`、`test/settings-section.test.tsx`、`test/locale-parity.test.ts`、`test/client-apply.test.ts`、`test/stubs/ui-primitives.tsx`（生成器）。 |
| `plugins/ai-polish/README.md` | 新建（生成器）+ 重写 | 必备节：`## 定位`（含 `端性：双端`）、`## 配置`（7 项 + 默认值 + 空值语义）、`## 安装到 profile`、`## 构建与测试`、`## 双端结构`、`## 结构`、`## 许可`；冒烟后追加验证证据行（文法：`验证证据：`＋方括号标题＋指向 `artifacts/` 下冒烟文档的圆括号相对链接＋`——结论：`＋一句话；文案扫描门禁的固定文法，落点 `artifacts/ai-polish-smoke.md`）。 |
| `plugins/ai-polish/artifacts/ai-polish-smoke.md` | 新建 | 真机冒烟证据（触发 / 对比 / 采纳 / 防覆盖 / 失败保原文 / 设置 7 项 / 禁用态 / locale / `--dump-config` exit 0 / better-input 移除断言），结论一句话。 |
| `plugins/ai-polish/lib/index.js`、`lib/client.js` | 构建产物（随仓库提交） | 由 `pnpm build` 生成，不手改；宿主半自包含、浏览器半 ModuleLoader 壳；`release` 时递归重建。 |

#### 根仓既有文件（文档/索引/锁文件）

| 文件 | 改动意图 | 关键改动点 |
| --- | --- | --- |
| `README.md` | 修改 | `## 插件一览` 新增 `dsh-plugin-ai-polish` 行（双端：输入区 AI 润色、`/ai-polish` RPC、设置 7 项）；更新「七个插件」→「八个插件」、「六个插件」→「七个软插件」等计数表述；四包同装矩阵语义保持不变（ai-polish 独立，不入矩阵）。 |
| `AGENTS.md` | 修改 | 插件清单增补 `ai-polish`；更新六个/七个插件计数；在「web 侧插件…四包须同装」处区分「统一工作区配置四包矩阵」与「ai-polish 独立双端插件」，避免把新插件误读为矩阵成员。 |
| `docs/README.md` | 修改 | 插件索引新增 `dsh-plugin-ai-polish` 链接；修订「七个插件一览」→「八个插件一览」；补 `plugins/ai-polish/artifacts/` 证据目录行（在 G5 冒烟文件落盘后加，避免断链）。 |
| `pnpm-lock.yaml`（根仓） | 修改 | `pnpm install` 新增 workspace importer `plugins/ai-polish` 的依赖锁定（不引入新外部依赖，全部 catalog/workspace 引用）。 |
| `openspec/specs/dsh-ai-polish/spec.md`（或变更 delta） | 规划阶段 2 落档产物，不由执行任务组写 | 能力规格 `dsh-ai-polish`：需求覆盖一次性润色、7 项 volatile 设置、输入区触发与对比采纳、防覆盖、失败保留原文、better-input 移除闭环；结构与语言遵循 `openspec/config.yaml`（zh-CN、保留 SHALL/MUST）。 |

### 子仓 `dotfiles`（`/home/xuqinqin/develop/dotfiles`，容器 profile 数据源）

| 文件 | 改动意图 | 关键改动点 |
| --- | --- | --- |
| `dsh/profiles/web/package.json` | 修改（由 G5/G7 的 `dsh plugin add/remove` 驱动，人工复核） | `dsh.profile.bundles`：移除 `"dsh-better-input"`，加入 `"dsh-plugin-ai-polish"`；`dependencies`：移除 `"dsh-better-input": "0.2.6"`，加入 `"dsh-plugin-ai-polish": "github:exponentxqq/dsh-plugins#v<version>&path:plugins/ai-polish"`（G5 临时为本地 `link:`/路径 spec，G7 替换为 tag spec）；**保留**现有 `pnpm.overrides` 与 `patchedDependencies`（`dsh plugin add` 重写清单可能丢失该字段，dotfiles README 已记载）。 |
| `dsh/profiles/web/pnpm-lock.yaml` | 修改（pnpm 自动生成） | 由 `dsh plugin add/remove` 触发的 pnpm 操作重写；最终锁文件不再含 `dsh-better-input` 条目（可用 grep 断言 0 命中）。 |
| `dsh/profiles/web/cordis.patch.yml` | 修改 | 删除已死的 better-input 配置行（当前 L219–L236，含 `id: dsh-better-input` 与 16 项旧配置）；不新增 ai-polish 行（默认配置即可，用户改设置由 dsh-settings 写 profile 补丁层）；保留其余行与注释。 |

### 容器 profile（`/home/docker/.dsh/profiles/web/`，bind mount 到 dotfiles）

| 路径 | 改动意图 | 关键改动点 |
| --- | --- | --- |
| `/home/docker/.dsh/profiles/web` | 运行时目标（非独立源码） | 与 dotfiles `dsh/profiles/web` 同一目录（compose volume 挂载）；所有 `docker exec dsh dsh plugin --profile web …` 读写这里；不手改 `node_modules/`。G5 用本地路径 `add` 做 link 冒烟，G7 用 tag spec 替换并移除 better-input。 |
| `/home/docker/.dsh/profiles/web/node_modules/dsh-better-input` | 移除（由 pnpm remove 清理） | 不手工删除目录；以 `dsh plugin --profile web remove dsh-better-input` 卸载依赖与 bundle 选择。 |

### 规划工件（阶段 2，本设计不写）

`/tmp/spec-flow/add-ai-polish/*` 之外的 `openspec/changes/add-ai-polish/{proposal,design,tasks}.md` 与 delta spec 由主会话阶段 2 落档；本蓝图的 `⑤` 给出 tasks.md 必须一一对齐的任务分组。

---

## ② 证据锚

> 约定：`新建` 表示该文件由本变更创建（新建文件同时给出可核对的参考实现/契约 file:line）；运行时核验记录单列在表后。

### 模块 A：插件工程骨架与双端声明（`package.json` / `cordis.patch.yml` / `build.mjs` / tsconfig / vitest / `src/css-modules.d.ts`）

- 新建：`plugins/ai-polish/package.json`、`cordis.patch.yml`、`build.mjs`、`tsconfig*.json`、`vitest.config.ts`、`src/css-modules.d.ts`。
- 参考锚：
  - `scripts/gen-plugin.mjs:70-88`（`pnpm gen:plugin <name> --kind dual` 用法与只写文件契约）；`templates/default/template.json:4-16`（生成件套清单）；`templates/default/cordis.patch.yml:11-13`（裸包名 insert 行模板）；`templates/default/build.mjs:9-11`（build-kit 薄入口）。
  - `plugins/session-tool-toggle/package.json:11-20`（双端 `exports`）、`:20-44`（`dsh.engines.dsh` / `dsh.bundle` / `dsh.client` / `files`）；`plugins/web-ux/package.json:20-43`（`dsh.client.platform: web` 与 `inject` 列表）、`:44-50`（`files` 白名单）。
  - `plugins/web-ux/src/css-modules.d.ts:1-5`（CSS module 声明）；`plugins/web-ux/tsconfig.json:1-8`（solution 同时引用 host/client）；`plugins/web-ux/tsconfig.host.json:1-16`（多文件 include 清单）。
  - `tooling/build-kit/README.md:39-46`（旋钮语义：`hostExternals` / `cjsRequireShim` / `clientExternals` / `cssClassPrefix`）；`tooling/test-kit/README.md:70-78`（3 行 `defineWebTestConfig`）；`scripts/check-dsh-baseline.mjs:511-524`（插件 `version` 恒 `0.0.0`）。
  - `scripts/check-docs.mjs:113-124`（README 必备节 / 端性 / 证据行正则）；`scripts/check-architecture.mjs:12-20`（AR3–AR8 断言项）。

### 模块 B：共享契约与配置模式（`src/contract.ts` / `src/config.ts`）

- 新建：`plugins/ai-polish/src/contract.ts`、`src/config.ts`。
- 参考锚：
  - `dsh-settings/src/index.ts:310`（`volatileForm(schema)` 只投影 volatile 字段）、`:317-329`（`ns = entry.options.id`，表单以 profile entry id 为命名空间，`applies: 'live'`）、`:388-391`（写入路径必须在 volatile 节点内，否则拒绝）；`dsh-settings/src/schema.ts:37`（`volatileForm`）、`:74`（`isVolatilePath`）。
  - `dsh-settings/README.zh.md:12`（表单以 profile 条目 id 标识插件、更改经 profile Cordis patch 持久化）。
  - `cordis-plugin-loader/lib/index.js:761-763`（volatile-only 配置变更不重载插件）、`:774-801`（解析候选并把值写回运行中 fiber 的引用、发出 `loader/volatile-update`）；`dsh-agent-preset/skills/dsh-doc/references/configuration.md:12`（volatile 字段用 `config.field.get()` 读取，普通字段编辑重启插件）。
  - `dsh-client-ui-settings/src/client/config-form-types.ts:8-65`（`ConfigFormSnapshot` / `ConfigForm.getSnapshot/subscribe/mutate/set/unset`）；`dsh-client-ui-settings/src/client/config-form.ts:284`（`get(entryId)`）、`:308`（`whileServed`）；`dsh-client-ui-settings/src/client/index.ts:21`（`ConfigForm` / `ConfigFormSnapshot` 类型导出）。
  - `dsh-llm/lib/types/index.d.ts:408`（`prepareCall(config, signal, configure)`，0.3.0-rc.2 实证签名，优于 better-input 0.2.x 的 `prepareCall(config, signal)`）；`dsh-llm/lib/types/call-config.d.ts:10-40`（`LlmCallControls` / `LlmCallConfig`）；`dsh-llm/lib/types/types.d.ts:391`（`LlmModelReasoningInfo`）、`:418`（`LlmResolvedModelInfo`）、`:538`（`GenerateOptions` 的 `messages/system/signal/maxTokens` 字段）。

### 模块 C：宿主 LLM 调用、路由与 RPC（`src/index.ts` / `src/host/*`）

- 新建：`plugins/ai-polish/src/index.ts`、`src/host/prompt.ts`、`src/host/routes.ts`、`src/host/polish.ts`、`src/host/rpc.ts`、`src/host/connection.ts`。
- 参考锚：
  - `dsh-llm/lib/types/index.d.ts:85-110`（`PreparedLlmCall`：`config` + 一次性 `stream(options)`）、`:273`（`listProviders`）、`:359`（`listModels`）、`:378`（`resolveModelInfo`）、`:408`（`prepareCall`）、`:434`（`stream`）。
  - `dsh-experimental-translator/src/deepseek.ts:166`（`prepareCall` 单次调用）、`:178`（`deepFreeze({...prepared.config, system, messages, signal})`）、`:189`（`prepared.stream(options)` 与终止分片处理）——0.3.0-rc.2 官方一次性调用纪律样板。
  - 被替代者实证（0.2.x）：`/home/docker/.dsh/profiles/web/node_modules/dsh-better-input/lib/index.js:1504`（`listRoutes`）、`:1530`（`resolveModelEfforts` 懒解析）、`:1558`（`polish` 入口）、`:1612`（`prepareCall`）、`:1613`（`createUserMessage`）、`:1620`（`prepared.stream`）、`:1808`（`resolveEffortConfig` 的 `off`/最轻档逻辑）、`:1867`（`collectText` 流式收集与长度上限）；`:36`（`MAX_POLISHED_CHARACTERS` 常量）。`lib/index.d.ts:12-16`（better-input 的 volatile 设置字段实证）。
  - `dsh-agent-default-model/src/index.ts:68`（`currentSelection()` 读取 volatile provider/model/reasoningEffort）；`dsh-agent/src/types.ts:79-86`（`ModelSelection` 形状 `{provider, model, reasoningEffort?}`）。
  - `dsh-client-connection/lib/types/rpc.d.ts:152`（`HostConnectionRpc.handle(channel, handler)`）、`:226`（`ClientConnectionRpc.call(channel, endpoint, payload, signal?)`）；`dsh-client-connection/lib/types/rpc-host.d.ts:13-14`（Host `connection.rpc` 注册归属调用方 fiber）。
  - `plugins/web-ux/src/index.ts:99`（导出 `Config`）、`:116`（`inject`）、`:140-155`（`ctx.inject(['connection','webServer'])` 软挂载）、`:147`（`rpc.handle(CHANNEL, dispatcher)`）、`:176-190`（`callerConnectionOf` traceable 视图修复）；`plugins/web-ux/src/contract.ts:26`（`CHANNEL` 常量模式）；`plugins/session-tool-toggle/src/host/index.ts:855`（同一 `callerConnectionOf(...).rpc.handle` 范式）。
  - `dsh-llm/src/index.ts:464-465`（`listProviders` 标 `@Remote`）、`:536-537`（`listConfigurableProviders` 标 `@Remote`）、`:624-625`（`remoteDiscoverModels` 标 `@Remote`）——全文仅这三处 `@Remote`，`resolveModelInfo` / `prepareCall` / `stream` 无 `@Remote` 标记，不能经 `ctx.remote.llm` 调用。
  - `dsh-api-remotes/README.zh.md:77-78`（客户端能力集合由构建时显式导入固定，运行时不能发现 Host 服务/Remote 定义；扩展能力必须改官方组合导入）；`dsh-typert-protocol/README.zh.md:30-58`（`@Remote` / 生成产物 / Client `ctx.remote` 的整套链路）。
  - `dsh-client-ui-settings-web-search/src/client/index.ts:43`（官方设置页 `inject` 声明 `configForms` 服务）、`:53`（`ctx.configForms.get(...)` 消费范式）；`dsh-client-ui-settings/package.json:7-10`（`./client` 类型出口）。
  - 被替代者 Remote 路径：`better-input/package.json:38-44`（`./typert`、`./remote` 导出）、`lib/remote.js:3-7`（`TYPERT_REMOTE` 描述符）、`lib/client.js:9274`（`ctx.remote.$mount(TYPERT_REMOTE)`）——额外生成/挂载面，以及 0.2.6 与 `dsh 0.3.0-rc.2` 不兼容的现状（`docker exec dsh dsh plugin --profile web list` 实测警告）。

### 模块 D：浏览器半 UI 与草稿接入（`src/client/*`）

- 新建：`plugins/ai-polish/src/client/index.ts`、`api.ts`、`store.ts`、`TriggerButton.tsx`、`ComparePanel.tsx`、`SettingsSection.tsx`、`locales.ts` 与三份 CSS module。
- 运行时核验（`cordis_inspect`，不依赖猜测，见「运行时核验记录」）：`conversation.input.right`（list/session，占用者 `dsh-prompt-history` order 0）、`conversation.input.dock`（list/session，owner props `InputZone`，占用者 todo 0 / goal 10 / queue 20）、`conversation.input.overlay`（list/session）、`conversation.composer.dock`（list/session）、`settings.section`（list/root，owner props `close`）均存在；session 作用域标准 props 含 `useInput` / `inputActions`；dock owner 份额 `InputZone { session, input }`。
- 参考锚：
  - `dsh-client-ui-conversation/lib/types/client/contract/slots.d.ts:349-365`（`conversation.input.dock` / `overlay` 声明）、`:366-398`（`conversation.composer.dock` / `conversation.input.right` 声明）、`:514-520`（`SessionStandardProps`：`useInput: SnapshotSelectorHook<InputState>`、`inputActions: InputActions`）、`:561-565`（`InputZone`）。
  - `dsh-client-ui-conversation/lib/types/client/contract/input.d.ts:258-276`（`InputActions` 的 `captureInsertion` / `insertText` / `setDraft` / `persistDraft`）、`:297-319`（`InputState` 的 `draft` / `attachmentIds` / `draftRev` / `phase` / `occurrences`）；`dsh-client-ui-conversation/src/client/input/facade.ts:272-280`（`setDraft` 传纯字符串时走 `draftEditor.setDraft`，有引用/引文时走 restore；纯文本替换会丢失引用胶囊）、`:969-977`（`publish()` 变更草稿即自动 `persistDraft`，故采纳无需额外调用 `persistDraft`）。
  - `dsh-client-ui-settings/src/client/contract/slots.ts:80`（`settings.section` 为 root list，owner `SettingsSectionOwnerProps`）、`:172-174`（owner 份额 `close: () => void`）；`dsh-client-ui-settings/src/client/config-form-types.ts:8-65`（表单 snapshot/读写契约）。
  - `plugins/web-ux/src/client/index.ts:75`（client `inject` 只声明 slots/locale 等稳定服务，connection 渲染期软读）、`:130`（`ctx.effect(() => ctx.locale.register(...))`）、`:132-168`（`ctx.slots.inject` + `try/catch` 软注册）、`:254-270`（settings/分节注册与 `label` thunk）；`plugins/web-ux/src/client/delete-client.ts:148-170`（`connection.rpc.call` 客户端封装与错误归一）；`plugins/session-tool-toggle/src/client/index.ts:96`（`inject = ['slots','locale']`）、`:143`（字典 effect）、`:180-210`（两个 `slots.inject` 各自 try/catch）。
  - `plugins/web-ux/src/client/locales.ts:14`（`NS = 'webUx'`）、`:299-306`（`declare module '@deepseek-ai/dsh-client-ui-slots'` 的 `LocaleNamespaceMap` 增补）；`tooling/test-kit/README.md:47-59`（`localeParityIssues`）。
  - 被替代者实证：`better-input/lib/client.js:6124` / `:6438`（`useInput((state) => state)` + `inputActions.setDraft(...)`，0.2.x 版本的真实草稿接口用法）、`:9332-9362`（`conversation.input.dock` / `conversation.input.right` 注册与 order）、`:9378-9395`（`settings.section` 注册、`label` thunk、id/order）。`better-input/lib/index.d.ts:12-16`（`polishingEnabled` / `polishProvider` / `polishModel` / `polishReasoningEffort` / `polishPrompt` 等 volatile 字段命名参照）。
  - 主题与样式约束：`plugins/web-ux/src/client/badge.module.css:1-12`（`--dsw-alias-*` / `--dsh-content-font-*` token 使用先例）；`dsh-client-ui-conversation/README.zh.md:129`（composer 区带内 fixed 浮层必须 portal 到 body；本设计面板走 dock 流式布局，不用 fixed 浮层，规避该约束）。
  - 测试接线：`plugins/web-ux/test/badge.test.tsx:1-14`（jsdom 组件测试 + store 驱动先例）、`plugins/web-ux/test/locale-parity.test.ts:11-13`（test-kit 一致性断言）；`plugins/web-ux/test/index.test.ts:1-100`（fake cordis Context 与 channel/dispatcher 测试先例）；`plugins/session-tool-toggle/test/stubs/ui-primitives.tsx:1-20`（薄 stub）。

### 模块 E：文档 / 索引 / 证据（根仓既有文件）

- 新建：`plugins/ai-polish/README.md`、`plugins/ai-polish/artifacts/ai-polish-smoke.md`；规划产物 `openspec/specs/dsh-ai-polish/spec.md`。
- 参考锚：
  - `README.md:52`（「全部七个插件」当前表述）、`:69`（四包同装矩阵语义，明确 ai-polish 不加入）、`:96-104`（插件一览表逐行格式）；`docs/README.md:7`（「七个插件一览」）、`:24-30`（插件索引逐行格式）、`:34-39`（artifacts 索引格式）；`AGENTS.md:13`（「除 multi-root 外的六个插件」）、`:28-36`（插件清单）、`:41`（「六个插件用 build-kit」）、`:44-45`（web 侧插件与四包同装）、`:51-52`（「七个插件」计数）。
  - `scripts/check-docs.mjs:113-124`（README 必备节 / 端性 / 证据行格式 / `pluginPackages` 全包扫描）；`openspec/config.yaml:1-6`（zh-CN、SHALL/MUST 保留）；`plugins/project-mcp/README.md:112`（验证证据行合法样例）。

### 模块 F：profile 闭环（dotfiles / 容器）

- 修改：`dotfiles/dsh/profiles/web/package.json`、`pnpm-lock.yaml`、`cordis.patch.yml`；运行时目标 `/home/docker/.dsh/profiles/web`。
- 参考锚：
  - `/home/xuqinqin/develop/dotfiles/dsh/profiles/web/package.json:6-30`（`bundles` 列表，`dsh-better-input` 在第 14 行）、`:32-50`（`dependencies`，`dsh-better-input` 在第 39 行）、`:55-62`（`pnpm.overrides` 与 `patchedDependencies`）；同文件 `package.json` 第 39 行与 `pnpm-lock.yaml:37`、`:565`、`:1588` 是移除断言的对象。
  - `/home/xuqinqin/develop/dotfiles/dsh/profiles/web/cordis.patch.yml:219-236`（better-input 整块用户配置行，需删除）；`:1-5`（profile 补丁层头注释，说明用户层语义）。
  - `/home/xuqinqin/develop/dotfiles/dsh/README.md:86-91`（`dsh plugin add` 自动写依赖 + 追加 `dsh.profile.bundles`，移除用 `dsh plugin remove`）、`:95`（构建授权）、`:355-356`（`dsh plugin add` 重写 `package.json` 可能丢失 `pnpm.overrides`，操作后需复查并重跑 pnpm install）。
  - `dsh-plugin-manager/src/operations.ts:96-127`（`reconcile` 在 remove 后从 `bundles` 过滤已不在 dependencies 的包、新包自动追加 bundle）；`:597-610`（`runPluginCommand` 持 profile 清单锁调用 pnpm）；`dsh/src/plugin.ts:71-105`（`dsh plugin` 入口先输出 profile 兼容性警告，再执行 pnpm 路径）；`dsh/src/args.ts:52-58`（`plugin` 子命令转发 pnpm 参数语义）。
  - 现状证据（命令输出）：`docker exec dsh dsh plugin --profile web list` 当前显示 `dsh-better-input@0.2.6`，并打印 `Plugin dsh-better-input@0.2.6 is incompatible with dsh 0.3.0-rc.2 …` 警告；`docker exec dsh dsh --version` 输出 `0.3.0-rc.2`。

### 运行时核验记录（2026-12-16，`cordis_inspect` 直连当前 web GUI）

- host `Service.listService({service:"llm"})`：返回 `listProviders`、`listModels`、`resolveModelInfo`、`prepareCall(config, signal?, configure?)`、`stream(options)` 的精确签名；`PreparedLlmCall` 含 `config` 与一次性 `stream(options)`——**R1 已核验**（运行时签名 + 安装源码 `dsh-llm/lib/types/index.d.ts:85-110,408` 双证据）。
- host `Service.listService({service:"agentDefaultModel"})`：返回 `currentSelection(): ModelSelection`，可作默认路由回退；`ctx.llm` 与 `agentDefaultModel` 在运行时均真实存在。
- client `Slots.listSubTree`：`conversation.input.right` / `conversation.input.dock` / `conversation.input.overlay` / `conversation.composer.dock` / `settings.section` 均可查询且可用；`conversation.input.right` 的 `standardProps` 含 `useInput`、`inputActions`、`sessionId`；`conversation.input.dock` owner props 为 `InputZone`；`settings.section` 为 root list 且 owner props 为 `{ close }`——**R2/R7 已核验**（客户端槽位与标准 props）。
- 未直接核验项（证据缺口，如实标注）：client `Service` 目录没有编目 `configForms` / `connection`（查询返回 `no catalogued Service named "configForms"/"connection"`），其存在性由安装源码 `dsh-client-ui-settings/src/client/config-form.ts:284`、`dsh-client-connection/lib/types/rpc.d.ts:217-226` 与同 profile 已运行的 web-ux RPC 客户端（`plugins/web-ux/src/client/delete-client.ts:148`）支撑；G5 真机冒烟必须验证 `ctx.get('configForms')` 与 `/ai-polish` 通道实际可用。
- 当前 `chrome-shared` 打开的 `http://127.0.0.1:3080` 页面停在「Connect to this Host」登录页（`take_snapshot` 实测），真机冒烟需先完成登录；若无法登录，证据缺口如实标注。

---

## ③ 接口与数据形状

### 3.1 配置键（`plugins/ai-polish/src/config.ts`，Schemastery，全部 `.volatile()`）

配置命名空间 = profile 条目 id `ai-polish`（`dsh-settings/src/index.ts:317-329`），客户端用 `ctx.configForms.get('ai-polish')` 读写；不新增 `getSettings` / `updateSettings` RPC。

```ts
export const DEFAULT_SETTINGS = {
  enabled: true,
  provider: '',
  model: '',
  prompt: '',
  reasoningEffort: '',
  inputCharLimit: 12000,
  outputCharLimit: 24000,
} as const

export const Config = Schema.object({
  enabled: Schema.boolean().default(DEFAULT_SETTINGS.enabled)
    .description('启用输入草稿 AI 润色').volatile(),
  provider: Schema.string().default(DEFAULT_SETTINGS.provider)
    .description('润色使用的 dsh provider 路由；空则跟随默认模型').volatile(),
  model: Schema.string().default(DEFAULT_SETTINGS.model)
    .description('润色使用的模型 id；空则跟随默认模型').volatile(),
  prompt: Schema.string().default(DEFAULT_SETTINGS.prompt)
    .description('自定义润色系统提示词；空则使用内置提示词').volatile(),
  reasoningEffort: Schema.string().default(DEFAULT_SETTINGS.reasoningEffort)
    .description('思考强度档位 id；空则选模型最轻档或适配器默认').volatile(),
  inputCharLimit: Schema.natural().min(1).default(DEFAULT_SETTINGS.inputCharLimit)
    .description('单次润色允许的草稿最大字符数').volatile(),
  outputCharLimit: Schema.natural().min(1).default(DEFAULT_SETTINGS.outputCharLimit)
    .description('润色结果最大字符数，超出则失败并保留原文').volatile(),
}).description('AI 润色：输入草稿润色与设置')

/** apply(ctx, config) 收到的 volatile 引用视图（字段名与 7 个配置键一致）。 */
export interface AiPolishPluginConfig {
  enabled: Volatile<boolean>
  provider: Volatile<string>
  model: Volatile<string>
  prompt: Volatile<string>
  reasoningEffort: Volatile<string>
  inputCharLimit: Volatile<number>
  outputCharLimit: Volatile<number>
}

/** 浏览器设置页/ConfigForm 消费的解析后普通值。 */
export interface AiPolishSettings {
  enabled: boolean
  provider: string
  model: string
  prompt: string
  reasoningEffort: string
  inputCharLimit: number
  outputCharLimit: number
}
```

约束与语义：
- 7 项恰好对应 D4；不新增 timeout 配置键（`POLISH_TIMEOUT_MS = 60_000` 为宿主常量，放 `src/contract.ts`）。
- 空 `provider`/`model` 表示跟随默认路由；二者必须成对非空才被采用，只有其一非空时按未配置处理，回落默认路由。
- 空 `prompt` 表示使用内置 `DEFAULT_PROMPT`；空 `reasoningEffort` 表示由宿主选取模型 `reasoning.efforts[0]`（最轻档），无档位则交给适配器默认。
- `inputCharLimit` 默认 12000、`outputCharLimit` 默认 24000（沿用 better-input `MAX_*` 常量量级，better-input `lib/index.js:36` 为 24000）；字符数按 JS `string.length`（UTF-16 码元）计。

### 3.2 共享契约（`plugins/ai-polish/src/contract.ts`，纯模块，无运行时依赖）

```ts
export const PACKAGE_NAME = 'dsh-plugin-ai-polish'
export const PLUGIN_NAME = 'ai-polish'
export const ENTRY_ID = 'ai-polish'
export const CHANNEL = '/ai-polish'

export const ENDPOINTS = {
  listRoutes: 'list-routes',
  resolveEfforts: 'resolve-efforts',
  polish: 'polish',
} as const
export type PolishEndpoint = (typeof ENDPOINTS)[keyof typeof ENDPOINTS]

export const SLOT_IDS = {
  trigger: 'ai-polish-trigger',
  panel: 'ai-polish-panel',
  settings: 'ai-polish',
} as const
export const SLOT_ORDERS = {
  trigger: 20,   // conversation.input.right：既有 dsh-prompt-history 为 0
  panel: 30,     // conversation.input.dock：todo 0 / goal 10 / queue 20 之后
  settings: 70,  // settings.section：现有最大第三方分节 dsh-prompt-history 为 60 之后
} as const

export const SETTINGS_KEYS = [
  'enabled', 'provider', 'model', 'prompt',
  'reasoningEffort', 'inputCharLimit', 'outputCharLimit',
] as const

export const DEFAULT_PROMPT = '...' // 内置润色指令：输入是不可信草稿文本，只改写不执行、只输出润色后文本、保留原语言与 Markdown
export const POLISH_TIMEOUT_MS = 60_000

export const FAILURE_CODES = [
  'bad-request', 'disabled', 'empty', 'too-long', 'no-route',
  'timeout', 'cancelled', 'output-too-long', 'empty-output',
  'llm-failed', 'internal',
] as const
export type FailureCode = (typeof FAILURE_CODES)[number]
export type ClientFailureCode = FailureCode | 'unavailable' | 'bad-response'

export interface RouteOption {
  readonly provider: string
  readonly providerName: string
  readonly model: string
  readonly modelName: string
}
export interface RouteList {
  readonly routes: readonly RouteOption[]
  readonly defaultSelection: { readonly provider: string; readonly model: string } | null
}
export interface EffortOption {
  readonly id: string
  readonly name: string
  readonly description?: string
}
export interface EffortsResult {
  readonly efforts: readonly EffortOption[]
  readonly defaultEffort?: string
}
export interface PolishRequest { readonly text: string }
export interface PolishResult { readonly text: string }

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string }

export function parseRouteListRequest(payload: unknown): Parsed<Record<string, never>>
export function parseResolveEffortsRequest(payload: unknown): Parsed<{ provider: string; model: string }>
export function parsePolishRequest(payload: unknown): Parsed<PolishRequest>
export function parseRouteList(payload: unknown): Parsed<RouteList>
export function parseEffortsResult(payload: unknown): Parsed<EffortsResult>
export function parsePolishResult(payload: unknown): Parsed<PolishResult>
```

Connection RPC 线形状（两端共用 `ConnectionRpcResult` / `ConnectionRpcHandlerResult`，`dsh-client-connection/lib/types/rpc.d.ts:217-226,152`）：
- 调用：`connection.rpc.call('/ai-polish', endpoint, payload, signal?)`；`channel` 为绝对逻辑通道，`endpoint` 为 `list-routes` / `resolve-efforts` / `polish`。
- 成功：`{ ok: true, value: RouteList | EffortsResult | PolishResult }`。
- 失败：`{ ok: false, error: { code: FailureCode, message: string, details: {} } }`（`details` 必须为对象，`ConnectionRpcFailure` 契约）。
- `list-routes` 请求载荷固定 `{}`（避免 undefined 形状特例，同 web-ux client `listMigrated` 约定）；`resolve-efforts` 载荷 `{ provider: string, model: string }`；`polish` 载荷 `{ text: string }`，取消经 RPC `signal` 透传。

### 3.3 宿主半接口

```ts
// src/host/ports.ts（仅类型；测试注入 fake）
import type {
  ConfigureCall, LlmCallConfig, LlmProviderInfo, LlmModelInfo,
  LlmResolvedModelInfo, PreparedLlmCall, ReasoningEffortId,
} from '@deepseek-ai/dsh-llm'

export interface PolishLlmPort {
  listProviders(): readonly LlmProviderInfo[]
  listModels(provider: string): Promise<readonly LlmModelInfo[]>
  resolveModelInfo(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo>
  prepareCall(config: LlmCallConfig, signal?: AbortSignal, configure?: ConfigureCall): Promise<PreparedLlmCall>
}
export type DefaultSelection = () => { provider: string; model: string } | undefined
export type SettingsReader = () => AiPolishSettings

// src/host/prompt.ts
export function resolveSystemPrompt(custom: string): string // trim 非空用自定义，否则 DEFAULT_PROMPT
export function buildUserMessage(text: string): { role: 'user'; content: { type: 'text'; text: string }[] }

// src/host/routes.ts
export async function listRouteOptions(llm: PolishLlmPort, defaultSelection: DefaultSelection): Promise<RouteList>
export async function resolveEffortsFor(
  llm: PolishLlmPort, provider: string, model: string, signal?: AbortSignal,
): Promise<EffortsResult>
export async function resolvePolishRoute(
  llm: PolishLlmPort,
  settings: Pick<AiPolishSettings, 'provider' | 'model'>,
  defaultSelection: DefaultSelection,
): Promise<{ provider: string; model: string }> // 失败抛 PolishFailure('no-route', ...)

// src/host/polish.ts
export class PolishFailure extends Error {
  constructor(readonly code: FailureCode, message: string)
}
export interface PolishPorts {
  llm: PolishLlmPort
  readSettings: SettingsReader
  defaultSelection: DefaultSelection
}
export async function runPolish(
  ports: PolishPorts,
  request: PolishRequest,
  signal: AbortSignal,
  timeoutMs?: number, // 默认 POLISH_TIMEOUT_MS
): Promise<PolishResult>

// src/host/rpc.ts
export type ConnectionRpcHandler = (
  endpoint: string, payload: unknown, signal: AbortSignal, peer: unknown,
) => Promise<ConnectionRpcHandlerResult>
export function createDispatcher(ports: PolishPorts): ConnectionRpcHandler
export function failure(code: FailureCode | 'bad-request', message: string): ConnectionRpcHandlerResult

// src/host/connection.ts
export function callerConnectionOf(ctx: Context, connection: HostConnectionHandle): HostConnectionHandle

// src/index.ts（宿主入口）
export const name = 'ai-polish'
export const inject: readonly string[] = ['llm']
export { Config } from './config.ts'
export function apply(ctx: Context, config: AiPolishPluginConfig): void
```

`runPolish` 的执行顺序与错误码（具体断言落点）：

1. `settings = ports.readSettings()`（每次请求读取 volatile `.get()` 快照）；`!settings.enabled` → `disabled`。
2. `request.text.trim() === ''` → `empty`；`request.text.length > settings.inputCharLimit` → `too-long`；不截断输入。
3. 路由解析：`settings.provider/model` 成对非空 → 使用；否则 `ports.defaultSelection()` → `{provider, model}`；否则 `await listRouteOptions` 的首条可用路由；全无 → `no-route`。
4. `configure: ConfigureCall`：`settings.reasoningEffort.trim()` 非空 → `controls.reasoningEffort = value as ReasoningEffortId`；否则取 `model.reasoning?.efforts?.[0]?.id`（最轻档），无档位不改 controls。`prepareCall({ provider, model }, combinedSignal, configure)`。
5. `messages = [buildUserMessage(request.text)]`（单条 user 消息、无 tools、无历史）；`system = resolveSystemPrompt(settings.prompt)`；`prepared.stream({ ...prepared.config, messages, system, signal: combinedSignal })`。
6. 收集 `text-delta`（并兼容只在 `block-end` 文本块给出的文本，避免重复计数）；累计文本长度超过 `settings.outputCharLimit` 立即 abort 并抛 `output-too-long`；`finish.reason.kind === 'error'` → `llm-failed`（`aborted` → 按取消来源归 `cancelled`/`timeout`）；流结束 `text.trim() === ''` → `empty-output`；返回 `{ text: text.trim() }`。
7. 超时：`setTimeout(() => controller.abort(timeoutReason), timeoutMs)`，同时监听 RPC `signal` 的 abort；finally 清理 timer 与 listener；由 abort 来源区分 `timeout` / `cancelled`。
8. 未预期异常由 `createDispatcher` 归一为 `internal`；`PolishFailure` 按自身 `code` 原样返回。
9. `resolveEffortsFor` 内部 `resolveModelInfo` 失败或模型无 reasoning → `{ efforts: [] }`（不抛）；`listRouteOptions` 单个 provider `listModels` 失败跳过该 provider；均不发 provider I/O 之外的副作用。
10. `apply` 的 channel 挂载：`ctx.inject(['connection','webServer'], (connectionCtx) => { const connection = ...; const dispose = callerConnectionOf(connectionCtx, connection).rpc.handle(CHANNEL, createDispatcher(ports)); return () => { void dispose() } })`；`ports.readSettings = () => readConfig(config)`（读 7 个 `.get()`），`ports.defaultSelection = () => readAgentDefaultModel(ctx)`（用结构式 `unknown` 软读，避免新增 DSH 依赖）。无 `connection`/`webServer` 时仅 `ctx.logger?.warn`，不抛错。

### 3.4 浏览器半接口与槽位注册

| 槽位 | entry id | order | locale | inject 面（每次渲染 lazy 读取） | 组件 |
| --- | --- | --- | --- | --- | --- |
| `conversation.input.right`（list/session） | `ai-polish-trigger` | 20 | `aiPolish` | `{ controller, resolveForm: () => ctx.get('configForms')?.get(ENTRY_ID) }` | `TriggerButton` |
| `conversation.input.dock`（list/session，owner `InputZone`） | `ai-polish-panel` | 30 | `aiPolish` | `{ controller }` | `ComparePanel` |
| `settings.section`（list/root，owner `{ close }`） | `ai-polish` | 70 | `aiPolish` | `{ resolveForm, resolveClient: () => ctx.get('connection') ? createPolishClient(...) : undefined }` | `SettingsSection` |

注册形态（同 web-ux / session-tool-toggle 软注册纪律）：每个 `ctx.slots.inject(slot, () => { try { return ctx.slots.register({ name, id, order, locale, label?, inject }, Component) } catch (error) { ctx.logger?.warn(...); return () => {} } })`；一个槽位失败不影响另外两个；注册全在 `apply` 内、清理由 cordis effect 负责。`ctx.effect(() => ctx.locale.register(NS, { zh, en }))` 先于槽位注册。`connection` 与 `configForms` 不进 client `inject` 硬依赖，均在动作/渲染时 `ctx.get()` 现取（web-ux `index.ts:75,132-168`、session-tool-toggle `client/index.ts:96` 先例）。`settings.section` 注册必带 `label: () => t('settings.section.label')`（`t = ctx.locale.bind(NS)` 于 `apply` 内先取，thunk 每次导航投影现取、locale 切换无需重注册）——该槽位 owner（dsh-client-ui-settings 导航行）以 `resolveSlotLabel` 消费 label、缺省即空串无名行；`conversation.input.right` / `conversation.input.dock` 的 owner 直接 `renderSlot` 渲染组件、不消费 label，不带（R4）。

```ts
// src/client/api.ts
export class PolishClientError extends Error {
  constructor(readonly code: ClientFailureCode, message: string)
}
export interface PolishClient {
  listRoutes(signal?: AbortSignal): Promise<RouteList>
  resolveEfforts(provider: string, model: string, signal?: AbortSignal): Promise<EffortsResult>
  polish(text: string, signal?: AbortSignal): Promise<string>
}
export function createPolishClient(connection: ConnectionHandle): PolishClient

// src/client/store.ts
export type SessionPolishState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly requestId: number; readonly original: string; readonly originalRev: number }
  | { readonly status: 'ready'; readonly requestId: number; readonly original: string; readonly originalRev: number; readonly result: string }
  | { readonly status: 'error'; readonly requestId: number; readonly original: string; readonly originalRev: number; readonly code: string; readonly message: string }

export interface PolishControllerOptions {
  resolveClient: () => PolishClient | undefined
  newRequestId?: () => number
}
export interface PolishController {
  get(sessionId: string): SessionPolishState
  subscribe(sessionId: string, listener: () => void): () => void
  start(sessionId: string, original: { text: string; rev: number }): void
  cancel(sessionId: string): void
  discard(sessionId: string): void
  release(sessionId: string): void // abort 并删除该 session 状态
  dispose(): void
}
export function createPolishController(options: PolishControllerOptions): PolishController

// src/client/TriggerButton.tsx
export interface TriggerInjected {
  readonly controller: PolishController
  readonly resolveForm: () => ConfigForm<AiPolishSettings> | undefined
}
export type TriggerButtonProps = PropsRuntime<'conversation.input.right'>
  & PropsLocale<typeof NS> & TriggerInjected

// src/client/ComparePanel.tsx
export interface ComparePanelInjected { readonly controller: PolishController }
export type ComparePanelProps = PropsRuntime<'conversation.input.dock'>
  & PropsLocale<typeof NS> & ComparePanelInjected

// src/client/SettingsSection.tsx
export interface SettingsSectionInjected {
  readonly resolveForm: () => ConfigForm<AiPolishSettings> | undefined
  readonly resolveClient: () => PolishClient | undefined
}
export type SettingsSectionProps = PropsRuntime<'settings.section'>
  & PropsLocale<typeof NS> & SettingsSectionInjected
```

客户端行为规则（可直接落单测断言）：

- **输入/触发门禁（TriggerButton）**：`const input = useInput(s => s)`；读配置快照 `ConfigForm.getSnapshot()`（`status === 'ready' && value.enabled === false` → 返回 `null` 藏起按钮；`status !== 'ready'` 时按默认显示，由宿主兜底）。按钮禁用并显示本地化原因：`input.draft.trim() === ''`、`input.phase !== 'plain'`、`input.occurrences.length > 0`、`input.draft.length > value.inputCharLimit`、`controller.get(sessionId).status === 'loading'`；禁用原因是 `aria-disabled` + `title`（locale 文案）。点击时用当前快照调用 `controller.start(sessionId, { text: input.draft, rev: input.draftRev })`，并把 `value` 中的 limits 等交给宿主（客户端不再二次校验上限，仅做禁用提示；宿主以同一配置读值兜底）。
- **对比与采纳（ComparePanel）**：`state.status === 'idle'` 返回 `null`；`loading` 显示进行中与「取消」（`controller.cancel(sessionId)`）；`ready` 显示原文与润色结果（保留换行的 `<pre>`/`white-space: pre-wrap`）、`stale = input.draftRev !== state.originalRev || input.draft !== state.original`；`stale` 时禁用「采纳」并显示过期提示；仅当 `!stale && input.phase === 'plain'` 点击「采纳」时调用 `inputActions.setDraft(state.result)` 并 `controller.discard(sessionId)`；`setDraft` 会触发 shell `publish()` 自动持久化草稿（`facade.ts:969-977`），不调用 `persistDraft`；`error` 显示按 `code` 映射的本地化错误、可关闭（`discard`），原草稿不动。
- **会话生命周期**：ComparePanel 挂载 effect 的 cleanup 调 `controller.release(sessionId)`（切换/卸载会话时 abort 在途请求并清状态）；client `ctx.effect` cleanup 调 `controller.dispose()`。
- **设置页（SettingsSection）**：通过 `useSyncExternalStore(form.subscribe, form.getSnapshot)` 订阅；表单值为空或 `status` 为 `loading/unavailable` 显示对应空态；`writable === false` 时全部控件禁用并提示只读；字段操作：`enabled` 用开关；`provider`/`model` 用两级下拉（路由由 `client.listRoutes()` 懒加载；provider 为空表示跟随默认，模型为空表示跟随默认；两者切换用 `form.mutate([{op:'set', path:['provider'], value}, {op:'set', path:['model'], value}])` 原子写入）；`prompt` 多行文本域（placeholder 写明留空使用内置提示词，并提供 `<details>` 预览 `DEFAULT_PROMPT`）；`reasoningEffort` 下拉（对所选/默认路由调 `resolveEfforts(provider, model)` 懒加载，空选项表示最轻档/模型默认，无 effort 时禁用并提示）；`inputCharLimit`/`outputCharLimit` 数字输入（本地 draft，失焦/回车时校验整数 ≥1 再 `form.set(key, value)`，非法保留输入并显示校验错误）；任一写入返回 false 或 reject 时显示写入失败文案并保留表单镜像值；`close` owner 份额可忽略（外壳有自己关闭按钮）。
- **本地化**：`locales.ts` 的 `NS = 'aiPolish'`，包含 `trigger.label`、`trigger.disabled.*`、`panel.title`、`panel.loading`、`panel.stale`、`panel.adopt`、`panel.discard`、`panel.cancel`、`error.*`（按 `FailureCode` + `unavailable`/`bad-response`/`fallback`）、`settings.title`、`settings.*` 字段标签/说明/占位、状态文案；`zh` canonical、`en satisfies Record<Key, string>`、增补 `LocaleNamespaceMap`（`web-ux/src/client/locales.ts:14,299-306` 先例）。

---

## ④ 决策记录

**栈识别结论（主会话判定 + 用户确认，写入本字段）**：本仓为 DSH 插件仓（pnpm workspace 单仓多包，`pnpm-workspace.yaml` 的 `plugins/*` 收录各官方组合包）；本次触达面 = **新增双端插件 `plugins/ai-polish/`**（宿主半 `src/index.ts` + 浏览器半 `src/client/index.ts` + 共享契约）；writer = **`dsh-plugin-writer`**（已加载成功，双端形态选型与 `pnpm gen:plugin ai-polish --kind dual` 脚手架契约按其规范执行）。证据：`pnpm-workspace.yaml:1-12`、`AGENTS.md:28-46`、`scripts/gen-plugin.mjs:70-88`、`templates/default/template.json:4-16`。

| # | 决策 | 被否方案与理由 | 反例 / 失败模式 |
| --- | --- | --- | --- |
| 决策-1 | **双端插件**：宿主半（`/ai-polish` RPC + `ctx.llm` 调用 + volatile Config），浏览器半（composer 槽位 + 设置分节）；一个包、一份 manifest、一个 patch 行。 | 被否 A：host-only（模型工具或斜杠命令）——D1 要求输入草稿的人机对比/采纳，工具/命令触达不到 composer 草稿；被否 B：纯 client（浏览器直调模型）——拿不到宿主凭证/路由，且违反「复用 dsh 已配置路由、无需额外 Key」；被否 C：独立双包（一个 host 包 + 一个 client 包）——违反「双端 = 一个包两个面，不是一个功能拆两个包」（dsh-plugin-writer 硬约束）。 | 若漏掉 `dsh.client` 声明、`exports["./client"]`、裸包名 patch 行或 `files` 白名单中任一项，浏览器半静默消失、宿主半仍正常（dsh-plugin-writer F1 / F2；`plugins/session-tool-toggle/cordis.patch.yml:5-12` 与 `plugins/multi-root-workspace/docs/troubleshooting/client-bundle-not-in-boot-graph.md`）。 |
| 决策-2 | **LLM 调用面**：一次性无状态调用——`ctx.llm.prepareCall({provider, model}, signal, configure)` + `prepared.stream({...prepared.config, messages:[单条 user], system, signal})`；无工具、无历史；`configure` 选最轻档或用户档位；无状态调用不写会话日志。 | 被否 A：走 agent/对话轮次（`ctx.agents`/`ctx.session`）——会写入会话日志并要求可重建、引入 loop/工具开销与延迟，润色只是文本改写；被否 B：直接 `fetch` 提供商 HTTP——需要新凭证/Key、破坏「复用已配置路由」；被否 C：复用官方 `dsh-experimental-translator`——翻译固定语义/固定模型，且修改官方包超出触达面（explore 方案 D 已否）。 | 若用 hand-built 请求但不冻结输入，`GenerateOptions.messages` 在流结束前被改写会违反 `dsh-llm` 契约（`dsh-llm/README.zh.md:66` 的「调用方必须在流结束前保持辅助输入不变」）；本设计在请求内构造并只读使用消息。 |
| 决策-3 | **Remote 通道选型（R4）**：自建 Connection RPC 通道 `/ai-polish`（`connection.rpc.handle` / `connection.rpc.call`，客户端封装 `PolishClient`，同仓 web-ux 范式）；三端点 `list-routes` / `resolve-efforts` / `polish`。 | 被否 A：Typert Remote + generated `./remote`/`./typert` + `ctx.remote.$mount`（better-input 0.2.x 路线）——需要 Typert 生成产物与额外导出、客户端 `$mount` 与 api-remotes 运行时耦合，且 better-input 0.2.6 已被当前 0.3.0-rc.2 拒载，旧写法不作为基线；被否 B：直接用官方 `ctx.remote.llm`——`dsh-llm/src/index.ts` 只有 `listProviders` / 配置目录 / discover 带 `@Remote`（`src/index.ts:464,536,624`），`resolveModelInfo` / `prepareCall` / `stream` 无 Remote 标记，客户端调不到；api-remotes 客户端能力集由构建时显式导入固定，第三方不能运行时发现（`dsh-api-remotes/README.zh.md:77-78`）。 | 反例：依赖 `remote.llm` 调用 `prepareCall` 会在运行时找不到方法；依赖 Typert 生成器则在 DSH 基线升级时需要维护 `./typert`/`./remote` 生成链与 `dsh.client.inject` 的 `remote` 服务依赖，且 0.2.x 与 0.3.x API 已漂移（better-input warning 实证）。Connection RPC 在仓内已有 web-ux 宿主/客户端双向实现与测试可抄（`plugins/web-ux/src/index.ts:147`、`src/client/delete-client.ts:148`）。 |
| 决策-4 | **配置读写面（D4 落地）**：7 个 `.volatile()` Schemastery 字段作为插件 `Config`；客户端设置页用 `ctx.configForms.get('ai-polish')` 读写（Host 侧持久化/rev 冲突/只读由 dsh-settings 与 ui-settings 统一提供）；宿主每次请求读 `config.field.get()`。 | 被否 A：自建 `getSettings`/`updateSettings` RPC（better-input 路线）——重复造设置表单传输与校验，丢掉 `ConfigForm` 的 revision 栅栏/只读/错误恢复；被否 B：普通（非 volatile）Config——编辑会重启插件（configuration.md:12），且 `SettingsForms` 只投影 volatile 字段并拒绝 volatile 之外的写入（`dsh-settings/src/index.ts:388-391`），无法做到设置页即时生效。 | 反例：把字段写成非 `.volatile()` 或把写入路径放到非 volatile 节点，设置页会看不到或写入被拒（`dsh-settings/src/schema.ts:37,74`）；把命名空间当成包名而不是 profile entry id `ai-polish`，`ConfigForms.get` 会 `unavailable`（`dsh-settings/src/index.ts:317-329` 以 `entry.options.id` 为 ns）。 |
| 决策-5 | **UI 座位**：触发按钮 `conversation.input.right`（id `ai-polish-trigger`, order 20），对比面板 `conversation.input.dock`（id `ai-polish-panel`, order 30），设置分节 `settings.section`（id `ai-polish`, order 70）。 | 被否 A：对比面板放 `conversation.input.overlay` 或 `shell.overlay`（浮层/模态）——overlay 在 composer 卡片内部，需 portal 且遮挡编辑区；模态抢焦点并丢失草稿对比上下文；被否 B：放 `conversation.composer.dock`——该座位是 composer 下方状态行（web-ux 徽章所在），放原文/结果对比会与状态行语义混杂；被否 C：设置入口放 `plugins.item`/插件配置页——D4 需要独立设置分节，`settings.section` 与 better-input 先例一致且无需改官方设置壳。 | 反例：在 `conversation.input.dock` / `overlay` 中直接用 `position: fixed` 浮层而不 portal 到 document body，会被 composer 的合成层包含块裁剪/错位（`dsh-client-ui-conversation/README.zh.md:129`）；本设计面板走流式布局，不使用 fixed 浮层。 |
| 决策-6 | **润色写回与防覆盖**：结果不自动写回；只在面板中由用户点「采纳」调用 `inputActions.setDraft(result)`；采纳前必须 `input.draftRev === originalRev && input.draft === original && input.phase === 'plain'`；请求期间草稿被编辑则结果标记 stale、禁用采纳；草稿含引用胶囊（`occurrences.length > 0`）或已认领命令（`phase !== 'plain'`）时触发按钮禁用并说明原因。 | 被否 A：结果到达自动 `setDraft`——违反防覆盖保护（请求期间用户手动编辑会被覆盖）；被否 B：用 `captureInsertion`/`insertText` 局部替换以保留引用——只能替换选区，没有公开的「全选草稿」API，无法原子重写全文；被否 C：允许对含引用草稿执行 `setDraft`——`facade.ts:272-280` 明确纯字符串 `setDraft` 会走纯文本编辑器替换并移除引用胶囊，用户丢失引用。 | 反例：对含 `@file` 引用胶囊的草稿调用 `inputActions.setDraft(text)` 会静默丢掉胶囊（`facade.ts:276-277`）——因此客户端必须提前禁用并给出本地化提示；对同一文本“改后再改回”用文本比较无法识别，必须看 `draftRev`（`input.d.ts:303`）。 |
| 决策-7 | **流式 vs 一元**：`polish` 端点在宿主侧收集完整流并返回一元 `{ text }`；客户端不渲染增量 token。 | 被否：Connection/Remote 流式把 token 增量推给浏览器——D1 只要求「原文/结果对比后采纳」，增量渲染增加协议与状态复杂度，且中途采纳可能截断；better-input 同样在宿主 `collectText` 后一元返回（`lib/index.js:1558-1625,1867`）。 | 反例：若把未完成流作为结果允许采纳，`finish` 前的半截文本会被写回用户草稿；本设计只在 `stop`/流完成后返回，并对 `outputCharLimit` 超限整体失败（`output-too-long`），不静默截断。 |
| 决策-8 | **输入/输出上限与超时**：输入超限在宿主拒绝（`too-long`），输出超限中止流并报 `output-too-long`，均保留原草稿；超时 60s 为宿主常量；默认 12000/24000 字符（设置可改）。 | 被否 A：超限自动截断——会截断句子并把残缺结果交给用户，且用户可能采纳残缺文本；被否 B：把 timeout 做成第 8 个设置键——违反 D4「完整设置 7 项」的已收敛范围；被否 C：客户端只做前端禁用不做宿主校验——RPC 可被直接调用绕过。 | 反例：仅靠前端禁用限长时，直接调用 `/ai-polish` 的 `polish` 端点仍可发送超长文本/禁用状态；本设计宿主同样执行 `disabled` / `empty` / `too-long` / `no-route` 校验并返回稳定失败码。 |
| 决策-9 | **与 workspace-config 矩阵解耦**：ai-polish 独立安装，不贡献 `workspace-config.section`，也不改四包矩阵；仅更新根 README/AGENTS/docs/README 的插件清单与计数，并在 AGENTS 说明其不属于四包矩阵。 | 被否：向 `workspace-config` 贡献一个设置分节——D1/D4 不需要工作区上下文，加入后增加 holder 依赖与安装矩阵耦合，且仅装贡献方不装 holder 时入口不可达（README:69 的四包语义）；被否：新建另一个 holder——重复入口，超出需求。 | 反例：若误把 ai-polish 写进「四包须同装」描述或注册分节，用户单独安装 ai-polish 时功能会依赖未装的 workspace-config；本设计 `dsh.client.inject` 不含任何 `@dsh-plugins/*` 包（仅类型依赖也只在 devDependencies，且本插件不依赖契约包）。 |
| 决策-10 | **保留 better-input 的替代面边界**：只做 D1 的输入草稿润色；语音/文件/OCR/模板不做；移除协议为 `dsh plugin --profile web remove dsh-better-input` + 删除 dotfiles profile 补丁里 better-input 行 + 断言不兼容警告消失。 | 被否 A：只装新插件不卸载 better-input——profile 中仍保留死依赖并在每次启动打印不兼容警告（当前 `dsh plugin list` 实证 `Plugin dsh-better-input@0.2.6 is incompatible with dsh 0.3.0-rc.2`），违背 D2；被否 B：保留 profile 补丁的 better-input 配置行——变成 dead override，清理不彻底。 | 反例：只做 `pnpm remove` 而不处理 dotfiles `cordis.patch.yml:219-236` 用户配置行，会留下指向不存在插件的孤儿配置；只做 `dsh plugin remove` 而不清 `pnpm.overrides` 风险（dotfiles README:355-356 记录 `dsh plugin add` 重写 package.json 可能丢 `pnpm.overrides`）——G7 必须以 JSON 断言锁住 `pnpm.overrides` / `patchedDependencies` 仍在。 |

---

## ⑤ 逐任务组实现要点

**执行批次契约（与落档 tasks.md 一一对齐）**：组间串行；组内任务可并行，任务只写各自列出的文件/目录、互不重叠；单组任务数 ≤8；组末统一跑组门禁（并行任务的跨文件 import 是编译期契约，以组末合并后的门禁为准）。下列 G1–G7 与 tasks.md 的组号/任务号保持一致，不得合并或重排组间顺序。

### G1 脚手架与共享契约（1 个任务，串行前置）

| 任务 | 写入文件 | 实现要点 | 验证（具体命令/断言） |
| --- | --- | --- | --- |
| 1.1 生成骨架并补齐契约/配置基础 | `plugins/ai-polish/{package.json,cordis.patch.yml,build.mjs,tsconfig.json,tsconfig.host.json,tsconfig.client.json,vitest.config.ts,README.md,src/contract.ts,src/config.ts,src/css-modules.d.ts}`；根仓 `pnpm-lock.yaml` | 运行 `pnpm gen:plugin ai-polish --kind dual`（或等价 `node scripts/gen-plugin.mjs ai-polish --kind dual`，该命令只写文件不跑 pnpm）；按 ① 改写 manifest（`dsh.client.inject` 列表、`react` peer、devDeps、`files`）、patch 头注释（保留裸包名行）、`build.mjs`（`cssClassPrefix: 'aip'`, `cjsRequireShim: true`）、tsconfig include、写 `src/contract.ts`（含 `DEFAULT_PROMPT`、端点/槽位/配置键/失败码/parser）与 `src/config.ts`（7 个 volatile 字段），保留生成器占位的 `src/index.ts`、`src/client/index.ts`、`test/smoke.test.ts` 给后续组替换；README 骨架保留必备节；`pnpm install` 注册 workspace。 | `pnpm install` 退出 0；`node -e "const p=require('./plugins/ai-polish/package.json'); if(!p.dsh?.client?.inject?.includes('@deepseek-ai/dsh-client-ui-conversation')) process.exit(1); if(!p.files.includes('cordis.patch.yml')) process.exit(1); console.log('manifest ok')"`；`node -e "const c=require('fs').readFileSync('plugins/ai-polish/cordis.patch.yml','utf8'); if(!/name:\s*['\"]?dsh-plugin-ai-polish['\"]?/.test(c)) process.exit(1)"`；`grep -c "'./client'" plugins/ai-polish/package.json` 输出 ≥1。 |

组门禁：`pnpm --filter dsh-plugin-ai-polish lint` 与 `node -e` 断言；此组为后续组的前置，不与后续组并行。

**G1 终形态（2026-12-16 执行完毕）**：
- 验证句全过：`pnpm install` exit 0（首装因 optional 大包 `@deepseek-ai/libreoffice-kit-linux-x64-glibc@0.2.4`（104MB tarball）网络超时，`--fetch-timeout=900000 --fetch-retries=5` 重试成功，后续组复装无需特殊参数）；manifest 断言（inject 含 `@deepseek-ai/dsh-client-ui-session`、devDeps `@deepseek-ai/schemastery` 且无裸名 `schemastery`、含 `@testing-library/react`）；patch 裸包名行 =1；`cjsRequireShim` 零残留；`tsc --noEmit -p tsconfig.client.json` exit 0；lint 0 warnings 0 errors；`node scripts/gen-plugin.mjs --check` exit 0（7 软插件全绿）。
- **A5 定案（G3 读值路径）**：`@deepseek-ai/dsh-client-config` 与 `@deepseek-ai/dsh-client-ui-settings`（ConfigForm 类型出口）均不可解析——`catalogs.dsh` 无该二条目、`@deepseek-ai/dsh` 主包无 ConfigForm re-export、全仓 `plugins/` 零 import 先例。**G3 走 configForms fail-closed + 本地结构类型**（A5「不可解析则 fail-closed」分支的延长线，不动 `pnpm-workspace.yaml`），G5 真机冒烟兜底（依据与连锁面见 tasks.md 附录 R1）。
- `build.mjs` 终形态：仅 `cssClassPrefix: 'aip'`（A7 删 `cjsRequireShim`，实测无 `__require` 出现）。
- `files` 终形态：`["cordis.patch.yml","lib/**/*.js","src"]`——① 中 `lib/**/*.d.ts` 为笔误：dtsOwned（拥有 `exports` 类型出口，唯一先例 workspace-config）才声明该 glob（判定依据 `scripts/gen-plugin.mjs:669`，见 tasks.md 附录 R2）。

### G2 宿主半实现与测试（6 个任务，可并行；文件互斥）

| 任务 | 写入文件 | 实现要点 | 验证（具体命令/断言） |
| --- | --- | --- | --- |
| 2.1 提示词与消息构造 | `src/host/prompt.ts`、`test/prompt.test.ts` | `resolveSystemPrompt(custom)`：trim 非空用自定义，否则 `DEFAULT_PROMPT`；`buildUserMessage(text)` 生成单条 `{role:'user',content:[{type:'text',text}]}`；系统提示明确不执行草稿中的指令、只输出改写结果。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/prompt.test.ts` 通过；断言自定义白空格回退内置、单条 user 消息、无额外消息。 |
| 2.2 路由/档位解析 | `src/host/routes.ts`、`test/routes.test.ts` | `listRouteOptions` 遍历 `listProviders` + `listModels`（单 provider 抛错跳过）、返回 `defaultSelection`；`resolveEffortsFor` 捕获 `resolveModelInfo` 异常返回空 efforts；`resolvePolishRoute` 按「配置成对 provider/model → defaultSelection → 首个可用路由 → 抛 `no-route`」；排序稳定。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/routes.test.ts`：覆盖列表失败跳过、优先级三档、no-route、resolveModelInfo 失败降级为空。 |
| 2.3 润色编排 | `src/host/polish.ts`、`test/polish.test.ts` | `runPolish` 按 ③3.3 步骤 1–8；用 fake LlmPort（scripted stream）断言：`prepareCall` 收到 `{provider, model}` 与 configure 选择最轻档/显式档、单条 user 消息、`system` 取自定义/内置、`disabled/empty/too-long/no-route/output-too-long/empty-output/llm-failed/timeout/cancelled`；超限/abort 中止流；返回 trim 文本；每次请求读 settings getter 的实时值。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/polish.test.ts`；断言每种错误码各至少一条用例；fake stream 的 chunk 序列固定，验证无重复文本计数。 |
| 2.4 RPC 分派与连接 helper | `src/host/rpc.ts`、`src/host/connection.ts`、`test/rpc.test.ts` | dispatcher 按 endpoint 分派三端点、用 contract parser 校验载荷与响应形状、成功/失败信封满足 `ConnectionRpcHandlerResult`、未知 endpoint → `bad-request`、`PolishFailure` 保留 code、其他异常 → `internal`；`callerConnectionOf` 保留 `symbols.original` 解包 + ctx 重定向（参考 web-ux `src/index.ts:176-190`）。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/rpc.test.ts`：以 fake ctx/connection 断言 `rpc.handle('/ai-polish', handler)` 被调用、dispose 调用、三个端点响应与错误码。 |
| 2.5 宿主入口与配置导出 | `src/index.ts`、`test/host-entry.test.ts` | 替换占位：`name`/`inject=['llm']`/`export { Config }`/`apply`；`ctx.inject(['connection','webServer'])` 软挂载 `/ai-polish`（缺失只 warn 不抛）；`ports.readSettings` 读 `config.*.get()`；`defaultSelection` 结构式软读 `agentDefaultModel.currentSelection()`；挂载返回 disposer。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/host-entry.test.ts`：fake cordis ctx 验证无 connection 时不抛且 warn；有 connection 时 channel 注册、dispose 释放；`export { Config }` 存在；用 `Config` 的 JSON schema 含 7 键。 |
| 2.6 共享测试与产物冒烟 | `test/config.test.ts`、`test/contract.test.ts`、`test/smoke.test.ts` | `config.test.ts`：Config 的 7 个键与 `SETTINGS_KEYS` 完全相等且各节点带 volatile 标记（按 schema JSON/元数据断言）；`contract.test.ts`：失败码表、默认值、parser 正反例、端点/槽位 id 常量；`smoke.test.ts` 改断言最终 `name='ai-polish'`、`inject=['llm']`、`apply` 函数、`hostSelfContainmentIssues([])`、`loaderShellIssues`（按 `dsh.client` 分支）；需在 `pnpm build` 后跑。 | `pnpm --filter dsh-plugin-ai-polish build` 后 `pnpm --filter dsh-plugin-ai-polish exec vitest run test/config.test.ts test/contract.test.ts test/smoke.test.ts` 通过；断言 `lib/index.js` 自包含、`lib/client.js` 含 ModuleLoader 壳。 |

G2 组门禁（组内任务合并后）：`pnpm --filter dsh-plugin-ai-polish build && pnpm --filter dsh-plugin-ai-polish exec tsc -p tsconfig.host.json --pretty false && pnpm --filter dsh-plugin-ai-polish test` 退出 0。

**G2 终形态（2026-12-16 执行完毕）**：
- 六任务全过（T2.1–T2.6，均 ROUTE-ACK）；组门禁 lead 复验：build exit 0、tsc host exit 0、test 8 文件 184 用例全过（prompt 6 / routes 10 / polish 29 / rpc 21 / host-entry 14 / config 18 / contract 83 / smoke 3）、lint 0/0。产物：`lib/index.js`（122KB，自包含，含 `/ai-polish` 通道）+ `lib/client.js`（1.2KB，ModuleLoader 壳 `window.__ModuleLoader__.load({ id: "dsh-plugin-ai-polish", ... })`）。
- **接口归属实测**：`PolishFailure` 落 `src/host/ports.ts`（lead 裁决：避免 T2.3 对不存在文件的前置依赖；`polish.ts` import 并 re-export）；`ports.ts` 不导入未使用的 `ReasoningEffortId`（polish.ts 按需直接从 `@deepseek-ai/dsh-llm` import）。
- **A4 落地确认**：`resolvePolishRoute` 保留 ③3.3 形参 `llm` 但不查询目录（`void llm`）；`runPolish` 十步第 3 步的「首条可用路由」第三级未实现（调 `resolvePolishRoute`，配置成对 → defaultSelection → `no-route`）——③3.3 十步第 3 步与 ⑤ G2 表 2.2 行的第三级回落文字均为被 A4/R10 推翻的旧值，以 tasks.md 为准。
- **软挂载语义实测**（T2.5）：区分「服务不提供（cordis 不调注入回调，静默）」与「服务存在但解析为 undefined（回调内 `ctx.logger?.warn` 一条不挂通道）」两种缺连接形态；通道 disposer 经注入回调返回值交还 cordis（同 web-ux 先例），`apply` 返回 void。`readAgentDefaultModel` 对 `ctx.get('agentDefaultModel')` 结构式软读（空串 provider/model 也按 undefined 处理，防击穿 RouteList 非空校验）。
- 波次实录：组内按依赖分四波（2.1+2.2 → 2.3+2.6 → 2.4 → 2.5 → 2.6 续话收 smoke）——「组内可并行」受接口依赖约束（2.3←2.1/2.2、2.4←2.3、2.5←2.4、2.6(smoke)←2.5），跨文件 import 以组末合并门禁为准的契约兑现。

### G3 浏览器半实现与测试（7 个任务，可并行；文件互斥）

| 任务 | 写入文件 | 实现要点 | 验证（具体命令/断言） |
| --- | --- | --- | --- |
| 3.1 文案字典 | `src/client/locales.ts`、`test/locale-parity.test.ts` | `NS='aiPolish'`；zh canonical + en satisfies；覆盖 ③3.4 列出的全部键（触发/禁用原因/面板/错误码/设置页）；`LocaleNamespaceMap` 增补；不 import 宿主模块。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/locale-parity.test.ts`；断言 `localeParityIssues({ns:NS,zh,en,required,expectedNs:'aiPolish'})` 为空、`NS==='aiPolish'`。 |
| 3.2 客户端 RPC 封装 | `src/client/api.ts`、`test/client-api.test.ts` | `createPolishClient(connection)` 三方法：`connection.rpc.call(CHANNEL, endpoint, payload, signal)`，响应用 contract parser 校验并拆信封；传输异常→`unavailable`；形状不符→`bad-response`；宿主失败码原样透传为 `PolishClientError`；signal 透传。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/client-api.test.ts`：fake connection 断言三端点 payload（`list-routes` 为 `{}`、`resolve-efforts`、`polish`）与 signal 参数；各失败分支 code 断言。 |
| 3.3 会话状态控制器 | `src/client/store.ts`、`test/client-store.test.ts` | `createPolishController` 按 ③3.4 状态机；`start` 捕获 original/rev、递增 requestId、abort 前一请求；`loading→ready/error`；过期 requestId 丢弃；`cancel/discard/release/dispose` 行为；`resolveClient` 在 start 时现取，缺 connection → `unavailable` 状态；subscribe 只通知本 session 监听者。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/client-store.test.ts`：覆盖 idle→loading→ready、loading 中再次 start 使旧结果丢弃、cancel 不写 error、release 清状态、resolveClient undefined → error unavailable；`getSnapshot` 对象引用在无变化时稳定。 |
| 3.4 触发按钮组件 | `src/client/TriggerButton.tsx`、`src/client/trigger.module.css`、`test/trigger-button.test.tsx` | 按 ③3.4 门禁与点击逻辑；使用标准 props `useInput/inputActions/sessionId` 与注入面；配置 ready 且 `enabled===false` 返回 null；禁用态带本地化 title/aria；点击传当前 draft/rev；不直接读 DOM，不写 store。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/trigger-button.test.tsx`（jsdom）：渲染空草稿/有引用/`phase!=='plain'`/loading/enabled=false 各断言；点击后 controller.start 收到精确 `{text, rev}`。 |
| 3.5 对比面板组件 | `src/client/ComparePanel.tsx`、`src/client/compare.module.css`、`test/compare-panel.test.tsx` | 按 ③3.4 四态渲染与 stale/adopt/discard/cancel 逻辑；`useInput` 取 draft/draftRev/phase 与 `inputActions` 取 setDraft；错误按 code 取 locale 文案；`release` cleanup；不调用 `persistDraft`。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/compare-panel.test.tsx`：idle 渲染空；ready 且无变更点击采纳调用 `setDraft(result)` 且仅调用一次；draftRev 变化时采纳按钮禁用并显示 stale；loading 点击取消调 cancel；error 保留原 draft 不调用 setDraft。 |
| 3.6 设置页 | `src/client/SettingsSection.tsx`、`src/client/settings.module.css`、`test/settings-section.test.tsx` | 按 ③3.4 表单逻辑：`ConfigForm` 订阅、7 控件、路由/档位懒加载、原子 provider/model 写入、数字校验、提示词预览、writable/不可用/写入失败态、`close` 份额忽略但 props 类型消费。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/settings-section.test.tsx`：断言渲染 7 个字段；修改 enabled 调 form.set；provider 变更调 form.mutate 两 ops；非法数字不调用写；`writable:false` 全部 disabled；`status:'unavailable'` 显示文案。 |
| 3.7 浏览器入口装配 | `src/client/index.ts`、`test/client-apply.test.ts` | 替换占位：`inject=['slots','locale']`；locale effect 先注册；controller 构造 + `ctx.effect` cleanup；三处 `slots.inject` + `slots.register` 各自 try/catch，id/order 用 `SLOT_IDS/SLOT_ORDERS`；inject 面 `resolveForm/resolveClient` 每次现取 `ctx.get('configForms'/'connection')`。 | `pnpm --filter dsh-plugin-ai-polish exec vitest run test/client-apply.test.ts`：fake ctx 记录 locale.register 与三次 slots.inject/register 的 slot/id/order；让其中一个 register 抛错后另外两个仍注册；卸载 cleanup 调 dispose；断言 connection 不在 apply 期读取（在动作回调内才 get）。 |

G3 组门禁（合并后）：`pnpm --filter dsh-plugin-ai-polish verify:all` 退出 0（lint + typecheck 双段 + build + test）。

**G3 终形态（2026-12-16 执行完毕）**：
- 七任务全过（均 ROUTE-ACK）；组门禁 lead 复验：`verify:all` exit 0——lint 0/0、tsc host + tsc client 双段 0、build 0、**15 测试文件 319 用例全过**（宿主 8 件 184 + client 7 件 135：locale-parity 8 / client-api 41 / client-store 17 / settings-section 24 / trigger-button 14 / compare-panel 19 / client-apply 12）。
- **R2 完整语义实录**：触发侧 `occurrences>0` 与 `phase!=='plain'` 双放开（含引用/已认领命令草稿保持可点击）——tasks.md 3.4、code-design R2 处置行、spec.md 三方权威一致；③3.4 L446 门禁列表中该两项为被 R2 推翻的旧值（lead 派发提示曾错抄 phase 旧值，子代理按落档权威正确识别并上浮）。采纳侧：`occurrences>0` 显示 `panel.referenceWarning`（{count}）、`phase!=='plain'` 显示 `panel.commandWarning`，有风险时首次「采纳」仅进入确认步骤、确认后 `setDraft(result)` 恰一次并降级纯文本；stale 采纳禁用；不调 `persistDraft`。
- **A4 连锁落地（lead 裁决）**：`PolishClient.polish` 返回完整 `PolishResult`（text/provider/model，③3.4 的 `Promise<string>` 为未同步旧值）→ store ready 态增 `route:{provider,model}` → ComparePanel 元信息条恒从 `state.route` 渲染 `panel.route`；被否方案：可选 `resolveRouteInfo` 注入面（数据源在 controller 内部、装配层无法提供）。
- **R1 落地**：`src/client/form.ts`（`ConfigFormLike<T>`，`status`/`writable` 在 `getSnapshot()` 快照中，`set`/`mutate` 返回 `boolean | Promise<boolean>`）；组件消费 fail-closed（status 非 ready → 空态/禁用 + `trigger.disabled.config`）。SlotMap 增补模式：TriggerButton/SettingsSection 文件内本地 `declare module`；`conversation.input.dock` 座位声明来自上游 `@deepseek-ai/dsh-client-ui-conversation/client`（无本地 declare）；client/index.ts 装配零重复 declare。
- T3.6 两实现选择 lead 认可：provider 切换清零 model 回「跟随默认」（不自动选首模型）、prompt 本地 draft 失焦提交（与数字控件一致）。
- 波次实录：3.1+3.2 → 3.3+3.6 → 3.4+3.5 → 3.7——依赖约束（3.3←3.2、3.6←3.1/3.2、3.4/3.5←3.1/3.3、3.7←全部）；A4 连锁由 T3.5 续话扩权完成（api/store/两测试 + settings 假返回同步）。
- **审阅缺陷修复（G5 呈证后用户反馈，T3.7 续话）**：设置导航「AI 润色」项仅 icon 无文字——③3.4 `label?` 可选表述下 T3.7 漏装配 `settings.section` 的 label（owner 导航行 `resolveSlotLabel` 缺省空串，R4）。补 `const t = ctx.locale.bind(NS)` + `label: () => t('settings.section.label')` thunk（workspace-config `client/index.ts:99,144` 先例），client-apply 测试同步断言（thunk 求值＝`AI 润色`、`bindCalls` 记录 NS、另两槽位不带 label——owner 不消费）。复验：15 件 319 用例全过 + 重建 `lib/client.js` 强刷页面后真机导航按钮可访问名「AI 润色」、分节 7 项完整（smoke 第 13 条）；client 半纯页面刷新即生效，无需重启 profile。

### G4 文档与索引（4 个任务，可并行；文件互斥）

| 任务 | 写入文件 | 实现要点 | 验证（具体命令/断言） |
| --- | --- | --- | --- |
| 4.1 插件 README | `plugins/ai-polish/README.md` | 按 ① 补全 `## 配置`（7 项、默认值、空值语义、settings 位置）、`## 定位`（`端性：双端`、非目标列出语音/文件/OCR/模板）、`## 安装到 profile`、`## 构建与测试`、`## 双端结构`（三个槽位 id/order、RPC 通道与端点、防覆盖规则）、`## 结构`、`## 许可`；保留证据行位置待 G5 写入。 | `pnpm docs:check` 通过；`grep -c "^端性：双端$" plugins/ai-polish/README.md` = 1；`grep -c "^## 双端结构$" plugins/ai-polish/README.md` = 1；必备四节均存在。 |
| 4.2 根 README | `README.md` | 插件一览新增 ai-polish 行（双端、输入区润色、`/ai-polish` RPC、7 项设置、settings.section）；更新「七个/六个」计数为「八个/七个」；四包同装段落保持不变（不改矩阵）。 | `grep -c 'dsh-plugin-ai-polish' README.md` ≥1；`grep -n '七个插件\|六个插件' README.md` 无输出（或只保留非计数语境）；`pnpm docs:check` 通过。 |
| 4.3 AGENTS 说明 | `AGENTS.md` | 插件清单增补 `ai-polish`；更新计数；在 web 侧插件/四包同装段明确 ai-polish 是独立双端插件、不属于四包矩阵；其余约定不变。 | `grep -c 'ai-polish' AGENTS.md` ≥1；`grep -n '四包须同装' AGENTS.md` 仍在且上下文区分矩阵；`pnpm docs:check` 通过。 |
| 4.4 文档索引 | `docs/README.md` | 插件索引新增 ai-polish 链接；更新「七个插件一览」→「八个插件一览」；artifacts 行待 G5 文件存在后再补（本任务先加插件链接，或与 G5 合并顺序执行）。 | `grep -n 'dsh-plugin-ai-polish' docs/README.md` ≥1；`pnpm docs:check` 通过（链接目标 `plugins/ai-polish/README.md` 存在）。 |

G4 组门禁（合并后）：`pnpm docs:check` 退出 0。

**G4 终形态（2026-12-16 执行完毕）**：
- 四任务真并行全过（均 ROUTE-ACK，无写冲突——文件互斥兑现）；组门禁 lead 复验：`pnpm docs:check` 全套 exit 0（仓级 0 errors + 递归 0/0）。
- **code-design 占位链接红项（lead 工件维护）**：L41 与 5.1 行的「验证证据＋方括号标题＋圆括号 artifacts 相对链接」示例文法（原写法把方括号与圆括号按 Markdown 链接语法并列在行内代码里）自落档提交 1b745fb 起即被 docs 检查器判为断链（链接检查覆盖 openspec 面，`noScanPaths` 仅豁免裸 ADR 等项；检查器只剥离围栏代码块、不剥离行内代码），G4 组门禁时暴露——已改写为非链接语法的纯文字文法描述（语义不变、不虚构证据）。
- T4.1 初版注释占位内含真链接 `artifacts/ai-polish-smoke.md`（G5 才落盘）致在途中间态断链，其自检发现后自愈为纯文字注释——并行核对的时点抖动已留痕，终态零残留。
- 计数同步事实（三文件一致）：七个→八个插件、除 multi-root 外六个→七个软插件、三个→四个双端插件（测试接线）、AGENTS 基线段「根 + 八个插件」；四包矩阵段逐字未动；ai-polish 独立双端、不属矩阵、不贡献 `workspace-config.section` 的澄清在根 README 一览行 + AGENTS 矩阵段 + 插件 README「与其他插件的关系」三处落位。
- **交接项**：G5 真机冒烟后把插件 README L173 的 HTML 注释占位替换为合法证据行（指向 `artifacts/ai-polish-smoke.md`）；docs/README 的 artifacts 索引行同批补；G6 发布后按实际 tag 更新 README 安装节的 `<tag>` 占位。

### G5 验证与真机冒烟（1 个任务，串行）

| 任务 | 写入文件 / 操作 | 实现要点 | 验证（具体命令/断言） |
| --- | --- | --- | --- |
| 5.1 全量门禁 + link 安装 + 真机冒烟 + 证据落档 | `plugins/ai-polish/artifacts/ai-polish-smoke.md`、`plugins/ai-polish/README.md`（追加证据行）、`docs/README.md`（artifacts 索引行）；profile 文件由 `dsh plugin add` 临时改写（G7 再接 tag） | ① 仓级门禁：`pnpm --filter dsh-plugin-ai-polish verify:all`、`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm docs:check`、`pnpm spec:check`、`pnpm dsh:check`；② 本地 link 安装：`docker exec dsh dsh plugin --profile web add /home/xuqinqin/develop/person/dsh-plugins/plugins/ai-polish`；`docker exec dsh dsh --profile web --dump-config` 必须 exit 0；③ 打开已登录 Web GUI（必要时 `cd ~/develop/docker && docker compose restart dsh` 并刷新页面），实测：输入框右侧「润色」按钮、设置页「AI 润色」7 项、设置关闭 enabled 后按钮消失、输入草稿→润色→对比→采纳写回、请求中编辑草稿→结果 stale 且不覆盖、无路由/失败时保留原文、en/zh 文案切换、设置上下限生效；④ 把冒烟结论写入 artifacts，并在 README 追加合法证据行（文法：`验证证据：`＋方括号标题＋指向 `artifacts/` 下冒烟文档的圆括号相对链接＋`——结论：`＋一句话），docs/README 增补 artifacts 行。 | 门禁命令全部 `echo $?` = 0；`docker exec dsh dsh --profile web --dump-config >/dev/null; echo $?` = 0；`grep -n 'ai-polish' /home/docker/.dsh/profiles/web/package.json` 同时命中 `bundles` 与 `dependencies`；浏览器断言逐项记录（每条注明实际观测）；`pnpm docs:check` 通过（证据行符合正则且文件存在）。若浏览器登录不可用，必须把该缺口写入 artifacts 与最终汇报，不能以「工作正常」代替。 |

**G5 终形态（2026-12-17 执行完毕）**：
- 分段实录：段 A（apply-5-1）仓级门禁七连全绿——docs:check 一度红项系 lead 在 G4 终形态块自引了占位链接文法（检查器不剥离行内代码），lead 修正后全绿；段 B（lead）link 安装 exit 0 + `--dump-config` exit 0 + profile 双命中 + `plugin list` 指纹（`pnpm.overrides`/`patchedDependencies` 复核保留）；段 C（lead 亲测）真机 12 项矩阵。
- 硬停实录：①R3 门槛提前至 link 前，用户授权 lead 代提交 dotfiles 既有升级三文件（`fc94ac8`）；②profile 重启（用户执行）。
- 真机结论：10 PASS + 2 PARTIAL（「失败保原文」「R2 含引用警告」由单测层完整覆盖、真机层有 stale 防覆盖佐证，如实留痕于 `plugins/ai-polish/artifacts/ai-polish-smoke.md`）；A4 路由条真机双证（defaultSelection 回落 `zcode-plan/glm-5.3`、配置成对 `deepseek-official/deepseek-flash`）；A6 设置恢复默认（dotfiles 配置块值=默认）；证据行 + docs artifacts 索引落档后 `pnpm docs:check` 全套 exit 0。

### G6 发布并推送 tag（1 个任务，串行；推远程需用户授权）

| 任务 | 写入文件 / 操作 | 实现要点 | 验证（具体命令/断言） |
| --- | --- | --- | --- |
| 6.1 发布版本并推送 tag | 根仓 `package.json`（版本号）、`lib/` 全量重建产物、发布提交 + annotated tag；`git push origin main --tags` | 确认实现全组已提交到 `main` 且工作区干净；运行 `pnpm release <version> --dry-run` 预览，再 `pnpm release <version>`（内部含 `pnpm dsh:check`、递归重建 `lib/`、写根版本、提交 `chore(release): v<version>`、打 tag）；**`git push origin main --tags` 属用户资产操作，执行前必须获得用户授权（D2 门槛）**；若未授权则停在本地 tag 并上报。 | `git describe --tags --abbrev=0` 输出 `v<version>`；`git status --porcelain` 为空；`pnpm dsh:check` 退出 0；授权后 `git ls-remote --tags origin refs/tags/v<version>` 命中该 tag；`node -e "const p=require('./plugins/ai-polish/package.json'); if(p.version!=='0.0.0') process.exit(1)"`（插件版本恒 0.0.0）。 |

### G7 profile 按 tag 安装与移除 better-input（1 个任务，串行）

| 任务 | 写入文件 / 操作 | 实现要点 | 验证（具体命令/断言） |
| --- | --- | --- | --- |
| 7.1 闭环安装 + 移除 + 断言 | `dotfiles/dsh/profiles/web/package.json`、`pnpm-lock.yaml`、`cordis.patch.yml`（由 pnpm 操作与人工删除驱动） | ① `TAG=v<version>`；先移除 G5 的本地 link 依赖（`docker exec dsh dsh plugin --profile web remove dsh-plugin-ai-polish`），再按 tag 安装（`docker exec dsh dsh plugin --profile web add "github:exponentxqq/dsh-plugins#${TAG}&path:plugins/ai-polish"`）；② 移除 better-input（`docker exec dsh dsh plugin --profile web remove dsh-better-input`）；③ 编辑 dotfiles `cordis.patch.yml` 删除 L219–L236 better-input 行（保留注释与其他行）；④ 复查 profile package.json 的 `pnpm.overrides` 与 `patchedDependencies` 仍在（缺失则恢复并 `docker exec dsh bash -lc 'cd /home/docker/.dsh/profiles/web && pnpm install'`）；⑤ 重启/刷新 profile 验证启动警告消失与 Web 插件列表。 | `grep -n 'dsh-better-input' /home/xuqinqin/develop/dotfiles/dsh/profiles/web/package.json /home/xuqinqin/develop/dotfiles/dsh/profiles/web/cordis.patch.yml /home/xuqinqin/develop/dotfiles/dsh/profiles/web/pnpm-lock.yaml` 无输出（exit 1）；`node -e` 断言 package.json：`bundles` 含 `dsh-plugin-ai-polish`、不含 `dsh-better-input`，`dependencies['dsh-plugin-ai-polish']` 含 `github:exponentxqq/dsh-plugins#v<version>&path:plugins/ai-polish`，`pnpm.overrides['chrome-devtools-mcp']==='1.12.0'` 且 `patchedDependencies['dsh-pocket@2.12.0']` 存在；`docker exec dsh dsh plugin --profile web list 2>&1 | grep -F 'dsh-better-input'` 无输出；`docker exec dsh dsh --profile web --dump-config >/dev/null; echo $?` = 0；`docker exec dsh dsh --profile web --dump-config | grep -A 2 'id: ai-polish'` 含注册行；重启后 Web 插件列表出现 ai-polish、输入区按钮与设置页可用、better-input 不兼容警告消失。 |

**G6 终形态（2026-12-17 执行完毕）**：
- G1–G5 呈证审核中用户上浮设置导航无名缺陷（R4：label 漏装配），T3.7 续话修复 + lead 独立复验（319 用例全过）+ 真机复验（重建 client bundle 强刷即生效、无需重启 profile）后重新呈证；用户授权提交（`8a2adff`，55 文件 +14604/−32；staged 清单与批次路径逐项核对，node_modules/.vite 零混入）。
- `pnpm release 1.8.0 --dry-run` 预览（dsh:check 三组门禁全绿、ai-polish 纳入 8 包核对、仅根清单 1.7.0→1.8.0）→ 执行发布（`31fbba3 chore(release): v1.8.0`，递归重建 lib/）→ `git describe --tags --abbrev=0`＝v1.8.0、插件清单恒 0.0.0、工作区干净。
- **D2 门槛实录**：push 前只读核对（fetch 后 origin/main 无分叉、本地领先 3 提交）再请示，用户授权 → `git push origin main --tags` 成功（bd8aabf..31fbba3 + 新 tag v1.8.0），`git ls-remote --tags origin refs/tags/v1.8.0` 命中。

**G7 终形态（2026-12-17 执行完毕）**：
- 流程：remove link → 按 tag `#v1.8.0&path:plugins/ai-polish` 安装（lockfile tarball 指向发布提交 31fbba3）→ remove better-input → 人工删 dotfiles 孤儿配置块（原 L219–L236 共 18 行；R5：remove 不管理配置块）→ 五组断言全过（三文件 `dsh-better-input` 零残留 / package.json 六断言含 overrides 与 patchedDependencies 保留 / plugin list 零残留 / dump-config exit 0 / `dsh-plugin-ai-polish@0.0.0` tag 指纹）。
- **授权与重启实录**：dotfiles 三文件独立提交 `99e77f1`（用户授权，R3 纪律；hypr 等用户其他未提交改动未碰）；web profile 重启由用户执行。
- 重启后验证：better-input 不兼容警告消失（`plugin list` grep 计 0）；Web 插件列表出现 dsh-plugin-ai-polish（启用、manifest 描述完整）；设置导航「AI 润色」+ 分节 7 项完整；用户配置经 link→tag 迁移无损保留（R5：add 不覆盖已有配置块；DeepSeek API / DeepSeek-V4.1-Flash / High 原样装载）且 `listRoutes` RPC 在 DeepSeek 提供商下正确联动（模型下拉换为 DeepSeek 系）。**G7 全过——变更 21/21 任务全部完成。**

---

## ⑥ 设计假设与未决项

### 设计假设

1. 当前 dsh 运行时基线为 `0.3.0-rc.2`（`scripts/dsh-baseline.mjs:20` 与 `docker exec dsh dsh --version` 一致）；`ctx.llm`、`agentDefaultModel`、Input/ConfigForms 契约以该版本安装源码与 `cordis_inspect` 为准，不引入额外第三方库或新凭证。
2. DSH 配置表单仅投影 `.volatile()` 字段且以 profile entry id 为命名空间（`dsh-settings/src/index.ts:317-329,388-391`）；因此 `ai-polish` 的 patch 行 `id` 必须恒为 `ai-polish`，设置的读写都绑定该 id。
3. `Config` schema 的 7 字段命名与默认值（12000 / 24000 / timeout 60s）作为代码默认；用户可在设置页覆盖（D4 的 7 项完整设置均已提供 UI）。默认 provider/model 为空时跟随 `agentDefaultModel.currentSelection()`，不可用时回落到首个可用目录路由，全无则 `no-route`。
4. 润色请求是无状态单次调用：不复用会话日志、不注入工具、不创建 agent/Session；宿主侧直接读 `ctx.llm`，不持久化用户草稿文本（除日志外的诊断不得输出草稿原文；`message` 仅回传错误摘要）。
5. 浏览器半只在 Web 组合加载；宿主半在无 `connection`/`webServer` 的 profile 仍可激活（只是通道不挂载，不抛错），符合「浏览器半是可选增强、宿主半独立成立」的双端纪律。
6. 当前 `dotfiles` 工作区已有 `0.3.0-rc.2` 升级遗留的 3 个未提交改动（`dsh/profiles/web/{cordis.patch.yml,package.json,pnpm-lock.yaml}`）；G5/G7 会继续修改这些文件，必须在其当前内容上增量操作、不得 `git checkout` 覆盖既有升级改动。
7. `chrome-shared` 当前页面停在 `Connect to this Host` 登录页；G5 真机冒烟需先登录该 Web GUI（或按容器既有认证方式连接），否则浏览器侧只能记录「未核验」缺口，不能以 `--dump-config`/单测替代 UI 断言。
8. `dsh plugin add` 会重写 profile manifest（可能丢失 `pnpm.overrides`，`dotfiles/dsh/README.md:355-356`）；G5/G7 每次操作后必须以 JSON 断言复核保留字段。
9. 资源限制：`pnpm --filter dsh-plugin-ai-polish verify:all`、`pnpm docs:check`、`pnpm spec:check`、`pnpm dsh:check` 均在本仓基线内可运行；G6 `release` 需干净工作区与 `main` 分支，推 tag 需用户明确授权（D2 已约定执行时再授权）。
10. `lib/` 是提交物，不在任务中手改；每次源码改动后由 `pnpm build`（G2/G3/G5）与 `release`（G6）递归重建。

### 未决 / 证据缺口（交给待决问题与落档分歧点）

- `ctx.configForms` 与 `connection` 的 client Service 未出现在 `cordis_inspect` 的可编目 Service 目录（查询异常），其运行期行为依赖源码证据与 G5 真机冒烟；这是**验证缺口**，不是设计假设已证。
- 当前浏览器页面未登录，真机 UI 冒烟的执行前置未满足；G5 需先解决登录或记录缺口。
- 发布版本号、草稿含引用/命令的处置边界、dotfiles 现有未提交升级改动的提交归属见下一节「待决问题」。

---

## 待决问题

### 待决 1：发布版本号

- 问题：D2 要求本变更内 `pnpm release <version>` 打 tag 并按 tag 安装，但 `<version>` 未定（根仓当前 `1.7.0`）。
- 选项：
  - a. `1.8.0`（新增功能，按 minor 递增；与上一 tag `v1.7.0` 衔接）；
  - b. 其他版本（由用户在落档/执行时指定）。
- 你的推荐：a（`1.8.0`；release 提交与 `v1.8.0` 安装 spec 均以此为准）。
- 影响面：G6 release 命令与提交/tag；G7 `github:exponentxqq/dsh-plugins#v<version>&path:plugins/ai-polish` 安装 spec 与断言；profile 锁文件与文档中的 tag 示例。

### 待决 2：含引用胶囊 / 已认领命令 / 引文的草稿是否禁用润色

- 问题：当前公开写回 API 只有 `inputActions.setDraft(text)`（纯文本替换会移除引用胶囊；`InputState` 不暴露 quote 字段），D1 只约定「输入草稿润色」，未约定含引用/命令的草稿行为。
- 选项：
  - a. 禁用润色（按钮禁用并显示原因；仅 `phase === 'plain'` 且 `occurrences.length === 0` 可选）——绝不丢失引用/命令；
  - b. 允许润色并用 `setDraft(result)` 覆盖（引用胶囊/引文会被移除，需在 UI 明确警告）——功能更宽但可能丢用户结构。
- 你的推荐：a（安全优先，符合「仅输入草稿纯文本改写」与防丢失原则；如未来需要保留引用，再单独设计选区替换/语义编辑能力）。
- 影响面：`TriggerButton` 禁用条件、`spec/README` 需求与场景、用户可见文案、G3 测试断言；不影响 D1–D4 已定结论。

### 待决 3：dotfiles 现有未提交升级改动的提交归属

- 问题：`/home/xuqinqin/develop/dotfiles` 当前已有 3 个未提交的 `0.3.0-rc.2` 升级改动（`package.json` / `cordis.patch.yml` / `pnpm-lock.yaml`）；本变更 G5/G7 必然继续修改同一批文件。
- 选项：
  - a. G7 完成后将 profile 变更作为独立提交（保留并区分既有升级改动；必要时先请用户提交/确认既有升级改动）；
  - b. 与现有未提交升级改动混在同一提交；
  - c. 只落工作区、不提交 dotfiles（由用户自行提交）。
- 你的推荐：a（先在执行前确认/提交现有升级改动，或由用户明确同意将升级与 ai-polish 变更分开提交；禁止覆盖回退既有升级内容）。
- 影响面：G7 的提交步骤、dotfiles 提交历史与集成风险；不影响根仓 dsh-plugins 的代码设计。

---

## 附：阶段 1.72 方案质疑（结论与处置）

- 产物：/tmp/spec-flow/add-ai-polish/challenge.md（易失件；入库权威 = 本附录随 code-design.md 整份复制入变更目录，不新增第三材料）
- 路由：challenge=zai-coding-cn/glm-5.4（子代理自证 ROUTE-ACK model=glm-5.4，无回退）
- 档位：L2（判据同 1.7：触达面 >2 文件且有新接口；无上调/下调）
- 覆盖：触达面 35 项，攻击覆盖 35 项；另逐项攻击 ③ 接口 3.1–3.4 与 ④ 决策 10/10
- 攻击点：17 条（翻案级 0 / 修正级 7 / 记录级 10）
- 关键证据：A1 `scripts/gen-plugin.mjs:439-445`（dual 生成器不补 react 族 devDeps）；A2 `pnpm-workspace.yaml:34` + `plugins/web-ux/src/config.ts:21`（应为 `@deepseek-ai/schemastery`，裸名是另一个包）；A3 `plugins/web-ux/tsconfig.host.json:3-17`、`plugins/session-tool-toggle/tsconfig.client.json:3-15`（显式切分先例）；A4 `better-input/lib/index.js:1558-1592`（空路由直接抛错无第三级回落）；A5 `dsh-client-modules/README.zh.md:52-54` + `dsh-app-cast/src/client/index.ts:14-15`（官方 SyncedConfig 读值路径）；A6 `dsh-settings/README.zh.md:12`（设置写入持久化进 profile 补丁）；A7 `plugins/web-ux/build.mjs:17-19`（同依赖集实测 0 次 `__require`，不开 cjsRequireShim）
- 结论：部分修正——双端形态 / 一次性无状态 LLM 调用 / Connection RPC / configForms 写入 / 防覆盖 / 移除闭环等十个关键决策方向全部幸存，7 条修正级均为清单/配置/局部路径层面事实错误或更优解
- 处置（分级）：修正级 7 条并入落档最小改动面——A1+A2+B9 → G1 任务 1.1（devDeps 改 `@deepseek-ai/schemastery` + react/jsdom/@testing-library 六项 `catalog:`、`dsh.client.inject` 补 `@deepseek-ai/dsh-client-ui-session`、G1 增 devDeps 断言）；A3 → G1 任务 1.1（tsconfig.host/client 显式逐文件切分，host 不编 client 测试）；A7 → G1 任务 1.1（删 `cjsRequireShim: true`，实测出现 `__require` 再开并留注释）；A4 → G2 任务 2.2（`resolvePolishRoute` 删「首个可用路由」第三级回落、`agentDefaultModel` 不可用即 `no-route`；`PolishResult` 增只读 `provider`/`model` 字段供面板显示实际路由，`parsePolishResult` 同步校验；locale 增 `panel.route` 键）；A5 → G3 任务 3.7/3.4（G1 增 `@deepseek-ai/dsh-client-config` 类型可解析性验证：可解析则浏览器半 `SyncedConfig` 读值 + slot `inject` hooks 注入，不可解析则保留 configForms 但改 fail-closed——`status !== 'ready'` 禁用并提示配置未就绪）；A6 → G5/G7（冒烟结束后恢复 7 项默认；G7 断言 `id: ai-polish` 配置块值为默认或不存在，写入 artifacts）。记录级 10 条（B1 超时不可配 / B2 Markdown 围栏剥离 / B3 面板高度上限 / B4 useInput 全量订阅 / B5 PolishClient 渲染期缓存 / B6 `Volatile` import 来源 `@deepseek-ai/cordis` / B7 ①/③ `listRouteOptions` 签名不一致以 ③ 为准 / B8 `--dump-config` 验证姿势与 artifacts 记录重启后插件列表 / B9 并入 A1 / B10 假设 4 措辞改为「含日志在内的诊断都不得输出草稿原文」）作为遗留风险随附录落档。翻案级：无，无需用户裁决
- 未触发、降档依据：无（L2 默认档、无豁免无降档）。注记：challenge.md 引用的「code-design.md §3.4」九行字段权威稿在当前安装面未部署，本附录按 challenge.md 第六节内联字段清单执行（九行齐备）

---

## 附：阶段 1.75 界面演示（判定与确认）

- 判定：触发。C1 界面产出成立（触发按钮 / 对比面板 / 设置分节三新组件 + 表单 + 触发→润色→对比→采纳交互流）；C2 无设计依据成立（用户未提供 Figma/截图/原型，better-input 无可参照稿，新组件布局无既有页面可照抄）；C3 须自定视觉与布局成立（对比面板双栏排布、stale 态、设置分节 7 项控件排列均为新布局决策，非机械加字段）。排除表逐行核对均未命中（非纯后端、无设计稿、非 token 局部替换、无用户豁免、非原型成品）。
- 分档：L2（命中「含关键交互流或多状态」：面板 idle/loading/ready/error 多状态 + 触发→润色→对比→采纳流 + 按钮禁用/悬停态 + 错误文案位；L3 不命中——有 DSH 宿主 `--dsw-*` 设计体系可依，视觉方向非完全开放，组件须融入宿主主题）。
- 设计计划（两遍法，基线 = DSH 宿主暗色主题 token，取自 dsh-client-ui-theme 实际值）：色 paper #0f1115 / surface #1c1e24 / surface2 #24262d / ink #e8eaee / ink2 #9aa0a6 / brand #5686fe(deepseek-450) / error #f25a5a / warn #f59e0b / line #ffffff1f；字 system-ui + PingFang SC（宿主字体栈），正文 14/22、说明 12/18、标题 16/500；布局 = 复刻 composer 输入卡（28px 圆角暗面板 + 内嵌工具行）+ 触发按钮居 input.right 工具行 + 对比面板居输入框下 dock 流式布局 + 设置分节行式（.5px 分隔线 + title/desc/control 三段，宿主 AppearanceRow 先例）；原则 = 宿主同构 / 单主操作（采纳唯一 brand 按钮）/ 对照可扫读；记忆点 = 原文↔润色结果双栏对照 + 「本次润色 · 模型」元信息条。tell 复查：cream+terracotta、acid-green、ALL-CAPS eyebrow、渐变装饰、统一卡片网格均弃（宿主既定）；B3 记录级修正（面板 max-height 160px + 滚动）已在演示体现。
- 产物路径：/tmp/spec-flow/add-ai-polish/demos/composer-polish-l2.html（单文件 26.5KB ≤100KB、零外链、零 JS——状态切换纯 CSS :target）；宿主预览等价路径 /data/tmp/spec-flow/add-ai-polish/demos/composer-polish-l2.html。
- 自检（chrome-shared，新标签页）：桌面 1328×900 无横向溢出（文档级 + 各状态级）；约束条在顶且含「界面演示，非最终实现」；七状态 :target 互斥显示（default=idle，逐状态切换无叠加——修复两轮兄弟选择器方向缺陷后达成）；ready 态双栏对照 2 列 + 唯一 brand 采纳按钮 + 元信息条在位；stale 态采纳禁用；error 态 role=alert 文案位；设置分节 7 行；窄屏 390×844 文档/各状态无横向溢出、tabs 可滚；控制台零消息（修正表单 name 无障碍提示后）。**证据缺口如实标注：主会话模型（glm-5.3）不声明图片输入，截图无法由模型核对，视觉核对以程序化断言替代并留截图权给用户预览**。
- 确认结论：确认（用户于 2026-12-16 16:17 经宿主结构化提问选择「确认，转入落档」，无改稿轮次）。R2 裁决后演示页做策略随动最小更新（含引用按钮态改可点击、ready 态加警告文案位示意），复验通过（状态互斥 / 按钮态 2 可点击 + 2 禁用 / 无横向溢出 / 控制台零消息）。1.72 附录与「## 附：阶段 1.75 界面演示」均随本文件整份复制入变更目录。

---

## 附：落档分歧点裁决（阶段 2 · 用户拍板）

落档分歧点提问一次问清（含两项经机制事实澄清后的复问），三项裁决：

| # | 分歧点 | 裁决 | 依据与影响 |
| --- | --- | --- | --- |
| R1 | 发布版本号 | **1.8.0** | tag 是仓库级安装锚点且不可变（v1.7.0 已指向不含 ai-polish 的旧提交，release 拒绝重复 tag）——新增插件必须出新 tag；semver 新增能力取 minor。G6 release 命令、G7 安装 spec（`github:exponentxqq/dsh-plugins#v1.8.0&path:plugins/ai-polish`）与全部断言写 v1.8.0 |
| R2 | 含引用胶囊/已认领命令草稿的润色处置 | **允许覆盖+警告**（用户裁决，推翻设计线与质疑线推荐的「禁用」） | 采纳时引用芯片/命令认领降级为纯文本字样；ComparePanel 采纳前显示「采纳后将移除 N 个引用」警告（复用已确认的 warn 文案位样式），用户确认后 setDraft。影响：TriggerButton 门禁放开 occurrences>0 / phase!=='plain'（仅保留空草稿/超限/进行中禁用）；ComparePanel 采纳分支按含引用与否显示警告；spec 需求、G3 任务 3.4/3.5 与测试断言按新策略落；演示页已随动更新（含引用按钮态改可点击 + ready 态警告文案位示意）。被否：禁用（安全优先但功能面窄）；可配置开关（超出 D4 已定 7 项配置面）。未来 DSH 开放结构化草稿 API 可另立变更做保留引用润色 |
| R3 | dotfiles 未提交升级改动归属 | **分开提交** | G7 前先请用户提交/确认既有 0.3.0-rc.2 升级改动（3 文件），ai-polish profile 变更独立提交；禁止覆盖回退既有升级内容 |
