import type { GeneratorOptions } from '@prisma/generator'
import { describe, expect, it } from 'vitest'

import { withoutDmmfSchema } from '../Generator'

const options: GeneratorOptions = {
  datamodel: 'datasource db { provider = "sqlite" }\n\nmodel User {\n  id Int @id\n}\n',
  datasources: [],
  dmmf: {
    datamodel: {
      models: [
        {
          name: 'User',
          dbName: null,
          schema: null,
          fields: [
            {
              kind: 'scalar',
              name: 'id',
              isRequired: true,
              isList: false,
              isUnique: false,
              isId: true,
              isReadOnly: false,
              type: 'Int',
              hasDefaultValue: false,
            },
          ],
          uniqueFields: [],
          uniqueIndexes: [],
          primaryKey: { name: null, fields: ['id'] },
        },
      ],
      enums: [],
      types: [],
      indexes: [],
    },
    schema: {
      rootQueryType: 'Query',
      rootMutationType: 'Mutation',
      inputObjectTypes: {
        prisma: [
          {
            name: 'UserWhereInput',
            constraints: { maxNumFields: null, minNumFields: null },
            fields: [
              {
                name: 'id',
                isNullable: true,
                isRequired: false,
                inputTypes: [{ isList: false, type: 'Int', location: 'scalar' }],
                isParameterizable: false,
              },
            ],
          },
        ],
      },
      outputObjectTypes: {
        model: [
          {
            name: 'User',
            fields: [
              {
                name: 'id',
                outputType: { isList: false, type: 'Int', location: 'scalar' },
                args: [],
              },
            ],
          },
        ],
        prisma: [],
      },
      enumTypes: {
        prisma: [{ name: 'SortOrder', values: ['asc', 'desc'] }],
      },
      fieldRefTypes: {
        prisma: [
          {
            name: 'UserFieldRefs',
            allowTypes: [{ isList: false, type: 'String', location: 'scalar' }],
            fields: [],
          },
        ],
      },
    },
    mappings: { modelOperations: [], otherOperations: { read: [], write: [] } },
  },
  generator: {
    config: {},
    name: 'gen',
    output: null,
    binaryTargets: [],
    provider: { value: 'no-dmmf-schema-generator', fromEnvVar: null },
    previewFeatures: [],
    sourceFilePath: 'schema.prisma',
  },
  otherGenerators: [],
  schemaPath: 'schema.prisma',
  version: 'latest',
}

describe('withoutDmmfSchema', () => {
  it('replaces dmmf.schema with an empty schema of the same shape', () => {
    const result = withoutDmmfSchema(options)

    expect(result).not.toBe(options)
    expect(result.dmmf.schema).toEqual({
      rootQueryType: 'Query',
      rootMutationType: 'Mutation',
      inputObjectTypes: { model: [], prisma: [] },
      outputObjectTypes: { model: [], prisma: [] },
      enumTypes: { model: [], prisma: [] },
      fieldRefTypes: { prisma: [] },
    })
  })

  it('does not mutate the original options', () => {
    const before = JSON.stringify(options.dmmf.schema)

    withoutDmmfSchema(options)

    expect(JSON.stringify(options.dmmf.schema)).toBe(before)
  })

  it('keeps datamodel and mappings untouched', () => {
    const result = withoutDmmfSchema(options)

    expect(result.dmmf.datamodel).toBe(options.dmmf.datamodel)
    expect(result.dmmf.mappings).toBe(options.dmmf.mappings)
    expect(result.datamodel).toBe(options.datamodel)
  })
})
