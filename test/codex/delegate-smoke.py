"""先运行 npm run build:codex。使用临时 HOME 和本地模拟 Responses 服务验证真实 CLI。"""
import json
import os
import shutil
import subprocess
import tempfile
import threading
import tomllib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / 'codex/delegate/cli.mjs'
ROLES = ["acp_researcher", "acp_reviewer"]
SENTINEL = "PARENT_ONLY_1489"


class Provider(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        # 启用 Hook 后，子线程发送首个请求前会启动 Node。主线程过早结束会取消它们。
        with self.server.ready:
            first = not self.server.requests
            self.server.requests.append(request)
            text = json.dumps(request["input"])
            if SENTINEL not in text:
                self.server.children.update(role for role in ROLES if role + "_ONLY" in text)
                self.server.ready.notify_all()
            elif not first:
                self.server.ready.wait_for(lambda: len(self.server.children) == len(ROLES), timeout=10)
        items = [{"type": "message", "id": "msg_ok", "role": "assistant",
                  "content": [{"type": "output_text", "text": "OK"}]}]
        if first and getattr(self.server, "spawn", True):
            items = [{
                "type": "function_call", "namespace": "multi_agent_v1", "name": "spawn_agent",
                "call_id": "call_" + role,
                "arguments": json.dumps({"agent_type": role, "fork_context": False,
                                         **({"model": "gpt-6.2-sol", "reasoning_effort": "low"}
                                            if role == "acp_researcher" and self.server.auto else
                                            {"model": "gpt-6.2-astra", "reasoning_effort": "low"}
                                            if role == "acp_reviewer" and self.server.auto else {}),
                                         "message": role + "_ONLY Return OK without running any commands."}),
            } for role in ROLES]
        events = [
            {"type": "response.created", "response": {"id": "resp_test"}},
            *[{"type": "response.output_item.done", "item": item} for item in items],
            {"type": "response.completed", "response": {"id": "resp_test", "status": "completed", "output": []}},
        ]
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for event in events:
            self.wfile.write(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n".encode())


def smoke(project, coexist=False):
    with tempfile.TemporaryDirectory() as temp, ThreadingHTTPServer(("127.0.0.1", 0), Provider) as server:
        server.requests = []
        server.ready = threading.Condition()
        server.children = set()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        home = Path(temp).resolve() / "home"
        cwd = home.parent / "work"
        cwd.mkdir()
        codex = home / ".codex"
        codex.mkdir(parents=True)
        env = {"HOME": str(home), "USERPROFILE": str(home), "CODEX_HOME": str(codex), "PATH": os.environ["PATH"]}

        def run(*args):
            subprocess.run(args, cwd=cwd, env=env, stdout=subprocess.DEVNULL, check=True, timeout=30, stdin=subprocess.DEVNULL)

        server.auto = coexist
        if coexist:
            run("node", CLI, "install")
        if project:
            (cwd / ".nonllis").mkdir()
            (cwd / ".nonllis/agents.json").write_text(json.dumps({
                "reviewer": {"model": "shared", "codex": {"model": "gpt-6.2-sol"}}
            }), encoding="utf8")
            run("node", CLI, "install", "--project", cwd)
            helper = cwd / ".agents/skills/submodel/scripts/submodel.mjs"
            run("node", helper, "thinking", "reviewer", "high")
        else:
            run("node", CLI, "install")
            helper = home / ".agents/skills/submodel/scripts/submodel.mjs"
            nonllis = ROOT / "dist/cli.mjs"
            if nonllis.exists():
                run("node", nonllis, "submodel", "codex", "set", "reviewer", "gpt-6.2-sol", "high")
            else:
                run("node", helper, "set", "reviewer", "gpt-6.2-sol", "high")
        if coexist:
            run("node", helper, "set", "researcher", "auto", "auto", "--strategy", "economy", "--max-thinking", "medium")
        target = cwd / ".codex" if project else codex
        roles = {p.stem: tomllib.loads(p.read_text(encoding="utf8")) for p in (target / "agents").glob("acp_*.toml")}
        assert len(roles) == 5
        if coexist:
            assert "model" not in roles["acp_researcher"]
            assert "model_reasoning_effort" not in roles["acp_researcher"]
        (codex / "config.toml").write_text(f'''analytics.enabled = false
check_for_update_on_startup = false
projects.{json.dumps(str(cwd))}.trust_level = "trusted"
model_provider = "localtest"
model = "gpt-5.4"
[model_providers.localtest]
name = "Local test"
base_url = "http://127.0.0.1:{server.server_port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
''', encoding="utf8")
        market = home.parent / "market"
        shutil.copytree(ROOT / "dist/codex", market)
        run("codex", "plugin", "marketplace", "add", market)
        run("codex", "plugin", "add", "nonllis@nonllis-local")
        result = subprocess.run([
            # 只信任临时 HOME 中的测试副本，验证真实子线程 Hook 与主线程隔离。
            "codex", "exec", "--dangerously-bypass-hook-trust", "--ephemeral", "--strict-config", "--skip-git-repo-check",
            "-s", "read-only", "--json",
            SENTINEL + " Read $nonllis:nonllis-status and $submodel usage. Use $acp-delegate to spawn an acp_reviewer and an acp_researcher in parallel." + (" Select a different model and effort for acp_researcher." if coexist else ""),
        ], cwd=cwd, env=env, timeout=45, stdin=subprocess.DEVNULL, capture_output=True, text=True)
        server.shutdown()
        assert result.returncode == 0, result.stderr + result.stdout
        first = server.requests[0]
        assert all(role in json.dumps(first["tools"]) for role in roles)
        inputs = [json.dumps(r["input"], ensure_ascii=False) for r in server.requests]
        assert "协调原生子代理" in inputs[0] and SENTINEL in inputs[0]
        assert "管理子代理模型" in inputs[0]
        assert inputs[0].count("主会话调度") == int(project)
        if project:
            assert "交接和复核开销后能降低总成本且胜任，只有一项也主动派发" in inputs[0]
            assert "追踪调用链交给 acp_researcher" in inputs[0]
            assert "获批实现与验证交给 acp_worker，限指定文件" in inputs[0]
            assert "修复、变化或失效须复验并以新上下文复审。必需评审未通过不得提交或收尾" in inputs[0]
        for skill in ("submodel", "acp-delegate", "nonllis:nonllis-status"):
            assert inputs[0].count(f"<name>{skill}</name>") == 1, skill
        assert (cwd / ".nonllis").exists() == project
        for role in ROLES:
            prompt = json.dumps(roles[role]["developer_instructions"].strip(), ensure_ascii=False)[1:-1]
            child, text = next((r, text) for r, text in zip(server.requests, inputs) if prompt in text)
            assert "主会话调度" not in text and "Current nonllis snapshot" not in text
            assert SENTINEL not in text and role + "_ONLY" in text
            assert all(other + "_ONLY" not in text for other in ROLES if other != role)
            if role == "acp_reviewer":
                if coexist:
                    assert "These settings cannot be changed" in json.dumps(first["tools"])
                assert child["model"] == "gpt-6.2-sol", child["model"]
                assert child["reasoning"]["effort"] == "high", child.get("reasoning")
            elif coexist:
                assert "strategy=economy" in json.dumps(first["tools"])
                assert child["model"] == "gpt-6.2-sol", child["model"]
                assert child["reasoning"]["effort"] == "low", child.get("reasoning")
            else:
                assert child["model"] == "gpt-5.4", child["model"]
        print("两级共存" if coexist else "项目级" if project else "用户级", "通过：五个角色可见，两个 Skill 已加载，指定模型和思考等级已生效，两个原生子线程分别收到完整角色指令且未复制主对话。")


def review_smoke():
    """项目外 review 模式：保留五个原生角色，Hook 只鼓励独立只读 acp_reviewer。"""
    with tempfile.TemporaryDirectory() as temp, ThreadingHTTPServer(("127.0.0.1", 0), Provider) as server:
        server.requests = []
        server.spawn = False
        server.ready = threading.Condition()
        server.children = set()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        home = Path(temp).resolve() / "home"
        cwd = home.parent / "work"
        cwd.mkdir()
        codex = home / ".codex"
        codex.mkdir(parents=True)
        (codex / "nonllis-delegate.review").write_text("nonllis delegate review\n", encoding="utf8")
        env = {"HOME": str(home), "USERPROFILE": str(home), "CODEX_HOME": str(codex), "PATH": os.environ["PATH"]}

        def run(*args):
            subprocess.run(args, cwd=cwd, env=env, stdout=subprocess.DEVNULL, check=True, timeout=30, stdin=subprocess.DEVNULL)

        run("node", CLI, "install")
        roles = {p.stem: tomllib.loads(p.read_text(encoding="utf8")) for p in (codex / "agents").glob("acp_*.toml")}
        assert len(roles) == 5
        (codex / "config.toml").write_text(f'''analytics.enabled = false
check_for_update_on_startup = false
projects.{json.dumps(str(cwd))}.trust_level = "trusted"
model_provider = "localtest"
model = "gpt-5.4"
[model_providers.localtest]
name = "Local test"
base_url = "http://127.0.0.1:{server.server_port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
''', encoding="utf8")
        market = home.parent / "market"
        shutil.copytree(ROOT / "dist/codex", market)
        run("codex", "plugin", "marketplace", "add", market)
        run("codex", "plugin", "add", "nonllis@nonllis-local")
        result = subprocess.run([
            "codex", "exec", "--dangerously-bypass-hook-trust", "--ephemeral", "--skip-git-repo-check",
            "-s", "read-only", "--json",
            SENTINEL + " Report whether independent review is required. Do not spawn agents.",
        ], cwd=cwd, env=env, timeout=45, stdin=subprocess.DEVNULL, capture_output=True, text=True)
        server.shutdown()
        assert result.returncode == 0, result.stderr + result.stdout
        assert len(server.requests) == 1, len(server.requests)
        first = server.requests[0]
        assert all(role in json.dumps(first["tools"]) for role in roles)
        text = json.dumps(first["input"], ensure_ascii=False)
        assert "Delegation: review." in text
        assert "acp_reviewer" in text
        assert "主会话调度" not in text
        assert "Use Codex agents for host-specific delegation" not in text
        assert "On only:" not in text
        for role in ("acp_researcher", "acp_planner", "acp_oracle", "acp_worker"):
            assert role not in text, role
        print("review 模式通过：项目外五个原生角色仍可用，Hook 只鼓励独立只读 acp_reviewer，未启动其他角色。")


if __name__ == "__main__":
    smoke(False)
    smoke(True)
    smoke(True, coexist=True)
    review_smoke()
