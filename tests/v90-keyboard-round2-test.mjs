/* v91 键盘遮挡第二轮（Beta iPhone 真机判定 v89 不通过：键盘弹起时底部导航
   仍浮在键盘上方、打字看不到输入框）：
   v89 根因——syncKeyboardViewport 的开合判定依赖
   stableViewportHeight()-visibleViewportHeight()>80，而 visibleViewportHeight
   先读 window.visualViewport；iOS Telegram 的 WKWebView 里软件键盘不收缩
   visualViewport（也不动 innerHeight），Telegram 指标只在 visualViewport
   缺失时才作回退、永不轮到，于是差值恒≈0、body.kb-open 从未生效。
   v91 改为多重冗余信号，任一成立即算键盘打开：
   1) visibleViewportHeight 先读 Telegram 原生 WebApp.viewportHeight
      （随键盘升降），viewportChanged 复跑同步；稳定态回到全高时清掉
      聚焦保持（键盘被划掉收起也能恢复导航）；
   2) 硬规则：任意可编辑字段 focusin 即置 kbFocusHeld 并立刻加 kb-open
      隐藏导航本体，不查任何高度阈值；focusout 到非字段才清除；
   3) 打开时 --hp-visible-height 写入 Telegram 可见高度（px），telegram-apple
      网格（根容器）高度由此驱动，聚焦字段再 scrollIntoView（含 +320ms
      居中第二程）。
   CSS 侧：kb-open 除隐藏 #app-controls 外，点名隐藏导航本体 #main-nav，
   订位吸底提交条在 kb-open 时落到可见底边。 */
import {readFileSync} from 'node:fs';
import assert from 'node:assert';
const app=readFileSync('dist/client/app.js','utf8');
const diningCss=readFileSync('dist/client/dining.css','utf8');
const index=readFileSync('dist/client/index.html','utf8');

/* 1) 可见高度先读 Telegram 原生指标，visualViewport 只作其后回退 */
const vvh=app.slice(app.indexOf('function visibleViewportHeight()'),app.indexOf('function stableViewportHeight()'));
assert(vvh.indexOf('Telegram?.WebApp?.viewportHeight')>-1&&vvh.indexOf('Telegram?.WebApp?.viewportHeight')<vvh.indexOf('const vv=window.visualViewport'),'visibleViewportHeight must read Telegram viewportHeight before visualViewport');
assert(app.includes('function keyboardShrunk()'),'shared shrink predicate exists');

/* 2) 硬规则：focusin 置位、开合判定不被高度阈值单独把关 */
assert(app.includes('if(editableField(event.target))kbFocusHeld=true'),'focusin on an editable field raises the focus hold');
assert(app.includes('const open=!!field&&(kbFocusHeld||shrunk)'),'kb-open engages on focus hold OR shrink, never on shrink alone');
assert(app.includes('if(!focusedField())kbFocusHeld=false'),'focus hold clears only once no editable field is focused');
assert(app.includes('isStateStable&&!keyboardShrunk()')&&app.includes('kbFocusHeld=false;syncKeyboardViewport()'),'a stable full-height viewportChanged report clears the hold (dismissed keyboard restores the bar)');

/* 3) Telegram 视口高度驱动根容器：--hp-visible-height 写入可见高度（px） */
assert(app.includes("setProperty('--hp-visible-height',Math.floor(visibleViewportHeight())+'px')"),'visible height var mirrors the Telegram visible height in px');
assert(diningCss.includes('min(100dvh,var(--tg-viewport-stable-height,100dvh),var(--hp-visible-height,100dvh))'),'telegram-apple root height is driven by the Telegram viewport vars');
assert(app.includes("revealFocusedField('center')"),'post-animation centred reveal pass exists');

/* 4) CSS：kb-open 点名隐藏导航本体，订位提交条落底 */
assert(diningCss.includes('body.kb-open #main-nav{display:none}'),'kb-open hides the nav element itself');
assert(diningCss.includes('body.kb-open #app-controls{display:none}'),'kb-open still hides the bottom controls wrapper');
assert(diningCss.includes('body.kb-open .res-submit-bar{bottom:12px}'),'reservation submit bar drops to the visible bottom edge while typing');

/* 5) v89 其余成果不倒退：招牌区块仍移除、导航先行绘制仍在 */
assert(!app.includes('#home-signature'),'signature section stays removed');
assert(app.includes('drawNav(S.page)'),'nav still drawn at boot');

/* 资源钉 = 90 */
assert(index.includes('data-release="100"')&&index.includes('/v100/app.js?v=100'),'index pins v99');

console.log('v91 keyboard round-2: PASS');
