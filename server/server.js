/*
 * server.js — 내 컴퓨터에서 돌리는 개발용/소규모 서버 (Node 18 이상, 설치할 패키지 없음).
 *   1) 앱 파일(index.html 등)을 보여 주고
 *   2) /api/places 로 카카오 장소 검색을 대신 호출해 줍니다. (API 키는 환경변수에만 둠)
 *
 * 실행:  KAKAO_REST_KEY=발급받은키 node server/server.js        (Windows PowerShell:  $env:KAKAO_REST_KEY="키"; node server/server.js)
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { handlePlaces } = require('./places-core.js');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 8080;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
// 서버 폴더·테스트·문서가 밖으로 노출되지 않게, 공개할 파일만 허용 목록으로 둠
const PUBLIC_FILES = /^\/(index\.html|style\.css|data\.js|logic\.js|app\.js|config\.js|sw\.js|manifest\.webmanifest|fonts\/[\w.-]+|icons\/[\w.-]+)?$/;

// 아주 단순한 요청 제한: IP당 1분에 30번 (메모리에 저장, 서버가 꺼지면 초기화)
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > 60_000) hits.delete(k);
  return recent.length > 30;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname === '/api/places') {
    const ip = req.socket.remoteAddress || 'unknown';
    if (limited(ip)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.' }));
    }
    const out = await handlePlaces({ method: req.method, url: req.url, origin: req.headers.origin }, process.env, fetch);
    res.writeHead(out.status, out.headers);
    return res.end(out.body);
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  const pathname = decodeURIComponent(url.pathname);
  if (!PUBLIC_FILES.test(pathname)) { res.writeHead(404); return res.end('Not found'); }
  const file = path.join(ROOT, pathname === '/' ? 'index.html' : pathname);
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }   // 경로 탈출(../) 방어
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`http://localhost:${PORT}  (장소 검색 키: ${process.env.KAKAO_REST_KEY ? '설정됨' : '없음 → 앱은 지도 링크로 동작'})`);
  });
}
module.exports = server;
