import { parentPort, workerData } from 'node:worker_threads';
import { getDocumentProxy, renderPageAsImage } from 'unpdf';

let document;
try {
  document = await getDocumentProxy(new Uint8Array(workerData));
  if (document.numPages > 250) throw new Error('page limit');
  const pageTexts = [];
  const images = [];
  const links = [];
  let ocrLimited = false;
  let truncated = false, length = 0;
  for (let index = 0; index < document.numPages; index++) {
    if (index && length + 2 > 1_000_000) { truncated = true; break; }
    const page = await document.getPage(index + 1);
    const reader = page.streamTextContent().getReader();
    const parts = [];
    let remaining = Math.max(0, 1_000_000 - length - (index ? 2 : 0));
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const item of value.items) {
        if (item.str == null || (!item.str && !item.hasEOL)) continue;
        if (item.str.length > remaining) { parts.push(item.str.slice(0, remaining)); truncated = true; break; }
        parts.push(item.str); remaining -= item.str.length;
        if (item.hasEOL) {
          if (!remaining) { truncated = true; break; }
          parts.push('\n'); remaining--;
        }
      }
      if (truncated) { await reader.cancel(); break; }
    }
    const pageText = parts.join('');
    pageTexts.push(pageText);
    length += pageText.length + (index ? 2 : 0);
    for (const annotation of await page.getAnnotations()) if (annotation.url && links.length < 200) links.push({ url: annotation.url, label: '', page: index + 1 });
    if (truncated) break;
    if (pageText.trim()) continue;
    if (!(await page.getOperatorList()).fnArray.length) continue;
    const viewport = page.getViewport({ scale: 1.5 });
    if (images.length === 10 || viewport.width * viewport.height > 16_000_000) { ocrLimited = true; continue; }
    images.push({ index, bytes: await renderPageAsImage(document, index + 1, { scale: 1.5, canvasImport: () => import('@napi-rs/canvas') }) });
  }
  const text = pageTexts.join('\n\n');
  parentPort.postMessage({ text, pageTexts,
    pages: document.numPages, truncated: truncated || ocrLimited, ocrLimited, images, links });
} catch {
  parentPort.postMessage({ error: 'PDF text extraction failed or exceeded the 250-page limit; bytes remain available.' });
} finally { await document?.loadingTask?.destroy(); }
