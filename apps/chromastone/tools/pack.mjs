// Builds the zip you upload to the Chrome Web Store (and attach to an Omnitrix release):
//   npm run pack   ->   dist/chromastone-<version>.zip
// manifest.json must sit at the zip root, and only runtime files go in: no tests, docs, tools or node_modules.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const out = join(root, 'dist', `chromastone-${manifest.version}.zip`);

mkdirSync(join(root, 'dist'), { recursive: true });
rmSync(out, { force: true });
execFileSync('zip', ['-r', '-q', '-X', out, 'manifest.json', 'src', 'icons', '-x', '*.DS_Store'], { cwd: root, stdio: 'inherit' });

const listing = execFileSync('unzip', ['-Z1', out], { encoding: 'utf8' }).trim().split('\n');
if (!listing.includes('manifest.json')) throw new Error('manifest.json is not at the zip root');
console.log(`${out}\n${listing.length} files, manifest.json at the root`);
