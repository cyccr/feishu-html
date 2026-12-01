import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import JSZip from 'jszip';

// Mozilla's complete browser viewer, including its worker, translations, fonts,
// CMaps and WASM codecs. The legacy build includes extra compatibility shims.
const release = '6.5.438-legacy';
const checksum = '55138aa33b5f1f6f68809895338b947f395f344eb6381d424b2420d6daa6a844';
const viewerDirectory = 'pdfjs/' + release;

export function pdfJsUrl(asset) {
  return '/' + viewerDirectory + '/web/viewer.html?file=' + encodeURIComponent(asset) + '#zoom=page-width';
}

export async function writePdfJsViewer(outDir) {
  const bytes = await fs.readFile(new URL(`./vendor/pdfjs-${release}-dist.zip`, import.meta.url));
  if (createHash('sha256').update(bytes).digest('hex') !== checksum) throw new Error('PDF.js archive checksum mismatch.');
  const zip = await JSZip.loadAsync(bytes);
  const root = path.resolve(outDir, viewerDirectory);
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || entry.name.endsWith('.map') || entry.name === 'web/compressed.tracemonkey-pldi-09.pdf') continue;
    const dest = path.resolve(root, entry.name);
    if (!dest.startsWith(root + path.sep)) throw new Error('Invalid PDF.js archive path.');
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, await entry.async('nodebuffer'));
  }
}
