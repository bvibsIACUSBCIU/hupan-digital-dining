/* v96 绑桌回归调查与解析契约锁定。
   背景：v95 独立验收报告称 dev 上 T3 真实桌码在绑桌弹层与菜单内联卡两条
   路径均被「未识别桌码」拒绝，疑似 v95 P3 改动破坏共用解析（候选①）或
   v91/v92 座位图导入覆盖 dining_tables.code（候选②）。调查结论（证据见
   HANDOVER v96 条目）：
   - 候选②证伪：importSeating 对既有桌的 UPDATE 只写布局/容量字段、从不
     写 code（本文件静态锁定此不变量）；且拆分前备份中 75 桌的桌码在 dev
     顾客查桌 API 上逐桌仍全部解析到本桌。
   - 候选①证伪：parseTableCodeInput 与绑桌流程在 v94(4893bb9)→v95(3ef5ecd)
     间逐字未变；真实桌码（备份原值）在 v95 解析器下五种真实形态全部通过、
     线上 API 返回 200。
   - 验收截图中粘贴串尾部呈 33 位十六进制形态（真码为 32 位），与解析失败
     的表现一致：验收输入在转抄/复制环节被污染，多出一位字符。本测试把
     「真实形态必须可绑、近似串（31/33 位、含非十六进制字符）必须拒绝」
     写成契约，防止以后再把输入污染误判为产品回归，也防止为迁就坏输入
     而放宽桌码校验（桌码是能力凭证，近似匹配等于猜码）。 */
import assert from 'node:assert';
import fs from 'node:fs';

const dining = fs.readFileSync('dist/client/dining.js', 'utf8');
const tables = fs.readFileSync('dist/server/tables.js', 'utf8');

/* ---------- 客户端解析器：提取真实函数求值（不用真实桌码，用同形态合成码） ---------- */
const fnSrc = dining.match(/function parseTableCodeInput\(raw\)\{[\s\S]*?\n\}/)?.[0];
assert.ok(fnSrc, 'dining.js 应包含 parseTableCodeInput');
const parseTableCodeInput = new Function(fnSrc + '; return parseTableCodeInput;')();

const CODE = '0123456789abcdef0123456789abcdef'; // 合成 32 位十六进制，与 newCode() 同形态
const positives = {
  '裸码': CODE,
  '裸码大写（应归一化为小写）': CODE.toUpperCase(),
  't_ 令牌': 't_' + CODE,
  '站点链接 ?table=': 'https://hupandev.getlantis.ai/?table=' + CODE,
  '站点链接带额外参数': 'https://hupandev.getlantis.ai/?table=' + CODE + '&from=tg',
  'Telegram startapp 链接': 'https://t.me/hupanoffical2bot?startapp=t_' + CODE,
  'URL 编码后的链接': encodeURIComponent('https://hupandev.getlantis.ai/?table=' + CODE),
  '首尾空白': '  ' + CODE + ' ',
};
for (const [name, input] of Object.entries(positives)) {
  assert.equal(parseTableCodeInput(input), CODE, `真实形态应可解析：${name}`);
}

const negatives = {
  '桌号 T3': 'T3',
  '纯数字桌号': '3',
  '31 位（少一位）': CODE.slice(0, 31),
  '33 位（多一位，验收污染形态）': CODE.slice(0, 21) + 'a' + CODE.slice(21),
  '含非十六进制字符': CODE.slice(0, 10) + 'g' + CODE.slice(11),
  '空串': '',
  '普通文字': 'WRONGCODE999',
  '链接中 31 位': 'https://hupandev.getlantis.ai/?table=' + CODE.slice(0, 31),
  't_ 令牌 33 位': 't_' + CODE.slice(0, 21) + 'a' + CODE.slice(21),
};
for (const [name, input] of Object.entries(negatives)) {
  assert.equal(parseTableCodeInput(input), null, `无效形态必须拒绝：${name}`);
}

/* ---------- 绑桌两段错误口径仍分开（解析失败 vs 查桌失败） ---------- */
assert.ok(dining.includes("if(!code){"), '解析失败应走未识别分支');
assert.ok(dining.includes('Table code not recognised.'), '未识别文案应在位');
assert.ok(dining.includes('That table code is invalid, expired, or unreachable.'), '查桌失败文案应在位');

/* ---------- 服务端不变量：座位图导入永不改既有桌的 code ---------- */
const importFn = tables.slice(tables.indexOf('async function importSeating'), tables.indexOf('function policyInsert'));
assert.ok(importFn.length > 0, '应能定位 importSeating');
const updateStmt = importFn.match(/UPDATE dining_tables SET ([\s\S]+?)WHERE id=\?/)?.[1] || '';
assert.ok(updateStmt, '导入应包含既有桌 UPDATE');
assert.ok(!/\bcode\b/.test(updateStmt), '导入 UPDATE 不得包含 code 列（候选②不变量）');
assert.ok(/INSERT INTO dining_tables\(id,area,capacity,enabled,code,/.test(importFn), '新建桌才生成 code');
/* 查桌口径：顾客查桌与自动开桌都按 code 精确匹配且要求 enabled=1。 */
assert.ok(tables.includes("WHERE enabled=1 AND code=?"), '顾客查桌应按 code 精确匹配启用桌');
assert.ok(tables.includes("WHERE code=? AND enabled=1"), '自动开桌应按 code 精确匹配启用桌');

console.log('v96 table-code bind contract: ok');
