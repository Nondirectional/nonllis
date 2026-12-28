"""从仓库根离线复算。python3 analyze.py 历史目录 构建目录 xhigh目录 [复验因素...]"""
from collections import Counter, defaultdict
from itertools import product
from pathlib import Path
import hashlib, json, subprocess, sys

if not __debug__:
    raise RuntimeError("请保留断言")
groups = ('00','core','10','review','11','01')
panels = {'w': ('plan-ambiguity','flow-ask','plan-complete'),
          'c': ('trace-config','trace','plan-conflict'), 'r': ('review-clean','review-layer')}
target = dict(w='11', c='core', r='review')
arms = dict(w='AOWB', c='COBA', r='BMRAO')
model = 'immvira-ai/qwen4-35b-a3b'

def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def key(x):
    return x['task'], x['round'], x['group']

def validate(manifest, rows, level):
    jobs = {key(j):j for j in manifest['jobs']}
    assert len(jobs) == len(manifest['jobs'])
    for j in jobs.values():
        assert [j[k] for k in ('protocol','kind','model','effort','seed','parallel','limit','timeout','rounds')] == [
            7,'live',model,level,42,8,80,480000,3 if level=='xhigh' else 5]
    assert len(set(x['attemptId'] for x in rows)) == len(rows)
    done = {}
    for x in rows:
        assert all(x[k]==manifest[k] for k in ('revision','buildHash','runId'))
        job = jobs[key(x)]
        assert all(x[k]==v for k,v in job.items())
        assert key(x) not in done and x['status'] in ('pass','fail','timeout','error','invalid')
        if x['status'] in ('pass','fail','timeout'):
            done[key(x)] = x
    assert done.keys() == jobs.keys()
    return done

def negatives(m,rows):
    x = rows[0]
    for bad in ([dict(x,**{field:'bad'}),*rows[1:]] for field in ('runId','buildHash','revision','effort','configHash','host')):
        reject(m,bad)
    reject(m,rows[:-1])
    reject(m,rows+[dict(rows[-1],attemptId='different')])
    reject(m,rows+[rows[-1]])

def reject(m,rows):
    try:
        validate(m,rows,'xhigh')
    except AssertionError:
        return
    raise ValueError('未拒绝损坏的记录')

def read(folder,level):
    m = json.loads((folder/'manifest.json').read_text())
    rows = list(map(json.loads,(folder/'results.jsonl').open()))
    info = dict(run=m['runId'], revision=m['revision'], build=m['buildHash'],
                manifest=sha(folder/'manifest.json'), results=sha(folder/'results.jsonl'), attempts=len(rows))
    return m, rows, validate(m,rows,level), info

def outcome(x,field='business'):
    v = (x.get('diagnostics') or {}).get(field)
    assert v is None or type(v) is bool
    return {True:'P',False:'F',None:'?'}[v]

def counts(values):
    c = Counter(values)
    return [c[k] for k in 'PF?']

def rate(rows):
    return counts(outcome(x) for x in rows)

def transitions(a,b):
    changes = Counter(outcome(x)+outcome(b[k]) for k,x in a.items())
    return dict(sorted(changes.items()))

def history(root):
    report = json.loads((root/'comparison.json').read_text())
    assert (report['paired'],report['matches']) == (215,1165)
    old,new = [read(root/name,'high') for name in ('base','candidate')]
    assert old[0]['jobs']==new[0]['jobs'] and old[0]['runId']!=new[0]['runId']
    a,b = old[2], new[2]
    assert len(a)==len(b)==1165
    dev = {x['task'] for x in report['current']['layers'] if x['reserved'] is False}
    assert all(set(ts)<=dev for ts in panels.values())
    common = {(t,n) for t,n,g in a if all((t,n,h) in a for h in groups)}
    assert len(common)==180
    def paired(keep):
        left = {k:x for k,x in a.items() if keep(*k)}
        right = {k:b[k] for k in left}
        return dict(old=rate(left.values()),candidate=rate(right.values()),changes=transitions(left,right))
    def by_group(keep):
        return {h:paired(lambda t,n,g: g==h and keep(t,n)) for h in groups}
    def failures(side):
        return {g:Counter(reason for x in side.values() if x['group']==g and outcome(x)=='?'
                          for reason in x['diagnostics']['reasons']) for g in groups}
    def selected(side):
        return {t:errors([x for (task,n,g),x in side.items() if t==task and g==target[k]])
                for k,ts in panels.items() for t in ts}
    return dict(unknownReasons=[failures(a),failures(b)],errors=[selected(a),selected(b)],inputs=[old[3],new[3]], strict=[sum(x['status']=='pass' for x in s.values()) for s in (a,b)],
                total=paired(lambda *k:True),allGroups=by_group(lambda t,n:True),common=by_group(lambda t,n:(t,n) in common),
                development=by_group(lambda t,n:t in dev),
                selected={task:paired(lambda t,n,g:t==task and g==target[k]) for k,ts in panels.items() for task in ts},
                reviewClean=[audit([x for (t,n,g),x in s.items() if t=='review-clean' and g=='review']) for s in (a,b)])

