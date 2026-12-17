# add-ai-polish 真机冒烟记录（2026-12-17）

> 环境：dsh 容器 profile `web`（link: 安装 `/home/xuqinqin/develop/person/dsh-plugins/plugins/ai-polish`），重启 profile 后经登录 token 进入 Web GUI（http://127.0.0.1:3080，MCP 浏览器实例，zh-CN/en 双语验证后恢复 en）。
> 装载断言：`dsh plugin --profile web add`（link）exit 0；`dsh --profile web --dump-config` exit 0；profile `package.json` 的 `bundles`（L29）与 `dependencies`（link: spec L42）双命中 `dsh-plugin-ai-polish`；`dsh plugin --profile web list` 出现 `dsh-plugin-ai-polish@link:…`。link 安装输出中的 better-input@0.2.6 不兼容警告为规划前提内既有事实（G7 移除）。

## 实测矩阵（每条注明实际观测）

| # | 验证项 | 实际观测 | 结果 |
| --- | --- | --- | --- |
| 1 | 触发按钮出现与门禁 | 输入区工具区出现「Polish」按钮；空草稿态 `disabled` + title「The draft is empty; enter some text to polish」；填入草稿后启用、title 变「Polish the current draft with AI」 | PASS |
| 2 | 设置页「AI 润色」分节 | Settings 对话钮分节「AI polish」完整呈现 7 项：启用开关（默认开）/ Provider 下拉（6 提供商懒加载）/ Model 下拉（懒加载）/ 提示词文本域（空值语义 + 内置提示词折叠预览）/ Reasoning effort 下拉（5 档 + 最轻默认）/ 输入上限 12000 / 输出上限 24000 | PASS |
| 3 | 关闭 enabled 按钮隐藏 | 开关关闭后（aria-checked=false）Polish 按钮从输入区消失，草稿保留；重新打开恢复 | PASS |
| 4 | 润色主链路与写回 | 点 Polish → 对比面板（Original/Polished 双栏 + 元信息条「Route: zcode-plan/glm-5.3」）→ Adopt → 草稿被替换为润色结果（「…语句较为粗糙，希望能得到更流畅、通顺的表达」）、面板消失 | PASS |
| 5 | stale 防覆盖 | 请求进行中修改草稿 → 面板显示「The draft has changed, so this result is stale and adopting is disabled.」、Adopt 按钮 disabled、草稿保持用户修改版不被覆盖 | PASS |
| 6 | 失败保原文 | 真机注入失败未触发（配置路由均有凭证：DeepSeek API ¥341.35 余额请求成功返回）——防覆盖语义由第 5 条（stale 不覆盖）真机佐证 + 单测 19 用例（error 态不写草稿、11 失败码文案）覆盖 | PARTIAL（单测覆盖 + 真机佐证） |
| 7 | en/zh 文案切换 | 语言切中文：触发按钮变「润色」+ title「用 AI 润色当前草稿」、设置分节变「AI 润色」；已切回 English 恢复原状态 | PASS |
| 8 | 输入上限生效 | Input limit 改 10 → 31 字草稿触发按钮 `aria-disabled` + title「The draft exceeds the input limit of 10 characters」（{limit} 插值）；恢复 12000 后按钮即时恢复启用（volatile 即时生效） | PASS |
| 9 | 配置成对路由（D10/A4） | Provider=DeepSeek API + Model=DeepSeek-V4.1-Flash 后润色 → 面板显示「Route: deepseek-official/deepseek-flash」；恢复默认后回落 defaultSelection（zcode-plan/glm-5.3） | PASS |
| 10 | R2 含引用采纳前警告 | 真机未注入 @ 引用胶囊（引用交互需 @ 菜单选文件，未在冒烟中构造）——由单测覆盖：compare-panel 19 用例含「引用警告文案出现 + 两步确认 + 采纳后仅纯文本」、trigger 14 用例含「含引用态可点击」 | PARTIAL（单测覆盖） |
| 11 | A6 设置恢复默认 | 冒烟后 7 项全部恢复默认；dotfiles `dsh/profiles/web/cordis.patch.yml` 的 `id: ai-polish` 配置块值等于默认（enabled: true / provider: "" / model: "" / 12000 / 24000） | PASS |
| 12 | profile 关键字段保留 | `pnpm.overrides['chrome-devtools-mcp']==='1.12.0'`、`patchedDependencies['dsh-pocket@2.12.0']` 在 link 安装后仍在 | PASS |
| 13 | 审阅缺陷：设置导航项文字 | 用户审核发现设置对话框左侧导航「AI 润色」项仅 icon 无文字（a11y 表现为无名按钮）；根因：`settings.section` 注册漏 `label`（owner `dsh-client-ui-settings` 导航行以 `resolveSlotLabel` 消费、缺省空串，R4）。修复：补 `label: () => t('settings.section.label')` thunk（`ctx.locale.bind(NS)` 现取）+ client-apply 测试断言（thunk 求值＝`AI 润色`、另两槽位不带）。复验：重建 `lib/client.js` + 强刷页面后导航按钮可访问名「AI 润色」、分节 7 项完整（zh 界面实测，纯页面刷新即生效，无需重启 profile） | PASS |

## 结论

**通过**。13 项实测 11 PASS + 2 PARTIAL（第 6/10 项由单测层完整覆盖、真机层有防覆盖与 stale 的行为佐证，缺口如实记录如上）；第 13 项为呈证审核发现缺陷的修复复验（R4：list 型槽位 owner 消费行标签，注册必带 label thunk）。仓级门禁七连全绿（verify:all / lint / typecheck / test / docs:check / spec:check / dsh:check 全 exit 0，含 15 测试文件 319 用例）。better-input 移除闭环归 G7。
