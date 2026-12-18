import citext from '@internal/extension-citext/control';
import pgvector from '@internal/extension-pgvector/control';
import postgis from '@internal/extension-postgis/control';
import { describe, expect, it } from 'vitest';
import {
  composePostgresStack,
  printContract,
  readPsl,
  serializedWithoutCapabilities,
} from './print-and-read-back';

const stack = composePostgresStack([pgvector]);
const postgisStack = composePostgresStack([postgis]);
const citextStack = composePostgresStack([citext]);

describe('a printed contract with an extension-contributed column type', () => {
  it('writes the extension type and reads back as the same contract', async () => {
    const authored = await readPsl(
      `// use prisma-8
types {
  Embedding = pgvector.Vector(3)
}

model Document {
  id        Int              @id
  embedding pgvector.Vector(3)
  named     Embedding
}
`,
      { stack },
    );
    const { text, sourceSettings } = printContract(authored, stack);

    expect(text).not.toContain('types {');
    expect(text).toContain('embedding pgvector.Vector(3)');
    expect(text).toContain('named     pgvector.Vector(3)');
    const printed = await readPsl(text, { stack, sourceSettings });
    expect(serializedWithoutCapabilities(printed)).toEqual(serializedWithoutCapabilities(authored));
    expect(printed.storage.storageHash).toBe(authored.storage.storageHash);
  });

  it('writes a namespaced type called without arguments with parentheses, and reads back as the same contract', async () => {
    const authored = await readPsl(
      `// use prisma-8
types {
  Shape = postgis.Geometry()
}

model Place {
  id    Int                @id
  area  postgis.Geometry()
  named Shape
}
`,
      { stack: postgisStack },
    );
    const { text, sourceSettings } = printContract(authored, postgisStack);

    expect(text).not.toContain('types {');
    expect(text).toContain('area  postgis.Geometry()');
    expect(text).toContain('named postgis.Geometry()');
    const printed = await readPsl(text, { stack: postgisStack, sourceSettings });
    expect(serializedWithoutCapabilities(printed)).toEqual(serializedWithoutCapabilities(authored));
  });

  it('writes an extension type with type parameters on a value-object member and reads back as the same contract', async () => {
    const authored = await readPsl(
      `// use prisma-8
type Point {
  at pgvector.Vector(3)
}

model Place {
  id    Int   @id
  point Point
}
`,
      { stack },
    );
    const { text, sourceSettings } = printContract(authored, stack);

    expect(text).toContain('at pgvector.Vector(3)');
    const printed = await readPsl(text, { stack, sourceSettings });
    expect(serializedWithoutCapabilities(printed)).toEqual(serializedWithoutCapabilities(authored));
    expect(printed.storage.storageHash).toBe(authored.storage.storageHash);
  });

  it('writes a literal default on an extension-typed column and reads back as the same contract', async () => {
    const authored = await readPsl(
      `// use prisma-8
model Document {
  id        Int                @id
  embedding pgvector.Vector(3) @default([1, 2, 3])
}
`,
      { stack },
    );
    const { text, sourceSettings } = printContract(authored, stack);

    expect(text).toContain('@default([1, 2, 3])');
    const printed = await readPsl(text, { stack, sourceSettings });
    expect(serializedWithoutCapabilities(printed)).toEqual(serializedWithoutCapabilities(authored));
    expect(printed.storage.storageHash).toBe(authored.storage.storageHash);
  });

  it('writes citext.Citext for a citext column, with its default, and reads back as the same contract', async () => {
    const authored = await readPsl(
      `// use prisma-8
model User {
  id    Int           @id
  email citext.Citext @default("Ada@Example.com")
}
`,
      { stack: citextStack },
    );
    const [namespace] = Object.values(authored.storage.namespaces);
    expect(namespace?.entries.table?.['User']?.columns['email']).toMatchObject({
      dataType: 'citext/citext',
      codecId: 'pg/citext@1',
    });

    const { text, sourceSettings } = printContract(authored, citextStack);

    expect(text).toContain('email citext.Citext() @default("Ada@Example.com")');
    const printed = await readPsl(text, { stack: citextStack, sourceSettings });
    expect(serializedWithoutCapabilities(printed)).toEqual(serializedWithoutCapabilities(authored));
    expect(printed.storage.storageHash).toBe(authored.storage.storageHash);
  });

  it.each([
    ['postgis', postgisStack, 'location postgis.Geometry(4326)'],
    ['citext', citextStack, 'email citext.Citext'],
  ] as const)(
    'reads a top-level extension %s {} beside the package type of the same name, and prints it back',
    async (extension, extensionStack, field) => {
      const authored = await readPsl(
        `// use prisma-8
extension ${extension} {}

model Item {
  id Int @id
  ${field}
}
`,
        { stack: extensionStack },
      );
      expect(authored.storage.namespaces['public']?.entries['extension']).toMatchObject({
        [extension]: { name: extension },
      });

      const { text, sourceSettings } = printContract(authored, extensionStack);
      const printed = await readPsl(text, { stack: extensionStack, sourceSettings });
      expect(printed.storage.storageHash).toBe(authored.storage.storageHash);
    },
  );
});
