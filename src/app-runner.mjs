import { execFile } from 'node:child_process';
import { createUiServer } from './ui-server.mjs';
import { sync } from './connector.mjs';
import { log as terminalLog } from '@clack/prompts';

function openBrowser(url, signal) {
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$url = [Console]::In.ReadToEnd(); Start-Process -FilePath $url -WindowStyle Hidden'], { windowsHide: true, timeout: 15_000, signal },
    error => error ? reject(error) : resolve());
    child.stdin.on('error', () => {});
    child.stdin.end(url);
  });
}

export async function openWorkspace(url, { open = openBrowser, log = terminalLog.info, signal } = {}) {
  try { await open(url, signal); }
  catch { if (!signal?.aborted) log(`Could not open your browser. Open ${url} manually.`); }
}

export async function runApp(connector, { onUpdate, server,
  onReady, open, signals = process, port = 4173, log = terminalLog.info, controller = new AbortController() } = {}) {
  const { signal } = controller;
  server ??= createUiServer({ connector, shutdownSignal: signal });
  let firstPass = true;
  let closing;
  const close = () => closing ??= new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  const stop = () => controller.abort();
  const closeOnAbort = () => { if (server.listening) close(); };
  signals.on('SIGINT', stop);
  signals.on('SIGTERM', stop);
  signal.addEventListener('abort', closeOnAbort, { once: true });
  try {
    if (signal.aborted) return;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    if (signal.aborted) return;
    const url = `http://127.0.0.1:${server.address().port}${server.accessToken ? `/#${server.accessToken}` : ''}`;
    if (onReady) await onReady(url);
    else {
      log(`Your workspace → ${url}\nKeep this terminal open; Ctrl+C stops the app and sync.`);
      await openWorkspace(url, { open, log, signal });
    }
    if (signal.aborted) return;
    // Keep console input in processed mode so Windows delivers Ctrl+C as SIGINT.
    log('Collecting up to 5 courses per pass, every 15 minutes.\nThe app may be empty until the first batch is ready.');
    await sync(connector, { all: true }, { signal, onUpdate: async summary => {
      await onUpdate?.(summary);
      log(summary.state === 'retry_wait'
        ? 'Collection delayed · will retry automatically'
        : 'Coursework saved · reopen Courses or search to see updates');
      if (firstPass && summary.state !== 'retry_wait') {
        log('Local search is ready. Connect ChatGPT in Settings for AI answers.');
      }
      firstPass = false;
    } });
  } finally {
    controller.abort();
    await close();
    await connector.queue;
    signal.removeEventListener('abort', closeOnAbort);
    signals.off('SIGINT', stop);
    signals.off('SIGTERM', stop);
  }
}
