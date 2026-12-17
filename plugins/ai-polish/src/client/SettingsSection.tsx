/**
 * 「AI 润色」设置分节（`settings.section` entry id `ai-polish`）。
 *
 * 形态按 code-design ③3.4 冻结签名与表单行为规则落地：
 *
 * - **订阅**：通过 `useSyncExternalStore(form.subscribe, form.getSnapshot)` 订阅
 *   `ConfigFormLike<AiPolishSettings>`；`resolveForm()` 缺席、`status` 为
 *   `loading` / `unavailable` 或 ready 却无值时不渲染任何控件，只渲染对应状态文案
 *   （fail-closed，R1：上游设置类型不可解析，结构面在 `./form.ts`）。
 * - **只读**：`snapshot.writable === false` 时全部控件禁用并显示只读提示；所有写回调
 *   再各自守一道 `writable` 守卫（primitives 的 Switch 替身点击仍会回调 onChange）。
 * - **7 个控件**：
 *   - `enabled`：primitives 的 Switch，`form.set('enabled', next)`；
 *   - `provider` / `model`：两级原生下拉。路由由 `client.listRoutes()` 在表单就绪后
 *     懒加载；两处切换都用 `form.mutate` 原子写入 provider 与 model 两 ops（切换
 *     provider 时把 model 重置为空 = 跟随默认）；
 *   - `reasoningEffort`：下拉，对所选 / 默认路由（`resolveEfforts(provider, model)`）
 *     懒加载档位；空选项表示最轻档 / 模型默认，无档位或未就绪时禁用并提示；
 *   - `prompt`：多行文本域，placeholder 写明留空使用内置提示词，并在 `<details>` 里
 *     预览 `DEFAULT_PROMPT`；本地 draft 失焦提交；
 *   - `inputCharLimit` / `outputCharLimit`：数字输入，本地 draft 失焦 / 回车校验
 *     整数 ≥ 1 再 `form.set(key, value)`；非法保留输入并显示校验错误。
 * - **写入失败**：任一写入返回 false 或 reject 时显示 `settings.saveFailed`；控件值始终
 *   来自表单快照（不做乐观更新，项目的本地 draft 失败时回退到镜像值）。
 * - **`close`**：`PropsRuntime<'settings.section'>` 带 owner 份额 `{ close }`；外壳已有
 *   自己的关闭入口，本分节类型上消费但忽略它。
 *
 * 浏览器半只 import 纯契约 `../contract.ts` 与浏览器模块，不 import 宿主 `src/config.ts`。
 *
 * @module dsh-plugin-ai-polish/client/SettingsSection
 */

import {
  useCallback,
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { DEFAULT_PROMPT, type EffortsResult, type RouteList } from '../contract.ts'
import type { PolishClient } from './api.ts'
import type {
  AiPolishSettings,
  ConfigFormLike,
  ConfigFormSetOp,
  ConfigFormSnapshotLike,
} from './form.ts'
import { NS } from './locales.ts'
import css from './settings.module.css'

// R1：`@deepseek-ai/dsh-client-ui-settings` 在本 workspace 不可解析。座位形状按上游
// `settings.section` 声明本地增补（list / root / owner `{ close }`），让
// `PropsRuntime<'settings.section'>` 仍精确表达 owner 份额；与上游声明语义相同。
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'settings.section': {
      kind: 'list'
      scope: 'root'
      owner: { close: () => void }
    }
  }
}

/** 注入面：表单与 RPC 客户端都在每次渲染 / 动作时现取（服务可能晚于 apply 就绪）。 */
export interface SettingsSectionInjected {
  /** 解析设置表单；`configForms` 服务缺席或命名空间未注册时返回 undefined。 */
  readonly resolveForm: () => ConfigFormLike<AiPolishSettings> | undefined
  /** 解析 `/ai-polish` RPC 客户端；`connection` 服务缺席时返回 undefined。 */
  readonly resolveClient: () => PolishClient | undefined
}

/** 设置分节完整 props：运行时份额（含 owner `close`）+ 本地化 `t` + 注入面。 */
export type SettingsSectionProps = PropsRuntime<'settings.section'>
  & PropsLocale<typeof NS>
  & SettingsSectionInjected

/** 本组件消费的命名空间翻译函数。 */
type Translate = TranslateNS<typeof NS>

