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

// The CI jobs for macOS and Windows have no MySQL server.
const testWithMySQL = test.skipIf(process.platform !== 'linux')

async function runAsAdmin(...statements: string[]): Promise<void> {
  const connection = await createConnection({
    uri: process.env.TEST_MYSQL_URI,
    ssl: { rejectUnauthorized: false },
  })

  for (const statement of statements) {
    await connection.query(statement)
  }

  await connection.end()
}

beforeAll(async () => {
  if (process.platform === 'linux') {
    await runAsAdmin(
      `CREATE USER '${user}'@'%' IDENTIFIED WITH caching_sha2_password BY '${password}'`,
      `GRANT SELECT ON *.* TO '${user}'@'%'`,
    )
  }
})

afterAll(async () => {
  if (process.platform === 'linux') {
    await runAsAdmin(`DROP USER IF EXISTS '${user}'@'%'`)
  }
})

// The user has to be new: once MySQL has cached a password, it no longer asks for the exchange that newer versions of
// mysql2 refuse without TLS.
testWithMySQL('signs in to MySQL without TLS as a user the server has not seen before', async () => {
  const { Studio } = await import('../Studio')
  const url = new URL(process.env.TEST_MYSQL_URI!)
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
