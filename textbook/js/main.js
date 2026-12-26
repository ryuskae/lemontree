// 레몬트리 전자 교재: 화면 전환과 각 화면 (로그인, 학생 홈, 학원 태블릿, 관리자)

import { config, APP_VERSION } from './config.js';
import { h, $, toast, sheet, confirmBox, spinner, busy, icon, toggleSwitch } from './ui.js';
import { openReader } from './reader.js';
import { editSongInfo } from './songinfo.js';
import { driveMeta, loadPdf, clearPdfCache } from './pdfsource.js';
import {
  normName, normBirth, isValidBirth, sortToc, makeBookmark, parseDriveId, fmtDate, fmtMinutes,
  songAt, progressLabel, spotLabel, lastSpot, byOrder, dayStart, ymd,
  pageGroups, practiceRows, lastVisit, exportTable, toCsv, ymdhm, fmtSeconds, songRanking,
  STATUS_LABEL, manualPatch, syncOffPatch, autoPatch, GAMES, TOOLS, nameInitials,
} from './core.js';
import { sendToSheet, downloadCsv } from './sheetexport.js';

const app = $('#app');
let store;
let session = null;
let reader = null;
let leaveGame = null; // 게임 화면을 떠날 때 연결을 끊는다
let loginNotice = ''; // 휴면·사용 중지로 로그아웃되었을 때 로그인 화면에 띄울 안내
const ACADEMY = config.academyName || '레몬트리';
const logo = (cls = '') => h('img', { src: 'icons/logo.png', class: 'logo-img ' + cls, alt: '' });

