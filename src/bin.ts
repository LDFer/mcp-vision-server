#!/usr/bin/env node
/**
 * CLI entry for the vision MCP server.
 * @module mcp-vision-server/bin
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { startVisionServer } from './index.ts'

/** Read a `.env` file next to this module, filling only variables that are not already set. */
function loadEnvFileIfPresent(): void {
  const envPath = fileURLToPath(new URL('../.env', import.meta.url))
  let content: string
  try {
    content = readFileSync(envPath, 'utf8')
  } catch {
    return
  }
  for (const line of content.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^\s].*?)\s*$/.exec(line)
    if (match === null) continue
    const key = match[1]
    const value = match[2]
    if (key !== undefined && value !== undefined && process.env[key] === undefined) {
      process.env[key] = value
    }
  }
}

loadEnvFileIfPresent()

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('dsh-mcp-vision-server：MCP 识图服务器（stdio）。环境变量：VISION_API_KEY、VISION_MODEL、VISION_API_BASE_URL、VISION_DEFAULT_PROMPT、VISION_MAX_IMAGE_BYTES、VISION_TIMEOUT_MS（也支持同目录 .env 文件）。')
  process.exit(0)
}

try {
  await startVisionServer(process.env, new StdioServerTransport())
} catch (error) {
  console.error(`dsh-mcp-vision-server: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
