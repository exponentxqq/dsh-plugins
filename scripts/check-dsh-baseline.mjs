/**
 * dsh:check — 仓库级 DSH 基线一致性检查。
 *
 * 这是「统一管理」的静态门禁。multi-root 自己的 `compat:check` 守它自身
 * manifest 与源码的一致性（挂在它的 `verify:all` 上），本脚本不复制它的逻辑，
 * 只守整个 workspace 的事实：
 *
 * 1. `scripts/dsh-baseline.mjs` 的基线是唯一版本常量；
 * 2. `pnpm-workspace.yaml` 的 `catalog:` 工具链册与 `catalogs.dsh` 基线册成形，
 *    且后者的 DSH 家族等于基线、cordis 与 schemastery 等于基线派生值；
 * 3. 根与全部插件的 DSH devDependencies 归一化 catalog 引用后等于基线；
 * 4. 全部插件的 DSH 家族、cordis、schemastery devDependencies 必须引用
 *    `catalog:dsh`，残留字面量即失败；
 * 5. 全部插件的 `dsh.engines.dsh` 与全部 DSH peer 都等于派生范围；
 * 6. 每个插件实际解析到的 DSH 版本都等于基线（不允许混装）；
 * 7. `pnpm-workspace.yaml` 的发布年龄豁免与 lockfile 实际解析集合精确相等；
 * 8. 仓库里没有残留的 git-graph 活引用；
 * 9. Node 工具链在根 `package.json#volta.node` 单点声明（精确 x.y.z），且
 *    `.github/workflows/` 里 setup-node 从它派生（`node-version-file`），
 *    不存在 `node-version:` 字面量（防止 CI 与工具链 pin 漂移）；
 * 10. `DSH_BASELINE` 赋值字面量全仓唯一（只允许 `scripts/dsh-baseline.mjs`），
 *     且每个运行时门（`src/compat/dsh-version.ts`）都从该单源 import——
 *     第二处字面量即失败；
 * 11. 发布版本契约：全部插件的 `version` 恒为 `0.0.0`（安装锚点是 git tag，
 *     发布版本只存在于根 `package.json#version` 与 tag），根清单是精确 semver。
 *
 * 全部失败会一次列出，而不是遇到第一个就退出；这样一次运行就能修完。
 *
 * @module scripts/check-dsh-baseline
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DSH_BASELINE, softDshRange } from './dsh-baseline.mjs'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PLUGINS_ROOT = join(REPO_ROOT, 'plugins')
const WORKSPACE = join(REPO_ROOT, 'pnpm-workspace.yaml')
const LOCKFILE = join(REPO_ROOT, 'pnpm-lock.yaml')
const SOFT_RANGE = softDshRange()

const failures = []
const notes = []

/** Record a violation. */
function fail(message) {
  failures.push(message)
}

/** Record a passing fact worth printing. */
function note(message) {
  notes.push(message)
}

/** Whether a dependency name belongs to the upstream harness. */
function isDshPackage(name) {
  return name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')
}

/**
 * Whether a dependency name belongs to the DSH baseline catalog's family.
 *
 * The named `dsh` shelf is the single point an upgrade rewrites, so these three
 * families must reference it by name: a literal is silent drift even when its
 * value happens to equal today's baseline. The toolchain shelf (`catalog:`) is
 * deliberately not part of this family — it is raised by hand.
 * @param name - the dependency name.
 * @returns true for the DSH family, cordis and schemastery.
 */
function isBaselineFamily(name) {
  return isDshPackage(name)
    || name === '@deepseek-ai/cordis'
    || name === '@deepseek-ai/schemastery'
}

/**
 * Whether a package name belongs in the release-age allowlist.
 *
 * The allowlist is not "every @deepseek-ai package": it is the DSH release line,
 * the two non-DSH packages the repository pins (cordis, schemastery), and the
 * host document tooling that ships alongside 0.2. Keeping the rule here makes
 * the check and the one-time reconciliation agree on what "exact" means.
 * @param name - the package name.
 * @returns true when the package must have an exact release-age entry.
 */
function isAllowlisted(name) {
  return name.startsWith('@deepseek-ai/dsh')
    || name === '@deepseek-ai/cordis'
    || name === '@deepseek-ai/schemastery'
    || name.startsWith('@deepseek-ai/libreoffice-kit')
}

