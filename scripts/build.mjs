import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const rootDir = dirname(fileURLToPath(new URL('../package.json', import.meta.url)));

['fitbit_cut_monitor_Code.gs', 'fitbit_cut_monitor_analytics.js'].forEach(function(file) {
  const source = readFileSync(resolve(rootDir, file), 'utf8');
  new Script(source, { filename: file });
});

JSON.parse(readFileSync(resolve(rootDir, 'appsscript.json'), 'utf8'));

console.log('Build checks passed.');
