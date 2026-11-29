import { spawnSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

async function files(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const groups = entries.map((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
  return (await Promise.all(groups)).flat();
}

const lint = process.argv.includes('--lint');
const paths = (await Promise.all(['src', 'scripts', 'vendor', 'tests'].map(files))).flat().sort();
for (const path of paths.filter((path) => /\.[mc]?[jt]s$/.test(path))) {
  if (lint) {
    const result = spawnSync(process.execPath, ['--experimental-strip-types', '--check', path], { stdio: 'inherit' });
    if (result.status !== 0) process.exitCode = 1;
  } else {
    const source = await readFile(path, 'utf8');
    if (source.includes('\r') || /[ \t]+$/m.test(source) || !source.endsWith('\n') || source.startsWith('\uFEFF')) {
      console.error(path + ' must use UTF-8 without BOM, LF, and no trailing whitespace.');
      process.exitCode = 1;
    }
  }
}
