// 스포티파이 월별 청취자 수를 받아 textbook/data/spotify.json에 적는다.
// 깃허브 액션(.github/workflows/spotify-listeners.yml)이 매일 돌린다.
// - 아티스트 목록: Firestore의 publicInfo/spotify 문서 (선생님이 곡 정보에 넣은 스포티파이 주소)
// - 매달 1일(또는 손으로 돌릴 때 full=true)에는 모든 아티스트를 새로 받고,
//   다른 날에는 아직 숫자가 없는 새 아티스트만 받는다.
import { readFile, writeFile } from 'node:fs/promises';

const OUT = new URL('../data/spotify.json', import.meta.url);
const CONFIG = new URL('../js/config.js', import.meta.url);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// 시험용: TEST_ID에 아티스트 번호를 주면 숫자만 받아서 보여 주고 끝낸다
if (process.env.TEST_ID) {
  const r = await fetch(`https://open.spotify.com/artist/${process.env.TEST_ID}`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } });
  const html = await r.text();
  console.log('HTTP', r.status, '→', parse(html), '|', html.match(/<title>[^<]*/)?.[0]);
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

const full = process.env.FULL === 'true' || new Date().getUTCDate() === 1;
const today = new Date().toISOString().slice(0, 10);

function parse(html) {
  const exact = html.match(/([\d,]+)\s+monthly listeners/);
  if (exact) return Number(exact[1].replace(/,/g, ''));
  const short = html.match(/([\d.]+)\s*([KMB]?)\s+monthly listeners/);
  if (short) return Math.round(Number(short[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[short[2]] || 1));
  return null;
}

const artists = {};
let changed = false;
for (const [id, name] of Object.entries(wanted)) {
  const prev = old.artists?.[id];
  if (prev && !full) { artists[id] = { ...prev, name }; continue; }
  try {
    const r = await fetch(`https://open.spotify.com/artist/${id}`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } });
    const n = r.ok ? parse(await r.text()) : null;
    if (n != null) { artists[id] = { name, listeners: n, checkedAt: today }; changed = true; console.log(`${name}: ${n}`); }
    else { if (prev) artists[id] = { ...prev, name }; console.log(`${name}: 숫자를 찾지 못함 (HTTP ${r.status})`); }
  } catch (e) {
    if (prev) artists[id] = { ...prev, name };
    console.log(`${name}: ${e.message}`);
  }
  await new Promise((ok) => setTimeout(ok, 1500));
}

const removed = Object.keys(old.artists || {}).some((id) => !(id in wanted));
if (!changed && !removed) { console.log('바뀐 숫자가 없어요.'); process.exit(0); }
await writeFile(OUT, JSON.stringify({ updatedAt: today, artists }, null, 2) + '\n');
console.log(`${Object.keys(artists).length}명 저장`);
