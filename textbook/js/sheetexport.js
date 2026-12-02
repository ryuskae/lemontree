// 연습 기록을 선생님 구글 드라이브의 구글 시트 하나로 보낸다.
// 처음 보낼 때 '레몬트리 교재 연습 기록' 시트를 만들고, 그다음부터는 같은 시트의 내용을 새 기록으로 바꿔 쓴다.
// 권한은 drive.file(이 앱이 만든 파일만)이라서 선생님의 다른 드라이브 파일은 보거나 바꿀 수 없다.

const FILE_NAME = '레몬트리 교재 연습 기록';
const MARK = 'lemontreePracticeLog';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

async function call(url, opts, what) {
  const res = await fetch(url, opts);
  if (res.ok) return res.json();
  let msg = '';
  try { msg = (await res.json()).error?.message || ''; } catch { /* 본문 없음 */ }
  if (res.status === 401) throw new Error('구글 계정 확인이 만료됐어요. 다시 눌러 주세요.');
  if (res.status === 403 && /not been used|disabled/i.test(msg)) throw new Error('구글 클라우드 콘솔에서 Google Drive API가 꺼져 있어요.');
  const err = new Error(`${what}에 실패했어요 (${res.status}${msg ? ': ' + msg : ''})`);
  err.status = res.status;
  throw err;
}

// csv: 첫 줄이 머리줄인 CSV 글자. 돌려주는 값: { id, webViewLink, created }
export async function sendToSheet(token, csv) {
  const auth = { Authorization: `Bearer ${token}` };
  const q = encodeURIComponent(`appProperties has { key='${MARK}' and value='1' } and trashed=false`);
  const found = await call(`${API}?q=${q}&spaces=drive&fields=files(id,webViewLink)`, { headers: auth }, '시트 찾기');
  const old = found.files?.[0];
  if (old) {
    try {
      const r = await call(`${UPLOAD}/${old.id}?uploadType=media&fields=id,webViewLink`,
        { method: 'PATCH', headers: { ...auth, 'Content-Type': 'text/csv; charset=utf-8' }, body: csv }, '시트 고치기');
      return { ...r, created: false };
    } catch (e) {
      if (e.status === 401) throw e;
      // 고칠 수 없으면(지운 시트, 권한 문제 등) 새로 만들고, 예전 시트는 표시만 지운다
      await call(`${API}/${old.id}?fields=id`, { method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ appProperties: { [MARK]: null } }) }, '예전 시트 정리').catch(() => {});
    }
  }
  const meta = { name: FILE_NAME, mimeType: 'application/vnd.google-apps.spreadsheet', appProperties: { [MARK]: '1' } };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', new Blob([csv], { type: 'text/csv' }));
  const r = await call(`${UPLOAD}?uploadType=multipart&fields=id,webViewLink`, { method: 'POST', headers: auth, body: form }, '시트 만들기');
  return { ...r, created: true };
}

// 기기에 CSV 파일로 내려받기 (엑셀에서 한글이 깨지지 않도록 BOM을 붙인다)
export function downloadCsv(csv, filename) {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
