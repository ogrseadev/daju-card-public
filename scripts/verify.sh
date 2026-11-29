#!/usr/bin/env bash
# 大橘卡片 · 一致性闸门（契约规则见 card-rules.md 与 README）
# 用法：bash scripts/verify.sh                     跑全量闸门
#       bash scripts/verify.sh --update-baseline  把当前 UI 尺寸承认为新基线（生成 scripts/ui-size-baseline.json）
# 尺寸基线是仓库内快照，改尺寸 / 新增 WXSS 后必须显式更新并提交，diff 可 review。
# 退出码 0 = 硬闸门全过；WARN 项不阻断，但必须人工确认。
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1
FAIL=0
ok()   { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
bad()  { printf '  \033[31mFAIL\033[0m %s\n' "$1"; FAIL=1; }
warn() { printf '  \033[33mWARN\033[0m %s\n' "$1"; }

if [ "${1:-}" = "--update-baseline" ]; then
  python3 - <<'PY'
import re, glob, json, subprocess, datetime
DIM = r'(font-size|border-radius|padding|margin|width|height|min-height|min-width|max-width|max-height|line-height|letter-spacing)\s*:\s*([^;]+);'
def clean(t): return re.sub(r'/\*[\s\S]*?\*/', '', t)
files = sorted(glob.glob('life-cards/**/*.wxss', recursive=True))
snap = {}
for f in files:
    snap[f] = ['%s: %s' % (p, v.strip()) for p, v in
               re.findall(DIM, clean(open(f, encoding='utf-8').read()))]
head = subprocess.check_output(['git', 'rev-parse', '--short', 'HEAD'], text=True).strip()
data = {
    '_meta': {
        'purpose': '大橘卡片 · UI 尺寸基线快照；由 bash scripts/verify.sh --update-baseline 生成',
        'generated_from': head,
        'generated_at': datetime.datetime.now().astimezone().isoformat(timespec='seconds'),
        'rule': '每条尺寸声明按文件内出现顺序逐条比对；改尺寸或新增 WXSS 后必须显式更新此快照并提交',
        'dim_props': ['font-size','border-radius','padding','margin','width','height',
                      'min-height','min-width','max-width','max-height','line-height','letter-spacing']
    },
    'files': snap
}
with open('scripts/ui-size-baseline.json', 'w', encoding='utf-8') as fp:
    json.dump(data, fp, ensure_ascii=False, indent=2)
    fp.write('\n')
print('  已写入 scripts/ui-size-baseline.json：%d 个 WXSS / %d 条尺寸声明'
      % (len(snap), sum(len(v) for v in snap.values())))
PY
  echo "  基线来源 commit: $(git rev-parse --short HEAD)"
  echo "  请 review git diff 后提交 —— 这一步等于把当前尺寸承认为新基线"
  echo "  接着跑 bash scripts/verify.sh 复核"
  exit 0
fi

echo "[1/8] JS 语法 node --check"
n=0; e=0
while IFS= read -r f; do
  n=$((n+1))
  if ! node --check "$f" >/dev/null 2>&1; then echo "    $f"; e=$((e+1)); fi
done < <(find life-cards -name '*.js' -type f | sort)
[ "$e" -eq 0 ] && ok "$n 个 JS 全部通过" || bad "$e/$n 个 JS 语法错误"

echo "[2/8] WXML 标签配平 + WXSS 括号配平"
if python3 - <<'PY'
import re, glob, sys
bad = []
for f in sorted(glob.glob('life-cards/pages/*/*.wxml')):
    s = re.sub(r'<!--[\s\S]*?-->', '', open(f, encoding='utf-8').read())
    for tag in ['view','block','swiper','swiper-item','scroll-view','text','image','button','input']:
        o = len(re.findall(r'<' + tag + r'(?=[\s>/])', s))
        sc = len(re.findall(r'<' + tag + r'\b[^>]*/>', s))
        c = len(re.findall(r'</' + tag + r'>', s))
        if o - sc != c:
            bad.append('%s: %s 开%d / 自闭%d / 闭%d' % (f, tag, o, sc, c))
for f in sorted(glob.glob('life-cards/**/*.wxss', recursive=True)):
    s = re.sub(r'/\*[\s\S]*?\*/', '', open(f, encoding='utf-8').read())
    if s.count('{') != s.count('}'):
        bad.append('%s: 花括号 %d / %d' % (f, s.count('{'), s.count('}')))
for x in bad: print('    ' + x)
sys.exit(1 if bad else 0)
PY
then ok "三页 WXML 配平、全部 WXSS 括号配平"; else bad "结构配平不通过"; fi

echo "[3/8] 尺寸体系守护（仓库内快照基线，逐条比对）+ 调色生效"
if python3 - <<'PY'
import re, glob, sys, os, json, difflib, colorsys
DIM = r'(font-size|border-radius|padding|margin|width|height|min-height|min-width|max-width|max-height|line-height|letter-spacing)\s*:\s*([^;]+);'
BASE = 'scripts/ui-size-baseline.json'
def clean(t): return re.sub(r'/\*[\s\S]*?\*/', '', t)
def dims(f):
    return ['%s: %s' % (p, v.strip()) for p, v in
            re.findall(DIM, clean(open(f, encoding='utf-8').read()))]
files = sorted(glob.glob('life-cards/**/*.wxss', recursive=True))
bad = []
if not os.path.exists(BASE):
    bad.append('尺寸: 快照不存在 → 跑 bash scripts/verify.sh --update-baseline 生成并提交')
    snap = {}
else:
    try:
        snap = json.load(open(BASE, encoding='utf-8'))['files']
    except Exception as e:
        snap = {}
        bad.append('尺寸: 快照读取失败 %s' % e)
    # 新增 / 删除的 WXSS 也要显式更新快照，不再像旧版那样静默跳过
    for f in files:
        if f not in snap:
            bad.append('尺寸: 新增 WXSS 未纳入基线 %s（确认后 --update-baseline）' % f)
    for f in sorted(snap):
        if f not in files:
            bad.append('尺寸: 基线里的 WXSS 已被删除 %s' % f)
        elif snap[f] != dims(f):
            old, cur = snap[f], dims(f)
            bad.append('尺寸: %s 变了（基线 %d 条 / 当前 %d 条）' % (f, len(old), len(cur)))
            diff = list(difflib.unified_diff(old, cur, fromfile='基线', tofile='当前', lineterm='', n=0))
            for line in diff[2:10]:
                print('    ' + line)
            if len(diff) > 10:
                print('    ... 另有 %d 行差异' % (len(diff) - 10))
wxss = clean('\n'.join(open(f, encoding='utf-8').read() for f in files))
STALE = ['#6B8099','#2E7CF6','#17B890','#5A6E86','#1F5FD0','#0E7A5F',
         '#F3F7FD','#F8FBFF','#D9E4F0','#ECF2F9','#E4EEFF','#E3F7F1']
for old in STALE:
    if old in wxss: bad.append('色板: 旧色值残留 ' + old)
# 不暖：app.wxss 的 page 色板，所有有彩色 token 的色相必须落在冷区 150~235
head = open('life-cards/app.wxss', encoding='utf-8').read().split('page {', 1)[1].split('}', 1)[0]
for name, hx in re.findall(r'(--[\w-]+):\s*(#[0-9A-Fa-f]{6})', head):
    r, g, b = (int(hx[i:i+2], 16)/255 for i in (1, 3, 5))
    H, S, V = colorsys.rgb_to_hsv(r, g, b)
    if S < 0.08: continue
    if not (150 <= H*360 <= 235):
        bad.append('色板: %s %s 色相 H=%d 落在暖区' % (name, hx, round(H*360)))
# 清新：平台背景色必须与 --bg 同步，避免下拉/导航区出现旧底色
try:
    conf = json.load(open('life-cards/app.json', encoding='utf-8'))['window']['backgroundColor']
    bg = re.search(r'--bg:\s*(#[0-9A-Fa-f]{6})', head).group(1)
    if conf.lower() != bg.lower():
        bad.append('色板: app.json backgroundColor=%s 与 --bg=%s 不一致' % (conf, bg))
except Exception as e:
    bad.append('色板: 同步检查失败 %s' % e)
for x in bad: print('    ' + x)
sys.exit(1 if bad else 0)
PY
then ok "尺寸与快照逐条一致、色板全冷区、平台背景已同步"; else bad "尺寸 / 色板检查不通过（尺寸需改请先 review，再跑 --update-baseline）"; fi

echo "[4/8] 图片引用完整性"
if python3 - <<'PY'
import re, glob, os, sys
refs = set()
for f in glob.glob('life-cards/**/*.wxml', recursive=True) + glob.glob('life-cards/**/*.js', recursive=True):
    refs |= set(re.findall(r'(/images/[A-Za-z0-9_.-]+\.(?:png|jpg|svg))',
                           open(f, encoding='utf-8').read()))
missing = sorted(r for r in refs if not os.path.exists('life-cards' + r))
for x in missing: print('    缺失 ' + x)
print('    共检查 %d 个图片引用' % len(refs))
sys.exit(1 if missing else 0)
PY
then ok "所有 /images/ 引用存在"; else bad "有图片引用缺失"; fi

echo "[5/8] 契约层文件未被改动"
if [ -z "$(git diff --name-only -- card-rules.md 留白-玩法与规律总结.md)" ]; then
  ok "card-rules.md / 留白-玩法与规律总结.md 零改动"
else
  bad "契约层文件被改动，需维护者确认"
fi

echo "[6/8] 文案禁词（已知历史残留列为 WARN，不阻断）"
python3 - <<'PY'
import re, glob
words = ['加油','坚持','会好起来的','振作','自律','高效','进度','目标']
paths = glob.glob('life-cards/pages/*/*.wxml') + glob.glob('life-cards/pages/*/*.js') + \
        ['life-cards/data/cards.js', 'life-cards/utils/almanac.js']
hits = []
for f in paths:
    for i, line in enumerate(open(f, encoding='utf-8'), 1):
        if line.lstrip().startswith('//') or line.lstrip().startswith('/*'): continue
        for w in words:
            if w in line: hits.append('%s:%d [%s] %s' % (f, i, w, line.strip()[:70]))
print('    命中 %d 处（历史残留，待清理）：' % len(hits))
for h in hits: print('      ' + h)
PY
[ "$(python3 - <<'PY'
import re, glob
words = ['加油','坚持','会好起来的','振作','自律','高效','进度','目标']
paths = glob.glob('life-cards/pages/*/*.wxml') + glob.glob('life-cards/pages/*/*.js') + ['life-cards/data/cards.js','life-cards/utils/almanac.js']
n=0
for f in paths:
    for line in open(f, encoding='utf-8'):
        if line.lstrip().startswith('//') or line.lstrip().startswith('/*'): continue
        if any(w in line for w in words): n+=1
print(n)
PY
)" -gt 0 ] && warn "禁词未清零，属既有契约待处理项" || ok "禁词零命中"

echo "[7/8] 包体积（微信主包 2MB 硬上限；单文件 >300KB 会被点名，先 review）"
if python3 - <<'PY2'
import os, sys, json
ROOT = 'life-cards'
LIMIT = 2048 * 1024
IGNORE = {'node_modules'}
try:
    cfg = json.load(open(os.path.join(ROOT, 'project.config.json'), encoding='utf-8'))
    for it in (cfg.get('packOptions') or {}).get('ignore') or []:
        if it.get('type') == 'folder':
            v = str(it.get('value', '')).strip()
            IGNORE.add(v[2:] if v.startswith('./') else v.rstrip('/'))
except Exception:
    pass
total = 0
heavy = []
for dirpath, dirnames, filenames in os.walk(ROOT):
    rel = os.path.relpath(dirpath, ROOT)
    if rel != '.' and (rel.split(os.sep)[0] in IGNORE or rel.split(os.sep)[0].startswith('.')):
        dirnames[:] = []
        continue
    for fn in filenames:
        path = os.path.join(dirpath, fn)
        sz = os.path.getsize(path)
        total += sz
        if sz > 300 * 1024: heavy.append((sz, os.path.relpath(path, ROOT)))
print('    源码包 %.0f KB / 上限 2048 KB（余量 %d KB，已排除 %s）'
      % (total / 1024, int(2048 - total / 1024), '/'.join(sorted(IGNORE))))
for sz, p in sorted(heavy, reverse=True):
    print('    %s %s = %.0f KB' % ('超出单文件阈值' if sz > 500 * 1024 else '偏大', p, sz / 1024))
sys.exit(1 if total > LIMIT else 0)
PY2
then ok "源码包体积在 2MB 上限内"; else bad "源码包超出 2MB（微信 preview/上传会直接报 source size exceed max limit）"; fi

echo "[8/8] 本轮 UI 改动文件清单（时间戳核对用，不作闸门）"
git diff HEAD --name-only -- life-cards | sed 's/^/    /'

echo
if [ "$FAIL" -eq 0 ]; then
  printf '\033[32m闸门通过\033[0m：硬检查项全过，WARN 项需人工确认。\n'
else
  printf '\033[31m闸门未通过\033[0m：请修掉上面的 FAIL 项。\n'
fi
exit "$FAIL"
