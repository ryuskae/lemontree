/**
 * 레몬트리 전자 교재 ↔ 기타수강생 출석부 연동 (휴면 계정)
 *
 * 출석부의 List 시트에서 Name·birthday·Status를 읽어 전자 교재 학생 계정을 열고 닫는다.
 *   Status 0 → 계정 사용,  Status 1 또는 빈칸 → 휴면
 * 학생은 이름과 생일의 월·일(앱의 생일 4자리)이 함께 맞아야 같은 사람으로 본다.
 *
 * 선생님이 앱에서 계정 스위치를 직접 바꾼 학생은 그때의 출석부 Status가 그대로인 동안 건드리지 않는다.
 * Status가 바뀌면(예: 퇴원 → 재원) 선생님 설정을 지우고 다시 출석부를 따른다.
 *
 * 설치: 출석부에서 [확장 프로그램 > Apps Script]를 열고 이 파일과 appsscript.json을 붙여 넣은 뒤
 *       함수 목록에서 setup을 한 번 실행한다. 매일 새벽 4시쯤 syncDormant가 돈다.
 */
const PROJECT_ID = 'lemontree-textbook';
const SHEET_NAME = 'List';
const BASE = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents';

/** 처음 한 번 실행: 매일 새벽 동기화 예약 */
function setup() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'syncDormant'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('syncDormant').timeBased().atHour(4).everyDays(1).create();
  syncDormant();
}

/** 출석부를 읽어 학생 계정에 반영한다. 손으로 실행해도 된다. */
function syncDormant() {
  const byName = readSheet();
  const students = listDocs('students');
  const births = {};
  listDocs('studentSecrets').forEach(function (d) { births[docId(d)] = str(d.fields, 'birth'); });

  const now = Date.now();
  const log = { open: [], dormant: [], manual: [], none: [], failed: [] };
  students.forEach(function (d) {
    const f = d.fields || {};
    const id = docId(d);
    const name = normName(str(f, 'name'));
    const status = statusFor(byName[name] || [], normBirth(births[id] || ''));
    const next = decide(f, status, now);
    try {
      patchDoc('students/' + id, next, d.updateTime);
      if (status === 'none') log.none.push(name);
      else if (next.manual) log.manual.push(name);
      else (next.active ? log.open : log.dormant).push(name);
    } catch (e) {
      // 그 사이 선생님이 계정을 바꿨으면 이번에는 건너뛰고 다음 날 다시 본다
      log.failed.push(name + ' (' + e.message + ')');
    }
  });
  console.log('사용 ' + log.open.length + '명, 휴면 ' + log.dormant.length + '명');
  console.log('선생님 설정 유지: ' + log.manual.join(', '));
  console.log('출석부에서 찾지 못함: ' + log.none.join(', '));
  if (log.failed.length) console.warn('건너뜀: ' + log.failed.join(' / '));
}

// ---------- 출석부 읽기 ----------
function readSheet() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error(SHEET_NAME + ' 시트를 찾지 못했습니다.');
  const values = sheet.getDataRange().getValues();
  const shown = sheet.getDataRange().getDisplayValues();
  const head = shown[0].map(function (v) { return String(v).trim(); });
  const iN = head.indexOf('Name'), iB = head.indexOf('birthday'), iS = head.indexOf('Status');
  if (iN < 0 || iB < 0 || iS < 0) throw new Error('Name·birthday·Status 열 이름을 찾지 못했습니다. 아무것도 바꾸지 않았습니다.');
  const tz = Session.getScriptTimeZone();
  const byName = {};
  for (let r = 1; r < values.length; r++) {
    const name = normName(String(shown[r][iN]));
    if (!name) continue;
    const b = values[r][iB];
    const mmdd = b instanceof Date ? Utilities.formatDate(b, tz, 'MMdd') : mmddFromText(String(shown[r][iB]));
    (byName[name] = byName[name] || []).push({ mmdd: mmdd, status: String(shown[r][iS]).trim() });
  }
  if (!Object.keys(byName).length) throw new Error('출석부에 학생이 한 명도 없습니다. 아무것도 바꾸지 않았습니다.');
  return byName;
}

// '2012. 3. 28' · '2012-03-28' · '2012/3/28' → '0328'
function mmddFromText(t) {
  const m = t.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  return m ? ('0' + m[2]).slice(-2) + ('0' + m[3]).slice(-2) : '';
}