/** 路由列表的懒加载状态。 */
type RoutesState =
  | { readonly status: 'idle' | 'loading' }
  | { readonly status: 'ready'; readonly value: RouteList }
  | { readonly status: 'unavailable' }

/** 思考档位的懒加载状态。 */
type EffortsState =
  | { readonly status: 'idle' | 'loading' }
  | { readonly status: 'ready'; readonly value: EffortsResult }
  | { readonly status: 'unavailable' }

/** 一个下拉选项。 */
interface SelectOption {
  readonly value: string
  readonly label: string
}

/**
 * 安全解析设置表单：注入方抛错按不可用态 fail-closed。
 * @param resolveForm - 注入的现取函数。
 * @returns 设置表单或 undefined。
 */
function readForm(
  resolveForm: SettingsSectionInjected['resolveForm'],
): ConfigFormLike<AiPolishSettings> | undefined {
  try {
    return resolveForm()
  } catch {
    return undefined
  }
}

/**
 * 安全解析 RPC 客户端：注入方抛错按客户端不可用处理。
 * @param resolveClient - 注入的现取函数。
 * @returns PolishClient 或 undefined。
 */
function readClient(
  resolveClient: SettingsSectionInjected['resolveClient'],
): PolishClient | undefined {
  try {
    return resolveClient()
  } catch {
    return undefined
  }
}

/**
 * 解析正整数输入（整数 ≥ 1）。
 * @param text - 输入框里的草稿文本。
 * @returns 合法整数；小数、负数、非数字与 0 返回 undefined。
 */
function parsePositiveInteger(text: string): number | undefined {
  const trimmed = text.trim()
  if (!/^[0-9]+$/.test(trimmed)) return undefined
  const parsed = Number(trimmed)
  if (!Number.isSafeInteger(parsed) || parsed < 1) return undefined
  return parsed
}

/**
 * 选中的或默认的 provider：provider 为空时跟随默认模型选择里的 provider。
 * @param routesState - 已加载（或不可用）的路由状态。
 * @param provider - 设置里的 provider 值。
 * @returns 用于模型下拉 / 档位解析的 provider id；未知时为空串。
 */
function effectiveProviderOf(routesState: RoutesState, provider: string): string {
  if (provider !== '') return provider
  if (routesState.status === 'ready' && routesState.value.defaultSelection !== null) {
    return routesState.value.defaultSelection.provider
  }
  return ''
}

/**
 * 档位解析使用的路由：配置成对非空优先，否则跟随默认模型选择（与宿主
 * `resolvePolishRoute` 的成对非空语义一致）。
 * @param settings - 当前设置值。
 * @param routesState - 路由列表状态（默认选择来自 `list-routes`）。
 * @returns `{provider, model}`；两处都不可用时返回 undefined。
 */
function effectiveEffortRouteOf(
  settings: AiPolishSettings,
  routesState: RoutesState,
): { readonly provider: string; readonly model: string } | undefined {
  if (settings.provider !== '' && settings.model !== '') {
    return { provider: settings.provider, model: settings.model }
  }
  if (routesState.status === 'ready' && routesState.value.defaultSelection !== null) {
    const { provider, model } = routesState.value.defaultSelection
    return { provider, model }
  }
  return undefined
}

/**
 * provider 下拉的候选（去重；当前值不在路由列表里时补一项以正确显示）。
 * @param routesState - 路由列表状态。
 * @param current - 当前设置的 provider。
 * @returns 下拉选项。
 */
function providerOptionsOf(routesState: RoutesState, current: string): SelectOption[] {
  const options: SelectOption[] = []
  const seen = new Set<string>()
  if (routesState.status === 'ready') {
    for (const route of routesState.value.routes) {
      if (route.provider === '' || seen.has(route.provider)) continue
      seen.add(route.provider)
      options.push({
        value: route.provider,
        label: route.providerName !== '' ? route.providerName : route.provider,
      })
    }
  }
  if (current !== '' && !seen.has(current)) {
    options.push({ value: current, label: current })
  }
  return options
}

/**
 * model 下拉的候选：按所选 provider 过滤（provider 为空时用默认 provider）。
 * @param routesState - 路由列表状态。
 * @param provider - 当前设置的 provider。
 * @param current - 当前设置的 model。
 * @returns 下拉选项（含当前值兜底）。
 */