// ---------------- 시작 ----------------
async function boot() {
  app.replaceChildren(spinner('불러오는 중…'));
  store = config.firebase ? await import('./store-firebase.js') : await import('./store-demo.js');
  try { session = await store.init(); } catch (e) { session = null; loginNotice = e.message || ''; }
  loginNotice = store.takeBootError?.() || loginNotice;
  window.addEventListener('hashchange', route);
  // 앱을 켜 둔 채로 휴면이 된 학생도 다시 화면을 볼 때 로그아웃시킨다
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recheckStudent(); });
  // 앱이 저절로 다시 불러와졌을 때 보던 교재가 혼자 열려 연습 기록이 생기지 않게, 학생은 언제나 첫 화면에서 시작한다.
  // (교재를 누르면 보던 쪽부터 열린다)
  const student = location.hash.match(/^(#\/)(?:read|game)\//) && session?.role === 'student';
  const kiosk = session?.role === 'kiosk' && location.hash.match(/^#\/k\/[^/?]+(?=\/(?:read|game)\/)/);
  if (student) history.replaceState(null, '', '#/');
  else if (kiosk) history.replaceState(null, '', kiosk[0]);
  route().finally(() => { booting = false; });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  watchUpdates();
}

// ---------------- 자동 업데이트 ----------------
// 설치한 앱은 껐다 켜도 실제로는 메모리에 남아 있다가 다시 나타나는 경우가 많아서, 새 버전을 직접 확인한다.
// 새 버전이 있으면 교재를 읽거나 글을 쓰는 중이 아닐 때 앱을 다시 불러온다.
let updateReady = false;
async function checkUpdate() {
  if (updateReady || !navigator.onLine) return;
  try {
    const res = await fetch(`js/config.js?check=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const m = (await res.text()).match(/APP_VERSION\s*=\s*'([^']+)'/);
    if (m && m[1] !== APP_VERSION) { updateReady = true; applyUpdate(); }
  } catch { /* 인터넷이 안 되면 다음에 다시 확인 */ }
}
function applyUpdate() {
  if (!updateReady || reader || loggingOut) return false;
  if (document.querySelector('.sheet-back')) return false;
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.value) return false;
  location.reload();
  return true;
}
function watchUpdates() {
  if (location.protocol !== 'https:') return;
  setTimeout(checkUpdate, 4000);
  setInterval(checkUpdate, 10 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
  window.addEventListener('online', checkUpdate);
}

const isManageUrl = () => new URLSearchParams(location.search).has('manage');
const goManage = () => { if (isManageUrl()) nav('#/'); else location.href = location.pathname + '?manage#/'; };
const nav = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
const hashQuery = () => new URLSearchParams(location.hash.split('?')[1] || '');

async function recheckStudent() {
  if (store.currentSession()?.role !== 'student') return true;
  try { await store.recheck(); return true; }
  catch (e) { loginNotice = e.message; if (reader) { const r = reader; reader = null; await r.exit(false); } viewLogin(); return false; }
}

async function route() {
  if (reader) { const r = reader; reader = null; await r.exit(false); }
  if (leaveGame) { leaveGame(); leaveGame = null; }
  if (applyUpdate()) return;
  const parts = location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean);
  session = store.currentSession();
  if (!session) return viewLogin();
  if (session.role === 'admin') {
    if (parts[0] === 'read' && parts[1]) return viewRead({ bookId: parts[1], role: 'admin' });
    return viewAdmin(parts);
  }
  if (session.role === 'kiosk') {
    if (parts[0] === 'k' && parts[1] && (await idleCheck())) return;
    if (parts[0] === 'k' && parts[1]) markActive();
    if (parts[0] === 'k' && parts[1]) {
      if (parts[2] === 'read' && parts[3]) return viewRead({ bookId: parts[3], sid: parts[1], role: 'kiosk' });
      if (parts[2] === 'game' && parts[3]) return viewGame({ game: parts[3], sid: parts[1], role: 'kiosk' });
      return viewStudentHome(parts[1], 'kiosk');
    }
    return isManageUrl() ? viewKioskManage() : viewKiosk();
  }
  if (await idleCheck()) return;
  markActive();
  if (!(await recheckStudent())) return;
  if (parts[0] === 'read' && parts[1]) return viewRead({ bookId: parts[1], sid: session.uid, role: 'student' });
  if (parts[0] === 'game' && parts[1]) return viewGame({ game: parts[1], sid: session.uid, role: 'student' });
  return viewStudentHome(session.uid, 'student');
}

function demoBanner() {
  if (!store.demo) return null;
  return h('div', { class: 'demo-banner' }, '체험 모드 · 이 기기에만 저장되는 시험용 데이터입니다');
}
function shell(...kids) { app.replaceChildren(h('div', { class: 'page' }, demoBanner(), ...kids)); }

// ---------------- 로그인 ----------------
// 학생 로그인 칸 (집에서 쓰는 로그인 화면과 학원 태블릿이 함께 쓴다)
function studentLoginForm(submit, notice = '') {
  const name = h('input', { class: 'input big', placeholder: '예: 김민준', autocomplete: 'off', autocapitalize: 'off', enterkeyhint: 'next' });
  // '03/15'처럼 빗금을 넣어도 숫자만 남겨 0315로 읽는다
  const birth = h('input', { class: 'input big', placeholder: '예: 0315', inputmode: 'numeric', maxlength: 5, autocomplete: 'off', enterkeyhint: 'go' });
  const msg = h('p', { class: 'form-msg' }, notice);
  const go = h('button', { class: 'btn primary big wide', type: 'submit' }, '들어가기');
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); birth.focus(); } });
  return h('form', { class: 'login-form', onsubmit: async (e) => {
    e.preventDefault();
    msg.textContent = '';
    const n = normName(name.value), b = normBirth(birth.value);
    if (!n) { msg.textContent = '이름을 써 주세요.'; return name.focus(); }
    if (!isValidBirth(b)) { msg.textContent = '생일은 월과 날짜 4자리로 써 주세요. 3월 15일이면 0315예요.'; return birth.focus(); }
    busy(go, true, '확인하는 중…');
    try { await submit(n, b); } catch (err) { msg.textContent = err.message; } finally { busy(go, false); }
  } },
  h('h2', null, '내 교재 열기'),
  h('label', { class: 'field' }, h('span', null, '이름'), name),
  h('label', { class: 'field' }, h('span', null, '생일 4자리 (mm/dd)'), birth,
    h('small', { class: 'field-hint' }, '월 두 자리와 날짜 두 자리를 이어서 써요 · 3월 15일 → 0315, 11월 2일 → 1102')),
  msg, go,
  store.demo ? h('p', { class: 'hint' }, '체험: "민준" · 0315 또는 "서연" · 1102') : null);

}

function viewLogin() {
  const form = studentLoginForm(async (n, b) => { session = await store.loginStudent(n, b); writeVisit(null); nav('#/'); }, loginNotice);
  loginNotice = '';

  // 관리 주소(?manage)로 열었을 때만 선생님 로그인과 학원 태블릿 등록이 보인다
  const panel = isManageUrl()
    ? h('div', { class: 'login-form' },
      h('h2', null, '관리'),
      h('p', { class: 'muted' }, '선생님 로그인과 학원 태블릿 등록은 이 주소에서만 할 수 있어요.'),
      h('button', { class: 'btn primary big wide', type: 'button', onclick: adminLogin }, '선생님 로그인'),
      h('button', { class: 'btn big wide', type: 'button', onclick: registerTablet }, '이 기기를 학원 태블릿으로 등록'),
      h('div', { class: 'login-links' }, h('a', { class: 'linkish quiet', href: location.pathname + '#/' }, '학생 로그인 화면으로')),
      h('p', { class: 'hint' }, `앱 버전 · ${APP_VERSION}`))
    : form;

  shell(h('main', { class: 'login' },
    h('section', { class: 'login-hero' },
      h('div', { class: 'hero-logo' }, logo()),
      h('div', { class: 'hero-text' }, h('div', { class: 'eyebrow' }, ACADEMY), h('h1', null, '기타 교재'))),
    h('section', { class: 'login-panel' }, panel)));
}

// 학원 태블릿으로 등록했던 기기는 선생님 로그인 전에 학원 태블릿 비밀번호를 한 번 더 묻는다
const KIOSK_FLAG = 'lt-kiosk-device';
const isKioskDevice = () => { try { return localStorage.getItem(KIOSK_FLAG) === '1'; } catch { return false; } };
const setKioskDevice = (on) => { try { on ? localStorage.setItem(KIOSK_FLAG, '1') : localStorage.removeItem(KIOSK_FLAG); } catch {} };

async function askKioskPassword({ title, message, okText, danger }) {
  const res = await sheet((body, close) => {
    const pw = h('input', { class: 'input', type: 'password', placeholder: '학원 태블릿 비밀번호', autocomplete: 'off' });
    const msg = h('p', { class: 'form-msg' });
    const ok = h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: async () => {
      busy(ok, true);
      try { await store.checkKioskPassword(pw.value); close(true); }
      catch (e) { msg.textContent = e.message; pw.select(); } finally { busy(ok, false); }
    } }, okText);
    pw.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok.click(); });
    body.append(h('p', { class: 'sheet-msg' }, message), pw, msg, h('div', { class: 'row end' }, ok));
    setTimeout(() => pw.focus(), 50);
  }, { title });
  return res === true;
}

async function adminLogin() {
  if (isKioskDevice()) {
    const ok = await askKioskPassword({ title: '선생님 확인', message: '학원 태블릿으로 쓰던 기기예요. 학원 태블릿 비밀번호를 입력하면 선생님 로그인으로 넘어가요.', okText: '확인' });
    if (!ok) return;
  }
  try {
    const s = await store.loginAdmin();
    if (s) { session = s; nav('#/admin'); }
  } catch (e) { if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') toast(e.message, 'bad'); }
}

function registerTablet() {
  sheet((body, close) => {
    const pw = h('input', { class: 'input', type: 'password', placeholder: '학원 태블릿 비밀번호' });
    const msg = h('p', { class: 'form-msg' });
    const ok = h('button', { class: 'btn primary', onclick: async () => {
      busy(ok, true);
      try { session = await store.registerKiosk(pw.value); setKioskDevice(true); close(); location.replace(location.pathname + '#/'); }
      catch (e) { msg.textContent = e.message; } finally { busy(ok, false); }
    } }, '등록');
    body.append(h('p', { class: 'sheet-msg' }, '학원 태블릿으로 등록하면 학생들이 이 기기에서 이름과 생일로 들어올 수 있어요. 학원 기기에서만 등록해 주세요.'), pw, msg, h('div', { class: 'row end' }, ok));
    setTimeout(() => pw.focus(), 50);
  }, { title: '학원 태블릿 등록' });
}

function topbar(left, right) {
  return h('header', { class: 'topbar' }, h('div', { class: 'topbar-left' }, left), right ? h('div', { class: 'topbar-right' }, right) : null);
}
const brand = (text) => h('div', { class: 'brand' }, logo('sm'), h('span', null, text));

// ---------------- 학원 태블릿: 학생 로그인 ----------------
// 학생 이름 목록은 보여 주지 않고, 집에서처럼 이름과 생일을 넣어야 들어간다
// 등록 해제와 선생님 로그인은 관리 주소(?manage)에서만 보인다
function viewKiosk() {
  const form = studentLoginForm(async (n, b) => { const id = await store.verifyStudent(n, b); writeVisit(null); nav(`#/k/${id}`); });
  shell(h('main', { class: 'login' },
    h('section', { class: 'login-hero' },
      h('div', { class: 'hero-logo' }, logo()),
      h('div', { class: 'hero-text' }, h('div', { class: 'eyebrow' }, ACADEMY), h('h1', null, '기타 교재'))),
    h('section', { class: 'login-panel' }, form)));
}

function viewKioskManage() {
  const unregister = async () => {
    const ok = await askKioskPassword({ title: '학원 태블릿 등록 해제', message: '등록을 해제하려면 학원 태블릿 비밀번호를 입력해 주세요.', okText: '해제', danger: true });
    if (ok) { await store.logout(); setKioskDevice(false); nav('#/'); }
  };
  shell(h('main', { class: 'login' },
    h('section', { class: 'login-hero' },
      h('div', { class: 'hero-logo' }, logo()),
      h('div', { class: 'hero-text' }, h('div', { class: 'eyebrow' }, ACADEMY), h('h1', null, '기타 교재'))),
    h('section', { class: 'login-panel' }, h('div', { class: 'login-form' },
      h('h2', null, '관리'),
      h('p', { class: 'muted' }, '이 기기는 학원 태블릿으로 등록되어 있어요. 아래 기능은 모두 학원 태블릿 비밀번호를 물어요.'),
      h('button', { class: 'btn primary big wide', type: 'button', onclick: adminLogin }, '선생님 로그인'),
      h('button', { class: 'btn big wide', type: 'button', onclick: unregister }, '학원 태블릿 등록 해제'),
      h('div', { class: 'login-links' }, h('a', { class: 'linkish quiet', href: location.pathname + '#/' }, '학생 로그인 화면으로')),
      h('p', { class: 'hint' }, `앱 버전 · ${APP_VERSION}`)))));
}

// ---------------- 접속 기록 ----------------
// 학생이 앱에 들어올 때마다 '접속' 기록(kind 'visit')을 하나 남긴다. 교재를 열지 않고 나가면 연습 0분인 접속으로 보인다.
// 같은 접속으로 보는 범위: 같은 학생이 로그인한 채로 앱을 쓰는 동안. 앱을 30분 넘게 내려 두었다가 다시 열면 새 접속이다.
// (새로고침해도 이어지도록 sessionStorage에 적어 둔다. 설치한 앱을 완전히 껐다 켜면 새 접속이다)
const VISIT_KEY = 'lt-visit';
const VISIT_GAP = 30 * 60 * 1000;
function readVisit() { try { return JSON.parse(sessionStorage.getItem(VISIT_KEY) || 'null'); } catch { return null; } }
function writeVisit(v) { try { if (v) sessionStorage.setItem(VISIT_KEY, JSON.stringify(v)); else sessionStorage.removeItem(VISIT_KEY); } catch { /* 저장 안 되는 브라우저 */ } }
function noteVisit(sid, name, role) {
  if (!sid || (role !== 'student' && role !== 'kiosk')) return;
  const v = readVisit();
  if (v && v.sid === sid) return;
  writeVisit({ sid, at: Date.now() });
  store.startSession({ sid, name: name || '', kind: 'visit', mode: role === 'kiosk' ? 'academy' : 'home' }).catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  const v = readVisit();
  if (!v) return;
  if (document.visibilityState === 'hidden') writeVisit({ ...v, hiddenAt: Date.now() });
  else if (v.hiddenAt && Date.now() - v.hiddenAt > VISIT_GAP) writeVisit(null);
  else if (v.hiddenAt) writeVisit({ sid: v.sid, at: v.at });
});

// ---------------- 1시간 동안 손대지 않으면 로그아웃 ----------------
// 학원 태블릿은 학생 고르는 첫 화면으로, 집 기기는 로그인 화면으로 돌아간다.
// 마지막으로 화면을 만진 시각을 기기에 적어 두므로, 기기가 꺼졌다 켜지거나 앱이 새로 열려도 이어서 판단한다.
// (그래서 며칠 만에 화면이 켜지거나 앱이 저절로 다시 열려도 로그인 기록이 새로 생기지 않는다)
const IDLE_LIMIT = 60 * 60 * 1000;
const IDLE_KEY = 'lt-kiosk-active';
let lastActive = Number(localStorage.getItem(IDLE_KEY)) || Date.now();
let lastSaved = 0;
let booting = true;     // 앱이 켜지는 동안 만진 것은 세지 않는다. 오래 비운 것을 먼저 판단해야 한다
let loggingOut = false; // 자동 로그아웃이 끝나기 전에 업데이트로 다시 불러오면 로그인이 풀리지 않은 채 남으므로, 그동안 업데이트를 미룬다
function markActive() {
  lastActive = Date.now();
  if (lastActive - lastSaved > 30000) { lastSaved = lastActive; try { localStorage.setItem(IDLE_KEY, String(lastActive)); } catch { /* 저장 공간이 없으면 넘어간다 */ } }
}
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) document.addEventListener(ev, () => { if (!booting) markActive(); }, { capture: true, passive: true });
// 같은 사이트의 화면(게임)을 iframe으로 열 때, 그 안에서 만진 것도 센다
function watchFrameActivity(frame) {
  frame.addEventListener('load', () => {
    try { for (const ev of ['pointerdown', 'keydown', 'touchstart']) frame.contentWindow.addEventListener(ev, markActive, { capture: true, passive: true }); } catch { /* 다른 사이트 화면이면 넘어간다 */ }
  });
}
// 1시간이 지났으면 로그아웃하고 true를 돌려준다
async function idleCheck() {
  if (loggingOut) return true;
  const role = store.currentSession()?.role;
  const kioskStudent = role === 'kiosk' && location.hash.startsWith('#/k/');
  if (!kioskStudent && role !== 'student') return false;
  if (Date.now() - lastActive < IDLE_LIMIT) return false;
  writeVisit(null);
  if (kioskStudent) { markActive(); nav('#/'); return true; }
  loggingOut = true;
  try {
    // 교재를 보던 중이면 연습 기록을 먼저 저장한 뒤 로그아웃한다 (인터넷이 끊겨 있으면 4초까지만 기다린다)
    if (reader) { const r = reader; reader = null; await Promise.race([r.exit(false), new Promise((ok) => setTimeout(ok, 4000))]); }
    if (leaveGame) { leaveGame(); leaveGame = null; }
    await store.logout().catch(() => {});
    session = null;
    markActive();
  } finally { loggingOut = false; }
  if (location.hash === '#/' || location.hash === '') { if (!applyUpdate()) viewLogin(); } else nav('#/');
  return true;
}
setInterval(idleCheck, 60 * 1000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') idleCheck(); });

// ---------------- 학생 홈: 카테고리별 내 교재 ----------------
async function viewStudentHome(sid, role) {
  shell(spinner());
  let st, books, prog, cats, likes;
  try {
    st = await store.getStudent(sid);
    if (!st) throw new Error();
    [books, prog, cats, likes] = await Promise.all([store.getBooks(st.visible || []), store.getProgress(sid), store.listCategories(), store.getMyLikes(sid).catch(() => [])]);
  } catch {
    return shell(h('p', { class: 'pad' }, '정보를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.'),
      h('div', { class: 'pad' }, h('button', { class: 'btn', onclick: () => (role === 'kiosk' ? nav('#/') : store.logout().then(() => nav('#/'))) }, '처음으로')));
  }
  store.touchStudent(sid);
  noteVisit(sid, st.name, role);
  const readHash = (bid) => (role === 'kiosk' ? `#/k/${sid}/read/${bid}` : `#/read/${bid}`);
  const tracks = st.tracks || {};
  const currentIds = new Set(Object.values(tracks));

  // 지금 교재: 큰 카드
  const currentCard = (b) => {
    const p = prog[b.id] || {};
    const spot = lastSpot(p, b);
    const label = spotLabel(p, b);
    const total = b.numPages || spot?.numPages || 0;
    const pct = spot && total ? Math.min(100, Math.round((spot.page / total) * 100)) : 0;
    return h('button', { class: 'book-card current', onclick: () => nav(readHash(b.id)) },
      h('div', { class: 'book-top' }, h('span', { class: 'tag now' }, '지금 배우는 교재'), icon('chevron', 'book-chev')),
      h('div', { class: 'book-title' }, b.title),
      label ? h('div', { class: 'book-mark' }, label) : null,
      label && total ? h('div', { class: 'bar' }, h('i', { style: { width: pct + '%' } })) : null,
      p.lastAt ? h('div', { class: 'muted small' }, `마지막으로 본 날 · ${fmtDate(p.lastAt)}`) : null);
  };
  // 배운 교재: 지금 교재 아래에 최근 것부터 쌓인다 (맨 아래가 1권)
  const pastRow = (b) => {
    const label = spotLabel(prog[b.id], b);
    return h('button', { class: 'past-book', onclick: () => nav(readHash(b.id)) },
      h('span', { class: 'past-main' }, h('span', { class: 'past-title' }, b.title),
        label ? h('span', { class: 'muted small' }, label) : null),
      icon('chevron', 'book-chev'));
  };

  const columns = cats.filter((c) => tracks[c.id]).map((c) => {
    const list = books.filter((b) => b.categoryId === c.id).sort(byOrder).reverse();
    if (!list.length) return null;
    const cur = list.find((b) => currentIds.has(b.id));
    const past = list.filter((b) => b !== cur);
    return h('section', { class: 'shelf-col' },
      h('h3', { class: 'shelf-title' }, c.name),
      cur ? currentCard(cur) : null,
      past.length ? h('div', { class: 'past-stack' }, h('div', { class: 'past-label' }, '배운 교재'), past.map(pastRow)) : null);
  }).filter(Boolean);
  const sections = columns.length ? [h('div', { class: 'shelf-cols' }, columns)] : [];
  // 좋아요 목록: 교재 화면 위쪽 막대에서 옮겨 왔다. 누르면 그 곡이 있는 쪽으로 바로 열린다.
  const titles = Object.fromEntries(books.map((b) => [b.id, b.title]));
  const myLikes = likes.filter((l) => titles[l.bookId]).sort((a, b) => (b.at || 0) - (a.at || 0));
  if (columns.length) sections.push(h('section', { class: 'likes-home' },
    h('h3', { class: 'shelf-title' }, `좋아요 목록 · ${myLikes.length}곡`),
    myLikes.length
      ? h('div', { class: 'past-stack' }, myLikes.map((l) => h('button', { class: 'past-book', onclick: () => nav(`${readHash(l.bookId)}?song=${encodeURIComponent(l.song)}`) },
        h('span', { class: 'past-main' }, h('span', { class: 'past-title' }, h('span', { class: 'heart-mini' }, '♥ '), l.song),
          h('span', { class: 'muted small' }, titles[l.bookId])),
        icon('chevron', 'book-chev'))))
      : h('p', { class: 'muted' }, '아직 좋아요를 누른 곡이 없어요. 교재에서 마음에 드는 곡에 좋아요를 눌러 보세요.')));

  // 게임: 교재 아래에 늘 보인다
  const gameHash = (g) => (role === 'kiosk' ? `#/k/${sid}/game/${g}` : `#/game/${g}`);
  const card = (g) => h('button', { class: 'game-card', onclick: () => nav(gameHash(g.id)) },
    h('span', { class: 'game-title' }, g.title),
    h('span', { class: 'muted small' }, g.desc),
    icon('chevron', 'book-chev'));
  // 게임과 튜너는 교재 아래에 나란히 늘 보인다
  const gamesSection = h('div', { class: 'home-extras' },
    h('section', { class: 'games-home' },
      h('h3', { class: 'shelf-title' }, '게임'),
      h('div', { class: 'game-cards' }, GAMES.map(card))),
    h('section', { class: 'games-home tools-home' },
      h('h3', { class: 'shelf-title' }, '튜너'),
      h('div', { class: 'game-cards' }, TOOLS.map(card))));

  shell(
    // 로그아웃 버튼은 왼쪽 위, 학원 로고는 오른쪽 위
    topbar(
      role === 'kiosk'
        ? h('button', { class: 'btn ghost small', onclick: () => nav('#/') }, '로그아웃')
        : h('button', { class: 'linkish quiet', onclick: async () => { if (await confirmBox('로그아웃할까요?', { ok: '로그아웃' })) { await store.logout(); nav('#/'); } } }, '로그아웃'),
      brand(`${st.name}님`)),
    // 공지: 집에서 접속하는 주소. 누르는 링크가 아니라 글로만 보여 준다
    h('div', { class: 'notice-bar' }, h('b', null, '공지'), h('span', null, '이 교재는 ', h('strong', null, 'https://ryuskae.github.io/lemontree/textbook/'), ' 로 접속할 수 있습니다.')),
    h('main', { class: 'student-home' },
      h('div', { class: 'home-hello' }, h('h1', null, '오늘도 연습해 볼까요?')),
      sections.length ? sections : h('div', { class: 'empty' }, '아직 배정된 교재가 없어요. 선생님께 말씀해 주세요.'),
      gamesSection));
}

// ---------------- 게임 ----------------
// 게임은 iframe 안에서 열린다. 점수를 쓰는 게임은 postMessage로 점수와 랭킹을 주고받고,
// 전자 교재가 로그인한 학생(학원 태블릿에서는 고른 학생) 이름으로 저장한다.
async function viewGame({ game, sid, role }) {
  // 선생님(관리자)이 열면 미리보기: 점수는 저장하지 않고, 랭킹은 학생들이 보는 그대로 보여 준다
  const preview = role === 'admin';
  const home = preview ? '#/admin/games' : role === 'kiosk' ? `#/k/${sid}` : '#/';
  const g = [...GAMES, ...TOOLS].find((x) => x.id === game);
  if (!g) return nav(home);
  shell(spinner());
  const st = preview ? { name: '선생님' } : await store.getStudent(sid).catch(() => null);
  if (!st) return nav(home);
  const initials = nameInitials(st.name);
  // 다른 저장소에 있는 튜너는 브라우저가 10분 동안 예전 화면을 묵혀 두므로, 열 때마다 주소 끝을 바꿔 새로 받는다
  const src = g.src.startsWith('http') ? `${g.src}?t=${Date.now()}` : g.src;
  const frame = h('iframe', { class: 'game-frame', src, title: g.title, allow: g.mic ? 'microphone; autoplay' : 'autoplay; fullscreen' });
  watchFrameActivity(frame);
  let score = null;
  let skillReady = false, skillData = null, skillTimer = 0;
  function flushSkill() {
    clearTimeout(skillTimer); skillTimer = 0;
    if (skillData == null) return;
    const data = skillData; skillData = null;
    store.saveGameSkill(g.id, sid, data, initials).catch(() => {});
  }
  const onHide = () => { if (document.visibilityState === 'hidden') flushSkill(); };

  const reply = (msg) => frame.contentWindow?.postMessage({ type: 'lt-game', game: g.id, ...msg }, location.origin);
  async function onMessage(e) {
    if (e.source !== frame.contentWindow || e.origin !== location.origin) return;
    const m = e.data || {};
    if (m.type !== 'lt-game' || m.game !== g.id || !g.scores) return;
    if (m.action === 'ready') {
      let skill = '';
      if (!preview) {
        [score, skill] = await Promise.all([
          store.getGameScore(g.id, sid).catch(() => 0),
          // 실력 기록을 못 읽었으면 이번에는 저장하지 않는다 (예전 기록을 덮어쓰지 않게)
          store.getGameSkill(g.id, sid).then((v) => { skillReady = true; return v; }).catch(() => ''),
        ]);
      } else score = 0;
      reply({ action: 'init', score, skill, me: initials, preview });
    } else if (m.action === 'skill') {
      // 문제마다 저장하지 않고, 조금 모았다가 한 번에 저장한다
      if (preview || !skillReady || typeof m.data !== 'string' || m.data.length > 60000) return;
      skillData = m.data;
      if (!skillTimer) skillTimer = setTimeout(flushSkill, 8000);
    } else if (m.action === 'add' && preview) {
      score = (score || 0) + Math.max(0, Math.round(Number(m.points)) || 0);
      reply({ action: 'score', score });
    } else if (m.action === 'add') {
      const pts = Math.round(Number(m.points));
      if (!Number.isFinite(pts) || pts <= 0 || pts > 1000) return;
      score = (score || 0) + pts;
      store.addGameScore(g.id, sid, pts, initials).catch(() => toast('점수를 저장하지 못했어요. 인터넷 연결을 확인해 주세요.', 'bad'));
      reply({ action: 'score', score });
    } else if (m.action === 'leaderboard') {
      try {
        const rows = (await store.listGameScores(g.id))
          .filter((r) => (r.score || 0) > 0)
          .sort((a, b) => (b.score || 0) - (a.score || 0) || (a.updatedAt || 0) - (b.updatedAt || 0))
          .map((r) => ({ initials: r.initials || '?', score: r.score || 0, me: r.sid === sid }));
        reply({ action: 'leaderboard', rows });
      } catch { reply({ action: 'leaderboard', error: '랭킹을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.' }); }
    }
  }
  window.addEventListener('message', onMessage);
  document.addEventListener('visibilitychange', onHide);
  leaveGame = () => { window.removeEventListener('message', onMessage); document.removeEventListener('visibilitychange', onHide); flushSkill(); };

  app.replaceChildren(h('div', { class: 'game-view' },
    h('div', { class: 'game-bar' },
      h('button', { class: 'btn ghost small', onclick: () => nav(home) }, icon('back'), '나가기'),
      h('strong', null, g.title),
      h('span', { class: 'muted small' }, preview && g.scores ? '미리보기 · 점수는 저장되지 않아요' : preview ? '미리보기' : `${st.name}님`)),
    frame));
}

// ---------------- 교재 보기 ----------------
async function viewRead({ bookId, sid, role }) {
  app.replaceChildren(spinner('교재를 여는 중…'));
  let book, entry = {}, st = null, likes = [];
  try {
    book = await store.getBook(bookId);
    if (!book) throw new Error('이 교재를 열 수 없어요.');
    if (sid) {
      st = await store.getStudent(sid);
      if (!st || !(st.visible || []).includes(bookId)) throw new Error('아직 볼 수 없는 교재예요.');
      const [prog, myLikes] = await Promise.all([store.getProgress(sid), store.getMyLikes(sid).catch(() => [])]);
      entry = prog[bookId] || {};
      likes = myLikes;
      noteVisit(sid, st.name, role);
    }
  } catch (e) {
    app.replaceChildren(h('div', { class: 'page' }, h('p', { class: 'pad' }, e.message || '교재를 열 수 없어요.'),
      h('div', { class: 'pad' }, h('button', { class: 'btn', onclick: () => history.back() }, '돌아가기'))));
    return;
  }
  const back = role === 'admin' ? `#/admin/book/${bookId}` : role === 'kiosk' ? `#/k/${sid}` : '#/';
  const readBase = role === 'kiosk' ? `#/k/${sid}/read/` : '#/read/';
  reader = await openReader(app, {
    store, book, role, entry, likes,
    visibleIds: st?.visible || [],
    startSong: hashQuery().get('song') || null,
    onOpenSong: (bid, song) => nav(`${readBase}${bid}?song=${encodeURIComponent(song)}`),
    studentId: sid, studentName: st?.name,
    mode: role === 'kiosk' ? 'academy' : 'home',
    onExit: (viaButton) => { reader = null; if (viaButton) nav(back); },
  });
}

// ---------------- 관리자 ----------------
const ADMIN_TABS = [['students', '학생'], ['books', '교재'], ['logs', '기록'], ['games', '게임'], ['settings', '설정']];

function adminShell(tab, ...kids) {
  shell(
    h('header', { class: 'topbar admin' },
      h('div', { class: 'topbar-left' }, brand('관리자')),
      h('nav', { class: 'tabs' }, ADMIN_TABS.map(([k, label]) => h('a', { href: `#/admin/${k}`, class: tab === k ? 'on' : '' }, label)))),
    h('main', { class: 'admin-main' }, ...kids));
}

// ---------------- 관리자: 게임 ----------------
// 게임을 미리 해 보고, 점수를 저장하는 게임은 학생별 누적 점수를 실명으로 본다
async function adminGames() {
  const students = await store.listStudents();
  const byId = new Map(students.map((x) => [x.id, x]));
  const boards = await Promise.all(GAMES.filter((g) => g.scores).map(async (g) => [g.id, await store.listGameScores(g.id).catch(() => null)]));
  const scoresOf = new Map(boards);
  const board = (g) => {
    const rows = scoresOf.get(g.id);
    if (rows == null) return h('p', { class: 'muted small' }, '점수를 불러오지 못했어요.');
    const list = rows.filter((r) => (r.score || 0) > 0)
      .sort((a, b) => (b.score || 0) - (a.score || 0) || (a.updatedAt || 0) - (b.updatedAt || 0));
    if (!list.length) return h('p', { class: 'muted small' }, '아직 점수가 없어요.');
    return h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, ['순위', '학생', '랭킹에 보이는 이름', '누적 점수', '마지막으로 한 날'].map((t) => h('th', null, t)))),
      h('tbody', null, list.map((r, i) => h('tr', null,
        h('td', null, String(i + 1)),
        h('td', { class: 'strong' }, byId.get(r.sid)?.name || '(삭제된 학생)'),
        h('td', null, r.initials || '-'),
        h('td', null, `${(r.score || 0).toLocaleString()}점`),
        h('td', { class: 'nowrap' }, r.updatedAt ? fmtDate(r.updatedAt) : '-'))))));
  };
  adminShell('games',
    [...GAMES, ...TOOLS].map((g) => h('section', { class: 'card' },
      h('div', { class: 'row game-admin-head' },
        h('div', null, h('h3', null, g.title), h('p', { class: 'muted small' }, g.desc)),
        h('button', { class: 'btn primary', onclick: () => nav(`#/admin/game/${g.id}`) }, '열어 보기')),
      g.scores ? board(g) : TOOLS.includes(g) ? null : h('p', { class: 'muted small' }, '이 게임은 점수를 저장하지 않아요.'))));
}

