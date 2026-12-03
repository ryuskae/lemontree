// 스포티파이 월별 청취자 수: 깃허브가 매일 data/spotify.json에 받아 둔 숫자를 읽는다
// (.github/workflows/spotify-listeners.yml 참고). 학생 화면에서 스포티파이로 나가는 링크는 만들지 않는다.

let loading = null;
export function loadListeners() {
  if (!loading) {
    loading = fetch('data/spotify.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  }
  return loading;
}

// 스포티파이 아티스트 주소(또는 spotify:artist:…)에서 22자리 번호를 꺼낸다
export function spotifyIdOf(text) {
  const m = String(text || '').match(/artist[/:]([A-Za-z0-9]{22})(?![A-Za-z0-9])/);
  return m ? m[1] : '';
}

// 92900 → '9.3만 명', 8123 → '8,123명'
export function listenersText(n) {
  if (!(n > 0)) return '';
  if (n < 10000) return `${n.toLocaleString('ko-KR')}명`;
  const man = (Math.round(n / 1000) / 10).toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return `${man}만 명`;
}

// '2026-12-03' → '12월 3일'
export function dayText(ymd) {
  const m = String(ymd || '').match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${+m[1]}월 ${+m[2]}일` : '';
}
