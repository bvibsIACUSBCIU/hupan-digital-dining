#!/usr/bin/env node
/* 首位老板 + 店长部署播种（Beta 2026-12-31 拍板：「部署时数据库直接播种老板与店长」）。
 *
 * 背景：新装库原有的「频道创建者认领老板」只能产生老板，产生不了首位店长。
 * 正式部署改为在跑完迁移后用本工具把老板与店长两人直接写入数据库，两人
 * review_state 均标 'approved'。权限口径为 v80（Beta 2026-12-31 再定版）：
 * 老板与店长完全同级、同为系统全部权限，有一个即可管理系统。
 *
 * 参数（命令行优先于环境变量，四个都必填，缺一即报错退出且不写任何数据）：
 *   --owner-id / OWNER_TG_ID       老板 Telegram 数字 ID
 *   --owner-name / OWNER_NAME      老板显示名
 *   --manager-id / MANAGER_TG_ID   店长 Telegram 数字 ID
 *   --manager-name / MANAGER_NAME  店长显示名
 * 真实 ID 是部署参数，因人而异，绝不写死进迁移或代码；示例值一律虚构。
 *
 * 模式：
 *   --db <sqlite 文件>   直接对本地 SQLite 库执行（本地开发/演练、Wrangler 本地 D1 状态）。
 *   --sql                只把等价 SQL 打印到 stdout，供远程 D1：
 *                        node tools/seed-initial-staff.mjs --sql > seed.sql
 *                        tools/wrangler d1 execute <db> --remote --file seed.sql
 *                        （远程执行前先按文件头注释的查询确认库中全权账号现状。）
 *
 * 幂等与安全：
 *   - 按 Telegram ID upsert，可重复执行，不产生重复行；
 *   - 重跑只更新角色/显示名/启用状态与 review_state，绝不覆盖已有员工的
 *     grants/revokes/scope/station 档案；
 *   - v80 起老板/店长同级全权、可并存多个：库中已有其他老板/店长不再构成拒绝
 *     理由（v78 的防双老板检查已废止）；唯一安全校验是「防零全权」——播种完成
 *     后库中必须至少有一个启用的全权账号（老板或店长），否则报错；
 *   - 全部参数校验在写入前完成，参数缺失/非法时不落半截数据。
 */
import {pathToFileURL} from 'node:url';

const TELEGRAM_ID=/^[1-9][0-9]{0,15}$/;
const clean=(x,max)=>typeof x==='string'?x.trim().slice(0,max):'';

export function parseSeedParams({argv=[],env={}}={}){
 const flags={};
 for(let i=0;i<argv.length;i++){
  const a=argv[i];
  if(a.startsWith('--')&&argv[i+1]!==undefined&&!String(argv[i+1]).startsWith('--'))flags[a.slice(2)]=argv[++i];
  else if(a.startsWith('--'))flags[a.slice(2)]=true;
 }
 const pick=(flag,envKey)=>clean(flags[flag]!==undefined&&flags[flag]!==true?String(flags[flag]):(env[envKey]??''),200);
 const p={
  ownerId:pick('owner-id','OWNER_TG_ID'),
  ownerName:clean(pick('owner-name','OWNER_NAME'),120),
  managerId:pick('manager-id','MANAGER_TG_ID'),
  managerName:clean(pick('manager-name','MANAGER_NAME'),120),
 };
 const missing=[];
 if(!p.ownerId)missing.push('OWNER_TG_ID（--owner-id）');
 if(!p.ownerName)missing.push('OWNER_NAME（--owner-name）');
 if(!p.managerId)missing.push('MANAGER_TG_ID（--manager-id）');
 if(!p.managerName)missing.push('MANAGER_NAME（--manager-name）');
 if(missing.length)throw new Error('播种参数缺失：'+missing.join('、')+'。未写入任何数据。');
 for(const [k,label] of [['ownerId','老板'],['managerId','店长']]){
  if(!TELEGRAM_ID.test(p[k])||!Number.isSafeInteger(Number(p[k])))
   throw new Error(label+' Telegram ID 非法（应为 1–16 位数字、不以 0 开头）：'+JSON.stringify(p[k])+'。未写入任何数据。');
 }
 if(p.ownerId===p.managerId)throw new Error('老板与店长不能是同一个 Telegram ID。未写入任何数据。');
 return p;
}

async function upsertMember(DB,{id,role,name,now}){
 const before=await DB.prepare('SELECT user_id FROM staff_members WHERE user_id=?').bind(id).first();
 await DB.prepare(`INSERT INTO staff_members(user_id,role,enabled,label,telegram_name,telegram_username,added_by,created_at,updated_at)
  VALUES (?,?,1,?,?,'','deployment-seed',?,?)
  ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,enabled=1,label=excluded.label,
  telegram_name=excluded.telegram_name,updated_at=excluded.updated_at`)
  .bind(id,role,name,name,now,now).run();
 /* 审核状态标 approved；grants/revokes/scope/station 一律保留原值（不覆盖已有档案）。 */
 await DB.prepare(`INSERT INTO staff_access_profiles(user_id,grants_json,revokes_json,scope_json,station,review_state,updated_at)
  VALUES (?,'[]','[]','{}','','approved',?)
  ON CONFLICT(user_id) DO UPDATE SET review_state='approved',updated_at=excluded.updated_at`)
  .bind(id,now).run();
 await DB.prepare('INSERT INTO staff_access_log(id,actor,action,target,created_at) VALUES (?,?,?,?,?)')
  .bind(crypto.randomUUID(),'deployment-seed',before?'seed_refresh':'seed_create',id+' '+role,now).run();
 return !before;
}

