/**
 * Unit tests for the plugin's single permission-source: the multi-root scope
 * service. These pin the resolution contract the providers depend on —
 * canonical keys, deduplication, primary-root exclusion, and the empty answer
 * for anything unregistered — plus the model-facing topology contribution, which
 * must be silent exactly when there is nothing to say (no additional root, a
 * non-writable mode, or no agent at all).
 */

import { mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { canonicalPath } from '@deepseek-ai/dsh-sandbox'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy'
import { SessionId, buildSessionHeader, type Session } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt, { renderContextSnapshot } from '@deepseek-ai/dsh-system-prompt'
import { MULTI_ROOT_CONTEXT_NAME, MultiRootScopeService, sanitizeAdditionalRoots } from '../src/scope.ts'
import { createFixtureWorkspace, symlinkUnsupportedReason } from './support/temp-workspace.ts'
import type { FixtureWorkspace } from './support/temp-workspace.ts'

let fixture: FixtureWorkspace
let ctx: Context

beforeEach(async () => {
  fixture = createFixtureWorkspace('scope')
  // A real nested directory, so `sub/..` is a spelling `realpath` can collapse;
  // for a path that does not exist, `canonicalPath` keeps the spelling as-is.
  mkdirSync(join(fixture.workspace, 'sub'))
  ctx = new Context()
  // cordis 4.2：root fiber 恒无 plugin runtime，`ctx.plugin()` 挂的服务 root 读不到，
  // 直接把服务 new 到 root ctx（本用例无依赖，无需触发 [Service.init]）
  new MultiRootScopeService(ctx)
})

afterEach(async () => {
  await ctx.fiber.dispose()
  fixture.dispose()
})

function policy(workspaceRoot: string, mode: SandboxExecutionPolicy['mode'] = 'workspace-write'): SandboxExecutionPolicy {
  return { mode, workspaceRoot }
}

/** Register one additional root the way the registry does: canonical, with its granted directory. */
function root(id: string, path: string): { id: string; path: string; recordedPath: string } {
  return { id, path, recordedPath: canonicalPath(path) }
}

describe('scope resolution', () => {
  it('reports the policy root as primary and no additional roots when none are registered', () => {
    const scope = ctx.multiRootScope.resolve(policy(fixture.workspace))
    expect(scope.primaryRoot).toBe(fixture.workspace)
    expect(scope.additionalRoots).toEqual([])
  })

  it('resolves the primary root canonically, not as spelled', () => {
    const scope = ctx.multiRootScope.resolve(policy(`${fixture.workspace}/sub/..`))
    expect(scope.primaryRoot).toBe(fixture.workspace)
  })

  it('keeps the spelling of a root that does not exist (upstream conservative rule)', () => {
    // `canonicalPath` mirrors the upstream helper: an unresolvable path is
    // returned unchanged, which makes it match nothing until it exists.
    const missing = `${fixture.base}/not-there`
    expect(ctx.multiRootScope.resolve(policy(missing)).primaryRoot).toBe(missing)
  })

  it('returns registered roots in registry order', () => {
    // Spelled with a forward slash on purpose: the scope hands back the path
    // `canonicalPath` produced, which uses the platform's separator, so the
    // expectation has to be canonical rather than spelled.
    const third = `${fixture.base}/third`
    mkdirSync(third)
    ctx.multiRootScope.setAdditionalRoots(fixture.workspace, [
      root('b', fixture.outside),
      root('a', third),
    ])
    expect(ctx.multiRootScope.resolve(policy(fixture.workspace)).additionalRoots)
      .toEqual([fixture.outside, canonicalPath(third)])
  })

  it('drops duplicates, the primary root itself, and non-canonical spellings of the same directory', () => {
    ctx.multiRootScope.setAdditionalRoots(fixture.workspace, [
      root('dup', fixture.outside),
      root('dup-alias', `${fixture.outside}/.`),
      root('primary', fixture.workspace),
      { id: 'primary-alias', path: `${fixture.workspace}/sub/..` },
    ])
    expect(ctx.multiRootScope.resolve(policy(fixture.workspace)).additionalRoots).toEqual([fixture.outside])
  })

  it('answers empty for a primary root that has no registration', () => {
    ctx.multiRootScope.setAdditionalRoots(fixture.workspace, [root('x', fixture.outside)])
    expect(ctx.multiRootScope.scopeOf(fixture.base)).toEqual([])
  })

  it('clears the registration when an empty list is set', () => {
    ctx.multiRootScope.setAdditionalRoots(fixture.workspace, [root('x', fixture.outside)])
    ctx.multiRootScope.setAdditionalRoots(fixture.workspace, [])
    expect(ctx.multiRootScope.scopeOf(fixture.workspace)).toEqual([])
  })

  it('indexes by canonical key, so an aliased primary root still finds its roots', () => {
    ctx.multiRootScope.setAdditionalRoots(fixture.workspace, [root('x', fixture.outside)])
    expect(ctx.multiRootScope.scopeOf(`${fixture.workspace}/sub/..`)).toEqual([fixture.outside])
  })
})

describe('common roots', () => {
  it('merges configuration roots after the registrations of every primary root', () => {
    const cache = `${fixture.base}/cache`
    mkdirSync(cache)
    ctx.multiRootScope.setAdditionalRoots(fixture.workspace, [root('r', fixture.outside)])
    ctx.multiRootScope.setCommonRoots([root('common', cache)])

    // The registration keeps its position and the configured root follows it; a
    // session that registered nothing at all still gets the configured one.
    expect(ctx.multiRootScope.scopeOf(fixture.workspace)).toEqual([fixture.outside, canonicalPath(cache)])
    expect(ctx.multiRootScope.scopeOf(fixture.base)).toEqual([canonicalPath(cache)])
  })

  it('grants a common root once when a registration already covers the directory', () => {
    ctx.multiRootScope.setAdditionalRoots(fixture.workspace, [root('r', fixture.outside)])
    ctx.multiRootScope.setCommonRoots([root('common', fixture.outside)])

    expect(ctx.multiRootScope.scopeOf(fixture.workspace)).toEqual([fixture.outside])
  })

  it('withholds a common root that is the primary root itself, for that primary root only', () => {
    ctx.multiRootScope.setCommonRoots([root('common', fixture.workspace)])

    expect(ctx.multiRootScope.scopeOf(fixture.workspace)).toEqual([])
    expect(ctx.multiRootScope.scopeOf(fixture.base)).toEqual([fixture.workspace])
  })

  it('clears the configured roots when an empty list is set', () => {
    ctx.multiRootScope.setCommonRoots([root('common', fixture.outside)])
    expect(ctx.multiRootScope.scopeOf(fixture.base)).toEqual([fixture.outside])

    ctx.multiRootScope.setCommonRoots([])
    expect(ctx.multiRootScope.scopeOf(fixture.base)).toEqual([])
  })
})

describe('root sanitization', () => {
  it('is pure and never mutates its input', () => {
    const roots = [root('x', fixture.outside)]
    const before = structuredClone(roots)
    expect(sanitizeAdditionalRoots(fixture.workspace, roots)).toEqual([fixture.outside])
    expect(roots).toEqual(before)
  })

  it('withholds a registration whose path was replaced after it was granted', (context) => {
    const noSymlinks = symlinkUnsupportedReason()
    if (noSymlinks !== undefined) context.skip(noSymlinks)
    // The audited hole: `canonicalPath` is `realpath`, so a registered directory
    // swapped for a symlink resolves to whatever that symlink points at. The
    // grant is keyed to the directory that was granted, so the replacement must
    // grant NOTHING — not the new target, and not the old path either.
    const granted = join(fixture.base, 'granted')
    const elsewhere = join(fixture.base, 'elsewhere')
    mkdirSync(granted)
    mkdirSync(elsewhere)
    const registration = root('x', granted)
    expect(sanitizeAdditionalRoots(fixture.workspace, [registration])).toEqual([canonicalPath(granted)])

    rmSync(granted, { recursive: true, force: true })
    symlinkSync(elsewhere, granted)

    expect(sanitizeAdditionalRoots(fixture.workspace, [registration])).toEqual([])
    ctx.multiRootScope.setAdditionalRoots(fixture.workspace, [registration])
    expect(ctx.multiRootScope.scopeOf(fixture.workspace)).toEqual([])
    expect(ctx.multiRootScope.resolve(policy(fixture.workspace)).additionalRoots).toEqual([])
  })

  it('withholds a registered directory immediately after it is deleted', () => {
    const granted = join(fixture.base, 'ephemeral')
    mkdirSync(granted)
    const registration = root('x', granted)
    ctx.multiRootScope.setAdditionalRoots(fixture.workspace, [registration])
    expect(ctx.multiRootScope.scopeOf(fixture.workspace)).toEqual([canonicalPath(granted)])

    rmSync(granted, { recursive: true, force: true })

    expect(ctx.multiRootScope.scopeOf(fixture.workspace)).toEqual([])
    expect(ctx.multiRootScope.resolve(policy(fixture.workspace)).additionalRoots).toEqual([])
  })

  it('withholds a registration that does not say which directory it was granted for', () => {
    const incomplete = { id: 'x', path: fixture.outside, recordedPath: '' }
    expect(sanitizeAdditionalRoots(fixture.workspace, [incomplete])).toEqual([])
  })
})

describe('workspace topology context', () => {
  let promptCtx: Context
  let session: Session

  /** 冲刷一轮 macrotask：等待手动 new 触发的 `ctx.inject()` 软依赖 fiber 完成注册。 */
  async function settle(): Promise<void> {
    await new Promise(resolve => setImmediate(resolve))
  }

  /**
   * 给手动 new 的 SandboxPolicyService 补上与生产初始态一致的 sandboxMode 投影
   * 句柄：init 的注册依赖 sessionData（0.3.0 起新引入、测试环境未装），而
   * resolve() 经 overrideOf 必读该句柄——无 sandbox/mode 事件时投影恒 null。
   */
  function withInitialProjection(service: SandboxPolicyService): SandboxPolicyService {
    ;(service as { sandboxModeProjectionHandle: unknown }).sandboxModeProjectionHandle = {
      stateOf: () => null,
      readerFor: () => null,
    }
    return service
  }

  beforeEach(async () => {
    promptCtx = new Context()
    // 手动 new 到 root（cordis 4.2 下 fiber 挂载对 root 不可见）。SandboxPolicyService
    // 的 [Service.init] 依赖 sessionData（0.3.0 起新引入、本测试环境未装），无法经
    // 真实路径触发：resolve() 经 overrideOf 读 init 注册的 sandboxMode 投影句柄，
    // 这里补一个与生产初始态一致的桩（无 sandbox/mode 事件 → 投影恒 null →
    // defaultMode）；policy context 因此不经真实路径注册，见 240 行断言的退化说明。
    new SessionProjectionRegistry(promptCtx)
    new SystemPrompt(promptCtx, {
      // loader 路径由 volatile schema 默认填充的空 persona 前后缀
      personaPrefix: { get: () => '' },
      personaSuffix: { get: () => '' },
    })
    withInitialProjection(new SandboxPolicyService(promptCtx, { mode: 'workspace-write', workspaceRoot: fixture.workspace }))
    new MultiRootScopeService(promptCtx)
    await settle()
    const sessionId = SessionId('sess-topology')
    // 0.3.0 起 Session 是接口（实例由 SessionData 服务持有，测试环境未装该包），
    // 以消费面（header / id）的鸭子形态构造，字段值与原 Session.create 一致
    session = {
      id: sessionId,
      header: buildSessionHeader(sessionId, { createdAt: 0, isSeeded: false, cwd: fixture.workspace }),
    } as unknown as Session
  })

  afterEach(async () => {
    await promptCtx.fiber.dispose()
  })

  const agent = (): Agent => ({ session }) as unknown as Agent

  async function topology(): Promise<string | undefined> {
    const assembly = await promptCtx.systemPrompt.assemble({ agent: agent() })
    return assembly.contexts.find(context => context.name === MULTI_ROOT_CONTEXT_NAME)?.text
  }

  it('states the additional roots next to the sandbox policy sentence', async () => {
    promptCtx.multiRootScope.setAdditionalRoots(fixture.workspace, [root('x', fixture.outside)])
    expect(await topology()).toBe(
      `Current DSH workspace roots: ${JSON.stringify([fixture.outside])} are additional roots of this session's workspace. `
      + `Under workspace-write they may be modified like the session workspace; the session cwd remains the primary root `
      + `(${JSON.stringify(fixture.workspace)}).`,
    )
    const snapshot = renderContextSnapshot(await promptCtx.systemPrompt.assemble({ agent: agent() }))
    expect(snapshot.indexOf('Current DSH file policy')).toBeLessThan(snapshot.indexOf('Current DSH workspace roots'))
  })

  it('contributes nothing while the scope holds no additional root', async () => {
    expect(await topology()).toBe('')
    const snapshot = renderContextSnapshot(await promptCtx.systemPrompt.assemble({ agent: agent() }))
    expect(snapshot).not.toContain('workspace roots')
  })

  it('contributes nothing without an agent (diagnostics assemblies)', async () => {
    promptCtx.multiRootScope.setAdditionalRoots(fixture.workspace, [root('x', fixture.outside)])
    const assembly = await promptCtx.systemPrompt.assemble()
    expect(assembly.contexts.find(context => context.name === MULTI_ROOT_CONTEXT_NAME)?.text).toBe('')
  })

  it('contributes nothing while the policy is read-only, even with additional roots', async () => {
    promptCtx.multiRootScope.setAdditionalRoots(fixture.workspace, [root('x', fixture.outside)])
    const readOnly = new Context()
    new SessionProjectionRegistry(readOnly)
    new SystemPrompt(readOnly, {
      personaPrefix: { get: () => '' },
      personaSuffix: { get: () => '' },
    })
    withInitialProjection(new SandboxPolicyService(readOnly, { mode: 'read-only', workspaceRoot: fixture.workspace }))
    new MultiRootScopeService(readOnly)
    await settle()
    try {
      readOnly.multiRootScope.setAdditionalRoots(fixture.workspace, [root('x', fixture.outside)])
      const assembly = await readOnly.systemPrompt.assemble({ agent: agent() })
      expect(assembly.contexts.find(context => context.name === MULTI_ROOT_CONTEXT_NAME)?.text).toBe('')
      expect(renderContextSnapshot(assembly)).not.toContain('workspace roots')
    } finally {
      await readOnly.fiber.dispose()
    }
  })

  it('is byte-stable across assemblies and lists roots in scope order', async () => {
    const third = `${fixture.base}/third`
    mkdirSync(third)
    promptCtx.multiRootScope.setAdditionalRoots(fixture.workspace, [
      root('a', fixture.outside),
      root('b', third),
    ])
    const first = renderContextSnapshot(await promptCtx.systemPrompt.assemble({ agent: agent() }))
    const second = renderContextSnapshot(await promptCtx.systemPrompt.assemble({ agent: agent() }))
    expect(second).toBe(first)
    expect(first).toContain(JSON.stringify([fixture.outside, canonicalPath(third)]))
  })

  it('mounts without a system-prompt seam at all (soft dependency)', async () => {
    const bare = new Context()
    new MultiRootScopeService(bare)
    expect(bare.multiRootScope.resolve(policy(fixture.workspace)).additionalRoots).toEqual([])
    await bare.fiber.dispose()
  })
})
