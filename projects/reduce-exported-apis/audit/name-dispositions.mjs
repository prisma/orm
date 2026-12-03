// Decisions about names that the census cannot make. `build-name-audit.mjs` applies them before the tests of the slice contract.
// Each key is `<published path>#<name>`; each value gives a decision (`keep`, `remove` or `ea`) and the reason the table shows.

/** Names the five tests decide wrongly, each with the reason the table shows. */
export const nameOverrides = {
  '@prisma/orm-framework/utils/types#UnionToIntersection': {
    decision: 'keep',
    reason:
      "5: psl-parser's published declarations name it through a type they do not export (`PosOut`), which the census does not see",
  },
  '@prisma/orm-framework/components/authoring#unknownTypeChoiceArgumentMessage': {
    decision: 'keep',
    reason:
      "the Postgres facade bundles a copy of psl-parser's `interpret` module, which imports it, so the facade's build needs it on a published path",
  },
  '@prisma/orm-framework/components/psl-ast#PslDiagnosticCode': {
    decision: 'keep',
    reason:
      "5: psl-parser's published declaration files import the module that declares it, so the module must stay on a published path",
  },
};

/**
 * An `export *` of a whole path by another package's entrypoint, such as a facade's `contract-types` module re-exporting `@internal/contract/types`, does not by itself keep every name on the path.
 * It passes the names on, so a name an application, a generated file or a document imports through it counts for the name, as a facade's forwarded path does. Counting the re-export itself as a use would keep every name of the path whatever its users, which is what this slice exists to judge.
 */
export const wholesaleReexportKeeps = false;
