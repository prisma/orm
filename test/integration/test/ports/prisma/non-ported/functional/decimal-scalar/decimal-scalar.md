# Non-ported — decimal-scalar

- `packages/client/tests/functional/decimal/scalar/tests.ts` › `possible inputs > decimal as Decimal.js instance` — findFirst matching a Decimal.js instance returns the stored decimal — filters on a Decimal.js instance value — a bare Prisma 8 Decimal takes a BigDecimal from @formatjs/bigdecimal, not a Decimal.js value
- `packages/client/tests/functional/decimal/scalar/tests.ts` › `possible inputs > decimal as decimal.js-like object` — findFirst matching a decimal.js-like object returns the stored decimal — filters on a decimal.js-like object ({d,e,s,toFixed}) — a bare Prisma 8 Decimal takes a BigDecimal from @formatjs/bigdecimal and coerces no Decimal.js-like object
