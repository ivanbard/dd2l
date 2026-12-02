import { fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export async function startBackground() {
  const child = fork(fileURLToPath(new URL('./cli.mjs', import.meta.url)), ['background-worker'], {
    detached: true, windowsHide: true, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  let timeout;
  try {
    return await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('Timed out starting dd2l. Run dd2l stop before retrying.')), 45_000);
      child.once('error', reject);
      child.once('exit', () => reject(new Error('The dd2l worker exited before startup completed.')));
      child.once('message', ({ url, error, code }) => {
        if (error) reject(Object.assign(new Error(error), { code }));
        else resolve(url);
      });
    });
  } finally {
    clearTimeout(timeout);
    if (child.connected) child.disconnect();
    child.unref();
  }
}

const stopPath = (directory, id) => join(directory, `stop-${id}`);

export function watchForStop(directory, id, controller) {
  const path = stopPath(directory, id);
  // Windows process signals would terminate a detached worker before it can release the lock.
  const timer = setInterval(() => { if (existsSync(path)) controller.abort(); }, 250).unref();
  return async () => { clearInterval(timer); await rm(path, { force: true }); };
}

async function readOwner(directory) {
  try { return JSON.parse(await readFile(join(directory, 'worker.lock'), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) throw new Error('The dd2l worker lock could not be read. Retry if dd2l is starting.');
    throw error;
  }
}

export async function stopBackground(directory) {
  const owner = await readOwner(directory);
  if (!owner?.background) return false;
  if (typeof owner.id !== 'string' || !/^[0-9a-f-]{36}$/.test(owner.id) || !Number.isSafeInteger(owner.pid) || owner.pid <= 0) {
    throw new Error('The dd2l worker lock is invalid.');
  }
  const alive = () => {
    try { return process.kill(owner.pid, 0); }
    catch (error) { if (error.code === 'ESRCH') return false; throw error; }
  };
  if (!alive()) return false;
  const path = stopPath(directory, owner.id);
  await writeFile(path, '', { flag: 'a', mode: 0o600 });
  const deadline = Date.now() + 60_000;
  while ((await readOwner(directory))?.id === owner.id && alive()) {
    if (Date.now() >= deadline) throw new Error('dd2l is still shutting down. Run dd2l stop again to check.');
    await delay(100);
  }
  await rm(path, { force: true });
  return true;
}