// 같은 이름 가운데 생일(월·일)이 맞는 줄을 쓴다. 생일이 맞는 줄이 없고 그 이름의 줄이 모두 생일 빈칸이면 그 줄들을 쓴다.
// 줄이 여러 개면 하나라도 0이면 재원, 아니면 1이 있으면 퇴원, 모두 빈칸이면 빈칸.
function statusFor(rows, birth) {
  let cands = rows.filter(function (r) { return birth && r.mmdd === birth; });
  if (!cands.length && rows.length && rows.every(function (r) { return !r.mmdd; })) cands = rows;
  if (!cands.length) return 'none';
  if (cands.some(function (r) { return r.status === '0'; })) return '0';
  if (cands.some(function (r) { return r.status === '1'; })) return '1';
  return '';
}

// ---------- 계정 상태 정하기 (앱의 core.js와 같은 규칙) ----------
function decide(f, status, now) {
  let manual = null;
  if (f.manual && f.manual.mapValue) {
    const m = f.manual.mapValue.fields || {};
    manual = { active: !!(m.active && m.active.booleanValue), status: m.status && 'stringValue' in m.status ? m.status.stringValue : null, at: m.at ? Number(m.at.integerValue || 0) : now };
    if (manual.status === null) manual.status = status;     // 연동 전에 바꾼 설정: 지금 Status를 기준으로 삼는다
    else if (manual.status !== status) manual = null;      // Status가 바뀌었으면 다시 출석부를 따른다
  }
  const was = { active: !!(f.active && f.active.booleanValue), dormant: !!(f.dormant && f.dormant.booleanValue) };
  let active, dormant;
  if (manual) { active = manual.active; dormant = false; }
  else if (status === 'none') { active = was.active; dormant = was.dormant; }   // 못 찾은 학생은 그대로 둔다
  else { active = status === '0'; dormant = !active; }
  return { active: active, dormant: dormant, sheetStatus: status, sheetSync: now, manual: manual };
}

// ---------- Firestore REST ----------
function headers() {
  // x-goog-user-project: Apps Script 기본 프로젝트 대신 전자 교재 프로젝트로 API 사용량을 잡는다
  return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': PROJECT_ID };
}

function listDocs(col) {
  const out = [];
  let token = '';
  do {
    const url = BASE + '/' + col + '?pageSize=300' + (token ? '&pageToken=' + encodeURIComponent(token) : '');
    const res = UrlFetchApp.fetch(url, { headers: headers(), muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw new Error(col + ' 목록을 읽지 못했습니다: ' + res.getContentText());
    const body = JSON.parse(res.getContentText());
    (body.documents || []).forEach(function (d) { out.push(d); });
    token = body.nextPageToken || '';
  } while (token);
  return out;
}

function patchDoc(path, v, updateTime) {
  const keys = ['active', 'dormant', 'sheetStatus', 'sheetSync', 'manual'];
  const fields = {
    active: { booleanValue: v.active },
    dormant: { booleanValue: v.dormant },
    sheetStatus: { stringValue: v.sheetStatus },
    sheetSync: { integerValue: String(v.sheetSync) },
  };
  // manual을 updateMask에 넣고 본문에서 빼면 필드가 지워진다
  if (v.manual) fields.manual = { mapValue: { fields: {
    active: { booleanValue: v.manual.active },
    status: { stringValue: v.manual.status },
    at: { integerValue: String(v.manual.at) },
  } } };
  const q = keys.map(function (k) { return 'updateMask.fieldPaths=' + k; }).join('&')
    + '&currentDocument.updateTime=' + encodeURIComponent(updateTime);
  const res = UrlFetchApp.fetch(BASE + '/' + path + '?' + q, {
    method: 'patch', contentType: 'application/json', headers: headers(),
    payload: JSON.stringify({ fields: fields }), muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error(res.getResponseCode() + ' ' + res.getContentText().slice(0, 200));
}

function docId(d) { return d.name.split('/').pop(); }
function str(f, k) { return f && f[k] && f[k].stringValue ? f[k].stringValue : ''; }
function normName(s) { return String(s || '').normalize('NFC').replace(/\s+/g, '').trim(); }
function normBirth(s) { return String(s || '').replace(/\D/g, ''); }
