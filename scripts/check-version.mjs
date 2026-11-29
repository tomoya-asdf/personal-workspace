import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { version } from '../src/version.ts';

const read = (path) => readFileSync(path, 'utf8');
const lock = JSON.parse(read('package-lock.json'));
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
assert.equal(lock.version, version, 'npm lock');
assert.equal(lock.packages[''].version, version, 'npm root package');
assert.equal(lock.packages[''].license, 'MIT', 'npm root package license');
assert.equal(read('cli/Cargo.toml').match(/^version = "([^"]+)"/m)?.[1], version, 'Cargo.toml');
assert.equal(read('cli/Cargo.lock').match(/^name = "workspace-cli"\r?\nversion = "([^"]+)"/m)?.[1], version, 'Cargo.lock');
assert.equal(read('README.md').split(/\r?\n/)[0], '# Personal Workspace v' + version);
assert.equal(read('CHANGELOG.md').match(/^## (v[^\s]+)/m)?.[1], 'v' + version);
const nodeVersion = read('.node-version').trim();
for (const line of read('Dockerfile').match(/^FROM node:.*$/gm) ?? []) {
  assert.ok(line.startsWith('FROM node:' + nodeVersion + '-'), 'Docker Node version');
}
if (process.argv[2]) assert.equal(process.argv[2], 'v' + version, 'release tag');
console.log('Version v' + version);
