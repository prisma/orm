#!/usr/bin/env python3
"""Writes the status page: progress from projects.json, what needs Will from items.json, and the live state of both from GitHub.

Publishes it as README.md on the branch planning/mongodb-ga-status, without touching the working tree.
Prints one line for each pull request that was newly approved or merged. Usage: update.py [--dry-run]
"""
import datetime, json, os, pathlib, re, subprocess, sys

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
BRANCH = "planning/mongodb-ga-status"
SEEN = ROOT / "wip/drive/mongodb-ga/status-seen.json"
APPROVERS = {"wmadden"}
HOUR = 3600


def run(*args, stdin=None, check=True):
    result = subprocess.run(args, cwd=ROOT, input=stdin, capture_output=True, text=True)
    if check and result.returncode:
        sys.exit(f"{' '.join(args[:3])}: {result.stderr.strip()}")
    return result.stdout.strip()


def live(numbers):
    fields = """number title url state isDraft mergeable mergedAt baseRefName headRefName headRefOid
      latestReviews(first: 20) { nodes { state author { login } } }
      commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }"""
    query = "query { repository(owner: \"prisma\", name: \"orm\") {" + "".join(
        f" p{n}: pullRequest(number: {n}) {{ {fields} }}" for n in numbers) + "} }"
    data = json.loads(run("gh", "api", "graphql", "-f", f"query={query}"))
    return {p["number"]: p for p in data["data"]["repository"].values()}


def approved(p):
    return any(r["state"] == "APPROVED" and r["author"]["login"] in APPROVERS for r in p["latestReviews"]["nodes"])


def read_as_a_whole(p):
    """Whether a new reader's answer on the last commit exists; see "Before a pull request goes to Will" in for-agents.md."""
    return (ROOT / f"wip/drive/mongodb-ga/judge/{p['number']}-{p['headRefOid'][:10]}.md").is_file()


def checks(p):
    rollup = p["commits"]["nodes"][0]["commit"]["statusCheckRollup"]
    return rollup["state"] if rollup else "NONE"


def condition(p):
    if p["mergeable"] == "CONFLICTING":
        return "🔧 Conflict, being fixed. You can still approve"
    return {"FAILURE": "❌ A check fails. Please wait", "ERROR": "❌ A check fails. Please wait",
            "PENDING": "🔄 Checks running. You can approve"}.get(checks(p), "✅ Ready")


def link(p):
    return f"[#{p['number']}]({p['url']})"


def table(head, rows):
    return "\n".join(["| " + " | ".join(head) + " |", "|" + " --- |" * len(head)] + ["| " + " | ".join(r) + " |" for r in rows])


def linked(text, prs):
    return re.sub(r"#(\d{5})", lambda m: link(prs[int(m[1])]) if int(m[1]) in prs else m[0], text)


def bar(done, started, total, width=20):
    """Whatever has begun shows at least one block, and only 100% fills the bar."""
    def blocks(count):
        return 0 if not count else width if count == total else min(width - 1, max(1, round(count * width / total)))
    full = blocks(done)
    half = max(blocks(done + started) - full, 1 if started and full < width else 0)
    return f"`{'█' * full}{'▒' * half}{'░' * (width - full - half)}`"


def ticket_state(refs, prs):
    """A ticket maps to its pull requests; "more" says that work remains when they have merged."""
    numbers = [r for r in refs if r != "more"]
    if not numbers:
        return "waiting"
    return "done" if "more" not in refs and all(prs[n]["state"] == "MERGED" for n in numbers) else "started"


def pull_requests(project, prs, asked, halted):
    groups = {"Merged": [], "Approved": [], "Waits for you": [], "In work": [], "Halted": []}
    for n in sorted({r for refs in project["tickets"].values() for r in refs if r != "more"}):
        p = prs[n]
        if p["state"] == "CLOSED":
            continue
        name = ("Merged" if p["state"] == "MERGED" else "Halted" if n in halted and not approved(p) else "In work" if p["isDraft"] else "Approved" if approved(p)
                else "Waits for you" if n in asked and read_as_a_whole(p) else "In work")
        groups[name].append(link(p))
    return "<br>".join(f"{name}: {', '.join(ls)}" for name, ls in groups.items() if ls)


