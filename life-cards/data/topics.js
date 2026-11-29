// 主题 / 分类 / 话术 数据层 v3（2026-11-10，自嘲 + 反讽版）
// ⚠️ 当前未被任何文件 require：导入本文件不会改变小程序任何行为，可随时删除，零回退成本。
// 设计说明与写法准则见工程根目录《主题体系与话术梳理.md》。
// 注：/card-rules.md 第七节曾记录 v2 准则，2026-11-10 20:04 工作区回退后该节已不存在，
//     故本文件的准则以 card-rules.md 为准，暂不反向补写契约层。
//
// v3 改法：v2 的「命名式包袱」只给物件安官方名字，够短但不够好笑。
// 本轮要求改为「自嘲 + 反讽 + 现代年轻人的窘境，但不过于激烈」。
//
// 分寸（关键，比好不好笑更要紧）：
//   自嘲行为，不自嘲身份。可以自嘲「我就看一眼」「我请我」「收藏夹替我毕业」这类
//   小动作、小窘境（凑满减、还款日、会员续费、买课没看、已读不回），
//   绝不自嘲能力、价值、前途，绝不给用户贴任何身份标签。
//   反讽对准外部规则（考勤、满减、算法、还款日、分组可见、调休、岗位描述），不控诉、不绝望。
//
// 三层：Theme（主题包） → Slice（分类，≤20） → Line（话术短标签，每类 5 条）
// Slice 不是 Category：只是话术标签，不进 CATEGORY_OPTIONS、不改 BADGE、不参与凑套计数。
// mapTo 是唯一桥：映射回现有 6 值 category，保证 deck 权重 / 凑套 / 徽章 / cat-*.jpg 插画无感。
//
// 红线：不催促、不规训、不评价、不量化、不戳身份；全部 2-6 字，按字长梯度排。
// 禁词：加油/坚持/会好起来的/振作/自律/高效/进度/目标。

const MAP_TO = ['sleep', 'eat', 'move', 'work', 'people', 'extra'];

// 主题包清单：本轮只做 daily 的全量话术，其余仅立框架
const THEMES = [
  { id: 'daily', name: '日常', desc: '一天里时间都去哪了', status: 'ready' },
  { id: 'gap', name: '间歇', desc: '节奏暂停时的软性切面', status: 'idea', note: '只对准外部话术，不贴身份标签' },
  { id: 'night', name: '夜里', desc: '深夜时段', status: 'idea' },
  { id: 'screen', name: '手机里', desc: '屏幕时间切片', status: 'idea', note: '与「日常」部分重叠，落地前需去重' },
  { id: 'outside', name: '出门半径', desc: '下楼以内', status: 'idea' },
  { id: 'weather', name: '节气天气', desc: '结合现有农历 / 日历', status: 'idea' }
];

