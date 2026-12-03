// Decisions about names that the census cannot make. `build-name-audit.mjs` applies them before the tests of the slice contract.
// Each key is `<published path>#<name>`; each value gives a decision (`keep`, `remove` or `ea`) and the reason the table shows.

/** Early Access seams: names whose only users outside their package are below-GA packages, and which exist only for that package's seam. */
export const nameOverrides = {};

/**
 * An `export *` of a whole path by another package's entrypoint, such as a facade's `contract-types` module re-exporting `@internal/contract/types`, does not by itself keep every name on the path.
 * It passes the names on, so a name an application, a generated file or a document imports through it counts for the name, as a facade's forwarded path does. Counting the re-export itself as a use would keep every name of the path whatever its users, which is what this slice exists to judge.
 */
export const wholesaleReexportKeeps = false;
