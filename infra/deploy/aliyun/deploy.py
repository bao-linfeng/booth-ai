"""Aliyun booth-ai release controller. Only gateway.py invokes this as root."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import time

BASE = Path('/opt/booth-ai')
ROOT = BASE / 'releases'
COMPOSE = Path('/opt/1panel/docker/compose/booth-ai')
YML = COMPOSE / 'docker-compose.yml'
WWW = Path('/opt/1panel/www')
HOSTS = {'client': 'boothai.baolinfeng.cn', 'admin': 'boothadmin.baolinfeng.cn'}
CLIENT = 'https://' + HOSTS['client']
PG = '1Panel-postgresql-PtfA'
MAIL = ('SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM')
PHASE = 'init'


def require(ok, label):
    if not ok:
        raise ValueError(label)


def run(*cmd, stdin=None, stdout=subprocess.PIPE, timeout=240):
    result = subprocess.run(cmd, input=stdin, stdout=stdout, stderr=subprocess.PIPE,
                            timeout=timeout, check=True)
    return result.stdout.decode().strip() if stdout == subprocess.PIPE else None


def docker(*args, **kwargs):
    return run('docker', *args, **kwargs)


def compose(path, *args, **kwargs):
    return docker('compose', '-p', 'booth-ai', '--project-directory', COMPOSE, '-f', path, *args, **kwargs)


def pg(sql, db='booth'):
    return docker('exec', PG, 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-U', 'booth', '-d', db, '-c', sql)


def checksum(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def save(file, data):
    temp = file.with_suffix('.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=True) + '\n')
    temp.replace(file)


def read(file):
    return json.loads(file.read_text())


def site(app):
    return WWW / 'sites' / HOSTS[app]


def history():
    return dict(row.split('|') for row in pg('SELECT version,checksum FROM schema_migrations ORDER BY version').splitlines())


def workload():
    jobs = ['scheme_theme_jobs', 'scheme_artwork_jobs', 'design_layout_jobs', 'design_model_jobs',
            'design_concept_jobs', 'design_background_jobs', 'foundation_tasks']
    queries = [f"SELECT count(*) FROM {table} WHERE status::text IN ('pending','queued','generating','running','settling')" for table in jobs]
    queries += [f'SELECT count(*) FROM {table} WHERE delivered_at IS NULL AND failed_at IS NULL'
                for table in ['project_receipt_emails', 'project_quotation_emails', 'project_notification_outbox']]
    queries += ['SELECT count(*) FROM cs_email_outbox WHERE sent_at IS NULL AND failed_at IS NULL AND cancelled_at IS NULL']
    counts = list(map(int, pg(' UNION ALL '.join(queries)).splitlines()))
    return {'jobs': sum(counts[:-4]), 'mail': counts[-4] + counts[-3] + counts[-1], 'notifications': counts[-2]}


def bridge():
    script = """
    import {readFileSync} from 'node:fs'
    const headers = {Authorization:'Bearer '+readFileSync(process.env.FS62_BRIDGE_TOKEN_FILE,'utf8').trim()}
    for (const path of ['/health/ready','/capacity']) {
      const res = await fetch(new URL(path,process.env.FS62_BRIDGE_URL), {headers,signal:AbortSignal.timeout(8000)})
      if (!res.ok) process.exit(1)
      if (path==='/capacity') {
        const {capacity,active,free} = await res.json()
        console.log(JSON.stringify({capacity,active,free}))
      }
    }
    """
    try:
        return json.loads(docker('exec', 'booth-ai-worker-1', 'node', '--input-type=module', '-e', script, timeout=22))
    except (subprocess.SubprocessError, ValueError):
        return None


def inspect():
    info = {}
    for app in ['api', 'worker']:
        data = json.loads(docker('inspect', 'booth-ai-' + app + '-1'))[0]
        info[app] = {'image': data['Config']['Image'], 'state': data['State']['Health']['Status']
                     if data['State']['Running'] else 'stopped'}
    return info


def ready():
    data = json.loads(run('curl', '-fsS', '--max-time', '10', 'http://127.0.0.1:3000/health/ready'))
    require(all(data['checks'].get(k) == 'ok' for k in ('database', 'redis', 'storage')), 'readiness')
    return data['checks']


def state():
    active = ROOT / 'current.json'
    return read(active) if active.exists() else {}


def resources():
    values = {'diskFreeMiB': shutil.disk_usage(BASE).free >> 20,
              'memAvailableMiB': int(re.search(r'MemAvailable:\s+(\d+)', Path('/proc/meminfo').read_text())[1]) // 1024,
              'load1': os.getloadavg()[0]}
    for metric in ('io', 'memory'):
        raw = (Path('/proc/pressure') / metric).read_text()
        values[metric + 'StallPct'] = float(re.search(r'full avg10=([\d.]+)', raw)[1])
    values['overloaded'] = (values['memAvailableMiB'] < 320 or values['ioStallPct'] > 10 or
                            values['memoryStallPct'] > 5 or values['load1'] > 4)
    return values


def status():
    result = {'current': state(), **resources()}
    last = ROOT / 'last.json'
    if last.exists():
        result['last'] = read(last)
    if result['overloaded']:
        return result
    for name, fn in [('containers', inspect), ('readiness', ready), ('bridge', bridge), ('workload', workload),
                     ('database', lambda: pg('SELECT count(*),max(version) FROM schema_migrations'))]:
        try:
            result[name] = fn()
        except Exception:
            result[name] = None
    return result


def validate(d):
    m = read(d / 'release.json')
    require(m['target'] == 'aliyun' and m['version'] == d.name and m['dirty'] is False and
            re.fullmatch('[a-f0-9]{40}', m['commit']) and d.name.endswith('-' + m['commit'][:8]), 'manifest')
    apps = set(m['components'])
    require(apps in ({'client'}, {'admin'}, {'server'}, {'server', 'renderer', 'client', 'admin'}), 'scope')
    files = ['release.json']
    for app in apps:
        if app == 'server':
            s = m['server']
            require(s['platform'] == 'linux/amd64' and s['image'] == 'booth-ai-server:' + d.name
                    and s['file'] == 'booth-server-' + d.name + '.tar', 'image')
            files.append(s['file'])
        else:
            files.append(app + '.tar.gz')
    expected = sorted(checksum(d / file) + '  ' + file for file in files)
    require(sorted((d / 'SHA256SUMS').read_text().splitlines()) == expected, 'checksums')
    if 'client' in apps:
        require(m['client']['api'] == '' and m['client']['designQuoteEnabled'] is False, 'client')
    if 'admin' in apps:
        require(m['admin']['api'] == '/api' and m['admin']['namespace'] == 'booth-aliyun', 'admin')
    return m


def extract(archive, target):
    target.mkdir()
    with tarfile.open(archive, 'r|gz') as tar:
        total = 0
        for i, item in enumerate(tar):
            total += item.size
            parts = Path(item.name).parts
            require(i < 20000 and total <= 256 << 20 and (item.isdir() or item.isfile()) and
                    not item.name.startswith('/') and not any(p.startswith('.') for p in parts) and
                    not re.search(r'\.(php\d*|cgi|pl|sh|py|pem|key)$', item.name, re.I), 'unsafe archive')
            tar.extract(item, target, filter='data', set_attrs=False)
    require((target / 'index.html').is_file(), 'missing entry')
    for file in [target, *target.rglob('*')]:
        file.chmod(0o755 if file.is_dir() else 0o644)


def proxy_check():
    for host in HOSTS.values():
        response = run('curl', '-sS', '--max-time', '12', '--resolve', host + ':443:127.0.0.1',
                       '-o', '/dev/null', '-w', '%{http_code} %{content_type}', 'https://' + host + '/api/v1/admin/me')
        require(response.startswith('401 application/json'), 'API proxy')
    code = run('curl', '-sS', '--max-time', '12', '--resolve', HOSTS['client'] + ':443:127.0.0.1',
               '-X', 'OPTIONS', '-o', '/dev/null', '-w', '%{http_code}', CLIENT + '/booth-assets/test')
    require(code == '204', 'asset proxy')


def runtime(file):
    services = json.loads(compose(file, 'config', '--format', 'json'))['services']
    require(set(services) == {'api', 'worker'}, 'compose project')
    return services


def candidate(d, image, mail):
    before = runtime(YML)
    source = YML.read_text()
    require(set(mail) == set(MAIL) and all(isinstance(v, str) and v and '\n' not in v and '\r' not in v
                                          and len(v) <= 512 for v in mail.values()), 'mail')
    values = {'image': image, 'S3_PUBLIC_ENDPOINT': CLIENT}
    for key, value in mail.items():
        if any(app['environment'].get(key) != value for app in before.values()):
            values[key] = json.dumps(value.replace('$', '$$'), ensure_ascii=False)
    for key, value in values.items():
        source, count = re.subn(r'^( +)' + key + r': .*$', lambda m: m[1] + key + ': ' + value, source, flags=re.M)
        require(count == 1, 'shared compose mapping')
    out = d / 'candidate.yml'
    out.write_text(source)
    after = runtime(out)
    for name, old in before.items():
        env = old['environment']
        require(env['CLIENT_PUBLIC_URL'] == CLIENT and env['S3_BUCKET'] == 'booth-assets'
                and env['FS62_BRIDGE_URL'] == 'http://172.30.62.1:15033' and env['NODE_ENV'] == 'production'
                and env['DESIGN_QUOTE_ENABLED'] == 'false'
                and set(env['CORS_ORIGINS'].split(',')) == {'https://' + h for h in HOSTS.values()}, 'production settings')
        env.update(mail, S3_PUBLIC_ENDPOINT=CLIENT)
        old['image'] = image
        require(after[name] == old, 'unexpected config drift')
    return sorted(set(values) & set(MAIL))


def load_image(d, s):
    file = d / s['file']
    require(checksum(file) == s['sha256'], 'image hash')
    with tarfile.open(file, 'r:') as tar:
        names = set()
        for entry in tar:
            require((entry.isdir() or entry.isfile()) and not entry.name.startswith('/') and '..' not in Path(entry.name).parts
                    and entry.name not in names and (entry.name in ('index.json', 'manifest.json', 'oci-layout', 'blobs', 'blobs/sha256')
                    or re.fullmatch(r'blobs/sha256/[0-9a-f]{64}', entry.name)), 'image archive')
            names.add(entry.name)
        manifest, = json.load(tar.extractfile('manifest.json'))
        descriptor, = json.load(tar.extractfile('index.json'))['manifests']
        tags = descriptor['annotations']
        require(manifest['RepoTags'] == [s['image']] and tags['io.containerd.image.name'] == 'docker.io/library/' + s['image']
                and tags['org.opencontainers.image.ref.name'] == d.name and descriptor['digest'] == s['ociDigest'], 'tag')
        config = json.load(tar.extractfile(manifest['Config']))
        require(config['config']['User'] == 'node' and config['architecture'] == 'amd64'
                and not config['config'].get('Volumes'), 'image user')
        # The runtime Dockerfile copies migrations last. Inspect that layer without
        # starting a second Node process on the 2 GiB production machine.
        bundled = {}
        with tarfile.open(fileobj=tar.extractfile(manifest['Layers'][-1]), mode='r|*') as layer:
            for item in layer:
                if item.isfile() and re.fullmatch(r'app/migrations/\d+_[^/]+\.sql', item.name):
                    bundled[Path(item.name).name] = hashlib.sha256(layer.extractfile(item).read()).hexdigest()
        require(len(bundled) == s['migrationCount'] and max(bundled) == s['migration'], 'migration layer')
    if not docker('image', 'ls', '--quiet', s['image']):
        docker('load', '-i', file)
    digest = docker('image', 'inspect', s['image'], '--format', '{{.Id}}')
    require(digest in (s['configDigest'], s.get('ociDigest')), 'image id')
    return digest, bundled


def check_idle(env, need_bridge=False):
    counts = workload()
    require(not counts['jobs'] and not counts['mail'] and
            not (counts['notifications'] and env.get('PROJECT_NOTIFICATION_WEBHOOK_URL')), 'pending work')
    capacity = bridge()
    require((not need_bridge and capacity is None) or (capacity and capacity['active'] == 0), 'busy renderer')


def dump(file):
    with file.open('xb') as out:
        docker('exec', PG, 'pg_dump', '-U', 'booth', '-d', 'booth', '-Fc', stdout=out)
    with file.open('rb') as stream:
        subprocess.run(['docker','exec','-i',PG,'pg_restore','-f','/dev/null'], stdin=stream, check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=120)


def rehearse(d, s):
    temp = 'booth_rehearsal_' + secrets.token_hex(6)
    file = d / 'trial.dump'
    file.unlink(missing_ok=True)
    dump(file)
    admin = ['exec', PG, 'sh', '-ec']
    docker(*admin, 'createdb -U "$POSTGRES_USER" -T template0 -O booth "$1"', 'create', temp)
    try:
        with file.open('rb') as stream:
            subprocess.run(['docker', 'exec', '-i', PG, 'pg_restore', '--exit-on-error', '--no-owner', '--no-acl',
                            '-U', 'booth', '-d', temp], stdin=stream, check=True,
                           stderr=subprocess.PIPE, stdout=subprocess.DEVNULL, timeout=300)
        require(pg('SELECT count(*) FROM schemes', temp) == pg('SELECT count(*) FROM schemes'), 'restore counts')
        require(not resources()['overloaded'] and resources()['memAvailableMiB'] >= 512, 'restore pressure')
        script = ("const u=new URL(process.env.DATABASE_URL);u.pathname='/" + temp +
                  "';process.env.DATABASE_URL=u.href;await import('./dist/scripts/migrate.js')")
        compose(d / 'candidate.yml', 'run', '--rm', '--no-deps', '-T', '--entrypoint', 'node', 'api',
                '--input-type=module', '-e', script)
        versions = pg('SELECT version FROM schema_migrations ORDER BY version', temp).splitlines()
        require(len(versions) == s['migrationCount'] and versions[-1] == s['migration'], 'migration baseline')
        return sorted(set(versions) - history().keys())
    finally:
        docker(*admin, 'dropdb -U "$POSTGRES_USER" "$1"', 'drop', temp)
        file.unlink(missing_ok=True)


def check(d, m):
    global PHASE
    PHASE = 'preflight'
    require(not resources()['overloaded'], 'host pressure')
    require(not (d / 'report.json').exists(), 'already used')
    require(all(c['state'] == 'healthy' for c in inspect().values()), 'unhealthy services')
    ready()
    proxy_check()
    require(shutil.disk_usage(BASE).free > (3 << 30) + int(run('du', '-sb', BASE / 'silo').split()[0]), 'disk')
    plan = {'version': d.name, 'apps': m['components'], 'before': state(), 'compose': checksum(YML),
            'manifest': checksum(d / 'SHA256SUMS'), 'time': time.time(), 'entries': {}, 'migrations': []}
    for app in HOSTS.keys() & set(m['components']):
        folder = site(app)
        require(not (folder / ('prev-' + d.name)).exists() and (folder / 'index').is_dir()
                and not (folder / 'index').is_symlink(), 'site baseline')
        plan['entries'][app] = checksum(folder / 'index/index.html')
        target = d / app
        if target.exists():
            shutil.rmtree(target)
        extract(d / (app + '.tar.gz'), target)
        if app == 'admin':
            require(any('"VITE_GLOB_API_URL":"/api"' in f.read_text() for f in target.glob('_app-config*.js')), 'admin API')
    current = runtime(YML)['api']['environment']
    if 'server' in m['components']:
        plan['firstOriginSwitch'] = current['S3_PUBLIC_ENDPOINT'] != CLIENT
        require(not plan['firstOriginSwitch'] or len(plan['entries']) == 2, 'both sites required')
        check_idle(current, plan['firstOriginSwitch'])
        PHASE = 'runtime'
        mail = json.loads(sys.stdin.buffer.read(8192))
        plan['mailUpdated'] = candidate(d, m['server']['image'], mail)
        plan['candidate'] = checksum(d / 'candidate.yml')
        PHASE = 'load-image'
        plan['imageId'], bundled = load_image(d, m['server'])
        PHASE = 'migration-checksums'
        plan['history'] = history()
        require(plan['history'].items() <= bundled.items(), 'database drift')
        if plan['history'] != bundled:
            PHASE = 'restore-rehearsal'
            require(resources()['memAvailableMiB'] >= 768,
                    'insufficient memory for on-host rehearsal')
            plan['migrations'] = rehearse(d, m['server'])
    else:
        require(current['S3_PUBLIC_ENDPOINT'] == CLIENT, 'complete initial migration first')
    save(d / 'plan.json', plan)
    return {k: v for k, v in plan.items() if k not in ('history', 'candidate', 'compose')}


def wait_storage():
    # Docker can accept TCP before Silo is ready, then reset the first request.
    deadline = time.monotonic() + 75
    while True:
        try:
            result = run('curl', '-sS', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '4',
                         'http://127.0.0.1:19000/minio/health/live', timeout=6)
            if result == '200':
                return
        except subprocess.SubprocessError:
            pass
        require(time.monotonic() < deadline, 'storage unavailable')
        time.sleep(2)


def archive(d, server, sites):
    backup = d / 'rollback'
    backup.mkdir()
    for app in sites:
        shutil.copy2(WWW / 'conf.d' / (HOSTS[app] + '.conf'), backup / (app + '.conf'))
    if server:
        shutil.copy2(YML, backup / YML.name)
        shutil.copy2(COMPOSE / '.env', backup / '.env')
        dump(backup / 'booth.dump')
        require(not resources()['overloaded'], 'backup pressure')
        require(docker('inspect', 'silo', '--format', '{{.State.Running}}') == 'true', 'storage not running')
        try:
            docker('stop', '-t', '60', 'silo')
            run('ionice', '-c', '3', 'tar', '-cf', backup / 'storage.tar', '-C', BASE, 'silo', 'secrets', timeout=600)
        finally:
            docker('start', 'silo')
            wait_storage()
        run('tar', '-tf', backup / 'storage.tar', stdout=subprocess.DEVNULL)
    sums = {p.name: checksum(p) for p in backup.iterdir()}
    save(backup / 'checksums.json', sums)
    verify_backup(backup)


def verify_backup(backup):
    for name, digest in read(backup / 'checksums.json').items():
        require(checksum(backup / name) == digest, 'backup verification')


def switch(source, current, old):
    require(not old.exists() and (source / 'index.html').is_file(), 'site conflict')
    current.rename(old)
    try:
        source.rename(current)
    except Exception:
        old.rename(current)
        raise


def start(file):
    tmp = COMPOSE / '.booth-candidate'
    tmp.write_bytes(file.read_bytes())
    tmp.chmod(0o600)
    tmp.replace(YML)
    compose(YML, 'up', '--no-deps', '-d', '--wait', '--wait-timeout', '160', 'api', 'worker')
    ready()
    require(all(c['state'] == 'healthy' for c in inspect().values()), 'container health')


def signed_asset():
    # Never log the URL, its query string, or object keys.
    script = """
    import {loadConfig} from './dist/config.js'
    import {createStorage} from './dist/infra/storage.js'
    import {createDatabase} from './dist/infra/database.js'
    const config=loadConfig(), db=createDatabase(config), storage=createStorage(config)
    const {rows:[{thumbnail_key:key}]}=await db.query('SELECT thumbnail_key FROM design_fixtures WHERE enabled LIMIT 1')
    const url=await storage.signDownload(key)
    if (new URL(url).origin!==process.env.S3_PUBLIC_ENDPOINT) process.exit(2)
    const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)})
    if(!res.ok || !Buffer.from(await res.arrayBuffer()).equals(await storage.getBuffer(key,8388608))) process.exit(3)
    await db.end()
    storage.close()
    """
    docker('exec', 'booth-ai-worker-1', 'node', '--input-type=module', '-e', script, timeout=30)


def verify_sites(apps):
    for app in apps:
        host = HOSTS[app]
        index = site(app) / 'index/index.html'
        html = re.sub(r'<!--.*?-->', '', index.read_text(), flags=re.S)
        scripts = re.findall(r'<script[^>]+src="/([^"]+\.js)"', html)
        require(scripts, 'no scripts')
        for name in ['index.html', *scripts]:
            require(re.fullmatch(r'[A-Za-z0-9_./~-]+', name) and '..' not in name and not name.startswith('/'), 'site path')
            data = subprocess.check_output(['curl', '-fsS', '--max-time', '15', '--resolve', host + ':443:127.0.0.1',
                                            'https://' + host + '/' + name], stderr=subprocess.PIPE)
            require(hashlib.sha256(data).hexdigest() == checksum(index.parent / name), 'site response')


def change(d, m, undo):
    global PHASE
    plan = read(d / 'plan.json')
    server = 'server' in m['components']
    sites = list(plan['entries'])
    backup = d / 'rollback'
    current = state()
    if undo:
        previous = read(d / 'report.json')
        require(current.get('latest') == d.name and previous['result'] == 'success'
                and previous['action'] == 'apply' and not plan['migrations'], 'rollback not safe')
        verify_backup(backup)
        require(checksum(YML) == previous['compose'], 'compose changed')
        for app in sites:
            require(checksum(site(app) / 'index/index.html') == previous['entries'][app], 'site changed')
    else:
        require(not resources()['overloaded'], 'host pressure')
        require(not (d / 'report.json').exists() and plan['before'] == current and
                checksum(YML) == plan['compose'] and time.time() - plan['time'] < 3600 and
                checksum(d / 'SHA256SUMS') == plan['manifest'], 'stale plan')
        for app in sites:
            require(checksum(site(app) / 'index/index.html') == plan['entries'][app], 'site changed')
        if server:
            require(checksum(d / 'candidate.yml') == plan['candidate'] and
                    docker('image', 'inspect', m['server']['image'], '--format', '{{.Id}}') == plan['imageId'], 'image changed')
    if server:
        require(history() == plan['history'], 'migration drift')
        env = runtime(YML)['api']['environment']
        check_idle(env, plan['firstOriginSwitch'])
        if not undo:
            require(resources()['memAvailableMiB'] >= 448, 'server cutover memory')
    proxy_check()
    report = {'version': d.name, 'action': 'rollback' if undo else 'apply', 'started': int(time.time()),
              'result': 'running', 'backup': str(backup), 'migrations': plan['migrations']}

    def record(phase):
        global PHASE
        PHASE = phase
        report['phase'] = phase
        save(d / 'report.json', report)
        save(ROOT / 'last.json', report)

    stopped = changed = False
    switched = []
    record('begin')
    try:
        if server:
            record('drain')
            stopped = True
            compose(YML, 'stop', '-t', '60', 'api')
            check_idle(env, plan['firstOriginSwitch'])
            compose(YML, 'stop', '-t', '180', 'worker')
        if not undo:
            record('backup')
            archive(d, server, sites)
            if server and plan['migrations']:
                record('migrate')
                compose(d / 'candidate.yml', 'run', '--rm', '--no-deps', '-T', 'api', 'node', 'dist/scripts/migrate.js')
                require(history().keys() == plan['history'].keys() | set(plan['migrations']), 'migration mismatch')
                compose(d / 'candidate.yml', 'run', '--rm', '--no-deps', '-T', 'api', 'node', 'dist/scripts/storage-init.js')
        if server:
            record('start')
            changed = True
            start(backup / YML.name if undo else d / 'candidate.yml')
            record('signed-asset')
            signed_asset()
            report['bridge'] = bridge()
            require(not plan['firstOriginSwitch'] or report['bridge'], 'renderer unavailable')
        record('switch')
        for app in sites:
            dest = site(app) / 'index'
            prev = site(app) / ('prev-' + d.name)
            src, old = (prev, d / app) if undo else (d / app, prev)
            switch(src, dest, old)
            switched.append((old, dest, src))
        record('verify')
        proxy_check()
        verify_sites(sites)
        report.update(readiness=ready(), containers=inspect(), compose=checksum(YML),
                      entries={app: checksum(site(app) / 'index/index.html') for app in sites})
        updated = {**current, 'latest': d.name, **{app: d.name for app in sites}}
        if server:
            updated['server'] = d.name
        save(ROOT / 'current.json', plan['before'] if undo else updated)
        report.update(result='success', finished=int(time.time()))
        record('complete')
    except Exception:
        report.update(result='failed', failedAt=PHASE)
        record('recovery-required')
        if not server or history() == plan['history']:
            for args in reversed(switched):
                switch(*args)
            if stopped:
                if changed:
                    start(d / 'candidate.yml' if undo else backup / YML.name)
                else:
                    compose(YML, 'up', '--no-deps', '-d', '--wait', '--wait-timeout', '160', 'api', 'worker')
            ready()
            save(ROOT / 'current.json', current)
            record('previous-version-restored')
        raise
    return report


def main():
    global PHASE
    os.umask(0o077)
    os.chdir(ROOT)
    action = sys.argv[1]
    if action == 'status':
        return status()
    require(re.fullmatch(r'[0-9]{17}-[0-9a-f]{8}', sys.argv[2]), 'version')
    d = ROOT / sys.argv[2]
    with (ROOT / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        PHASE = 'manifest'
        manifest = validate(d)
        if action == 'check':
            return check(d, manifest)
        require(action in ('apply', 'rollback'), 'action')
        PHASE = 'guard'
        return change(d, manifest, action == 'rollback')


if __name__ == '__main__':
    try:
        print(json.dumps(main()))
    except Exception as error:
        # Never echo Docker, Compose, SQL or environment diagnostics over SSH.
        failure = {'error': type(error).__name__, 'phase': PHASE}
        import traceback
        failure['line'] = [f.lineno for f in traceback.extract_tb(error.__traceback__) if f.filename == __file__][-4:]
        print(json.dumps(failure))
        sys.exit(1)
