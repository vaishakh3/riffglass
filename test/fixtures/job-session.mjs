// A separate Studio or agent session for recovery tests: accepts one job, reports it, and waits for the outcome.
import { projectJobs } from '../../src/mcp/jobs.mjs';

const [root, operation] = process.argv.slice(2);
// The test runner also loads this file directly; it only acts when given a project.
if (!root) process.exit(0);
const jobs = projectJobs(root);
const job = jobs.start(JSON.parse(operation));
console.log(JSON.stringify(job));
console.log(JSON.stringify(await jobs.wait(job.id, 120_000, new AbortController().signal)));
await jobs.close();
