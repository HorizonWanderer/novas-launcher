const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const UA = 'NovasLauncher/1.0 (minecraft launcher)';

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

function sha1File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1');
    fs.createReadStream(file).on('data', d => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

async function fileOk(dest, sha1, size) {
  try {
    const st = await fs.promises.stat(dest);
    if (size && st.size !== size) return false;
    if (sha1) return (await sha1File(dest)) === sha1.toLowerCase();
    return st.size > 0;
  } catch {
    return false;
  }
}

/**
 * Download a single file. Skips if it already exists with a matching hash.
 * Returns the final URL (after redirects).
 */
async function downloadFile(url, dest, { sha1, size, headers, retries = 3, force = false, onBytes } = {}) {
  if (!force && (await fileOk(dest, sha1, size))) return url;
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  let lastErr;
  for (let attempt = 0; attempt < retries; attempt++) {
    const tmp = dest + '.part';
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, ...(headers || {}) }, redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const body = Readable.fromWeb(res.body);
      const sink = fs.createWriteStream(tmp);
      if (onBytes) {
        const total = Number(res.headers.get('content-length')) || 0;
        let got = 0;
        const count = new Transform({ transform(chunk, _enc, cb) { onBytes((got += chunk.length), total); cb(null, chunk); } });
        await pipeline(body, count, sink);
      } else await pipeline(body, sink);
      if (sha1 && (await sha1File(tmp)) !== sha1.toLowerCase()) throw new Error(`Checksum mismatch for ${path.basename(dest)}`);
      await fs.promises.rename(tmp, dest);
      return res.url;
    } catch (e) {
      lastErr = e;
      await fs.promises.rm(tmp, { force: true });
      await new Promise(r => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/**
 * Download many files with limited concurrency.
 * tasks: [{url, dest, sha1, size, optional}]
 * onProgress(done, total)
 */
async function downloadMany(tasks, onProgress, concurrency = 16) {
  let done = 0;
  const failures = [];
  const queue = tasks.slice();
  onProgress?.(0, tasks.length);
  async function worker() {
    while (queue.length) {
      const t = queue.shift();
      try {
        await downloadFile(t.url, t.dest, t);
      } catch (e) {
        if (!t.optional) failures.push({ task: t, error: e.message });
      }
      done++;
      onProgress?.(done, tasks.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length || 1) }, worker));
  if (failures.length) {
    const err = new Error(`${failures.length} download(s) failed. First: ${failures[0].error}`);
    err.failures = failures;
    throw err;
  }
}

module.exports = { UA, fetchJson, downloadFile, downloadMany, sha1File };
