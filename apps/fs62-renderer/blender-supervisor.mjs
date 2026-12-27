import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';

// A separate process observes the IPC channel even if the HTTP bridge is forcibly stopped.
const [blender, script, directory, timeout] = process.argv.slice(2);
const windows = process.platform === 'win32';
const child = spawn(blender, [
  '--background', join(directory, 'scene.blend'), '--disable-autoexec',
  '--python-exit-code', '1', '--python', script, '--', directory,
], { cwd: dirname(script), stdio: 'ignore', windowsHide: true, detached: !windows });

let failure;
function stop(reason) {
  if (failure || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
  failure = reason;
  if (windows) {
    const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    killer.once('error', () => child.kill());
    killer.once('close', code => { if (code) child.kill(); });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}
const timer = setTimeout(() => stop('FS62_RENDER_TIMEOUT'), Number(timeout));
process.once('message', () => stop('FS62_RENDER_CANCELLED'));
process.once('disconnect', () => stop('FS62_RENDER_INTERRUPTED'));
process.once('SIGTERM', () => stop('FS62_RENDER_INTERRUPTED'));
process.once('SIGINT', () => stop('FS62_RENDER_INTERRUPTED'));
child.once('error', () => { failure ??= 'FS62_BLENDER_START_FAILED'; });
child.once('close', (code, signal) => {
  clearTimeout(timer);
  if (code !== 0) failure ??= `FS62_BLENDER_EXIT_${code ?? signal ?? 'UNKNOWN'}`;
  if (process.connected) {
    process.send({ errorCode: failure }, () => { if (process.connected) process.disconnect(); });
  }
});
