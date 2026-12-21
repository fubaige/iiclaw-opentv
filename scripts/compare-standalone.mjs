// Build both revisions first. Pass the baseline web/dist as the only argument.
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as settle } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import { createServer } from '../server/index.ts';

assert.ok(process.argv[2] && process.env.CHROME_PATH, 'Set CHROME_PATH and supply the baseline web/dist path');
const output = path.resolve('.e2e-artifacts/standalone');
await mkdir(output, { recursive: true });
const project = 'short-drama-neon-rain';
const pages = {
  home: ['/', '.otv-home-view'],
  canvas: [`/projects/${project}/canvas`, '.react-flow__node'],
  settings: ['/settings', '.otv-sc'],
  storyboard: [`/projects/${project}/storyboard`, '.otv-storyboard'],
};

async function capture(label, webDistDir) {
  const temp = await mkdtemp(path.join(tmpdir(), 'opentv-screens-'));
  const projectsDir = path.join(temp, 'projects');
  let server, browser;
  try {
    for (const name of [project, 'comic-drama-cyber-changan']) {
      await cp(path.join('examples', name), path.join(projectsDir, name), { recursive: true });
    }
    server = await createServer({
      port: 0, host: '127.0.0.1', projectsDir, webDistDir, enableWatcher: false,
      configPath: path.join(temp, 'config.json'), templatesPath: path.join(temp, 'templates.json'),
      tracking: { spmA: null },
    });
    const { url } = await server.listen(0, '127.0.0.1');
    browser = await puppeteer.launch({
      executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
    await page.setRequestInterception(true);
    page.on('request', request => {
      const asset = new URL(request.url());
      return asset.origin === new URL(url).origin || asset.protocol === 'data:' ? request.continue() : request.abort();
    });
    const shots = {};
    for (const [name, [route, selector]] of Object.entries(pages)) {
      await page.goto(new URL(route, url).href, { waitUntil: 'networkidle2' });
      await page.waitForSelector(selector, { visible: true });
      await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
      await page.evaluate(() => document.fonts.ready);
      await settle(900);
      if (name === 'storyboard') {
        // Fully buffer local clips to keep native progress indicators deterministic.
        await page.evaluate(async () => {
          for (const video of document.querySelectorAll('video')) {
            video.src = URL.createObjectURL(await (await fetch(video.src)).blob());
            video.preload = 'auto';
          }
        });
        await settle(1500);
      }
      shots[name] = await page.screenshot({ path: path.join(output, label + '-' + name + '.png') });
    }
    return shots;
  } finally {
    await browser?.close();
    await server?.close();
    await rm(temp, { recursive: true, force: true });
  }
}

const [before, after] = await Promise.all([capture('before', process.argv[2]), capture('after', 'web/dist')]);
for (const name of Object.keys(pages)) {
  const same = Buffer.from(before[name]).equals(after[name]);
  console.log(name, same ? 'identical' : 'different', output);
  if (!same) process.exitCode = 1;
}
