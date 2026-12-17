# dsh-ai-polish Specification

## Purpose

输入框草稿的 AI 润色能力：触发、一次性 LLM 改写、原文/结果对比与显式采纳、防覆盖保护、7 项 volatile 设置，以及「安装新插件并移除已拒载的 dsh-better-input」的 profile 闭环。

## Requirements

### Requirement: 输入区润色触发

Web 输入区 SHALL 提供润色触发按钮（`conversation.input.right` 座位），点击后以当前草稿文本与草稿版本号发起润色。禁用规则：草稿为空、润色进行中、草稿长度超过配置的输入上限时按钮 MUST 禁用并以提示说明原因；设置项「启用润色」关闭时按钮 MUST 隐藏。草稿含引用胶囊或已认领命令时按钮保持可用（采纳前另有警告，见「对比与显式采纳」）。

#### Scenario: 常态可点击

- **WHEN** 草稿为非空纯文本且无进行中的润色请求
- **THEN** 触发按钮可点击，点击后发起以当前草稿与草稿版本号为输入的润色请求

#### Scenario: 空草稿禁用

- **WHEN** 草稿为空或仅空白
- **THEN** 触发按钮禁用，悬停提示说明「草稿为空」

#### Scenario: 请求进行中禁用

- **WHEN** 该会话存在进行中的润色请求
- **THEN** 触发按钮禁用，悬停提示说明「润色进行中」

#### Scenario: 启用开关关闭

- **WHEN** 设置项「启用润色」为关闭
- **THEN** 触发按钮不渲染

#### Scenario: 草稿含引用胶囊

- **WHEN** 草稿包含 `@file` 引用胶囊或已认领命令
- **THEN** 触发按钮保持可点击（采纳环节负责警告与降级提示）

### Requirement: 一次性无状态 LLM 改写

润色 SHALL 由宿主半通过已配置的 LLM 路由完成一次无状态调用：单条用户消息、无对话历史、无工具、不创建 Agent 轮次、不把草稿文本写入会话日志。润色请求 SHALL 受超时（宿主常量 60 秒）约束并支持取消；诊断信息（含日志）MUST NOT 输出草稿原文。

#### Scenario: 单次调用完成润色

- **WHEN** 润色请求发起且 LLM 路由可用
- **THEN** 宿主半以系统提示词加单条用户消息完成一次流式调用并收集完整结果返回

#### Scenario: 请求超时

- **WHEN** 润色请求超过 60 秒未完成
- **THEN** 请求以超时失败码终止，草稿保持原样

#### Scenario: 用户取消

- **WHEN** 用户在结果返回前取消
- **THEN** 请求以取消失败码终止，不写回任何内容

### Requirement: 路由选择与透明

润色所用 provider/model SHALL 按以下优先级解析：配置的 provider 与 model 成对非空 → dsh 默认模型选择 → 无可用路由时报 `no-route` 失败。润色结果 SHALL 携带实际使用的 provider 与 model，对比面板 SHALL 显示本次润色的实际路由，用户 MUST 能得知草稿被发往哪个模型。

#### Scenario: 配置了路由

- **WHEN** 设置中 provider 与 model 均非空
- **THEN** 润色使用该路由，面板显示该 provider/model

#### Scenario: 未配置路由

- **WHEN** 设置中 provider 或 model 为空（或仅其一非空）
- **THEN** 润色使用 dsh 默认模型选择，面板显示实际路由

#### Scenario: 无可用路由

- **WHEN** 既无配置路由也无默认模型选择
- **THEN** 请求以 `no-route` 失败码终止并提示，草稿保持原样

### Requirement: 对比与显式采纳

润色完成后，输入区下方 SHALL 展示原文与润色结果的对照面板（原文次级视觉、结果主视觉），并提供「采纳」与「放弃」操作。采纳 SHALL 显式执行：校验草稿版本号与原文一致后才以润色结果替换草稿；替换后草稿按输入区既有机制自动持久化。草稿含引用胶囊或已认领命令时，采纳前 SHALL 警告「采纳后将移除 N 个引用/命令认领将失效」，采纳后引用胶囊与命令认领降级为纯文本字样。

#### Scenario: 采纳纯文本草稿

- **WHEN** 润色完成且草稿自发起后未变化，用户点击采纳
- **THEN** 草稿被替换为润色结果，面板关闭

#### Scenario: 采纳含引用草稿

