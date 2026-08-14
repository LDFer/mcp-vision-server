import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mimeForPath, resolveImage, sniffMime } from '@deepseek-ai/dsh-mcp-vision-server/src/image.ts'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
const PNG_BASE64 = Buffer.from(PNG).toString('base64')
const MAX = 1024

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sniffMime', () => {
  it('detects png, jpeg, gif and webp magic bytes', () => {
    expect(sniffMime(PNG)).toBe('image/png')
    expect(sniffMime(JPEG)).toBe('image/jpeg')
    expect(sniffMime(GIF)).toBe('image/gif')
    expect(sniffMime(WEBP)).toBe('image/webp')
  })

  it('returns undefined for unknown or too-short bytes', () => {
    expect(sniffMime(new Uint8Array([1, 2, 3, 4]))).toBeUndefined()
    expect(sniffMime(new Uint8Array([0x89, 0x50]))).toBeUndefined()
  })
})

describe('mimeForPath', () => {
  it('maps known extensions case-insensitively', () => {
    expect(mimeForPath('/a/b.png')).toBe('image/png')
    expect(mimeForPath('/a/b.jpg')).toBe('image/jpeg')
    expect(mimeForPath('/a/b.jpeg')).toBe('image/jpeg')
    expect(mimeForPath('/a/b.gif')).toBe('image/gif')
    expect(mimeForPath('/a/b.webp')).toBe('image/webp')
    expect(mimeForPath('/a/b.PNG')).toBe('image/png')
  })

  it('returns undefined for unknown extensions', () => {
    expect(mimeForPath('/a/b.txt')).toBeUndefined()
    expect(mimeForPath('/a/b')).toBeUndefined()
  })
})

describe('resolveImage', () => {
  it('decodes a base64 data URL with its declared mime type', async () => {
    const resolved = await resolveImage(`data:image/png;base64,${PNG_BASE64}`, MAX)
    expect(resolved.mimeType).toBe('image/png')
    expect(Buffer.from(resolved.bytes)).toEqual(Buffer.from(PNG))
  })

  it('rejects a malformed data URL', async () => {
    await expect(resolveImage('data:not-a-data-url', MAX)).rejects.toThrow(/data URL 格式/)
  })

  it('rejects an oversized data URL', async () => {
    await expect(resolveImage(`data:image/png;base64,${PNG_BASE64}`, 4)).rejects.toThrow(/大小上限/)
  })

  it('downloads a URL and uses its image content type without parameters', async () => {
    const fetchImpl = vi.fn(async () => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png; charset=utf-8' } }))
    const resolved = await resolveImage('https://example.com/a.png', MAX, fetchImpl)
    expect(fetchImpl).toHaveBeenCalledWith('https://example.com/a.png')
    expect(resolved.mimeType).toBe('image/png')
    expect(Buffer.from(resolved.bytes)).toEqual(Buffer.from(PNG))
  })

  it('falls back to magic sniffing when the URL content type is not an image', async () => {
    const fetchImpl = vi.fn(async () => new Response(PNG, { status: 200, headers: { 'content-type': 'text/plain' } }))
    const resolved = await resolveImage('https://example.com/a.png', MAX, fetchImpl)
    expect(resolved.mimeType).toBe('image/png')
  })

  it('rejects a URL whose bytes are not a recognized image', async () => {
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'text/plain' } }))
    await expect(resolveImage('https://example.com/a.txt', MAX, fetchImpl)).rejects.toThrow(/无法识别图片格式/)
  })

  it('rejects a URL with a non-2xx response', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 404 }))
    await expect(resolveImage('https://example.com/missing.png', MAX, fetchImpl)).rejects.toThrow(/HTTP 404/)
  })

  it('rejects an oversized URL download', async () => {
    const fetchImpl = vi.fn(async () => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } }))
    await expect(resolveImage('https://example.com/big.png', 4, fetchImpl)).rejects.toThrow(/大小上限/)
  })

  it('rejects a URL download that overshoots the limit mid-stream', async () => {
    const fetchImpl = vi.fn(async () => new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3]))
          controller.enqueue(new Uint8Array([4, 5, 6]))
          controller.close()
        },
      }),
      { status: 200, headers: { 'content-type': 'image/png' } },
    ))
    await expect(resolveImage('https://example.com/chunked.png', 4, fetchImpl)).rejects.toThrow(/大小上限/)
  })

  it('rejects a URL whose response has no body', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200, headers: { 'content-type': 'image/png' } }))
    await expect(resolveImage('https://example.com/empty.png', MAX, fetchImpl)).rejects.toThrow(/响应没有内容/)
  })

  it('reads a local file and sniffs its mime type', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vision-image-'))
    try {
      const path = join(dir, 'a.png')
      await writeFile(path, Buffer.from(PNG))
      const resolved = await resolveImage(path, MAX)
      expect(resolved.mimeType).toBe('image/png')
      expect(Buffer.from(resolved.bytes)).toEqual(Buffer.from(PNG))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('falls back to the extension when local bytes are not recognized', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vision-image-'))
    try {
      const path = join(dir, 'a.png')
      await writeFile(path, Buffer.from([1, 2, 3, 4]))
      const resolved = await resolveImage(path, MAX)
      expect(resolved.mimeType).toBe('image/png')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('rejects a local file with unrecognized bytes and extension', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vision-image-'))
    try {
      const path = join(dir, 'a.bin')
      await writeFile(path, Buffer.from([1, 2, 3, 4]))
      await expect(resolveImage(path, MAX)).rejects.toThrow(/无法识别图片格式/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('rejects a missing local file', async () => {
    await expect(resolveImage(join(tmpdir(), 'no-such-vision-file.png'), MAX)).rejects.toThrow(/无法读取图片文件/)
  })

  it('rejects an oversized local file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vision-image-'))
    try {
      const path = join(dir, 'a.png')
      await writeFile(path, Buffer.from(PNG))
      await expect(resolveImage(path, 4)).rejects.toThrow(/大小上限/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
