import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

// As in OpenMotion, append the ID after compilation so no generated line moves.
// The main process uses the same manifest for every process, including errors
// thrown before a bundle reaches its final statement.
export function debugId(source) {
  const bytes = createHash('sha256').update(source).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/, '$1-$2-$3-$4-$5');
}

export async function collectSymbols(roots, output) {
  const ids = {};
  await mkdir(output, { recursive: true });
  for (const root of roots) {
    for (const name of await readdir(root, { recursive: true })) {
      if (!/\.[cm]?js\.map$/.test(name)) continue;
      const mapFile = path.join(root, name);
      // The standalone CLI and stdio MCP entries have no desktop reporter.
      // Only the managed server owns index.mjs in the desktop symbol manifest.
      if (name === path.join('mcp', 'index.mjs.map') || name === path.join('cli', 'index.mjs.map')) {
        await unlink(mapFile);
        continue;
      }
      const bundle = mapFile.slice(0, -4);
      const file = path.basename(bundle);
      if (Object.hasOwn(ids, file)) throw new Error('Duplicate bundle filename: ' + file);
      const code = await readFile(bundle, 'utf8');
      const map = JSON.parse(await readFile(mapFile, 'utf8'));
      const id = debugId(file + '\0' + code);
      ids[file] = id;
      const tagged = code + '\n//# debugId=' + id + '\n';
      await writeFile(bundle, tagged);
      await writeFile(path.join(output, file), tagged);
      await writeFile(path.join(output, file + '.map'), JSON.stringify({ ...map, file, debug_id: id, debugId: id }));
      await unlink(mapFile);
    }
  }
  return ids;
}
