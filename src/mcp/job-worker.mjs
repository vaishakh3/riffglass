import { fileURLToPath } from 'node:url';
import { withJobPlan } from './job-plan.mjs';
import { watchSession } from './job-watch.mjs';

// Release only after the coordinator has recorded our PID and holds the project lease.
if (process.connected) {
  const leave = () => {
    if (process.platform === 'win32') process.exit(1);
    process.kill(-process.pid, 'SIGTERM');
  };
  process.once('disconnect', leave);
  watchSession();
  const { args, id, operation, root } = await new Promise(resolve => process.once('message', resolve));
  const cli = new URL('../../bin/riffglass.mjs', import.meta.url);
  try {
    process.argv = [process.execPath, fileURLToPath(cli), ...args, '--project', root, '--json'];
    await withJobPlan(root, id, operation, () => import(cli.href));
  } catch (error) {
    const code = /^RG\d+$/.test(error.code) ? error.code : 'RG413';
    console.error(JSON.stringify({ code, message: error.message, location: error.location, notes: error.notes ?? [] }));
    process.exitCode = 1;
  } finally {
    process.removeListener('disconnect', leave);
    if (process.connected) process.disconnect();
  }
}
