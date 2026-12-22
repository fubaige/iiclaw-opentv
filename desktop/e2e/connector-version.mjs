import { readFileSync } from 'node:fs';

const lock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'));
export const connectorVersion = lock.packages?.['node_modules/@powerformer/vela-cli']?.version;
if (!connectorVersion) throw new Error('Missing @powerformer/vela-cli in package-lock.json');
