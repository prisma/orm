# @internal/utils

> **Internal package.** This package is an implementation detail of Prisma 8 and is published only to support its runtime. Its API is unstable and may change without notice. Do not depend on this package directly; install `@prisma/cli` and a database facade (e.g. `@prisma/orm-postgres`) instead.

Shared utility functions for Prisma 8.

## Overview

This package provides general-purpose utility functions used across the Prisma 8 codebase. These utilities are target-agnostic and have no dependencies on other Prisma 8 packages.

## Utilities

### `ifDefined(key, value)`

Returns an object with the key/value if value is defined, otherwise an empty object. Use with spread to conditionally include optional properties while satisfying `exactOptionalPropertyTypes`.

```typescript
import { ifDefined } from '@internal/utils/defined';

// Instead of:
const obj = {
  required: 'value',
  ...(optional ? { optional } : {}),
};

// Use:
const obj = {
  required: 'value',
  ...ifDefined('optional', optional),
};
```

**Why use this?**

1. **Explicit**: You name exactly which properties are optional
2. **Intentional**: Won't accidentally strip other properties
3. **Type-safe**: Returns `{}` or `{ key: V }` (without undefined)
4. **exactOptionalPropertyTypes compatible**: Properly handles TypeScript's strict optional property checking

### `isRecord(value)`

Type guard for a non-null object that is not an array. Use it before reading properties from an `unknown` value.

```typescript
import { isRecord } from '@internal/utils/guards';

if (isRecord(value) && Array.isArray(value['filters'])) {
  // value is Record<string, unknown>
}
```

### `Result<T, F>`, `ok()`, `notOk()`, `okVoid()`

Generic Result type for representing success or failure outcomes. This is the standard way to return "expected failures" as values rather than throwing exceptions.

```typescript
import { type Result, ok, notOk, okVoid } from '@internal/utils/result';

// Success result with value
function divide(a: number, b: number): Result<number, string> {
  if (b === 0) {
    return notOk('Division by zero');
  }
  return ok(a / b);
}

// Using the result
const result = divide(10, 2);
if (result.ok) {
  console.log(result.value); // 5
} else {
  console.error(result.failure); // error message
}

// Void success for validation
function validate(value: unknown): Result<void, string> {
  if (!value) {
    return notOk('Value is required');
  }
  return okVoid();
}
```

**Types:**
- `Ok<T>` - Success with value: `{ ok: true, value: T }`
- `NotOk<F>` - Failure with details: `{ ok: false, failure: F }`
- `Result<T, F>` - Discriminated union of `Ok<T> | NotOk<F>`

See `docs/Error Handling.md` for the full error taxonomy.

### `SimplifyDeep<T>`

A type that rebuilds an object type field by field, recursively, so an editor shows a row type as its fields rather than as the intersections and mapped types it was computed from. The SQL ORM and the MongoDB ORM type their rows with it.

```typescript
import type { SimplifyDeep } from '@internal/utils/simplify-deep';
```

It keeps a type as it is, without rebuilding it, when the type is a primitive, a function, a `Date`, a `RegExp` or a `Uint8Array`, or an object type whose rebuilt copy, `{ [K in keyof T]: T[K] }`, is not assignable back to it. A class with private or protected members is such a type: a copy of its public fields is not an instance of the class, so a rebuilt `BigDecimal` could not be passed to `BigDecimal`'s own methods. Arrays are rebuilt element by element and keep `readonly`.

## Package Location

This package is part of the **framework domain**, **foundation layer**:
- **Domain**: framework (target-agnostic)
- **Layer**: foundation
- **Path**: `packages/1-framework/0-foundation/utils`