/* 对 D1 形态适配器（prepare/bind/run/first）执行播种。校验全部在写入前完成。 */
export async function seedInitialStaff(DB,params,{now=Date.now()}={}){
 if(!DB)throw new Error('缺少数据库连接。未写入任何数据。');
 const p=parseSeedParams({env:{
  OWNER_TG_ID:params?.ownerId??'',OWNER_NAME:params?.ownerName??'',
  MANAGER_TG_ID:params?.managerId??'',MANAGER_NAME:params?.managerName??''}});
 /* 运行时幂等补齐附加档案表（未跑 0026 的库也可播种；与 dist/server/staff.js 同义）。 */
 await DB.prepare(`CREATE TABLE IF NOT EXISTS staff_access_profiles (user_id TEXT PRIMARY KEY NOT NULL,
  grants_json TEXT NOT NULL DEFAULT '[]', scope_json TEXT NOT NULL DEFAULT '{}', station TEXT NOT NULL DEFAULT '',
  review_state TEXT NOT NULL DEFAULT 'legacy', updated_at INTEGER NOT NULL DEFAULT 0,
  revokes_json TEXT NOT NULL DEFAULT '[]')`).run();
 /* v80 防零全权校验（替代 v78 防双老板）：老板/店长同级全权、可并存，库中已有
    其他全权账号不拒绝；播种写入后复核——至少要有一个启用的全权账号在位，
    否则说明写入未生效，报错让部署者处理（两人均为 upsert 启用，正常恒满足）。 */
 const ownerCreated=await upsertMember(DB,{id:p.ownerId,role:'owner',name:p.ownerName,now});
 const managerCreated=await upsertMember(DB,{id:p.managerId,role:'manager',name:p.managerName,now});
 const full=await DB.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE enabled=1 AND role IN ('owner','manager')").first();
 if(!full||full.n<1)
  throw new Error('播种后库中没有任何启用的全权账号（老板/店长），系统会被锁死，请检查数据库状态。');
 return {owner:{user_id:p.ownerId,role:'owner',created:ownerCreated},
  manager:{user_id:p.managerId,role:'manager',created:managerCreated}};
}

const esc=s=>String(s).replace(/'/g,"''");
/* 等价 SQL（供远程 D1 用 wrangler 执行）。执行前可先确认全权账号现状：
   SELECT user_id,role FROM staff_members WHERE role IN ('owner','manager') AND enabled=1;
   v80 起老板/店长同级全权、可并存，已有其他全权账号不影响播种；
   执行后应至少有一个启用的全权账号（本文件写入两人，正常恒满足）。 */
export function seedSql(params,{now=Date.now()}={}){
 const p=parseSeedParams({env:{
  OWNER_TG_ID:params?.ownerId??'',OWNER_NAME:params?.ownerName??'',
  MANAGER_TG_ID:params?.managerId??'',MANAGER_NAME:params?.managerName??''}});
 const member=(id,role,name)=>`INSERT INTO staff_members(user_id,role,enabled,label,telegram_name,telegram_username,added_by,created_at,updated_at)
VALUES ('${esc(id)}','${role}',1,'${esc(name)}','${esc(name)}','','deployment-seed',${now},${now})
ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,enabled=1,label=excluded.label,telegram_name=excluded.telegram_name,updated_at=excluded.updated_at;`;
 const profile=id=>`INSERT INTO staff_access_profiles(user_id,grants_json,revokes_json,scope_json,station,review_state,updated_at)
VALUES ('${esc(id)}','[]','[]','{}','','approved',${now})
ON CONFLICT(user_id) DO UPDATE SET review_state='approved',updated_at=excluded.updated_at;`;
 return ['-- HU PAN 首位老板/店长播种（tools/seed-initial-staff.mjs --sql 生成，可重复执行）',
  '-- 全权账号现状可先查：SELECT user_id,role FROM staff_members WHERE role IN (\'owner\',\'manager\') AND enabled=1;（v80 同级全权、可并存，已有不影响播种）',
  member(p.ownerId,'owner',p.ownerName),profile(p.ownerId),
  member(p.managerId,'manager',p.managerName),profile(p.managerId),''].join('\n');
}

async function main(){
 const argv=process.argv.slice(2);
 let params;
 try{params=parseSeedParams({argv,env:process.env})}catch(err){
  console.error('错误：'+err.message);
  console.error('用法：OWNER_TG_ID=… OWNER_NAME=… MANAGER_TG_ID=… MANAGER_NAME=… node tools/seed-initial-staff.mjs --db <sqlite 文件>');
  console.error('或加 --sql 只打印 SQL（供 wrangler d1 execute --remote --file）。');
  process.exit(2);
 }
 if(argv.includes('--sql')){process.stdout.write(seedSql(params));return}
 const dbPath=argv[argv.indexOf('--db')+1];
 if(!argv.includes('--db')||!dbPath||String(dbPath).startsWith('--')){
  console.error('错误：请用 --db <sqlite 文件> 指定目标数据库，或用 --sql 打印 SQL。未写入任何数据。');
  process.exit(2);
 }
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(dbPath);
 const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},
  async first(){return db.prepare(sql).get(...args)??null},
  async all(){return{results:db.prepare(sql).all(...args)}},
  async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
 try{
  const r=await seedInitialStaff(DB,params);
  console.log('播种完成：老板 user_id='+r.owner.user_id+'（'+(r.owner.created?'新建':'已存在，已刷新')+
   '）；店长 user_id='+r.manager.user_id+'（'+(r.manager.created?'新建':'已存在，已刷新')+'）。两人 review_state=approved。');
 }catch(err){
  console.error('错误：'+err.message);
  process.exit(1);
 }finally{db.close()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
