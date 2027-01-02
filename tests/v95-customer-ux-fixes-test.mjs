/* v95 顾客端问题打包回归（Beta 2027-01-01 拍板：VM 专项测试 P1/P3/P4/P6 一轮修掉）。
   来源：~/workspace/hupan-new-pack/evidence/vm-customer-ux-v94/NOTES.md。
   P1 青瓷冷开偶发登录墙（会话恢复竞态）；P3 绑桌弹层无常驻错误反馈；
   P4 冷开落点不一致；P6 视觉小瑕疵组五条。 */
import assert from 'node:assert';
import fs from 'node:fs';

const app = fs.readFileSync('dist/client/app.js', 'utf8');
const dining = fs.readFileSync('dist/client/dining.js', 'utf8');
const qing = fs.readFileSync('dist/client/qing.js', 'utf8');
const css = fs.readFileSync('dist/client/dining.css', 'utf8');
const index = fs.readFileSync('dist/client/index.html', 'utf8');

/* ---------- P1：登录墙只在令牌确已失效时出现 ---------- */
// 青瓷视图：身份未定案时先品牌转圈，登录墙在其后。
const gateAt = qing.indexOf('!S.user&&!identityReady');
const wallAt = qing.indexOf('id="qsignin"');
assert.ok(gateAt >= 0, 'qing.js ai() 应有 identityReady 门控');
assert.ok(wallAt > gateAt, '登录墙应在 identityReady 门控之后渲染');
assert.ok(qing.slice(gateAt, wallAt).includes('hp-spinner'), '身份恢复中应显示品牌转圈');
// 身份解析：首次失败自动重试一次，重试期间 identityReady 保持 false。
assert.ok(app.includes('let identityAutoRetried=false'), '应有自动重试一次性标记');
assert.ok(app.includes('!identityAutoRetried&&(telegramEntry||initData)'), '自动重试应只在 TG 入口/initData 在场时触发');
assert.ok(app.includes('setTimeout(()=>{if(!S.user)retryTelegramSignIn()},1200)'), '首次失败应延时自动重试一次');
assert.ok(app.includes('if(identityRetryInFlight||S.user)return;') && app.includes('identityRetryInFlight=true;'), '自动重试不得被旧 identityReady 守卫挡回（防重入标志独立）');
assert.ok(!app.includes('if(!identityReady||S.user)return;'), '旧守卫会让 identityReady=false 的自动重试永不执行');
const resolveBody = app.slice(app.indexOf('async function resolveIdentity'), app.indexOf('async function retryTelegramSignIn'));
assert.ok(resolveBody.indexOf('identityAutoRetried=true') > resolveBody.indexOf('identityReady=true'), '自动重试应在首次定案之后安排（且只安排一次）');

/* ---------- P3：绑桌弹层常驻内联错误行 ---------- */
assert.ok(dining.includes("let bindError=''"), '应有绑桌错误状态');
assert.ok(dining.includes('class="bind-error" role="alert"'), '弹层应渲染内联错误行');
assert.equal((dining.match(/setBindError\(message\);/g) || []).length, 2, '未识别与无效/失效两类错误都应写入内联错误行');
assert.ok(dining.includes("querySelector('[data-bind-submit]').addEventListener"), '弹层绑定按钮应直连监听');
assert.ok(!dining.includes("btn(T('Bind table','绑定桌台'),'bindTable')"), '弹层旧 data-action 死按钮应移除（弹层在 #app 之外，委托点不响）');
assert.ok(dining.includes("if(bindError){bindError='';sheet.querySelector('.bind-error')?.remove()}"), '错误应保留到下一次输入');
assert.ok(css.includes('.bind-error{'), '应有内联错误行样式');

