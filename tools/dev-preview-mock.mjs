#!/usr/bin/env node
// Standalone local-only preview server for 233 IAP/IAA mock testing.
// Outside assets/ and never referenced by tools/build.mjs or production scripts.
// Usage: PORT=8899 node tools/dev-preview-mock.mjs  -> open http://127.0.0.1:8899/?mock233=1

import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../build/web-mobile', import.meta.url)))
const port = Number(process.env.PORT || 8899)

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.bin': 'application/octet-stream',
}

// The game checks this script marker before probing the rewarded-video bridge.
const INJECTED_MOCK_SCRIPT = `<script id="233-reward-sdk">
(() => {
  if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  if (new URLSearchParams(location.search).get('mock233') !== '1') return;
  const uidKey = 'dhlz.dev.preview.uid';
  let uid = sessionStorage.getItem(uidKey) || 'dev_uid_1';
  window.H5MetaApi = {
    async init(appKey, cpId) {
      if (!appKey || !cpId) throw new Error('Missing appKey or cpId');
      return { ok: true };
    },
    async login() {
      return { uid, userName: 'DevPreview', isRealName: true, age: 22 };
    },
    pay(info) {
      const choice = window.prompt(
        '[Dev Preview Only] ' + info.productName + ' (' + (info.price / 100).toFixed(2) + ' CNY)\\nInput return code (0=ok, 10=cancel, 8=fail):',
        '0'
      );
      if (choice === null) return Promise.resolve(10);
      const n = Number(choice);
      return Promise.resolve(Number.isFinite(n) ? n : choice);
    },
  };
  window.MetaH5Ad = {
    isAdSupport(_t, cb) { setTimeout(() => cb({ code: 0, data: 1 }), 20); },
    showAd(adType, cb) {
      cb({ code: 0, adType, data: { status: 0 } });
      const ok = window.confirm('[Dev Preview Only] Complete rewarded video?');
      cb({ code: 0, adType, data: { status: ok ? 4 : 2 } });
    },
  };
})();
</script>`

createServer(async (req, res) => {
  try {
    const u = new URL(req.url || '/', `http://127.0.0.1:${port}`)
    const rel = normalize(decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname)).replace(/^(\.\.(\/|\\|$))+/, '')
    const file = join(root, rel)
    if (!file.startsWith(root)) {
      res.writeHead(403).end('Forbidden')
      return
    }
    const info = await stat(file)
    if (!info.isFile()) {
      res.writeHead(404).end('Not found')
      return
    }
    const buf = await readFile(file)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', MIME[extname(file).toLowerCase()] || 'application/octet-stream')
    if (rel === '/index.html' && u.searchParams.get('mock233') === '1') {
      // 真实 233 SDK 是 async/module 脚本，会晚于 mock 执行并覆盖 H5MetaApi / MetaH5Ad，预览时去掉。
      const html = buf
        .toString('utf8')
        .replace(/\s*<script id="233-(reward|iap)-sdk"[^>]*><\/script>/g, '')
        .replace('<head>', `<head>\n${INJECTED_MOCK_SCRIPT}`)
      res.writeHead(200).end(html)
      return
    }
    res.writeHead(200).end(buf)
  } catch {
    res.writeHead(404).end('Not found')
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Dev preview server listening on http://127.0.0.1:${port}/?mock233=1`)
})
