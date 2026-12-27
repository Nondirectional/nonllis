# 在隔离构建根执行 python3 verify.py 新版号 [上一版离线包]。旧包应来自已核对的本地构建。
from pathlib import Path, PurePosixPath
import hashlib, json, os, shutil, subprocess, sys, tarfile, tempfile
if not __debug__:
    raise RuntimeError('请在保留 assert 的模式下运行')
version = sys.argv[1]
root = Path.cwd()
dist = root / 'dist/nonllis'
def load(path):
    return json.loads(path.read_text())
def verify_manifest(name, info):
    assert (info['name'],info['version']) == ('nonllis', version),name
meta = load(root / 'package.json')
verify_manifest('source', meta)
lock = load(root / 'package-lock.json')
verify_manifest('lock', lock)
verify_manifest('root entry', lock['packages'][''])
assert meta == load(dist / 'package.json')
plugin = dist / 'dist/codex/plugins/nonllis'
verify_manifest('codex', load(plugin / '.codex-plugin/plugin.json'))
verify_manifest('omp', load(dist / 'dist/omp/nonllis/package.json'))
allow = json.loads(subprocess.check_output(['node','--input-type=module','-e',
    "import { releaseFiles } from './delegate/release.mjs';console.log(JSON.stringify(releaseFiles))"]))
assert len(allow) == len(set(allow))
assert {p.relative_to(dist).as_posix() for p in dist.rglob('*') if p.is_file()} == set(allow)
assert not any(p.is_symlink() for p in dist.rglob('*'))
assert 'delegate/guides.mjs' in allow
assert (root/'delegate/guides.mjs').read_bytes() == (dist/'delegate/guides.mjs').read_bytes()
for file,prefix in [(root/'dist'/('nonllis-'+version+'.tgz'),'package'),(root/'dist/nonllis.tar.gz','nonllis')]:
    seen = set()
    with tarfile.open(file,'r:gz') as tar:
        for item in tar:
            path = PurePosixPath(item.name)
            assert path.parts[0] == prefix and '..' not in path.parts
            if item.isdir(): continue
            assert item.isfile(),item
            suffix = str(path.relative_to(prefix))
            assert suffix not in seen and suffix in allow
            seen.add(suffix)
            data = tar.extractfile(item).read()
            if prefix == 'package' and suffix == 'package.json':
                keys = ['name','version','description','type','license','keywords','pi','engines']
                expect = {k:meta[k] for k in keys}
                expect['bin']={'nonllis':'dist/cli.mjs'}
                assert json.loads(data) == expect
            else:
                assert data == (dist / suffix).read_bytes(),suffix
    assert seen == set(allow)
    print(file.name,len(allow),file.stat().st_size,hashlib.sha256(file.read_bytes()).hexdigest())
with tempfile.TemporaryDirectory(prefix='nonllis-dist-check-') as path:
    home = Path(path)
    repo = home / 'repo'
    (repo/'.nonllis').mkdir(parents=True)
    env={'HOME':str(home),'PATH':os.environ['PATH'],'CODEX_HOME':str(home/'.codex'),'LANG':'C.UTF-8',
        'GIT_CONFIG_GLOBAL':'/dev/null','GIT_CONFIG_NOSYSTEM':'1'}
    def run(argv, data=None):
        return subprocess.run(argv,env=env,cwd=repo,input=data,encoding='utf8',capture_output=True,timeout=30,check=True).stdout
    cli = ['node',str(dist/'dist/cli.mjs')]
    assert run(cli+['--version']).strip()==version
    for host in ['pi','codex','omp']:
        result = json.loads(run(cli+['context',host,'--guide','review','--json']))
        assert len([x for x in result['sources'] if x['kind']=='guide' and x['section']=='review'])==1
        assert '本轮建议（review）' in ''.join(result['sections'].values())
    target=home/'.codex/plugins/cache/nonllis-local/nonllis'/version
    shutil.copytree(plugin,target)
    server=load(target/'.mcp.json')['mcpServers']['nonllis']
    assert server['command']=='node'
    hello = {'jsonrpc':'2.0','id':1,'method':'initialize','params':{'protocolVersion':'2025-06-18','capabilities':{},'clientInfo':{'name':'fixture','version':'1.0.0'}}}
    reply=run([server['command'],*server['args']],json.dumps(hello)+'\n')
    response=json.loads(reply)
    assert response['id']==1
    verify_manifest('MCP initialize', response['result']['serverInfo'])
    print('CLI, MCP, guide preview, plugin manifests verified',version)
if len(sys.argv) > 2:
    previous = Path(sys.argv[2]).resolve(strict=True)
    with tarfile.open(previous, 'r:gz') as tar:
        old = json.load(tar.extractfile('package/package.json'))
        assert old['name'] == 'nonllis' and old['version'] != version
    with tempfile.TemporaryDirectory(prefix='nonllis-upgrade-') as path:
        home = Path(path)
        project = home / 'project'
        prefix = home / 'prefix'
        project.mkdir()
        env = {'HOME': str(home), 'PATH': os.environ['PATH'], 'USERPROFILE': str(home),
               'CODEX_HOME': str(home / '.codex'), 'npm_config_cache': str(home / 'cache'),
               'GIT_CONFIG_GLOBAL':'/dev/null', 'GIT_CONFIG_NOSYSTEM':'1', 'LANG':'C.UTF-8'}
        def call(*args):
            r = subprocess.run(args, env=env, cwd=project, input='', text=True, capture_output=True, timeout=60)
            assert not r.returncode, (args, r.stdout, r.stderr)
            return r.stdout
        def cli(*args):
            return call(prefix / 'bin/nonllis', *args)
        def install(archive, expected):
            call('npm', 'install', '--ignore-scripts', '--offline', '-g', '--prefix', prefix, archive)
            assert cli('--version').strip() == expected
        def snapshot():
            return {p.relative_to(project): p.read_bytes() if p.is_file() else None for p in project.rglob('*')}
        install(previous, old['version'])
        cli('init')
        spec = project / '.nonllis/spec/index.md'
        spec.write_text(spec.read_text() + '\nfixture-rule\n')
        for target in ('all','omp'):
            cli('install',target)
        # 三端默认值不同。分别选一个必须写入标记的模式，避免重置后仍然通过。
        modes = {'pi':'review', 'codex':'review', 'omp':'on'}
        for target, mode in modes.items():
            assert cli('delegate','status',target).split()[:2] != [target, mode]
            cli('delegate',mode,target)
            assert cli('delegate','status',target).split()[:2] == [target, mode]
        original = snapshot()
        install(root / 'dist' / ('nonllis-' + version + '.tgz'), version)
        for target in ('all','omp'):
            cli('update',target)
            cli('doctor',target)
        for target, mode in modes.items():
            assert cli('delegate','status',target).split()[:2] == [target, mode]
            state = json.loads(cli('context',target,'--json'))
            assert 'Status: no_task' in ''.join(state['sections'].values())
        assert snapshot() == original
        print('Offline upgrade', old['version'], '->', version, 'all three hosts, unchanged project')
