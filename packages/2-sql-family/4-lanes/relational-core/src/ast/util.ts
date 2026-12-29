import type { AnyParamRef, AnyQueryAst, ProjectionItem } from './types';

export function compact<T extends Record<string, unknown>>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out as T;
}

const orderedParamRefs = new WeakMap<AnyQueryAst, ReadonlyArray<AnyParamRef>>();

/**
 * Walks an AST's parameter references in first-encounter order and dedupes
 * by ParamRef identity. The single canonical helper used by every consumer
 * that aligns `plan.params` with metadata-by-index — the SQL builder lane,
 * the SQL ORM client, the SQL runtime encoder, and the Postgres `$N` and
 * SQLite `?N` renderers' index maps — so the walks cannot drift in dedupe
 * semantics. They walk the same tree for one query, so the refs of a frozen
 * tree are collected once.
 */
export function collectOrderedParamRefs(ast: AnyQueryAst): ReadonlyArray<AnyParamRef> {
  const known = orderedParamRefs.get(ast);
  if (known !== undefined) return known;
  const refs = walkParamRefs(ast);
  if (Object.isFrozen(ast)) orderedParamRefs.set(ast, refs);
  return refs;
}

function walkParamRefs(ast: AnyQueryAst): ReadonlyArray<AnyParamRef> {
  const refs = ast.collectParamRefs();
  if (refs.length < 2) return Object.freeze([...refs]);
  const seen = new Set<AnyParamRef>();
  const ordered: AnyParamRef[] = [];
  for (const ref of refs) {
    if (seen.has(ref)) continue;
    seen.add(ref);
    ordered.push(ref);
  }
  return Object.freeze(ordered);
}

const AGGREGATING_EXPRESSION_KINDS: ReadonlySet<string> = new Set([
  'aggregate',
  'json-array-agg',
  'window-func',
]);

/** Whether a projection item's top-level expression is an aggregate, `json_agg` or window function. Nested expressions are not inspected. */
export function isAggregateProjection(item: ProjectionItem): boolean {
  return AGGREGATING_EXPRESSION_KINDS.has(item.expr.kind);
}
