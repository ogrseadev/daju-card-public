# 大橘卡片

一个微信原生小程序：每天翻开几张生活给的卡，划一下，留个记号。

不考核、不催促、不量化、不联网。所有数据只存在本机。

---

## 它是什么

每天打开，牌堆发 3 张卡。上划 = 做了，下划 = 今天不做，长按 = 先放着。三种手势都不算失败，不计完成率，不标红，不追责。

- 卡背只有一句预置短文案，不评价、不夸奖、不打鸡血
- 划过的卡不消失，留在桌面慢慢铺开；随时可以划回来
- 日历可以回看每一天划过的卡
- 每天一行「宜 / 不宜」时令提示，只做生活提示，不生成卡片
- 34 张定稿卡、6 个类别，支持自定义卡与自选插画（仅本机）
- 纯本地存储：无后端、无登录、无支付、无 UGC、无网络请求

设计契约见 [card-rules.md](card-rules.md)，交互规格见 [interaction-spec.md](interaction-spec.md)。

## 目录结构

```
life-cards/                小程序源码（miniprogramRoot）
├── app.js / app.json / app.wxss
├── pages/
│   ├── index/             首页：发牌、划卡、宜不宜、日历入口
│   ├── task/              生活碎片：自定义卡与类别偏好
│   └── mine/              我的：兑换、月历、日详情
├── utils/                 牌堆、存储、手势、动效、时令、导出
├── data/                  34 张卡池 + 主题话术
└── images/                卡面插画与状态角标

scripts/                   一致性闸门与回归测试
├── verify.sh              8 项硬闸门（语法 / 配平 / 尺寸 / 图片 / 契约 / 禁词 / 包体积）
├── regress-*.js           13 套行为回归
├── test-*.js              存储与导出单测
└── fixtures/              回归用浏览器原型样张

card-rules.md              玩法规则与卡池契约
interaction-spec.md        交互与体验规格
留白-玩法与规律总结.md      玩法取舍与设计规律
本地存储-按天归档设计.md     按天归档的数据结构与迁移方案
liubai-preview.html        单文件浏览器预览（不依赖小程序环境）
```

## 本地运行

1. 用[微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)导入仓库根目录（`project.config.json` 已指向 `life-cards/`）。
2. `appid` 为 `touristappid`，可直接以游客模式预览；要真机调试请换成本人小程序 AppID。
3. 基础库建议 ≥ 2.20.1（代码使用 `wx.getWindowInfo`）。

## 测试

```bash
bash scripts/verify.sh            # 8 项硬闸门，退出码 0 为通过
node scripts/regress-swap-undo.js # 单套行为回归，其余 regress-* 同理
node scripts/test-day-store.js    # 按天归档存储单测
```

`verify.sh` 里包含尺寸基线快照（`scripts/ui-size-baseline.json`）。改 WXSS 尺寸后需显式跑 `bash scripts/verify.sh --update-baseline` 并 review diff，再提交。

## 数据与隐私

- 所有卡片、手势、日历数据写在 `wx.setStorageSync`，不经过任何服务器。
- 仅在用户主动选图时调用 `wx.chooseMedia` / `wx.chooseImage` / `wx.cropImage`，图片留在本机。
- 无 `wx.request`、无业务域名、无登录、无支付。
- 完整隐私说明与平台申报以小程序后台《用户隐私保护指引》为准。

## 状态与边界

这是个人项目，按「工具 → 备忘录」类目设计，不提供公开内容、评论或社交能力。代码里保留了少量未启用的模块（如导出工具），不影响主流程。

## 许可证

本仓库尚未附带开源许可证。默认保留所有权利；如需复用代码、插画或文案，请先联系作者。
