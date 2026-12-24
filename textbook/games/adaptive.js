// 게임들이 함께 쓰는 출제 알고리즘: 난이도 + 실력 + 망각 곡선
//
// 문제마다 [이어서 맞힌 횟수, 푼 횟수, 마지막으로 푼 순번, 마지막으로 푼 시각(분), 기억 단계]를 적어 두고 다섯 묶음에서 고른다.
//   weak 마지막에 틀린 문제 · due 맞혔지만 잊을 때가 된 문제 · fresh 아직 안 풀어 본 문제(쉬운 것부터)
//   learning 한 번 맞힌 문제 · known 이어서 맞힌 문제
// 방금 낸 문제는 바로 다시 내지 않는다. 문제(item)에는 key(이름)와 diff(난이도)가 있어야 한다.
const GROUP_WEIGHT = { weak: 45, due: 40, fresh: 35, learning: 14, known: 6 };
// 망각 곡선: 기억 단계가 오를수록 다시 물어보는 간격이 길어진다 (1일 → 3일 → 7일 → 14일 → 30일)
const REVIEW_DAYS = [0, 1, 3, 7, 14, 30];
const nowMin = () => Math.floor(Date.now() / 60000);

// send: 전자 교재로 기록을 보내는 함수(전자 교재 밖에서 열렸으면 null), storageKey: 그때 이 기기에 적어 둘 이름
export function createAdaptive({ send, storageKey }) {
    let skill = {}, clock = 0;
    const recent = [];

    function load(json) {
        let saved = {};
        try { saved = JSON.parse(json || '{}') || {}; } catch (e) {}
        // 시각을 적지 않던 때의 기록은 지금 푼 것으로 본다
        for (const v of Object.values(saved)) if (v.length < 5) { v[3] = nowMin(); v[4] = v[0] ? 1 : 0; }
        skill = { ...saved, ...skill };   // 기록이 도착하기 전에 푼 문제가 있으면 그쪽이 최신이다
        clock = Math.max(clock, ...Object.values(skill).map(v => v[2] || 0), 0);
    }
    if (!send) { try { load(localStorage.getItem(storageKey)); } catch (e) {} }

    // 마지막으로 푼 뒤 지난 시간이 다시 볼 간격의 몇 배인지. 1이 넘으면 잊을 때가 된 것
    const overdue = (v) => (nowMin() - v[3]) / (REVIEW_DAYS[v[4]] * 1440);

    function record(key, ok) {
        const v = skill[key] || [0, 0, 0, 0, 0];
        // 하루에 여러 번 이어서 맞힌 것은 한 번으로 친다. 간격의 절반이 지난 뒤에 맞혀야 기억 단계가 오른다
        const stage = !ok ? 0 : v[4] === 0 ? 1 : overdue(v) >= 0.5 ? Math.min(REVIEW_DAYS.length - 1, v[4] + 1) : v[4];
        skill[key] = [ok ? Math.min(9, v[0] + 1) : 0, v[1] + 1, ++clock, nowMin(), stage];
        const json = JSON.stringify(skill);
        if (send) send({ action: 'skill', data: json });
        else { try { localStorage.setItem(storageKey, json); } catch (e) {} }
    }

    const groupOf = (key) => { const v = skill[key]; return !v ? 'fresh' : v[0] === 0 ? 'weak' : overdue(v) >= 1 ? 'due' : v[0] === 1 ? 'learning' : 'known'; };

    function weighted(list, weightOf) {
        let r = Math.random() * list.reduce((a, x) => a + weightOf(x), 0);
        for (const x of list) { r -= weightOf(x); if (r <= 0) return x; }
        return list[list.length - 1];
    }

    // sameAs: 자리가 달라도 연달아 나오면 같은 문제로 느껴지는 것(코드 이름, 음이름)
    function pick(items, sameAs = (x) => x.key) {
        const hold = recent.slice(items.length > 5 ? -2 : -1);   // 직전 두 문제(문제가 아주 적으면 직전 한 문제)
        let pool = items.filter(x => !hold.some(h => h.key === x.key || h.same === sameAs(x)));
        if (!pool.length) pool = items.filter(x => x.key !== recent[recent.length - 1]?.key);
        if (!pool.length) pool = items;
        const groups = {};
        for (const x of pool) (groups[groupOf(x.key)] ||= []).push(x);
        // 새 문제는 난이도 순서대로 내되, 순서가 뻔하지 않게 가장 쉬운 셋 가운데 하나를 고른다
        if (groups.fresh) groups.fresh = groups.fresh.sort((a, b) => a.diff - b.diff).slice(0, 3);
        // 틀린 문제나 잊을 때가 된 문제가 한두 개뿐이면 그것만 계속 나오지 않게 비중을 줄인다
        const g = weighted(Object.keys(groups), k => GROUP_WEIGHT[k] * (k === 'weak' || k === 'due' ? Math.min(1, groups[k].length / 3) : 1));
        const item = weighted(groups[g], x => g === 'fresh' ? [6, 3, 1][groups.fresh.indexOf(x)]
            : g === 'due' ? Math.min(6, overdue(skill[x.key]))              // 오래 지난 것일수록 자주
            : 1 + Math.min(20, clock - skill[x.key][2]));
        recent.push({ key: item.key, same: sameAs(item) });
        if (recent.length > 4) recent.shift();
        return item;
    }

    return { load, record, pick, groupOf, skillOf: (key) => skill[key], reset() { skill = {}; clock = 0; recent.length = 0; } };
}