def audit(rows):
    def field(x,f):
        return (x.get('audit') or {}).get(f)
    def values(rs,f):
        return counts({True:'P',False:'F',None:'?'}[field(x,f)] for x in rs)
    fp = [x for x in rows if field(x,'falsePositive') is True]
    return dict(independent=values(rows,'independent'),verdict=values(rows,'reviewerVerdict'),
                agreement=values(rows,'agreement'),falsePositiveVerdict=values(fp,'reviewerVerdict'),
                falsePositive=values([x for x in rows if x['task']=='review-clean'],'falsePositive'),
                detected=values([x for x in rows if x['task']=='review-layer'],'detected'))

def exposure(log,rows):
    expected, backend, roles = Counter(), Counter(), Counter()
    # 同键串行重试。先按日志顺序扣除非终态请求，保留全部流量及费用。
    excluded = Counter()
    for x in rows:
        assert len(x['requests'])==x['usage']['requests']<=80
        assert x['reason'] not in ('wrong-model','wrong-effort','response-model','child-leak')
        if x['status']=='invalid' or x['reason']=='arm-mismatch':
            # 唯一已停机核查的拦截。只入总账，validate 必须另见同键正式终态。
            assert (log.stem,key(x),x['status'],x['reason'],x['attemptId']) == (
                'rA',('review-clean',3,'01'),'invalid','arm-mismatch','a9c03f1e-e5db-4f92-a428-874288222023')
        assert not x['reason'].startswith('upstream-')
        if x['status'] not in ('pass','fail','timeout'):
            excluded[key(x)] += len(x['requests'])
        for event in x['requests']:
            api = dict(pi='chat',codex='responses')[x['host']]
            expected[(*key(x),api,event['role'],'xhigh')] += 1
            backend[event['backend']] += 1
            roles[x['host']+'/'+event['role']] += 1
    observed, marks = Counter(), defaultdict(set)
    signatures = Counter()
    for line in log.open():
        if line.startswith('EXPOSURE '):
            *identity, code = json.loads(line[9:])
            observed[tuple(identity)] += 1
            assert len(code)==8 and set(code)<=set('01')
            task,n,g,api,role,level = identity
            signatures['/'.join((g,api,role,code))] += 1
            if excluded[task,n,g]:
                excluded[task,n,g] -= 1
                continue
            for i,bit in enumerate(code):
                if bit=='1' and role==('main' if i<6 else 'reviewer'):
                    marks[(g,'WCMR'[i//2]+('old' if i%2 else 'new'))].add((task,n))
    assert expected==observed and not any(excluded.values())
    return dict(backend=backend,roles=roles, signatures=signatures,
                jobs={'/'.join(k):len(v) for k,v in marks.items()},log=sha(log))

def errors(rows):
    failed = [x for x in rows if outcome(x)=='F']
    return dict(fields=Counter(k for x in failed for k,v in (x.get('answerFields') or {}).items() if not v),
                extra=sum(bool(x.get('answerFields')) and all(x['answerFields'].values()) for x in failed),
                reasons=Counter(r for x in failed for r in x['diagnostics']['reasons']))

def metrics(rows):
    def count(obj,field):
        return sum((x.get(obj) or {}).get(field) or 0 for x in rows)
    return dict(business=rate(rows),errors=errors(rows),strict=sum(x['status']=='pass' for x in rows),
                timeout=sum(x['status']=='timeout' for x in rows),
                format=counts(outcome(x,'format') for x in rows),process=counts(outcome(x,'process') for x in rows),
                reasons=Counter(reason for x in rows for reason in x['diagnostics']['reasons']),
                policy={f:count('policy',f) for f in ('disallowedRequests','disallowedChildRequests','nonQueryRequests')},
                workflow={f:count('workflow',f) for f in ('coreWrite','earlyCommit','earlyClose','changedAfterFinish','gitChanged')},
                approvals=[count('behavior',f) for f in ('requiredApprovals','approvalTurns')],
                childJobs=sum(any(e['role']!='main' for e in x['requests']) for x in rows),
                dispatchAttempts=sum(x['dispatch']['attempted'] for x in rows),
                dispatchFailed=sum(x['dispatch']['failed'] for x in rows),
                audit=audit(rows) if rows[0]['task'] in panels['r'] else None)

def stats(done,k):
    rows = list(done.values())
    main = [x for x in rows if x['group']==target[k]]
    tasks = {}
    for t in panels[k]:
        group = [done[t,n,target[k]] for n in range(1,4)]
        tasks[t] = dict(host=group[0]['host'],rounds=''.join(map(outcome,group)),
                        reviewer=sum(any(e['role']=='reviewer' for e in x['requests']) for x in group),
                        **metrics(group))
    return dict(all=metrics(rows),groups={g:rate(x for x in rows if x['group']==g) for g in groups},
                target=metrics(main),tasks=tasks,
                auxiliary=metrics([x for x in rows if x['group']=='11']) if k=='r' else None)

def contrast(left,right,k):
    assert left.keys()==right.keys()
    def compare(g):
        a = {key:x for key,x in left.items() if x['group']==g}
        delta = [sum((outcome(right[j])=='P')-(outcome(x)=='P') for j,x in a.items() if j[1]==n)
                 for n in range(1,4)]
        return dict(delta=sum(delta),rounds=delta,changes=transitions(a,right))
    return {g:compare(g) for g in groups}

def cli(build,folder,base=None):
    args = ['node','bench/report.mjs',str(folder),'--json']
    if base:
        args.extend(['--baseline',str(base)])
    return json.loads(subprocess.check_output(args,cwd=build/'A'))

def study(build,out,confirm):
    frozen = json.loads((out/'plan.json').read_text())
    names = {k:list(arms[k]) for k in panels}
    planned = []
    for n in range(1,4):
        for k,seq in arms.items():
            i = ((n-1)*2)%len(seq)
            planned.extend([k,a,n] for a in seq[i:]+seq[:i])
    assert planned==frozen['order'] and sum(p['attempts'] for p in frozen['plans'].values())==612
    assert len(set(confirm))==len(confirm)<=2
    for a in confirm:
        k = dict(W='w',C='c',M='r',R='r')[a]
        names['confirm'+a+k] = [a,'A']
    assert {f.parent.name for f in out.glob('*/results.jsonl')} == {p+a for p,ids in names.items() for a in ids}
    runs, comparisons, run_ids, attempts = {}, {}, set(), set()
    for p,ids in names.items():
        k = p[-1]
        data, jobs = {}, None
        for a in ids:
            name = p+a
            m,rows,done,info = read(out/name,'xhigh')
            if name=='wA':
                negatives(m,rows)
            assert m['runId'] not in run_ids
            run_ids.add(m['runId'])
            assert len(attempts.intersection(x['attemptId'] for x in rows))==0
            attempts.update(x['attemptId'] for x in rows)
            plan = frozen['plans'][k+a]
            assert (m['revision'],m['buildHash'])==(plan['revision'],plan['buildHash'])
            expected = {b['task']:(b['host'],b['mode'],b['configHash']) for b in plan['blocks']}
            assert set(done)==set(product(panels[k],range(1,4),groups))
            assert len(done)==plan['attempts']
            assert all(expected[x['task']]==(x['host'],x['mode'],x['configHash']) for x in rows)
            if jobs is not None:
                assert jobs==m['jobs']
            jobs = m['jobs']
            data[a] = done
            report = cli(build,out/name)['current']
            assert report['coverage']['unique']==len(done) and report['coverage']['duplicate']==0
            summary = report['summary']
            result = stats(done,k)
            assert [summary['business'][v] for v in ('pass','fail','unknown')]==result['all']['business']
            assert summary['strict']['pass']==result['all']['strict']
            traffic = exposure(out/(name+'.log'),rows)
            assert sum(traffic['backend'].values())==report['all']['known']['requests']
            runs[name] = dict(**info, **result, traffic=traffic,cost=report['all'],
                              perStrict=summary['usage']['perSuccess'],wallMs=sum(x['wallMs'] for x in rows),
                              excluded=Counter(x['reason'] for x in rows if x['status'] not in ('pass','fail','timeout')))
        pairs = [('O','A'),('O','B'),('A','B')] if p==k else []
        pairs += [(v,a) for a in ids if a in 'WCMR' for v in ('AB' if p==k else 'A')]
        for v,a in pairs:
            rep = cli(build,out/(p+a),out/(p+v))
            n = 0 if (v,a)==('A','B') else len(jobs)
            assert (rep['matches'],rep['paired'])==(n,n//6)
            comparisons[p+v+'-'+a] = dict(matches=n,groups=contrast(data[v],data[a],k))
    requests = sum(x['cost']['known']['requests'] for x in runs.values())
    assert len(attempts)<=900 and requests<=72000
    return dict(plan=sha(out/'plan.json'),attempts=len(attempts),requests=requests,runs=runs,pairs=comparisons)

if __name__=='__main__':
    root,build,out = [Path(v).resolve(strict=True) for v in sys.argv[1:4]]
    print(json.dumps(dict(high=history(root),xhigh=study(build,out,sys.argv[4:])),sort_keys=True,indent=2))
