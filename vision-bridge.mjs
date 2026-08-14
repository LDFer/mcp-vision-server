#!/usr/bin/env node
/**
 * Vision Bridge — OpenAI-compatible strip proxy that gives text-only models
 * image input through the mcp-vision-server.
 *
 * Pattern: paste-image strip proxy (see tkr520521/codex-vision-bridge and
 * fabkho/pi-vision-bridge). Requests that carry image parts are analyzed by
 * the vision MCP server (grok-4.6 per .env) and answered with the text
 * description; text-only requests pass through unchanged to the real
 * text-only model upstream. Fail-open: a vision failure falls back to
 * passthrough instead of breaking the request.
 *
 * Point a pi-ai provider at http://127.0.0.1:8787/v1 and declare the model
 * with `input: [text, image]`.
 */

import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const root = fileURLToPath(new URL('.', import.meta.url))

/** Fill process.env from a KEY=VALUE file next to this script, never overriding existing values. */
function loadEnvFileIfPresent() {
  try {
    const content = readFileSync(fileURLToPath(new URL('vision-bridge.env', import.meta.url)), 'utf8')
    for (const line of content.split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^\s].*?)\s*$/.exec(line)
      if (match === null) continue
      const key = match[1]
      const value = match[2]
      if (key !== undefined && value !== undefined && process.env[key] === undefined) {
        process.env[key] = value
      }
    }
  } catch {
    // No vision-bridge.env — rely on the ambient environment.
  }
}

loadEnvFileIfPresent()

const PORT = Number(process.env.VISION_BRIDGE_PORT ?? 8787)
const OPENCODE_BASE = process.env.OPENCODE_BASE_URL ?? 'https://opencode.ai/zen/go/v1'
const OPENCODE_KEY = process.env.OPENCODE_GO_API_KEY ?? ''
const MCP_BIN = process.env.VISION_BRIDGE_MCP_BIN ?? fileURLToPath(new URL('lib/bin.js', import.meta.url))

/** Collect the text parts and image-url parts of one chat.completions message list. */
function collectParts(body) {
  const texts = []
  const images = []
  const messages = Array.isArray(body.messages) ? body.messages : []
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue
    const content = message.content
    if (typeof content === 'string') {
      if (content.length > 0) texts.push(content)
      continue
    }
    if (!Array.isArray(content)) continue
    for (const part of content) {
      if (!part || typeof part !== 'object') continue
      if (part.type === 'text' && typeof part.text === 'string' && part.text.length > 0) {
        texts.push(part.text)
      } else if (part.type === 'image_url' && typeof part.image_url?.url === 'string') {
        images.push(part.image_url.url)
      }
    }
  }
  return { texts, images }
}

/** Ask the vision MCP server to analyze one or more images, returning the joined text answers. */
async function analyzeImages(images, question) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_BIN],
    cwd: root,
    env: { ...process.env },
  })
  const client = new Client({ name: 'vision-bridge', version: '1.0.0' })
  await client.connect(transport)
  try {
    const answers = []
    for (const image of images) {
      const result = await client.callTool({
        name: 'analyze_image',
        arguments: question === undefined ? { image } : { image, question },
      })
      const text = result.content
        .filter(block => block.type === 'text' && block.text !== undefined)
        .map(block => block.text)
        .join('\n')
      if (text.length > 0) answers.push(text)
    }
    if (answers.length === 0) throw new Error('vision MCP returned no text')
    return answers.join('\n')
  } finally {
    await client.close()
  }
}

/** Forward a request unchanged to the upstream text-only gateway and relay the response. */
async function passthrough(body, clientRes) {
  const parsed = JSON.parse(body)
  const upstream = await fetch(`${OPENCODE_BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${OPENCODE_KEY}`,
      ...(parsed.stream === true ? { accept: 'text/event-stream' } : {}),
    },
    body,
  })
  const contentType = upstream.headers.get('content-type') ?? 'application/json'
  clientRes.writeHead(upstream.status, { 'content-type': contentType })
  if (upstream.body === null) {
    clientRes.end()
    return
  }
  const reader = upstream.body.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    clientRes.write(value)
  }
  clientRes.end()
}

/** A non-streaming completion carrying the vision answer. */
function completionBody(model, content) {
  const now = Math.floor(Date.now() / 1000)
  return {
    id: `chatcmpl-vision-bridge-${now}`,
    object: 'chat.completion',
    created: now,
    model,
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  }
}

/** A single-answer SSE stream carrying the vision answer. */
function streamAnswer(model, content, clientRes) {
  const now = Math.floor(Date.now() / 1000)
  const id = `chatcmpl-vision-bridge-${now}`
  const chunk = (delta, finishReason) =>
    `data: ${JSON.stringify({
      id,
      object: 'chat.completion.chunk',
      created: now,
      model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    })}\n\n`
  clientRes.writeHead(200, { 'content-type': 'text/event-stream' })
  clientRes.write(chunk({ role: 'assistant', content: '' }, null))
  clientRes.write(chunk({ content }, null))
  clientRes.write(chunk({}, 'stop'))
  clientRes.end('data: [DONE]\n\n')
}

const server = createServer((req, clientRes) => {
  if (req.method === 'GET' && req.url === '/v1/models') {
    clientRes.writeHead(200, { 'content-type': 'application/json' })
    clientRes.end(JSON.stringify({
      object: 'list',
      data: [{ id: 'deepseek-v4-flash', object: 'model', owned_by: 'vision-bridge' }],
    }))
    return
  }
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
    clientRes.writeHead(404, { 'content-type': 'application/json' })
    clientRes.end(JSON.stringify({ error: { message: 'not found', type: 'invalid_request_error' } }))
    return
  }

  let body = ''
  req.setEncoding('utf8')
  req.on('data', (chunk) => { body += chunk })
  req.on('end', () => {
    let parsed
    try {
      parsed = JSON.parse(body)
    } catch {
      clientRes.writeHead(400, { 'content-type': 'application/json' })
      clientRes.end(JSON.stringify({ error: { message: 'invalid JSON body', type: 'invalid_request_error' } }))
      return
    }
    const { texts, images } = collectParts(parsed)
    const model = typeof parsed.model === 'string' ? parsed.model : 'deepseek-v4-flash'
    const stream = parsed.stream === true

    const respondWithError = (message) => {
      if (!clientRes.headersSent) {
        clientRes.writeHead(502, { 'content-type': 'application/json' })
        clientRes.end(JSON.stringify({ error: { message, type: 'server_error' } }))
      } else {
        clientRes.end()
      }
    }

    if (images.length > 0) {
      void (async () => {
        try {
          const question = texts.join('\n').trim() || undefined
          const content = await analyzeImages(images, question)
          if (stream) streamAnswer(model, content, clientRes)
          else {
            clientRes.writeHead(200, { 'content-type': 'application/json' })
            clientRes.end(JSON.stringify(completionBody(model, content)))
          }
        } catch (error) {
          console.error(`[vision-bridge] vision failed (${error instanceof Error ? error.message : String(error)}); failing open to passthrough`)
          try {
            await passthrough(body, clientRes)
          } catch (forwardError) {
            respondWithError(String(forwardError))
          }
        }
      })()
    } else {
      void passthrough(body, clientRes).catch((forwardError) => {
        respondWithError(String(forwardError))
      })
    }
  })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`vision-bridge listening on http://127.0.0.1:${PORT}/v1 (upstream ${OPENCODE_BASE}, mcp ${MCP_BIN})`)
})
