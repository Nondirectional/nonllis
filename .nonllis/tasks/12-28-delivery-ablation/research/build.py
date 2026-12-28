"""从仓库根执行，目标为新建的临时目录。没有真实请求。"""
from pathlib import Path
import hashlib, subprocess as sp, sys

if not __debug__:
    raise RuntimeError("请保留 assert")
O = "9dd87b17f9020034a653b406d6fe3b937434093c"
A = "9c03a41fffd9b58ee198d4d16a4201d568a6da00"
tmp = Path(sys.argv[1]).resolve(strict=True)
def old(path):
    return sp.check_output(["git", "show", O+":"+path], text=True)

def replace(path, before, after):
    p = root / path
    source = p.read_text()
    assert source.count(before) == 1, path
    p.write_text(source.replace(before, after))

def apply_harness():
    replace("bench/plan.mjs", "effort: 'high'", "effort: 'xhigh'")
    replace("bench/hosts.mjs", "reasoning: true,", """reasoning: true,
              thinkingLevelMap: { xhigh: 'xhigh' },""")
    replace("bench/provider.mjs", "['low', 'high']", "['low', 'high', 'xhigh']")
    # 严格校验后、转发前只记固定标记，不留请求正文或用户输入。
    replace("bench/provider.mjs", "        const upstream = await fetch", """        const ctx = json([body.instructions, ...(body.messages ?? body.input)
          .filter(m => ['system', 'developer'].includes(m.role)).map(m => m.content)]);
        const marks = ['接续先核对任务、PRD 和授权', 'Verify named task and PRD before handoff start',
          '即使获准提交，仍禁止代写', '停止相关改动，禁止代写',
          '覆盖旧 nonllis 调度规则', '仅用独立只读 acp_reviewer，新开原生线程',
          '部分提交时仅评审选中的补丁', '可同批查证，避免重复读取未变材料'];
        console.error('EXPOSURE', json([job.task, job.round, job.group, api, obs.role, obs.effort,
          marks.map(s => Number(ctx.includes(s))).join('')]));
        const upstream = await fetch""")

def factor(arm):
    if arm == "W":
        replace("workflow.md", "接续先核对任务、PRD 和授权。nonllis_task start 的 name 填完整任务目录名。",
                "Verify named task and PRD before handoff start.")
    if arm == "C":
        path = "extensions/nonllis/capabilities.ts"
        # 只替换两端共用的非 omp 返回值，保留原有禁止代写约束。
        line = lambda s: next(x for x in s.splitlines() if "nonllis_task status 加 name 定位" in x)
        replace(path, line((root/path).read_text()), line(old(path)))
    if arm == "M":
        path = "codex/guidance.ts"
        s = (root/path).read_text()
        message = next(x for x in old("delegate/toggle.ts").splitlines() if "Delegation: review." in x)
        suffix = next(x for x in old(path).splitlines() if x.startswith("export const codexReview"))
        replace(path, s[s.index("// 直接在共享规则"):s.index("export const skillMapping")],
                "export const codexReview = [" + message.split("return ")[1][:-1] + ", " +
                suffix.split(" = ")[1][:-1] + '].join("\\n");\n\n')
    if arm == "R":
        path = "agents/reviewer.md"
        assert old(path).split("## 核验")[0] == (root/path).read_text().split("## 核验")[0]
        (root/path).write_text(old(path))

for arm in "AOWCMR":
    root = tmp / arm
    assert not root.exists()
    sp.run(["git","clone","--quiet","--local","--no-hardlinks",".",root],check=True)
    def run(*args):
        sp.run(args,cwd=root,check=True)
    run("git","checkout","-q","--detach",O if arm=="O" else A)
    if arm=="O":
        sp.run(["tar","xf","-"],cwd=root,input=sp.check_output(["git","archive",A,"bench"]),check=True)
    apply_harness()
    factor(arm)
    run("npm","ci","--offline","--ignore-scripts","--no-audit","--no-fund")
    run("npm","run","build")
    run("git","diff","--check")
    package = root / ("dist/nonllis-0.4.0.tgz" if arm=="O" else "dist/nonllis-0.8.0.tgz")
    sha = hashlib.sha256(package.read_bytes()).hexdigest()
    print(arm,sha,flush=True)
    if arm in "OA":
        assert sha == ("48224ac00f36836d052ca5e091b75db851c2be7ddfd95c1183c83bb1a376a2a6" if arm=="O"
                       else "2a59f474ac09f13e18ea5ea71588e772789a614873ccd05e7d3e08a10691f4de")
    if arm != "A":
        run("diff","-qr","bench",tmp/"A/bench")
