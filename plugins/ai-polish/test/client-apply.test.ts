/**
 * 浏览器入口装配测试（`src/client/index.ts#apply`，任务 3.7 / code-design ③3.4）。
 *
 * 组件行为由触发按钮 / 对比面板 / 设置分节三个套件覆盖；这里只钉装配契约：
 *
 * - `inject` 只有 `slots` / `locale`，`connection` / `configForms` 都不在硬依赖里；
 * - 字典注册先于三处槽位注册（挂在 `ctx.effect` 上，卸载可摘）；
 * - 三处 `slots.inject` + `register` 的 slot / id / order / locale / 组件一一对应，
 *   id / order 取自 `SLOT_IDS` / `SLOT_ORDERS`；
 * - `settings.section` 注册元数据带 `label` thunk（设置导航行文案来自
 *   `settings.section.label`，随 locale 切换无需重注册）；`conversation.input.right` /
 *   `conversation.input.dock` 的 owner 直接渲染组件、不消费 `label`，故不带；
 * - 单槽位 `register` 抛错只 warn、不连累另外两个，也不让 `apply` 抛出；
 * - 控制器由 `ctx.effect` 清理，卸载 cleanup 调 `controller.dispose()`；
 * - `connection` 在 apply 期零读取，只在动作回调（`resolveClient`）里现取；
 *   `configForms` 同理，只在渲染期经 `resolveForm` 现取。
 *
 * 不渲染组件，因此是普通 node 环境（与 web-ux `test/client-apply.test.ts` 同款假 ctx）。
 *
 * @module dsh-plugin-ai-polish/test/client-apply
 */

import { describe, expect, it, vi } from 'vitest'
import { ENTRY_ID, SLOT_IDS, SLOT_ORDERS } from '../src/contract.ts'
import { ComparePanel, type ComparePanelInjected } from '../src/client/ComparePanel.tsx'
import { SettingsSection, type SettingsSectionInjected } from '../src/client/SettingsSection.tsx'
import { TriggerButton, type TriggerInjected } from '../src/client/TriggerButton.tsx'
import { apply, inject } from '../src/client/index.ts'
import { NS, en, zh } from '../src/client/locales.ts'

const TRIGGER_SLOT = 'conversation.input.right'
const PANEL_SLOT = 'conversation.input.dock'
const SETTINGS_SLOT = 'settings.section'
const ALL_SLOTS = [TRIGGER_SLOT, PANEL_SLOT, SETTINGS_SLOT] as const

/** 一次 `slots.register` 的实参（组件本身也记下，用来钉住座位与组件的对应关系）。 */
interface Registration {
  readonly name: string
  readonly id?: string
  readonly order?: number
  readonly locale?: string
  readonly label?: unknown
  readonly inject?: () => unknown
  readonly component?: unknown
}

/** 假 ctx 的开关（默认：三个座位都已声明、注册一律成功）。 */
interface FakeOptions {
  /** 本次壳里已声明的座位（缺省为三个全声明）。 */
  readonly declaredSeats?: readonly string[]
  /** 只有这个座位的 `register` 抛错（验证槽位互相独立）。 */
  readonly rejectSeat?: string
  /** 所有 `register` 一律抛错。 */
  readonly rejectRegister?: boolean
}

/**
 * 造一个最小的 client context：够 `apply` 走完装配，并记下每一次可观测的调用。
 * @param options - 座位声明面与注册失败开关。
 * @returns 假 ctx 与全部观测面。
 */