function modelOptionsOf(routesState: RoutesState, provider: string, current: string): SelectOption[] {
  const options: SelectOption[] = []
  const seen = new Set<string>()
  const effectiveProvider = effectiveProviderOf(routesState, provider)
  if (routesState.status === 'ready' && effectiveProvider !== '') {
    for (const route of routesState.value.routes) {
      if (route.provider !== effectiveProvider) continue
      if (route.model === '' || seen.has(route.model)) continue
      seen.add(route.model)
      options.push({
        value: route.model,
        label: route.modelName !== '' ? route.modelName : route.model,
      })
    }
  }
  if (current !== '' && !seen.has(current)) {
    options.push({ value: current, label: current })
  }
  return options
}

/**
 * 思考强度下拉的候选（含当前值兜底，避免受控 select 在档位未加载时丢失显示）。
 * @param effortsState - 档位状态。
 * @param current - 当前设置的 reasoningEffort。
 * @returns 下拉选项。
 */
function effortOptionsOf(effortsState: EffortsState, current: string): SelectOption[] {
  const options: SelectOption[] = []
  if (effortsState.status === 'ready') {
    for (const effort of effortsState.value.efforts) {
      options.push({
        value: effort.id,
        label: effort.name !== '' ? effort.name : effort.id,
      })
    }
  }
  if (current !== '' && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: current })
  }
  return options
}

/** 分节的标题 / 说明外壳（各状态共用）。 */
function SectionShell(props: {
  readonly title: string
  readonly description: string
  readonly titleId: string
  readonly children: ReactNode
}): ReactNode {
  return (
    <section className={css.section} aria-labelledby={props.titleId}>
      <header className={css.header}>
        <h2 className={css.title} id={props.titleId}>
          {props.title}
        </h2>
        <p className={css.description}>{props.description}</p>
      </header>
      {props.children}
    </section>
  )
}

/** 一行设置：标签 + 说明 + 控件（控件的可访问名 / 描述由 aria-labelledby / describedby 关联）。 */
function SettingRow(props: {
  readonly field: string
  readonly label: string
  readonly description: string
  readonly labelId: string
  readonly descriptionId: string
  readonly stacked?: boolean
  readonly children: ReactNode
}): ReactNode {
  const className = props.stacked === true ? `${css.row} ${css.rowStacked}` : css.row
  return (
    <div className={className} data-field={props.field}>
      <div className={css.text}>
        <span className={css.label} id={props.labelId}>
          {props.label}
        </span>
        <span className={css.description} id={props.descriptionId}>
          {props.description}
        </span>
      </div>
      <div className={css.control}>{props.children}</div>
    </div>
  )
}

/** 数字输入（本地 draft，失焦 / 回车校验整数 ≥ 1 后提交）。 */
function NumberField(props: {
  readonly value: number
  readonly disabled: boolean
  readonly labelId: string
  readonly descriptionId: string
  readonly t: Translate
  readonly onCommit: (value: number) => Promise<boolean>
}): ReactNode {
  const errorId = useId()
  const [draft, setDraft] = useState(String(props.value))
  const [invalid, setInvalid] = useState(false)

  // 外部快照值变化（宿主接受写入 / 其他入口刷新）时把 draft 对齐到镜像值。
  useEffect(() => {
    setDraft(String(props.value))
    setInvalid(false)
  }, [props.value])

  const commit = async (): Promise<void> => {
    const parsed = parsePositiveInteger(draft)
    if (parsed === undefined) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    const accepted = await props.onCommit(parsed)
    if (!accepted) setDraft(String(props.value))
  }

  const describedBy = invalid ? `${props.descriptionId} ${errorId}` : props.descriptionId
  return (
    <>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        step={1}
        className={css.number}
        value={draft}
        disabled={props.disabled}
        aria-labelledby={props.labelId}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        onChange={(event) => {
          setDraft(event.target.value)
          setInvalid(false)
        }}
        onBlur={() => {
          void commit()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            void commit()
          }
        }}
      />
      {invalid ? (
        <p className={css.validation} id={errorId} role="alert">
          {props.t('settings.validation.integer')}
        </p>
      ) : null}
    </>
  )
}

