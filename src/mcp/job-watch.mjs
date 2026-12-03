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
    // The job is its own process group, which includes a running encoder.
    try { process.kill(process.platform === 'win32' ? process.pid : -process.pid, 'SIGTERM'); }
    catch { process.kill(process.pid, 'SIGKILL'); }
  }, 200);
}
