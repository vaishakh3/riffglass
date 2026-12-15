// Instrument only the benchmark's stdio server and the workers it starts.
// Measure the real synchronous encoder invocation, including I/O and the
// framehash output. Keep command arguments and the environment out of logs.
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync } from 'node:fs';

const file = process.env.RIFFGLASS_BENCH_LOG;
if (file) {
  const name = process.argv[2] === 'mcp' ? 'server' : 'worker';
  const write = data => appendFileSync(file, JSON.stringify(data) + '\n');
  const spawn = child.spawnSync;
  child.spawnSync = function (command, args, ...rest) {
    const started = performance.now();
    const result = spawn.call(this, command, args, ...rest);
    if (command === 'ffmpeg' && args.includes('libx264')) {
      write({ name: 'ffmpeg', status: result.status, elapsedMs: performance.now() - started });
    }
    return result;
  };
  const launch = child.spawn;
  child.spawn = function (command, args, ...rest) {
    const started = performance.now();
    const proc = launch.call(this, command, args, ...rest);
    if (command === 'ffprobe' || command === 'ffmpeg') {
      const name = command === 'ffprobe' ? 'probe' : args.includes('pcm_f32le') ? 'decode-audio' : 'decode-video';
      proc.once('close', status => write({ name, status, elapsedMs: performance.now() - started }));
    }
    return proc;
  };
  syncBuiltinESMExports();
  process.once('exit', () => {
    const { userCPUTime, systemCPUTime, maxRSS } = process.resourceUsage();
    write({ name: name === 'worker' ? process.argv[2] : name, cpuMs: (userCPUTime + systemCPUTime) / 1000,
      processMs: process.uptime() * 1000, maxRssKiB: maxRSS });
  });
}
