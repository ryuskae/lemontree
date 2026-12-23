// 스포티파이 월별 청취자 수를 받아 textbook/data/spotify.json에 적는다.
// 깃허브 액션(.github/workflows/spotify-listeners.yml)이 매일 돌린다.
// - 아티스트 목록: Firestore의 publicInfo/spotify 문서 (선생님이 곡 정보에 넣은 스포티파이 주소)
// - 매주 월요일(또는 손으로 돌릴 때 full=true)에는 모든 아티스트를 새로 받고,
//   다른 날에는 아직 숫자가 없는 새 아티스트만 받는다.
import { readFile, writeFile } from 'node:fs/promises';

const OUT = new URL('../data/spotify.json', import.meta.url);
const LOG = new URL('../data/spotify-log.txt', import.meta.url);
const CONFIG = new URL('../js/config.js', import.meta.url);
// 브라우저처럼 보이는 요청에는 스포티파이가 빈 웹 플레이어 화면만 주므로(2026-12-03 확인),
// 우리 앱 이름을 밝힌 요청부터 차례로 시도한다
const UAS = [
  'lemontree-textbook/1.0 (+https://ryuskae.github.io/lemontree/textbook/)',
  'Mozilla/5.0 (compatible; lemontree-textbook/1.0)',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
];
async function getPage(id) {
  let last = null;
  for (const ua of UAS) {
    const r = await fetch(`https://open.spotify.com/artist/${id}`, { headers: { 'User-Agent': ua, 'Accept-Language': 'en-US,en;q=0.9' } });
    const html = await r.text();
    last = { r, html, ua };
    if (r.ok && parse(html) != null) return last;
  }
  return last;
}

// 시험용: TEST_ID에 아티스트 번호를 주면 숫자만 받아서 보여 주고 끝낸다
if (process.env.TEST_ID) {
  const { r, html, ua } = await getPage(process.env.TEST_ID);
  console.log('HTTP', r.status, '→', parse(html), '|', ua, '|', html.match(/<title>[^<]*/)?.[0]);
  process.exit(0);
}

const cfg = await readFile(CONFIG, 'utf8');
const apiKey = cfg.match(/apiKey:\s*'([^']+)'/)?.[1];
const projectId = cfg.match(/projectId:\s*'([^']+)'/)?.[1];
if (!apiKey || !projectId) throw new Error('config.js에서 Firebase 설정을 찾지 못했어요.');

const res = await fetch(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/publicInfo/spotify?key=${apiKey}`);
if (!res.ok && res.status !== 404) throw new Error(`Firestore ${res.status}`);
const fields = res.ok ? (await res.json()).fields?.ids?.mapValue?.fields || {} : {};
const wanted = Object.fromEntries(Object.entries(fields).map(([id, v]) => [id, v.stringValue || '']));

let old = { updatedAt: null, artists: {} };
try { old = JSON.parse(await readFile(OUT, 'utf8')); } catch { /* 처음 */ }

const full = process.env.FULL === 'true' || new Date().getUTCDay() === 1;   // 월요일 (한국 시각 오전 9시 17분)
const today = new Date().toISOString().slice(0, 10);

function parse(html) {
  const exact = html.match(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)\s+monthly listeners/);
  if (exact) return Number(exact[1].replace(/,/g, ''));
  const short = html.match(/([\d.]+)\s*([KMB]?)\s+monthly listeners/);
  if (short) return Math.round(Number(short[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[short[2]] || 1));
  return null;
}

const artists = {};
let changed = false;
const log = [`${new Date().toISOString()} full=${full} 목록 ${Object.keys(wanted).length}명 (Firestore HTTP ${res.status})`];
let failed = false;
for (const [id, name] of Object.entries(wanted)) {
  const prev = old.artists?.[id];
  if (prev && !full) { artists[id] = { ...prev, name }; continue; }
  try {
    const { r, html, ua } = await getPage(id);
    const n = r.ok ? parse(html) : null;
    if (n != null) { artists[id] = { name, listeners: n, checkedAt: today }; changed = true; log.push(`${name} ${id}: ${n} (${ua})`); }
    else {
      if (prev) artists[id] = { ...prev, name };
      failed = true;
      const i = html.search(/listener/i);
      log.push(`${name} ${id}: 숫자를 찾지 못함 HTTP ${r.status} 길이 ${html.length} ${html.match(/<title>[^<]*/)?.[0] || ''} | ${i >= 0 ? html.slice(Math.max(0, i - 120), i + 40).replace(/\s+/g, ' ') : 'listener 글자 없음'}`);
    }
  } catch (e) {
    if (prev) artists[id] = { ...prev, name };
    failed = true;
    log.push(`${name} ${id}: ${e.message}`);
  }
  await new Promise((ok) => setTimeout(ok, 1500));
}

const removed = Object.keys(old.artists || {}).some((id) => !(id in wanted));
console.log(log.join('\n'));
// 손으로 돌렸거나 실패한 아티스트가 있으면 기록을 남겨 둔다 (깃허브 로그는 로그인해야 보여서)
if (failed || process.env.MANUAL === 'true') await writeFile(LOG, log.join('\n') + '\n');
if (!changed && !removed) { console.log('바뀐 숫자가 없어요.'); process.exit(0); }
await writeFile(OUT, JSON.stringify({ updatedAt: today, artists }, null, 2) + '\n');
console.log(`${Object.keys(artists).length}명 저장`);
