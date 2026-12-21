import { readdir, readFile, writeFile } from 'node:fs/promises';

// Vite library mode extracts CSS but leaves no import for the composing bundler.
const styles = (await readdir('dist')).filter(name => /^opentv-[\w-]+\.css$/.test(name));
if (styles.length !== 1) throw new Error('Expected one scoped product stylesheet');
const entry = 'dist/App.js';
await writeFile(entry, `import "./${styles[0]}";\n${await readFile(entry, 'utf8')}`);
