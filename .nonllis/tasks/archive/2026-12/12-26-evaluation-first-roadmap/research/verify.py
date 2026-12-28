"""在仓库根只读核实路线图。用 V0.8 收尾提交固定审计边界，允许之后继续开发。"""
import json
from pathlib import Path
import re
import subprocess

if not __debug__:
    raise RuntimeError("请保留 assert")

base = "9dd87b17f9020034a653b406d6fe3b937434093c"
tip = "ba2ae6743c48aab3ae1ab324274f5966a5b86957"
here = Path(__file__).resolve().parent
archive = ".nonllis/tasks/archive/2026-12"
workspace = ".nonllis/workspace/non"


def git(*args):
    return subprocess.check_output(["git", *args], encoding="utf8").rstrip()


def read(path):
    return git("show", tip + ":" + path)


git("merge-base", "--is-ancestor", tip, "HEAD")
plan = re.findall(r"^\| (\d+) \| (\S+) \| `([^`]+)` \|", (here / "sequence.md").read_text(), re.M)
assert [int(n) for n, _, _ in plan] == list(range(1, 24))
names = {name for _, _, name in plan}
assert len(names) == 23
children = {}
for path in git("ls-tree", "-r", "--name-only", tip, ".nonllis/tasks").splitlines():
    if not path.endswith("/task.json"):
        continue
    task = json.loads(read(path))
    if task.get("parent") == here.parent.name:
        assert path == f"{archive}/{task['name']}/task.json"
        children[task["name"]] = task
assert set(children) == names

journal = read(workspace + "/journal-2.md")
index = read(workspace + "/index.md")
history = git("rev-list", "--reverse", base + ".." + tip).splitlines()
works, closes = {}, {}
for oid in history:
    message = git("show", "-s", "--format=%B", oid)
    match = re.fullmatch(r"chore\(task\): (\S+) 归档与 journal", message)
    if match:
        key = match[1]
        assert key in names and key not in closes
        closes[key] = oid
    else:
        key, = re.findall(r"^Task: (\S+)$", message, re.M)
        assert key in names and not message.startswith("wip:")
        works.setdefault(key, []).append(oid)

ordered = []
unchecked = 0
for order, stage, name in plan:
    session = int(order) + 54
    task = children[name]
    assert task["status"] == "completed" and task["branch"] == "main" and task["completed_at"]
    assert task["title"].startswith(stage + " ")
    prd = read(f"{archive}/{name}/prd.md")
    assert stage in prd and "## Acceptance Criteria" in prd
    unchecked += "- [ ]" in prd
    body, = re.findall(rf"^## Session {session}: .*?(?=^## Session |\Z)", journal, re.M | re.S)
    assert f"**Task**: {name} " in body and f"<!-- nonllis:session {session} -->" in body
    assert re.search(r"^- 验证　.*通过", body, re.M)
    review, = re.findall(r"^- 复核　independent review \(([^)]+)\): .*通过.*$", body, re.M)
    row, = re.findall(rf"^\| {session} \| .*", index, re.M)
    ids = set(works[name])
    for text in (row, body):
        assert set(re.findall(r"`([a-f0-9]{40})`", text)) == ids, name
    close = closes[name]
    paths = git("diff-tree", "--no-commit-id", "-r", "--name-only", "--no-renames", close).splitlines()
    for path in [f"{archive}/{name}/task.json", workspace + "/journal-2.md", workspace + "/index.md"]:
        assert path in paths
    ordered.extend([*works[name], close])
    print(stage, session, "+".join(x[:7] for x in works[name]), close[:7], review.split("/")[-1])
assert history == ordered
print(len(plan), "tasks,", len(history) - len(closes), "work commits,", len(closes), "close-outs,", unchecked, "PRDs with open boxes")
