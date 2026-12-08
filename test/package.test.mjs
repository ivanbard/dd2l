import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPackage } from '../scripts/check-package.mjs';
import { checkRelease, checkReleaseCommit } from '../scripts/check-release.mjs';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

test('published releases require an exact stable package version tag', () => {
  for (const version of ['0.1.0', '1.0.0', '2.3.4']) checkRelease(`v${version}`, version);
  for (const tag of [undefined, '1.0.0', 'v2.0.0', 'v1.0.0; echo unsafe', 'v1.0.0\n']) {
    assert.throws(() => checkRelease(tag, '1.0.0'), /must match/);
  }
  for (const version of ['1.0.0-beta.1', '1.0.0+build', '01.0.0', '1.0', '1.0.0\n']) {
    assert.throws(() => checkRelease(`v${version}`, version), /Only stable/);
  }
});

test('release validation reads the tag from protected main before using tag code', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dd2l-release-'));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    git('init', '-q', '--template=');
    git('config', 'user.name', 'Release fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    mkdirSync(join(cwd, 'scripts'));
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ version: '1.2.3' }));
    writeFileSync(join(cwd, 'scripts', 'check-release.mjs'), 'throw new Error("tag code must not run")');
    git('add', '.'); git('commit', '-qm', 'main');
    const main = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', main);
    git('tag', 'v1.2.3');
    assert.equal(checkReleaseCommit('v1.2.3', cwd), main);
    git('tag', 'v1.2.4');
    assert.throws(() => checkReleaseCommit('v1.2.4', cwd), /must match/);
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ version: '1.2.5' }));
    git('add', '.'); git('commit', '-qm', 'outside main'); git('tag', 'v1.2.5');
    assert.throws(() => checkReleaseCommit('v1.2.5', cwd), /Release validation failed/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

const files = ['package.json', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
  'bin/dd2l.mjs', 'src/cli.mjs', 'src/app-runner.mjs', 'src/background.mjs', 'src/ui-server.mjs',
  'src/windows-ocr.ps1', 'src/pdf-worker.mjs', 'ui/index.html', 'ui/app.js',
  'ui/style.css', 'ui/typography.css', 'ui/assets/manrope-regular.woff2', 'ui/assets/manrope-semibold.woff2', 'ui/assets/manrope-bold.woff2',
  'ui/assets/manrope-OFL.txt', 'ui/assets/LUCIDE-LICENSE.txt',
  'ui/assets/workspace.js', 'ui/assets/workspace.css', 'ui/assets/workspace-LICENSE.txt'].map(path => ({ path }));

test('release rejects missing runtime files and accidentally packaged private or development files', () => {
  checkPackage(files);
  assert.throws(() => checkPackage(files.filter(file => file.path !== 'bin/dd2l.mjs')), /missing bin\/dd2l.mjs/);
  for (const path of ['.env', 'src/.env', 'src/session.dpapi', 'inventory.sqlite',
    '.npmrc', '.github/workflows/publish.yml', 'test/connector.test.mjs', 'src/private.json', 'ui/assets/cache.sqlite']) {
    assert.throws(() => checkPackage([...files, { path }]), /Unexpected package file/);
  }
});
