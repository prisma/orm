import { expectTypeOf, test } from 'vitest';
import type { ControlStack } from '../src/control/control-stack';
import type {
  RuntimeAdapterDescriptor,
  RuntimeDriverDescriptor,
  RuntimeTargetDescriptor,
} from '../src/execution/execution-descriptors';
import type {
  AdapterDescriptor,
  AdapterPackRef,
  DriverDescriptor,
  DriverPackRef,
  ExtensionDescriptor,
  ExtensionPackRef,
  TargetDescriptor,
  TargetPackRef,
} from '../src/shared/framework-components';

test('no control descriptor or pack ref has a capabilities member', () => {
  expectTypeOf<'capabilities'>().not.toExtend<keyof TargetDescriptor<'sql', 'postgres'>>();
  expectTypeOf<'capabilities'>().not.toExtend<keyof AdapterDescriptor<'sql', 'postgres'>>();
  expectTypeOf<'capabilities'>().not.toExtend<keyof DriverDescriptor<'sql', 'postgres'>>();
  expectTypeOf<'capabilities'>().not.toExtend<keyof ExtensionDescriptor<'sql', 'postgres'>>();
  expectTypeOf<'capabilities'>().not.toExtend<keyof TargetPackRef<'sql', 'postgres'>>();
  expectTypeOf<'capabilities'>().not.toExtend<keyof AdapterPackRef<'sql', 'postgres'>>();
  expectTypeOf<'capabilities'>().not.toExtend<keyof DriverPackRef<'sql', 'postgres'>>();
  expectTypeOf<'capabilities'>().not.toExtend<keyof ExtensionPackRef<'sql', 'postgres'>>();
  expectTypeOf<'capabilities'>().not.toExtend<keyof RuntimeTargetDescriptor<'sql', 'postgres'>>();
});

test('the control stack offers no capabilities', () => {
  expectTypeOf<'capabilities'>().not.toExtend<keyof ControlStack>();
});

test('a runtime adapter or driver declares the capabilities it provides, as a list of keys', () => {
  expectTypeOf<RuntimeAdapterDescriptor<'sql', 'postgres'>['capabilities']>().toEqualTypeOf<
    readonly string[] | undefined
  >();
  expectTypeOf<RuntimeDriverDescriptor<'sql', 'postgres'>['capabilities']>().toEqualTypeOf<
    readonly string[] | undefined
  >();
});
