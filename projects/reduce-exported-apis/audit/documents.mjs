// Release notes and upgrade guides, here or copied into another repository: written for users, and
// naming an old path to record what changed.
export const isChangeRecord = (file) =>
  /(^|\/)(docs\/releases\/|skills\/prisma-8\/upgrading\/[^/]+\/upgrades\/|upgrade-instructions\/)/.test(
    file,
  ) || /(^|\/)CHANGELOG\.md$/.test(file);

/** The applications in this repository. End-to-end tests stand in for one but are not one, so a name only they use is not promised; nor is a name only an application's own tests and fixtures use. `@prisma/orm-better-auth` is one of our published packages, so its imports are test 3's evidence, not an application's. */
export const APPLICATION_SCOPES = ['examples', 'apps'];
