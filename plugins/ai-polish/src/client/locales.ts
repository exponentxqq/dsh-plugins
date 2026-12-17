/**
 * ai-polish 浏览器半的双语文案（NS `aiPolish`）。
 *
 * 与 web-ux / session-tool-toggle 的 locales.ts 同构：扁平 `Record<string, string>`、键不带
 * 命名空间前缀、zh 为 canonical 形状，en 用 `satisfies Record<Key, string>` 钉住——少一个键
 * 或拼错一个键都是编译错误，`test/locale-parity.test.ts` 再兜一层运行时一致。
 *
 * 模板参数用框架的 `{name}` 占位（`dsh-client-locale` 的插值实现即 `/\{(\w+)\}/g`）：
 * `panel.route` 带 `{provider}`/`{model}`（A4：面板显示实际路由），
 * `panel.referenceWarning` 带 `{count}`（R2：采纳前引用警告），
 * `trigger.disabled.too-long` 带 `{limit}`（输入上限禁用原因）。
 *
 * 本模块**不得 import 宿主模块**（`src/config.ts`、`src/host/*` 或 Schemastery）：它会被
 * 浏览器 bundle 直接打包。失败码文案与 `src/contract.ts` 的 `FAILURE_CODES` 一一对应，
 * 另加浏览器传输层的 `unavailable` / `bad-response` 与未知码回退 `fallback`；
 * 一致性由测试里的 `FAILURE_CODES` 断言守住。
 *
 * @module dsh-plugin-ai-polish/client/locales
 */

// 类型侧把目标模块拉进编译程序，末尾 `declare module` 增补才有合并目标（`import type`
// 在产物中完全擦除，不形成运行时依赖；DSH 客户端类型包不是本插件的宿主模块）。
import type {} from '@deepseek-ai/dsh-client-ui-slots'

/** 本插件独占的 locale 命名空间。 */
export const NS = 'aiPolish'

