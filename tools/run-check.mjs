const TASKS = [
  { name: 'lint:correctness', args: ['bun', 'run', 'lint:correctness'] },
  { name: 'lint:readability', args: ['bun', 'run', 'lint:readability'] },
  { name: 'lint:deps', args: ['bun', 'run', 'lint:deps'] },
  { name: 'lint:tailwind', args: ['bun', 'run', 'lint:tailwind'] },
  { name: 'format:check', args: ['bun', 'run', 'format:check'] },
  { name: 'typecheck', args: ['bun', 'run', 'typecheck'] },
  { name: 'test', args: ['bun', 'run', 'test'] },
];

async function runTask(task) {
  const startedAt = performance.now();
  const proc = Bun.spawn(task.args, {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  const durationMs = Math.round(performance.now() - startedAt);

  return {
    name: task.name,
    exitCode,
    durationMs,
    stdout,
    stderr,
  };
}

const startedAt = performance.now();
const results = await Promise.all(TASKS.map(runTask));
const totalMs = Math.round(performance.now() - startedAt);
const failed = results.filter((result) => result.exitCode !== 0);

for (const result of results) {
  const status = result.exitCode === 0 ? 'PASS' : 'FAIL';

  console.log(`${status} ${result.name} (${result.durationMs}ms)`);
}

if (failed.length > 0) {
  for (const result of failed) {
    console.error(`\n--- ${result.name} (exit=${result.exitCode}) ---`);
    if (result.stdout.trim()) {
      console.error(result.stdout.trimEnd());
    }

    if (result.stderr.trim()) {
      console.error(result.stderr.trimEnd());
    }
  }

  process.exit(1);
}

console.log(`All ${results.length} checks passed in ${totalMs}ms.`);
