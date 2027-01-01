"""One-time root setup. This script is not callable by the deployment key."""
from pathlib import Path
import os
import shutil
import subprocess

HERE = Path(__file__).resolve().parent
CONF = Path('/opt/1panel/www/conf.d')
BACKUP = Path('/opt/booth-ai/pre-same-origin')
RESTY = ['docker', 'exec', '1Panel-openresty-KDkN', 'openresty']


def reload():
    subprocess.run([*RESTY, '-t'], check=True)
    subprocess.run([*RESTY, '-s', 'reload'], check=True)


def install():
    os.umask(0o077)
    changes = {}
    for site in ('boothai', 'boothadmin'):
        domain = site + '.baolinfeng.cn'
        file = CONF / (domain + '.conf')
        source = file.read_text()
        anchor = f'    root /www/sites/{domain}/index;'
        if file.is_symlink() or source.count(anchor) != 1 or '/api/' in source or '/booth-assets/' in source:
            raise ValueError('Check site configuration before migration')
        extra = (HERE / 'api.conf').read_text()
        if site == 'boothai':
            extra += '\n' + (HERE / 'assets.conf').read_text()
        changes[file] = source.replace(anchor, extra + '\n' + anchor)
    BACKUP.mkdir(mode=0o700)
    for file in changes:
        shutil.copy2(file, BACKUP / file.name)
    try:
        for file, candidate in changes.items():
            file.write_text(candidate)
        reload()
    except Exception:
        for file in changes:
            shutil.copy2(BACKUP / file.name, file)
        reload()
        raise


if __name__ == '__main__':
    install()
