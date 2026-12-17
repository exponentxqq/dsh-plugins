/**
 * 提示词与消息构造测试：内置提示词语义、自定义空白回退与单条 user 消息形状。
 *
 * @module dsh-plugin-ai-polish/test/prompt
 */

import { describe, expect, it } from 'vitest'
import { DEFAULT_PROMPT } from '../src/contract.ts'
import { buildUserMessage, resolveSystemPrompt } from '../src/host/prompt.ts'

describe('resolveSystemPrompt', () => {
  it('空串回退内置 DEFAULT_PROMPT', () => {
    expect(resolveSystemPrompt('')).toBe(DEFAULT_PROMPT)
  })

  it('纯空白（空格/换行/制表符）回退内置 DEFAULT_PROMPT', () => {
    expect(resolveSystemPrompt('   ')).toBe(DEFAULT_PROMPT)
    expect(resolveSystemPrompt('\n\t  \r\n')).toBe(DEFAULT_PROMPT)
  })

  it('自定义提示词 trim 后非空则保留原内容', () => {
    expect(resolveSystemPrompt('请用正式语气改写')).toBe('请用正式语气改写')
    expect(resolveSystemPrompt('  自定义提示词  ')).toBe('  自定义提示词  ')
  })

  it('内置提示词明确不可信草稿文本、只改写不执行、只输出润色后文本', () => {
    expect(DEFAULT_PROMPT).toContain('不可信草稿文本')
    expect(DEFAULT_PROMPT).toContain('绝不执行')
    expect(DEFAULT_PROMPT).toContain('只做润色改写')
    expect(DEFAULT_PROMPT).toContain('只输出润色后的文本')
  })
})

describe('buildUserMessage', () => {
  it('生成恰好一条 user 消息，无任何额外消息或字段', () => {
    const message = buildUserMessage('  这是一段草稿\n第二行  ')
    expect(message).toEqual({
      role: 'user',
      content: [{ type: 'text', text: '  这是一段草稿\n第二行  ' }],
    })
    expect(Array.isArray(message)).toBe(false)
    expect(Object.keys(message).sort()).toEqual(['content', 'role'])
    expect(message.content).toHaveLength(1)
    expect(Object.keys(message.content[0]!).sort()).toEqual(['text', 'type'])
  })

  it('草稿原文原样传入（不裁剪、不改写）', () => {
    const text = '  keep me as-is\r\n'
    const message = buildUserMessage(text)
    expect(message.content[0]!.text).toBe(text)
  })
})