/**
 * Read every workspace plugin.
 * @returns `{ dir, manifest }` entries sorted by package name.
 */
function listPlugins() {
  return readdirSync(PLUGINS_ROOT, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(PLUGINS_ROOT, entry.name, 'package.json')))
    .map((entry) => {
      const dir = join(PLUGINS_ROOT, entry.name)
      return { dir, manifest: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) }
    })
    .sort((left, right) => left.manifest.name.localeCompare(right.manifest.name))
}

/**
 * Read the `minimumReleaseAgeExclude` entries from the workspace YAML as text.
 *
 * A parse-and-dump round trip would drop the comments that explain the two
 * sections; the check only needs the data, so a line scan is enough.
 * @param source - the workspace file's text.
 * @returns the `name@version` entries, in file order.
 */
function readAllowances(source) {
  const entries = []
  let inBlock = false
  for (const line of source.split('\n')) {
    if (!inBlock) {
      if (line.trim() === 'minimumReleaseAgeExclude:') inBlock = true
      continue
    }
    if (/^\S/u.test(line) && !line.startsWith('#')) break
    const match = /^\s*- '([^']+)'$/u.exec(line)
    if (match !== null) entries.push(match[1])
  }
  return entries
}

/**
 * Read the exact `name@version` set resolved in the lockfile's `packages:` block.
 *
 * `packages:` keys are unique by name@version (the peer-context suffixes live in
 * `snapshots:`), which is exactly the granularity the age gate takes.
 * @param source - the lockfile text.
 * @returns the set of resolved package identifiers.
 */
function readLockedPackages(source) {
  const packages = new Set()
  let inBlock = false
  for (const line of source.split('\n')) {
    if (!inBlock) {
      if (line === 'packages:') inBlock = true
      continue
    }
    if (/^\S/u.test(line)) break
    const match = /^  '?((?:@[^/]+\/)?[^@']+)@([^:']+)'?:$/u.exec(line)
    if (match !== null) packages.add(`${match[1]}@${match[2]}`)
  }
  return packages
}

/**
 * Read the two catalogs declared by `pnpm-workspace.yaml`.
 *
 * Both shelves stay small and hand-formatted (the comments explain the split),
 * so a targeted line scan keeps the file's comments intact: the top-level
 * `catalog:` is the toolchain shelf, `catalogs.dsh` is the DSH baseline shelf
 * that `pnpm dsh:upgrade` rewrites as its single source of truth.
 * @param source - the workspace file's text.
 * @returns `{ default: Map, dsh: Map }` of package name → declared version.
 */
function readCatalog(source) {
  const catalogs = { default: new Map(), dsh: new Map() }
  let block = null
  let named = null
  for (const line of source.split('\n')) {
    if (/^\S/u.test(line)) {
      block = line === 'catalog:' ? 'default' : line === 'catalogs:' ? 'named' : null
      named = null
      continue
    }
    if (block === null) continue
    if (block === 'named') {
      const match = /^  ([\w-]+):$/u.exec(line)
      if (match !== null) {
        named = match[1]
        continue
      }
      if (named !== 'dsh') continue
    }
    const entry = /^\s+'?((?:@[^/']+\/)?[^':]+)'?:\s+'?([^'\s]+)'?\s*$/u.exec(line)
    if (entry !== null) {
      const target = block === 'default' ? catalogs.default : catalogs.dsh
      target.set(entry[1], entry[2])
    }
  }
  return catalogs
}

/**
 * Resolve a `catalog:` / `catalog:dsh` reference to the shelf's actual version.
 *
 * A literal version is returned untouched: the value assertion (section 3)
 * accepts any declaration that resolves to the baseline, while the shape
 * assertion (section 4) separately requires the baseline family to reference
 * `catalog:dsh` by name instead of a literal.
 * @param name - the dependency name the reference belongs to.
 * @param value - the declared devDependency value.
 * @param catalog - the parsed shelves from `readCatalog`.
 * @returns the catalog version, or undefined when the reference has no entry.
 */
function normalizeDep(name, value, catalog) {
  if (value === 'catalog:') return catalog.default.get(name)
  if (value === 'catalog:dsh') return catalog.dsh.get(name)
  const other = /^catalog:([^:]+)$/u.exec(value)
  if (other !== null) throw new Error(`unknown catalog reference "catalog:${other[1]}"`)
  return value
}

