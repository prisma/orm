import { isPlainRecord } from '@internal/contract/is-plain-record';
import type { AnyModelBuilder } from './contract-dsl';
import { contractError } from './contract-errors';

function modelNameOf(root: unknown): string {
  if (typeof root === 'string') return root;
  const name = Reflect.get(Object(root), '__name');
  return typeof name === 'string' ? name : String(root);
}

/** In release 8.0 the ORM and `db.raw` stored a model without a collection in one with the model's name, and the query builder in one with the root's name. */
function whereItsDocumentsAre(root: string, modelName: string, stored: string): string {
  if (root === modelName) {
    return `Its documents are in the collection "${modelName}": write collection: '${modelName}' on ${stored} to keep them.`;
  }
  return `Look in the database for its documents: the ORM stored them in the collection "${modelName}", and the query builder in "${root}". Write collection: '${modelName}' on ${stored}, or collection: '${root}' if that one holds them.`;
}

function replacementFor(
  root: string,
  modelName: string,
  models: ReadonlyMap<string, AnyModelBuilder>,
): string {
  const model = models.get(modelName);
  if (model === undefined) return `the contract has no model "${modelName}"`;
  const base = model.__base === undefined ? undefined : models.get(model.__base);
  if (base !== undefined) {
    const value = base.__variants?.[modelName]?.value;
    const narrowed = `db.orm.${base.__name}.variant(${value === undefined ? '…' : `'${value}'`})`;
    if (base.__collection !== undefined) return narrowed;
    const where =
      model.__collection === undefined
        ? whereItsDocumentsAre(root, modelName, `"${base.__name}"`)
        : `Its documents are in the collection "${model.__collection}": write collection: '${model.__collection}' on "${base.__name}" to keep them.`;
    const instead = base.__owner === undefined ? '' : ` in place of its owner "${base.__owner}"`;
    return `${narrowed}, once its base "${base.__name}" has a collection${instead}. ${where}`;
  }
  if (model.__owner !== undefined) {
    return `nothing, because "${modelName}" is embedded in "${model.__owner}"`;
  }
  return model.__collection === undefined
    ? `db.orm.${modelName}, once the model has a collection. ${whereItsDocumentsAre(root, modelName, `"${modelName}"`)}`
    : `db.orm.${modelName}`;
}

/** Refuses the `roots` an author wrote, and says for each what the application uses instead. */
export function refuseAuthoredRoots(
  roots: unknown,
  models: ReadonlyMap<string, AnyModelBuilder>,
): never {
  const entries = isPlainRecord(roots) ? Object.entries(roots) : [];
  const replacements = entries.map(
    ([root, model]) => `\n- db.orm.${root}: ${replacementFor(root, modelNameOf(model), models)}`,
  );
  throw contractError(
    'CONTRACT.ARGUMENT_INVALID',
    `defineContract takes no roots. db.orm has an entry for each root model with a collection, under the model's name. Remove roots${replacements.length === 0 ? '.' : `, and use in place of:${replacements.join('')}`}`,
    { meta: { roots: entries.map(([root]) => root) } },
  );
}
