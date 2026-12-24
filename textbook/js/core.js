// 데이터 저장 방식과 관계없는 공통 규칙: 이름 정리, 진도 계산, 목차 처리

export const normName = (s) => (s || '').normalize('NFC').replace(/\s+/g, '').trim();
export const normBirth = (s) => (s || '').replace(/\D/g, '');
export const isValidBirth = (b) => {
  if (!/^\d{4}$/.test(b)) return false;
  const m = +b.slice(0, 2), d = +b.slice(2);
  return m >= 1 && m <= 12 && d >= 1 && d <= 31;
};

// 목차를 쪽 순서로 정렬해서 돌려준다. 항목: { t: 제목, p: 쪽 }
export const sortToc = (toc) => [...(toc || [])].filter((e) => e && e.t && e.p > 0).sort((a, b) => a.p - b.p);

// 어떤 쪽이 속한 목차 항목 (그 쪽보다 앞에서 시작하는 마지막 항목)
export function tocEntryFor(toc, page) {
  let hit = null;
  for (const e of sortToc(toc)) { if (e.p <= page) hit = e; else break; }
  return hit;
}

// 진도(북마크)를 저장할 때 남길 정보
export function makeBookmark(book, page, numPages) {
  const e = tocEntryFor(book.toc, page);
  return {
    page,
    tocTitle: e ? e.t : null,
    offset: e ? page - e.p : 0,
    numPages,
    savedAt: Date.now(),
  };
}

// 저장된 진도를 지금 교재 파일에 맞춰 해석한다.
//  status 'ok'      : 그 쪽으로 바로 이동해도 된다
//  status 'unsure'  : 교재가 바뀌어 위치가 다를 수 있다 (쪽은 제안만 한다)
//  status 'missing' : 그 단원이 목차에서 사라졌다 (텍스트로만 보여준다)
export function resolveBookmark(bm, book, numPages) {
  if (!bm || !bm.page) return null;
  const toc = sortToc(book.toc);
  const label = bm.tocTitle ? `${bm.tocTitle}` : `${bm.page}쪽`;
  const tocFresh = toc.length > 0 && book.tocPages === numPages;

  if (bm.tocTitle && toc.length) {
    const i = toc.findIndex((e) => e.t === bm.tocTitle);
    if (i < 0) return { status: 'missing', label, page: null };
    const start = toc[i].p;
    const end = i + 1 < toc.length ? toc[i + 1].p - 1 : numPages;
    const page = Math.max(start, Math.min(end, start + (bm.offset || 0), numPages));
    return { status: tocFresh ? 'ok' : 'unsure', label, page };
  }
  if (bm.page > numPages) return { status: 'missing', label, page: null };
  return { status: bm.numPages === numPages ? 'ok' : 'unsure', label, page: bm.page };
}

export function bookmarkText(bm) {
  if (!bm || !bm.page) return '';
  return bm.tocTitle ? `${bm.tocTitle} · ${bm.page}쪽` : `${bm.page}쪽`;
}

