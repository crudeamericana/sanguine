// This candidate is a separate source tree, never an in-place toolchain upgrade.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const candidate = dirname(fileURLToPath(import.meta.url));
const root = resolve(candidate, '../../../..');
const manifest = JSON.parse(readFileSync(join(candidate, 'manifest.json'), 'utf8'));
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
function verify(base, records) {
  for (const [name, expected] of Object.entries(records)) {
    const file = join(base, name);
    if (!isAbsolute(file) || !realpathSync(file).startsWith(realpathSync(base) + sep)
        || !lstatSync(file).isFile() || hash(file) !== expected) {
      throw new Error('Migration input changed: ' + name);
    }
  }
}
verify(root, manifest.baselineInputSha256);
verify(candidate, manifest.candidateOverlaySha256);
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--verify') {
  console.log('PASS: exact candidate inputs and overlays verified; active pin unchanged.');
} else {
  if (args.length !== 1 || !isAbsolute(args[0])) throw new Error('Provide one new absolute destination outside the repository, or --verify.');
  const destination = resolve(args[0]);
  if (existsSync(destination)) throw new Error('Destination already exists.');
  const parent = realpathSync(dirname(destination));
  if (parent === realpathSync(root) || parent.startsWith(realpathSync(root) + sep)) {
    throw new Error('Candidate destination must be outside the repository.');
  }
  mkdirSync(destination, { mode: 0o700 });
  for (const name of Object.keys(manifest.baselineInputSha256)) {
    const out = join(destination, name);
    mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
    copyFileSync(join(root, name), out);
  }
  const overlays = {
    'native-macos/package.blood': 'native/macos/package.blood',
    'native-macos/package.lock': 'native/macos/package.lock',
    'first-blood-widget/package.blood': 'examples/first-blood-widget/package.blood',
  };
  for (const [from, to] of Object.entries(overlays)) {
    copyFileSync(join(candidate, from), join(destination, to));
  }
  console.log('PASS: isolated 0.0.28 candidate prepared.');
}
