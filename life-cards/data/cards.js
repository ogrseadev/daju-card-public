// 卡池定稿文案，逐字来自 card-rules.md，不得改写、不得增删。
// 25 张基础卡（pool: 'base'） + 9 张兑换专属卡（daily / weekly / monthly）。
// art: 冷色插画，统一风格（极简扁平 / 大量留白 / 无暖色），由 AI 生成。

const CATEGORIES = [
  { key: 'sleep', label: '睡' },
  { key: 'eat', label: '吃' },
  { key: 'move', label: '动' },
  { key: 'work', label: '事' },
  { key: 'people', label: '人间' }
];

const CARDS = [
  // 1. 睡 SLEEP
  { id: 'sleep_01', category: 'sleep', name: '睡神', front: '今天可以睡到自然醒', back: '醒来的时间，不用向谁报备', weight: 3, pool: 'base', art: '/images/art_sleep_01.jpg' },
  { id: 'sleep_02', category: 'sleep', name: '夜猫子', front: '今晚不必早睡', back: '夜里那几小时是你自己的', weight: 3, pool: 'base', art: '/images/art_sleep_02.jpg' },
  { id: 'sleep_03', category: 'sleep', name: '回笼觉', front: '醒了也可以再躺回去', back: '第二次醒来也算醒来', weight: 2, pool: 'base', art: '/images/art_sleep_03.jpg' },
  { id: 'sleep_04', category: 'sleep', name: '午睡卡', front: '下午随便找个地方眯一会儿', back: '白天睡过，不欠谁', weight: 2, pool: 'base', art: '/images/art_sleep_04.jpg' },
  { id: 'sleep_05', category: 'sleep', name: '赖床卡', front: '先在床上赖一会儿，什么都不想', back: '今天从慢的开始', weight: 1, pool: 'base', art: '/images/art_sleep_05.jpg' },

  // 2. 吃 EAT
  { id: 'eat_01', category: 'eat', name: '好好吃一顿', front: '今天有一顿，坐下来好好吃', back: '这一顿没有别的任务', weight: 3, pool: 'base', art: '/images/art_eat_01.jpg' },
  { id: 'eat_02', category: 'eat', name: '随便吃点', front: '凑合也行', back: '吃饱就算数', weight: 3, pool: 'base', art: '/images/art_eat_02.jpg' },
  { id: 'eat_03', category: 'eat', name: '给自己做', front: '给自己弄点吃的，多麻烦都行', back: '有人认真伺候了你一顿', weight: 2, pool: 'base', art: '/images/art_eat_03.jpg' },
  { id: 'eat_04', category: 'eat', name: '外卖豁免', front: '今天不用做饭', back: '不想动的日子也有饭吃', weight: 2, pool: 'base', art: '/images/art_eat_01.jpg' },
  { id: 'eat_05', category: 'eat', name: '多吃一口', front: '想吃那个就吃那个', back: '不用解释为什么', weight: 1, pool: 'base', art: '/images/art_eat_05.jpg' },

  // 3. 动 MOVE
  { id: 'move_01', category: 'move', name: '下楼', front: '下楼走一圈，不为任何目标', back: '门外的风是真的', weight: 3, pool: 'base', art: '/images/art_move_01.jpg' },
  { id: 'move_02', category: 'move', name: '跑步', front: '想跑就跑，不想跑就不跑', back: '身体今天动过了', weight: 2, pool: 'base', art: '/images/art_move_02.jpg' },
  { id: 'move_03', category: 'move', name: '瑜伽拉伸', front: '随便是伸个懒腰也行', back: '骨头知道你还在', weight: 2, pool: 'base', art: '/images/art_move_03.jpg' },
  { id: 'move_04', category: 'move', name: '骑行游泳', front: '出门往哪边都行', back: '路线不用有意义', weight: 2, pool: 'base', art: '/images/art_move_04.jpg' },
  { id: 'move_05', category: 'move', name: '羞羞', front: '……你懂的', back: '身体不只是用来找工作的', weight: 1, pool: 'base', art: '/images/art_move_05.jpg' },

  // 4. 事 WORK
  { id: 'work_01', category: 'work', name: '打开一下', front: '今天可以只看一眼招聘软件，不投', back: '看一眼也算面对过', weight: 3, pool: 'base', art: '/images/art_work_01.jpg' },
  { id: 'work_02', category: 'work', name: '打麻将', front: '今天可以打一局，输赢都不算数', back: '算牌的时候，脑子里没别的事', weight: 2, pool: 'base', art: '/images/art_work_02.jpg' },
  { id: 'work_03', category: 'work', name: 'BOSS 卡', front: '可以已读不回那条消息', back: '不回，也是一种回复', weight: 2, pool: 'base', art: '/images/art_work_03.jpg' },
  { id: 'work_04', category: 'work', name: 'OPC 卡（当老板）', front: '只想一件自己想做的事，不用落地', back: '想过，就已经发生过', weight: 1, pool: 'base', art: '/images/art_work_04.jpg' },
  { id: 'work_05', category: 'work', name: '学习卡', front: '随便翻两页，不记进度', back: '没有考试在等你', weight: 2, pool: 'base', art: '/images/art_work_05.jpg' },

  // 5. 人间 PEOPLE
  { id: 'people_01', category: 'people', name: '沉迷卡', front: '今天可以刷到不想刷为止', back: '时间没有白花，它就是被你用掉了', weight: 3, pool: 'base', art: '/images/art_people_01.jpg' },
  { id: 'people_02', category: 'people', name: '游戏卡', front: '打一局，输赢都行', back: '今天有人陪你玩了一会儿', weight: 3, pool: 'base', art: '/images/art_people_02.jpg' },
  { id: 'people_03', category: 'people', name: '聊天卡', front: '给谁发一句没头没尾的话', back: '那句话不用有下文', weight: 2, pool: 'base', art: '/images/art_people_03.jpg' },
  { id: 'people_04', category: 'people', name: '恋爱卡', front: '跟喜欢的人多待一会儿', back: '不用报告今天做了什么', weight: 2, pool: 'base', art: '/images/art_people_04.jpg' },
  { id: 'people_05', category: 'people', name: '陪伴卡', front: '陪父母或小孩待着，不说话也行', back: '有人在，就够了', weight: 1, pool: 'base', art: '/images/art_people_05.jpg' },

  // 兑换专属卡：日兑池 · 即时权限
  { id: 'daily_01', category: 'extra', name: '免解释卡', front: '今天不用向任何人解释', back: '包括不用向自己解释', weight: 0, pool: 'daily', art: '/images/art_daily_01.jpg' },
  { id: 'daily_02', category: 'extra', name: '幸运卡', front: '今天可以相信一次运气', back: '不用算什么，就试试', weight: 0, pool: 'daily', art: '/images/art_daily_02.jpg' },
  { id: 'daily_03', category: 'extra', name: '好人卡', front: '今天可以就当个好人，什么都不用证明', back: '你本来就没什么要改的', weight: 0, pool: 'daily', art: '/images/art_daily_03.jpg' },

  // 兑换专属卡：周兑池 · 牌堆操控
  { id: 'weekly_01', category: 'extra', name: '路人卡', front: '跟一个不认识的人说句话，或只是看看人', back: '你还在人群里', weight: 0, pool: 'weekly', art: '/images/art_weekly_01.jpg' },
  { id: 'weekly_02', category: 'extra', name: '探索卡', front: '今天可以试一件没做过的小事', back: '不用做得好，做过就行', weight: 0, pool: 'weekly', art: '/images/art_weekly_02.jpg' },
  { id: 'weekly_03', category: 'extra', name: '一夜暴富卡', front: '今天可以想一下，要是突然有钱了呢', back: '想想不花钱，也不欠谁', weight: 0, pool: 'weekly', art: '/images/art_weekly_03.jpg' },

  // 兑换专属卡：月兑池 · 留白与意义感
  { id: 'monthly_01', category: 'extra', name: '登月卡', front: '今天可以想一件很远的事', back: '眼前这些，不是全部', weight: 0, pool: 'monthly', art: '/images/art_monthly_01.jpg' },
  { id: 'monthly_02', category: 'extra', name: '福报卡', front: '今天的福报，是可以什么都不干', back: '该你的，跑不掉', weight: 0, pool: 'monthly', art: '/images/art_monthly_02.jpg' },
  { id: 'monthly_03', category: 'extra', name: '给以后', front: '留一张卡给以后某个不想解释的日子', back: '它会在那天自己出现', weight: 0, pool: 'monthly', art: '/images/art_monthly_03.jpg' }
];

module.exports = { CATEGORIES, CARDS };
