import { spawnSync } from 'node:child_process';
import { Worker, isMainThread, workerData } from 'node:worker_threads';

// Rendering and encoding block the worker's main thread, so a session that dies mid-frame is noticed here instead.
export function watchSession() {
  new Worker(new URL(import.meta.url), { workerData: { session: process.ppid }, stdout: false, stderr: false }).unref();
}

if (!isMainThread && Number.isInteger(workerData?.session)) {
  const { session } = workerData;
  const gone = () => {
    if (process.ppid !== session) return true;
    try { process.kill(session, 0); } catch (error) { return error.code === 'ESRCH'; }
    return false;
  };
  setInterval(() => {
    if (!gone()) return;
    // Stop the job's whole process tree, which includes a running encoder.
    try {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(process.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 });
      else process.kill(-process.pid, 'SIGTERM');
    } catch { /* Fall through to stopping this process alone. */ }
    process.kill(process.pid, 'SIGKILL');
  }, 200);
}
