const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { SyncCache } = require('./sync-cache.cjs');

function fileDigest(file) {
  const digest = createHash('sha256');
  const buffer = Buffer.allocUnsafe(128 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    let n;
    while ((n = fs.readSync(fd, buffer, 0, buffer.length)) > 0) digest.update(buffer.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return digest.digest('hex');
}

function installIncrementalExport(api, docs, cache, previousAssets) {
  const list = api.feishuFetchWithIterator;
  const fetchBody = docs.fetchDocBody;
  const download = api.feishuDownload;
  const revisions = new Map();
  const owners = new Map();
  const counts = { blocksRead: 0, blocksReused: 0, mediaRead: 0, mediaReused: 0 };

  async function revision(id) {
    try {
      const data = await api.feishuFetch('GET', '/open-apis/docx/v1/documents/' + id, {});
      const v = data?.document?.revision_id;
      if (Number.isSafeInteger(v) && v > 0) return v;
    } catch { /* An older document or read-only app may only allow listing the blocks. */ }
  }

  api.feishuFetchWithIterator = async (method, route, params) => {
    const id = /^\/open-apis\/docx\/v1\/documents\/([\w-]+)\/blocks$/.exec(route)?.[1];
    if (!id || method !== 'GET' || params?.document_revision_id !== -1) return list(method, route, params);
    const v = await revision(id);
    const key = ['blocks', id, v];
    const hit = v && cache.get(key);
    if (Array.isArray(hit)) {
      counts.blocksReused++;
      revisions.set(id, v);
      return hit;
    }
    const blocks = await list(method, route, params);
    counts.blocksRead++;
    // Read current blocks: some readers cannot request an explicit historical revision.
    const after = v && await revision(id);
    if (after && after !== v) throw new Error('Document changed during export. Retry the publication.');
    if (v && after === v) {
      cache.put(key, blocks);
      revisions.set(id, v);
    } else revisions.delete(id);
    return blocks;
  };

  docs.fetchDocBody = async doc => {
    const result = await fetchBody(doc);
    for (const token of Object.keys(result.fileTokens || {})) {
      if (!owners.has(token)) owners.set(token, new Map());
      owners.get(token).set(doc.obj_token, revisions.get(doc.obj_token) || null);
    }
    return result;
  };

  api.feishuDownload = async (token, destination, type, hasCache) => {
    const refs = owners.get(token);
    if (!['image', 'file'].includes(type) || !/^[\w-]+$/.test(token) ||
        !refs?.size || [...refs.values()].includes(null)) {
      counts.mediaRead++;
      return download(token, destination, type, hasCache);
    }
    const key = ['media', type, token, [...refs].sort(([a], [b]) => a.localeCompare(b))];
    const hit = cache.get(key);
    if (hit && previousAssets && typeof hit.ext === 'string' && /^(?:\.[a-z0-9]+)?$/i.test(hit.ext)) {
      const src = path.join(previousAssets, token + hit.ext);
      try {
        if (fs.lstatSync(src).isFile()) {
          fs.mkdirSync(path.dirname(destination), { recursive: true });
          const restored = destination + hit.ext;
          fs.copyFileSync(src, restored);
          if (fileDigest(restored) === hit.digest) {
            counts.mediaReused++;
            return restored;
          }
          fs.unlinkSync(restored);
        }
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const file = await download(token, destination, type, hasCache);
    counts.mediaRead++;
    if (hit && !file) throw new Error('Failed to restore or download a previously cached attachment.');
    if (file) cache.put(key, { ext: path.extname(file), digest: fileDigest(file) });
    return file;
  };
  return counts;
}

function installFromEnvironment(requireExporter) {
  const env = process.env;
  if (!env.FEISHU_SYNC_CACHE_STAGE) return;
  const counts = installIncrementalExport(requireExporter('./feishu'), requireExporter('./doc'),
    new SyncCache(env.FEISHU_SYNC_CACHE_STAGE, env.FEISHU_SYNC_CACHE_PREVIOUS), env.FEISHU_SYNC_PREVIOUS_ASSETS);
  process.once('exit', () => console.error(`Feishu sync: documents read=${counts.blocksRead} reused=${counts.blocksReused}; media read=${counts.mediaRead} reused=${counts.mediaReused}`));
}

module.exports = { installFromEnvironment, installIncrementalExport };
