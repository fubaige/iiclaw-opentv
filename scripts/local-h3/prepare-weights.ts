// Optional source-tree CLI. Packaged builds call prepareWeights in the sidecar.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import lockfile from 'proper-lockfile';
import { reserveH3 } from '../../server/storage-maintenance.ts';
import { prepareWeights, totalWeightBytes } from '../../server/providers/h3-weights.ts';

const [, , root, mirror, offline] = process.argv;
const installDir = path.resolve(root);
await mkdir(installDir, { recursive: true });
const controller = new AbortController();
const release = await lockfile.lock(installDir, { onCompromised: (error) => controller.abort(error) });
let releaseActivity: (() => Promise<void>) | undefined;
let last = -1;
try {
  releaseActivity = await reserveH3('use');
  const directory = await prepareWeights(installDir, offline ? path.resolve(offline) : undefined,
    mirror === 'cn', controller.signal, (bytes) => {
      const percent = Math.floor(bytes * 100 / totalWeightBytes);
      if (percent !== last) console.error(`FL2VA ${percent}%`);
      last = percent;
    }, Boolean(offline));
  console.log(directory);
} finally {
  await releaseActivity?.();
  await release();
}
