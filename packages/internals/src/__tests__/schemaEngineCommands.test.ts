import fs from 'node:fs'
import path from 'node:path'

import { serialize } from '@prisma/get-platform/src/test-utils/vitest-snapshot-serializer'
import tempy from 'tempy'
import { describe, expect, test, vi } from 'vitest'

import { credentialsToUri, uriToCredentials } from '../convertCredentials'
import {
  canConnectToDatabase,
  createDatabase,
  dropDatabase,
  execaCommand,
  formatSchemaEngineError,
  parseJsonFromStderr,
  type SchemaEngineLogLine,
} from '../schemaEngineCommands'

if (process.env.CI) {
  // 5s is often not enough for the "postgresql - create database" test on macOS CI.
  vi.setConfig({ testTimeout: 60_000 })
}

const testIf = (condition: boolean) => (condition ? test : test.skip)

describe('execaCommand', () => {
  test('check if connection string is in error', async () => {
    try {
      await execaCommand({
        connectionString: 'postgresql://user:mysecret@localhost',
        cwd: process.cwd(),
        schemaEnginePath: undefined,
        engineCommandName: 'drop-database',
      })
    } catch (e) {
      const message = e.message as string
      expect(message.includes('mysecret')).toBeFalsy()
      expect(message.includes('<REDACTED>')).toBeTruthy()
    }
  })
})

describe('formatSchemaEngineError', () => {
  const log = (message: string): SchemaEngineLogLine => ({
    timestamp: '2021-06-11T15:35:34.084486+00:00',
    level: 'ERROR',
    target: 'schema_engine::logger',
    fields: { message },
  })
  const failure = { stderr: 'raw stderr', exitCode: 1, signal: undefined }
  const fallback = 'The schema engine stopped with exit code 1 and logged no error message. Its stderr was:\nraw stderr'

  test('joins messages from multiple log lines', () => {
    expect(formatSchemaEngineError([log('first'), log('second')], failure)).toBe('first\nsecond')
  })

  test('falls back to the exit code and raw stderr when there are no log lines', () => {
    expect(formatSchemaEngineError([], failure)).toBe(fallback)
  })

  test('falls back to the exit code and raw stderr when log lines have empty messages', () => {
    expect(formatSchemaEngineError([log('')], failure)).toBe(fallback)
  })

  test('falls back to the exit code and raw stderr when log lines have whitespace-only messages', () => {
    expect(formatSchemaEngineError([log('   ')], failure)).toBe(fallback)
  })

  test('reports the signal when the engine was killed', () => {
    expect(formatSchemaEngineError([], { ...failure, signal: 'SIGKILL' })).toBe(
      'The schema engine stopped with signal SIGKILL and logged no error message. Its stderr was:\nraw stderr',
    )
  })
})

describe('parseJsonFromStderr', () => {
  test('does not throw on a single-line stderr with a trailing newline', () => {
    // stderr.split(/\r?\n/).slice(1) on "real error\n" leaves [''], which used to
    // reach JSON.parse('') and throw before formatSchemaEngineError's fallback ever ran.
    expect(parseJsonFromStderr('real error\n')).toEqual([])
  })

  test('does not throw on a single-line stderr with no trailing newline', () => {
    expect(parseJsonFromStderr('real error')).toEqual([])
  })
})

describe('canConnectToDatabase', () => {
  test('sqlite - can', async () => {
    await expect(canConnectToDatabase('file:./introspection/blog.db', __dirname)).resolves.toEqual(true)
  })

  test('sqlite - cannot', async () => {
    await expect(canConnectToDatabase('file:./doesnotexist.db')).resolves.toMatchInlineSnapshot(`
      {
        "code": "P1003",
        "message": "Database \`doesnotexist.db\` does not exist",
      }
    `)
  })

  test('postgresql - server does not exist', async () => {
    await expect(
      canConnectToDatabase('postgresql://johndoe:randompassword@doesnotexist:5432/mydb?schema=public', __dirname),
    ).resolves.toMatchInlineSnapshot(`
      {
        "code": "P1001",
        "message": "Can't reach database server at \`doesnotexist:5432\`

      Please make sure your database server is running at \`doesnotexist:5432\`.",
      }
    `)
  }, 10_000)

  testIf(process.platform !== 'win32')('engine that writes one stderr line and exits 1', async () => {
    const dir = tempy.directory()
    const schemaEnginePath = path.join(dir, 'schema-engine')
    fs.writeFileSync(schemaEnginePath, "#!/bin/sh\necho 'Starting schema engine CLI' >&2\nexit 1\n", { mode: 0o755 })

    await expect(canConnectToDatabase('file:./dev.db', dir, schemaEnginePath)).rejects.toThrow(
      'Schema engine error:\nThe schema engine stopped with exit code 1 and logged no error message. Its stderr was:\nStarting schema engine CLI',
    )
  })
})

