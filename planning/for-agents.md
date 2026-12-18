# Instructions for agents

The session that holds this work keeps the plan true for Will. It does not build features. Fetch the branch `planning/prisma-8-ga` from the `bot` remote and push to it there (`git push bot HEAD:planning/prisma-8-ga`). Other sessions push too, so fetch and merge (never rebase) before every push.

## What Will asks for

- **"refresh the plan"**: check every row against GitHub (prisma/orm, prisma/composer, prisma/prisma-cli, and prisma/web for docs) and Linear, then update plan.md and push.
- **"what's my next highest priority"**: name the top unstarted Must row in Will's streams. Never name work already in flight.
- **A decision from Will or Serhii**: write it into decisions.md with its reason, change plan.md if a row or the order changes, then commit and push in the same turn.

## How plan.md is kept

- A Status cell holds the current state only, with the pull requests that show it. No history and no dated log: Will reads the plan to see where things stand now.
- A project is done when all its parts have merged. Waiting for a release is not a project's remaining work, because every merged change waits for one. Release state goes only in the "States were last checked" line near the top.
- A project that has started is Must. A project is Must if doing it after 8.0 would break users, or if we chose it for GA.
- After changing any Progress cell, recount the totals at the top and the "GA readiness" line under each stream.

## Checking facts

- Work on a row can be in prisma/orm, prisma/composer or prisma/prisma-cli. Search all three, and the code, before calling a row not started.
- Re-read a pull request's state right before you report it. Pull requests merge between checks.
- Merging a pull request closes the ticket in its title, even when the work is not finished. Check ticket states against the code.
- `StevenMcClankerton` is Serhii's bot account; `wmadden-electric` is Will's.
