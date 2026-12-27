import { randomBytes } from 'node:crypto'

import { defaultTestConfig } from '@prisma/config'
import { createConnection } from 'mysql2/promise'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

const startStudioServerMock = vi.fn((_options: { handler: (request: Request) => Promise<Response> }) => ({
  close: vi.fn(),
}))

vi.mock('../studio-server', () => ({
  STUDIO_SERVER_HOST: '127.0.0.1',
  startStudioServer: startStudioServerMock,
}))

const user = `studio_${randomBytes(4).toString('hex')}`
const password = randomBytes(8).toString('hex')

function getTestUrl(): URL {
  const url = new URL(process.env.TEST_MYSQL_URI!)
  url.pathname = '/information_schema'
  return url
}

async function runAsAdmin(...statements: string[]): Promise<void> {
  const connection = await createConnection({
    uri: getTestUrl().toString(),
    ssl: { rejectUnauthorized: false },
  })

  for (const statement of statements) {
    await connection.query(statement)
  }

  await connection.end()
}

beforeAll(async () => {
  await runAsAdmin(`CREATE USER '${user}'@'%' IDENTIFIED WITH caching_sha2_password BY '${password}'`)
})

afterAll(async () => {
  await runAsAdmin(`DROP USER IF EXISTS '${user}'@'%'`)
})

// The user has to be new: once MySQL has cached a password, it no longer asks for the exchange that newer versions of
// mysql2 refuse without TLS.
test('signs in to MySQL without TLS as a user the server has not seen before', async () => {
  const { Studio } = await import('../Studio')
  const url = getTestUrl()
  url.username = user
  url.password = password

  const result = await Studio.new('prisma').parse(
    ['--browser', 'none', '--port', '5555', '--url', url.toString()],
    defaultTestConfig(),
  )

  expect(result).toBe('')

  const { handler } = startStudioServerMock.mock.calls[0][0]
  const response = await handler(
    new Request('http://localhost:5555/bff', {
      body: JSON.stringify({ procedure: 'query', query: { parameters: ["it's"], sql: 'SELECT ? AS value' } }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    }),
  )

  expect(await response.json()).toEqual([null, [{ value: "it's" }]])
})
