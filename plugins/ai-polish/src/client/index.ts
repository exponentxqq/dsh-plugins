/**
 * dsh-plugin-ai-polish 的浏览器半装配入口（`exports "./client"`）。
 *
 * 三个座位 entry 共用同一个会话级润色控制器（code-design ③3.4）：
 *
 * | 座位 | entry id | order | 组件 |
 * | --- | --- | --- | --- |
 * | `conversation.input.right` | `ai-polish-trigger` | 20 | TriggerButton |
 * | `conversation.input.dock` | `ai-polish-panel` | 30 | ComparePanel |
 * | `settings.section` | `ai-polish` | 70 | SettingsSection |
 *
 * 装配顺序：
 *
 * 1. 文案字典先注册（entry 声明 `locale: NS`，渲染时缺字典会 fail loud），挂在
 *    `ctx.effect` 上、插件卸载即摘；
 * 2. 构造控制器并挂 `ctx.effect` 清理（卸载即 `controller.dispose()`）；
 * 3. 三处 `slots.inject` + `slots.register` 软注册，各自 try/catch：一个槽位缺席或拒绝
 *    只丢该入口，不连累另外两个，也不让 `apply` 抛出。`settings.section` 是设置对话框
 *    左侧导航的列表项，注册元数据必须带 `label`（thunk，经 `ctx.locale.bind(NS)` 现取
 *    `settings.section.label`）；`conversation.input.right` / `conversation.input.dock`
 *    的 owner 直接 `renderSlot` 渲染组件、不消费 `label`，因此不传。
 *
 * 软依赖纪律：`connection` 与 `configForms` **不进** `inject` 硬依赖，也不在 `apply` 期
 * 读取；二者分别在动作 / 渲染时经 `ctx.get()` 现取（web-ux `src/index.ts:75,132-168`、
 * session-tool-toggle `src/client/index.ts:96` 先例）。注册级注入面传入的 `resolveForm` /
 * `resolveClient` 都是「每次调用现取」的函数，服务晚于 `apply` 就绪后自然恢复。
 *
 * @module dsh-plugin-ai-polish/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// 类型专用 import：拉 renderer 的 `ctx.slots`、conversation 的座位声明、locale 的
// `ctx.locale` 与 connection 的 handle 类型；运行时零产物。
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import { ENTRY_ID, SLOT_IDS, SLOT_ORDERS } from '../contract.ts'
import { createPolishClient, type PolishClient } from './api.ts'
import { ComparePanel, type ComparePanelInjected } from './ComparePanel.tsx'
import type { AiPolishSettings, ConfigFormLike } from './form.ts'
import { NS, en, zh } from './locales.ts'
import { SettingsSection, type SettingsSectionInjected } from './SettingsSection.tsx'
import { createPolishController } from './store.ts'
import { TriggerButton, type TriggerInjected } from './TriggerButton.tsx'

/** 浏览器半必需的客户端服务：座位注册表与字典。`connection` / `configForms` 故意缺席。 */
export const inject: readonly string[] = ['slots', 'locale']

/** 诊断日志里的子系统名。 */
const LOG_LABEL = 'ai-polish'

/**
 * `configForms` 服务的最小结构面。
 *
 * R1：`@deepseek-ai/dsh-client-ui-settings`（ConfigForm 出口）不在本 workspace 的
 * catalog，浏览器半不 import 上游设置类型；这里按组件消费的 `ConfigFormLike` 结构收敛，
 * 与真实 `ConfigForms.get(entryId)` 的返回形态结构兼容。
 */
interface ConfigFormsFace {
  /** 取一个 profile entry 的设置表单（命名空间即 entry id）。 */
  get(entryId: string): ConfigFormLike<AiPolishSettings>
}

/** 三个座位 key（与组件内的 SlotMap 增补 / 上游声明同值）。 */
const TRIGGER_SLOT = 'conversation.input.right'
const PANEL_SLOT = 'conversation.input.dock'
const SETTINGS_SLOT = 'settings.section'

/**
 * 浏览器半的装配入口。
 * @param ctx - 浏览器侧根上下文。
 */
export function apply(ctx: ClientContext): void {
  // ① 字典先行：三个 entry 都声明 `locale: NS`，缺字典渲染会 fail loud。
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), `${LOG_LABEL}: dictionaries`)

  // ② 现取解析器：每次动作 / 渲染现读服务，apply 期不触碰 connection / configForms。
  const resolveForm = (): ConfigFormLike<AiPolishSettings> | undefined => {
    const configForms = ctx.get('configForms') as ConfigFormsFace | undefined
    return configForms?.get(ENTRY_ID)
  }
  const resolveClient = (): PolishClient | undefined => {
    const connection: ConnectionHandle | undefined = ctx.get('connection')
    return connection === undefined ? undefined : createPolishClient(connection)
  }

  // ③ 会话级控制器：三个入口共用同一个实例；卸载时由 cordis effect 调 dispose。
  const controller = createPolishController({ resolveClient })
  ctx.effect(() => () => { controller.dispose() }, `${LOG_LABEL}: controller`)

  // 设置分节导航行的翻译函数：label 是 thunk，每次投影读取现求值，locale 切换无需重注册。
  const t = ctx.locale.bind(NS)

  // ④ 触发按钮：conversation.input.right（list / session），id / order 取共享契约。
  ctx.slots.inject(TRIGGER_SLOT, () => {
    try {
      return ctx.slots.register(
        {
          name: TRIGGER_SLOT,
          id: SLOT_IDS.trigger,
          order: SLOT_ORDERS.trigger,
          locale: NS,
          inject: (): TriggerInjected => ({ controller, resolveForm }),
        },
        TriggerButton,
      )
    } catch (error) {
      // 座位在但拒绝了这次注册（例如同 cell 同优先级已被占用）：入口不显示，其余照常。
      ctx.logger?.warn(`${LOG_LABEL}: 触发按钮槽位注册失败，本入口不显示`, error)
      return () => {}
    }
  })

  // ⑤ 对比面板：conversation.input.dock（list / session，owner InputZone）。
  ctx.slots.inject(PANEL_SLOT, () => {
    try {
      return ctx.slots.register(
        {
          name: PANEL_SLOT,
          id: SLOT_IDS.panel,
          order: SLOT_ORDERS.panel,
          locale: NS,
          inject: (): ComparePanelInjected => ({ controller }),
        },
        ComparePanel,
      )
    } catch (error) {
      ctx.logger?.warn(`${LOG_LABEL}: 对比面板槽位注册失败，本入口不显示`, error)
      return () => {}
    }
  })

  // ⑥ 设置分节：settings.section（list / root，owner `{ close }`）。
  ctx.slots.inject(SETTINGS_SLOT, () => {
    try {
      return ctx.slots.register(
        {
          name: SETTINGS_SLOT,
          id: SLOT_IDS.settings,
          order: SLOT_ORDERS.settings,
          locale: NS,
          label: () => t('settings.section.label'),
          inject: (): SettingsSectionInjected => ({ resolveForm, resolveClient }),
        },
        SettingsSection,
      )
    } catch (error) {
      ctx.logger?.warn(`${LOG_LABEL}: 设置分节槽位注册失败，本分节不显示`, error)
      return () => {}
    }
  })
}
