/**
 * OpenAI-compatible vision API client.
 * @module @deepseek-ai/dsh-mcp-vision-server/vision
 */

import type { ResolvedImage } from './image.ts'

/** Input for one vision API request. */
export interface VisionRequest {
  /** OpenAI-compatible API root URL, without trailing slash. */
  apiBaseUrl: string
  /** Bearer token sent to the vision API. */
  apiKey: string
  /** Vision model name. */
  model: string
  /** Text prompt accompanying the image. */
  prompt: string
  /** The image to analyze. */
  image: ResolvedImage
  /** Request timeout in milliseconds. */
  timeoutMs: number
}

function textFromChoices(payload: unknown): string {
  const choices = (payload as { choices?: unknown }).choices
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new Error('视觉模型返回了空结果')
  }
  const first = choices[0] as { message?: { content?: unknown } } | null | undefined
  if (first === null || first === undefined || typeof first !== 'object') {
    throw new Error('视觉模型返回了空结果')
  }
  const content = first.message?.content
  let text = ''
  if (typeof content === 'string') {
    text = content
  } else if (Array.isArray(content)) {
    text = content
      .map(part => (part as { type?: unknown; text?: unknown }).type === 'text' ? (part as { text: string }).text : '')
      .join('')
  }
  if (text === '') throw new Error('视觉模型返回了空结果')
  return text
}

/**
 * Send one image to the vision model and return its text answer.
 * @param request - the request.
 * @param fetchImpl - fetch implementation (defaults to the global fetch).
 * @returns the model's text answer.
 */
export async function analyzeImage(request: VisionRequest, fetchImpl: typeof fetch = fetch): Promise<string> {
  const dataUrl = `data:${request.image.mimeType};base64,${Buffer.from(request.image.bytes).toString('base64')}`
  let response: Response
  try {
    response = await fetchImpl(`${request.apiBaseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${request.apiKey}`,
      },
      body: JSON.stringify({
        model: request.model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: request.prompt },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(request.timeoutMs),
    })
  } catch (error) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('视觉模型 API 请求超时')
    }
    throw new Error(`无法连接视觉模型 API：${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`视觉模型 API 请求失败：HTTP ${response.status}${detail ? `：${detail.slice(0, 200)}` : ''}`)
  }
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new Error('视觉模型返回了无效的响应')
  }
  return textFromChoices(payload)
}