function fakeClient(options: FakeOptions = {}) {
  const declaredSeats = new Set<string>(options.declaredSeats ?? ALL_SLOTS)
  const log: string[] = []
  const localeCalls: Array<{ ns: string; dicts: Record<string, unknown> }> = []
  /** 每次 `locale.bind` 的命名空间（settings 分节 label thunk 的翻译来源）。 */
  const bindCalls: string[] = []
  const injectCalls: string[] = []
  const registrations: Registration[] = []
  /** 座位未声明时登记等待的 `slots.inject` 回调（真实 SlotRegistry 的补跑语义）。 */
  const pending = new Map<string, Array<() => unknown>>()
  const warnings: unknown[][] = []
  /** `ctx.effect` 收集到的清理回调（按注册顺序：字典、控制器）。 */
  const effects: Array<{ label: string; dispose: () => unknown }> = []
  /** `ctx.get` 能读到的服务（初始为空，用例可随后 provide）。 */
  const services: Record<string, unknown> = {}
  /** 每次 `ctx.get` 的服务名（用来断言 apply 期零读取 connection / configForms）。 */
  const serviceReads: string[] = []

  const ctx = {
    effect: (callback: () => unknown, label = '') => {
      log.push(`effect:${label}`)
      const dispose = callback()
      if (typeof dispose === 'function') effects.push({ label, dispose: dispose as () => unknown })
      return () => {}
    },
    locale: {
      register: (ns: string, dicts: Record<string, unknown>) => {
        log.push(`locale:${ns}`)
        localeCalls.push({ ns, dicts })
        return () => {}
      },
      // label thunk 的翻译函数：绑定一次、每次读取按当前语言表求值。
      bind: (ns: string) => {
        log.push(`locale.bind:${ns}`)
        bindCalls.push(ns)
        return (key: string) => (zh as Record<string, string>)[key] ?? key
      },
    },
    slots: {
      inject: (key: string, callback: () => unknown) => {
        log.push(`slots.inject:${key}`)
        injectCalls.push(key)
        if (declaredSeats.has(key)) {
          callback()
        } else {
          // 座位尚未声明：只登记等待，声明出现后由框架补跑。
          const waiting = pending.get(key) ?? []
          waiting.push(callback)
          pending.set(key, waiting)
        }
        return () => {}
      },
      register: (rawOptions: Registration, component?: unknown) => {
        log.push(`register:${rawOptions.name}`)
        if (options.rejectRegister === true || rawOptions.name === options.rejectSeat) {
          throw new Error(`座位拒绝了这个 entry：${rawOptions.name}`)
        }
        registrations.push({ ...rawOptions, component })
        return () => {}
      },
    },
    logger: {
      warn: (...args: unknown[]) => warnings.push(args),
    },
    get: (serviceName: string) => {
      serviceReads.push(serviceName)
      return services[serviceName]
    },
  }

  /** 按座位名取注册项。 */
  const registrationOf = (seatName: string): Registration => {
    const found = registrations.find((entry) => entry.name === seatName)
    if (found === undefined) throw new Error(`missing registration: ${seatName}`)
    return found
  }

  return {
    ctx: ctx as never,
    log,
    localeCalls,
    bindCalls,
    injectCalls,
    registrations,
    warnings,
    effects,
    serviceReads,
    registrationOf,
    /** 调一次该座位的 inject 工厂（与真实渲染期每次取注入面同语义）。 */
    injectOf(seatName: string): Record<string, unknown> {
      return (registrationOf(seatName).inject?.() ?? {}) as Record<string, unknown>
    },
    /** 模拟服务在 `apply` 之后才 provide（真实 web 壳的 connection / configForms 即如此）。 */
    provide(next: Record<string, unknown>): void {
      Object.assign(services, next)
    },
    /** 该座位还在等待声明的回调数（「只贡献方」格的观测面）。 */
    pendingCount(seatName: string): number {
      return pending.get(seatName)?.length ?? 0
    },
    /** 后装 holder：声明座位并同步补跑待命回调。 */
    declareSeat(seatName: string): void {
      declaredSeats.add(seatName)
      const waiting = pending.get(seatName) ?? []
      pending.delete(seatName)
      for (const callback of waiting) callback()
    },
  }
}

/** 一个够用的 connection 假实现：`resolveClient` 只把它交给 `createPolishClient`。 */
const CONNECTION = { rpc: { call: async () => ({ ok: true, value: {} }) } }

/** 一个够用的设置表单假实现（只需对象身份，行为由组件套件覆盖）。 */
const FORM = {
  getSnapshot: () => ({ status: 'ready' as const, value: undefined, writable: true }),
  subscribe: () => () => {},
  set: async () => true,
  mutate: async () => true,
}

describe('浏览器半的依赖与身份', () => {
  it('inject 只有 slots 与 locale，connection / configForms 都不在名单里', () => {
    expect(inject).toEqual(['slots', 'locale'])
    // 写进 inject 就会让整行插件等到服务就绪才 apply（web-ux / session-tool-toggle 纪律）。
    expect(inject).not.toContain('connection')
    expect(inject).not.toContain('configForms')
  })
})