describe('createDatabase', () => {
  test('sqlite - already exists', async () => {
    await expect(createDatabase('file:./introspection/blog.db', __dirname)).resolves.toEqual(false)
  })

  test('sqlite - file does not exists', async () => {
    await expect(createDatabase('file:./doesnotexist.db', tempy.directory())).resolves.toEqual(true)
  })

  testIf(!process.env.PRISMA_SCHEMA_ENGINE_BINARY)(
    'sqlite - invalid cwd (file path instead of directory)',
    async () => {
      expect.assertions(1)
      try {
        await createDatabase('file:./doesnotexist.db', tempy.file())
      } catch (e) {
        expect(serialize(e)).toMatchInlineSnapshot(`
          ""Schema engine exited. Error: Command failed with ENOENT: /engines/schema-engine-TEST_PLATFORM --datasource {"url":"<REDACTED>"} cli can-connect-to-database
          spawn /engines/schema-engine-TEST_PLATFORM ENOENT""
        `)
      }
    },
  )

  test('postgresql - create database', async () => {
    const uri = process.env.TEST_POSTGRES_URI!.replace('tests', 'tests-createDatabase')
    const credentials = uriToCredentials(uri)
    credentials.database = 'can-create-a-db'
    const uriFromCredentials = credentialsToUri(credentials)
    try {
      await dropDatabase(uriFromCredentials, __dirname)
    } catch (e) {}
    await expect(createDatabase(uriFromCredentials, __dirname)).resolves.toEqual(true)
  })

  test('postgresql - server does not exist', async () => {
    await expect(createDatabase('postgresql://johndoe:randompassword@doesnotexist:5432/mydb?schema=public', __dirname))
      .rejects.toThrowErrorMatchingInlineSnapshot(`
      [Error: P1001: Can't reach database server at \`doesnotexist:5432\`

      Please make sure your database server is running at \`doesnotexist:5432\`.]
    `)
  }, 30_000)

  test('postgresql - database already exists', async () => {
    const uri = process.env.TEST_POSTGRES_URI!
    const credentials = uriToCredentials(uri)
    credentials.database = 'postgres'
    const uriFromCredentials = credentialsToUri(credentials)
    await expect(createDatabase(uriFromCredentials, __dirname)).resolves.toEqual(false)
  })

  test('mysql - create database', async () => {
    const uri = process.env.TEST_MYSQL_URI!.replace('tests', 'tests-createDatabase')
    const credentials = uriToCredentials(uri)
    credentials.database = 'can-create-a-db'
    const uriFromCredentials = credentialsToUri(credentials)
    try {
      await dropDatabase(uriFromCredentials, __dirname)
    } catch (e) {}
    await expect(createDatabase(uriFromCredentials, __dirname)).resolves.toEqual(true)
  })

  test('mysql - database already exists', async () => {
    const uri = process.env.TEST_MYSQL_URI!.replace('tests', 'tests-createDatabase-already-exists')
    const credentials = uriToCredentials(uri)
    credentials.database = 'alreadyexists'
    const uriFromCredentials = credentialsToUri(credentials)

    try {
      await dropDatabase(uriFromCredentials, __dirname)
    } catch (e) {}
    await expect(createDatabase(uriFromCredentials, __dirname)).resolves.toEqual(true)
    await expect(createDatabase(uriFromCredentials, __dirname)).resolves.toEqual(false)
  })

  testIf(!process.env.TEST_SKIP_MSSQL)('sqlserver - create database', async () => {
    if (!process.env.TEST_MSSQL_JDBC_URI) {
      throw new Error('You must set a value for process.env.TEST_MSSQL_JDBC_URI. See TESTING.md')
    }
    const connectionString = process.env.TEST_MSSQL_JDBC_URI.replace(/database=(.*?);/, 'database=can-create-a-db;')
    try {
      await dropDatabase(connectionString, __dirname)
    } catch (e) {}
    await expect(createDatabase(connectionString, __dirname)).resolves.toEqual(true)
  })

  testIf(!process.env.TEST_SKIP_MSSQL)('sqlserver - database already exists', async () => {
    if (!process.env.TEST_MSSQL_JDBC_URI) {
      throw new Error('You must set a value for process.env.TEST_MSSQL_JDBC_URI. See TESTING.md')
    }
    const connectionString = process.env.TEST_MSSQL_JDBC_URI
    await expect(createDatabase(connectionString, __dirname)).resolves.toEqual(false)
  })

  test('invalid database type', async () => {
    await expect(createDatabase('invalid:somedburl')).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: P1013: The provided database string is invalid. The scheme is not recognized in database URL. Please refer to the documentation in https://pris.ly/d/config-url for constructing a correct connection string. In some cases, certain characters must be escaped. Please check the string for any illegal characters.]`,
    )
  })

  test('empty connection string', async () => {
    await expect(createDatabase('')).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: Connection url is empty. See https://pris.ly/d/config-url]`,
    )
  })
})