/** 中文文案（canonical 形状）。 */
export const zh = {
  // —— 触发按钮（conversation.input.right） ——
  'trigger.label': '润色',
  'trigger.title': '用 AI 润色当前草稿',
  'trigger.busy': '润色中…',
  // 禁用原因（R2 后仅这些：含引用/已认领命令的草稿保持可点击，采纳前另有警告）
  'trigger.disabled.empty': '草稿为空，请输入要润色的文本',
  'trigger.disabled.loading': '润色进行中，请等待完成或先取消',
  'trigger.disabled.too-long': '草稿超过输入字符上限（{limit} 字符）',
  'trigger.disabled.config': '配置尚未就绪，请稍后重试',

  // —— 对比面板（conversation.input.dock） ——
  'panel.title': 'AI 润色',
  'panel.loading': '正在润色草稿…',
  'panel.stale': '草稿已被修改，下面的润色结果已过期，采纳已停用。',
  'panel.adopt': '采纳',
  'panel.discard': '放弃',
  'panel.cancel': '取消',
  'panel.close': '关闭',
  'panel.retry': '重试',
  'panel.original': '原文',
  'panel.result': '润色后',
  // A4：显示本次润色实际使用的 provider/model（PolishResult 携带）。
  'panel.route': '路由：{provider}/{model}',
  // R2：草稿含引用胶囊时，采纳前显示的降级警告。
  'panel.referenceWarning': '采纳后将移除 {count} 个引用',
  // R2：草稿含已认领命令时，采纳会使其降级为纯文本。
  'panel.commandWarning': '采纳后命令认领将失效，草稿会变成纯文本。',

  // —— 失败码 → 文案（未知码回退 error.fallback） ——
  'error.bad-request': '请求不合法，宿主拒绝了本次调用。',
  'error.disabled': '润色已在设置中关闭。',
  'error.empty': '草稿为空，没有可润色的文本。',
  'error.too-long': '草稿超过配置的输入字符上限。',
  'error.no-route': '没有可用的模型路由（未配置路由，也没有默认模型）。',
  'error.timeout': '润色请求超时（60 秒），草稿保持原样。',
  'error.cancelled': '润色已取消，草稿保持原样。',
  'error.output-too-long': '润色结果超过输出字符上限，未提供部分结果，草稿保持原样。',
  'error.empty-output': '模型返回了空结果，草稿保持原样。',
  'error.llm-failed': '模型调用失败，草稿保持原样。',
  'error.internal': '宿主内部错误，润色未执行。',
  'error.unavailable': '无法连接到 dsh 主进程。',
  'error.bad-response': '宿主返回了无法识别的响应。',
  'error.fallback': '润色失败。',

  // —— 设置分节（settings.section） ——
  'settings.title': 'AI 润色',
  'settings.section.label': 'AI 润色',
  'settings.description': '输入草稿的 AI 润色设置，修改即时生效，无需重启插件。',
  'settings.followDefault': '跟随默认模型',
  'settings.enabled.label': '启用润色',
  'settings.enabled.description': '关闭后输入区不显示润色按钮',
  'settings.provider.label': '提供商',
  'settings.provider.description': '润色使用的模型路由；留空跟随默认模型',
  'settings.provider.placeholder': '跟随默认模型',
  'settings.model.label': '模型',
  'settings.model.description': '与提供商联动；跟随默认模型时使用当前默认模型',
  'settings.model.placeholder': '跟随默认模型',
  'settings.reasoningEffort.label': '思考强度',
  'settings.reasoningEffort.description': '留空表示使用模型最轻档或适配器默认',
  'settings.reasoningEffort.placeholder': '最轻档（模型默认）',
  'settings.prompt.label': '润色提示词',
  'settings.prompt.description': '自定义润色系统提示词；留空使用内置提示词',
  'settings.prompt.placeholder': '留空使用内置提示词',
  'settings.prompt.preview': '查看内置提示词',
  'settings.inputCharLimit.label': '输入字符上限',
  'settings.inputCharLimit.description': '草稿超过上限时触发按钮禁用并提示',
  'settings.outputCharLimit.label': '输出字符上限',
  'settings.outputCharLimit.description': '润色结果超出时整体失败，草稿保留原文',
  'settings.status.loading': '正在加载设置…',
  'settings.status.unavailable': '设置服务不可用，无法读取或修改配置。',
  'settings.status.empty': '没有可显示的设置项。',
  'settings.status.readonly': '当前设置只读，无法修改。',
  'settings.saveFailed': '保存失败，修改未生效。',
  'settings.validation.integer': '请输入不小于 1 的整数。',
  'settings.routes.loading': '正在加载路由…',
  'settings.routes.unavailable': '路由列表不可用。',
  'settings.routes.empty': '没有可用的路由。',
  'settings.efforts.loading': '正在加载思考强度档位…',
  'settings.efforts.unavailable': '思考强度档位不可用。',
  'settings.efforts.empty': '该模型没有可用的思考强度档位。',
} satisfies Record<string, string>

/** canonical 键集合。 */
export type Key = keyof typeof zh

