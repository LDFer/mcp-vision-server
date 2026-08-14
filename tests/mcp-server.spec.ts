import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { TOOL_NAME, createVisionServer, startVisionServer } from '@deepseek-ai/dsh-mcp-vision-server/src/index.ts'
import type { VisionConfig } from '@deepseek-ai/dsh-mcp-vision-server/src/config.ts'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const PNG_DATA_URL = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`

const config: VisionConfig = {
  apiBaseUrl: 'https://api.example.com/v1',
  apiKey: 'secret',
  model: 'vision-model',
  defaultPrompt: '请详细描述这张图片的内容。',
  maxImageBytes: 1024,
  timeoutMs: 5000,
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  const block = result.content[0]
  if (block?.type === 'text' && typeof block.text === 'string') return block.text
  throw new Error(`expected a text block, got ${JSON.stringify(result.content)}`)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createVisionServer', () => {
  async function mount(fetchImpl: typeof fetch): Promise<Client> {
    const server = createVisionServer(config, fetchImpl)
    const pair = InMemoryTransport.createLinkedPair()
    // connect resolves only when the transport closes; keep the server alive
    // for the test body and let `client.close()` settle it.
    void server.connect(pair[1])
    const client = new Client({ name: 'vision-test', version: '1.0.0' })
    await client.connect(pair[0])
    return client
  }

  it('exposes analyze_image with a schema requiring image', async () => {
    const client = await mount(vi.fn<typeof fetch>())
    try {
      const { tools } = await client.listTools()
      const tool = tools.find(entry => entry.name === TOOL_NAME)
      expect(tool).toBeDefined()
      expect(tool?.description).toContain('分析一张图片')
      const schema = tool?.inputSchema as { required?: string[]; properties?: Record<string, unknown> }
      expect(schema.required).toContain('image')
      expect(schema.properties?.image).toBeDefined()
      expect(schema.properties?.question).toBeDefined()
    } finally {
      await client.close()
    }
  })

  it('answers with the model text using the default prompt', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ choices: [{ message: { content: '一只猫' } }] }))
    const client = await mount(fetchImpl)
    try {
      const result = await client.callTool({ name: TOOL_NAME, arguments: { image: PNG_DATA_URL } }) as {
        content: Array<{ type: string; text?: string }>
      }
      expect(textOf(result)).toBe('一只猫')
      const body = JSON.parse((fetchImpl.mock.calls[0] as [string, RequestInit])[1]?.body as string) as {
        messages: Array<{ content: Array<{ text?: string }> }>
      }
      expect(body.messages[0]?.content[0]?.text).toBe(config.defaultPrompt)
    } finally {
      await client.close()
    }
  })

  it('forwards the caller question as the prompt', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ choices: [{ message: { content: '蓝色' } }] }))
    const client = await mount(fetchImpl)
    try {
      const result = await client.callTool({ name: TOOL_NAME, arguments: { image: PNG_DATA_URL, question: '主色是什么？' } }) as { content: Array<{ type: string; text?: string }> }
      expect(textOf(result)).toBe('蓝色')
      const body = JSON.parse((fetchImpl.mock.calls[0] as [string, RequestInit])[1]?.body as string) as {
        messages: Array<{ content: Array<{ text?: string }> }>
      }
      expect(body.messages[0]?.content[0]?.text).toBe('主色是什么？')
    } finally {
      await client.close()
    }
  })

  it('returns isError with a readable message when the image cannot be read', async () => {
    const client = await mount(vi.fn<typeof fetch>())
    try {
      const result = await client.callTool({ name: TOOL_NAME, arguments: { image: '/no/such/file.png' } }) as {
        content: Array<{ type: string; text?: string }>
        isError?: boolean
      }
      expect(result.isError).toBe(true)
      expect(textOf(result)).toContain('无法读取图片文件')
    } finally {
      await client.close()
    }
  })

  it('returns isError when the image URL is not an image', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'text/plain' } }))
    const client = await mount(fetchImpl)
    try {
      const result = await client.callTool({ name: TOOL_NAME, arguments: { image: 'https://example.com/a.txt' } }) as {
        content: Array<{ type: string; text?: string }>
        isError?: boolean
      }
      expect(result.isError).toBe(true)
      expect(textOf(result)).toContain('无法识别图片格式')
    } finally {
      await client.close()
    }
  })

  it('returns isError when the handler catches a non-Error throw', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => { throw 'boom' })
    const client = await mount(fetchImpl)
    try {
      const result = await client.callTool({ name: TOOL_NAME, arguments: { image: 'https://example.com/a.png' } }) as {
        content: Array<{ type: string; text?: string }>
        isError?: boolean
      }
      expect(result.isError).toBe(true)
      expect(textOf(result)).toBe('boom')
    } finally {
      await client.close()
    }
  })

  it('analyzes an image URL whose content type has no parameters', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } }))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '猫' } }] }))
    const client = await mount(fetchImpl)
    try {
      const result = await client.callTool({ name: TOOL_NAME, arguments: { image: 'https://example.com/a.png' } }) as {
        content: Array<{ type: string; text?: string }>
      }
      expect(textOf(result)).toBe('猫')
    } finally {
      await client.close()
    }
  })
})

describe('startVisionServer', () => {
  it('loads config, connects the transport, and serves analyze_image', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ choices: [{ message: { content: '测试回答' } }] }))
    vi.stubGlobal('fetch', fetchImpl)
    const pair = InMemoryTransport.createLinkedPair()
    const startPromise = startVisionServer({
      VISION_API_KEY: 'secret',
      VISION_MODEL: 'vision-model',
      VISION_API_BASE_URL: 'https://api.example.com/v1',
    }, pair[1])
    const client = new Client({ name: 'vision-test', version: '1.0.0' })
    await client.connect(pair[0])
    const result = await client.callTool({ name: TOOL_NAME, arguments: { image: PNG_DATA_URL } }) as {
      content: Array<{ type: string; text?: string }>
    }
    expect(textOf(result)).toBe('测试回答')
    await client.close()
    await expect(startPromise).resolves.toBeUndefined()
  })

  it('rejects when configuration is invalid', async () => {
    const pair = InMemoryTransport.createLinkedPair()
    await expect(startVisionServer({ VISION_MODEL: 'm' }, pair[1])).rejects.toThrow(/VISION_API_KEY/)
  })
})