async function viewAdmin(parts) {
  const tab = parts[1] || 'students';
  const tabOf = { student: 'students', 'new-student': 'students', book: 'books', game: 'games' };
  if (tab === 'game' && parts[2]) return viewGame({ game: parts[2], sid: null, role: 'admin' });
  adminShell(tabOf[tab] || tab, spinner());
  try {
    if (tab === 'games') return await adminGames();
    if (tab === 'student' && parts[2]) return await adminStudent(parts[2]);
    if (tab === 'new-student') return await adminNewStudent();
    if (tab === 'book' && parts[2]) return await adminBook(parts[2]);
    if (tab === 'students') return await adminStudents();
    if (tab === 'books') return await adminBooks();
    if (tab === 'logs') return await adminLogs();
    if (tab === 'settings') return await adminSettings();
  } catch (e) {
    adminShell(tabOf[tab] || tab, h('p', { class: 'pad' }, `불러오지 못했어요: ${e.message}`));
  }
}

const sumSeconds = (sessions, sid) => sessions.filter((s) => s.sid === sid).reduce((a, s) => a + (s.seconds || 0), 0);
const placeBadge = (mode) => (mode ? h('span', { class: 'badge ' + (mode === 'academy' ? 'plain' : 'at-home') }, mode === 'academy' ? '학원' : '집') : null);

