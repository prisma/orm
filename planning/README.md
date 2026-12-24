# MongoDB GA plan

This folder holds the plan for moving MongoDB support in Prisma ORM 8 from Early Access to general availability (GA). It lives on the branch `planning/mongodb-ga`, which is never merged into `main`. Anyone, person or agent, can take over coordinating this work from this folder alone.

| File | What it holds |
| --- | --- |
| [plan.md](plan.md) | The goal, the bar, every project in five streams, how they depend on each other, and what is next. Start here. |
| [decisions.md](decisions.md) | What we decided and why, what we rejected, and what is still open. |
| [later-projects.md](later-projects.md) | What a brief needs for each project that has not started. |
| [rollout.md](rollout.md) | The checklist for the release that makes MongoDB GA. |
| [for-agents.md](for-agents.md) | How to coordinate this work, and how to take it over. |
| [product-manager.md](product-manager.md) | The brief of the agent that speaks for the users and the GA bar. |
| [sessions.md](sessions.md) | Which session has which project now. |
| [briefs/](briefs/) | What each building session was told. `every-brief.md` is added to each. |
| [research/](research/) | The inventory the plan rests on: evidence for every defect and gap, and the scripts that reproduced them. |

Linear holds the tickets and the state of each project, in the initiative [MongoDB GA](https://linear.app/prisma-company/initiative/3a7fd42e-8f59-4ec3-81d8-e27d820aced8). This folder holds what Linear doesn't: why, in what order, and how the pieces fit.

To change the plan, tell Will or push a commit to this branch. Do not open a pull request from it.
