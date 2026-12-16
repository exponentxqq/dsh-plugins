/**
 * The registry stack a spec mounts: the real JSON storage backend, the domain
 * form, the scope service, and the registry — assembled exactly the way a
 * profile assembles them, so a spec exercises the durable path rather than a
 * double.
 *
 * Dispose unloads the root fiber: the registry lease is a kernel lock, so a
 * trailing sibling fiber would leave the first stack holding the lock and the
 * next restart would start contended.
 *
 * @module test/support/registry-stack
 */

import { mkdirSync } from 'node:fs'
import { Context, Service } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import MultiRootRegistry, { DOMAIN_NAME, type Config } from '../../src/registry.ts'
import MultiRootScopeService from '../../src/scope.ts'
import { mountCompat } from './compat.ts'
import { disposeRoot } from './manual-mount.ts'

/** One mounted stack, with everything a spec needs to act on it. */
export interface RegistryStack {
  /** The root context every service is mounted on. */
  readonly ctx: Context
  /** The registry under test. */
  readonly registry: MultiRootRegistry
  /** The scope the registry publishes into. */
  readonly scope: MultiRootScopeService
  /** The store root the JSON backend writes under. */
  readonly storeRoot: string
  /** The path of the domain's own document. */
  readonly storeFile: string
  /** Dispose the whole stack. */
  dispose: () => Promise<void>
}

/**
 * Mount one registry stack over a private store root.
 * @param storeRoot - directory the JSON backend owns (created when absent).
 * @param config - extra registry config (the seeding lists); `leasePath` is
 *   derived from the store root unless the caller overrides it.
 * @returns the mounted stack.
 */
export async function mountRegistryStack(storeRoot: string, config: Partial<Config> = {}): Promise<RegistryStack> {
  mkdirSync(storeRoot, { recursive: true })
  const ctx = new Context()
  // cordis 4.2：root fiber 恒无 plugin runtime，`ctx.plugin()` 挂的服务 root 读不到
  // ——基础行手动 new / 直接 apply 到 root；registry 的 [Service.init]（authority
  // 获取与配置根播种）在 fiber 路径由挂载自动跑，这里显式触发
  new Storage(ctx)
  StorageJson.apply(ctx, { root: storeRoot })
  const facility = new DomainFacility(ctx, { backend: 'json', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  new MultiRootScopeService(ctx)
  // The registry injects the compatibility gate, so a stack without it would
  // silently never start the service under test (see src/compat.ts).
  await mountCompat(ctx)
  const registry = new MultiRootRegistry(ctx, { leasePath: `${storeRoot}/${DOMAIN_NAME}.lock`, ...config })
  await (registry as unknown as Record<symbol, () => Promise<void>>)[Service.init]()
  return {
    ctx,
    registry: ctx.multiRootRegistry,
    scope: ctx.multiRootScope,
    storeRoot,
    storeFile: `${storeRoot}/${DOMAIN_NAME}.json`,
    dispose: async () => { await disposeRoot(ctx) },
  }
}
