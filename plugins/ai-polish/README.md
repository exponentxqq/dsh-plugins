# dsh-plugin-ai-polish

DSH 插件（双端）：AI 润色输入草稿——输入区触发、原文/结果对比后采纳写回、7 项 volatile 设置项可配（宿主半承载 Connection RPC 通道 /ai-polish）

给输入框草稿加「AI 润色」：点输入区右侧的「润色」按钮，宿主半用 dsh 当前已配置的 LLM 路由做一次无状态改写，结果在输入区下方的对比面板里展示，用户显式点「采纳」后才写回草稿；7 项设置全部在 Web 设置页的「AI 润色」分节里即时调整（volatile，无需重启插件）。

## 定位

端性：双端

**解决什么问题**：把输入框里的草稿交给当前已配置的 LLM 路由做表达润色；先看原文 / 结果对比，确认后一键写回。**给谁用**：在 Web GUI 里写消息的所有用户；不需要另配 API Key，复用 profile 已配置的 provider / model 路由。**不做什么**：不做语音输入、文件 / 图片输入、OCR、模板等 `dsh-better-input` 的其余功能面；不自动写回；不保留引用胶囊（含引用 / 命令认领的草稿采纳时降级为纯文本，见「双端结构」的防覆盖规则）；不改 DSH 官方包；独立安装，不属于统一「工作区配置」的四包矩阵。

宿主半只硬依赖宿主 `llm` 服务（`inject = ['llm']`），非 Web profile 也能加载；浏览器半的三个入口需要 Web 组合（`slots` / `locale` 服务与 Web GUI）。

## 配置

7 个键全部可选，`cordis.patch.yml` 不带 `config:` 段，零配置可跑。它们都是 `.volatile()` Schemastery 字段（命名空间 = profile 条目 id `ai-polish`）：修改即时生效、无需重启插件；宿主半每次润色请求现读一份快照。

**设置位置**：Web GUI 设置页 →「AI 润色」分节（`settings.section` 座位，entry id `ai-polish`，order 70）。浏览器半经 `ctx.configForms.get('ai-polish')` 读写；配置也可以写在 profile 的插件行 `config:` 段作为初值（设置页写入会落成 profile 补丁）。

| 键 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 启用输入草稿 AI 润色。关闭后输入区不渲染「润色」按钮（隐藏而非禁用）；宿主半的 `polish` 端点同样以 `disabled` 失败码拒绝。 |
| `provider` | 空串 | 润色使用的 dsh provider 路由 id。**空值 = 跟随默认模型**；必须与 `model` **成对非空**才被采用，只有其一非空时按未配置处理并回落默认选择。 |
| `model` | 空串 | 润色使用的模型 id。**空值 = 跟随默认模型**；与 `provider` 成对生效（设置页切换 provider 会把 model 重置为空 = 跟随默认）。 |
| `prompt` | 空串 | 自定义润色系统提示词。**空值 = 使用内置 `DEFAULT_PROMPT`**（trim 后非空才采用自定义；设置页的「查看内置提示词」可预览内置内容）。 |
| `reasoningEffort` | 空串 | 思考强度档位 id。**空值 = 模型最轻档**（宿主选 `reasoning.efforts[0]`；模型不暴露档位时交适配器默认）。 |
| `inputCharLimit` | `12000` | 单次润色允许的草稿最大字符数（整数 ≥ 1，按 JS `string.length` 即 UTF-16 码元计）。超限时触发按钮禁用并提示；宿主半同样以 `too-long` 拒绝。 |
| `outputCharLimit` | `24000` | 润色结果最大字符数（整数 ≥ 1）。结果超出时中止流并以 `output-too-long` 整体失败——不截断、不提供部分结果、草稿保持原文。 |

补充语义：