// 학생의 카테고리별 지금 교재와 마지막으로 본 곳을 한 줄로: "일렉기타 2권 · 연습곡 3"
function trackLines(st, books, cats, prog) {
  const out = [];
  for (const c of cats) {
    const bid = st.tracks?.[c.id];
    if (!bid) continue;
    const b = books.find((x) => x.id === bid);
    if (!b) continue;
    const label = spotLabel(prog?.[bid], b);
    out.push(h('div', { class: 'track-line' }, h('span', { class: 'chip' }, c.name), h('strong', null, b.title), label ? h('span', { class: 'muted' }, ` · ${label}`) : null));
  }
  return out.length ? out : [h('span', { class: 'muted' }, '배정된 교재 없음')];
}

async function adminStudents() {
  const [students, books, cats, allProg, sessions] = await Promise.all([
    store.listStudents(), store.listBooks(), store.listCategories(), store.getAllProgress(), store.listSessions(Date.now() - 90 * 86400000)]);
  students.sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, 'ko'));
  const rows = students.map((s) => {
    // 마지막 접속의 장소와 그 접속에서 연습한 시간 (교재를 열지 않았으면 0분)
    const last = lastVisit(sessions, s.id, s.lastSeen);
    const sec = last ? last.seconds : 0;
    return h('tr', { class: s.active ? '' : 'inactive', onclick: () => nav(`#/admin/student/${s.id}`) },
      h('td', { class: 'strong' }, h('span', { class: 'st-name' }, s.name), s.active ? '' : h('span', { class: 'pill' }, s.dormant ? '휴면' : '중지')),
      h('td', null, trackLines(s, books, cats, allProg[s.id])),
      h('td', { class: 'nowrap' }, h('span', { class: 'seen-cell' }, fmtDate(s.lastSeen || last?.at), placeBadge(last?.mode))),
      h('td', { class: 'nowrap' }, sec ? fmtMinutes(sec) : h('span', { class: 'muted' }, '0분')),
      h('td', { class: 'chev' }, icon('chevron')));
  });
  adminShell('students',
    h('div', { class: 'page-head' }, h('h2', null, `학생 ${students.filter((s) => s.active).length}명`),
      h('button', { class: 'btn primary', onclick: () => nav('#/admin/new-student') }, icon('plus'), '학생 추가')),
    unmatchedNotice(students),
    h('section', { class: 'card flush' },
      students.length
        ? h('div', { class: 'table-wrap' }, h('table', { class: 'table clickable' },
          h('thead', null, h('tr', null, ['이름', '교재 · 마지막으로 본 곳', '마지막 접속', '마지막 접속 때 연습', ''].map((t) => h('th', null, t)))),
          h('tbody', null, rows)))
        : h('p', { class: 'muted pad' }, '아직 학생이 없어요.')));
}

