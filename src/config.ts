/**
 * Environment-variable configuration for the vision MCP server.
 * @module @deepseek-ai/dsh-mcp-vision-server/config
 */

/** Default OpenAI-compatible API root URL, without trailing slash. */
export const DEFAULT_API_BASE_URL = 'https://api.openai.com/v1'
/** Default prompt used when the caller passes no question. */
export const DEFAULT_PROMPT = '请详细描述这张图片的内容。'
/** Default upper bound on accepted image bytes. */
export const DEFAULT_MAX_IMAGE_BYTES = 20 * 1024 * 1024
/** Default vision API call timeout in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 120_000

/** Resolved vision-server configuration. */
export interface VisionConfig {
  /** OpenAI-compatible API root URL, without trailing slash. */
  apiBaseUrl: string
  /** Bearer token sent to the vision API. */
  apiKey: string
  /** Vision model name. */
  model: string
  /** Prompt used when the caller passes no question. */
  defaultPrompt: string
  /** Upper bound on accepted image bytes. */
  maxImageBytes: number
  /** Vision API call timeout in milliseconds. */
  timeoutMs: number
}

function positiveInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} 必须是正整数，得到 ${JSON.stringify(value)}`)
  }
  return parsed
}

/**
 * Load and validate configuration from environment variables.
 * @param env - environment to read (defaults to `process.env`).
 * @returns the validated configuration.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): VisionConfig {
  const apiKey = env.VISION_API_KEY
  if (!apiKey) throw new Error('缺少环境变量 VISION_API_KEY')
  const model = env.VISION_MODEL
  if (!model) throw new Error('缺少环境变量 VISION_MODEL')
  return {
    apiBaseUrl: env.VISION_API_BASE_URL ?? DEFAULT_API_BASE_URL,
    apiKey,
    model,
    defaultPrompt: env.VISION_DEFAULT_PROMPT ?? DEFAULT_PROMPT,
    maxImageBytes: positiveInt(env.VISION_MAX_IMAGE_BYTES, DEFAULT_MAX_IMAGE_BYTES, 'VISION_MAX_IMAGE_BYTES'),
    timeoutMs: positiveInt(env.VISION_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 'VISION_TIMEOUT_MS'),
  }
}
