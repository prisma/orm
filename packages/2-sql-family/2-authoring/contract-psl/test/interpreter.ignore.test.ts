import { describe, expect, it } from 'vitest';
import {
  builtinControlMutationDefaults,
  interpretPostgresSchema,
} from './interpreter-defaults-support';

function interpret(schema: string) {
  return interpretPostgresSchema(schema, {
    controlMutationDefaults: builtinControlMutationDefaults,
  });
}

function contract(schema: string) {
  const result = interpret(schema);
  if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
  return result.value;
}

describe('storage-only PSL declarations', () => {
  it('retains ignored scalar storage, defaults, and indexes without exposing a field', () => {
    const schema = `model User {
      id Int @id
      revision Int @default(0) @map("physical_revision") @ignore
      @@index([revision], map: "revision_idx")
    }`;
    const ignored = contract(schema);
    const exposed = contract(schema.replace('@ignore', ''));
    expect(ignored.storage).toEqual(exposed.storage);
    expect(Object.keys(ignored.domain.namespaces['public']?.models['User']?.fields ?? {})).toEqual([
      'id',
    ]);
  });

  it('retains an ignored model and its physical foreign key without domain models or relations', () => {
    const schema = `model User {
      id Int @id
      records Audit[] @ignore
    }
    model Audit {
      id Int @id
      userId Int @map("user_id")
      user User @relation(fields: [userId], references: [id], onDelete: Cascade, index: false) @ignore
      @@map("audit_log")
      @@ignore
    }`;
    const ignored = contract(schema);
    const exposed = contract(schema.replaceAll('@@ignore', '').replaceAll('@ignore', ''));
    expect(ignored.storage).toEqual(exposed.storage);
    expect(Object.keys(ignored.domain.namespaces['public']?.models ?? {})).toEqual(['User']);
    expect(ignored.domain.namespaces['public']?.models['User']?.relations).toEqual({});
    expect(Object.keys(ignored.roots)).toEqual(['User']);
  });

  it.each([
    ['primary key', 'model User {\n id Int @id @ignore\n}'],
    ['client default', 'model User {\n id String @id\n hidden String @onCreate(uuid()) @ignore\n}'],
    ['client default', 'model User {\n id String @id @onCreate(uuid())\n @@ignore\n}'],
    [
      'relation',
      'model User {\n id Int @id\n posts Post[]\n}\nmodel Post {\n id Int @id\n userId Int @ignore\n user User @relation(fields: [userId], references: [id])\n}',
    ],
    [
      'relation',
      'model User {\n id Int @id\n @@ignore\n}\nmodel Post {\n id Int @id\n userId Int\n user User @relation(fields: [userId], references: [id])\n}',
    ],
  ])('refuses an ignored declaration used by a %s', (reason, schema) => {
    const result = interpret(schema);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected ignored declaration to be refused');
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_INVALID_IGNORE',
          message: expect.stringContaining(reason),
        }),
      ]),
    );
  });

  it('still validates attributes on ignored backrelations', () => {
    const result = interpret(`model User {
      id Int @id
      posts Post[] @ignore @id
    }
    model Post {
      id Int @id
      userId Int
      user User @relation(fields: [userId], references: [id]) @ignore
    }`);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Ignored relations must not swallow invalid attributes');
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PSL_UNSUPPORTED_FIELD_ATTRIBUTE',
          message: expect.stringContaining('@id'),
        }),
      ]),
    );
  });

  it('retains an ignored variant column without exposing it on either client model', () => {
    const schema = `model Task {
      id Int @id
      kind String
      @@discriminator(kind)
    }
    model Bug {
      severity Int @ignore
      @@base(Task, "bug")
    }`;
    const ignored = contract(schema);
    const exposed = contract(schema.replace('@ignore', ''));
    expect(ignored.storage).toEqual(exposed.storage);
    expect(ignored.domain.namespaces['public']?.models['Bug']?.fields).toEqual({});
    expect(Object.keys(ignored.domain.namespaces['public']?.models['Task']?.fields ?? {})).toEqual([
      'id',
      'kind',
    ]);
  });
});
