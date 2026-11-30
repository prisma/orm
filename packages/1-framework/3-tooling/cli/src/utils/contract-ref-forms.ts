import {
  EMPTY_CONTRACT_REF,
  RESERVED_CONTRACT_REFS,
  type RefResolutionWrongGrammar,
} from '@internal/migration-tools/ref-resolution';

const RECORDED_FORMS = ['hash', 'prefix', 'ref name', 'migration dir name', '<dir>^'] as const;

function listForms(forms: readonly string[]): string {
  return `${forms.slice(0, -1).join(', ')}, or ${forms.at(-1)}`;
}

/** The forms that name a contract recorded in the migrations directory. */
export const RECORDED_CONTRACT_REF_FORMS = listForms(RECORDED_FORMS);

/** The recorded forms, with a migration directory also given as a path. */
export const RECORDED_CONTRACT_REF_FORMS_WITH_PATH = listForms([
  'hash',
  'prefix',
  'ref name',
  'migration dir name or path',
  '<dir>^',
]);

/** The recorded forms plus `@empty`. */
export const RECORDED_OR_EMPTY_CONTRACT_REF_FORMS = listForms([
  ...RECORDED_FORMS,
  EMPTY_CONTRACT_REF,
]);

/** The recorded forms plus every reserved reference. */
export const ALL_CONTRACT_REF_FORMS = listForms([...RECORDED_FORMS, ...RESERVED_CONTRACT_REFS]);

/** The refusal of a reserved reference by an argument that takes only `accepted`, written in `forms`. */
export function reservedContractRefRefusal(args: {
  readonly input: string;
  readonly argument: string;
  readonly accepted: string;
  readonly forms: string;
  readonly fix: string;
}): RefResolutionWrongGrammar {
  return {
    kind: 'wrong-grammar',
    input: args.input,
    expectedGrammar: 'contract',
    message: `"${args.input}" is a reserved reference; ${args.argument} takes ${args.accepted} (${args.forms})`,
    fix: args.fix,
  };
}
