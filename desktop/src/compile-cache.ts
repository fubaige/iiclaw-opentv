import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';

export function cacheDirectory(profile: string, version: string, appImage = process.env.APPIMAGE, execPath = process.execPath) {
  // FUSE mounts and Gatekeeper translocation can assign a different path on every launch.
  if (appImage || execPath.includes('/AppTranslocation/') || !/^\d+\.\d+\.\d+[\w.+-]*$/.test(version)) return;
  return path.join(profile, 'compile-cache', version);
}

export async function pruneOldCaches(directory: string) {
  const root = path.dirname(directory);
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== path.basename(directory) && /^\d+\.\d+\.\d+[\w.+-]*$/.test(entry.name)) {
      await rm(path.join(root, entry.name), { recursive: true, force: true });
    }
  }
}
