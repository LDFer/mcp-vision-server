/**
 * Keyless stdio e2e: spawns the real bin, drives it with an SDK Client over stdio,
 * and serves the vision API from a stub HTTP server. No API key needed.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const binScript = fileURLToPath(new URL('../src/bin.ts', import.meta.url))
// URL dot-dot resolution treats the base file's own segment as a free pop,
// so one '..' from tests/ lands on the project root.
const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const PNG_DATA_URL = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')}`

interface StubVision {
  url: string
  requests: Array<Record<string, unknown>>
  close: () => Promise<void>
}

async function stubVision(): Promise<StubVision> {
  const requests: Array<Record<string, unknown>> = []
  const server: Server = createServer((request, response) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      requests.push(JSON.parse(body) as Record<string, unknown>)
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ choices: [{ message: { content: '这是一张测试图片。' } }] }))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('stub server did not bind a TCP port')
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    requests,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error)
        else resolve()
      })
    }),
  }
}

function runBin(args: string[], extraEnv: Record<string, string>): {
  child: ChildProcess
  exit: Promise<{ code: number | null; stdout: string; stderr: string }>
} {
  const child = spawn(process.execPath, ['--import', 'tsx', binScript, ...args], {
    cwd: repoRoot,
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
  const exit = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => {
      resolve({ code, stdout, stderr })
    })
  })
  return { child, exit }
}

function withoutVisionEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'VISION_API_KEY' && key !== 'VISION_MODEL' && key !== 'VISION_API_BASE_URL') {
      env[key] = value
    }
  }
  return env
}

describe('dsh-mcp-vision-server stdio', () => {
  it('answers analyze_image over a real stdio connection', async () => {
    const stub = await stubVision()
    try {
      const client = new Client({ name: 'vision-e2e', version: '1.0.0' })
      await client.connect(new StdioClientTransport({
        command: process.execPath,
        args: ['--import', 'tsx', binScript],
        cwd: repoRoot,
        env: {
          ...withoutVisionEnv(),
          VISION_API_KEY: 'test-key',
          VISION_MODEL: 'test-model',
          VISION_API_BASE_URL: stub.url,
        },
      }))
      const { tools } = await client.listTools()
      expect(tools.some(tool => tool.name === 'analyze_image')).toBe(true)
      const result = await client.callTool({ name: 'analyze_image', arguments: { image: PNG_DATA_URL, question: '描述' } }) as {
        content: Array<{ type: string; text?: string }>
      }
      expect(result.content[0]).toMatchObject({ type: 'text', text: '这是一张测试图片。' })
      expect(stub.requests).toHaveLength(1)
      const body = stub.requests[0] as {
        model: string
        messages: Array<{ content: Array<{ type: string; text?: string; image_url?: { url: string } }> }>
      }
      expect(body.model).toBe('test-model')
      expect(body.messages[0]?.content[0]).toMatchObject({ type: 'text', text: '描述' })
      expect(body.messages[0]?.content[1]?.image_url?.url.startsWith('data:image/png;base64,')).toBe(true)
      await client.close()
    } finally {
      await stub.close()
    }
  })

  it('prints usage and exits 0 for --help', async () => {
    const { exit } = runBin(['--help'], {})
    const result = await exit
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('VISION_API_KEY')
  })

  it('fails loud with exit 1 when VISION_API_KEY is missing', async () => {
    const { exit } = runBin([], withoutVisionEnv())
    const result = await exit
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('VISION_API_KEY')
  })
})