/* ---------- P4：冷开落点确定化 ---------- */
assert.ok(app.includes("sessionStorage.getItem('hp3-booted')"), '冷开判定应使用 hp3-booted 会话标记');
assert.ok(app.includes("(coldBoot?null:pageFromPath())||params.get('view')"), '冷开不按路径落点，会话内重载才按路径');
assert.ok(app.includes("if(coldBoot&&pageFromPath())try{history.replaceState(pageState(),'',pageUrl('home'))}catch{}"), '冷开无意图停在子路径时应把 URL 归一化回首页');
assert.ok(app.includes("go(dest,{replace:!!pageFromPath()})"), '有意图落点仍走原 replace 口径');

/* ---------- P6①：首页模式 chip 排版 ---------- */
assert.ok(css.includes('.service-links{display:grid;grid-template-columns:repeat(6,1fr)'), '首页服务入口应改 6 列网格');
assert.ok(css.includes('.service-links .btn:nth-child(4)'), '第二行两个入口应各占 3 列');

/* ---------- P6②：费用明细行分隔 ---------- */
assert.ok((css.match(/\.summary-row\{display:flex;justify-content:space-between/g) || []).length >= 2, '.summary-row flex 规则应提为全局（不再只在桌面媒体查询里）');

/* ---------- P6③：配送日期本地化显示 ---------- */
assert.ok(dining.includes('const fmtDateDisplay='), '应有格式化日期函数');
assert.ok(dining.includes('data-date-display'), '日期字段下应有常驻格式化日期行');
assert.ok(dining.includes('lang="${S.lang==='), '原生 date 控件应带 lang 提示');
assert.ok(dining.includes("if(order&&field.name==='date')"), '日期变化应同步刷新格式化行');
{
  const start = dining.indexOf('const fmtDateDisplay=');
  const fnSrc = dining.slice(start, dining.indexOf('\n};', start) + 3);
  const make = lang => new Function('S', fnSrc + ';return fmtDateDisplay')({ lang });
  assert.equal(make('zh')('2026-12-31'), '2026年12月31日', '中文日期应为「2026年12月31日」');
  assert.equal(make('en')('2026-12-31'), '31 Dec 2026', '英文日期应为「31 Dec 2026」');
  assert.equal(make('zh')(''), '', '空值不显示');
}

/* ---------- P6④：顾客订单号短码 ---------- */
assert.ok(app.includes('const shortOrderId='), '应有订单短码函数');
{
  const line = app.match(/const shortOrderId=[^\n]+/)[0];
  const shortOrderId = eval(line.replace('const shortOrderId=', ''));
  assert.equal(shortOrderId('HP-0F81BE17-51AB-4ED5-85D5-2825D61D6D24'), 'HP-0F81BE17', '长订单号应显示短码 HP-XXXXXXXX');
  assert.equal(shortOrderId('booking-123'), 'booking-123', '非 HP 号原样回落');
}
assert.ok(dining.includes('shortOrderId(o.id)'), '订单卡应显示短码');
assert.ok(dining.includes("T('Full order no. ','完整订单号 ')"), '订单详情应保留完整号小字');
assert.ok(app.includes('shortOrderId(o.id)'), '「我的」进行中面板也应显示短码');

/* ---------- P6⑤：详情页绑桌卡收成一行条 ---------- */
assert.ok(dining.includes('function tableInfoCompact()'), '应有一行绑桌条函数');
const foodStart = dining.indexOf('function foodPage(');
const foodBody = dining.slice(foodStart, dining.indexOf('\n}', foodStart));
assert.ok(foodBody.includes('tableInfoCompact()'), '详情页应使用一行绑桌条');
assert.ok(!foodBody.includes('+tableInfo()+'), '详情页不应再整卡渲染 tableInfo');

/* ---------- 资源钉 = 95 ---------- */
assert.ok(index.includes('data-release="104"') && index.includes('/v104/app.js?v=104') && index.includes('/v104/dining.js?v=104'), 'index pins v99');

console.log('PASS v95: P1 login wall gated on settled identity + one auto-retry; P3 bind sheet inline errors (and dead submit button wired); P4 deterministic cold-boot landing; P6 chips grid / totals rows / localized date / short order codes / compact detail bind strip; pins 97.');