describe('apply 的装配顺序与字典注册', () => {
  it('locale effect 先行：字典注册先于控制器清理 effect 与三处槽位注册', () => {
    const fake = fakeClient()
    apply(fake.ctx)

    expect(NS).toBe('aiPolish')
    expect(fake.localeCalls).toEqual([{ ns: NS, dicts: { zh, en } }])
    expect(fake.log).toEqual([
      'effect:ai-polish: dictionaries',
      `locale:${NS}`,
      'effect:ai-polish: controller',
      `locale.bind:${NS}`,
      `slots.inject:${TRIGGER_SLOT}`,
      `register:${TRIGGER_SLOT}`,
      `slots.inject:${PANEL_SLOT}`,
      `register:${PANEL_SLOT}`,
      `slots.inject:${SETTINGS_SLOT}`,
      `register:${SETTINGS_SLOT}`,
    ])
    // 两条 ctx.effect：字典与控制器清理；三条槽位各 inject 一次。
    expect(fake.effects).toHaveLength(2)
    expect(fake.injectCalls).toEqual([...ALL_SLOTS])
    expect(fake.bindCalls).toEqual([NS])
  })
})

describe('三处槽位注册', () => {
  it('slot / id / order / locale / 组件一一对应，id / order 取自 SLOT_IDS / SLOT_ORDERS', () => {
    const fake = fakeClient()
    apply(fake.ctx)

    expect(fake.registrations).toHaveLength(3)
    expect(fake.registrationOf(TRIGGER_SLOT)).toMatchObject({
      name: TRIGGER_SLOT,
      id: SLOT_IDS.trigger,
      order: SLOT_ORDERS.trigger,
      locale: NS,
      component: TriggerButton,
    })
    expect(fake.registrationOf(PANEL_SLOT)).toMatchObject({
      name: PANEL_SLOT,
      id: SLOT_IDS.panel,
      order: SLOT_ORDERS.panel,
      locale: NS,
      component: ComparePanel,
    })
    expect(fake.registrationOf(SETTINGS_SLOT)).toMatchObject({
      name: SETTINGS_SLOT,
      id: SLOT_IDS.settings,
      order: SLOT_ORDERS.settings,
      locale: NS,
      component: SettingsSection,
    })
    // settings.section 是设置导航列表项：label 是 thunk，求值等于 settings.section.label 文案。
    const settings = fake.registrationOf(SETTINGS_SLOT)
    expect(typeof settings.label).toBe('function')
    expect((settings.label as () => string)()).toBe(zh['settings.section.label'])
    expect(zh['settings.section.label']).toBe('AI 润色')
    // conversation.input.right / dock 的 owner 直接 renderSlot 渲染组件，不消费 label。
    expect(fake.registrationOf(TRIGGER_SLOT).label).toBeUndefined()
    expect(fake.registrationOf(PANEL_SLOT).label).toBeUndefined()
    // 共享契约里的 id / order 权威值。
    expect(SLOT_IDS).toEqual({ trigger: 'ai-polish-trigger', panel: 'ai-polish-panel', settings: 'ai-polish' })
    expect(SLOT_ORDERS).toEqual({ trigger: 20, panel: 30, settings: 70 })
  })

  it('注入面：trigger 拿 controller + resolveForm，panel 拿同一 controller，settings 拿两个现取函数', () => {
    const fake = fakeClient()
    apply(fake.ctx)

    const trigger = fake.injectOf(TRIGGER_SLOT) as unknown as TriggerInjected
    const panel = fake.injectOf(PANEL_SLOT) as unknown as ComparePanelInjected
    const settings = fake.injectOf(SETTINGS_SLOT) as unknown as SettingsSectionInjected

    expect(Object.keys(trigger).sort()).toEqual(['controller', 'resolveForm'])
    expect(Object.keys(panel)).toEqual(['controller'])
    expect(Object.keys(settings).sort()).toEqual(['resolveClient', 'resolveForm'])
    expect(typeof trigger.resolveForm).toBe('function')
    expect(typeof settings.resolveForm).toBe('function')
    expect(typeof settings.resolveClient).toBe('function')
    // 触发按钮与对比面板共用同一个会话级控制器（状态互通）。
    expect(panel.controller).toBe(trigger.controller)
  })
})

