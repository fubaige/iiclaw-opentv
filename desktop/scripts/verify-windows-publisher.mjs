import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

export function verifyWindowsPublisher(yaml, signer) {
  assert.ok(signer?.trim(), 'Missing Authenticode signer name');
  // Every additional name authorizes another signer. Review the full list at rotation.
  assert.deepEqual(parse(yaml)?.publisherName, [signer], 'Unexpected app-update.yml publisherName');
}

if (import.meta.main) {
  verifyWindowsPublisher(readFileSync(process.argv[2], 'utf8'), process.argv[3]);
}
