import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import zlib from 'node:zlib'

import fetch, { type Response } from 'node-fetch'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { downloadZip } from '../downloadZip'

vi.mock('node-fetch', () => ({ default: vi.fn() }))

const mockedFetch = vi.mocked(fetch)

const ENGINE_URL = 'https://binaries.prisma.sh/query-engine.gz'
const LAST_MODIFIED = 'Wed, 01 Jan 2025 00:00:00 GMT'

const payload = Buffer.from('fake-engine-binary-contents')
const gzipped = zlib.gzipSync(payload)
const zippedSha256 = crypto.createHash('sha256').update(gzipped).digest('hex')
const sha256 = crypto.createHash('sha256').update(payload).digest('hex')

function checksumResponse(hash: string) {
  return {
    ok: true,
    text: () => Promise.resolve(`${hash}  query-engine.gz\n`),
  } as unknown as Response
}

function engineResponse(body: Readable) {
  return {
    ok: true,
    headers: {
      get: (name: string) => {
        if (name === 'last-modified') return LAST_MODIFIED
        if (name === 'content-length') return String(gzipped.length)
        return null
      },
    },
    body,
  } as unknown as Response
}

function mockFetchForEngine(bodyFactory: () => Readable) {
  mockedFetch.mockImplementation((url) => {
    if (typeof url === 'string' && url.endsWith('.sha256')) {
      return Promise.resolve(checksumResponse(url === `${ENGINE_URL}.sha256` ? zippedSha256 : sha256))
    }
    return Promise.resolve(engineResponse(bodyFactory()))
  })
}

function abortingBody() {
  const body = new Readable({ read() {} })
  body.push(gzipped.subarray(0, 10))
  const error = new Error('aborted') as NodeJS.ErrnoException
  error.code = 'ECONNRESET'
  setImmediate(() => body.destroy(error))
  return body
}

describe('downloadZip', () => {
  beforeEach(() => {
    mockedFetch.mockClear()
  })

  test('downloads and verifies the engine', async () => {
    mockFetchForEngine(() => Readable.from([gzipped]))
    const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'download-zip-')), 'query-engine')

    const result = await downloadZip(ENGINE_URL, target)

    expect(result).toEqual({ lastModified: LAST_MODIFIED, sha256, zippedSha256 })
    expect(fs.readFileSync(target)).toEqual(payload)
  })

  test('a connection reset mid-download rejects through p-retry instead of crashing', async () => {
    mockFetchForEngine(abortingBody)
    const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'download-zip-')), 'query-engine')

    // Before the fix, the rejection of the hash promises inside the async
    // Promise executor became an unhandled rejection that crashed the
    // process on the first attempt, before p-retry could retry (see #31364).
    await expect(downloadZip(ENGINE_URL, target)).rejects.toThrow('aborted')

    const engineCalls = mockedFetch.mock.calls.filter(([url]) => url === ENGINE_URL)
    expect(engineCalls).toHaveLength(3)
  })
})
