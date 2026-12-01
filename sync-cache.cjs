const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const hash = data => createHash('sha256').update(data).digest('hex');

// Each run builds a private generation. Only the publication state can make it current.
class SyncCache {
  constructor(staging, previous) {
    this.staging = staging;
    this.previous = previous;
    fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  }

  get(key) {
    const name = hash(JSON.stringify(key));
    for (const dir of [this.staging, this.previous]) {
      if (!dir) continue;
      const file = path.join(dir, name);
      try {
        const bytes = fs.readFileSync(file);
        const data = bytes.subarray(65);
        if (bytes[64] !== 10 || hash(data) !== bytes.toString('ascii', 0, 64)) continue;
        const value = JSON.parse(data.toString('utf8'));
        if (dir !== this.staging) fs.copyFileSync(file, path.join(this.staging, name));
        return value;
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      }
    }
  }

  put(key, value) {
    const file = path.join(this.staging, hash(JSON.stringify(key)));
    const data = JSON.stringify(value);
    const tmp = file + '.' + randomUUID();
    fs.writeFileSync(tmp, hash(data) + '\n' + data, { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
}

function startCache(app, work, root, scope, force, environment = process.env) {
  const statePath = path.join(app, '.state.json');
  const parent = path.dirname(work);
  const manifestPath = path.join(parent, '.sync-cache.json');
  function stateFrom(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; }
    catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      return {};
    }
  }
  const publishedState = stateFrom(statePath);
  const manifest = stateFrom(manifestPath);
  const state = publishedState.digest && publishedState.digest === manifest.digest &&
    publishedState.publishedAt === manifest.publishedAt ? manifest : publishedState;
  const fingerprint = createHash('sha256');
  for (const file of ['package-lock.json', 'sync-cache.cjs', 'incremental-export.cjs',
    'feishu-source.mjs', 'spreadsheet-styles.mjs', 'feishu-code-preload.cjs']) {
    fingerprint.update(fs.readFileSync(path.join(app, file)));
  }
  fingerprint.update(JSON.stringify([path.resolve(root), environment.FEISHU_ENDPOINT || 'https://open.feishu.cn',
    environment.FEISHU_APP_ID, environment.FEISHU_SPACE_ID, scope, environment.FEISHU_SHEET_STYLES === '1']));
  const signature = fingerprint.digest('hex');
  const old = /^sync-cache-[a-f0-9-]{36}$/.test(manifest.cacheGeneration || '')
    ? path.join(parent, manifest.cacheGeneration) : undefined;
  const cache = new SyncCache(path.join(work, 'next-cache'), !force && state === manifest && state.cacheSignature === signature ? old : undefined);
  const generation = 'sync-cache-' + randomUUID();
  function commit(digest, documents, release, published) {
    const next = { digest, documents, release, publishedAt: published ? new Date().toISOString() : state.publishedAt,
      cacheGeneration: generation, cacheSignature: signature };
    const tmp = path.join(work, 'state.json');
    fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 });
    const destination = path.join(parent, generation);
    fs.renameSync(cache.staging, destination);
    let legacyWritten = false;
    try {
      // Installed services can write .state.json in place and atomically replace files inside work/.
      if (published) {
        fs.writeFileSync(statePath, JSON.stringify({ digest, documents, publishedAt: next.publishedAt }));
        legacyWritten = true;
      }
      fs.renameSync(tmp, manifestPath);
    } catch (error) {
      fs.rmSync(destination, { recursive: true, force: true });
      if (legacyWritten && stateFrom(statePath).publishedAt === next.publishedAt) {
        fs.writeFileSync(statePath, JSON.stringify(publishedState));
      }
      throw error;
    }
    if (old) {
      try { fs.rmSync(old, { recursive: true, force: true }); }
      catch { console.warn('Could not remove the previous private sync cache.'); }
    }
  }
  return { cache, state, commit };
}

function activateRelease(current, release, transaction, digest, count) {
  const previous = fs.existsSync(current) ? fs.realpathSync(current) : null;
  const link = path.join(path.dirname(current), '.current-' + randomUUID());
  fs.symlinkSync(release, link, 'dir');
  fs.renameSync(link, current);
  try {
    transaction?.commit(digest, count, fs.realpathSync(release), true);
  } catch (error) {
    if (fs.realpathSync(current) === fs.realpathSync(release)) {
      if (previous) {
        fs.symlinkSync(previous, link, 'dir');
        fs.renameSync(link, current);
      } else fs.unlinkSync(current);
    }
    throw error;
  }
}

module.exports = { SyncCache, startCache, activateRelease };
