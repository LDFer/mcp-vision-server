import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyzeImage, type VisionRequest } from '@deepseek-ai/dsh-mcp-vision-server/src/vision.ts'
import type { ResolvedImage } from '@deepseek-ai/dsh-mcp-vision-server/src/image.ts'

const image: ResolvedImage = { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mimeType: 'image/png' }
const BASE64 = Buffer.from(image.bytes).toString('base64')

function request(overrides: Partial<VisionRequest> = {}): VisionRequest {
  return {
    apiBaseUrl: 'https://api.example.com/v1',
    apiKey: 'secret',
    model: 'vision-model',
    prompt: '描述',
    image,
    timeoutMs: 5000,
    ...overrides,
  }
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('analyzeImage', () => {
  it('sends an OpenAI-compatible chat completion and returns the text answer', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ choices: [{ message: { content: '一只猫' } }] }))
    const text = await analyzeImage(request(), fetchImpl)
    expect(text).toBe('一只猫')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.example.com/v1/chat/completions')
    expect(init.method).toBe('POST')
    const headers = init.headers as Record<string, string>
    expect(headers.authorization).toBe('Bearer secret')
    expect(headers['content-type']).toBe('application/json')
    const body = JSON.parse(init.body as string) as {
      model: string
      messages: Array<{ role: string; content: Array<{ type: string; text?: string; image_url?: { url: string } }> }>
    }
    expect(body.model).toBe('vision-model')
    expect(body.messages[0]?.role).toBe('user')
    expect(body.messages[0]?.content[0]).toMatchObject({ type: 'text', text: '描述' })
    expect(body.messages[0]?.content[1]).toMatchObject({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${BASE64}` },
    })
  })

  it('joins array content parts that are text', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({
      choices: [{ message: { content: [{ type: 'text', text: '甲' }, { type: 'text', text: '乙' }, { type: 'image_url', image_url: { url: 'x' } }] } }],
    }))
    await expect(analyzeImage(request(), fetchImpl)).resolves.toBe('甲乙')
  })

  it('rejects an empty string answer', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ choices: [{ message: { content: '' } }] }))
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/空结果/)
  })

  it('rejects an array answer without text parts', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ choices: [{ message: { content: [{ type: 'image_url', image_url: { url: 'x' } }] } }] }))
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/空结果/)
  })

  it('rejects a non-string, non-array answer', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ choices: [{ message: { content: 42 } }] }))
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/空结果/)
  })

  it('rejects an answer with no choices', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ choices: [] }))
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/空结果/)
  })

  it('rejects an answer whose first choice is null', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ choices: [null] }))
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/空结果/)
  })

  it('rejects an answer whose first choice is a primitive', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ choices: [42] }))
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/空结果/)
  })

  it('rejects a 200 response with a non-JSON body', async () => {
    const fetchImpl = vi.fn(async () => new Response('not json', { status: 200, headers: { 'content-type': 'application/json' } }))
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/无效的响应/)
  })

  it('rejects an answer without a choices array', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}))
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/空结果/)
  })

  it('reports a non-2xx status with a short body detail', async () => {
    const fetchImpl = vi.fn(async () => new Response('rate limited', { status: 429 }))
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/HTTP 429.*rate limited/)
  })

  it('truncates a long error body detail', async () => {
    const body = 'x'.repeat(500)
    const fetchImpl = vi.fn(async () => new Response(body, { status: 500 }))
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/x{200}$/)
  })

  it('reports an error body read failure as a status-only message', async () => {
    const response = {
      ok: false,
      status: 503,
      text: vi.fn(async () => { throw new Error('read failed') }),
    } as unknown as Response
    const fetchImpl = vi.fn(async () => response)
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/HTTP 503$/)
  })

  it('maps a timeout to a readable message', async () => {
    const fetchImpl = vi.fn(async () => { throw new DOMException('timed out', 'TimeoutError') })
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/请求超时/)
  })

  it('wraps a network failure with the reason', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('ECONNREFUSED') })
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/无法连接视觉模型 API：ECONNREFUSED/)
  })

  it('maps a non-Error throw to a readable message', async () => {
    const fetchImpl = vi.fn(async () => { throw 'boom' })
    await expect(analyzeImage(request(), fetchImpl)).rejects.toThrow(/无法连接视觉模型 API：boom/)
  })

  it('uses the global fetch when no implementation is injected', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ choices: [{ message: { content: 'ok' } }] }))
    vi.stubGlobal('fetch', fetchImpl)
    await expect(analyzeImage(request())).resolves.toBe('ok')
  })
})
