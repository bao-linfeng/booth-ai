#!/usr/bin/python3 -I
"""Root-owned SSH forced command. Release data is never imported as Python."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

ROOT = Path('/opt/booth-ai/releases')
BIN = Path('/usr/local/lib/booth-deploy')
VERSION = r'[0-9]{17}-[a-f0-9]{8}'
FILES = {'release.json': 16384, 'SHA256SUMS': 4096, 'admin.tar.gz': 64 << 20,
         'client.tar.gz': 64 << 20, 'renderer.tar.gz': 16 << 20}
RESERVE = 2 << 30


def parse(command):
    if command == 'status':
        return 'status', None, []
    match = re.fullmatch(r'(check|apply|rollback) (' + VERSION + ')', command)
    if match:
        return *match.groups(), []
    match = re.fullmatch(r'put (' + VERSION + r') ([\w.-]+) ([0-9]{1,10}) ([0-9a-f]{64})', command, re.ASCII)
    if match:
        version, name, size, digest = match.groups()
        limit = (512 << 20) if name == f'booth-server-{version}.tar' else FILES.get(name, 0)
        if 0 < int(size) <= limit:
            return 'put', version, [name, int(size), digest]
    raise ValueError('denied')


def receive(directory, name, size, digest):
    directory.mkdir(exist_ok=True)
    path = directory / name
    if (directory / 'report.json').exists() or shutil.disk_usage(directory).free < RESERVE + size:
        raise ValueError('sealed or insufficient space')
    tmp = directory / '.upload'
    try:
        with tmp.open('wb') as out:
            remaining = size
            while remaining:
                chunk = sys.stdin.buffer.read(min(remaining, 1 << 20))
                if not chunk:
                    raise ValueError('short upload')
                remaining -= out.write(chunk)
        if sys.stdin.buffer.read(1):
            raise ValueError('extra bytes')
        with tmp.open('rb') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != digest:
                raise ValueError('digest mismatch')
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)
    print(json.dumps({'uploaded': name, 'sha256': digest}))


def main():
    os.umask(0o077)
    os.environ.clear()
    os.environ.update(PATH='/usr/sbin:/usr/bin:/sbin:/bin', HOME='/root', LANG='C.UTF-8')
    os.chdir(ROOT)
    action, version, args = parse(sys.argv[1])
    if action == 'put':
        with (ROOT / '.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            receive(ROOT / version, *args)
        return
    cmd = ['/usr/bin/python3', '-I', str(BIN / 'deploy.py'), action]
    if version:
        cmd.append(version)
    if action in ('apply', 'rollback'):
        # A lost SSH connection must not interrupt a cutover while services are stopped.
        result = subprocess.run(['systemd-run', '--quiet', '--wait', '--collect', *cmd],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        report = ROOT / version / 'report.json'
        if report.is_file():
            print(report.read_text())
        sys.exit(result.returncode)
    os.execv(cmd[0], cmd)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('Command denied, busy, or upload failed', file=sys.stderr)
        sys.exit(1)