describe('服务在渲染 / 动作期现取', () => {
  it('apply 期与调用注册 inject 工厂时都不读取 connection / configForms', () => {
    const fake = fakeClient()
    apply(fake.ctx)

    // 任务 3.7 验证句：connection 不在 apply 期读取（configForms 同理）。
    expect(fake.serviceReads).toEqual([])

    fake.injectOf(TRIGGER_SLOT)
    fake.injectOf(PANEL_SLOT)
    fake.injectOf(SETTINGS_SLOT)
    expect(fake.serviceReads).toEqual([])
  })

  it('resolveForm / resolveClient 每次现取：缺席返回 undefined，随后 provide 即可解析到', () => {
    const fake = fakeClient()
    apply(fake.ctx)

    const trigger = fake.injectOf(TRIGGER_SLOT) as unknown as TriggerInjected
    const settings = fake.injectOf(SETTINGS_SLOT) as unknown as SettingsSectionInjected

    expect(trigger.resolveForm()).toBeUndefined()
    expect(settings.resolveForm()).toBeUndefined()
    expect(settings.resolveClient()).toBeUndefined()
    expect(fake.serviceReads).toEqual(['configForms', 'configForms', 'connection'])

    const configForms = {
      get: vi.fn((entryId: string) => (entryId === ENTRY_ID ? FORM : undefined)),
    }
    fake.provide({ connection: CONNECTION, configForms })

    expect(settings.resolveForm()).toBe(FORM)
    expect(trigger.resolveForm()).toBe(FORM)
    expect(configForms.get).toHaveBeenCalledWith(ENTRY_ID)
    expect(settings.resolveClient()).toMatchObject({
      listRoutes: expect.any(Function),
      resolveEfforts: expect.any(Function),
      polish: expect.any(Function),
    })
    // 每次调用都重新 `ctx.get('connection')`：前一次 undefined 未被缓存。
    expect(fake.serviceReads.filter((name) => name === 'connection')).toHaveLength(2)
  })
})

describe('单槽位失败不株连', () => {
  for (const seat of ALL_SLOTS) {
    it(`register 对 ${seat} 抛错：只 warn，其余两个槽位照常注册`, () => {
      const fake = fakeClient({ rejectSeat: seat })
      expect(() => { apply(fake.ctx) }).not.toThrow()

      expect(fake.registrations).toHaveLength(2)
      expect(fake.registrations.map((entry) => entry.name)).not.toContain(seat)
      expect(fake.warnings).toHaveLength(1)
      expect(String(fake.warnings[0]?.[0])).toContain('ai-polish')
      expect(fake.localeCalls).toHaveLength(1)
      expect(fake.effects).toHaveLength(2)
    })
  }

  it('三个槽位全部拒绝注册：apply 不抛、全部缺席、只走 warn，字典与控制器清理照常装配', () => {
    const fake = fakeClient({ rejectRegister: true })
    expect(() => { apply(fake.ctx) }).not.toThrow()

    expect(fake.registrations).toEqual([])
    expect(fake.warnings).toHaveLength(3)
    expect(fake.localeCalls).toHaveLength(1)
    expect(fake.effects).toHaveLength(2)
  })
})

describe('控制器生命周期', () => {
  it('卸载 cleanup 调 controller.dispose（控制器 effect 在字典 effect 之后）', () => {
    const fake = fakeClient()
    apply(fake.ctx)

    expect(fake.effects.map((entry) => entry.label)).toEqual([
      'ai-polish: dictionaries',
      'ai-polish: controller',
    ])
    const trigger = fake.injectOf(TRIGGER_SLOT) as unknown as TriggerInjected
    const disposeSpy = vi.spyOn(trigger.controller, 'dispose')

    fake.effects[1]?.dispose()
    expect(disposeSpy).toHaveBeenCalledTimes(1)
  })
})

describe('槽位未声明时的软注册', () => {
  it('座位未声明：inject 只登记等待、不注册不抛错；后声明时补跑注册', () => {
    const fake = fakeClient({ declaredSeats: [] })
    expect(() => { apply(fake.ctx) }).not.toThrow()

    expect(fake.registrations).toEqual([])
    expect(fake.pendingCount(SETTINGS_SLOT)).toBe(1)
    expect(fake.injectCalls).toEqual([...ALL_SLOTS])

    fake.declareSeat(SETTINGS_SLOT)
    expect(fake.registrations.map((entry) => entry.name)).toEqual([SETTINGS_SLOT])
    expect(fake.registrationOf(SETTINGS_SLOT)).toMatchObject({
      id: SLOT_IDS.settings,
      order: SLOT_ORDERS.settings,
      locale: NS,
    })
  })
})