def progress(plan, items, prs):
    asked = {i["n"] for i in items["pull_requests"] if i.get("asked")}
    halted = {i["n"] for i in items["pull_requests"] if i.get("halted")}
    rows, sections, sums = [], [], [0] * 6
    for number, stream in enumerate(plan["streams"], 1):
        counts, lines = [0] * 6, []
        for project in stream["projects"]:
            states = [ticket_state(refs, prs) for refs in project["tickets"].values()]
            done, total = states.count("done"), len(states)
            kind = "done" if done == total else "started" if done or "started" in states else "waiting"
            symbol = {"done": "✅", "started": "❓" if project.get("decision") else "🔄", "waiting": "⏳"}[kind]
            for i, add in enumerate([kind == "done", 1, done, total, states.count("started"), states.count("waiting")]):
                counts[i] += add
            lines.append([project["n"], f"{symbol} {done}/{total}", f"[{project['what']}]({project['url']})",
                          pull_requests(project, prs, asked, halted) or "Not started", "" if kind == "done" else linked(project["next"], prs)])
        sums = [a + b for a, b in zip(sums, counts)]
        rows.append(summary(stream["name"], counts))
        sections += ["", f"## Stream {number}: {stream['name']}", "", stream["about"], "",
                     table(["#", "Progress", "Project", "Pull requests", "Next"], lines)]
    rows.append([f"**{c}**" if not c.startswith("`") else c for c in summary("All streams", sums)])
    return ["## How far from GA", "",
            "All projects here are musts for GA. A project is done when all its tickets are, and a ticket when all its work has merged. The bar counts tickets: █ done, ▒ in progress, ░ not started.", "",
            table(["Stream", "Projects done", "Tickets done", "Bar", "Tickets in progress", "Tickets not started"], rows), "",
            "**Progress** is a symbol, then the tickets done of all tickets: ✅ done · 🔄 in progress · ⏳ not started · ❓ needs a decision from you."] + sections


def summary(name, c):
    return [name, f"{c[0]} of {c[1]}", f"{c[2]} of {c[3]} ({c[2] * 100 // c[3]}%)", bar(c[2], c[4], c[3]), str(c[4]), str(c[5])]