/** 英文文案，钉在中文键集合上。 */
export const en = {
  'trigger.label': 'Polish',
  'trigger.title': 'Polish the current draft with AI',
  'trigger.busy': 'Polishing…',
  'trigger.disabled.empty': 'The draft is empty; enter some text to polish',
  'trigger.disabled.loading': 'Polishing is in progress; wait for it or cancel first',
  'trigger.disabled.too-long': 'The draft exceeds the input limit of {limit} characters',
  'trigger.disabled.config': 'Configuration is not ready yet; try again shortly',

  'panel.title': 'AI polish',
  'panel.loading': 'Polishing draft…',
  'panel.stale': 'The draft has changed, so this result is stale and adopting is disabled.',
  'panel.adopt': 'Adopt',
  'panel.discard': 'Discard',
  'panel.cancel': 'Cancel',
  'panel.close': 'Close',
  'panel.retry': 'Retry',
  'panel.original': 'Original',
  'panel.result': 'Polished',
  'panel.route': 'Route: {provider}/{model}',
  'panel.referenceWarning': 'Adopting will remove {count} reference(s)',
  'panel.commandWarning':
    'Adopting will break command claiming and turn the draft into plain text.',

  'error.bad-request': 'The host rejected the request as malformed.',
  'error.disabled': 'Polishing is disabled in the settings.',
  'error.empty': 'The draft is empty; there is nothing to polish.',
  'error.too-long': 'The draft exceeds the configured input character limit.',
  'error.no-route': 'No model route is available (none configured and no default model).',
  'error.timeout': 'Polishing timed out after 60 seconds; the draft is unchanged.',
  'error.cancelled': 'Polishing was cancelled; the draft is unchanged.',
  'error.output-too-long':
    'The result exceeds the output character limit; no partial result was returned and the draft is unchanged.',
  'error.empty-output': 'The model returned an empty result; the draft is unchanged.',
  'error.llm-failed': 'The model call failed; the draft is unchanged.',
  'error.internal': 'The host hit an internal error; nothing was polished.',
  'error.unavailable': 'Could not reach the dsh host process.',
  'error.bad-response': 'The host answered with an unrecognized response.',
  'error.fallback': 'Polishing failed.',

  'settings.title': 'AI polish',
  'settings.section.label': 'AI polish',
  'settings.description':
    'Settings for AI polishing of the input draft; changes take effect immediately without restarting the plugin.',
  'settings.followDefault': 'Follow default model',
  'settings.enabled.label': 'Enable polishing',
  'settings.enabled.description': 'When off, the polish button is hidden from the input area',
  'settings.provider.label': 'Provider',
  'settings.provider.description':
    'Model route used for polishing; leave empty to follow the default model',
  'settings.provider.placeholder': 'Follow default model',
  'settings.model.label': 'Model',
  'settings.model.description':
    'Follows the provider; when following the default model, the current default model is used',
  'settings.model.placeholder': 'Follow default model',
  'settings.reasoningEffort.label': 'Reasoning effort',
  'settings.reasoningEffort.description':
    'Leave empty to use the lightest level or the adapter default',
  'settings.reasoningEffort.placeholder': 'Lightest level (model default)',
  'settings.prompt.label': 'Polish prompt',
  'settings.prompt.description':
    'Custom system prompt for polishing; leave empty to use the built-in prompt',
  'settings.prompt.placeholder': 'Leave empty to use the built-in prompt',
  'settings.prompt.preview': 'Show built-in prompt',
  'settings.inputCharLimit.label': 'Input character limit',
  'settings.inputCharLimit.description':
    'When the draft exceeds this limit, the trigger button is disabled with a hint',
  'settings.outputCharLimit.label': 'Output character limit',
  'settings.outputCharLimit.description':
    'When the result exceeds this limit, the whole request fails and the draft is kept',
  'settings.status.loading': 'Loading settings…',
  'settings.status.unavailable':
    'Settings are unavailable; configuration cannot be read or changed.',
  'settings.status.empty': 'There are no settings to display.',
  'settings.status.readonly': 'These settings are read-only and cannot be changed.',
  'settings.saveFailed': 'Saving failed; the change did not take effect.',
  'settings.validation.integer': 'Enter an integer of at least 1.',
  'settings.routes.loading': 'Loading routes…',
  'settings.routes.unavailable': 'The route list is unavailable.',
  'settings.routes.empty': 'There are no available routes.',
  'settings.efforts.loading': 'Loading reasoning efforts…',
  'settings.efforts.unavailable': 'Reasoning efforts are unavailable.',
  'settings.efforts.empty': 'This model has no reasoning effort options.',
} satisfies Record<Key, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** 本插件 Web 界面文案（触发按钮、对比面板与设置分节）。 */
    aiPolish: Key
  }
}
