import { describe, expect, it } from 'vitest'
import { DEFAULT_API_BASE_URL, DEFAULT_MAX_IMAGE_BYTES, DEFAULT_PROMPT, DEFAULT_TIMEOUT_MS, loadConfig } from '@deepseek-ai/dsh-mcp-vision-server/src/config.ts'

const baseEnv = { VISION_API_KEY: 'key', VISION_MODEL: 'model' }

describe('loadConfig', () => {
  it('fills defaults when only key and model are set', () => {
    const config = loadConfig({ ...baseEnv })
    expect(config.apiBaseUrl).toBe(DEFAULT_API_BASE_URL)
    expect(config.apiKey).toBe('key')
    expect(config.model).toBe('model')
    expect(config.defaultPrompt).toBe(DEFAULT_PROMPT)
    expect(config.maxImageBytes).toBe(DEFAULT_MAX_IMAGE_BYTES)
    expect(config.timeoutMs).toBe(DEFAULT_TIMEOUT_MS)
  })

  it('reads every overridable value from the environment', () => {
    const config = loadConfig({
      ...baseEnv,
      VISION_API_BASE_URL: 'https://example.com/v1',
      VISION_DEFAULT_PROMPT: '看图说话',
      VISION_MAX_IMAGE_BYTES: '1024',
      VISION_TIMEOUT_MS: '999',
    })
    expect(config.apiBaseUrl).toBe('https://example.com/v1')
    expect(config.defaultPrompt).toBe('看图说话')
    expect(config.maxImageBytes).toBe(1024)
    expect(config.timeoutMs).toBe(999)
  })

  it('rejects a missing VISION_API_KEY', () => {
    expect(() => loadConfig({ VISION_MODEL: 'model' })).toThrow(/VISION_API_KEY/)
  })

  it('rejects a missing VISION_MODEL', () => {
    expect(() => loadConfig({ VISION_API_KEY: 'key' })).toThrow(/VISION_MODEL/)
  })

  it.each([
    { value: 'abc', name: 'VISION_MAX_IMAGE_BYTES' },
    { value: '0', name: 'VISION_MAX_IMAGE_BYTES' },
    { value: '-5', name: 'VISION_MAX_IMAGE_BYTES' },
    { value: '1.5', name: 'VISION_MAX_IMAGE_BYTES' },
    { value: 'abc', name: 'VISION_TIMEOUT_MS' },
  ])('rejects invalid $name=$value', ({ value, name }) => {
    expect(() => loadConfig({ ...baseEnv, [name]: value })).toThrow(/必须是正整数/)
  })
})
