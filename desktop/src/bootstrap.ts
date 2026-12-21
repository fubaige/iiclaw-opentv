import { desktopEnvironment } from '../../shared/api-environment.ts';
import { BRAND } from '../../shared/brand.ts';
import { app } from 'electron';
import { enableCompileCache } from 'node:module';
import path from 'node:path';
import { cacheDirectory } from './compile-cache.ts';

// Enable before importing the application graph. Electron waits for this
// top-level await, including registration of the pre-ready lifecycle hooks.
declare const __OPENTV_UPDATE_CHANNEL__: string;
const name = desktopEnvironment?.candidate || __OPENTV_UPDATE_CHANNEL__ === 'test' ? BRAND.candidateDisplayName : BRAND.displayName;
const directory = cacheDirectory(path.join(app.getPath('appData'), name), app.getVersion());
if (directory) enableCompileCache(directory);
await import('./main.ts');