/**
 * The exact version a candidate package's tilde/caret declaration resolves to.
 *
 * Mirrors `scripts/upgrade-dsh.mjs`: only a single caret or tilde of one exact
 * version is accepted, so the catalog value is always the package's declared
 * pin rather than a guess.
 * @param declaration - the declared range (or undefined).
 * @returns the exact version, or null when the declaration is not pivoted.
 */
function exactFromDeclaration(declaration) {
  const match = typeof declaration === 'string' ? /^[\^~]?(\d+\.\d+\.\d+)$/u.exec(declaration) : null
  return match === null ? null : match[1]
}

/**
 * The manifest of a package as installed somewhere in the workspace tree.
 *
 * `@deepseek-ai/dsh` and `@deepseek-ai/dsh-tools` are not declared by every
 * plugin, so resolution walks the discovered plugins until one succeeds — the
 * installed tree is the offline source of the baseline-derived pins.
 * @param name - the installed package name.
 * @returns the parsed manifest, or null when nothing resolves it.
 */
function installedManifest(name) {
  for (const plugin of plugins) {
    try {
      return createRequire(join(plugin.dir, 'package.json'))(`${name}/package.json`)
    } catch {
      continue
    }
  }
  return null
}

/**
 * Resolve the DSH version each plugin's declared DSH packages actually load.
 * @param plugin - a discovered plugin.
 * @returns `name → version` (null when resolution fails).
 */
function resolvedByPlugin(plugin) {
  const require = createRequire(join(plugin.dir, 'package.json'))
  const declared = { ...plugin.manifest.dependencies, ...plugin.manifest.devDependencies, ...plugin.manifest.peerDependencies }
  const resolved = {}
  for (const name of Object.keys(declared).filter(isDshPackage).sort()) {
    try {
      resolved[name] = require(`${name}/package.json`).version
    } catch {
      resolved[name] = null
    }
  }
  return resolved
}

const plugins = listPlugins()

if (plugins.length === 0) fail('no workspace plugins were discovered')

// 1. The baseline itself is one exact version, and the derived range is sane.
if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/u.test(DSH_BASELINE)) {
  fail(`DSH_BASELINE "${DSH_BASELINE}" is not an exact version`)
} else {
  note(`baseline: ${DSH_BASELINE} (soft range ${SOFT_RANGE})`)
}

// 2. The catalog shelves name the baseline (and the baseline-derived cordis /
//    schemastery pins).
const workspaceSource = readFileSync(WORKSPACE, 'utf8')
const catalogs = readCatalog(workspaceSource)
const dshManifest = installedManifest('@deepseek-ai/dsh')
const dshToolsManifest = installedManifest('@deepseek-ai/dsh-tools')
const derivedCordis = exactFromDeclaration(dshManifest?.dependencies?.['@deepseek-ai/cordis'])
const derivedSchemastery = exactFromDeclaration(dshToolsManifest?.dependencies?.['@deepseek-ai/schemastery'])

if (derivedCordis === null) {
  fail('cannot derive the cordis pin from the installed @deepseek-ai/dsh tree (run pnpm install)')
}
if (derivedSchemastery === null) {
  fail('cannot derive the schemastery pin from the installed @deepseek-ai/dsh-tools tree (run pnpm install)')
}
if (catalogs.dsh.size === 0) fail('pnpm-workspace.yaml declares no catalogs.dsh entries')
for (const [name, version] of [...catalogs.dsh].sort()) {
  if (isDshPackage(name)) {
    if (version !== DSH_BASELINE) fail(`catalogs.dsh["${name}"] is ${version}, expected ${DSH_BASELINE}`)
  } else if (name === '@deepseek-ai/cordis') {
    if (derivedCordis !== null && version !== derivedCordis) {
      fail(`catalogs.dsh["${name}"] is ${version}, expected the baseline-derived ${derivedCordis}`)
    }
  } else if (name === '@deepseek-ai/schemastery') {
    if (derivedSchemastery !== null && version !== derivedSchemastery) {
      fail(`catalogs.dsh["${name}"] is ${version}, expected the baseline-derived ${derivedSchemastery}`)
    }
  } else {
    fail(`catalogs.dsh["${name}"] is not part of the DSH baseline family`)
  }
}
note(`catalogs: ${catalogs.default.size} toolchain entries, ${catalogs.dsh.size} DSH entries`)

