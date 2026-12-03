/** Explicit operator-invoked deployment. Never run from PRs or a public route.
 * Reads binding identifiers, never copies Pages secrets or invents a database.
 * The generated config is ignored by Git. Destructive cleanup stays disabled. */
import { writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
export function maintenanceConfig(project, accountId) {
  const production = project?.deployment_configs?.production;
  const d1 = production?.d1_databases?.STUDIO_DB?.id;
  const bucket = production?.r2_buckets?.STUDIO_MEDIA?.name;
  if (typeof d1 !== 'string' || !/^[a-f0-9-]{36}$/i.test(d1)) throw new Error('The production Pages project must have an existing STUDIO_DB D1 binding. No new database was created.');
  if (typeof bucket !== 'string' || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('The production Pages project must have an existing STUDIO_MEDIA R2 binding. No new bucket was created.');
  return {
    name: 'leo-studio-maintenance', account_id: accountId, main: 'studio-maintenance.ts', compatibility_date: '2026-08-11',
    workers_dev: false, keep_vars: true,
    triggers: { crons: ['23 3 * * *'] },
    // Every scripted deploy explicitly preserves the destructive safety gate.
    vars: { MEDIA_CLEANUP_ENABLED: 'false', AI_MODEL_DISCOVERY: production.env_vars?.AI_MODEL_DISCOVERY?.value === 'true' ? 'true' : 'false' },
    observability: { enabled: true },
    d1_databases: [{ binding: 'STUDIO_DB', database_id: d1 }],
    r2_buckets: [{ binding: 'STUDIO_MEDIA', bucket_name: bucket }],
  };
}
async function wrangler(args, input) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [resolve(root, 'node_modules/wrangler/bin/wrangler.js'), ...args], { cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: ['pipe', 'inherit', 'inherit'] });
    child.on('error', () => reject(new Error('Wrangler could not start. Run npm ci first.')));
    child.on('exit', code => code === 0 ? resolvePromise() : reject(new Error(`Wrangler failed with exit code ${code}.`)));
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}
async function main() {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token || !account || !/^[a-f0-9]{32}$/i.test(account)) throw new Error('Set CLOUDFLARE_API_TOKEN as a GitHub Actions secret and confirm the account ID. Never paste the token into chat.');
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/leo-mabuku-portfolio`, {
    headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  // Do not log bodies: project responses can contain sensitive configuration.
  if (!response.ok) throw new Error(`Could not read the existing Pages project (HTTP ${response.status}). Token needs Cloudflare Pages Read for this account.`);
  const data = await response.json();
  if (!data.success) throw new Error('Cloudflare could not read the Pages project. No deployment attempted.');
  const config = maintenanceConfig(data.result, account);
  const configPath = 'workers/wrangler.local.jsonc';
  await writeFile(resolve(root, configPath), JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  await wrangler(['deploy', '--config', configPath, '--keep-vars']);
  // The initial deployment creates the Worker with media deletion disabled.
  // Optional reusable secrets go over stdin, never command-line arguments or
  // workflow logs. Omitted secrets already held by Cloudflare remain untouched.
  for (const [inputName, workerName] of [['OPENROUTER_API_KEY', 'OPENROUTER_API_KEY'], ['STUDIO_GITHUB_TOKEN', 'GITHUB_TOKEN']]) {
    if (process.env[inputName]?.trim()) await wrangler(['secret', 'put', workerName, '--config', configPath], process.env[inputName].trim());
  }
  console.log('Maintenance Worker deployed with the existing Pages D1/R2 bindings. Media deletion remains disabled.');
  console.log('Daily chat expiry is scheduled. Model discovery also needs OPENROUTER_API_KEY and AI_MODEL_DISCOVERY=true.');
  console.log('Media dry-run also needs a persistent GITHUB_TOKEN on the Worker. GitHub Actions temporary tokens are not reused.');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
