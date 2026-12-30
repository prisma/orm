# Files `8.0.0-rc.29` emitted for a shared-table variant with a required field

`contract.json` and `contract.d.ts` are what `prisma contract emit` wrote for `contract.prisma` here on `main` at `abc90cb7e8`, the last commit before the build derived a check for a required field of a variant that shares its base's table. `Bug.severity` is required and `Chore.severity` is optional; both are stored in the nullable column `task.severity`, and the table has no check that ties the column to `type`. `cli-journeys/required-variant-fields.e2e.test.ts` builds a database from them, stores a bug with no severity, and then emits the unchanged schema with this release.

These files are a released state. Do not regenerate them from today's emit: today's emit derives the check, which is the change the journey is about. If the journey breaks because today's emit changed, change the journey, not these files.
