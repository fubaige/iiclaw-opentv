import { resolveVelaCliBin } from '@powerformer/vela-cli';

// Run before Vite, whose own optional Rollup dependency can also be missing.
function nativeVela() {
  try {
    return resolveVelaCliBin({ strict: true });
  } catch (cause) {
    throw new Error(
      `Missing native @powerformer/vela-cli-${process.platform}-${process.arch}. ` +
      'Run npm ci --include=optional in the repository root before building the desktop app.',
      { cause },
    );
  }
}

export const vela = nativeVela();
