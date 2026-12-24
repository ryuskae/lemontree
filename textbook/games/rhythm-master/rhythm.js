// 리듬 꼴과 문제 만들기
//
// 길이는 16분음표를 1로 센다: 1 = 16분, 2 = 8분, 3 = 점8분, 4 = 4분, 6 = 점4분, 8 = 2분, 12 = 점2분.
// 'r'이 붙으면 쉼표, '~'가 붙으면 다음 음과 붙임줄.
// 학생 기록은 마디 전체가 아니라 '리듬 꼴' 단위로 남긴다. 그래야 자주 틀리는 꼴을 골라 다시 낼 수 있다.
const CELLS = {
    4: [
        ['4 4', 1], ['8', 1.5], ['4 r4', 2], ['12 4', 2.5], ['r4 4', 3], ['4 8 4', 4], ['4 12', 4.2],
    ],
    8: [
        ['2 2', 1], ['2 r2', 2], ['6 2', 2.5], ['r2 2', 3], ['2 6', 3.5], ['2 4 2', 4], ['r2 4 2', 4.5], ['4 2 2~ 2 2 4', 5],
    ],
    16: [
        ['1 1 1 1', 1], ['2 1 1', 1.5], ['1 1 2', 2], ['3 1', 2.5], ['1 1 r2', 3], ['r2 1 1', 3.5], ['2 r1 1', 3.8],
        ['1 3', 4], ['1 2 1', 4.5], ['r1 1 2', 5], ['r1 1 1 1', 5.3], ['3 1~ 4', 5.6],
    ],
};
// 나머지 박을 채우는 쉬운 꼴
const FILL = { 4: ['4', '4', 'r4'], 8: ['4', '4', '2 2', 'r4'], 16: ['4', '4', '2 2', 'r4'] };

