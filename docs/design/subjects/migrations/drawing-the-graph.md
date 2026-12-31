---
type: Subject Page
title: "Drawing the migration graph"
description: "How the graph of migrations is shown: lines, branches, labels. For example: `migration list`, `migration graph` and `migration status` draw the same tree. What the graph is belongs to \"Migrations\"."
x-presents: [POS-97376]
---

# Drawing the migration graph

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

`migration list`, `migration graph` and `migration status` draw the same tree with the same code, and differ only in what they write beside it ([ADR 227](../../../architecture%20docs/adrs/ADR%20227%20-%20Migration%20read%20commands%20share%20one%20graphical%20renderer%20with%20command-specific%20annotations.md)).[^POS-97376]

[^POS-97376]: **POS-97376.** `migration list`, `migration graph` and `migration status` must draw the same tree with the same code, and differ only in what they write beside it. *Applies to:* The drawing of the migration graph in the terminal, on every target. The tree is never part of the output for machines.

Each migration is drawn as a line that carries its colour, and each cell of the drawing shows only the topmost line ([ADR 229](../../../architecture%20docs/adrs/ADR%20229%20-%20Migration%20graph%20renderer%20uses%20a%20line-plane-occlusion%20model.md)).[^POS-48441]

[^POS-48441]: **POS-48441.** Each migration in the drawn migration graph must be a line that carries its colour, and each cell must show only the topmost line. *Applies to:* What `migration list`, `migration graph`, `migration status` and `db migrate --dry-run` draw. So there are no combined characters such as `├`.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 227: Migration read commands share one graphical renderer with command-specific annotations](../../../architecture%20docs/adrs/ADR%20227%20-%20Migration%20read%20commands%20share%20one%20graphical%20renderer%20with%20command-specific%20annotations.md)
- [ADR 229: Migration graph renderer uses a line/plane/occlusion model](../../../architecture%20docs/adrs/ADR%20229%20-%20Migration%20graph%20renderer%20uses%20a%20line-plane-occlusion%20model.md)

**Undivided Page**

- [Migration Graph Rendering — Visual Language](../../../reference/Migration%20Graph%20Visual%20Language.md): Decides how the migration graph is drawn: oldest contract at the bottom, one row for each contract and each migration, the arrow in the migration's own lane, and an arc only for a rollback that skips a contract. Shows a picture for each shape of graph. The pictures and rule 8 still use `├`, `┬` and `┼`, which ADR 229 forbids.

**Pages that aren't binding**

- [`migration graph` — condensed annotated-tree rendering](../../../reference/migration-graph-rendering.md): How does the code draw the migration graph in the terminal? Its rows and lanes, the characters in Unicode and ASCII, the legend, and which module does what. Describes the renderer before ADR 229, so the characters and modules are partly outdated.

<!-- recall:end -->
