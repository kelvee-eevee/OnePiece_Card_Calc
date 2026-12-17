// 実行: node --test _tests/mulligan.test.cjs（Node.js、外部パッケージ不要）
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const pageScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .find(match => match[1].includes('function updateScenarios('))[1];
const region = (from, to) => pageScript.slice(pageScript.indexOf(from), pageScript.indexOf(to));
const pageIds = ['probScn1', 'probScn2', 'probScn3First', 'probScn3Second'];
const page = Object.fromEntries([...pageIds, 'probScn3'].map(id => [id, {}]));
runInNewContext([
    region('const DECK_SIZE', 'const i18n'),
    region('const factorialCache', '// --- Logic: Language Switcher'),
    region('function calculateProb', '// UI Logic for v1'),
    region('function updateScenarios', '// Chart Logic for v1'),
].join('\n'), page);

test('50枚中4枚。初手と4ターン目の表示は公式手順に基づく', () => {
    page.updateScenarios(4);
    assert.deepEqual(pageIds.map(id => page[id].textContent), ['35.3', '58.1', '68.6', '71.6']);
});

// 独立の照合式：各ドローで外す条件付き確率を連乗。
function miss(deckSize, targets, draws) {
    if (draws > deckSize - targets) return 0;
    return Array.from({ length: draws }, (_, i) => (deckSize - targets - i) / (deckSize - i))
        .reduce((a, b) => a * b, 1);
}

test('引き直しは初手5枚でのみ判断し、4ターン目までのドローは引き直し側だけに含める', () => {
    for (let targets = 0; targets <= 50; targets++) {
        for (const draws of [5, 8, 9, 50]) {
            const expected = 100 * (1 - miss(50, targets, 5) * miss(50, targets, draws));
            const actual = page.getProbAtLeastOneWithMulligan(50, targets, draws);
            assert.ok(Math.abs(actual - expected) < 1e-9, JSON.stringify({ targets, draws, actual, expected }));
        }
    }
});

// 少数の山札で、戻す前・戻した後の全手札を独立に列挙。
// ライフ1枚を取り、通常ドローではその位置を飛ばす。
function* permutations(cards) {
    if (!cards.length) yield [];
    for (let i = 0; i < cards.length; i++) {
        for (const tail of permutations([...cards.slice(0, i), ...cards.slice(i + 1)])) {
            yield [cards[i], ...tail];
        }
    }
}
test('全並びの列挙と一致。ライフに置いたカードはドロー扱いしない', () => {
    const orders = [...permutations(['T', 'A', 'B', 'C', 'D', 'E', 'F'])];
    const redrawHits = orders.filter(order => order.slice(0, 5).includes('T') || order[6] === 'T').length;
    let successes = 0;
    for (const initial of orders) {
        if (initial.slice(0, 5).includes('T')) {
            successes += orders.length;
        } else {
            successes += redrawHits;
        }
    }
    const expected = (successes / orders.length ** 2) * 100;
    assert.ok(Math.abs(page.getProbAtLeastOneWithMulligan(7, 1, 6) - expected) < 1e-9);
});

test('日英ともにキープ条件と手札に加える範囲を明記する', () => {
    for (const id of pageIds) assert.match(html, new RegExp('id="' + id + '"'));
    assert.match(html, /先攻（合計8枚）/);
    assert.match(html, /後攻（合計9枚）/);
    assert.match(html, /5枚すべてをデッキに戻してシャッフルし、1回だけ5枚引き直し/);
    assert.match(html, /カード効果やライフからの手札追加は含めません/);
    assert.match(html, /Going first \(8 total\)/);
    assert.match(html, /Going second \(9 total\)/);
    assert.match(html, /shuffle all five cards back into the deck and draw five once more/);
    assert.match(html, /Cards gained from effects or Life are not counted/);
});

test('0〜50枚を扱え、入力の上限・下限と刻み幅が数値欄とスライダーで同じ', () => {
    for (const id of ['targetCountDirectInput', 'targetCountSlider']) {
        const field = html.match(new RegExp('<input[^>]*id="' + id + '"[^>]*>'))[0];
        for (const attr of ['min="0"', 'max="50"', 'step="1"']) assert.ok(field.includes(attr));
    }
    page.updateScenarios(0);
    assert.deepEqual(pageIds.map(id => page[id].textContent), ['0.0','0.0','0.0','0.0']);
    page.updateScenarios(50);
    assert.deepEqual(pageIds.map(id => page[id].textContent), ['100.0','100.0','100.0','100.0']);
    assert.equal(page.calculateProb(50, 50, 50, 8, 'atLeast'), 100);
    assert.equal(page.calculateProb(50, 50, 50, 8, 'exactly'), 0);
    assert.equal(page.calculateProb(50, 0, 50, 1, 'atLeast'), 0);
});

test('極端に小さい正の確率と100%未満を、0%や100%と表示しない', () => {
    const tiny = page.calculateProb(50, 25, 25, 25, 'exactly');
    const nearCertain = page.calculateProb(50, 25, 25, 1, 'atLeast');
    assert.ok(tiny > 0);
    assert.ok(nearCertain < 100);
    assert.equal(page.formatProbability(tiny), '<0.1');
    assert.equal(page.formatProbability(nearCertain), '>99.9');
    assert.equal(page.formatProbability(0), '0.0');
    assert.equal(page.formatProbability(100), '100.0');
});
