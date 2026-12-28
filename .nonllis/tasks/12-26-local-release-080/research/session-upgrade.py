"""用留档 0.7.0 和待验 0.8.0 的 npm 包核对旧任务的三端只读预览。"""
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

if not __debug__:
    raise RuntimeError("请保留 assert")
previous, candidate = (Path(arg).resolve(strict=True) for arg in sys.argv[1:])
assert sha256(previous.read_bytes()).hexdigest() == "5f28e09f10a5ad1c9ea65aa6a3519c0103ddada2c310c171c40978e18efc7999"

with tempfile.TemporaryDirectory(prefix="nonllis-080-") as tmp:
    home = Path(tmp)
    repo = home / "project"
    repo.mkdir()
    prefix = home / "prefix"
    cli = prefix / "bin/nonllis"
    env = dict(HOME=tmp, PATH=os.environ["PATH"], LANG="C.UTF-8",
               GIT_CONFIG_GLOBAL="/dev/null", GIT_CONFIG_NOSYSTEM="1")

    def run(*args):
        return subprocess.check_output(args, cwd=repo, env=env, text=True, timeout=45).strip()

    def install(archive, version):
        run("npm", "install", "-g", "--prefix", prefix, "--offline", "--ignore-scripts", archive)
        assert run(cli, "--version") == version

    def snapshot():
        return {p.relative_to(repo): (p.stat().st_mtime_ns, p.read_bytes() if p.is_file() else None)
                for p in repo.rglob("*")}

    install(previous, "0.7.0")
    run("git", "init", "-q", "-b", "main")
    run(cli, "init")
    # 模拟旧项目中的会话指针和共享镜像。两版使用同一组原始会话 ID。
    dot = repo / ".nonllis"
    name = "12-01-resume"
    task = dot / "tasks" / name
    task.mkdir()
    (task / "task.json").write_text(json.dumps(dict(name=name, title="fixture", status="in_progress",
                                                    branch="main", tier="normal", tier_base="normal")))
    (task / "prd.md").write_text("# Fixture\n")
    session = "previous-session"
    keys = {"pi": session, "codex": "cx-" + sha256(session.encode()).hexdigest(),
            "omp": "omp-" + sha256(session.encode("utf-16le")).hexdigest()}
    pointers = dot / "RUNTIME/sessions"
    pointers.mkdir(parents=True, exist_ok=True)
    for key in keys.values():
        (pointers / (key + ".json")).write_text(json.dumps(dict(task=name, checkout=".", line=None)))
    (dot / "RUNTIME/active-task").write_text(name)
    before = snapshot()

    def check():
        for host in keys:
            for phase in ("turn", "compact"):
                args = [cli, "context", host, "--phase", phase, "--json"]
                bound = json.loads(run(*args, "--session", session))
                text = "".join(bound["sections"].values())
                assert name + " (fixture)" in text and "Tier: normal" in text, (host, phase, text)
                fresh = json.loads(run(*args))
                assert "Status: no_task" in "".join(fresh["sections"].values()), (host, phase, fresh)
                assert snapshot() == before, (host, phase)

    check()
    install(candidate, "0.8.0")
    check()
    stats = json.loads(run(cli, "stats", "--json"))
    assert stats["kind"] == "journal" and stats["firstReview"] is None and stats["cost"] is None
    assert json.loads(run(cli, "spec", "draft", "--json"))["facts"] == []
    for host in keys:
        args = [host, "--session", session, "--path", "new.ts", "--json"]
        preview = json.loads(run(cli, "explain", *args))
        assert preview["task"] == name and not preview["blockers"], preview
        assert json.loads(run(cli, "check", *args)) == preview
        fresh = subprocess.run([cli, "check", host, "--json"], cwd=repo, env=env,
                               text=True, capture_output=True, timeout=45)
        assert fresh.returncode == 2 and json.loads(fresh.stdout)["task"] is None
        result = json.loads(run(cli, "spec", "doctor", host, "--session", session, "--path", "new.ts", "--json"))
        assert result["task"] == name and result["history"] == []
        assert {"kind": "uncovered", "path": "new.ts"} in result["issues"]
        assert snapshot() == before
    print("0.7.0 -> 0.8.0: Pi, Codex, omp session and new window previews passed")
