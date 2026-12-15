import type { MysqlRuntimeDriverDescriptor } from '@internal/driver-mysql/runtime';
import type { ControlDriverDescriptor } from '@internal/framework-components/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { expectTypeOf, test } from 'vitest';
import mariadbControlDriver from '../src/exports/control';
import mariadbRuntimeDriver from '../src/exports/runtime';

test('the MariaDB driver descriptors carry the MariaDB target id', () => {
  expectTypeOf(mariadbControlDriver).toEqualTypeOf<
    ControlDriverDescriptor<'sql', 'mariadb', SqlControlDriverInstance<'mariadb'>>
  >();
  expectTypeOf(mariadbRuntimeDriver).toEqualTypeOf<MysqlRuntimeDriverDescriptor<'mariadb'>>();
});