// 카테고리별 '지금 교재'를 정하는 편집기
// (지금 교재를 고르면 같은 카테고리의 앞 순서 교재도 학생에게 함께 보인다)
function tracksEditor(cats, books, tracks) {
  const rows = [];
  const box = h('div', { class: 'prog-editor' });
  const addBtn = h('button', { class: 'btn ghost small', type: 'button', onclick: () => { addRow({}); paint(); } }, icon('plus'), '카테고리 추가');

  function addRow(init) { rows.push({ cat: init.cat || '', book: init.book || '' }); }
  for (const c of cats) {
    const bid = tracks?.[c.id];
    if (bid) addRow({ cat: c.id, book: bid });
  }
  if (!rows.length) addRow({});

  const opt = (v, label, sel) => h('option', { value: v, selected: v === sel }, label);
  function paint() {
    box.replaceChildren(...rows.map((r, i) => {
      const used = new Set(rows.filter((x, k) => k !== i).map((x) => x.cat));
      const catSel = h('select', { class: 'input', onchange: (e) => { r.cat = e.target.value; r.book = ''; paint(); } },
        opt('', '카테고리 고르기', r.cat), cats.filter((c) => !used.has(c.id)).map((c) => opt(c.id, c.name, r.cat)));
      const inCat = books.filter((b) => b.categoryId === r.cat).sort(byOrder);
      const bookSel = h('select', { class: 'input', disabled: !r.cat, onchange: (e) => { r.book = e.target.value; } },
        opt('', '교재 고르기', r.book), inCat.map((b) => opt(b.id, b.title, r.book)));
      return h('div', { class: 'prog-row two' }, catSel, bookSel,
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': '이 줄 지우기', onclick: () => { rows.splice(i, 1); if (!rows.length) addRow({}); paint(); } }, icon('close')));
    }), addBtn);
  }
  paint();
  return {
    el: box,
    value() {
      const out = {};
      for (const r of rows) if (r.cat && r.book) out[r.cat] = r.book;
      return out;
    },
  };
}

async function saveTracks(sid, editor) {
  await store.setTracks(sid, editor.value());
}

async function adminNewStudent() {
  const [books, cats] = await Promise.all([store.listBooks(), store.listCategories()]);
  const name = h('input', { class: 'input', placeholder: '이름' });
  const birth = h('input', { class: 'input', placeholder: '생일 4자리 (예: 0315)', inputmode: 'numeric', maxlength: 4 });
  const editor = tracksEditor(cats, books, {});
  const save = h('button', { class: 'btn primary', onclick: async () => {
    const n = normName(name.value), b = normBirth(birth.value);
    if (!n) return toast('이름을 써 주세요.', 'bad');
    if (!isValidBirth(b)) return toast('생일 4자리를 확인해 주세요. 3월 15일이면 0315예요.', 'bad');
    busy(save, true, '추가하는 중…');
    try {
      const id = await store.addStudent(n, b);
      await saveTracks(id, editor);
      toast(`학생을 추가했어요 · ${n}`, 'good');
      nav(`#/admin/student/${id}`);
    } catch (err) { toast(err.message, 'bad'); } finally { busy(save, false); }
  } }, '학생 추가');
  adminShell('students',
    h('a', { class: 'back-link', href: '#/admin/students' }, icon('back'), '학생 목록'),
    h('section', { class: 'card' }, h('h2', null, '학생 추가'),
      h('div', { class: 'form-grid' }, h('label', { class: 'field' }, h('span', null, '이름'), name), h('label', { class: 'field' }, h('span', null, '생일 4자리 (로그인 번호)'), birth)),
      h('p', { class: 'muted small' }, '같은 이름이 있으면 "민준B"처럼 구분해 주세요.')),
    h('section', { class: 'card' }, h('h3', null, '교재'),
      h('p', { class: 'muted small' }, '카테고리마다 지금 배우는 교재를 고르세요. 학생에게는 그 카테고리에서 지금 교재와 그 앞 교재가 모두 보여요.'),
      cats.length ? editor.el : h('p', { class: 'muted' }, '교재 탭에서 카테고리와 교재를 먼저 만들어 주세요.')),
    h('div', { class: 'row end' }, save));
  setTimeout(() => name.focus(), 50);
}

// 출석부에서 이름·생일로 찾지 못한 학생 (스크립트가 sheetStatus를 'none'으로 적는다)
function unmatchedNotice(students) {
  const miss = students.filter((s) => s.sheetStatus === 'none');
  if (!miss.length) return null;
  return h('div', { class: 'notice warn' },
    `출석부에서 찾지 못한 학생 ${miss.length}명: ${miss.map((s) => s.name).join(', ')}. `,
    '출석부의 Name과 birthday(월·일)가 앱의 이름·생일과 같은지 확인해 주세요. 찾지 못한 학생의 계정은 출석부와 상관없이 지금 상태를 유지해요.');
}

// 연동 스위치 아래에 적는 출석부 상태
function syncLine(st) {
  const sync = st.sheetSync ? ` · ${fmtDate(st.sheetSync)} 확인` : '';
  if (st.manual) return '연동이 꺼져 있어요. 계정은 선생님이 정한 대로 유지되고, 출석부가 바뀌어도 그대로예요.' + (st.sheetStatus != null ? ` (출석부: ${STATUS_LABEL[st.sheetStatus] ?? st.sheetStatus})` : '');
  if (st.sheetStatus == null) return '출석부를 아직 읽지 않았어요. 매일 새벽 출석부를 읽어 계정을 열고 닫아요.';
  const sheet = `출석부: ${STATUS_LABEL[st.sheetStatus] ?? st.sheetStatus}${sync}`;
  if (st.sheetStatus === 'none') return `${sheet} · 출석부에서 찾지 못해 지금 상태를 유지해요.`;
  return `${sheet} · 출석부를 따라 ${st.active ? '사용 중이에요' : '휴면 처리되어 있어요'}.`;
}

async function adminStudent(id) {
  const since30 = Date.now() - 30 * 86400000;
  let [st, books, cats, prog, birthVal, sessions, likes] = await Promise.all([
    store.getStudent(id), store.listBooks(), store.listCategories(), store.getProgress(id), store.getBirth(id),
    store.listSessions(since30), store.listLikes().catch(() => [])]);
  if (!st) return adminShell('students', h('p', { class: 'pad' }, '학생을 찾을 수 없어요.'));
  const editor = tracksEditor(cats, books, st.tracks || {});
  const saveBtn = h('button', { class: 'btn primary', onclick: async () => {
    busy(saveBtn, true); try { await saveTracks(id, editor); toast('교재를 저장했어요.', 'good'); adminStudent(id); } catch (e) { toast(e.message, 'bad'); } finally { busy(saveBtn, false); }
  } }, '저장');

  const visibleBooks = books.filter((b) => (st.visible || []).includes(b.id));
  const myLikes = likes.filter((l) => l.sid === id);
  const birthInput = h('input', { class: 'input narrow', value: birthVal, inputmode: 'numeric', maxlength: 4, placeholder: '0315' });
  // 학생 추가 도중 멈춰서 생일이 저장되지 않은 경우
  const noBirth = birthVal ? h('span') : h('div', { class: 'notice warn' }, '생일이 저장되지 않은 학생이에요. 처음 학생을 추가할 때 입력한 생일 4자리를 넣고 저장을 눌러 주세요.');
  adminShell('students',
    h('a', { class: 'back-link', href: '#/admin/students' }, icon('back'), '학생 목록'),
    h('section', { class: 'card' },
      h('div', { class: 'row between' }, h('h2', null, st.name),
        toggleSwitch({ checked: st.active, label: '계정', onText: '사용', offText: st.dormant ? '휴면' : '사용 중지', onChange: async (on) => {
          await store.updateStudent(id, manualPatch(on));
          toast(on ? '사용으로 바꾸고 출석부 연동을 껐어요.' : '사용 중지하고 출석부 연동을 껐어요. 이 학생은 로그인할 수 없어요.');
          adminStudent(id);
        } })),
      h('div', { class: 'sync-box' },
        toggleSwitch({ checked: !st.manual, label: '출석부와 연동', help: syncLine(st), onText: '켜짐', offText: '꺼짐', onChange: async (on) => {
          await store.updateStudent(id, on ? autoPatch(st) : syncOffPatch(st));
          toast(on ? '출석부와 다시 연동했어요.' : '출석부 연동을 껐어요. 계정은 지금 상태로 유지돼요.', on ? 'good' : undefined);
          adminStudent(id);
        } })),
      h('div', { class: 'row' }, h('span', { class: 'muted' }, '생일(로그인 번호)'), birthInput,
        h('button', { class: 'btn small', onclick: async (e) => {
          const b = normBirth(birthInput.value);
          if (!isValidBirth(b)) return toast('생일 4자리를 확인해 주세요.', 'bad');
          if (b === birthVal) return;
          busy(e.target, true);
          try { await store.setBirth(id, b); birthVal = b; noBirth.remove(); toast(`생일을 저장했어요 · ${b}`, 'good'); }
          catch (err) { toast(err.message, 'bad'); } finally { busy(e.target, false); }
        } }, birthVal ? '변경' : '저장')),
      noBirth,
      (() => {
        const last = lastVisit(sessions, id, st.lastSeen);
        return h('p', { class: 'muted small seen-cell' }, `마지막 접속 ${fmtDate(st.lastSeen || last?.at)}`, placeBadge(last?.mode),
          ` 그때 연습 ${fmtMinutes(last ? last.seconds : 0)} · 최근 30일 연습 ${fmtMinutes(sumSeconds(sessions, id))}`);
      })()),
    h('section', { class: 'card' }, h('h3', null, '교재'),
      h('p', { class: 'muted small' }, '카테고리마다 지금 배우는 교재를 고르세요. 학생에게는 그 카테고리에서 지금 교재와 그 앞 교재가 모두 보여요. 학생이 교재를 닫으면 보던 쪽이 저장되어 다음에 그 쪽부터 열려요.'),
      editor.el, h('div', { class: 'row end' }, saveBtn)),
    h('section', { class: 'card' }, h('h3', null, '학생에게 보이는 교재'),
      visibleBooks.length ? h('div', { class: 'mini-list' }, visibleBooks.map((b) => h('div', { class: 'mini-row' },
        h('strong', null, b.title), h('span', { class: 'muted' }, spotLabel(prog[b.id], b) || '아직 열어 보지 않았어요')))) : h('p', { class: 'muted' }, '없음')),
    h('section', { class: 'card' }, h('h3', null, `좋아요 ${myLikes.length}곡`),
      myLikes.length ? h('div', { class: 'chips' }, myLikes.map((l) => h('span', { class: 'chip heart' }, `♥ ${l.song}`))) : h('p', { class: 'muted' }, '아직 없어요.')),
    h('section', { class: 'card' }, h('h3', null, '최근 30일 기록'), sessionTable(sessions.filter((s) => s.sid === id), false, books)));
}

// ---------------- 관리자: 교재와 카테고리 ----------------
async function adminBooks() {
  const [books, cats, students] = await Promise.all([store.listBooks(), store.listCategories(), store.listStudents()]);
  const opt = (v, label) => h('option', { value: v }, label);
  const link = h('input', { class: 'input', placeholder: '구글 드라이브 파일 링크' });
  const catPick = h('select', { class: 'input narrow' }, cats.map((c) => opt(c.id, c.name)), opt('', '분류 없음'));
  const addBtn = h('button', { class: 'btn primary', type: 'submit' }, '교재 추가');
  const addForm = h('form', { class: 'add-row', onsubmit: async (e) => {
    e.preventDefault();
    if (store.demo) return toast('체험 모드에서는 드라이브 교재를 추가할 수 없어요. Firebase 설정 후 사용할 수 있어요.', 'bad');
    const id = parseDriveId(link.value);
    if (!id) return toast('드라이브 파일 링크를 확인해 주세요.', 'bad');
    if (books.some((b) => b.driveId === id)) return toast('이미 추가된 교재예요.', 'bad');
    busy(addBtn, true, '확인하는 중…');
    try {
      const meta = await driveMeta(id);
      const title = meta.name.replace(/\.pdf$/i, '');
      const bid = await store.addBook({ title, driveId: id, categoryId: catPick.value || null, checkedVersion: null });
      toast(`교재를 추가했어요 · ${title}`, 'good');
      nav(`#/admin/book/${bid}`);
    } catch (err) { toast(err.message, 'bad'); } finally { busy(addBtn, false); }
  } }, link, catPick, addBtn);

  const learners = (bid) => students.filter((s) => s.active && (s.visible || []).includes(bid)).length;
  const statusCells = new Map();

  const swapOrder = async (list, i, j) => {
    const a = list[i], b = list[j];
    if (!a || !b) return;
    const oa = a.order || 0, ob = b.order || 0;
    // 순서 값이 같으면 위치로 다시 매긴다
    const na = oa === ob ? j + 1 : ob, nb = oa === ob ? i + 1 : oa;
    await Promise.all([store.updateBook(a.id, { order: na }), store.updateBook(b.id, { order: nb })]);
    await store.refreshVisibleAll();
    adminBooks();
  };
  const swapCat = async (i, j) => {
    const a = cats[i], b = cats[j];
    if (!a || !b) return;
    await Promise.all([store.updateCategory(a.id, { order: b.order || j + 1 }), store.updateCategory(b.id, { order: a.order || i + 1 })]);
    adminBooks();
  };

  const bookRow = (b, i, list) => {
    const cell = h('span', { class: 'status' }, warnText(b));
    statusCells.set(b.id, cell);
    return h('div', { class: 'shelf-row' },
      h('div', { class: 'order-btns' },
        h('button', { class: 'icon-btn', 'aria-label': '위로', disabled: i === 0, onclick: () => swapOrder(list, i, i - 1) }, icon('up')),
        h('button', { class: 'icon-btn', 'aria-label': '아래로', disabled: i === list.length - 1, onclick: () => swapOrder(list, i, i + 1) }, icon('down'))),
      h('span', { class: 'order-num' }, i + 1),
      h('button', { class: 'shelf-main', onclick: () => nav(`#/admin/book/${b.id}`) },
        h('strong', null, b.title),
        h('span', { class: 'muted small' }, [b.numPages ? `${b.numPages}쪽` : null, (b.toc || []).length ? `곡 ${b.toc.length}개` : '목차 없음', `학생 ${learners(b.id)}명`].filter(Boolean).join(' · '))),
      cell, icon('chevron', 'muted'));
  };

  const catCard = (c, ci) => {
    const list = books.filter((b) => (b.categoryId || null) === (c ? c.id : null)).sort(byOrder);
    if (!c && !list.length) return null;
    return h('section', { class: 'card shelf-card' },
      h('div', { class: 'shelf-head' },
        h('h3', null, c ? c.name : '분류 없음'),
        c ? h('div', { class: 'row tight' },
          h('button', { class: 'icon-btn', 'aria-label': '카테고리 위로', disabled: ci === 0, onclick: () => swapCat(ci, ci - 1) }, icon('up')),
          h('button', { class: 'icon-btn', 'aria-label': '카테고리 아래로', disabled: ci === cats.length - 1, onclick: () => swapCat(ci, ci + 1) }, icon('down')),
          h('button', { class: 'icon-btn', 'aria-label': '이름 바꾸기', onclick: () => renameCategory(c) }, icon('edit')),
          h('button', { class: 'icon-btn', 'aria-label': '카테고리 삭제', onclick: async () => {
            if (!(await confirmBox(`카테고리를 삭제할까요? (${c.name})`, { ok: '삭제', danger: true }))) return;
            try { await store.deleteCategory(c.id); toast('삭제했어요.'); adminBooks(); } catch (e) { toast(e.message, 'bad'); }
          } }, icon('trash'))) : h('span', { class: 'muted small' }, '카테고리를 정해야 학생에게 배정할 수 있어요')),
      c ? h('p', { class: 'muted small' }, '위에서부터 기초 교재 순서입니다. 학생은 지금 교재와 그 위 교재만 볼 수 있어요.') : null,
      list.length ? h('div', { class: 'shelf-list' }, list.map((b, i) => bookRow(b, i, list))) : h('p', { class: 'muted small' }, '아직 교재가 없어요.'));
  };

  const newCat = h('input', { class: 'input', placeholder: '새 카테고리 이름 (예: 일렉기타)' });
  adminShell('books',
    h('section', { class: 'card' }, h('h3', null, '교재 추가'), addForm,
      h('p', { class: 'muted small' }, '드라이브의 GoodNotes 백업 폴더에서 PDF를 열고 공유 › 링크 복사로 얻은 주소를 붙여 넣으세요. 파일은 \'링크가 있는 모든 사용자\'로 공유되어 있어야 해요.')),
    ...cats.map((c, i) => catCard(c, i)),
    catCard(null, -1),
    h('section', { class: 'card' }, h('h3', null, '카테고리 만들기'),
      h('form', { class: 'add-row', onsubmit: async (e) => {
        e.preventDefault();
        const nm = newCat.value.trim(); if (!nm) return;
        await store.addCategory(nm); toast('카테고리를 만들었어요.', 'good'); adminBooks();
      } }, newCat, h('button', { class: 'btn', type: 'submit' }, '만들기'))));

  // 드라이브에서 바뀐 교재는 쪽수를 다시 세어 목차와 맞는지 확인한다
  for (const b of books) {
    if (!b.driveId) continue;
    try {
      const meta = await driveMeta(b.driveId);
      if (meta.modifiedTime !== b.checkedVersion) {
        statusCells.get(b.id)?.replaceChildren(h('span', { class: 'muted small' }, '확인 중…'));
        const n = await countPages(b);
        b.numPages = n; b.checkedVersion = meta.modifiedTime;
        await store.updateBook(b.id, { numPages: n, checkedVersion: meta.modifiedTime });
      }
      statusCells.get(b.id)?.replaceChildren(warnText(b));
    } catch {
      statusCells.get(b.id)?.replaceChildren(h('span', { class: 'bad-text' }, '열 수 없음'));
    }
  }
}

function renameCategory(c) {
  sheet((body, close) => {
    const input = h('input', { class: 'input', value: c.name });
    body.append(input, h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: async () => {
      const nm = input.value.trim(); if (!nm) return;
      await store.updateCategory(c.id, { name: nm }); close(); toast('바꿨어요.', 'good'); adminBooks();
    } }, '저장')));
    setTimeout(() => input.focus(), 50);
  }, { title: '카테고리 이름' });
}

function warnText(b) {
  if ((b.toc || []).length && b.numPages && b.tocPages !== b.numPages) return h('span', { class: 'badge warn' }, '목차 확인 필요');
  return h('span', { class: 'badge ok' }, '정상');
}

async function countPages(book) {
  const { data } = await loadPdf(book);
  const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(data), cMapUrl: new URL('vendor/pdfjs/cmaps/', location.href).href, cMapPacked: true }).promise;
  const n = pdf.numPages; pdf.destroy();
  return n;
}