/** Normalize one declared value, recording a failure instead of throwing. */
function normalized(name, value) {
  try {
    const resolved = normalizeDep(name, value, catalogs)
    if (resolved === undefined) {
      fail(`${name}: "${value}" has no matching catalog entry`)
      return value
    }
    return resolved
  } catch (error) {
    fail(`${name}: ${error.message}`)
    return value
  }
}

// 3. Every plugin's DSH devDependencies normalize to exactly the baseline, and
//    every plugin agrees on one exact cordis version.
const pins = new Set()
const cordisVersions = new Set()
for (const plugin of plugins) {
  const devs = plugin.manifest.devDependencies ?? {}
  const dshDevs = Object.entries(devs).filter(([name]) => isDshPackage(name))
  if (dshDevs.length === 0) fail(`${plugin.manifest.name} declares no DSH devDependency`)
  for (const [name, version] of dshDevs) {
    const resolved = normalized(name, version)
    pins.add(resolved)
    if (resolved !== DSH_BASELINE) {
      fail(`${plugin.manifest.name}: devDependencies["${name}"] is ${version} (${resolved}), expected ${DSH_BASELINE}`)
    }
  }
  if (devs['@deepseek-ai/cordis'] !== undefined) {
    cordisVersions.add(normalized('@deepseek-ai/cordis', devs['@deepseek-ai/cordis']))
  }
}
if (pins.size !== 1) fail(`DSH devDependencies span several versions: ${[...pins].sort().join(', ')}`)
if (cordisVersions.size !== 1) fail(`cordis devDependencies span several versions: ${[...cordisVersions].sort().join(', ')}`)

// 4. Every plugin must reference the named catalog, not a literal version: a
//    literal equal to today's baseline would pass the value assertion above and
//    silently drift on the next upgrade. Same family scope as `residualLiterals`
//    in scripts/upgrade-dsh.mjs; toolchain keys stay out of scope (that shelf is
//    raised by hand).
for (const plugin of plugins) {
  const devs = plugin.manifest.devDependencies ?? {}
  for (const [name, version] of Object.entries(devs)) {
    if (!isBaselineFamily(name) || version === 'catalog:dsh') continue
    fail(`${plugin.manifest.name}: devDependencies["${name}"] is "${version}", expected "catalog:dsh"`)
  }
}

// 5. Every plugin declares the derived range everywhere it advertises DSH.
for (const plugin of plugins) {
  const name = plugin.manifest.name
  const declared = plugin.manifest.dsh?.engines?.dsh
  if (declared === undefined) fail(`${name}: dsh.engines.dsh is missing`)
  else if (declared !== SOFT_RANGE) fail(`${name}: dsh.engines.dsh is "${declared}", expected "${SOFT_RANGE}"`)
  const peers = plugin.manifest.peerDependencies ?? {}
  if (!('@deepseek-ai/dsh' in peers)) fail(`${name}: peerDependencies does not declare @deepseek-ai/dsh`)
  for (const [peer, range] of Object.entries(peers)) {
    if (isDshPackage(peer) && range !== SOFT_RANGE) {
      fail(`${name}: peerDependencies["${peer}"] is "${range}", expected "${SOFT_RANGE}"`)
    }
  }
}

// 6. What is installed here is the baseline everywhere, and nowhere mixed.
const installed = new Map()
for (const plugin of plugins) {
  for (const [name, version] of Object.entries(resolvedByPlugin(plugin))) {
    if (!installed.has(name)) installed.set(name, new Set())
    installed.get(name).add(version)
  }
}
for (const [name, versions] of installed) {
  for (const version of versions) {
    if (version === null) fail(`${name} is declared but not installed (run pnpm install)`)
    else if (version !== DSH_BASELINE) fail(`${name} resolves to ${version}, expected ${DSH_BASELINE}`)
  }
}
note(`installed DSH packages: ${installed.size} names, all ${DSH_BASELINE}`)

// 7. The release-age allowlist and the lockfile agree exactly.
const allowances = readAllowances(workspaceSource)
const allowanceSet = new Set(allowances)
if (allowanceSet.size !== allowances.length) fail('pnpm-workspace.yaml contains duplicate release-age entries')
const locked = new Set([...readLockedPackages(readFileSync(LOCKFILE, 'utf8'))]
  .filter(entry => isAllowlisted(entry.slice(0, entry.lastIndexOf('@')))))
