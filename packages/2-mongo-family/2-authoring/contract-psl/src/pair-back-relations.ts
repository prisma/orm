import { type ContractReferenceRelation, crossRef } from '@internal/contract/types';
import { diagnosticSource, type FieldSymbol, type PslDiagnostic } from '@internal/psl-parser';
import {
  consumeInvalidFkPairing,
  fkRelationPairKey,
  type InvalidFkPairing,
  requiredOneToOneBackrelationDiagnostic,
} from '@internal/psl-parser/interpret';
import type { PslSources } from '@internal/psl-parser/syntax';

/** A relation field that states its keys with `fields` and `references`. */
export interface MongoForeignKeyRelation {
  /** Whether the local field is a list of ids, so that several documents can refer to one. */
  readonly holdsIdList?: boolean;
  readonly declaringModel: string;
  readonly targetModel: string;
  readonly relationName?: string;
  readonly localFields: readonly string[];
  readonly targetFields: readonly string[];
}

/** A relation field without `fields`/`references`, which takes its keys from the matching foreign key. */
export interface MongoBackRelationCandidate {
  readonly modelName: string;
  readonly targetModelName: string;
  readonly relationName?: string;
  readonly cardinality: '1:1' | '1:N';
  readonly field: FieldSymbol;
  readonly sources: PslSources;
}

export interface PairedMongoBackRelation {
  readonly modelName: string;
  readonly fieldName: string;
  readonly relation: ContractReferenceRelation;
}

function orphanedMessage(
  { modelName, targetModelName, relationName, field }: MongoBackRelationCandidate,
  otherwiseNamed: readonly MongoForeignKeyRelation[],
): string {
  const label = `Relation field "${modelName}.${field.name}"`;
  if (otherwiseNamed.length === 0) {
    return `${label} has no opposite relation field on "${targetModelName}". Add one there with @relation(fields: [...], references: [...]). In fields, name the field of "${targetModelName}" that stores the "${modelName}" id, or its list of ids.`;
  }
  const names = otherwiseNamed.map(
    ({ localFields, relationName: name }) =>
      `@relation(fields: [${localFields.join(', ')}], ...) has ${name === undefined ? 'no name' : `the name "${name}"`}`,
  );
  return `${label} has the relation name "${relationName}", but on "${targetModelName}" ${names.join(' and ')}. If these are the two sides of one relation, give both the same name. If not, add the other side to "${targetModelName}": a relation field with @relation("${relationName}", fields: [...], references: [...]).`;
}

/**
 * Matches each back-relation with the foreign key on the other model: same model pair, and the same relation name when the back-relation has one. A back-relation with no match is orphaned unless its foreign key was already reported (`invalidFkPairings`); one with several matches is ambiguous.
 */
export function pairMongoBackRelations(input: {
  readonly foreignKeys: readonly MongoForeignKeyRelation[];
  readonly candidates: readonly MongoBackRelationCandidate[];
  readonly invalidFkPairings: InvalidFkPairing[];
  readonly namespaceId: string;
}): { readonly relations: PairedMongoBackRelation[]; readonly diagnostics: PslDiagnostic[] } {
  const foreignKeysByPair = new Map<string, MongoForeignKeyRelation[]>();
  for (const fk of input.foreignKeys) {
    const key = fkRelationPairKey(fk.declaringModel, fk.targetModel);
    const existing = foreignKeysByPair.get(key);
    if (existing) {
      existing.push(fk);
    } else {
      foreignKeysByPair.set(key, [fk]);
    }
  }

  const relations: PairedMongoBackRelation[] = [];
  const diagnostics: PslDiagnostic[] = [];
  for (const candidate of input.candidates) {
    const { field, modelName, targetModelName } = candidate;
    const source = diagnosticSource(candidate.sources, field.node.syntax);
    const pairKey = fkRelationPairKey(targetModelName, modelName);
    const pairMatches = foreignKeysByPair.get(pairKey) ?? [];
    const matches = candidate.relationName
      ? pairMatches.filter((fk) => fk.relationName === candidate.relationName)
      : pairMatches;

    if (matches.length === 0) {
      if (consumeInvalidFkPairing(candidate, pairKey, input.invalidFkPairings)) continue;
      diagnostics.push({
        code: 'PSL_ORPHANED_BACKRELATION',
        message: orphanedMessage(candidate, pairMatches),
        ...source.at(field.span),
      });
      continue;
    }
    const [fk] = matches;
    if (fk === undefined || matches.length > 1) {
      diagnostics.push({
        code: 'PSL_AMBIGUOUS_BACKRELATION',
        message: `Relation field "${modelName}.${field.name}" matches multiple FK-side relations on model "${targetModelName}". Add @relation("...") to both sides to disambiguate.`,
        ...source.at(field.span),
      });
      continue;
    }

    if (candidate.cardinality === '1:1' && fk.holdsIdList) {
      diagnostics.push({
        code: 'PSL_NON_UNIQUE_BACKRELATION',
        message: `Backrelation field "${modelName}.${field.name}" is singular, but the matching relation on "${targetModelName}" stores a list of ids (${fk.localFields.map((name) => `"${targetModelName}.${name}"`).join(', ')}), so several documents can refer to one "${modelName}". Make it a list: "${field.name} ${targetModelName}[]".`,
        ...source.at(field.span),
      });
      continue;
    }

    if (candidate.cardinality === '1:1' && !field.optional) {
      diagnostics.push(
        requiredOneToOneBackrelationDiagnostic({
          modelName,
          field,
          targetModelName,
          sources: candidate.sources,
          recordNoun: 'document',
        }),
      );
    }
    relations.push({
      modelName,
      fieldName: field.name,
      relation: {
        to: crossRef(targetModelName, input.namespaceId),
        ...(candidate.cardinality === '1:N'
          ? { cardinality: '1:N' as const }
          : { cardinality: '1:1' as const, nullable: true }),
        on: { localFields: fk.targetFields, targetFields: fk.localFields },
      },
    });
  }
  return { relations, diagnostics };
}
