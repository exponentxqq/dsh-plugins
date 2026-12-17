/**
 * dsh-plugin-ai-polish 的薄构建入口（双端）。
 *
 * 构建策略全部由 `@dsh-plugins/build-kit` 从包事实推导（`dsh.client.platform` 决定是否
 * 产浏览器半、`exports[*].types` 决定 d.ts 清理策略）；本文件只声明不可推导的旋钮。
 * `cssClassPrefix: 'aip'` 是浏览器半 CSS modules 的作用域类名前缀。
 *
 * 不开 CJS require shim（A7）：宿主侧内联的依赖集（Schemastery / cordis symbols）与
 * web-ux 同类，产物里不出现 CJS `require`；若后续组实测产物出现 `__require` 再开启，
 * 并把实测结果补进本注释（对齐 web-ux 的 `build.mjs`）。
 */
import { buildPlugin } from '@dsh-plugins/build-kit'

await buildPlugin({ root: import.meta.dirname, cssClassPrefix: 'aip' })
