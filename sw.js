// 小画家临摹本 · 离线缓存
// 页面用 sw.js?v=<VERSION> 注册，版本一变就会装新的 service worker。
// - 页面本身（index.html）：先用缓存马上打开，同时在后台取新版，下次打开就是新版
// - 语音 voice/zh/*.mp3：文件名就是句子的哈希，内容不会变，存一次一直用
const VERSION = new URL(self.location).searchParams.get('v') || 'dev';
const SHELL = 'lp-shell-' + VERSION;
const VOICE = 'lp-voice';
const SHELL_FILES = ['./', './index.html', './voice/zh/list.json'];

async function voiceUrls() {
  try {
    const r = await fetch('./voice/zh/list.json', { cache: 'no-cache' });
    if (!r.ok) return [];
    const { files } = await r.json();
    return files.map(h => `./voice/zh/${h}.mp3`);
  } catch (e) { return []; }
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    await shell.addAll(SHELL_FILES.map(u => new Request(u, { cache: 'reload' })));
    // 语音由页面一打开就按 list.json 逐个取（首页显示进度），经过下面的 fetch 处理存进 lp-voice
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('lp-shell-') && k !== SHELL) await caches.delete(k);
    // 删掉已经不用的旧语音
    const urls = await voiceUrls();
    if (urls.length) {
      const keep = new Set(urls.map(u => new URL(u, self.location).pathname));
      const voice = await caches.open(VOICE);
      for (const r of await voice.keys()) if (!keep.has(new URL(r.url).pathname)) await voice.delete(r);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.includes('/voice/zh/') && url.pathname.endsWith('.mp3')) {
    e.respondWith((async () => {
      const voice = await caches.open(VOICE);
      const hit = await voice.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) voice.put(req, res.clone());
      return res;
    })());
    return;
  }

  if (req.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/list.json')) {
    e.respondWith((async () => {
      const shell = await caches.open(SHELL);
      const key = req.mode === 'navigate' ? './index.html' : req;
      const hit = await shell.match(key, { ignoreSearch: true });
      const fresh = fetch(req).then(res => { if (res.ok && res.type === 'basic') shell.put(key, res.clone()); return res; }).catch(() => null);
      if (hit) { e.waitUntil(fresh); return hit; }
      return (await fresh) || new Response('离线了，而且还没有缓存过这个页面。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    })());
  }
});
