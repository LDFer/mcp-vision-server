/**
 * Vision MCP server: registers the `analyze_image` tool.
 * @module @deepseek-ai/dsh-mcp-vision-server
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { z } from 'zod'
import { loadConfig, type VisionConfig } from './config.ts'
import { resolveImage } from './image.ts'
import { analyzeImage } from './vision.ts'

/** MCP tool name exposed to clients. */
export const TOOL_NAME = 'analyze_image'

/** Model-visible tool description; pinned verbatim in the README. */
export const TOOL_DESCRIPTION = '分析一张图片：传入图片 URL、本地绝对路径或 data URL（base64），可附带问题；返回视觉模型的文字回答。'

/**
 * Create an MCP server exposing the `analyze_image` tool.
 * @param config - resolved vision configuration.
 * @param fetchImpl - fetch implementation for image download and vision calls (defaults to the global fetch).
 * @returns the configured MCP server.
 */
export function createVisionServer(config: VisionConfig, fetchImpl: typeof fetch = fetch): McpServer {
  const server = new McpServer({ name: 'dsh-mcp-vision-server', version: '1.0.0' })
  server.registerTool(TOOL_NAME, {
    title: 'Analyze Image',
    description: TOOL_DESCRIPTION,
    inputSchema: {
      image: z.string().describe('图片来源：http(s) URL、本地绝对路径或 data:image/...;base64,...'),
      question: z.string().optional().describe('可选问题；缺省时默认要求描述图片'),
    },
  }, async ({ image, question }) => {
    try {
      const resolved = await resolveImage(image, config.maxImageBytes, fetchImpl)
      const text = await analyzeImage({
        apiBaseUrl: config.apiBaseUrl,
        apiKey: config.apiKey,
        model: config.model,
        prompt: question ?? config.defaultPrompt,
        image: resolved,
        timeoutMs: config.timeoutMs,
      }, fetchImpl)
      return { content: [{ type: 'text', text }] }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { content: [{ type: 'text', text: message }], isError: true }
    }
  })
  return server
}

/**
 * Load configuration and start the vision MCP server on the given transport.
 * @param env - environment to read.
 * @param transport - MCP transport; the CLI passes `StdioServerTransport`.
 * @returns a promise that settles once the server stops.
 */
export async function startVisionServer(env: NodeJS.ProcessEnv, transport: Transport): Promise<void> {
  const server = createVisionServer(loadConfig(env))
  await server.connect(transport)
}
