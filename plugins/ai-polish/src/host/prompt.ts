/**
 * 提示词与消息构造：宿主半调用 LLM 前的纯函数，无运行时 dsh 依赖。
 *
 * - `resolveSystemPrompt` 决定本次请求的系统提示词（自定义/内置回退）；
 * - `buildUserMessage` 把草稿原文包装成唯一一条 user 消息（无历史、无工具）。
 *
 * @module dsh-plugin-ai-polish/host/prompt
 */

import { DEFAULT_PROMPT } from '../contract.ts'

/**
 * 解析本次润色使用的系统提示词。
 *
 * `custom` 去除首尾空白后非空则使用自定义提示词（原样保留内容），
 * 否则回退内置 {@link DEFAULT_PROMPT}。
 */
export function resolveSystemPrompt(custom: string): string {
  return custom.trim() === '' ? DEFAULT_PROMPT : custom
}

/**
 * 构造单条 user 文本消息。
 *
 * 每次润色只发这一条消息：不带对话历史、不带工具、不带任何额外消息。
 */
export function buildUserMessage(text: string): {
  role: 'user'
  content: { type: 'text'; text: string }[]
} {
  return { role: 'user', content: [{ type: 'text', text }] }
}
