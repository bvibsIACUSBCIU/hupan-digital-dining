/* v89 顾客端三项修复回归（Beta 2026-12-31 21:39 拍板，附 iPhone 实拍）：
   1) 首页整体移除「湖畔招牌」四菜区块，首页其余区块/跳转与菜单页不受影响；
   2) 底部导航偶发不显示——根因：链接只在 render() 尾部由 drawNav 注入且被
      语言门闩把关，任一页面模板抛错即整场空导航（#main-nav:empty{display:none}）；
      另平台识别只读 hash 参数，query 启动时先落入错误布局模式。修复：render
      开头先画导航、空导航必重建、mountApp 启动即画、平台识别兼读 query；
   3) 键盘遮挡输入框——syncKeyboardViewport 以 visualViewport + Telegram
      viewportChanged 双信号跟踪真实可见高度：键盘弹起时收起底部控件
      (body.kb-open)、Apple 网格高收缩到可见高、聚焦输入框滚入可见区；
      键盘收起后 class 与变量全部清除，不留残留。 */
import {readFileSync} from 'node:fs';
import assert from 'node:assert';
const gallery=readFileSync('dist/client/gallery.js','utf8');
const app=readFileSync('dist/client/app.js','utf8');
const diningCss=readFileSync('dist/client/dining.css','utf8');
const index=readFileSync('dist/client/index.html','utf8');

/* 1) 招牌区块整体移除，首页其余结构与菜单入口在位 */
assert(!gallery.includes('homeSignature'),'gallery.js must not keep homeSignature()');
assert(!gallery.includes('home-signature'),'home template must not render the signature section');
assert(!app.includes('#home-signature'),'app.js must not refresh a removed #home-signature node');
const home=gallery.slice(gallery.indexOf('function home()'),gallery.indexOf('function journalPage'));
assert(home.includes('service-links')&&home.includes('ai-entry')&&home.includes('home-visit')&&home.includes('home-channel'),'home keeps status/services/Qingci/visit/channel blocks');
assert(home.includes('data-menu-entry'),'home keeps its menu entry links');

/* 2) 导航注入不再系于 render 尾部与单一门闩 */
assert(app.includes("bar.lang!==S.lang||!bar.children.length"),'drawNav rebuilds whenever the bar is empty');
const renderStart=app.indexOf('function render(){');
const firstDraw=app.indexOf('drawNav(page)',renderStart);
const headerMarkup=app.indexOf("setMarkup(header",renderStart);
assert(firstDraw>renderStart&&headerMarkup>firstDraw,'render() draws the tab bar before page templates run');
assert(app.includes('drawNav(S.page)'),'mountApp draws the tab bar at boot');
assert(app.includes("new URLSearchParams(location.search).get('tgWebAppPlatform')"),'platform detection also reads query launch params');

/* 3) 键盘状态管理：双信号、收起控件、收缩可见高、聚焦可见、收起后清除 */
for(const token of ['function syncKeyboardViewport','viewportChanged','scrollIntoView',"addEventListener('focusin'","addEventListener('focusout'"])
 assert(app.includes(token),'app.js missing keyboard sync token: '+token);
assert(app.includes("classList.toggle('kb-open',open)"),'keyboard state toggles body.kb-open');
assert(app.includes("setProperty('--hp-visible-height'")&&app.includes("removeProperty('--hp-visible-height')"),'visible height var is set while open and removed when closed');
assert(diningCss.includes('body.kb-open #app-controls{display:none}'),'kb-open hides the bottom controls');

/* 资源钉 = 95（v95 轮随全仓钉号前进；本文件其余断言仍为 v89 三项修复的回归） */
assert(index.includes('data-release="106"')&&index.includes('/v106/app.js?v=106')&&index.includes('/v106/dining.js?v=106'),'index pins v99');

console.log('v89 customer 3-fixes: PASS');
