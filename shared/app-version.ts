import packageJson from '../package.json' with { type: 'json' };

// Vite and esbuild both inline the root package version. A packaged Electron
// app may have a different version supplied by its main process.
export const BUILD_VERSION = packageJson.version;
