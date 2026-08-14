/**
 * Image source resolution: URL download, local file read, or base64 data URL.
 * @module @deepseek-ai/dsh-mcp-vision-server/image
 */

import { readFile } from 'node:fs/promises'

/** Bytes and MIME type of a resolved image. */
export interface ResolvedImage {
  /** Raw image bytes. */
  bytes: Uint8Array
  /** MIME type such as `image/png`. */
  mimeType: string
}

const DATA_URL_PATTERN = /^data:([^;,]+);base64,(.+)$/

/**
 * Detect the MIME type of image bytes from their magic header.
 * @param bytes - image bytes.
 * @returns the MIME type, or undefined when unrecognized.
 */
export function sniffMime(bytes: Uint8Array): string | undefined {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif'
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp'
  return undefined
}

const EXTENSION_MIME: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

/**
 * Map a file extension to its image MIME type.
 * @param path - local file path.
 * @returns the MIME type, or undefined when the extension is unknown.
 */
export function mimeForPath(path: string): string | undefined {
  const lower = path.toLowerCase()
  for (const [extension, mime] of Object.entries(EXTENSION_MIME)) {
    if (lower.endsWith(extension)) return mime
  }
  return undefined
}

function ensureSize(bytes: Uint8Array, maxBytes: number): void {
  if (bytes.byteLength > maxBytes) {
    throw new Error(`图片超过大小上限 ${maxBytes} 字节`)
  }
}

/** Read a body stream into bytes, aborting once accumulated bytes exceed `maxBytes`. */
async function readBounded(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    total += chunk.value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new Error(`图片超过大小上限 ${maxBytes} 字节`)
    }
    chunks.push(chunk.value)
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

/**
 * Resolve an image reference into bytes and MIME type.
 * Accepts an http(s) URL, a local absolute path, or a `data:<mime>;base64,<data>` URL.
 * @param image - the image reference.
 * @param maxBytes - upper bound on accepted image bytes.
 * @param fetchImpl - fetch implementation (defaults to the global fetch).
 * @returns the resolved bytes and MIME type.
 */
export async function resolveImage(
  image: string,
  maxBytes: number,
  fetchImpl: typeof fetch = fetch,
): Promise<ResolvedImage> {
  if (image.startsWith('data:')) {
    const match = DATA_URL_PATTERN.exec(image)
    const mimeType = match?.[1]
    const data = match?.[2]
    if (mimeType === undefined || data === undefined) {
      throw new Error('无法解析图片：data URL 格式必须为 data:<mime>;base64,<data>')
    }
    const bytes = Buffer.from(data, 'base64')
    ensureSize(bytes, maxBytes)
    return { bytes, mimeType }
  }
  if (image.startsWith('http://') || image.startsWith('https://')) {
    const response = await fetchImpl(image)
    if (!response.ok) throw new Error(`无法获取图片：HTTP ${response.status}`)
    const body = response.body
    if (body === null) throw new Error('无法获取图片：响应没有内容')
    const bytes = await readBounded(body, maxBytes)
    const declared = response.headers.get('content-type')
    if (declared !== null && declared.startsWith('image/')) {
      const semicolon = declared.indexOf(';')
      const mimeType = semicolon === -1 ? declared : declared.slice(0, semicolon)
      return { bytes, mimeType }
    }
    const mimeType = sniffMime(bytes)
    if (!mimeType) throw new Error('无法识别图片格式')
    return { bytes, mimeType }
  }
  let bytes: Uint8Array
  try {
    bytes = await readFile(image)
  } catch {
    throw new Error(`无法读取图片文件：${image}`)
  }
  ensureSize(bytes, maxBytes)
  const mimeType = sniffMime(bytes) ?? mimeForPath(image)
  if (!mimeType) throw new Error('无法识别图片格式')
  return { bytes, mimeType }
}
