// Release notes and upgrade guides, here or copied into another repository: written for users, and
// naming an old path to record what changed.
export const isChangeRecord = (file) =>
  /(^|\/)(docs\/releases\/|skills\/prisma-8\/upgrading\/[^/]+\/upgrades\/|upgrade-instructions\/)/.test(
    file,
  ) || /(^|\/)CHANGELOG\.md$/.test(file);

/** The applications in this repository. End-to-end tests stand in for one but are not one, so a name only they use is not promised. */
export const APPLICATION_SCOPES = ['examples', 'apps', 'packages/9-public/@prisma/orm-better-auth'];