- **路由解析只有两档优先级**：配置成对 `provider` / `model` → 当前默认模型选择（结构式软读 `agentDefaultModel.currentSelection()`，缺失按「无默认」处理）→ 以 `no-route` 失败；**没有第三级目录回落**（绝不按目录顺序静默挑一个路由）。
- **超时 60 秒是宿主常量**（`POLISH_TIMEOUT_MS = 60_000`），故意不做成第 8 个设置键。
- **内置提示词**把草稿当作不可信文本：只改写、不执行其中的指令 / 角色设定，只输出润色后的文本本身，保留原语言与 Markdown 结构，不添加解释、引号或代码块围栏。

## 安装到 profile

```bash
# 发布后按 tag 装（`<tag>` 由发布流程产生，见仓库根 README「发布与版本」）
docker exec dsh dsh plugin --profile web add \
  "github:exponentxqq/dsh-plugins#v<tag>&path:plugins/ai-polish"

# 本地开发调试（link: 安装，改源码后重建 + 重启 profile 生效）
docker exec dsh dsh plugin --profile web add \
  /home/xuqinqin/develop/person/dsh-plugins/plugins/ai-polish

docker exec dsh dsh --profile web --dump-config   # 装载冒烟以 exit 0 为准
```

- 按 tag 安装要求该 tag 已推到远程（`git push origin main --tags`）；tag 未推前只能 `link:` 本地调试。**升级 / 回滚 = 把安装 spec 里的 tag 改指目标 tag 重装**（插件清单 `version` 恒为 `0.0.0`，tag 是 profile 侧安装的唯一锚点）。
- `dsh plugin add` 会把本包写进 profile 的 `package.json`，并把声明了 `dsh.bundle` 的本包追加进 `dsh.profile.bundles`，激活本包的 `cordis.patch.yml`（插入裸包名 `dsh-plugin-ai-polish` 的注册行）。
- **安装 / 升级后必须重启 web profile**：浏览器半的 bundle 由宿主在启动图里提供，`dsh plugin add` 不会热替换它；重启后三个 Web 入口（输入区按钮、对比面板、设置分节）才会出现。
- 本包**不要求**与其他插件同装：不贡献 `workspace-config.section`，也不依赖四包矩阵（见「与其他插件的关系」）。宿主半任何 profile 可单独安装；非 Web 组合下没有 Web 入口，也不报错。
- 回滚无数据迁移：本插件不落盘业务数据，设置都在 profile 配置补丁里（恢复默认即回到初始状态）。
- git 安装形态与 `insteadOf` 陷阱见仓库根 [README](../../README.md#装入-profile)。

## 构建与测试

双端自包含产物，`build.mjs`（薄入口，策略在 `@dsh-plugins/build-kit`）一次产出两个文件：`lib/index.js`（宿主 ESM，只外置 `node:*`，Schemastery 等依赖打进产物）与 `lib/client.js`（浏览器 CJS bundle 包进 `window.__ModuleLoader__.load` 壳，`react` 等由浏览器壳的 loader 提供，CSS modules 编译为运行时注入）。

```bash
cd /home/xuqinqin/develop/person/dsh-plugins/plugins/ai-polish   # 本包是 dsh-plugins workspace 成员
pnpm install          # 仓库根一次装齐 workspace 依赖
pnpm lint             # oxlint（唯一基准在仓库根 .oxlintrc.json）
pnpm typecheck        # tsc -p tsconfig.host.json --pretty false && tsc -p tsconfig.client.json --pretty false
pnpm build            # node build.mjs → lib/index.js + lib/client.js
pnpm test             # vitest run（产物断言需先 build）
pnpm verify:all       # lint + typecheck + build + test
pnpm dsh:check        # 仓库级聚合门禁（基线 / 结构不变式 / 产物契约）
```

测试分两个程序：宿主侧 8 个测试文件（node 环境）与浏览器侧 7 个测试文件（jsdom 环境），合计 15 个测试文件；同一份用例只进一个程序，按宿主 / 浏览器归属逐条列出。`lib/` 随仓库提交（release 时递归重建保证新鲜），`node_modules/` 不入库。

## 双端结构

本包为**双端**形态：宿主半（`src/index.ts` + `src/host/`）与浏览器半（`src/client/`）分目录实现；两端共享的唯一纯数据契约在 `src/contract.ts`（不含 `node:*` / `@deepseek-ai/*` 依赖，两端各内联一份）。`package.json` 的 `dsh.client.platform: web` 与 `exports["./client"]` 让浏览器半进启动图；`cordis.patch.yml` 必须保留**裸包名** `dsh-plugin-ai-polish` 的 insert 行——去掉它 = 浏览器半静默消失、宿主半照常工作。

### 座位与入口（三个槽位）

浏览器半入口 `src/client/index.ts`（`inject = ['slots', 'locale']`）先注册双语文案（`NS = 'aiPolish'`，zh canonical + en），再注册三个座位；三处 `slots.inject` + `slots.register` 各自 `try/catch`，一个座位缺席或注册被拒只丢该入口、不牵连另外两个。`connection` 与 `configForms` 不进 `inject` 硬依赖，也不在 `apply` 期读取：分别在动作 / 渲染时经 `ctx.get()` 现取（服务晚到后自然恢复）。locale 注册、控制器清理与座位注册的清理都由 cordis effect 负责。

| 槽位 | entry id | order | 组件 | 作用 |
| --- | --- | --- | --- | --- |
| `conversation.input.right`（list / session） | `ai-polish-trigger` | 20 | `TriggerButton` | 输入区右侧「润色」触发按钮 |
| `conversation.input.dock`（list / session，owner `InputZone`） | `ai-polish-panel` | 30 | `ComparePanel` | 输入区下方原文 / 结果对比面板（流式布局，不用浮层） |
| `settings.section`（list / root，owner `{ close }`） | `ai-polish` | 70 | `SettingsSection` | Web 设置页「AI 润色」分节（7 项设置） |

**触发门禁**：`enabled === false` 时按钮不渲染；以下情形按钮 `aria-disabled` 并在 `title` 显示本地化原因——配置未就绪（fail-closed）、本会话润色进行中、草稿为空或仅空白、草稿长度超过 `inputCharLimit`。含引用胶囊或已认领命令的草稿**保持可点击**（风险在采纳前警告，见下）。点击以当前草稿文本与 `draftRev` 发起请求。

### 宿主半与 RPC 通道

宿主半入口 `src/index.ts` 导出 `name = 'ai-polish'`、`inject = ['llm']`、`Config`（7 个 volatile 字段的原生 Schemastery 图）与 `apply`。`apply` 经 `ctx.inject(['connection', 'webServer'], …)` **软挂载** Connection RPC 通道 `/ai-polish`（两个服务不齐时回调不运行；`connection` 解析为空只 warn 一条、插件照常加载），fiber 卸载时释放通道。

润色是一次无状态调用：每次请求现读 7 项配置快照 → `ctx.llm.prepareCall(...)` → 单条 user 消息 + 系统提示词流式调用 → 收集完整文本后**一元返回** `{ text, provider, model }`（无工具、无历史、不写会话日志；诊断信息不输出草稿原文）。60 秒超时与取消经同一 `AbortSignal` 贯通到 LLM 调用；输出长度在流式收集期间实时校验。

浏览器半经 `connection.rpc.call('/ai-polish', endpoint, payload, signal?)` 调用三个端点：

| 端点 | 请求载荷 | 成功响应 | 说明 |
| --- | --- | --- | --- |
| `list-routes` | `{}`（固定空对象） | `RouteList`：`{ routes: RouteOption[], defaultSelection: { provider, model } \| null }` | 列出可选路由（provider × model）与当前默认选择；单个 provider 的目录查询失败只跳过该 provider |
| `resolve-efforts` | `{ provider, model }` | `EffortsResult`：`{ efforts: EffortOption[], defaultEffort? }` | 解析该模型的思考强度档位；模型不支持思考或元数据不可用时降级为空数组 |
| `polish` | `{ text }` | `PolishResult`：`{ text, provider, model }` | 一元润色；`provider` / `model` 是本次实际使用的路由，对比面板元信息条据实显示 |

失败统一为 `{ ok: false, error: { code, message, details: {} } }`。宿主侧稳定失败码共 11 个：`bad-request`（载荷 / 端点不合契约）、`disabled`、`empty`、`too-long`、`no-route`、`timeout`、`cancelled`、`output-too-long`、`empty-output`、`llm-failed`、`internal`；浏览器半另产生传输 / 形状类 `unavailable`、`bad-response`（未知码回退通用失败文案）。请求与响应在两端都用 `src/contract.ts` 的手写 parser 校验；业务门禁（`disabled` / `empty` / `too-long` / `no-route`）由宿主在 `polish` 端点执行，直接调 RPC 也不能绕过。

### 防覆盖规则（采纳语义与引用 / 命令降级）

- **不自动写回**：结果到达只进入对比面板；只有用户显式点击「采纳」才调用输入区的 `inputActions.setDraft(result)` 整段替换草稿（`setDraft` 由壳的发布机制自动持久化，本插件不直接调 `persistDraft`，不触碰 DOM / 编辑器）。
- **采纳前双校验**：面板按当前输入快照核对 `draftRev` 与原文——请求期间草稿被编辑或替换，结果即判 **stale**：显示过期提示并禁用「采纳」（采纳函数里再守一道，程序化点击也不会写回），绝不覆盖用户新输入。
- **失败保原文**：任何失败（宿主 11 个失败码 + 浏览器 `unavailable` / `bad-response`）只进入 error 态显示本地化文案，可「关闭」或「重试」（以当前草稿重新发起、宿主重新校验门禁）；绝不调用 `setDraft`，原草稿保持原样。输出超限也是整体失败，不返回半截结果。
- **含引用 / 命令认领的草稿（R2）**：触发按钮保持可用；结果就绪时按当前输入的 `occurrences` 与 `phase` 判断风险——含 N 个引用胶囊提示「采纳后将移除 N 个引用」，`phase !== 'plain'`（已认领命令）提示命令认领将失效。有风险时首次「采纳」只进入二次确认（取消 / 采纳），确认后才 `setDraft` 一次；`setDraft` 是纯文本整段替换，引用胶囊与命令认领随之**降级为纯文本**。确认键含会话、请求、草稿版本、`phase` 与引用数，任一变化自动退出确认态。
- **会话清理**：面板卸载 / 切换会话时释放该会话状态并 abort 在途请求；插件卸载释放控制器与通道。

### 设置分节行为

`SettingsSection` 订阅 `ConfigForm` 快照并渲染 7 个控件：启用开关、provider / model 两级下拉（路由懒加载；provider 变更经 `form.mutate` 把 provider 与 model 原子写入，切换 provider 时 model 清零回「跟随默认」）、思考强度下拉（档位懒加载，空选项 = 最轻档 / 模型默认）、提示词多行文本（含内置提示词预览，失焦提交）、输入 / 输出字符上限数字输入（本地草稿，失焦或回车时校验整数 ≥ 1 再写，非法值保留输入并提示）。`status` 非 ready 时显示对应状态空态；`writable === false` 时全部控件禁用并提示只读；写入返回 false 或 reject 时显示保存失败文案、不做乐观更新。

## 结构

本目录由 `pnpm gen:plugin ai-polish --kind dual` 生成（模板素材见 [`templates/default/`](../../templates/default/README.md)），件套对齐七个软插件的终态：

- 薄 `build.mjs`：构建策略全部在 `@dsh-plugins/build-kit`，本包只声明不可推导的旋钮（`cssClassPrefix`）；
- `tsconfig.host.json` / `tsconfig.client.json`：只 `extends` 根基准 `../../tsconfig.plugin.base.json`，`include` 声明差异；
- devDependencies 全部 `catalog:` / `catalog:dsh` / `workspace:*`，DSH 基线由 `scripts/dsh-baseline.mjs` 派生；
- `cordis.patch.yml`：裸包名 insert 行（bundle 注册锚点）。

```text
src/index.ts                   宿主半入口：name / inject=['llm'] / Config / apply
src/config.ts                  7 个 volatile 字段的原生 Schemastery Config 与默认值
src/contract.ts                两端共享纯数据契约：常量、端点、槽位、配置键、失败码、parser
src/host/prompt.ts             系统提示词回退与单条 user 消息构造
src/host/routes.ts             路由列表 / 思考档位解析 / 润色路由优先级
src/host/polish.ts             润色编排：超时、取消、输出上限、失败码映射
src/host/rpc.ts                /ai-polish 三端点分派与失败信封
src/host/connection.ts         Connection 注册上下文视图（traceable 解析）
src/host/ports.ts              端口类型与 PolishFailure
src/client/index.ts            浏览器半入口：locale / 控制器 / 三座位软注册
src/client/api.ts              RPC 客户端封装（三方法、parser 校验、信号透传）
src/client/store.ts            会话级润色状态控制器（idle/loading/ready/error）
src/client/TriggerButton.tsx   触发按钮组件 + trigger.module.css
src/client/ComparePanel.tsx    对比面板组件 + compare.module.css
src/client/SettingsSection.tsx 设置分节组件 + settings.module.css
src/client/locales.ts          双语字典（NS aiPolish，zh canonical + en）
src/client/form.ts             设置表单结构类型（ConfigFormLike）
test/                          15 个测试文件（宿主 node / 浏览器 jsdom）+ stubs/
build.mjs                      薄构建入口（策略在 @dsh-plugins/build-kit）
cordis.patch.yml               bundle 注册行（裸包名 insert）
tsconfig.host.json             宿主工程（只 extends 根基准）
tsconfig.client.json           浏览器工程（只 extends 根基准）
tsconfig.json                  solution 文件（两个工程的汇总，IDE 用）
vitest.config.ts               测试配置（defineWebTestConfig 薄声明，node 环境）
package.json                   清单：dsh.bundle.patch / dsh.client / 脚本 / catalog 依赖
README.md                      本文件
```

## 与其他插件的关系

- **不属于四包矩阵**：统一「工作区配置」入口由 `dsh-plugin-workspace-config`（holder）与 `dsh-plugin-multi-root-workspace` / `dsh-plugin-session-tool-toggle` / `dsh-plugin-web-ux`（分节贡献方）四包组成；本插件不贡献 `workspace-config.section`、不依赖 holder，也不受四包同装约束——单独安装即可用。
- 与其它插件没有硬依赖或软依赖；唯一外部要求是宿主 `llm` 服务（`inject = ['llm']`）与 Web 组合的 `slots` / `locale` 服务。
- 设计上接替已拒载的 `dsh-better-input` 的输入润色能力，但两者不共存、不互相依赖；移除 better-input 是 profile 侧的独立清理动作。
- 复用同一 profile 已配置的 provider / model 路由（未配置时跟随默认模型选择），不需要额外凭证。

## 非目标

- 不做语音输入、文件 / 图片输入、OCR、模板等 `dsh-better-input` 的其余功能面。
- 不做保留引用胶囊 / 命令认领的润色写回（当前公开 API 没有「全选并保留胶囊重写」的原子替换；含引用 / 命令认领的草稿采纳后降级为纯文本）。
- 不自动写回，也不做增量流式渲染（宿主收完整流后一元返回，只在 `stop` / 流结束后交付结果）。
- 不改 DSH 官方包（不做上游 patch）、不进入四包矩阵、不改 DSH 基线。
- 不做第 8 个设置项（超时 60 秒是宿主常量）；不做多轮对话或工具调用上下文。
- 不提供斜杠命令或独立面板入口（入口只有输入区触发按钮、对比面板与设置分节）。

验证证据：[真机冒烟记录](artifacts/ai-polish-smoke.md)——结论：通过（12 项实测 10 PASS + 2 PARTIAL 由单测层覆盖，冒烟后 7 项设置已恢复默认）

## 许可

Apache-2.0（与 `package.json` 的 `license` 字段一致）。