// 「日常」主题：20 个分类 × 5 条短标签（主推版 v3：自嘲 + 反讽）
// 每类内顺序 = 字长梯度：2 字 → 3-4 字 → 5-6 字，方便按文案位选长短
const DAILY_SLICES = [
  { id: 'd01', name: '赖着', mapTo: 'sleep', desc: '床与起床之间', lines: [
    '续费', '再五分', '就五分钟', '被窝不批假', '闹钟已读不回'
  ] },
  { id: 'd02', name: '回笼', mapTo: 'sleep', desc: '醒了又睡', lines: [
    '重启', '不算数', '我装没醒', '刚才是测试', '又睡回去了'
  ] },
  { id: 'd03', name: '午睡', mapTo: 'sleep', desc: '下午按暂停', lines: [
    '暂停', '断电', '我眯一下', '充电五分钟', '白天睡不扣钱'
  ] },
  { id: 'd04', name: '洗漱', mapTo: 'sleep', desc: '水声', lines: [
    '泡着', '热水', '我在缓冲', '镜子没多问', '热水替我说了'
  ] },
  { id: 'd05', name: '吃一口', mapTo: 'eat', desc: '正经一顿', lines: [
    '开饭', '我请我', '这顿带座', '厨子也是我', '今天不凑满减'
  ] },
  { id: 'd06', name: '外卖', mapTo: 'eat', desc: '门铃一响', lines: [
    '门铃', '凑满减', '免下厨', '小哥比我准时', '第二份我包了'
  ] },
  { id: 'd07', name: '夜宵', mapTo: 'eat', desc: '凌晨那顿', lines: [
    '不登记', '我饿了', '泡面守时', '夜宵不记账', '冰箱比我坦诚'
  ] },
  { id: 'd08', name: '刷一会儿', mapTo: 'people', desc: '短视频', lines: [
    '手滑', '下一条', '算法代劳', '我就看一眼', '五分钟一样长'
  ] },
  { id: 'd09', name: '打一局', mapTo: 'people', desc: '游戏', lines: [
    '一局', '不复盘', '再来一把', '队友没问', '结算没领导'
  ] },
  { id: 'd10', name: '追剧', mapTo: 'people', desc: '剧集', lines: [
    '片尾', '下一集', '我没忍住', '自动播放', '演员不认识我'
  ] },
  { id: 'd11', name: '听歌', mapTo: 'people', desc: '耳机', lines: [
    '单曲', '循环', '耳机一戴', '我戴耳机了', '副歌交给窗户'
  ] },
  { id: 'd12', name: '消息', mapTo: 'people', desc: '聊天与红点', lines: [
    '已读', '装忙', '免打扰', '红点会老', '我等会儿回'
  ] },
  { id: 'd13', name: '朋友圈', mapTo: 'people', desc: '看与不看', lines: [
    '划过', '没赞', '发完就删', '分组可见', '今天不上新'
  ] },
  { id: 'd14', name: '招聘软件', mapTo: 'work', desc: '只看不投', lines: [
    '只看', '不投', '随手刷刷', '岗位像谜语', '今天不沟通'
  ] },
  { id: 'd15', name: '简历', mapTo: 'work', desc: '那个文件', lines: [
    '存了', '改一字', '又存一版', '最终版不改', '排版比我齐'
  ] },
  { id: 'd16', name: '翻两页', mapTo: 'work', desc: '学点什么', lines: [
    '翻翻', '没考试', '不划线', '我买了没看', '收藏夹又一篇'
  ] },
  { id: 'd17', name: '购物车', mapTo: 'extra', desc: '逛了没买', lines: [
    '逛过', '不结算', '加完就忘', '满减挺忙', '还款日比我准'
  ] },
  { id: 'd18', name: '出门', mapTo: 'move', desc: '下楼的理由', lines: [
    '取件', '绕远', '我下楼了', '导航放假', '鞋自己出门'
  ] },
  { id: 'd19', name: '家务', mapTo: 'move', desc: '顺手收拾', lines: [
    '顺手', '没收尾', '我收一半', '洗衣机在忙', '擦了没拍照'
  ] },
  { id: 'd20', name: '什么也没干', mapTo: 'extra', desc: '留白本体', lines: [
    '空白', '没标题', '云走得慢', '我今天没梗', '时间被用掉了'
  ] }
];

// 克制版：把自嘲和反讽整个拿掉，只留中性状态词。
// 与主推版的差别不是换两个词，是「带不带包袱」——怕太跳的文案位（空态、说明、翻面）用这个。
// v3 沿用 v2 不变：它是平话，不参与幽默度调整。
const RESTRAINED_LINES = {
  d01: '躺着', d02: '再睡会儿', d03: '歇一下', d04: '洗把脸',
  d05: '吃顿饭', d06: '叫个外卖', d07: '吃点夜宵', d08: '刷两条',
  d09: '打一局', d10: '看一集', d11: '听首歌', d12: '回条消息',
  d13: '翻一翻', d14: '看一眼', d15: '改一个字', d16: '翻两页',
  d17: '逛一逛', d18: '下楼一趟', d19: '收拾一点', d20: '就这样'
};

// 夸张备选：单独列，没有被挑中就不进主表，也不算已确认的内容。
// v3 按「不过于激烈」的反馈，撤掉 v2 里 3 条偏丧 / 哭穷 / 戳身份的：
//   「算法已代我过完今天」「购物车算我的不动产」「招聘软件已读我三十次」
// 换成同一批窘境里更收着的说法。
const WILD_LINES = [
  '被窝会员自动续费',
  '本床今日不受理叫醒业务',
  '最终版最终版最终版',
  '收藏夹已替我毕业',
  '我与我，拼单成功',
  '会员比我准时'
];

// 确定性取词条：与 almanac.js 的按日期散列思路一致，不用随机数、不存任何状态。
// P1 接「宜 / 不宜」时可直接调用；本轮暂无调用方。
// @param {number} seed 整数（通常为距基准日的天数）
// @param {number} count 取几条
// @returns {Array<{text:string, slice:string, mapTo:string}>}
function pickLines(seed, count) {
  var s = Math.abs(Math.floor(Number(seed) || 0));
  var n = Math.max(1, Math.min(5, Math.floor(Number(count) || 2)));
  var total = DAILY_SLICES.length * 5;
  var out = [];
  var used = {};
  var cursor = (s * 7919 + 13) % total;
  var guard = 0;
  while (out.length < n && guard < total * 2) {
    guard++;
    var idx = cursor % total;
    if (!used[idx]) {
      used[idx] = true;
      var slice = DAILY_SLICES[Math.floor(idx / 5)];
      out.push({ text: slice.lines[idx % 5], slice: slice.name, mapTo: slice.mapTo });
    }
    cursor = (cursor * 31 + 17 + s) % total;
    if (cursor < 0) cursor += total;
  }
  return out;
}

module.exports = { MAP_TO, THEMES, DAILY_SLICES, RESTRAINED_LINES, WILD_LINES, pickLines };
