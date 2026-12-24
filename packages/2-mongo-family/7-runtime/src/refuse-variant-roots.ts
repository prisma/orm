import { domainModelsAtDefaultNamespace } from '@internal/contract/types';
import type { MongoContract } from '@internal/mongo-contract';
import { structuredError } from '@internal/utils/structured-error';

/** Refuses a root that names a variant, which a contract emitted before 8.1 can hold: its collection would cover every document of the base, because only `variant(...)` narrows it. */
export function refuseVariantRoots(contract: MongoContract): void {
  const models = domainModelsAtDefaultNamespace(contract.domain);
  const replacements = Object.entries(contract.roots).flatMap(([root, { model: modelName }]) => {
    const base = Object.hasOwn(models, modelName) ? models[modelName]?.base?.model : undefined;
    if (base === undefined) return [];
    const variants = Object.hasOwn(models, base) ? (models[base]?.variants ?? {}) : {};
    const value = Object.entries(variants).find(([, variant]) => variant.model === modelName)?.[0];
    return [
      {
        root,
        use: `db.orm.${base}.variant(${value === undefined ? '…' : `'${value}'`})`,
        modelName,
      },
    ];
  });
  if (replacements.length === 0) return;
  throw structuredError(
    'CONTRACT.VALIDATION_FAILED',
    `The contract's roots name variants, and a variant has no entry of its own in db.orm: ${replacements
      .map(({ root, modelName, use }) => `"${root}" names "${modelName}", use ${use}`)
      .join('; ')}. Remove roots from the contract's source, and emit it again.`,
    { meta: { roots: replacements.map(({ root }) => root) } },
  );
}
