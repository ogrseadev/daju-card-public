// SPEC-P0-01 卡面语义 → 动效语义
// 只描述「这一段动效换成什么」，不改变 up / down / hold 三态语义，不改变数据写入。
// 时长为产品建议值（见 interaction-spec.md），需真机验证后微调。

var MOTION = {
    'sleep_03': 'bounce',   // 回笼觉：弹回一次
    'people_01': 'sink',    // 沉迷卡：缓慢下沉
    'daily_01': 'dim',      // 免解释卡：其余卡变淡
    'weekly_01': 'offset',  // 路人卡：不居中
    'monthly_01': 'blank',  // 登月卡：留白一秒，想一件很远的事
    'monthly_03': 'shrink'  // 给以后：向深处缩小
};

var TIMING = {
    standard: { out: 300, flip: 460, hold: 1000 },
    sink: { out: 700, flip: 460, hold: 1000 },
    bounce: { out: 260, flip: 460, hold: 1000 },
    dim: { out: 300, flip: 460, hold: 1000 },
    other: { out: 300, flip: 460, hold: 1000 },
    offset: { out: 300, flip: 460, hold: 1000 },
    blank: { out: 300, flip: 460, hold: 1600 },
    spread: { out: 500, flip: 460, hold: 1000 },
    shrink: { out: 700, flip: 460, hold: 1000 }
};

function of(cardId) {
    return MOTION[cardId] || 'standard';
}

function timing(cardId) {
    return TIMING[of(cardId)] || TIMING.standard;
}

function covered() {
    var n = 0;
    for (var k in MOTION) {
        if (Object.prototype.hasOwnProperty.call(MOTION, k)) n++;
    }
    return n;
}

// 翻面走法：每次划卡随机选一种，连续两张不重复（洗牌式，但不保证全局均匀）。
// 只描述视觉路径，不参与发牌 / 存档 / 记录，因此不影响牌堆确定性。
// 五种动画的终态都必须是 rotateY(180deg)，卡背文字才不会倒置。
var FLIP_VARIANTS = ['classic', 'lift', 'tilt', 'swing', 'soft'];

function pickFlip(prev) {
    var pool = FLIP_VARIANTS.filter(function (v) { return v !== prev; });
    return pool[Math.floor(Math.random() * pool.length)];
}

module.exports = {
    MOTION: MOTION,
    TIMING: TIMING,
    of: of,
    timing: timing,
    covered: covered,
    FLIP_VARIANTS: FLIP_VARIANTS,
    pickFlip: pickFlip
};