const parse = (text) => text.split(' ').map(t => ({ rest: t[0] === 'r', tie: t.endsWith('~'), d: parseInt(t.replace(/[r~]/g, ''), 10) }));
const spanOf = (text) => parse(text).reduce((a, n) => a + n.d, 0) / 4;   // 몇 박짜리 꼴인지
const any = (list) => list[Math.floor(Math.random() * list.length)];
function shuffle(list) { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// 문제 목록: 리듬 꼴 하나를 익히는 문제가 먼저, 두 꼴이 한 마디에 함께 나오는 문제가 그다음
export const ITEMS = {};
for (const level of [4, 8, 16]) {
    const cells = CELLS[level];
    ITEMS[level] = cells.map(([text, diff]) => ({ key: `${level}:${text}`, level, focus: [text], diff }));
    const small = cells.filter(([text, diff]) => spanOf(text) <= 2 && diff > 1);
    small.forEach(([a, da], i) => small.slice(i + 1).forEach(([b, db]) => {
        ITEMS[level].push({ key: `${level}:${a}+${b}`, level, focus: [a, b], diff: 7 + (da + db) / 2 });
    }));
}

// 귀로 구별되는 것은 음이 시작하는 자리이므로, 두 리듬이 같은지는 이 자리들로 가른다
// (4분음표와 '8분음표+8분쉼표'처럼 시작이 같은 것은 보기에 함께 나오지 않는다)
export function onsets(text) {
    let pos = 0, tied = false; const out = [];
    for (const n of parse(text)) { if (!n.rest && !tied) out.push(pos); tied = n.tie; pos += n.d; }
    return out;
}
const sig = (parts) => onsets(parts.join(' ')).join();

// 두 박짜리 꼴은 1박이나 3박에서만 시작하게 하고, 쉼표가 이어 붙지 않게 놓는다
function legal(parts) {
    let beat = 0, lastRest = false;
    for (const p of parts) {
        const span = spanOf(p), notes = parse(p);
        if (span === 2 && beat % 2) return false;
        if (lastRest && notes[0].rest) return false;
        lastRest = notes[notes.length - 1].rest;
        beat += span;
    }
    return beat === 4;
}

function fillers(level, beats, maxDiff) {
    const easy = CELLS[level].filter(([, d]) => d < maxDiff).map(([t]) => t).filter(t => spanOf(t) <= 2);
    const out = [];
    while (beats > 0) {
        const pool = (easy.length && Math.random() < 0.35 ? easy : FILL[level]).filter(t => spanOf(t) <= beats);
        const t = any(pool.length ? pool : ['4']);
        out.push(t); beats -= spanOf(t);
    }
    return out;
}

function makeBar(item) {
    const used = item.focus.reduce((a, t) => a + spanOf(t), 0);
    for (let i = 0; i < 400; i++) {
        const parts = shuffle([...item.focus.map(t => ({ t, focus: true })), ...fillers(item.level, 4 - used, item.diff).map(t => ({ t, focus: false }))]);
        const texts = parts.map(p => p.t);
        if (legal(texts) && onsets(texts.join(' ')).length >= 2) return parts;
    }
    return [{ t: item.focus[0], focus: true }, ...fillers(item.level, 4 - spanOf(item.focus[0]), 0).map(t => ({ t, focus: false }))];
}

// 같은 길이의 다른 꼴
function replacement(level, span) {
    if (span === 4) return `${replacement(level, 2)} ${replacement(level, 2)}`;
    const same = [...CELLS[level].map(([t]) => t), ...FILL[level]].filter(t => spanOf(t) === span);
    if (span === 2 && (!same.length || Math.random() < 0.5)) return `${replacement(level, 1)} ${replacement(level, 1)}`;
    return any(same);
}

// 문제 하나: 정답 리듬과, 익히려는 꼴 자리가 정답과 다른 보기 네 개
export function makeProblem(item) {
    const answer = makeBar(item), texts = answer.map(p => p.t);
    const seen = new Set([sig(texts)]), wrong = [];
    const focusAt = answer.map((p, i) => p.focus ? i : -1).filter(i => i >= 0);
    for (let n = 0; wrong.length < 4 && n < 3000; n++) {
        const parts = [...texts], at = any(focusAt);
        parts[at] = replacement(item.level, spanOf(parts[at]));
        // 앞의 두 보기는 익히려는 꼴만 다르고, 나머지는 다른 박도 하나 더 다르다
        if (wrong.length >= 2 || n > 300) { const other = Math.floor(Math.random() * parts.length); if (other !== at) parts[other] = replacement(item.level, spanOf(parts[other])); }
        const text = parts.join(' '), s = onsets(text).join();
        if (seen.has(s) || onsets(text).length < 2) continue;
        if (parse(text).some((x, i, a) => x.rest && a[i + 1]?.rest)) continue;   // 쉼표 두 개가 이어 붙은 어색한 악보는 뺀다
        seen.add(s); wrong.push(text);
    }
    const options = shuffle([texts.join(' '), ...wrong]);
    return { item, answer: texts.join(' '), options, correct: options.indexOf(texts.join(' ')) };
}

// ---------- 악보 (MusicXML) ----------
const TYPE = { 1: '16th', 2: 'eighth', 3: 'eighth', 4: 'quarter', 6: 'quarter', 8: 'half', 12: 'half', 16: 'whole' };
export function toXml(text) {
    let pos = 0;
    const notes = parse(text).map(n => { const o = { ...n, pos, beat: Math.floor(pos / 4), beams: [] }; pos += n.d; return o; });
    // 한 박 안의 8분·16분음표를 꼬리로 잇고, 8분음표 넷이 1·2박이나 3·4박에 나란히 있으면 하나로 잇는다
    let groups = [], cur = [];
    const close = () => { if (cur.length) groups.push(cur); cur = []; };
    for (const n of notes) { if (n.rest || n.d >= 4) { close(); continue; } if (cur.length && cur[0].beat !== n.beat) close(); cur.push(n); }
    close();
    const plain = (g, beat) => g && g.length === 2 && g[0].beat === beat && g.every(n => n.d === 2 && !n.tie);
    for (const b of [0, 2]) {
        const x = groups.find(g => plain(g, b)), y = groups.find(g => plain(g, b + 1));
        if (x && y) { groups = groups.filter(g => g !== y); x.push(...y); }
    }
    for (const g of groups) if (g.length > 1) g.forEach((n, i) => {
        n.beams.push([1, i === 0 ? 'begin' : i === g.length - 1 ? 'end' : 'continue']);
        if (n.d !== 1) return;
        const before = g[i - 1]?.d === 1, after = g[i + 1]?.d === 1;
        n.beams.push([2, before && after ? 'continue' : after ? 'begin' : before ? 'end' : i === 0 ? 'forward hook' : 'backward hook']);
    });
    let tied = false;
    const body = notes.map(n => {
        const dot = n.d === 3 || n.d === 6 || n.d === 12 ? '<dot/>' : '';
        if (n.rest) { tied = false; return `<note><rest/><duration>${n.d}</duration><voice>1</voice><type>${TYPE[n.d]}</type>${dot}</note>`; }
        const stop = tied, start = n.tie; tied = n.tie;
        return `<note><pitch><step>C</step><octave>4</octave></pitch><duration>${n.d}</duration>${stop ? '<tie type="stop"/>' : ''}${start ? '<tie type="start"/>' : ''}`
            + `<voice>1</voice><type>${TYPE[n.d]}</type>${dot}<stem>up</stem>${n.beams.map(([k, v]) => `<beam number="${k}">${v}</beam>`).join('')}`
            + (stop || start ? `<notations>${stop ? '<tied type="stop"/>' : ''}${start ? '<tied type="start"/>' : ''}</notations>` : '') + '</note>';
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>R</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>${body}</measure></part></score-partwise>`;
}

// 소리로 낼 음들: 붙임줄로 이은 음은 하나로 합친다. { at, len } (16분음표 단위)
export function toSounds(text) {
    const out = []; let pos = 0, tied = false;
    for (const n of parse(text)) {
        if (!n.rest) { if (tied) out[out.length - 1].len += n.d; else out.push({ at: pos, len: n.d }); }
        tied = n.tie; pos += n.d;
    }
    return out;
}
