/* v105 三缺陷修复契约（2027-01-02 全流程模拟实测，Beta 批准修）：
   缺陷1 扫码链接绑桌不稳定——诊断定案：入口只认 ?table= 与 TG startapp
   t_ 令牌，短链 /?t=<32位桌码> 从未被解析，?t= 打开时 tableCode 恒为
   null（与登录状态无关，非登录跳转丢参）。修法：入口认 ?t= 并归一化为
   ?table= 写回地址栏；另加入口桌码 sessionStorage 暂存，覆盖同会话全页
   跳转丢参，离桌/结束/查无时清除、冷开不恢复。
   缺陷2 绑桌弹窗粘贴 ?t= 完整链接被拒——parseTableCodeInput 此前只有
   ?table= / t_ / 裸码三条规则，与弹层文案「粘贴桌码链接」矛盾。本文件
   提取真实解析器求值，锁定两种链接形态都可绑、桌号仍拒绝。
   缺陷3 员工端无可见退出入口——共用外壳 role-nav 统一注入「退出登录」
   （侧栏+移动端更多面板），staff-login 有会话时不再自动跳回后台，改为
   明示当前账号 + 进入后台/退出当前账号。本文件锁定接线与服务端撤销。 */
import assert from 'node:assert';
import fs from 'node:fs';

const dining = fs.readFileSync('dist/client/dining.js', 'utf8');
const roleNav = fs.readFileSync('dist/client/role-nav.js', 'utf8');
const adminCss = fs.readFileSync('dist/client/admin.css', 'utf8');
const staffLogin = fs.readFileSync('dist/client/staff-login.js', 'utf8');
const staffServer = fs.readFileSync('dist/server/staff.js', 'utf8');

/* ---------- 缺陷2：解析器真实求值（合成码，同 v96 口径） ---------- */
const fnSrc = dining.match(/function parseTableCodeInput\(raw\)\{[\s\S]*?\n\}/)?.[0];
assert.ok(fnSrc, 'dining.js 应包含 parseTableCodeInput');
const parseTableCodeInput = new Function(fnSrc + '; return parseTableCodeInput;')();
const CODE = '0123456789abcdef0123456789abcdef';
const positives = {
  '短链 ?t=': 'https://hupandev.getlantis.ai/?t=' + CODE,
  '短链 ?t= 带额外参数': 'https://hupandev.getlantis.ai/?t=' + CODE + '&from=qr',
  '短链 ?t= URL 编码': encodeURIComponent('https://hupandev.getlantis.ai/?t=' + CODE),
  '长链 ?table=': 'https://hupandev.getlantis.ai/?table=' + CODE,
  '裸码': CODE,
  't_ 令牌': 't_' + CODE,
  'Telegram startapp 链接': 'https://t.me/hupanoffical2bot?startapp=t_' + CODE,
};
for (const [name, input] of Object.entries(positives)) {
  assert.equal(parseTableCodeInput(input), CODE, `应可解析绑桌：${name}`);
}
const negatives = {
  '桌号 T11': 'T11',
  '短链桌号 ?t=T11': 'https://hupandev.getlantis.ai/?t=T11',
  '短链 31 位': 'https://hupandev.getlantis.ai/?t=' + CODE.slice(0, 31),
  '短链 33 位': 'https://hupandev.getlantis.ai/?t=' + CODE.slice(0, 21) + 'a' + CODE.slice(21),
  '短链含非十六进制': 'https://hupandev.getlantis.ai/?t=' + CODE.slice(0, 10) + 'g' + CODE.slice(11),
  '长链 31 位': 'https://hupandev.getlantis.ai/?table=' + CODE.slice(0, 31),
};
for (const [name, input] of Object.entries(negatives)) {
  assert.equal(parseTableCodeInput(input), null, `必须拒绝：${name}`);
}

