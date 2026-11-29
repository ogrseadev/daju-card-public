// 揭晓瞬间的全屏光点层。纯数据 + WXSS 动画，不用画布绘制、不用图片、不用 npm。
// 调性：只解释「打开了」，不制造奖励感 —— 无爆炸、无闪烁、无音效、无庆祝文案。
// 想更热闹：把 TONE.festive 传给 make()，或调这里的粒子数 / 时长。

var DIRECTIONS = 8;

// 光点原点：水平正中（750rpx 的一半），垂直 42vh = 屏幕中间偏上一点。
// 光晕与粒子共用这一份坐标，避免两处写死导致漂移；想调位置只改这里。
var ORIGIN = { xRpx: 375, vh: 42, haloSize: 220 };

// 冷亮调，跟全局 token 一致；不用暖色、不用金色彩带
var COLORS = ['#4A9BE0', '#38B49A', '#8FCBEA', '#7FDCC8', '#7CB6E8'];

var TONE = {
    soft: { count: 16, minDur: 760, maxDur: 1180, maxDelay: 180, minSize: 6, maxSize: 13 },
    festive: { count: 28, minDur: 620, maxDur: 980, maxDelay: 120, minSize: 6, maxSize: 16 }
};

function rand(min, max) {
    return min + Math.floor(Math.random() * (max - min + 1));
}

function make(tone) {
    var conf = TONE[tone] || TONE.soft;
    var dots = [];
    for (var i = 0; i < conf.count; i++) {
        var dir = i % DIRECTIONS;
        var dur = rand(conf.minDur, conf.maxDur);
        var delay = rand(0, conf.maxDelay);
        var size = rand(conf.minSize, conf.maxSize);
        var color = COLORS[i % COLORS.length];
        var ox = rand(-22, 22);
        var oy = rand(-16, 16);
        // animation 直接写进内联 style，避免 keyframes 里用 var() 的兼容风险
        var style = 'left:' + ORIGIN.xRpx + 'rpx;top:' + ORIGIN.vh + 'vh;'
            + 'margin-left:' + ox + 'rpx;margin-top:' + oy + 'rpx;'
            + 'width:' + size + 'rpx;height:' + size + 'rpx;'
            + 'border-radius:50%;background:' + color + ';'
            + 'animation:burst-d' + dir + ' ' + dur + 'ms ease-out ' + delay + 'ms both;';
        dots.push({ key: 'b' + i, style: style });
    }
    var half = ORIGIN.haloSize / 2;
    var haloStyle = 'left:' + ORIGIN.xRpx + 'rpx;top:' + ORIGIN.vh + 'vh;'
        + 'margin-left:-' + half + 'rpx;margin-top:-' + half + 'rpx;'
        + 'width:' + ORIGIN.haloSize + 'rpx;height:' + ORIGIN.haloSize + 'rpx;';
    return { show: true, dots: dots, halo: true, haloStyle: haloStyle };
}

function off() {
    return { show: false, dots: [], halo: false, haloStyle: '' };
}

module.exports = {
    make: make,
    off: off,
    ORIGIN: ORIGIN,
    TONE: TONE
};