const missing = [...locked].filter(entry => !allowanceSet.has(entry)).sort()
// stale 只校验家族内条目：cosmokit / cordis-plugin-* 等家族外豁免是
// 「raised by hand」、只服务 pnpm 供应链校验（minimumReleaseAgeExclude 的
// 原生读者是 pnpm install），它们不出现在 `locked`（家族过滤后的 lockfile
// 视图）是设计事实而非漂移——对它们做 stale 断言属于越权误报。
// 0.3.0-rc.2 解析集首次出现「家族外包处于发布冷却期」才撞出该误报。
const stale = allowances
  .filter(entry => !locked.has(entry) && isAllowlisted(entry.slice(0, entry.lastIndexOf('@'))))
  .sort()
for (const entry of missing) fail(`release-age allowlist is missing ${entry}`)
for (const entry of stale) fail(`release-age allowlist has stale ${entry}`)
note(`release-age allowlist: ${allowances.length} entries, lockfile ${locked.size} relevant packages`)

// 8. The removed plugin stays removed.
if (existsSync(join(PLUGINS_ROOT, 'git-graph-multi'))) fail('plugins/git-graph-multi still exists')
const suspect = ['README.md', 'AGENTS.md']
for (const entry of readdirSync(join(REPO_ROOT, 'scripts'), { withFileTypes: true })) {
  // 本检查器自己的匹配模式就是这些字面量，不能把自己判成残留引用。
  if (entry.isFile() && /\.(?:mjs|js)$/u.test(entry.name) && entry.name !== 'check-dsh-baseline.mjs') {
    suspect.push(join('scripts', entry.name))
  }
}
for (const file of suspect) {
  const text = readFileSync(join(REPO_ROOT, file), 'utf8')
  if (/dsh-plugin-git-graph-multi|dsh-multi-repo-git-graph|git-graph-multi/u.test(text)) {
    fail(`${file} still references the removed git-graph plugin`)
  }
}

// 9. The Node toolchain is declared at exactly one point and CI derives from it.
//
// 根 `package.json#volta.node` 是 Node 工具链的唯一声明点：本地 volta 与
// `actions/setup-node` 的 `node-version-file: package.json` 都从这里取值。工作流
// 里出现 `node-version:` 字面量即构成第二份声明——上次工具链抬升（24.21.0 →
// 26.13.1）就是靠这条门禁防「pin 改了、CI 没跟」的漂移。fail-closed：没有
// workflow 文件、或没有任何作业声明 `node-version-file: package.json`，同样失败。
const rootManifest = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
const declaredNode = rootManifest.volta?.node
if (typeof declaredNode !== 'string' || !/^\d+\.\d+\.\d+$/u.test(declaredNode)) {
  fail(`package.json#volta.node is "${String(declaredNode)}", expected an exact "x.y.z"`)
} else {
  const workflowsDir = join(REPO_ROOT, '.github', 'workflows')
  const workflowFiles = existsSync(workflowsDir)
    ? readdirSync(workflowsDir, { withFileTypes: true }).filter(entry => entry.isFile() && /\.ya?ml$/u.test(entry.name)).map(entry => entry.name)
    : []
  if (workflowFiles.length === 0) fail('.github/workflows contains no workflow files')
  let derivesFromPin = 0
  for (const name of workflowFiles) {
    const lines = readFileSync(join(workflowsDir, name), 'utf8').split('\n')
    for (const line of lines) {
      if (/^\s*node-version:/u.test(line)) fail(`.github/workflows/${name} pins a literal "${line.trim()}" (use node-version-file: package.json)`)
      if (/^\s*node-version-file:\s*package\.json\s*$/u.test(line)) derivesFromPin += 1
    }
  }
  if (derivesFromPin === 0) fail('no workflow derives Node from package.json (expected `node-version-file: package.json` under actions/setup-node)')
  note(`node toolchain: ${declaredNode} (package.json#volta.node), CI derives from it`)
}