def page(items, plan, prs):
    by_branch = {p["headRefName"]: p for p in prs.values()}
    needs, work, going, ahead, merged, halted = [], [], [], [], [], []
    for item in items["pull_requests"]:
        p, what = prs[item["n"]], item["what"]
        base = by_branch.get(p["baseRefName"])
        after = f"Merges after {link(base)}" if base and base["state"] == "OPEN" else ""
        if p["state"] == "MERGED":
            merged.append((p["mergedAt"], [link(p), what, p["mergedAt"][:10]]))
        elif p["state"] == "CLOSED":
            continue
        elif item.get("halted") and not approved(p):
            halted.append([link(p), what, linked(item["next"], prs)])
        elif approved(p):
            going.append([link(p), what, "Back in work" if p["isDraft"] else linked(item.get("next", ""), prs) or after or "Merging"])
        elif item.get("asked") and not p["isDraft"] and read_as_a_whole(p):
            needs.append([str(len(needs) + 1), link(p), what, linked(item["weigh"], prs), condition(p), after])
        elif item.get("asked"):
            work.append([link(p), what, "Back in work. Please skip it for now" if p["isDraft"] else "Not yet read as a whole on its last commit. Please skip it for now"])
        else:
            ahead.append([link(p), what, linked(item.get("next", ""), prs)])
    count, others = len(needs), len(items["other"])
    out = ["# MongoDB GA: status", "",
           f"Updated {{time}}. {linked(plan['note'], prs)}", "",
           f"**[Needs you](#what-needs-you):** {count} pull request{'' if count == 1 else 's'} to approve, and {others} other thing{'' if others == 1 else 's'}.", ""]
    out += progress(plan, items, prs)
    out += ["", "## What needs you", "", "### Pull requests to approve", ""]
    out += ["Best from the top: those hold up the most other work. You can approve one before the one it merges after.", "",
            table(["", "Pull request", "What changes", "What to weigh", "State", "Order"], needs)] if needs else ["Nothing to approve."]
    if items["other"]:
        out += ["", "### Other things", "", table(["What", "When"], [[linked(o["what"], prs), linked(o["urgency"], prs)] for o in items["other"]])]
    if going:
        out += ["", "## Pull requests: approved, on the way", "", table(["Pull request", "What changes", "State"], going)]
    if work or ahead:
        out += ["", "## Pull requests: in work, nothing to do", "", table(["Pull request", "What changes", "State"], work + ahead)]
    if halted:
        out += ["", "## Pull requests: halted", "", "Nothing happens on these until you lift the halt. Then each goes through CodeRabbit and Steward before it comes to you.", "", table(["Pull request", "What changes", "When it can go on"], halted)]
    if merged:
        out += ["", "## Pull requests: merged", "", table(["Pull request", "What changes", "Merged"], [r for _, r in sorted(merged, reverse=True)])]
    out += ["", "---", "", "This page follows GitHub every few minutes. The plan is in [planning/mongodb-ga](https://github.com/prisma/orm/blob/planning/mongodb-ga/planning/index.md), and the tickets are in [Linear](https://linear.app/prisma-company/initiative/3a7fd42e-8f59-4ec3-81d8-e27d820aced8).", ""]
    return "\n".join(out)


def publish(text):
    ref = f"refs/remotes/origin/{BRANCH}"
    run("git", "fetch", "-q", "origin", f"+refs/heads/{BRANCH}:{ref}", check=False)
    parent = run("git", "rev-parse", "-q", "--verify", ref, check=False)
    now = datetime.datetime.now(datetime.timezone.utc)
    if parent:
        old = run("git", "show", f"{parent}:README.md")
        age = now.timestamp() - int(run("git", "log", "-1", "--format=%ct", parent))
        same = re.sub(r"Updated \d[^.]*\.", "", old) == re.sub(r"Updated \d[^.]*\.", "", text).strip()
        if same and age < HOUR:
            return
    blob = run("git", "hash-object", "-w", "--stdin", stdin=text.replace("{time}", now.strftime("%Y-%m-%d %H:%M UTC")))
    tree = run("git", "mktree", stdin=f"100644 blob {blob}\tREADME.md\n")
    commit = run("git", "commit-tree", "-S", tree, *(["-p", parent] if parent else []), "-m", "Update the status page")
    run("git", "push", "-q", "origin", f"{commit}:refs/heads/{BRANCH}")


def news(prs):
    seen = json.loads(SEEN.read_text()) if SEEN.exists() else {}
    current = {str(n): "merged" if p["state"] == "MERGED" else "approved" if approved(p) else "open" for n, p in prs.items()}
    if seen:
        for n, state in current.items():
            if state != "open" and seen.get(n) != state:
                print(f"#{n} {state}: {prs[int(n)]['title']}")
    SEEN.parent.mkdir(parents=True, exist_ok=True)
    SEEN.write_text(json.dumps(current))


items = json.loads((HERE / "items.json").read_text())
plan = json.loads((HERE / "projects.json").read_text())
mapped = {r for s in plan["streams"] for p in s["projects"] for refs in p["tickets"].values() for r in refs if r != "more"}
prs = live(sorted({i["n"] for i in items["pull_requests"]} | mapped))
text = page(items, plan, prs)
if "--dry-run" in sys.argv:
    print(text)
else:
    publish(text)
    news(prs)