async function adminBook(id) {
  const [b0, cats] = await Promise.all([store.getBook(id), store.listCategories()]);
  let book = b0;
  if (!book) return adminShell('books', h('p', { class: 'pad' }, '교재를 찾을 수 없어요.'));
  let n = book.numPages || 0;
  // orig: 저장된 곡 이름 (이름을 바꾸면 곡 정보도 따라 옮기기 위해)
  let toc = sortToc(book.toc).map((e) => ({ ...e, orig: e.t }));

  const title = h('input', { class: 'input', value: book.title });
  const catSel = h('select', { class: 'input', onchange: async (e) => {
    const cat = e.target.value || null;
    const all = await store.listBooks();
    const order = Math.max(0, ...all.filter((x) => (x.categoryId || null) === cat && x.id !== id).map((x) => x.order || 0)) + 1;
    await store.updateBook(id, { categoryId: cat, order });
    await store.refreshVisibleAll();
    book.categoryId = cat; toast('카테고리를 옮겼어요. 이 카테고리의 맨 뒤에 놓였어요.', 'good');
  } }, cats.map((c) => h('option', { value: c.id, selected: c.id === book.categoryId }, c.name)), h('option', { value: '', selected: !book.categoryId }, '분류 없음'));
  const tocBox = h('div', { class: 'toc-edit' });
  const pagesNote = h('p', { class: 'muted small' });
  const warn = h('div');

  // 곡의 쪽 수: 다음 곡 시작 쪽까지 (마지막 곡은 교재 끝까지)
  const spanOf = (e) => {
    const later = toc.filter((x) => x !== e && +x.p > +e.p).map((x) => +x.p);
    const end = later.length ? Math.min(...later) - 1 : (n || +e.p);
    return Math.max(1, end - +e.p + 1);
  };
  // 목차는 고칠 때마다 저장한다 (이름·쪽 번호 칸에서 엔터를 치거나 다른 칸으로 옮겨 가면 저장)
  const saveState = h('p', { class: 'muted small toc-status' });
  let saving = Promise.resolve();
  const queueSave = () => (saving = saving.then(() => saveToc()).catch(() => {}));

  // 이 곡 앞에 새 곡을 넣고, 이 곡부터 뒤의 곡들을 새 곡 쪽 수만큼 뒤로 민다
  const insertBefore = (e) => sheet((body, close) => {
    const P = +e.p;
    const name = h('input', { class: 'input', placeholder: '새 곡 이름' });
    const count = h('input', { class: 'input narrow', type: 'number', min: 1, value: 1, inputmode: 'numeric', 'aria-label': '새 곡의 쪽 수' });
    const msg = h('p', { class: 'muted small' });
    const paintMsg = () => { msg.textContent = `새 곡은 ${P}쪽부터 시작하고, "${e.t || '이 곡'}"부터 뒤의 곡들은 모두 ${Math.max(1, +count.value || 1)}쪽씩 뒤로 밀려요.`; };
    count.addEventListener('input', paintMsg); paintMsg();
    body.append(
      h('label', { class: 'field' }, h('span', null, '곡 이름'), name),
      h('label', { class: 'field inline' }, h('span', null, '쪽 수'), count),
      msg,
      h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => {
        const t = name.value.trim(); if (!t) return name.focus();
        if (toc.some((x) => (x.t || '').trim() === t)) { msg.textContent = `이미 목차에 있는 이름이에요 · ${t}`; return name.select(); }
        const k = Math.max(1, Math.floor(+count.value || 1));
        toc.forEach((x) => { if (+x.p >= P) x.p = +x.p + k; });
        toc.push({ t, p: P });
        toc = sortToc(toc).map((x) => ({ ...x }));
        close(); renderToc(); queueSave();
      } }, '넣기')));
    setTimeout(() => name.focus(), 50);
  }, { title: '이 곡 앞에 곡 넣기' });

  // 곡을 빼면서 뒤의 곡들을 그 곡 쪽 수만큼 당길지 묻는다
  const removeSong = async (e) => {
    const span = spanOf(e);
    const hasLater = toc.some((x) => x !== e && +x.p > +e.p);
    let pull = false;
    if (hasLater) {
      const ans = await sheet((body, close) => {
        body.append(h('p', { class: 'sheet-msg' }, `"${e.t || '이 곡'}"(${span}쪽)을 목차에서 뺍니다. 교재에서도 이 곡을 지웠다면 뒤의 곡들을 ${span}쪽씩 앞으로 당기세요.`),
          h('div', { class: 'row end wrap' },
            h('button', { class: 'btn ghost', onclick: () => close('keep') }, '쪽 번호는 그대로'),
            h('button', { class: 'btn primary', onclick: () => close('pull') }, `${span}쪽씩 당기기`)));
      }, { title: '곡 빼기' });
      if (!ans) return;
      pull = ans === 'pull';
    } else if (!(await confirmBox(`"${e.t || '이 곡'}"을 목차에서 뺄까요?`, { ok: '빼기', danger: true }))) return;
    const P = +e.p;
    toc = toc.filter((x) => x !== e);
    if (pull) toc.forEach((x) => { if (+x.p > P) x.p = +x.p - span; });
    renderToc(); queueSave();
  };

  // 곡의 시작 쪽을 고치면, 원래 그 곡보다 뒤에 있던 곡들도 같은 만큼 함께 옮긴다
  // (교재에서 쪽을 지우거나 넣으면 그 뒤의 곡들이 모두 밀리거나 당겨지므로)
  const shiftLater = (e) => {
    const from = +e.before, d = +e.p - from;
    e.before = +e.p;
    if (!(from >= 1) || !(e.p >= 1) || !d) return;
    const later = toc.filter((x) => x !== e && +x.p > from);
    if (!later.length) return;
    later.forEach((x) => { x.p = +x.p + d; });
    tocBox.querySelectorAll('.toc-row').forEach((row, i) => { const x = toc[i]; if (later.includes(x)) row.querySelector('input[type=number]').value = x.p; });
    paintSpans();
    toast(`뒤의 곡 ${later.length}개도 ${Math.abs(d)}쪽씩 ${d < 0 ? '앞으로 당겼어요' : '뒤로 밀었어요'}.`, 'good');
  };

  const hasInfoRow = (e) => (book.infoSongs || []).includes(e.orig) && e.orig === (e.t || '').trim();
  const paintInfoBtns = () => tocBox.querySelectorAll('.toc-row').forEach((row, i) => row.querySelector('.info-edit')?.classList.toggle('has', !!toc[i] && hasInfoRow(toc[i])));
  // 엔터: 저장하고 다음 곡의 같은 칸으로 옮겨 간다 (마지막 곡이면 칸을 빠져나온다)
  function enterSaves(ev) {
    if (ev.key !== 'Enter' || ev.isComposing) return;
    ev.preventDefault();
    const row = ev.target.closest('.toc-row');
    const sel = ev.target.type === 'number' ? 'input[type=number]' : 'input:not([type=number])';
    const next = row?.nextElementSibling?.classList.contains('toc-row') ? row.nextElementSibling.querySelector(sel) : null;
    if (next) next.focus(); else ev.target.blur();
  }
  const renderToc = () => {
    tocBox.replaceChildren(
      ...toc.map((e) => h('div', { class: 'toc-row' },
        h('button', { class: 'icon-btn insert', title: '이 곡 앞에 곡 넣기', 'aria-label': '이 곡 앞에 곡 넣기', onclick: () => insertBefore(e) }, icon('plus')),
        h('input', { class: 'input', value: e.t, placeholder: '곡 이름', enterkeyhint: 'done', oninput: (ev) => { e.t = ev.target.value; paintDupes(); }, onchange: queueSave, onkeydown: enterSaves }),
        h('button', { class: 'icon-btn info-edit' + (hasInfoRow(e) ? ' has' : ''), title: '곡 정보', 'aria-label': '곡 정보', onclick: async () => {
          await saving; // 방금 고친 이름이 저장되기를 기다린다
          const t = (e.t || '').trim();
          if (!e.orig || e.orig !== t) return toast('이 곡 이름이 아직 저장되지 않았어요. 아래 안내를 확인해 주세요.', 'bad');
          editSongInfo({ store, book, song: t, onSaved: (r) => { book = { ...book, ...r }; renderToc(); } });
        } }, icon('info')),
        h('input', { class: 'input narrow', type: 'number', min: 1, value: e.p, 'aria-label': '시작 쪽', enterkeyhint: 'done', onfocus: () => { e.before = +e.p; }, oninput: (ev) => { e.p = +ev.target.value; paintSpans(); }, onchange: () => { shiftLater(e); queueSave(); }, onkeydown: enterSaves }),
        h('span', { class: 'toc-span muted small', 'data-span': '' }),
        h('button', { class: 'icon-btn', 'aria-label': '삭제', onclick: () => removeSong(e) }, icon('close')))),
      h('button', { class: 'btn ghost small', onclick: () => { toc.push({ t: '', p: Math.min(n || 9999, (toc.length ? Math.max(...toc.map((x) => +x.p)) : 0) + 1) }); renderToc(); tocBox.querySelector('.toc-row:last-of-type input:not([type=number])')?.focus(); } }, icon('plus'), '맨 뒤에 곡 추가'));
    paintSpans(); paintDupes();
  };
  // 같은 이름의 곡을 빨갛게 표시하고, 아래에 어느 쪽끼리 겹치는지 알려 준다
  const dupNote = h('div', { class: 'notice bad hidden' });
  const findDupes = () => {
    const groups = new Map();
    toc.forEach((e) => { const k = (e.t || '').trim(); if (!k) return; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); });
    return [...groups.entries()].filter(([, list]) => list.length > 1);
  };
  const paintDupes = () => {
    const dupes = findDupes();
    const bad = new Set(dupes.flatMap(([, list]) => list));
    tocBox.querySelectorAll('.toc-row').forEach((row, i) => row.querySelector('input:not([type=number])').classList.toggle('dup', bad.has(toc[i])));
    dupNote.classList.toggle('hidden', !dupes.length);
    dupNote.textContent = dupes.length
      ? `이름이 같은 곡이 있어요 · ${dupes.map(([t, list]) => `${t} (${list.map((e) => e.p + '쪽').join(', ')})`).join(' / ')}. 한쪽 이름을 바꿔야 저장할 수 있어요.`
      : '';
    return dupes;
  };
  const paintSpans = () => {
    tocBox.querySelectorAll('.toc-row').forEach((row, i) => { const e = toc[i]; row.querySelector('[data-span]').textContent = e && e.p ? `${spanOf(e)}쪽` : ''; });
  };
  const renderWarn = () => {
    pagesNote.textContent = n ? `지금 교재 파일은 ${n}쪽입니다.` : '쪽수를 확인하는 중…';
    warn.replaceChildren(...[book.toc?.length && n && book.tocPages !== n
      ? h('div', { class: 'notice warn' }, `교재 쪽수가 목차를 저장했을 때(${book.tocPages}쪽)와 달라졌습니다(지금 ${n}쪽). 쪽 번호를 확인해서 고치거나, 고칠 것이 없으면 '확인했어요'를 눌러 주세요. 그 전까지는 학생이 마지막으로 본 쪽이 조금 어긋나게 열릴 수 있어요. `,
        h('button', { class: 'btn small', onclick: () => queueSave() }, '확인했어요'))
      : null].filter(Boolean));
  };
  renderToc(); renderWarn();

  // 저장할 수 없는 상태면 이유를 목차 아래에 적어 두고, 고치면 다시 저장한다
  const saveToc = async () => {
    const clean = sortToc(toc.map((e) => ({ t: (e.t || '').trim(), p: +e.p })));
    const fail = (msg) => { saveState.textContent = `저장 안 됨 · ${msg}`; saveState.classList.add('bad-text'); };
    if (clean.some((e) => !e.t)) return fail('이름이 비어 있는 곡이 있어요.');
    if (clean.some((e) => !(e.p >= 1))) return fail('쪽 번호가 비어 있는 곡이 있어요.');
    if (n && clean.some((e) => e.p > n)) return fail(`쪽 번호는 ${n}쪽 이하여야 해요. 굿노트 백업이 아직 드라이브에 올라가지 않았다면 잠시 뒤 이 화면을 다시 열어 주세요.`);
    const dupes = paintDupes();
    if (dupes.length) return fail(`이름이 같은 곡이 있어요 · ${dupes.map(([t]) => t).join(', ')}`);
    const same = JSON.stringify(clean) === JSON.stringify(sortToc(book.toc || []).map((e) => ({ t: e.t, p: +e.p })));
    if (same && book.tocPages === n) { saveState.textContent = '저장됨'; saveState.classList.remove('bad-text'); return; }
    saveState.textContent = '저장하는 중…'; saveState.classList.remove('bad-text');
    try {
      // 이름이 바뀐 곡의 곡 정보를 새 이름으로 옮긴다
      for (const e of toc) {
        const t = (e.t || '').trim();
        if (e.orig && e.orig !== t && (book.infoSongs || []).includes(e.orig)) {
          try { book = { ...book, ...(await store.renameSongInfo(book, e.orig, t)) }; } catch { /* 곡 정보는 옛 이름에 남는다 */ }
        }
      }
      await store.updateBook(id, { toc: clean, tocPages: n });
    } catch { return fail('인터넷 연결을 확인해 주세요. 고친 칸에서 다시 엔터를 치면 저장돼요.'); }
    book = { ...book, toc: clean, tocPages: n };
    // 입력 칸은 그대로 두고(쓰던 칸이 사라지지 않게) 저장된 이름만 적어 둔다
    toc.forEach((e) => { e.t = (e.t || '').trim(); e.orig = e.t; });
    paintInfoBtns(); renderWarn();
    saveState.textContent = '저장됨'; saveState.classList.remove('bad-text');
  };

  const toggle = (key, label, help, onText, offText) => toggleSwitch({ checked: !!book[key], label, help, onText, offText,
    onChange: async (on) => { await store.updateBook(id, { [key]: on }); book[key] = on; toast(`저장했어요 · ${label} · ${on ? onText : offText}`, 'good'); } });

  const fileIn = h('input', { class: 'input', placeholder: '새 드라이브 링크 (파일을 바꿀 때만)' });
  adminShell('books',
    h('a', { class: 'back-link', href: '#/admin/books' }, icon('back'), '교재 목록'),
    h('section', { class: 'card' },
      h('div', { class: 'row' }, title, h('button', { class: 'btn', onclick: async () => { await store.updateBook(id, { title: title.value.trim() || book.title }); toast('저장했어요.', 'good'); } }, '이름 저장')),
      h('label', { class: 'field inline' }, h('span', null, '카테고리'), catSel),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn primary', onclick: () => nav(`#/read/${id}`) }, '교재 열어 보기'),
        book.driveId ? h('a', { class: 'btn ghost', href: `https://drive.google.com/file/d/${book.driveId}/view`, target: '_blank', rel: 'noopener' }, '드라이브에서 보기') : null),
      pagesNote,
      h('div', { class: 'tgl-list' },
        toggle('coverSingle', '두 쪽 보기에서 1쪽(표지) 혼자 보이기', '책처럼 짝수 쪽이 왼쪽에 옵니다', '켜짐', '꺼짐'),
        toggle('downloadable', '학생 다운로드', '켜면 학생 교재 화면에 내려받기 버튼이 생겨요', '허용', '허용 안 함'))),
    h('section', { class: 'card' }, h('h3', null, '목차 (곡 목록)'),
      h('p', { class: 'muted small' }, '곡마다 시작 쪽을 적어 주세요. 이름이나 쪽 번호를 고치고 엔터를 치거나 다른 칸으로 옮겨 가면 바로 저장돼요. 곡의 시작 쪽을 고치면 그 뒤의 곡들도 같은 쪽 수만큼 함께 당겨지거나 밀려요. 학생이 마지막으로 본 곳과 좋아요는 이 곡 단위로 저장됩니다. 예를 들어 7쪽에서 시작해 10쪽까지 이어지는 곡의 9쪽을 보다가 닫으면 "곡 이름 · 3/4쪽"으로 기록돼요. 곡 사이에 새 곡을 넣을 때는 그 자리 바로 뒤 곡의 왼쪽 +를 누르면, 뒤의 곡들이 새 곡 쪽 수만큼 함께 밀려요. 곡을 뺄 때는 ×를 누르면 뒤의 곡들을 당길지 물어봐요. 곡 이름 옆 ⓘ 버튼으로 곡 정보(글과 사진)를 넣으면, 학생 교재 화면에 \'곡 정보\' 버튼이 생겨요.'),
      warn, tocBox, dupNote, saveState),
    h('section', { class: 'card' }, h('h3', null, '파일 바꾸기 · 삭제'),
      h('p', { class: 'muted small' }, 'GoodNotes 자동 백업으로 같은 파일이 갱신되는 경우에는 바꿀 필요가 없습니다. 아예 다른 파일로 교체할 때만 쓰세요.'),
      h('div', { class: 'row' }, fileIn, h('button', { class: 'btn', onclick: async (e) => {
        const fid = parseDriveId(fileIn.value); if (!fid) return toast('링크를 확인해 주세요.', 'bad');
        const btn = e.currentTarget; busy(btn, true);
        try { await driveMeta(fid); await store.updateBook(id, { driveId: fid, checkedVersion: null }); toast('파일을 바꿨어요. 목차 쪽 번호를 확인해 주세요.', 'good'); adminBook(id); }
        catch (err) { toast(err.message, 'bad'); } finally { busy(btn, false); }
      } }, '교체')),
      h('div', { class: 'row end' }, h('button', { class: 'btn danger', onclick: async () => {
        if (await confirmBox(`이 교재를 삭제할까요? (${book.title}) 학생 교재 배정도 함께 풀리며, 드라이브 파일은 지워지지 않아요.`, { ok: '삭제', danger: true })) { await store.deleteBook(id); toast('삭제했어요.'); nav('#/admin/books'); }
      } }, '교재 삭제'))));

  if (!n) {
    try { n = await countPages(book); if (n !== book.numPages) await store.updateBook(id, { numPages: n }); book.numPages = n; } catch (e) { pagesNote.textContent = e.message; return; }
    renderWarn();
  }
}

