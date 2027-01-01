#!/bin/bash
# Run once as root from a trusted directory containing gateway.py, deploy.py and deploy.pub.
set -euo pipefail
umask 077
test "$(id -u)" = 0
test "$(stat -c '%u:%a' .)" = 0:700
test -f /opt/1panel/docker/compose/booth-ai/docker-compose.yml
sed -i 's/\r$//' deploy.pub
test "$(wc -l < deploy.pub)" = 1
grep -Eq '^ssh-ed25519 [A-Za-z0-9+/=]+( [A-Za-z0-9_-]+)?$' deploy.pub
ssh-keygen -lf deploy.pub >/dev/null
python3 -I -c 'import sys; assert sys.version_info >= (3, 12)'
for command in systemd-run sudo visudo docker curl; do command -v "$command" >/dev/null; done
if id booth-deploy &>/dev/null || test -e /etc/sudoers.d/booth-deploy || test -e /var/lib/booth-deploy; then
    echo 'Existing account or configuration. Inspect before changing it.' >&2
    exit 1
fi
bin=/usr/local/lib/booth-deploy
home=/var/lib/booth-deploy
install -d -o root -g root -m 755 "$bin" "$home" "$home/.ssh"
install -d -o root -g root -m 700 /opt/booth-ai/releases
install -o root -g root -m 755 gateway.py "$bin/gateway.py"
install -o root -g root -m 700 deploy.py "$bin/deploy.py"
echo 'booth-deploy ALL=(root) NOPASSWD: /usr/local/lib/booth-deploy/gateway.py' > sudoers
visudo -cf sudoers
useradd -r -U -M -d "$home" -s /bin/sh booth-deploy
install -o root -g root -m 440 sudoers /etc/sudoers.d/booth-deploy
printf '%s %s\n' 'restrict,command="sudo -n /usr/local/lib/booth-deploy/gateway.py \"$SSH_ORIGINAL_COMMAND\""' "$(cat deploy.pub)" > authorized_keys
install -o root -g root -m 644 authorized_keys "$home/.ssh/authorized_keys"
id booth-deploy