export function fmtDate(ms) {
  if (!ms) return '-';
  const d = new Date(ms);
  const now = new Date();
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  const sameDay = d.toDateString() === now.toDateString();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay) return `오늘 ${hm}`;
  if (d.toDateString() === y.toDateString()) return `어제 ${hm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

export function fmtMinutes(sec) {
  const m = Math.round((sec || 0) / 60);
  if (m < 60) return `${m}분`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}

// 구글 드라이브 링크에서 파일 ID를 꺼낸다
export function parseDriveId(input) {
  const s = (input || '').trim();
  let m = s.match(/\/d\/([a-zA-Z0-9_-]{20,})/) || s.match(/[?&]id=([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(s)) return s;
  return null;
}

// 어떤 쪽이 속한 곡(목차 항목)과 그 곡이 몇 쪽짜리인지, 지금 몇째 쪽인지
export function songAt(book, page, numPages) {
  const toc = sortToc(book.toc);
  const n = numPages || book.numPages || 0;
  let i = -1;
  for (let k = 0; k < toc.length; k++) { if (toc[k].p <= page) i = k; else break; }
  if (i < 0) return null;
  const start = toc[i].p;
  const end = i + 1 < toc.length ? toc[i + 1].p - 1 : (n || start);
  return { title: toc[i].t, start, end, span: Math.max(1, end - start + 1), index: page - start + 1 };
}

// 학생이 이 교재에서 마지막으로 보던 곳. 교재를 닫을 때 저장한다.
// (예전에 '진도 저장' 버튼으로 남긴 기록이 더 최근이면 그것을 쓴다)
// 보던 곡이 목차에서 지워졌으면 저장해 둔 쪽 번호로 찾아가고, 그 쪽에 지금 있는 곡으로 표시한다.
export function lastSpot(entry, book) {
  if (!entry) return null;
  const bm = entry.bm && entry.bm.page ? entry.bm : null;
  const n = book.numPages || bm?.numPages || entry.lastPage || 0;
  let spot = bm;
  if (entry.lastPage && (!bm || (entry.lastAt || 0) > (bm.savedAt || 0) + 5000)) spot = makeBookmark(book, entry.lastPage, n);
  if (!spot) return null;
  const gone = spot.tocTitle && !(book.toc || []).some((e) => e.t === spot.tocTitle);
  if (gone) {
    const p = Math.max(1, Math.min(entry.lastPage || spot.page, n || Infinity));
    spot = makeBookmark(book, p, n || p);
  }
  return spot;
}

// 마지막으로 본 곳을 사람이 읽기 좋게: "할아버지의 낡은 시계 · 3/4쪽" (기록이 없으면 빈 글자)
export function spotLabel(entry, book) {
  return progressLabel(lastSpot(entry, book), book);
}

// 진도를 사람이 읽기 좋게: "할아버지의 낡은 시계 · 3/4쪽"
export function progressLabel(bm, book) {
  if (!bm || !bm.page) return '';
  if (book && bm.tocTitle) {
    const toc = sortToc(book.toc);
    const e = toc.find((x) => x.t === bm.tocTitle);
    if (e) {
      const s = songAt(book, e.p + (bm.offset || 0), book.numPages || bm.numPages);
      if (s && s.title === bm.tocTitle) return s.span > 1 ? `${s.title} · ${s.index}/${s.span}쪽` : s.title;
    }
  }
  return bookmarkText(bm);
}

// 학생에게 보일 교재: 카테고리마다 '지금 교재'와 그 앞 순서의 교재
// tracks = { 카테고리ID: 지금교재ID }
export function visibleBookIds(tracks, books) {
  const out = [];
  for (const [cat, cur] of Object.entries(tracks || {})) {
    const curBook = books.find((b) => b.id === cur);
    if (!curBook) continue;
    books.filter((b) => b.categoryId === cat && (b.order || 0) <= (curBook.order || 0)).forEach((b) => out.push(b.id));
  }
  return [...new Set(out)];
}

export const byOrder = (a, b) => (a.order || 0) - (b.order || 0) || String(a.title || a.name).localeCompare(String(b.title || b.name), 'ko');

// 날짜 입력값(YYYY-MM-DD) ↔ 밀리초
export const dayStart = (s) => new Date(s + 'T00:00:00').getTime();
export const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// 좋아요 문서 ID (학생·교재·곡마다 하나)
export const likeId = (sid, bookId, song) => `${sid}__${bookId}__${Array.from(new TextEncoder().encode(song)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 300)}`;

// 곡 정보 문서 id: 교재 id + 곡 이름(16진수)
export const songInfoId = (bookId, song) => `${bookId}__${Array.from(new TextEncoder().encode(song)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 600)}`;

// ---------- 연습 기록 표시 ----------
// 기록 종류: kind 'read' = 교재를 연 기록(연습 시간 포함), kind 'visit' = 앱에 접속한 기록(학생 홈이 열린 때)

// 쪽 번호 목록을 "1–2, 4"처럼 줄인다
function compactPages(nums) {
  const s = [...new Set(nums)].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? `${s[i]}` : `${s[i]}–${s[j]}`);
    i = j;
  }
  return out.join(', ');
}

// 한 기록에서 본 쪽들을 곡(목차) 이름과 곡 안의 쪽으로: ["할아버지의 낡은 시계 1–2/4쪽", "연습곡 3"]
// 예전 기록은 본 쪽 목록(pages) 없이 처음·마지막 쪽만 있어서 그 사이 쪽을 모두 본 것으로 계산한다
export function pageGroups(s, book) {
  // 새 기록: 곡 이름과 곡 안의 쪽이 기록 당시 그대로 남아 있으므로, 지금 목차가 바뀌었어도 그것을 쓴다
  if (Array.isArray(s.songTime) && s.songTime.length) {
    const songs = new Map();
    for (const x of s.songTime) {
      if (!x || !x.t) continue;
      if (!songs.has(x.t)) songs.set(x.t, { span: x.n || 1, idx: [] });
      const g = songs.get(x.t);
      g.span = Math.max(g.span, x.n || 1);
      g.idx.push(x.i || 1);
    }
    return [...songs].map(([title, v]) => (v.span > 1 ? `${title} ${compactPages(v.idx)}/${v.span}쪽` : title));
  }
  let pages = Array.isArray(s.pages) && s.pages.length ? s.pages : [];
  if (!pages.length && s.minPage) for (let p = s.minPage; p <= (s.maxPage || s.minPage); p++) pages.push(p);
  if (!pages.length) return [];
  if (!book || !(book.toc || []).length) return [`${compactPages(pages)}쪽`];
  const songs = new Map();
  const loose = [];
  for (const p of [...new Set(pages)].sort((a, b) => a - b)) {
    const g = songAt(book, p, book.numPages);
    if (!g) { loose.push(p); continue; }
    if (!songs.has(g.title)) songs.set(g.title, { span: g.span, idx: [] });
    songs.get(g.title).idx.push(g.index);
  }
  const out = [];
  if (loose.length) out.push(`${compactPages(loose)}쪽`);
  for (const [title, v] of songs) out.push(v.span > 1 ? `${title} ${compactPages(v.idx)}/${v.span}쪽` : title);
  return out;
}

// 초를 읽기 좋게: "45초", "3분 20초", "1시간 5분"
export function fmtSeconds(sec) {
  const t = Math.round(sec || 0);
  if (t < 60) return `${t}초`;
  if (t < 3600) return t % 60 ? `${Math.floor(t / 60)}분 ${t % 60}초` : `${t / 60}분`;
  return fmtMinutes(t);
}

// 곡별 연습 시간 순위. 기록마다 남은 songTime(곡 이름 t, 곡 안의 쪽 i, 곡의 쪽수 n, 초 s)을 교재와 곡 이름으로 모은다.
// 돌려주는 줄: { bookId, bookTitle, title, span, sec, pages: [{ i, sec }], names: [...] } (오래 본 곡부터)
export function songRanking(sessions) {
  const map = new Map();
  for (const s of sessions) {
    if (!Array.isArray(s.songTime)) continue;
    for (const x of s.songTime) {
      if (!x || !x.t || !(x.s > 0)) continue;
      const k = `${s.bookId}::${x.t}`;
      if (!map.has(k)) map.set(k, { bookId: s.bookId, bookTitle: s.bookTitle || '', title: x.t, span: 1, sec: 0, pages: new Map(), names: new Set() });
      const r = map.get(k);
      r.sec += x.s;
      r.span = Math.max(r.span, x.n || 1);
      r.pages.set(x.i || 1, (r.pages.get(x.i || 1) || 0) + x.s);
      if (s.name) r.names.add(s.name);
    }
  }
  return [...map.values()]
    .map((r) => ({ ...r, pages: [...r.pages].map(([i, sec]) => ({ i, sec })).sort((a, b) => a.i - b.i), names: [...r.names] }))
    .sort((a, b) => b.sec - a.sec || a.title.localeCompare(b.title, 'ko'));
}

// 표에 보일 기록 줄: 교재를 연 기록 + 교재를 하나도 열지 않은 접속(연습 0분)
// sessions는 최신순이어야 한다
export function practiceRows(sessions) {
  const reads = sessions.filter((s) => s.kind !== 'visit');
  const out = [...reads];
  const bySid = new Map();
  for (const s of sessions) { if (!bySid.has(s.sid)) bySid.set(s.sid, []); bySid.get(s.sid).push(s); }
  for (const list of bySid.values()) {
    const visits = list.filter((s) => s.kind === 'visit').sort((a, b) => a.start - b.start);
    visits.forEach((v, i) => {
      const next = visits[i + 1]?.start ?? Infinity;
      const used = list.some((s) => s.kind !== 'visit' && s.start >= v.start && s.start < next);
      if (!used) out.push(v);
    });
  }
  return out.sort((a, b) => b.start - a.start);
}

// 학생의 마지막 접속: 장소와 그 접속에서 연습한 시간
// lastSeen은 학생 문서의 마지막 접속 시각 (접속 기록이 없던 예전 자료를 해석할 때 쓴다)
export function lastVisit(sessions, sid, lastSeen) {
  const mine = sessions.filter((s) => s.sid === sid);
  const v = mine.find((s) => s.kind === 'visit');
  const r = mine.find((s) => s.kind !== 'visit');
  if (v) {
    const seconds = mine.filter((s) => s.kind !== 'visit' && s.start >= v.start).reduce((a, s) => a + (s.seconds || 0), 0);
    return { at: v.start, mode: v.mode || null, seconds };
  }
  if (r) {
    // 접속 기록이 생기기 전의 자료: 마지막 연습 기록이 마지막 접속과 가까우면 그 기록을 쓴다
    const end = r.start + (r.seconds || 0) * 1000;
    if (!lastSeen || lastSeen - end < 30 * 60 * 1000) return { at: r.start, mode: r.mode || null, seconds: r.seconds || 0 };
    return { at: lastSeen, mode: null, seconds: 0 };
  }
  return null;
}

// 날짜와 시각: "2026-12-02 19:04"
export const ymdhm = (ms) => { const d = new Date(ms); return `${ymd(ms)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// 내보내기용 표 (머리줄 포함). 기록 줄마다 학생, 접속 시간, 장소, 교재, 연습한 쪽, 연습 시간(분)
export function exportTable(sessions, books) {
  const byId = new Map((books || []).map((b) => [b.id, b]));
  const head = ['학생', '접속 시간', '장소', '교재', '연습한 쪽 (곡과 쪽)', '연습 시간(분)'];
  const rows = practiceRows(sessions).map((s) => [
    s.name || '',
    ymdhm(s.start),
    s.mode === 'academy' ? '학원' : s.mode === 'home' ? '집' : '',
    s.kind === 'visit' ? '' : (s.bookTitle || ''),
    s.kind === 'visit' ? '교재를 열지 않음' : pageGroups(s, byId.get(s.bookId)).join(', '),
    Math.round((s.seconds || 0) / 60),
  ]);
  return [head, ...rows];
}

export function toCsv(table) {
  const cell = (v) => { const t = String(v ?? ''); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return table.map((r) => r.map(cell).join(',')).join('\r\n');
}

// ---------------- 휴면 계정 (출석부 연동) ----------------
// 출석부 스크립트가 매일 밤 students 문서에 sheetStatus('0' 재원 · '1' 퇴원 · '' 빈칸 · 'none' 출석부에 없음)와
// active·dormant를 적는다. 선생님이 계정 스위치를 직접 바꾸면 manual이 남아 출석부 연동이 꺼지고,
// 스크립트는 연동이 꺼진 학생의 계정을 건드리지 않는다. 선생님이 연동을 다시 켜면 manual이 지워진다.
export const DORMANT_MSG = '장기간 불출석으로 계정이 휴면 처리되었습니다. 휴면 계정은 전자 교재를 열람할 수 없습니다. 계정은 출석을 재개한 다음날 자동으로 활성화됩니다.';
export const STOPPED_MSG = '지금은 사용할 수 없는 계정입니다. 선생님께 문의해 주세요.';
export const closedMessage = (s) => (s && s.dormant ? DORMANT_MSG : STOPPED_MSG);

// 스크립트와 똑같은 규칙으로, 출석부 Status만 보고 정할 때의 계정 상태
export const autoActive = (status) => status === '0';
export const STATUS_LABEL = { '0': '재원', '1': '퇴원', '': 'Status 빈칸', none: '출석부에 없음' };

// 계정 스위치를 직접 바꿀 때: 연동을 끄고 그 상태로 둔다
export function manualPatch(on) {
  return { active: on, dormant: false, manual: { active: on, at: Date.now() } };
}
// 연동 스위치를 끌 때: 지금 계정 상태 그대로 연동만 끈다
export function syncOffPatch(s) {
  return { dormant: false, manual: { active: !!s.active, at: Date.now() } };
}
// 연동 스위치를 켤 때: 선생님 설정을 지우고 출석부를 바로 따른다
// (아직 출석부를 읽기 전이거나 출석부에서 못 찾은 학생은 지금 계정 상태를 그대로 둔다)
export function autoPatch(s) {
  const st = s.sheetStatus;
  if (st == null || st === 'none') return { manual: null, dormant: false };
  const on = autoActive(st);
  return { manual: null, active: on, dormant: !on };
}

// ---------------- 게임 ----------------
// scores가 true인 게임만 점수를 저장하고 랭킹을 보여 준다
export const GAMES = [
  { id: 'rhythm-master', title: 'Rhythm Master Pro', desc: '보기를 듣고 악보와 같은 리듬을 찾는 게임', src: 'games/rhythm-master/index.html', scores: true },
  { id: 'tab-master', title: 'Tab Master Pro', desc: '악보와 타브를 보고 프렛보드에서 음을 짚는 게임', src: 'games/tab-master/index.html', scores: true },
];
// 도구: 게임과 같은 화면(iframe)에서 열되 점수는 없다. 튜너는 마이크를 쓴다
export const TOOLS = [
  { id: 'tuner', title: '튜너', desc: '마이크로 소리를 듣고 줄마다 음을 맞춰요', src: 'https://ryuskae.github.io/string-meter/', scores: false, mic: true },
];
export const gameScoreId = (game, sid) => `${game}_${sid}`;

// 랭킹에 보이는 이름: 한글은 초성만 (김태민 → ㄱㅌㅁ), 영문은 단어마다 첫 글자
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
export function nameInitials(name) {
  const s = String(name || '').normalize('NFC').trim();
  let out = '';
  for (const word of s.split(/\s+/)) {
    for (const ch of word) {
      const c = ch.charCodeAt(0);
      if (c >= 0xac00 && c <= 0xd7a3) out += CHO[Math.floor((c - 0xac00) / 588)];
      else if (/[a-z]/i.test(ch)) { out += ch.toUpperCase(); break; }
    }
  }
  return out || '?';
}
