#!/usr/bin/env -S node
import mongoStatic, { contractFromJson } from '@prisma/orm-mongo/static';
import {
  dataTransform,
  Migration,
  MigrationCLI,
  setValidation,
} from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/4c914937e7312a369b965bd7220373870994e881acb54a5d2a532c5b0ea9c6b2/contract';
import endContract from '../../snapshots/4c914937e7312a369b965bd7220373870994e881acb54a5d2a532c5b0ea9c6b2/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/a852c1787216c1ae7aae6ad5f2b622a83c49f4f0fb2ed1174448c8c63e7a9956/contract';
import startContract from '../../snapshots/a852c1787216c1ae7aae6ad5f2b622a83c49f4f0fb2ed1174448c8c63e7a9956/contract.json' with {
  type: 'json',
};

const { query } = mongoStatic({ contract: contractFromJson<End>(endContract) });
const productsWithoutStatus = query.from('products').match((f) => f.status.exists(false));

class BackfillProductStatus extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  // `migration new` records the contract delta as `from` → `to` but produces an
  // empty `operations` array; the author is responsible for declaring the work
  // that bridges the two contract states. This migration's contract delta adds
  // `embedding` and `status` fields to `products` (with `status` becoming
  // required via its `@default("active")`), so two ops are needed:
  //
  // 1. `setValidation` — refresh the live `$jsonSchema` so it includes the new
  //    fields. Without this, `db verify` would fail with `VALIDATOR_MISMATCH`
  //    after this migration applies because the live validator (still the
  //    state-1 shape from migration 1's `createCollection`) wouldn't match the
  //    contract-derived expected validator for state 3.
  //
  // 2. `dataTransform` — backfill `status: "active"` on pre-existing products
  //    so they satisfy the new `required: [..., "status", ...]` rule.
  //
  // The validator is sourced from the end-state contract view so the op stays
  // in sync with the contract if the chain is ever re-emitted.
  override get operations() {
    const productsValidator = this.endContract.collection.products.validator;
    return [
      setValidation('products', productsValidator.jsonSchema, {
        validationLevel: productsValidator.validationLevel,
        validationAction: productsValidator.validationAction,
      }),
      dataTransform('backfill-product-status', {
        check: { source: () => productsWithoutStatus.limit(1) },
        run: () => productsWithoutStatus.updateMany((f) => [f.status.set('active')]),
      }),
    ];
  }
}

export default BackfillProductStatus;
MigrationCLI.run(import.meta.url, BackfillProductStatus);