/** 提示词多行文本域（本地 draft，失焦提交）。 */
function PromptField(props: {
  readonly value: string
  readonly disabled: boolean
  readonly labelId: string
  readonly descriptionId: string
  readonly t: Translate
  readonly onCommit: (value: string) => Promise<boolean>
}): ReactNode {
  const [draft, setDraft] = useState(props.value)

  // 外部快照值变化时对齐到镜像值。
  useEffect(() => {
    setDraft(props.value)
  }, [props.value])

  const commit = async (): Promise<void> => {
    if (draft === props.value) return
    const accepted = await props.onCommit(draft)
    if (!accepted) setDraft(props.value)
  }

  return (
    <textarea
      className={css.textarea}
      rows={4}
      placeholder={props.t('settings.prompt.placeholder')}
      value={draft}
      disabled={props.disabled}
      aria-labelledby={props.labelId}
      aria-describedby={props.descriptionId}
      onChange={(event) => {
        setDraft(event.target.value)
      }}
      onBlur={() => {
        void commit()
      }}
    />
  )
}

/**
 * 设置分节组件。
 * @param props - 运行时份额（`close` 被忽略）、本地化 `t` 与注入面。
 * @returns 表单 / 状态态（加载、不可用、空、只读、写入失败）。
 */
export function SettingsSection(props: SettingsSectionProps): ReactNode {
  const { resolveForm, resolveClient, t } = props
  const idBase = useId()
  const titleId = `${idBase}-title`

  // 设置表单订阅：每次渲染现取（configForms 服务可能晚于 apply 就绪）。
  const form = readForm(resolveForm)
  const subscribe = useCallback(
    (listener: () => void): (() => void) => {
      if (form === undefined) return () => {}
      return form.subscribe(listener)
    },
    [form],
  )
  const getSnapshot = useCallback(
    (): ConfigFormSnapshotLike<AiPolishSettings> | undefined =>
      form === undefined ? undefined : form.getSnapshot(),
    [form],
  )
  const snapshot = useSyncExternalStore(subscribe, getSnapshot)

  const settings =
    snapshot !== undefined && snapshot.status === 'ready' ? snapshot.value : undefined
  const formReady = settings !== undefined
  // 表单 ready 后才解析客户端（懒加载的起点，不在 apply 期读 connection）。
  const client = formReady ? readClient(resolveClient) : undefined
  const clientAvailable = client !== undefined

  const [routesState, setRoutesState] = useState<RoutesState>({ status: 'idle' })
  const [effortsState, setEffortsState] = useState<EffortsState>({ status: 'idle' })
  const [saveFailed, setSaveFailed] = useState(false)

  // 路由懒加载：表单就绪后拉一次；client 每次渲染现取但只以「可用性翻转」为重跑条件，
  // 避免 T3.7 每次现建客户端对象时 effect 反复重跑。
  useEffect(() => {
    if (!formReady) return
    if (client === undefined) {
      setRoutesState({ status: 'unavailable' })
      return
    }
    const controller = new AbortController()
    let active = true
    setRoutesState({ status: 'loading' })
    void client.listRoutes(controller.signal).then(
      (value) => {
        if (active) setRoutesState({ status: 'ready', value })
      },
      () => {
        if (active) setRoutesState({ status: 'unavailable' })
      },
    )
    return () => {
      active = false
      controller.abort()
    }
  }, [formReady, clientAvailable, form])

  const effortRoute = settings === undefined
    ? undefined
    : effectiveEffortRouteOf(settings, routesState)
  const effortProvider = effortRoute?.provider
  const effortModel = effortRoute?.model

  // 档位懒加载：有效路由（配置成对非空或默认选择）变化时重新解析。
  useEffect(() => {
    if (!formReady) return
    if (effortProvider === undefined || effortModel === undefined) {
      setEffortsState({ status: 'idle' })
      return
    }
    if (client === undefined) {
      setEffortsState({ status: 'unavailable' })
      return
    }
    const controller = new AbortController()
    let active = true
    setEffortsState({ status: 'loading' })
    void client.resolveEfforts(effortProvider, effortModel, controller.signal).then(
      (value) => {
        if (active) setEffortsState({ status: 'ready', value })
      },
      () => {
        if (active) setEffortsState({ status: 'unavailable' })
      },
    )
    return () => {
      active = false
      controller.abort()
    }
  }, [formReady, clientAvailable, effortProvider, effortModel, form])

  // —— 状态态：不渲染任何控件（fail-closed） ——
  let stateMessage: string | undefined
  if (form === undefined || snapshot === undefined) {
    stateMessage = t('settings.status.unavailable')
  } else if (snapshot.status === 'loading') {
    stateMessage = t('settings.status.loading')
  } else if (snapshot.status !== 'ready') {
    stateMessage = t('settings.status.unavailable')
  } else if (snapshot.value === undefined) {
    stateMessage = t('settings.status.empty')
  }

  const shellProps = {
    title: t('settings.title'),
    description: t('settings.description'),
    titleId,
  }

  if (
    stateMessage !== undefined
    || form === undefined
    || snapshot === undefined
    || snapshot.value === undefined
  ) {
    return (
      <SectionShell {...shellProps}>
        <p className={css.status} role="status">
          {stateMessage ?? t('settings.status.empty')}
        </p>
      </SectionShell>
    )
  }

  const current = snapshot.value
  const canWrite = snapshot.writable === true

  /** 统一写入包装：false / reject 统一落 saveFailed，成功返回 true（不做乐观更新）。 */
  const runWrite = async (
    run: (target: ConfigFormLike<AiPolishSettings>) => boolean | Promise<boolean>,
  ): Promise<boolean> => {
    if (!canWrite) return false
    setSaveFailed(false)
    try {
      const accepted = await run(form)
      if (!accepted) {
        setSaveFailed(true)
        return false
      }
      return true
    } catch {
      setSaveFailed(true)
      return false
    }
  }
  const writeSetting = (key: keyof AiPolishSettings, value: unknown): Promise<boolean> =>
    runWrite((target) => target.set(key, value))
  const writeRoute = (ops: readonly ConfigFormSetOp[]): Promise<boolean> =>
    runWrite((target) => target.mutate(ops))

  // 路由展示态：client 缺席时直接按不可用展示；否则 idle 视为加载中。
  const routesDisplay: RoutesState =
    client === undefined ? { status: 'unavailable' } : routesState
  const routeStatusText =
    routesDisplay.status === 'unavailable'
      ? t('settings.routes.unavailable')
      : routesDisplay.status === 'ready'
        ? routesDisplay.value.routes.length === 0
          ? t('settings.routes.empty')
          : undefined
        : t('settings.routes.loading')

  // 档位展示态：无有效路由（等待默认选择 / 根本没有路由）与 client 缺席都走不可用/加载态。
  let effortDisplay: EffortsState
  if (effortRoute === undefined) {
    const waiting = routesDisplay.status === 'idle' || routesDisplay.status === 'loading'
    effortDisplay = waiting ? { status: 'loading' } : { status: 'unavailable' }
  } else if (client === undefined) {
    effortDisplay = { status: 'unavailable' }
  } else {
    effortDisplay = effortsState.status === 'idle' ? { status: 'loading' } : effortsState
  }
  const effortStatusText =
    effortDisplay.status === 'loading'
      ? t('settings.efforts.loading')
      : effortDisplay.status === 'unavailable'
        ? t('settings.efforts.unavailable')
        : effortDisplay.status === 'ready' && effortDisplay.value.efforts.length === 0
          ? t('settings.efforts.empty')
          : undefined
  const effortSelectDisabled =
    !canWrite
    || effortDisplay.status !== 'ready'
    || effortDisplay.value.efforts.length === 0

  const ids = (field: string): { readonly labelId: string; readonly descriptionId: string } => ({
    labelId: `${idBase}-${field}-label`,
    descriptionId: `${idBase}-${field}-description`,
  })
  const enabledIds = ids('enabled')
  const providerIds = ids('provider')
  const modelIds = ids('model')
  const effortIds = ids('reasoningEffort')
  const promptIds = ids('prompt')
  const inputIds = ids('inputCharLimit')
  const outputIds = ids('outputCharLimit')

  return (
    <SectionShell {...shellProps}>
      <div className={css.rows}>
        {!canWrite ? (
          <p className={css.readonly} role="status">
            {t('settings.status.readonly')}
          </p>
        ) : null}
        {saveFailed ? (
          <p className={css.saveFailed} role="alert">
            {t('settings.saveFailed')}
          </p>
        ) : null}

        <SettingRow
          field="enabled"
          label={t('settings.enabled.label')}
          description={t('settings.enabled.description')}
          labelId={enabledIds.labelId}
          descriptionId={enabledIds.descriptionId}
        >
          <Switch
            checked={current.enabled}
            onChange={(next) => {
              void writeSetting('enabled', next)
            }}
            label={t('settings.enabled.label')}
            disabled={!canWrite}
            title={!canWrite ? t('settings.status.readonly') : undefined}
            describedBy={enabledIds.descriptionId}
          />
        </SettingRow>

        <SettingRow
          field="provider"
          label={t('settings.provider.label')}
          description={t('settings.provider.description')}
          labelId={providerIds.labelId}
          descriptionId={providerIds.descriptionId}
        >
          <select
            className={css.select}
            name="provider"
            value={current.provider}
            disabled={!canWrite}
            aria-labelledby={providerIds.labelId}
            aria-describedby={providerIds.descriptionId}
            onChange={(event) => {
              const nextProvider = event.target.value
              void writeRoute([
                { op: 'set', path: ['provider'], value: nextProvider },
                { op: 'set', path: ['model'], value: '' },
              ])
            }}
          >
            <option value="">{t('settings.provider.placeholder')}</option>
            {providerOptionsOf(routesDisplay, current.provider).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </SettingRow>

        <SettingRow
          field="model"
          label={t('settings.model.label')}
          description={t('settings.model.description')}
          labelId={modelIds.labelId}
          descriptionId={modelIds.descriptionId}
        >
          <select
            className={css.select}
            name="model"
            value={current.model}
            disabled={!canWrite}
            aria-labelledby={modelIds.labelId}
            aria-describedby={modelIds.descriptionId}
            onChange={(event) => {
              const nextModel = event.target.value
              const provider = current.provider !== ''
                ? current.provider
                : effectiveProviderOf(routesDisplay, current.provider)
              void writeRoute([
                { op: 'set', path: ['provider'], value: provider },
                { op: 'set', path: ['model'], value: nextModel },
              ])
            }}
          >
            <option value="">{t('settings.model.placeholder')}</option>
            {modelOptionsOf(routesDisplay, current.provider, current.model).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {routeStatusText !== undefined ? (
            <span className={css.inlineStatus} role="status">
              {routeStatusText}
            </span>
          ) : null}
        </SettingRow>

        <SettingRow
          field="prompt"
          label={t('settings.prompt.label')}
          description={t('settings.prompt.description')}
          labelId={promptIds.labelId}
          descriptionId={promptIds.descriptionId}
          stacked
        >
          <PromptField
            value={current.prompt}
            disabled={!canWrite}
            labelId={promptIds.labelId}
            descriptionId={promptIds.descriptionId}
            t={t}
            onCommit={(value) => writeSetting('prompt', value)}
          />
          <details className={css.preview}>
            <summary>{t('settings.prompt.preview')}</summary>
            <pre className={css.previewContent}>{DEFAULT_PROMPT}</pre>
          </details>
        </SettingRow>

        <SettingRow
          field="reasoningEffort"
          label={t('settings.reasoningEffort.label')}
          description={t('settings.reasoningEffort.description')}
          labelId={effortIds.labelId}
          descriptionId={effortIds.descriptionId}
        >
          <select
            className={css.select}
            name="reasoningEffort"
            value={current.reasoningEffort}
            disabled={effortSelectDisabled}
            aria-labelledby={effortIds.labelId}
            aria-describedby={effortIds.descriptionId}
            onChange={(event) => {
              void writeSetting('reasoningEffort', event.target.value)
            }}
          >
            <option value="">{t('settings.reasoningEffort.placeholder')}</option>
            {effortOptionsOf(effortDisplay, current.reasoningEffort).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {effortStatusText !== undefined ? (
            <span className={css.inlineStatus} role="status">
              {effortStatusText}
            </span>
          ) : null}
        </SettingRow>

        <SettingRow
          field="inputCharLimit"
          label={t('settings.inputCharLimit.label')}
          description={t('settings.inputCharLimit.description')}
          labelId={inputIds.labelId}
          descriptionId={inputIds.descriptionId}
        >
          <NumberField
            value={current.inputCharLimit}
            disabled={!canWrite}
            labelId={inputIds.labelId}
            descriptionId={inputIds.descriptionId}
            t={t}
            onCommit={(value) => writeSetting('inputCharLimit', value)}
          />
        </SettingRow>

        <SettingRow
          field="outputCharLimit"
          label={t('settings.outputCharLimit.label')}
          description={t('settings.outputCharLimit.description')}
          labelId={outputIds.labelId}
          descriptionId={outputIds.descriptionId}
        >
          <NumberField
            value={current.outputCharLimit}
            disabled={!canWrite}
            labelId={outputIds.labelId}
            descriptionId={outputIds.descriptionId}
            t={t}
            onCommit={(value) => writeSetting('outputCharLimit', value)}
          />
        </SettingRow>
      </div>
    </SectionShell>
  )
}
