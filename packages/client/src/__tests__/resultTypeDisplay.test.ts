import path from 'node:path'

import ts from 'typescript'
import { describe, expect, test } from 'vitest'

const tsconfig = require('../../../../tsconfig.build.regular.json')

const exportedTypesDir = path.resolve(__dirname, '..', 'runtime', 'core', 'types', 'exported')

/**
 * Type checks `source` as if it was located next to the exported runtime types and returns
 * the type of each top level `declare const` as it would be displayed in an editor hover.
 */
function getDisplayedTypes(source: string): Record<string, string> {
  const fileName = path.join(exportedTypesDir, '__display-test__.ts')
  const options = {
    ...ts.convertCompilerOptionsFromJson(tsconfig.compilerOptions, exportedTypesDir).options,
    noEmit: true,
  }
  const host = ts.createCompilerHost(options)
  const getSourceFile = host.getSourceFile.bind(host)
  host.getSourceFile = (name, languageVersion, ...rest) =>
    name === fileName
      ? ts.createSourceFile(name, source, languageVersion)
      : getSourceFile(name, languageVersion, ...rest)

  const program = ts.createProgram([fileName], options, host)
  const sourceFile = program.getSourceFile(fileName)!
  const diagnostics = program.getSemanticDiagnostics(sourceFile)
  expect(diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))).toEqual([])

  const checker = program.getTypeChecker()
  const types: Record<string, string> = {}
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      types[declaration.name.getText(sourceFile)] = checker.typeToString(
        checker.getTypeAtLocation(declaration.name),
        undefined,
        ts.TypeFormatFlags.NoTruncation,
      )
    }
  }
  return types
}

describe('result types are displayed as plain objects', () => {
  // https://github.com/prisma/prisma/issues/23973
  test('aggregate and groupBy', () => {
    const types = getDisplayedTypes(/* ts */ `
      import type { GetResult } from './Result'

      type UserPayload = {
        name: 'User'
        objects: {}
        scalars: { id: number; email: string }
        composites: {}
      }

      declare const aggregateCount: GetResult<UserPayload, { _count: true }, 'aggregate'>
      declare const aggregate: GetResult<UserPayload, { _count: { id: true }; _max: { email: true } }, 'aggregate'>
      declare const groupBy: GetResult<UserPayload, { by: ['email']; _min: { id: true } }, 'groupBy'>
    `)

    expect(types).toEqual({
      aggregateCount: '{ _count: number; }',
      aggregate: '{ _count: { id: number; }; _max: { email: string | null; }; }',
      groupBy: '({ _min: { id: number | null; }; } & { email: string; })[]',
    })
  })
})
