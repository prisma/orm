---
okf_version: "0.3"
title: "MongoDB GA plan"
description: "Plan, decisions, evidence and handover guide for making MongoDB support in Prisma ORM 8 generally available. Use it to coordinate that work or to find out why something was decided."
---

# MongoDB GA plan

The plan for moving MongoDB support in Prisma ORM 8 from Early Access to general availability (GA). Anyone, person or agent, can take over coordinating this work from this folder alone. Start with the plan, then the guide for coordinators.

# Files

* [plan.md](plan.md) - The goal, the bar, every project in five streams, how they depend on each other, and what is next. Start here.
* [What needs Will](https://github.com/prisma/orm/blob/planning/mongodb-ga-status/README.md) - Pull requests to approve and other requests, updated every few minutes. Kept in [status](status/).
* [decisions.md](decisions.md) - What we decided and why, what we rejected, and what is still open.
* [later-projects.md](later-projects.md) - What a brief needs for each project that has not started.
* [rollout.md](rollout.md) - The checklist for the release that makes MongoDB GA.
* [for-agents.md](for-agents.md) - How to coordinate this work, and how to take it over.
* [product-manager.md](product-manager.md) - The brief of the agent that speaks for the users and the GA bar.
* [sessions.md](sessions.md) - Which session has which project now.
* [briefs](briefs/) - What each building session was told. `every-brief.md` is added to each.
* [research](research/README.md) - The inventory the plan rests on: evidence for every defect and gap, and the scripts that reproduced them.
* [decisions/](decisions/) - Decisions that have a history or need an argument, one file each.

# How this folder is kept

Linear holds the tickets and the state of each project, in the initiative [MongoDB GA](https://linear.app/prisma-company/initiative/3a7fd42e-8f59-4ec3-81d8-e27d820aced8). This folder holds what Linear doesn't: why, in what order, and how the pieces fit.

It follows the [Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md), which is Markdown with a short header:

* `generated` says who wrote the current text and when. Change it when you change the meaning.
* `status: deprecated` with `superseded_by` marks something replaced. Keep the old file.
* `stale_after` is the date to check a file again. Set it only where one is known.
* `status` says whether a document is current, never how far a project is.
* Don't add `verified` with a person's name unless that person confirmed the file. Who agreed to a decision is in its text.
* Decisions are rows in `decisions.md`. Give one its own file when it needs an argument or gets replaced.
* Briefs and reproductions carry no header.

To change the plan, tell Will or push a commit to this branch. Do not open a pull request from it.
