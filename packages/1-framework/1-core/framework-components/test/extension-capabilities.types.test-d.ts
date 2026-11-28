import { expectTypeOf, test } from 'vitest';
import type {
  AdapterDescriptor,
  ExtensionDescriptor,
  ExtensionPackRef,
} from '../src/shared/framework-components';

const extension = {
  kind: 'extension',
  id: 'pgvector',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
} as const;

const declaredCapabilities = { capabilities: { db: { 'pgvector.cosine': true } } } as const;

test('an extension descriptor declares no capabilities', () => {
  expectTypeOf(extension).toExtend<ExtensionDescriptor<'sql', 'postgres'>>();
  expectTypeOf({ ...extension, ...declaredCapabilities }).not.toExtend<
    ExtensionDescriptor<'sql', 'postgres'>
  >();
});

test('an extension pack ref declares no capabilities', () => {
  expectTypeOf(extension).toExtend<ExtensionPackRef<'sql', 'postgres'>>();
  expectTypeOf({ ...extension, ...declaredCapabilities }).not.toExtend<
    ExtensionPackRef<'sql', 'postgres'>
  >();
});

test('an adapter descriptor still declares capabilities', () => {
  expectTypeOf({ ...extension, kind: 'adapter', ...declaredCapabilities } as const).toExtend<
    AdapterDescriptor<'sql', 'postgres'>
  >();
});