// 10. The baseline literal is declared at exactly one point, and every runtime
//     copy imports that single source. A second `export const DSH_BASELINE =`
//     anywhere in code files is exactly the dual-source drift ADR-0009 settled:
//     the upgrade lane rewrites the first textual occurrence and nothing else,
//     so a stray literal would silently stop being the truth. Declaration
//     matching is anchored to line starts so the upgrade script's own rewrite
//     regex (a `/…/` literal inside an expression) never trips it. Declaration
//     files (`.d.*ts`) carry no values and are skipped, as are build artifacts
//     (`lib/` / `dist/` / `artifacts/` / `node_modules`).
/** 递归收集一个目录树下的代码文件（跳过构建产物、依赖与声明文件）。 */
function collectCodeFiles(root, out = []) {
  if (!existsSync(root)) return out
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name)
    if (entry.isDirectory()) {
      // `lib` 只在包目录（plugins/ 或 tooling/ 之下）是构建产物；`scripts/lib/`
      // 这类源码目录名恰好也叫 lib，必须继续扫描（红队验证过一刀切的漏扫）。
      const inPackage = /[/\\](?:plugins|tooling)[/\\]/u.test(full)
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'artifacts') continue
      if (entry.name === 'lib' && inPackage) continue
      collectCodeFiles(full, out)
    } else if (entry.isFile() && /\.(?:[cm]?[jt]s)$/u.test(entry.name) && !/\.d\.[cm]?ts$/u.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

const SINGLE_SOURCE = join(REPO_ROOT, 'scripts', 'dsh-baseline.mjs')
const DECLARATION_PATTERN = /^export\s+const\s+DSH_BASELINE\s*=/mu
const IMPORT_PATTERN = /from\s+'[^']*\/scripts\/dsh-baseline\.mjs'/u
const codeRoots = [
  join(REPO_ROOT, 'scripts'),
  ...plugins.map(plugin => join(plugin.dir, 'src')),
  ...plugins.map(plugin => join(plugin.dir, 'scripts')),
  join(REPO_ROOT, 'tooling'),
  join(REPO_ROOT, 'templates'),
].filter(root => existsSync(root))
for (const root of codeRoots) {
  for (const file of collectCodeFiles(root)) {
    if (file === SINGLE_SOURCE) continue
    if (DECLARATION_PATTERN.test(readFileSync(file, 'utf8'))) {
      fail(`${file} declares a second DSH_BASELINE literal (import scripts/dsh-baseline.mjs instead)`)
    }
  }
}
for (const plugin of plugins) {
  const runtimeGate = join(plugin.dir, 'src', 'compat', 'dsh-version.ts')
  if (!existsSync(runtimeGate)) continue
  const source = readFileSync(runtimeGate, 'utf8')
  if (!IMPORT_PATTERN.test(source)) {
    fail(`${plugin.manifest.name}: src/compat/dsh-version.ts must import DSH_BASELINE from scripts/dsh-baseline.mjs`)
  }
}
note(`baseline literal: single source scripts/dsh-baseline.mjs (${codeRoots.length} code roots scanned)`)

// 11. Release versioning contract: plugin manifests are pinned at "0.0.0" — the
//     install anchor is the git tag, the release version lives only in the root
//     manifest (and therefore the tag); DSH exemption keys stay stable at
//     `<pkg>@0.0.0` across releases. The root manifest itself must be exact semver.
const rootVersion = rootManifest.version
if (typeof rootVersion !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.]+)?$/u.test(rootVersion)) {
  fail(`package.json#version is "${String(rootVersion)}", expected an exact semver`)
}
for (const plugin of plugins) {
  if (plugin.manifest.version !== '0.0.0') {
    fail(`${plugin.manifest.name}: version is ${JSON.stringify(plugin.manifest.version ?? null)}, expected "0.0.0" (release version lives only in the root manifest and the git tag)`)
  }
}
note(`release contract: root package.json ${rootVersion}, ${plugins.length} plugins pinned at 0.0.0`)

for (const message of notes) console.log(`[dsh:check] ${message}`)

if (failures.length > 0) {
  console.error('\n[dsh:check] the DSH baseline is inconsistent:\n')
  for (const failure of failures) console.error(`  - ${failure}`)
  console.error('\nRun `pnpm install --frozen-lockfile` or reconcile the listed files, then retry.\n')
  process.exit(1)
}

console.log('[dsh:check] baseline, pins, soft ranges, allowlist, lockfile, node toolchain, literal uniqueness and release contract agree')
