---
type: Subject Page
title: "Drawing the migration graph"
description: "How the graph of migrations is shown: lines, branches, labels. For example: `migration list`, `migration graph` and `migration status` draw the same tree. What the graph is belongs to \"Migrations\"."
---

# Drawing the migration graph

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

`migration list`, `migration graph` and `migration status` draw the same tree with the same code, and differ only in what they write beside a migration ([ADR 227](../../../architecture%20docs/adrs/ADR%20227%20-%20Migration%20read%20commands%20share%20one%20graphical%20renderer%20with%20command-specific%20annotations.md)).

Each migration is drawn as a line that carries its colour, and each cell of the drawing shows only the topmost line ([ADR 229](../../../architecture%20docs/adrs/ADR%20229%20-%20Migration%20graph%20renderer%20uses%20a%20line-plane-occlusion%20model.md)).

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 227: Migration read commands share one graphical renderer with command-specific annotations](../../../architecture%20docs/adrs/ADR%20227%20-%20Migration%20read%20commands%20share%20one%20graphical%20renderer%20with%20command-specific%20annotations.md): `migration list`, `graph` and `status` draw the same tree with one renderer, and differ only in what they write beside a migration. The chain with the contract that the app emits now is always the trunk. `@contract` appears only in the application's space, `@db` wherever a database is connected. The tree is never part of machine output, so `list` and `graph` stay separate commands.
- [ADR 229: Migration graph renderer uses a line/plane/occlusion model](../../../architecture%20docs/adrs/ADR%20229%20-%20Migration%20graph%20renderer%20uses%20a%20line-plane-occlusion%20model.md): In the drawn migration graph, each migration is a line that carries its colour, and each cell shows only the topmost line. So there are no combined characters such as `├`, `┬` or `┼`: a branch turns off in a cell of its own, and every lane has two columns. Layout decides everything about the shape, and rendering only looks up characters. Rollbacks to the same contract share one lane.

**Undivided Page**

- [Migration Graph Rendering — Visual Language](../../../reference/Migration%20Graph%20Visual%20Language.md): Decides how the migration graph is drawn: oldest contract at the bottom, one row for each contract and each migration, the arrow in the migration's own lane, and an arc only for a rollback that skips a contract. Shows a picture for each shape of graph. The pictures and rule 8 still use `├`, `┬` and `┼`, which ADR 229 forbids.

**Pages that aren't binding**

- [`migration graph` — condensed annotated-tree rendering](../../../reference/migration-graph-rendering.md): How does the code draw the migration graph in the terminal? Its rows and lanes, the characters in Unicode and ASCII, the legend, and which module does what. Describes the renderer before ADR 229, so the characters and modules are partly outdated.

<!-- recall:end -->
