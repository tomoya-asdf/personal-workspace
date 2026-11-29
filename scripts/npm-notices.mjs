import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const output = process.argv[2];
if (!output) throw new Error('Usage: node scripts/npm-notices.mjs OUTPUT_DIRECTORY');
const { packages } = JSON.parse(await readFile('package-lock.json', 'utf8'));
const accepted = new Set(['MIT', 'ISC', 'Apache-2.0', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'CC0-1.0', 'OFL-1.1', 'Unlicense']);
const choices = new Map([
  ['(MPL-2.0 OR Apache-2.0)', 'Apache-2.0'],
  ['(Apache-2.0 OR MPL-2.0)', 'Apache-2.0'],
  ['(MIT OR Apache-2.0)', 'MIT'],
  ['(Apache-2.0 OR MIT)', 'MIT'],
]);
const normalize = (license) => license.startsWith('(') || !license.includes(' OR ') ? license : '(' + license + ')';
const noticeName = /^(LICEN[CS]E|NOTICE|COPYRIGHT|COPYING|OFL|AUTHORS)(?:[._-].*|$)/i;

async function documents(dir, relative = '') {
  const found = [];
  for (const entry of await readdir(join(dir, relative), { withFileTypes: true })) {
    const path = join(relative, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules') {
      found.push(...await documents(dir, path));
    } else if (entry.isFile() && noticeName.test(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

const index = [];
const failures = [];
for (const [path, info] of Object.entries(packages).sort(([a], [b]) => a.localeCompare(b))) {
  if (!path) continue;
  const pkg = await readFile(join(path, 'package.json'), 'utf8').then(JSON.parse).catch((error) => {
    if (error.code === 'ENOENT' && info.optional) return null;
    throw error;
  });
  const declared = pkg?.license || info.license || '';
  const selected = choices.get(normalize(declared)) ?? declared;
  const scope = info.dev ? 'development' : 'runtime';
  const id = path.replaceAll('node_modules/', '').replaceAll('/', '__');
  index.push({ path, name: pkg?.name || path.split('node_modules/').at(-1), version: info.version, scope, declared: declared || null, selected: accepted.has(selected) ? selected : null, installed: Boolean(pkg) });
  if (scope === 'development') continue;
  if (!pkg || pkg.version !== info.version || !accepted.has(selected)) {
    failures.push(path + ' requires review (' + (declared || 'missing metadata') + ')');
    continue;
  }
  const docs = await documents(path);
  let hasLicense = docs.some((doc) => /^(?:.*[\\/])?(?:LICEN[CS]E|COPYING|OFL)(?:[._-].*|$)/i.test(doc));
  if (!hasLicense && selected === 'MIT') {
    // Some node-postgres subpackages publish the complete MIT text in their README.
    const readme = await readFile(join(path, 'README.md'), 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    hasLicense = /copyright[^]+?permission is hereby granted[^]+?the software is provided[^]+?other dealings in\s+the software/i.test(readme);
    if (hasLicense) docs.push('README.md');
  }
  if (!hasLicense) {
    failures.push(path + ' has no license file in the package');
    continue;
  }
  for (const doc of docs) {
    const dest = join(output, id, doc);
    await mkdir(join(dest, '..'), { recursive: true });
    await cp(join(path, doc), dest);
  }
}
await mkdir(output, { recursive: true });
await writeFile(join(output, 'inventory.json'), JSON.stringify(index, null, 2) + '\n');
if (failures.length) throw new Error(failures.join('\n'));
