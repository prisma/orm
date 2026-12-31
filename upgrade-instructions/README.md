# Upgrade instruction lifecycle

Feature PRs contribute independent, unversioned fragments. Release preparation turns them into the existing published upgrade guides. Pending work and archived originals stay outside package tarballs.

## Contribute

```text
upgrade-instructions/pending/<descriptive-name>/<app|extension>/
  instructions.md
  scripts/...       (optional scripts/assets)
```

Choose a descriptive name that avoids collisions with other pending contributions; no random suffix, shared index, counter, or global registry is required. A name can recur in a different release. Never overwrite another contribution at a pending, archive, or output destination; resolve actual collisions when encountered.

**A minor version must not make users of something [Generally Available](../docs/oss/versioning.md#which-packages-are-at-which-level) change their code, their generated files or their database,** unless what they have relied on a defect or a vulnerability that we correct. An instruction that asks for such a change names that defect, and the documentation or the plain intention that the old behaviour went against. For a vulnerability, it links the advisory, once that is published. If you can't name one, fix your change: keep the users' code working, or leave the change to the next major version.

Relevant changes to `examples/` require an `app` declaration; changes to `packages/3-extensions/` or to any target facade, matched by the patterns `packages/3-targets/*/9-facade/` and `packages/3-targets/*/*/9-facade/`, require an `extension` declaration, subject to the existing coverage-check exclusions. Each PR must **add its own declaration relative to its actual target branch**, including stacked PRs. Inherited fragments do not count. Both audiences need separate declarations when both are affected. Facades count as extension code because they consume the framework's extension interfaces the way a third-party target would; a new database's facade is covered as soon as its folder exists.

Keep the existing YAML frontmatter `changes[]` and Markdown prose, with optional `detection` and relative `script` references. A no-op declaration is `changes: []` with no consumer prose. Scripts/assets must stay within their audience directory. Follow [record-upgrade-instructions](../skills-contrib/record-upgrade-instructions/SKILL.md) for authoring and the unchanged per-PR validation by execution. A script's tests and fixtures live outside the fragment, in `test/integration/test/upgrade-instructions/<fragment-name>/`; the skill's step 4 says how.

Do not predict a release number or edit shared transition guides on feature PRs. An intervening release does not require relocating an open PR's pending fragment.

## Prepare a release

The [release-preparation skill](../skills-contrib/publish-npm-version/SKILL.md) assembles guidance **before release notes**:

1. Resolve the actual previous published stable/RC release ref and target version. Use their transition label (stable versions use `major.minor`, RC versions their full version), not a predicted next release from a feature branch. An unpublished intermediate bump does not create a release boundary.
2. Read all pending fragments plus originals already archived for this **current unmerged release**, not older releases' archives. At cutover, existing unshipped guidance is carried into `pending/existing-unreleased/<audience>/` as assembly input, with obsolete transition headers removed; retain its change declarations, prose, and assets without dropping or duplicating guidance.
3. Synthesize a single guide for each audience at `skills/prisma-8/upgrading/<audience>/upgrades/<from>-to-<to>/instructions.md`. Resolve ordering, overlap, and duplicate IDs; retain the `changes[]`, prose, and relative script interface. Even an audience with no actionable changes gets `changes: []` and no prose, preserving chain continuity.
4. Copy required scripts/assets under each guide's `scripts/<fragment-name>/` namespace and update references, including script-local asset references. Each audience must be self-contained: no imports or links into pending work, archives, or the other audience. A script's tests and fixtures live outside the fragment, in `test/integration/test/upgrade-instructions/<fragment-name>/`, and name the script's path in one constant (`SCRIPT_PATHS`); point that constant at the published copy, keep the before-and-after tests, and freeze or delete the tests and fixture generator there that call live framework code.
5. If a change in this release alters the storage hash of contracts a database already records, add the release's `<from>`/`<to>` pair, and where its guide says to sign each database, at the front of `UPGRADES_THAT_CHANGE_HASHES` in `packages/1-framework/3-tooling/cli/src/utils/signature-not-in-graph.ts`, so `MIGRATION.SIGNATURE_NOT_IN_GRAPH` links that step. For example, 8.0.0-rc.29 renamed the `__unbound__` namespace id, which changes the hash of every contract that has it, so its release added `{ from: '8.0.0-rc.28', to: '8.0.0-rc.29', where: 'under "Deploy and sign every database"' }`.
6. Move originals, unchanged, to `upgrade-instructions/releases/<from>-to-<to>/sources/<name>/<audience>/...`. Archive no-op declarations too, but add no consumer prose for them. If review finds a change users must act on that no fragment recorded, write its entry into the guide and record that entry, as written, under `sources/<name>/<audience>/` like a fragment, so every guide entry has a source. Say in the release pull request which sources were written during preparation. The archive keeps each fragment as its pull request wrote it; review corrects the published copy under `skills/`, which is the one that is maintained.
7. Review the guides and assets against the originals and release PR diff, then draft notes linking the published guides.

Resume interrupted preparation by inspecting ordinary Git status/diffs, pending inputs, current-release archived inputs, and output files. No custom assembly commands, staging protocol, hashes, ledger, or historical deletion scan is needed. If new fragments arrive before merge, incorporate them, refresh the guides and review, then refresh notes as needed. Moving originals alone does not prove synthesis was correct; review owns omissions and semantic correctness. No release-wide migration rehearsal is added.

Published guides and historical chain discovery remain intact. Corrections to published guidance continue through normal reviewed PRs; they are not new feature declarations.

## Checks

**Name only published packages in prose.** An app guide is read by an application's agent, and an extension guide by an extension author outside this repository; neither can import the repository's `@internal/*` workspace packages. In the prose of a pending fragment, of every extension guide, and of every application guide for a release after `8.0.0-rc.24`, name the published `@prisma/orm-*` entry instead; `packages/0-shared/publish-surface/src/shells.ts` maps each workspace package to it. `pnpm lint:consumer-internal-imports` fails on a prose line that names an `@internal/*` package. It does not check that an `@prisma/orm-*` entry still exists, because a guide has to name the entries a release removed. Two things are not prose and are not checked, because they must match what extension code contains, workspace names included: the patterns of a change's `detection` block, and codemod scripts. Application guides up to `8.0.0-rc.24` stay as they shipped. Extension guides do not: an extension author upgrading from an old release runs every extension guide in order, and cannot import a workspace package whichever guide names it, so a step that names one says what to do on a published path, or that it applies only inside this repository.

`pnpm check:upgrade-coverage` checks committed Git trees. Explicit `--prev` and `--head` take committed refs; commit working changes before relying on these checks.

- `--mode pr --prev <target-base> --head <candidate>` requires the PR's new audience declarations. A release version bump automatically selects release completeness checks. CI uses event-pinned refs, including the effective merged tree for merge groups.
- `--mode publish --prev <actual-prior-release-ref> --head <candidate>` rejects **all pending fragments** and missing/malformed required guides or broken script references. The release script runs the relevant checks against the actual candidate commit before registry side effects, independently of PR CI.
- `--mode dev --prev <base> --head <candidate>` validates format and script references but permits pending work. Dev/beta publication uses this mode and neither consumes fragments nor creates archives. Stable/RC publication (including release-class dry runs) uses publish mode.

The checks establish coverage and structural usability, not that every source instruction was faithfully synthesized or that no fragment was accidentally deleted. Human review remains necessary.
