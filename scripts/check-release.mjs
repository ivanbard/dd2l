import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function checkRelease(tag, version) {
  assert.equal(version.trim(), version, 'Only stable release versions can be published.');
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'Only stable release versions can be published.');
  assert.equal(tag, `v${version}`, 'Release tag must match the package version (vX.Y.Z).');
}

export function checkReleaseCommit(tag, cwd) {
  assert.match(tag || '', /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'Only stable release tags can be published.');
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, `Release validation failed: ${result.stderr}`);
    return result.stdout.trim();
  };
  const commit = git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`);
  git('merge-base', '--is-ancestor', commit, 'origin/main');
  const { version } = JSON.parse(git('show', `${commit}:package.json`));
  checkRelease(tag, version);
  return commit;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  const commit = checkReleaseCommit(process.env.RELEASE_TAG, cwd);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `commit=${commit}\n`);
  console.log(`Release ${process.env.RELEASE_TAG} matches ${commit} on main.`);
}
