import { int4Column } from '@internal/adapter-postgres/column-types';
import { field } from '@internal/postgres/contract-builder';

export const userId = field.column(int4Column).id();
