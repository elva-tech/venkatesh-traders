import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const tempRoot = resolve(projectRoot, '.expo', 'payment-hermes-temp');
const outputDir = resolve(projectRoot, '.expo', 'payment-integration-build');
mkdirSync(tempRoot, { recursive: true });

const expoCli = require.resolve('expo/bin/cli', { paths: [projectRoot] });
const result = spawnSync(process.execPath, [expoCli, 'export', '--platform', 'android', '--output-dir', outputDir], {
  cwd: projectRoot,
  stdio: 'inherit',
  env: { ...process.env, TEMP: tempRoot, TMP: tempRoot },
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