// ---------------- 관리자: 기록과 통계 ----------------
// 기록 표: 교재를 연 기록마다 한 줄, 교재를 열지 않은 접속은 '교재를 열지 않음 · 0분'으로 한 줄
// 본 쪽은 목차의 곡 이름과 곡 안의 쪽으로 보여 준다: "할아버지의 낡은 시계 1–2/4쪽"
function sessionTable(sessions, withName = true, books = []) {
  const rows = practiceRows(sessions);
  if (!rows.length) return h('p', { class: 'muted' }, '기록이 없어요.');
  const byId = new Map(books.map((b) => [b.id, b]));
  const pagesCell = (s) => {
    if (s.kind === 'visit') return h('td', { class: 'muted' }, '교재를 열지 않음');
    const groups = pageGroups(s, byId.get(s.bookId));
    if (!groups.length) return h('td', null, '-');
    const shown = groups.slice(0, 3).join(', ') + (groups.length > 3 ? ` 외 ${groups.length - 3}곡` : '');
    return h('td', { class: 'pages-cell', title: groups.join(', ') }, shown);
  };
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', null, h('tr', null, [withName ? '학생' : null, '날짜', '교재', '연습 시간', '본 쪽', '장소'].filter(Boolean).map((t) => h('th', null, t)))),
    h('tbody', null, rows.slice(0, 500).map((s) => h('tr', null,
      withName ? h('td', { class: 'strong' }, s.name || '-') : null,
      h('td', { class: 'nowrap' }, fmtDate(s.start)),
      h('td', null, s.kind === 'visit' ? '-' : (s.bookTitle || '-')),
      h('td', { class: 'nowrap' }, fmtMinutes(s.seconds)),
      pagesCell(s),
      h('td', null, placeBadge(s.mode) || '-'))))));
}

// 집에서 가장 오래 연습한 곡: 최근 7일 / 최근 30일 / 전체 기간을 카드 안에서 바꿔 본다 (위의 기간 선택과는 따로)
const SONG_SPANS = [['최근 7일', 7], ['최근 30일', 30], ['전체 기간', 0]];
let songSpan = 0;
function songCard(homeEver, pageText) {
  const body = h('div');
  const btns = SONG_SPANS.map(([label, days]) => h('button', { class: 'chip-btn' + (days === songSpan ? ' on' : ''), type: 'button', onclick: () => {
    songSpan = days;
    btns.forEach((b, i) => b.classList.toggle('on', SONG_SPANS[i][1] === days));
    paint();
  } }, label));
  const paint = () => {
    const since = songSpan ? dayStart(ymd(Date.now() - (songSpan - 1) * 86400000)) : 0;
    const list = songRanking(homeEver.filter((s) => s.start >= since));
    const max = list[0]?.sec || 1;
    body.textContent = '';
    if (!list.length) {
      body.append(h('p', { class: 'muted' }, songSpan ? '이 기간에는 집에서 곡을 연습한 기록이 없어요.' : '아직 집에서 곡을 연습한 기록이 없어요. 곡별 시간은 앱 버전 42 이후의 기록부터 모여요.'));
      return;
    }
    const row = (r, i) => h('div', { class: 'like-row' },
      h('span', { class: 'like-rank' }, i + 1),
      h('div', { class: 'like-main' },
        h('strong', null, r.title),
        h('span', { class: 'muted small' }, r.bookTitle),
        r.span > 1 ? h('span', { class: 'muted small' }, pageText(r)) : null),
      h('span', { class: 'like-bar time' }, h('i', { style: { width: (r.sec / max) * 100 + '%' } })),
      h('span', { class: 'like-count time' }, fmtSeconds(r.sec)));
    body.append(h('div', { class: 'like-list' }, list.slice(0, 10).map(row)));
    if (list.length > 10) {
      const rest = h('div', { class: 'like-list rest', hidden: true }, list.slice(10).map((r, i) => row(r, i + 10)));
      const label = `펼쳐 보기 (${list.length - 10}곡 더)`;
      const more = h('button', { class: 'btn ghost small wide like-more', type: 'button', onclick: () => {
        rest.hidden = !rest.hidden;
        more.textContent = rest.hidden ? label : '접기';
      } }, label);
      body.append(rest, more);
    }
  };
  paint();
  return h('section', { class: 'card' },
    h('div', { class: 'row between' }, h('h3', null, '집에서 가장 오래 연습한 곡'), h('div', { class: 'presets' }, btns)),
    h('p', { class: 'muted small' }, '이 칸의 기간은 위쪽 기간 선택과 따로, 오른쪽 버튼으로 골라요.'),
    body);
}