- **WHEN** 草稿含 2 个引用胶囊，润色完成后用户点击采纳
- **THEN** 采纳前显示「采纳后将移除 2 个引用」警告；确认采纳后草稿替换为润色结果，引用胶囊降级为纯文本字样

#### Scenario: 放弃

- **WHEN** 用户点击放弃
- **THEN** 面板关闭，草稿保持原样

### Requirement: 防覆盖保护

润色结果 MUST NOT 自动写回草稿。润色请求期间草稿被编辑时，结果 SHALL 标记为过期：采纳操作停用并显示过期提示，用户重新发起润色才能获得基于新草稿的结果。

#### Scenario: 请求期间编辑草稿

- **WHEN** 润色请求进行中用户编辑了草稿
- **THEN** 结果返回后面板显示过期提示，采纳按钮禁用，草稿保持用户编辑后的内容

#### Scenario: 结果与草稿一致才可采纳

- **WHEN** 结果返回时草稿版本号或内容与发起时不一致
- **THEN** 采纳操作不可用，直至用户重新发起润色

### Requirement: 上限与失败语义

输入超限（超过配置的输入字符上限）MUST 在发起前拒绝；输出超限（结果超过配置的输出字符上限）MUST 中止收集并整体失败，MUST NOT 截断残缺结果交予采纳。所有失败 SHALL 以稳定失败码返回并显示对应的本地化文案，任何失败路径下草稿 MUST 保持原样。

#### Scenario: 输入超限

- **WHEN** 草稿长度超过输入字符上限
- **THEN** 触发按钮禁用并提示，不发起请求

#### Scenario: 输出超限

- **WHEN** 润色结果收集超过输出字符上限
- **THEN** 请求以 `output-too-long` 失败码终止，不提供部分结果

#### Scenario: 失败保留原文

- **WHEN** 润色以任一失败码终止（超时/无路由/模型失败等）
- **THEN** 面板显示失败文案，草稿保持原样

### Requirement: 润色设置

插件 SHALL 提供以下 7 项 volatile 配置，经设置页「AI 润色」分节读写，更改即时生效（不重启插件）：启用润色（布尔，默认开）、提供商（空 = 跟随默认模型）、模型（空 = 跟随默认模型）、润色提示词（空 = 使用内置提示词）、思考强度（空 = 模型最轻档或适配器默认）、输入字符上限（默认 12000）、输出字符上限（默认 24000）。设置分节 SHALL 懒加载可用路由与思考档位选项；不可写或不可用时显示对应状态并禁用控件。

#### Scenario: 更改模型即时生效

- **WHEN** 用户在设置分节选择另一 provider/model 并保存
- **THEN** 下一次润色使用新路由，无需重启

#### Scenario: 自定义提示词

- **WHEN** 用户填写自定义润色提示词并保存
- **THEN** 后续润色以该提示词为系统提示；清空后恢复内置提示词

#### Scenario: 设置不可写

- **WHEN** 设置表单不可写（只读）
- **THEN** 分节全部控件禁用并显示只读状态

### Requirement: profile 闭环

发布 `<发布版本>` tag（`v` 前缀加根仓 `package.json#version` 单源派生）后，web profile SHALL 以该 tag 安装 `dsh-plugin-ai-polish`（`github:exponentxqq/dsh-plugins#<发布 tag>&path:plugins/ai-polish`），并移除 `dsh-better-input`（依赖、bundle 声明与 dotfiles profile 补丁中的孤儿配置行一并清理）。移除后 profile MUST 不再出现 dsh-better-input 的不兼容警告；`pnpm.overrides` 与 `patchedDependencies` MUST 保持不变。dotfiles 侧的 profile 变更与既有未提交升级改动分开提交。

#### Scenario: 按新 tag 安装

- **WHEN** 根仓发布 `<发布版本>` tag 并执行按 tag 安装
- **THEN** profile 依赖含 `dsh-plugin-ai-polish` 的 `#<发布 tag>` 安装 spec，`--dump-config` 退出码 0

#### Scenario: 移除 better-input

- **WHEN** 执行移除并清理孤儿配置行
- **THEN** profile 的依赖、bundle 声明与锁文件均无 `dsh-better-input` 条目，启动不再打印其不兼容警告

#### Scenario: 保留 pnpm 保留字段

- **WHEN** 安装与移除操作完成
- **THEN** profile `package.json` 的 `pnpm.overrides` 与 `patchedDependencies` 与操作前一致
