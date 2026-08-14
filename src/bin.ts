#!/usr/bin/env node
/**
 * CLI entry for the vision MCP server.
 * @module @deepseek-ai/dsh-mcp-vision-server/bin
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { startVisionServer } from './index.ts'

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('dsh-mcp-vision-server：MCP 识图服务器（stdio）。环境变量：VISION_API_KEY、VISION_MODEL、VISION_API_BASE_URL、VISION_DEFAULT_PROMPT、VISION_MAX_IMAGE_BYTES、VISION_TIMEOUT_MS。')
  process.exit(0)
}

try {
  await startVisionServer(process.env, new StdioServerTransport())
} catch (error) {
  console.error(`dsh-mcp-vision-server: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
