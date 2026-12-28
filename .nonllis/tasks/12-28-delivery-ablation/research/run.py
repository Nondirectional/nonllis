"""python3 run.py 构建目录 结果目录 preview|pilot|screen|confirm [因素...]。只有 preview 不调用模型。"""
from pathlib import Path
import sys, json, os, subprocess as sp, datetime

if not __debug__:
    raise RuntimeError('请保留 assert')
build, out = (Path(s).resolve(strict=True) for s in sys.argv[1:3])
mode = sys.argv[3]
assert mode in ('preview','pilot','screen','confirm')
os.environ['BENCH_ENDPOINT'] = 'http://127.0.0.1:3425'
panels = dict(w=('plan-ambiguity,flow-ask,plan-complete','AOWB'),
              c=('trace-config,trace,plan-conflict','COBA'),
              r=('review-clean,review-layer','BMRAO'))
model = 'immvira-ai/qwen4-35b-a3b'
run = """import {options,runSuite} from './bench/run.mjs';
const [focus,out,round,batch] = process.argv.slice(1);
await runSuite(options(['--live','--focus',focus,'--parallel','8','--out',out,
  '--retry-errors','--batch',batch]),Number(round));"""

def schedule():
    for n in range(1,4):
        for k,(focus,arms) in panels.items():
            i = ((n-1)*2) % len(arms)
            for arm in arms[i:]+arms[:i]:
                yield k,arm,n

def base(arm):
    return build/('A' if arm=='B' else arm)

def preview(k,arm):
    focus,arms = panels[k]
    p = json.loads(sp.check_output(['node','bench/run.mjs','--live','--parallel','8','--focus',focus,'--dry-run'],cwd=base(arm)))
    assert [p[x] for x in ('kind','model','effort','rounds','seed','protocol','limit','timeout','parallel')] == [
        'live',model,'xhigh',3,42,7,80,480000,8]
    assert [x['task'] for x in p['blocks']]==focus.split(',')
    assert p['attempts']==18*len(p['blocks'])
    return p

def freeze():
    plans = {}
    for k,(focus,arms) in panels.items():
        for arm in arms:
            p = preview(k,arm)
            assert p['blocks']==plans.get(k+arms[0],p)['blocks']
            plans[k+arm] = p
    assert sum(p['attempts'] for p in plans.values())==612
    with (out/'plan.json').open('x') as f:
        json.dump(dict(plans=plans,order=list(schedule())),f,indent=2)
    print('Frozen', {k:p['buildHash'] for k,p in plans.items()})

def read(folder):
    log=folder/'results.jsonl'
    return [json.loads(s) for s in log.open()] if log.exists() else []

def batch(k,arm,n,prefix=''):
    folder = out/(prefix+k+arm)
    expected = frozen['plans'][k+arm]
    assert preview(k,arm)==expected
    goal = expected['attempts']//3
    for retry in range(3):
        def done():
            return [x for x in read(folder) if x['round']==n and x['status'] in ('pass','fail','timeout')]
        size = goal-len(done())
        if not size: return
        assert size>0
        if mode=='pilot': size=min(12,size)
        count=sum(len(read(p.parent)) for p in out.glob('*/results.jsonl'))
        assert count+size<=900 and not (out/'stop').exists()
        before=len(read(folder))
        print(datetime.datetime.now().isoformat(),folder.name,n,size,count,flush=True)
        with (out/(folder.name+'.log')).open('a') as f:
            result=sp.run(['node','--input-type=module','-e',run,panels[k][0],str(folder),str(n),str(size)],
                          cwd=base(arm),stdout=f,stderr=f)
        rows=read(folder)[before:]
        assert len(rows)==size
        for x in rows:
            assert x['model']==model and x['effort']=='xhigh' and x['round']==n and x['buildHash']==expected['buildHash']
            assert x['reason'] not in ('wrong-model','wrong-effort','response-model','child-leak','arm-mismatch')
            assert not x['reason'].startswith('upstream-')
        print('batch',len(done()),'/',goal,'requests',sum(x['usage']['requests'] for x in rows), 'rc',result.returncode,flush=True)
        if mode=='pilot': return
        if len(done())==goal: break
    assert len(done())==goal
    rep=json.loads(sp.check_output(['node','bench/report.mjs',str(folder),'--json'],cwd=base(arm)))['current']
    assert rep['coverage']['unique']==len([x for x in read(folder) if x['status'] in ('pass','fail','timeout')])
    assert rep['coverage']['duplicate']==0

if __name__=='__main__':
    if mode=='preview':
        freeze()
    else:
        frozen=json.loads((out/'plan.json').read_text())
        if mode=='pilot':
            assert not (out/'wA').exists()
            batch('w','A',1)
        elif mode=='screen':
            for args in frozen['order']: batch(*args)
        else:
            assert 1<=len(sys.argv[4:])<=2
            for arm in sys.argv[4:]:
                k = dict(W='w',C='c',M='r',R='r')[arm]
                for n in range(1,4):
                    for v in ([arm,'A'] if n%2 else ['A',arm]):
                        batch(k,v,n,'confirm'+arm)
