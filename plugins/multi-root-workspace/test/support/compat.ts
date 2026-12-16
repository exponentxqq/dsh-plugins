/**
 * Satisfy the `multiRootCompat` gate for specs that mount a gated provider.
 *
 * It mounts the REAL row — verdict, gate policy and all — rather than a
 * permissive stub. That matters: every spec that mounts a provider therefore
 * also asserts that this suite is allowed to run against the installed release
 * at all. On a release outside the supported range the gate refuses here, and
 * the suite fails loudly instead of quietly producing evidence about a harness
 * nobody verified.
 *
 * There is no way past it: the range is derived from the baseline the code was
 * verified against (`>=<baseline> <next minor>.0`), and the gate has exactly one
 * reaction — a release outside it is refused, never merely warned about
 * (ADR-0009).
 *
 * @module test/support/compat
 */

import type { Context } from '@deepseek-ai/cordis'
import { MultiRootCompatService, assertSupportedInstallation } from '../../src/compat.ts'
import { classifyInstallation } from '../../src/compat/dsh-version.ts'

/**
 * Mount `ctx.multiRootCompat` for the installation under test.
 *
 * cordis 4.2 起 root fiber 恒无 plugin runtime：`ctx.plugin()` 挂载的服务落在
 * 子 fiber 上，root ctx 读不到。这里直接把服务 new 到 root ctx（judge → gate →
 * provide 与原 `apply` 行为一致），gated 行仍可用 `ctx.plugin()` 挂载——其
 * `inject` 里的 `multiRootCompat` 会沿祖先链从 root 注册表解析。
 * @param ctx - the context to provide the service on.
 * @throws {DshCompatUnsupportedError} when the installed release is outside the
 *   supported range, or the installation is incomplete or mixed.
 */
export async function mountCompat(ctx: Context): Promise<void> {
  const report = classifyInstallation()
  assertSupportedInstallation(report)
  new MultiRootCompatService(ctx, report)
}
