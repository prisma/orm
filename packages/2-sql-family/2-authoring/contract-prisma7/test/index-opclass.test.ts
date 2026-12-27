import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { describe, expect, it } from 'vitest';
import { interpretSchemaTextResult } from './support';

const schema = `datasource db {
  provider = "postgresql"
}

model Doc {
  id   Int  @id
  tags Json

  @@index([tags(ops: JsonbPathOps)], type: Gin)
}
`;

describe('ops with a binding that does not state operatorClasses', () => {
  it('is refused', () => {
    const { operatorClasses: _stated, ...binding } = prisma7PostgresBinding;
    const result = interpretSchemaTextResult(schema, binding);
    expect(
      result.ok ? [] : result.failure.diagnostics.map((diagnostic) => diagnostic.code),
    ).toEqual(['PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED']);
  });
});
