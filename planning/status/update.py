#!/usr/bin/env python3
"""Writes the page of what needs Will, from items.json and the live state on GitHub.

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
    fields = """number title url state isDraft mergeable mergedAt baseRefName headRefName
      latestReviews(first: 20) { nodes { state author { login } } }
      commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }"""
    query = "query { repository(owner: \"prisma\", name: \"orm\") {" + "".join(
        f" p{n}: pullRequest(number: {n}) {{ {fields} }}" for n in numbers) + "} }"
    data = json.loads(run("gh", "api", "graphql", "-f", f"query={query}"))
    return {p["number"]: p for p in data["data"]["repository"].values()}


def approved(p):
    return any(r["state"] == "APPROVED" and r["author"]["login"] in APPROVERS for r in p["latestReviews"]["nodes"])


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


def page(items, prs):
    by_branch = {p["headRefName"]: p for p in prs.values()}
    needs, work, going, ahead, merged = [], [], [], [], []
    for item in items["pull_requests"]:
        p, what = prs[item["n"]], item["what"]
        base = by_branch.get(p["baseRefName"])
        after = f"Merges after {link(base)}" if base and base["state"] == "OPEN" else ""
        if p["state"] == "MERGED":
            merged.append((p["mergedAt"], [link(p), what, p["mergedAt"][:10]]))
        elif p["state"] == "CLOSED":
            continue
        elif approved(p):
            going.append([link(p), what, "Back in work" if p["isDraft"] else after or linked(item.get("next", ""), prs) or "Merging"])
        elif item.get("asked") and not p["isDraft"]:
            needs.append([str(len(needs) + 1), link(p), what, linked(item["weigh"], prs), condition(p), after])
        elif item.get("asked"):
            work.append([link(p), what, "Back in work. Please skip it for now"])
        else:
            ahead.append([link(p), what, linked(item.get("next", ""), prs)])
    out = ["# MongoDB GA: what needs you", ""]
    count = len(needs)
    out += [f"**{count} pull request{'' if count == 1 else 's'} to approve, and {len(items['other'])} other thing{'' if len(items['other']) == 1 else 's'}.** Updated {{time}}.", ""]
    out += ["## Pull requests to approve", ""]
    out += ["Best from the top: those hold up the most other work. You can approve one before the one it merges after.", "",
            table(["", "Pull request", "What changes", "What to weigh", "State", "Order"], needs)] if needs else ["Nothing to approve."]
    if items["other"]:
        out += ["", "## Other things that need you", "", table(["What", "When"], [[linked(o["what"], prs), linked(o["urgency"], prs)] for o in items["other"]])]
    if going:
        out += ["", "## Approved, on the way", "", table(["Pull request", "What changes", "State"], going)]
    if work or ahead:
        out += ["", "## Not ready yet: nothing to do", "", table(["Pull request", "What changes", "State"], work + ahead)]
    if merged:
        out += ["", "## Merged", "", table(["Pull request", "What changes", "Merged"], [r for _, r in sorted(merged, reverse=True)])]
    out += ["", "---", "", "This page follows GitHub every few minutes. The plan is in [planning/mongodb-ga](https://github.com/prisma/orm/blob/planning/mongodb-ga/planning/index.md), and the progress of each project in [Linear](https://linear.app/prisma-company/initiative/3a7fd42e-8f59-4ec3-81d8-e27d820aced8).", ""]
    return "\n".join(out)


def publish(text):
    ref = f"refs/remotes/origin/{BRANCH}"
    run("git", "fetch", "-q", "origin", f"+refs/heads/{BRANCH}:{ref}", check=False)
    parent = run("git", "rev-parse", "-q", "--verify", ref, check=False)
    now = datetime.datetime.now(datetime.timezone.utc)
    if parent:
        old = run("git", "show", f"{parent}:README.md")
        age = now.timestamp() - int(run("git", "log", "-1", "--format=%ct", parent))
        same = re.sub(r"Updated [^.]*\.", "", old) == re.sub(r"Updated [^.]*\.", "", text).strip()
        if same and age < HOUR:
            return
    blob = run("git", "hash-object", "-w", "--stdin", stdin=text.replace("{time}", now.strftime("%Y-%m-%d %H:%M UTC")))
    tree = run("git", "mktree", stdin=f"100644 blob {blob}\tREADME.md\n")
    commit = run("git", "commit-tree", "-S", tree, *(["-p", parent] if parent else []), "-m", "Update what needs Will")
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
prs = live([i["n"] for i in items["pull_requests"]])
text = page(items, prs)
if "--dry-run" in sys.argv:
    print(text)
else:
    publish(text)
    news(prs)