async function adminLogs() {
  const q = hashQuery();
  const today = ymd(Date.now());
  const fromStr = q.get('from') || ymd(Date.now() - 29 * 86400000);
  const toStr = q.get('to') || today;
  const sid = q.get('sid') || '';
  const from = dayStart(fromStr), to = dayStart(toStr) + 86400000;
  // 곡 순위는 기간과 상관없이 전체 기록으로 모은다 (기록은 곡·교재가 지워져도 그대로 남는다)
  const [allSessions, students, likes, books, everSessions] = await Promise.all([store.listSessions(from, to), store.listStudents(), store.listLikes().catch(() => []), store.listBooks(),
    store.listSessions(0, Date.now() + 86400000, 20000)]);
  // 통계에는 교재를 연 기록만 쓴다 (접속 기록은 연습 시간이 0이라 표에만 보인다)
  const sessions = allSessions.filter((s) => s.kind !== 'visit');

  const goRange = (f, t, s = sid) => nav(`#/admin/logs?from=${f}&to=${t}${s ? `&sid=${s}` : ''}`);
  const d = new Date();
  const monthStart = (y, m) => ymd(new Date(y, m, 1).getTime());
  const monthEnd = (y, m) => ymd(new Date(y, m + 1, 0).getTime());
  const presets = [
    ['최근 7일', ymd(Date.now() - 6 * 86400000), today],
    ['최근 30일', ymd(Date.now() - 29 * 86400000), today],
    ['이번 달', monthStart(d.getFullYear(), d.getMonth()), today],
    ['지난달', monthStart(d.getFullYear(), d.getMonth() - 1), monthEnd(d.getFullYear(), d.getMonth() - 1)],
  ];
  const fromIn = h('input', { class: 'input narrow date', type: 'date', value: fromStr, max: today });
  const toIn = h('input', { class: 'input narrow date', type: 'date', value: toStr, max: today });
  const sel = h('select', { class: 'input narrow', onchange: (e) => goRange(fromStr, toStr, e.target.value) },
    h('option', { value: '' }, '모든 학생'),
    students.sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((s) => h('option', { value: s.id, selected: s.id === sid }, s.name)));

  const list = sid ? allSessions.filter((s) => s.sid === sid) : allSessions;
  const sum = {};
  for (const s of sessions) {
    sum[s.sid] = sum[s.sid] || { name: s.name, sec: 0, home: 0, n: 0 };
    sum[s.sid].sec += s.seconds || 0; sum[s.sid].n++;
    if (s.mode === 'home') sum[s.sid].home += s.seconds || 0;
  }
  const ranking = Object.entries(sum).sort((a, b) => b[1].sec - a[1].sec);
  const totalSec = sessions.reduce((a, s) => a + (s.seconds || 0), 0);

  // 좋아요 통계: 곡마다 몇 명이 눌렀는지 (전체 기간)
  const songMap = new Map();
  for (const l of likes) {
    const k = `${l.bookId}::${l.song}`;
    if (!songMap.has(k)) songMap.set(k, { song: l.song, book: l.bookTitle, names: [] });
    songMap.get(k).names.push(l.name);
  }
  // 집에서 가장 오래 연습한 곡: 집에서 연 기록의 곡별·쪽별 시간 (위에서 학생을 고르면 그 학생만)
  // 학생 선택과 상관없이 전체 학생의 통계로 보여 준다 (학생 이름은 싣지 않는다)
  const homeEver = everSessions.filter((s) => s.kind !== 'visit' && s.mode === 'home');
  const pageText = (r) => (r.span > 1 ? r.pages.map((p) => `${p.i}/${r.span}쪽 ${fmtSeconds(p.sec)}`).join(' · ') : '');

  const songRank = [...songMap.values()].sort((a, b) => b.names.length - a.names.length || a.song.localeCompare(b.song, 'ko'));
  const maxLike = songRank[0]?.names.length || 1;

  adminShell('logs',
    h('section', { class: 'card' },
      h('div', { class: 'range-bar' },
        h('div', { class: 'presets' }, presets.map(([label, f, t]) => h('button', { class: 'chip-btn' + (f === fromStr && t === toStr ? ' on' : ''), onclick: () => goRange(f, t) }, label))),
        h('form', { class: 'range-form', onsubmit: (e) => { e.preventDefault(); if (fromIn.value && toIn.value) goRange(fromIn.value <= toIn.value ? fromIn.value : toIn.value, fromIn.value <= toIn.value ? toIn.value : fromIn.value); } },
          fromIn, h('span', { class: 'muted' }, '~'), toIn, h('button', { class: 'btn small', type: 'submit' }, '보기')))),
    h('div', { class: 'stat-row' },
      h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, '전체 연습 시간'), h('div', { class: 'stat-value' }, fmtMinutes(totalSec))),
      h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, '연습한 학생'), h('div', { class: 'stat-value' }, `${ranking.length}명`)),
      h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, '집에서 연습'), h('div', { class: 'stat-value' }, fmtMinutes(sessions.filter((s) => s.mode === 'home').reduce((a, s) => a + (s.seconds || 0), 0)))),
      h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, '좋아요 (전체)'), h('div', { class: 'stat-value' }, `${likes.length}개`))),
    h('section', { class: 'card' }, h('h3', null, '학생별 연습 시간'),
      ranking.length ? h('div', { class: 'bars' }, ranking.map(([id, v]) => {
        const max = ranking[0][1].sec || 1;
        return h('button', { class: 'bar-row' + (id === sid ? ' on' : ''), onclick: () => goRange(fromStr, toStr, id === sid ? '' : id) },
          h('span', { class: 'bar-name' }, v.name),
          h('span', { class: 'bar-track' }, h('i', { style: { width: Math.max(2, (v.sec / max) * 100) + '%' } }), h('i', { class: 'at-home', style: { width: Math.max(0, (v.home / max) * 100) + '%' } })),
          h('span', { class: 'bar-val' }, fmtMinutes(v.sec), h('small', { class: 'muted' }, ` · 집 ${fmtMinutes(v.home)}`)));
      })) : h('p', { class: 'muted' }, '이 기간에는 기록이 없어요.')),
    songCard(homeEver, pageText),
    h('section', { class: 'card' }, h('h3', null, '좋아요를 많이 받은 곡'),
      songRank.length ? h('div', { class: 'like-list' }, songRank.slice(0, 30).map((r, i) => h('div', { class: 'like-row' },
        h('span', { class: 'like-rank' }, i + 1),
        h('div', { class: 'like-main' }, h('strong', null, r.song), h('span', { class: 'muted small' }, `${r.book} · ${r.names.join(', ')}`)),
        h('span', { class: 'like-bar' }, h('i', { style: { width: (r.names.length / maxLike) * 100 + '%' } })),
        h('span', { class: 'like-count' }, `♥ ${r.names.length}`)))) : h('p', { class: 'muted' }, '아직 좋아요가 없어요.')),
    exportCard(list, books, fromStr, toStr, sid ? students.find((s) => s.id === sid)?.name : ''),
    h('section', { class: 'card' }, h('div', { class: 'row between' }, h('h3', null, '연습 기록'), sel), sessionTable(list, !sid, books)));
}

// 연습 기록 내보내기
// - 구글 시트: 선생님 드라이브의 '레몬트리 교재 연습 기록' 시트에 지금까지의 모든 기록을 보낸다 (누를 때마다 최신 기록으로 바뀜)
// - CSV: 지금 화면에서 고른 기간과 학생의 기록만 파일로 내려받는다
const SHEET_LINK = 'lt-sheet-link';
function exportCard(list, books, fromStr, toStr, who) {
  let link = ''; try { link = localStorage.getItem(SHEET_LINK) || ''; } catch { /* 없음 */ }
  const linkBox = h('span', { class: 'muted small' });
  const paintLink = () => linkBox.replaceChildren(link ? h('a', { href: link, target: '_blank', rel: 'noopener' }, '시트 열기') : '');
  paintLink();
  const note = h('p', { class: 'muted small' }, '');
  // 오류 문구는 잠깐 뜨고 사라지지 않도록 버튼 아래에 남겨 둔다
  const fail = (step, e) => {
    const msg = `${step}에서 멈췄어요: ${e?.message || e}`;
    note.className = 'notice warn small'; note.textContent = msg;
    console.error(step, e);
    toast(msg, 'bad');
  };
  const sheetBtn = h('button', { class: 'btn primary', onclick: async () => {
    note.className = 'muted small'; note.textContent = '';
    let token;
    // 구글 확인 창(팝업)이 막히지 않도록 다른 일보다 먼저 연다
    try { token = await store.googleDriveToken(); } catch (e) { return fail('구글 계정 확인', e); }
    busy(sheetBtn, true, '보내는 중…');
    let step = '기록 읽기';
    try {
      const [all, allBooks] = await Promise.all([store.listSessions(0, Date.now() + 86400000, 20000), store.listBooks()]);
      step = '표 만들기';
      const table = exportTable(all, allBooks);
      step = '구글 시트로 보내기';
      const r = await sendToSheet(token, toCsv(table));
      link = r.webViewLink || `https://docs.google.com/spreadsheets/d/${r.id}`;
      try { localStorage.setItem(SHEET_LINK, link); } catch { /* 저장 안 됨 */ }
      paintLink();
      note.textContent = `${ymdhm(Date.now())}에 기록 ${table.length - 1}줄을 보냈어요.`;
      toast(r.created ? '구글 드라이브에 새 시트를 만들어 기록을 보냈어요.' : '구글 시트를 최신 기록으로 바꿨어요.', 'good');
    } catch (e) { fail(step, e); } finally { busy(sheetBtn, false); }
  } }, '구글 시트로 보내기');
  const csvBtn = h('button', { class: 'btn', onclick: () => {
    const table = exportTable(list, books);
    if (table.length < 2) return toast('이 기간에는 내보낼 기록이 없어요.', 'bad');
    downloadCsv(toCsv(table), `연습기록_${who ? who + '_' : ''}${fromStr}_${toStr}.csv`);
  } }, 'CSV 내려받기');
  return h('section', { class: 'card' }, h('h3', null, '기록 내보내기'),
    h('p', { class: 'muted small' }, '구글 시트로 보내기는 지금까지의 모든 기록을 선생님 구글 드라이브의 \'레몬트리 교재 연습 기록\' 시트에 담아요. 누를 때마다 같은 시트가 최신 기록으로 바뀌어요. CSV 내려받기는 위에서 고른 기간과 학생의 기록만 파일로 받아요.'),
    h('div', { class: 'row wrap' }, sheetBtn, csvBtn, linkBox), note);
}

async function adminSettings() {
  const ks = await store.kioskStatus();
  const pw = h('input', { class: 'input', type: 'password', placeholder: ks.exists ? '새 비밀번호 (6자 이상)' : '비밀번호 (6자 이상)' });
  const here = location.href.split('#')[0];
  adminShell('settings',
    h('section', { class: 'card' }, h('h3', null, '학원 태블릿'),
      h('p', { class: 'muted small' }, ks.exists
        ? '학원 태블릿 비밀번호가 설정되어 있습니다. 새로 만들면 기존에 등록한 태블릿은 모두 등록이 해제되니, 각 태블릿에서 새 비밀번호로 다시 등록해 주세요.'
        : '비밀번호를 만든 뒤, 학원 태블릿에서 관리 주소(주소 끝에 ?manage)를 열고 \'이 기기를 학원 태블릿으로 등록\'을 눌러 이 비밀번호를 입력하세요.'),
      h('div', { class: 'row' }, pw, h('button', { class: 'btn primary', onclick: async (e) => {
        const btn = e.currentTarget;
        if (pw.value.length < 6) return toast('비밀번호는 6자 이상으로 해 주세요.', 'bad');
        if (ks.exists && !(await confirmBox('기존 학원 태블릿들의 등록이 해제됩니다. 계속할까요?', { ok: '새로 만들기' }))) return;
        busy(btn, true);
        try { await store.createKiosk(pw.value); pw.value = ''; toast('학원 태블릿 비밀번호를 만들었어요.', 'good'); adminSettings(); } catch (err) { toast(err.message, 'bad'); } finally { busy(btn, false); }
      } }, ks.exists ? '새로 만들기' : '만들기'))),
    h('section', { class: 'card' }, h('h3', null, '앱 주소'),
      h('p', null, h('code', null, here)),
      h('p', { class: 'muted small' }, '레노버 태블릿: 크롬으로 이 주소를 열고 메뉴(⋮) › \'앱 설치\' 또는 \'홈 화면에 추가\'. 그다음 설정 › 보안 › 앱 고정을 켜고, 최근 앱 화면에서 이 앱 아이콘을 눌러 \'고정\'을 고르면 이 앱만 쓸 수 있습니다.')),
    h('section', { class: 'card' }, h('h3', null, '이 기기'),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn ghost', onclick: async () => { await clearPdfCache(); toast('저장해 둔 교재 파일을 지웠어요. 다음에 열 때 새로 내려받습니다.'); } }, '저장된 교재 파일 지우기'),
        store.demo ? h('button', { class: 'btn ghost', onclick: async () => { if (await confirmBox('체험용 데이터를 처음 상태로 되돌릴까요?')) { await store.resetDemo(); nav('#/'); } } }, '체험 데이터 초기화') : null,
        h('button', { class: 'btn ghost', onclick: async () => { await store.logout(); nav('#/'); } }, '로그아웃')),
      h('p', { class: 'muted small' }, `앱 버전 · ${APP_VERSION}`)));
}

// 학원 태블릿: 오래 꺼져 있다가 켜지면 이름 고르는 화면으로 돌아간다
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
  if (session?.role === 'kiosk' && hiddenAt && Date.now() - hiddenAt > 5 * 60 * 1000 && location.hash !== '#/') nav('#/');
});

boot();
