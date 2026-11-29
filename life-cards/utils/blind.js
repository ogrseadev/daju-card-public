// SPEC-BLIND-01 飘来的卡（一次路过的意外，不是开箱系统）
// 规则：同日只判定一次、最多 1 张、不必然出现；不点开也无损失、不设倒计时、不推送。
// 本模块只管本地状态与选中哪张卡；并入今日牌面由 store.joinBlindCard 负责。

var KEY = 'lc_blind';
var CHANCE = 0.33; // 产品建议值 ≤ 1/3，需 A/B 验证；不构成奖励机制、不随活跃度提升

function todayStr() {
    var d = new Date();
    var m = ('0' + (d.getMonth() + 1)).slice(-2);
    var day = ('0' + d.getDate()).slice(-2);
    return d.getFullYear() + '-' + m + '-' + day;
}

function read() {
    try {
        var v = wx.getStorageSync(KEY);
        if (!v || typeof v !== 'object') return null;
        return v;
    } catch (e) {
        return null;
    }
}

function write(v) {
    try {
        wx.setStorageSync(KEY, v);
    } catch (e) {
        // 写失败不影响本次体验
    }
}

function pickBase(cards) {
    var base = [];
    for (var i = 0; i < (cards || []).length; i++) {
        if (cards[i] && cards[i].pool === 'base') base.push(cards[i]);
    }
    if (base.length === 0) return null;
    return base[Math.floor(Math.random() * base.length)];
}

// 每次冷启动调用一次。同日已判定过就直接返回当前状态，避免切 tab 反复判定抬高命中率。
function roll(cards) {
    try {
        var today = todayStr();
        var rec = read();
        if (rec && rec.date === today) {
            if (rec.state === 'rest' && rec.card) return rec.card;
            return null; // miss / joined / away
        }
        // 先落一次判定记录，再决定是否命中
        write({ date: today, state: 'miss', card: null });
        if (Math.random() >= CHANCE) return null;
        var card = pickBase(cards);
        if (!card) return null;
        write({ date: today, state: 'rest', card: card });
        return card;
    } catch (e) {
        return null;
    }
}

// 供任务页 C 区读取；无卡时整区隐藏
function current() {
    var rec = read();
    if (!rec || !rec.card) return null;
    if (rec.state !== 'rest' && rec.state !== 'reveal') return null;
    return rec.card;
}

function markJoined() {
    var rec = read();
    if (!rec) return;
    rec.state = 'joined';
    write(rec);
}

function markAway() {
    var rec = read();
    if (!rec || rec.state === 'joined') return;
    rec.state = 'away';
    write(rec);
}

module.exports = {
    roll: roll,
    current: current,
    markJoined: markJoined,
    markAway: markAway,
    CHANCE: CHANCE
};
