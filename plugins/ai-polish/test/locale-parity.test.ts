/**
 * `aiPolish` 文案一致性（任务 3.1 的验收套件）。
 *
 * 类型层的 `satisfies Record<Key, string>` 已经挡住编译期的缺键/多键；运行时这一层改调
 * `@dsh-plugins/test-kit/locale-parity` 的纯函数，兜键集合双向相等 / 空文案 / 必读键 /
 * `{param}` 占位符 / 命名空间五类问题。
 *
 * **必读键的字面量数组与命名空间字面量留在本包**：前者是「界面真正会读哪些键」的包内
 * 事实，后者是命名空间的单点事实；函数只做无分支的夹具计算，`expect` 留在调用点。
 */
import { describe, expect, it } from 'vitest'
import { localeParityIssues } from '@dsh-plugins/test-kit/locale-parity'
import { FAILURE_CODES } from '../src/contract.ts'
import { NS, en, zh, type Key } from '../src/client/locales.ts'

/** 界面真正会读的键（字面量直写；少了哪一个由共享检查报出来）。 */
const REQUIRED_KEYS: readonly Key[] = [
  // —— 触发按钮（含空草稿 / 进行中 / 超限 / 配置未就绪禁用原因；含引用不是禁用原因——R2） ——
  'trigger.label',
  'trigger.title',
  'trigger.busy',
  'trigger.disabled.empty',
  'trigger.disabled.loading',
  'trigger.disabled.too-long',
  'trigger.disabled.config',
  // —— 对比面板（含 A4 实际路由与 R2 引用/命令警告） ——
  'panel.title',
  'panel.loading',
  'panel.stale',
  'panel.adopt',
  'panel.discard',
  'panel.cancel',
  'panel.close',
  'panel.retry',
  'panel.original',
  'panel.result',
  'panel.route',
  'panel.referenceWarning',
  'panel.commandWarning',
  // —— 失败码（11 个宿主失败码 + 2 个传输码 + fallback） ——
  'error.bad-request',
  'error.disabled',
  'error.empty',
  'error.too-long',
  'error.no-route',
  'error.timeout',
  'error.cancelled',
  'error.output-too-long',
  'error.empty-output',
  'error.llm-failed',
  'error.internal',
  'error.unavailable',
  'error.bad-response',
  'error.fallback',
  // —— 设置分节（7 个字段的标签 / 说明 / 占位与状态文案） ——
  'settings.title',
  'settings.section.label',
  'settings.description',
  'settings.followDefault',
  'settings.enabled.label',
  'settings.enabled.description',
  'settings.provider.label',
  'settings.provider.description',
  'settings.provider.placeholder',
  'settings.model.label',
  'settings.model.description',
  'settings.model.placeholder',
  'settings.reasoningEffort.label',
  'settings.reasoningEffort.description',
  'settings.reasoningEffort.placeholder',
  'settings.prompt.label',
  'settings.prompt.description',
  'settings.prompt.placeholder',
  'settings.prompt.preview',
  'settings.inputCharLimit.label',
  'settings.inputCharLimit.description',
  'settings.outputCharLimit.label',
  'settings.outputCharLimit.description',
  'settings.status.loading',
  'settings.status.unavailable',
  'settings.status.empty',
  'settings.status.readonly',
  'settings.saveFailed',
  'settings.validation.integer',
  'settings.routes.loading',
  'settings.routes.unavailable',
  'settings.routes.empty',
  'settings.efforts.loading',
  'settings.efforts.unavailable',
  'settings.efforts.empty',
]

/** 浏览器传输层额外会产生、宿主不会返回的两个失败码（外加未知码回退 `fallback`）。 */
const CLIENT_ERROR_CODES = ['unavailable', 'bad-response', 'fallback'] as const

/** 取共享检查里某一类问题（`localeParityIssues` 给每条 issue 打了稳定的 `[kind]` 前缀）。 */
function issuesOfKind(kind: 'namespace' | 'keys' | 'empty' | 'required' | 'placeholders'): string[] {
  return localeParityIssues({
    ns: NS,
    zh,
    en,
    required: REQUIRED_KEYS,
    expectedNs: 'aiPolish',
  }).filter((issue) => issue.startsWith(`[${kind}] `))
}

describe('aiPolish 文案', () => {
  it('命名空间固定为 aiPolish', () => {
    expect(NS).toBe('aiPolish')
    expect(issuesOfKind('namespace')).toEqual([])
  })

  it('localeParityIssues 整体为空（命名空间 / 键集合 / 空文案 / 必读键 / 占位符）', () => {
    expect(
      localeParityIssues({ ns: NS, zh, en, required: REQUIRED_KEYS, expectedNs: 'aiPolish' }),
    ).toEqual([])
  })

  it('zh 与 en 的键集合双向相等（两个方向的差集都为空）', () => {
    expect(issuesOfKind('keys')).toEqual([])
  })

  it('没有空文案，且值都是字符串', () => {
    expect(issuesOfKind('empty')).toEqual([])
  })

  it('同一条文案的 zh / en 占位符集合一致', () => {
    expect(issuesOfKind('placeholders')).toEqual([])
  })

  it('触发、面板、错误码与设置页会读到的键都在', () => {
    expect(issuesOfKind('required')).toEqual([])
  })

  it('11 个宿主失败码 + 2 个传输码 + fallback 都有 error.<code> 键', () => {
    expect(FAILURE_CODES).toHaveLength(11)
    for (const code of FAILURE_CODES) {
      const key = `error.${code}`
      expect(zh, `zh.${key}`).toHaveProperty(key)
      expect(en, `en.${key}`).toHaveProperty(key)
    }
    for (const code of CLIENT_ERROR_CODES) {
      const key = `error.${code}`
      expect(zh, `zh.${key}`).toHaveProperty(key)
      expect(en, `en.${key}`).toHaveProperty(key)
    }
  })

  it('A4 / R2 参数化键带有契约占位符', () => {
    for (const [locale, dict] of [['zh', zh], ['en', en]] as const) {
      expect(dict['panel.route'], `${locale}.panel.route 的 provider`).toContain('{provider}')
      expect(dict['panel.route'], `${locale}.panel.route 的 model`).toContain('{model}')
      expect(dict['panel.referenceWarning'], `${locale}.panel.referenceWarning 的 count`).toContain(
        '{count}',
      )
      expect(
        dict['trigger.disabled.too-long'],
        `${locale}.trigger.disabled.too-long 的 limit`,
      ).toContain('{limit}')
    }
  })
})
