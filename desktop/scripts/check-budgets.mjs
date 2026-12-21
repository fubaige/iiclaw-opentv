import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { checkBudgets } from './budgets.cjs';
import { checkSidecarBudget } from './sidecar-budget.mjs';

const desktop = join(import.meta.dirname, '..');
const stage = join(desktop, '.stage');
const web = join(desktop, '../web/dist');
const html = await readFile(join(web, 'index.html'), 'utf8');
const assets = Array.from(html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g), m => m[1]);
const startup = JSON.parse(await readFile(join(stage, 'startup-files.json'), 'utf8'));
async function total(dir, files) {
  const sizes = await Promise.all(files.map(async name => (await stat(join(dir, name))).size));
  return sizes.reduce((a, b) => a + b, 0);
}
async function modules(dir) {
  return total(dir, (await readdir(dir)).filter(file => file.endsWith('.mjs')));
}
checkBudgets('desktop-bytes', {
  entryJs: await total(web, assets.filter(file => file.endsWith('.js'))),
  entryCss: await total(web, assets.filter(file => file.endsWith('.css'))),
  mainStartup: await total(join(desktop, 'dist'), JSON.parse(await readFile(join(desktop, 'dist/startup-files.json'), 'utf8'))),
  mainJs: await modules(join(desktop, 'dist')),
  serverEntry: await total(stage, ['server/index.mjs']),
  serverStartup: await total(stage, startup),
  serverChunks: await modules(join(stage, 'chunks')),
});

// PRs run the actual bundled CLI, without Electron downloads or signing.
await checkSidecarBudget(join(stage, 'server/index.mjs'));
