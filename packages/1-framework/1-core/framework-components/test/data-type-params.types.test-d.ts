import { type } from 'arktype';
import { describe, expectTypeOf, it } from 'vitest';
import {
  type DataTypeParamKeysOf,
  type DataTypeParams,
  type DataTypeSpec,
  dataType,
} from '../src/shared/data-type';

describe('DataTypeParamKeysOf', () => {
  it('lists every key of a union of parameter types, optional where a member leaves it out', () => {
    expectTypeOf<
      DataTypeParamKeysOf<{ length: number; label: string } | { precision: number; label: string }>
    >().toEqualTypeOf<{
      readonly length: 'optional';
      readonly precision: 'optional';
      readonly label: 'required';
    }>();
  });

  it('makes a key optional when any member of the union makes it optional', () => {
    expectTypeOf<DataTypeParamKeysOf<{ length: number } | { length?: number }>>().toEqualTypeOf<{
      readonly length: 'optional';
    }>();
  });

  it('keeps the required and optional keys of a single parameter type', () => {
    expectTypeOf<DataTypeParamKeysOf<{ precision: number; scale?: number }>>().toEqualTypeOf<{
      readonly precision: 'required';
      readonly scale: 'optional';
    }>();
  });
});

describe('DataTypeSpec', () => {
  it('can be extended by an interface over concrete parameters', () => {
    interface FlavouredSpec extends DataTypeSpec<{ readonly length?: number }> {
      readonly flavour: string;
    }
    const spec: FlavouredSpec = {
      read: (json) => json,
      params: type({ 'length?': 'number' }),
      paramKeys: { length: 'optional' },
      flavour: 'plain',
    };
    dataType('t/char', spec);
  });
});

describe('DataTypeSpec normalize', () => {
  it('takes the parameters its schema accepts', () => {
    dataType('t/char', {
      read: (json) => json,
      params: type({ 'length?': 'number' }),
      paramKeys: { length: 'optional' },
      normalize: (params) => {
        expectTypeOf(params.length).toEqualTypeOf<number | undefined>();
        return params;
      },
    });
  });

  it('takes no narrowed parameters when the type declares no schema', () => {
    // @ts-expect-error without a schema nothing checks the parameters normalize narrows to
    dataType('t/char', {
      read: (json) => json,
      normalize: (params: { readonly length: number }) => ({ length: params.length }),
    });
    dataType<DataTypeParams>('t/char', {
      read: (json) => json,
      // @ts-expect-error the broad parameters do not narrow to a length without a schema
      normalize: (params: { readonly length: number }) => ({ length: params.length }),
    });
    const declared: DataTypeSpec = {
      read: (json) => json,
      // @ts-expect-error the broad parameters do not narrow to a length without a schema
      normalize: (params: { readonly length: number }) => params,
    };
    dataType('t/char', declared);
    // @ts-expect-error without a schema nothing checks that a length, when given, is a number
    dataType('t/char', {
      read: (json) => json,
      normalize: (params: { readonly length?: number }) => params,
    });
    dataType('t/flag', {
      read: (json) => json,
      normalize: (params: Readonly<Record<never, never>>) => params,
    });
    dataType('t/char', {
      read: (json) => json,
      normalize: (params) => {
        expectTypeOf(params).toEqualTypeOf<Readonly<Record<string, unknown>>>();
        return params;
      },
    });
  });
});
