// Only the macOS packaging hook builds this helper. electron-builder signs
// the staged executable alongside the app, leaving the cached copy untouched.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const revision = '8974cc055ea9c02fcd14cc27dfda3e1027c05153';
const sha256 = 'f051698e325004971781002b9ff139fb919338829161c72fc8ebfafae9bed694';
// h3_gpu.m uses MTLCompileOptions.mathMode unconditionally.
const minOS = '15.0';
const files = ['h3', 'h3_shaders.metal', 'LICENSE', 'THIRD_PARTY_NOTICES.md'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function useBundledEncoder(source) {
  // OpenTV's bundled LGPL FFmpeg provides OpenH264, without x264's preset/CRF options.
  const patched = source.replaceAll(/"libx264",\s*"-preset", "fast", "-crf", "18"/g, '"libopenh264", "-b:v", "8M"');
  if (patched.includes('libx264') || patched === source) throw new Error('Unexpected H3 FFmpeg adapter');
  return patched;
}

async function inventory(dir) {
  const hashes = await Promise.all(files.map(async name => digest(await readFile(path.join(dir, name)))));
  return hashes.join('\n');
}

async function validBuild(dir) {
  try {
    return await readFile(path.join(dir, 'sha256'), 'utf8') === await inventory(dir);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return false;
  }
}

function checkBinary(dir, arch, run) {
  run('/usr/bin/lipo', ['./h3', '-verify_arch', arch === 'x64' ? 'x86_64' : 'arm64'], { cwd: dir });
  const output = run('/usr/bin/xcrun', ['vtool', '-show-build', './h3'], { cwd: dir, encoding: 'utf8' });
  if (!/^\s*platform MACOS\s*$/m.test(output) || output.match(/^\s*minos\s+(\S+)/m)?.[1] !== minOS) {
    throw new Error('Expected H3 deployment target macOS ' + minOS);
  }
}

export async function stageH3(arch, {
  desktop = path.resolve(import.meta.dirname, '..'), run = execFileSync, sourceDigest = sha256,
} = {}) {
  if (!['arm64', 'x64'].includes(arch) || arch !== process.arch) {
    throw new Error('Package H3 on a native Mac for the requested target architecture: ' + arch);
  }
  const cache = path.join(desktop, '.h3-cache');
  const stage = path.join(desktop, '.stage', 'h3');
  const header = path.resolve(import.meta.dirname, '../../scripts/local-h3/h3-compat.h');
  const recipe = digest(Buffer.concat([await readFile(import.meta.filename), await readFile(header)]));
  const archive = path.join(cache, sourceDigest + '.tgz');
  const compiled = path.join(cache, [revision, sourceDigest, arch, minOS, recipe].join('-'));
  await mkdir(cache, { recursive: true });
  if (!await validBuild(compiled)) {
    const work = await mkdtemp(path.join(cache, 'build-'));
    try {
      const saved = await readFile(archive).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!saved || digest(saved) !== sourceDigest) {
        const temp = path.join(work, 'source.tgz');
        run('/usr/bin/curl', ['-fsS', '--retry', '3', '-o', temp,
          'https://codeload.github.com/antirez/h3.c/tar.gz/' + revision], { timeout: 300_000 });
        if (digest(await readFile(temp)) !== sourceDigest) throw new Error('h3.c source digest mismatch');
        await rename(temp, archive);
      }
      run('/usr/bin/tar', ['-xzf', archive, '--strip-components', '1'], { cwd: work });
      const adapter = path.join(work, 'h3_ffmpeg.c');
      await writeFile(adapter, useBundledEncoder(await readFile(adapter, 'utf8')));
      await copyFile(header, path.join(work, 'h3-compat.h'));
      run('/usr/bin/make', ['-j2', 'h3', 'OBJCFLAGS=$(CFLAGS) -fobjc-arc -include h3-compat.h'], {
        cwd: work, timeout: 300_000, stdio: 'inherit', env: { ...process.env, MACOSX_DEPLOYMENT_TARGET: minOS },
      });
      checkBinary(work, arch, run);
      run('./h3', ['--help'], { cwd: work, timeout: 10_000 });
      const output = path.join(work, 'output');
      await mkdir(output);
      for (const name of files) await copyFile(path.join(work, name), path.join(output, name));
      await writeFile(path.join(output, 'sha256'), await inventory(output));
      await rm(compiled, { recursive: true, force: true });
      await rename(output, compiled);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
  await mkdir(stage, { recursive: true });
  for (const name of files) await copyFile(path.join(compiled, name), path.join(stage, name));
  checkBinary(stage, arch, run);
}