/* ---------- 缺陷1：入口解析 ?t= 并归一化 + 暂存兜底接线 ---------- */
const boot = dining.slice(0, dining.indexOf('let bindTableDraft'));
assert.ok(boot.includes("get('t')"), '入口应读取短链参数 t');
assert.ok(boot.includes("url.searchParams.delete('t')") && boot.includes("url.searchParams.set('table',tableCode)"),
  '命中短链应归一化为 ?table= 写回地址栏');
assert.ok(boot.indexOf("get('t')") < boot.indexOf('tgWebAppStartParam'),
  '短链解析应在 TG start 参数回退之前');
assert.ok(dining.includes("const ENTRY_TABLE_KEY='hp-entry-table'"), '应有入口桌码暂存键');
assert.ok(dining.includes("sessionStorage.getItem('hp3-booted')"), '暂存恢复应以非冷开（同会话后续装载）为条件');
assert.ok(dining.includes('Date.now()-saved.at<2*3600000'), '暂存应有 2 小时过期');
const fnBody = name => dining.slice(dining.indexOf('function ' + name), dining.indexOf('\n}', dining.indexOf('function ' + name)));
assert.ok(fnBody('switchService').includes('clearEntryTable()'), '离桌应清除暂存');
assert.ok(fnBody('endTable').includes('clearEntryTable()'), '本桌结束应清除暂存');
assert.ok(fnBody('bindTable').includes('clearEntryTable()'), '桌码查无应清除暂存');
assert.ok(fnBody('bindTable').includes('stashEntryTable(code)'), '绑桌成功应同步暂存');

/* ---------- 缺陷3：外壳退出入口 + 登录页不弹回 ---------- */
assert.ok(roleNav.includes('hp-shell-logout'), '外壳应注入退出登录按钮');
assert.ok((roleNav.match(/textContent='退出登录'/g) || []).length >= 2, '侧栏与移动端面板各一个退出钮');
assert.ok(roleNav.includes("fetch('/api/staff/logout',{method:'POST'})"), '退出应调服务端撤销会话');
assert.ok(roleNav.includes("location.replace('/staff-login')"), '退出后应回员工登录页');
assert.ok(roleNav.includes('nav.append(navLogout)') && roleNav.includes('sheet.append(sheetLogout)'),
  '退出钮应同时进入侧栏与更多面板');
assert.ok(adminCss.includes('.hp-shell-nav button.hp-shell-link') && adminCss.includes('.hp-shell-sheet button.hp-shell-link'),
  'admin.css 应有按钮版外壳链接样式');
for (const page of ['tables', 'settlement', 'finance', 'audit', 'reservations', 'launch', 'operations', 'marketing', 'staff']) {
  const html = fs.readFileSync(`dist/client/${page}.html`, 'utf8');
  assert.ok(html.includes('/role-nav.js?v=105'), `${page}.html 应加载共用外壳（退出钮覆盖）`);
}
assert.ok(!staffLogin.includes('if(x?.staff)route(x)'), '登录页不得再在有会话时自动跳回后台');
assert.ok(staffLogin.includes('showSessionPanel') && staffLogin.includes('sessionEnter') && staffLogin.includes('sessionLogout'),
  '登录页应有当前账号面板与进入/退出两个动作');
assert.ok(staffLogin.includes("fetch('/api/staff/logout',{method:'POST'})"), '登录页退出当前账号应调服务端撤销');
assert.ok(staffLogin.includes("$('sessionEnter').onclick=()=>route(x)"), '进入后台仍走 route()（深链口径不变）');
const logoutBranch = staffServer.slice(staffServer.indexOf("p==='/api/staff/logout'"), staffServer.indexOf("p==='/api/staff/logout'") + 600);
assert.ok(logoutBranch.includes('DELETE FROM staff_sessions'), '服务端退出应撤销 staff_sessions 行');
assert.ok(logoutBranch.includes("sessionCookie('',0)"), '服务端退出应清会话 Cookie');

console.log('v105 bind/logout tests passed');
