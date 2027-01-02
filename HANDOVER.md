# HU PAN 湖畔 · V22 接手指南与开发启动报告

> 审计/交接日期：2026-12-26（Asia/Hong_Kong）  
> 对象：`hupan-digital-dining`，commit `0a98760`（Release HU PAN V22 public source）  
> 方式：逐行阅读仓库、本地复现测试与 Wrangler、只读探测线上站点、对认证逻辑做合成验证。**未修改生产数据，未改源码，未使用生产密钥。**  
> 深挖证据：[后端/安全审计](docs/audit/backend-security.md) · [前端/产品审计](docs/audit/frontend-product.md) · [数据/部署/测试审计](docs/audit/data-deployment.md)

---

## 本次 AI 维护更新

### 2027-01-02 v106 安全加固（资源钉 105→106；仅 dev 线，待独立验收，未合 main）

来源：Beta 令做系统安全与防攻击现状分析+优化。完整报告：`~/workspace/hupan-security/SECURITY-REPORT-2027-01-02.md`（含发现清单、Cloudflare 区只读核查、生产待批准清单）。本版只落 dev 的代码层加固，生产与 Cloudflare 区设置未动。

**盘点结论（既有防线，复核属实）**：D1 查询全参数化（插值仅内部常量）；无 CORS 头；webhook 校验 Telegram secret（恒定时间比较）；initData/widget 验签+300 秒时效；登录码 12 位/3 分钟/单次消费/兑换限流；会话令牌 256 位随机、只存哈希、可撤销；Cookie 全 HttpOnly+Secure+SameSite=Lax；密码 PBKDF2 100k 加盐、登录不区分账号不存在/密码错；CSP+nosniff 等安全头已由 `platform.secure()` 下发；青瓷 AI 有每人 20 次/日与全局 150 次/日硬顶；知识库上传限员工权限+8MB+扩展名白名单+隐私筛查；错误响应统一错误码不泄堆栈；仓库当前树与全部 177 个提交未检出 bot token 形态明文。

**本版修复（6 项）**：
1. **明文 HTTP 仍在提供服务（中）**：实测 dev/prod `http://` 均返回 200 无跳转；区设置 Always Use HTTPS=off、HSTS 未启用、最低 TLS 1.0。代码兜底：`index.js` handler 入口对 `http:` 请求一律 308 跳 https（保留路径/查询/方法）；`platform.secure()` 全响应加 `Strict-Transport-Security: max-age=31536000; includeSubDomains`。区级设置（Always Use HTTPS、TLS≥1.2、边缘 HSTS、Bot Fight Mode、限流规则）列生产待批准清单。
2. **网页登录无按账号节流（中）**：此前只有同 IP 100 次/分钟粗限，换 IP 可无限爆破单个账号。`web-accounts.js` 登录新增按用户名失败计数（`platform.js` 新增 `recentCount/noteCount/clearCount`，复用 rate_limits 表）：10 分钟失败 15 次 → 该用户名 429（含正确密码），成功清零；不存在的用户名同口径计数，响应不变。阈值理由：真人输错 15 次极罕见；爆破被压到 ≤90 次/小时/账号（员工另有 Telegram 登录路径不受此锁影响）。
3. **注册默认开放的结构性风险（中，合并门）**：`registrationOpen()` 改为「DB 显式布尔优先，否则回落部署变量 `WEB_REGISTRATION_OPEN`」；dev `wrangler.json` 设 `'1'` 保持开放（dev 库已显式存 true，双保险），生产 wrangler 无此变量 → 合并后默认关闭。D1 只读实测：dev 库字段=true、prod 库无此字段，与预期一致。旧测试 env 相应补变量（web-accounts/v103/v98 三个测试文件）。
4. **注册刷号慢速通道**：在 30 次/分钟/IP 粗限之外，注册新增同 IP 20 次/小时上限（`web_register_hour` 桶）→ 429。正常注册测试个位数/小时不受影响。
5. **超大请求体无预检**：`index.js` 对 POST `/api/*`（知识库上传路径豁免，其自有 8MB 校验）按 Content-Length 预检 >256KB → 413，在解析与 DB 工作之前。无 Content-Length 的请求仍靠各 handler 字段上限兜底（残余风险见报告）。
6. **密码策略**：未改最短 6 位（Beta 次日仍要注册测试账号，避免误伤；且提高长度挡不住爆破，节流已落地）。建议列入报告：正式上线前升到 ≥8 位并对员工账号单独要求。

**测试**：新增 `tests/v106-security-test.mjs`（真实 Worker 入口+内存 D1 全迁移）：http→308 且保留查询、页面/API 响应 HSTS、300KB 体 413 而正常体到达登录校验、无部署变量时注册默认关（config+403）、dev 变量开、错密码 ×15→429 且正确密码同窗口 429、成功清零后 14 次失败不触发、其他账号不受影响、同 IP 第 21 个注册 429。全量 `tests/*.mjs` 通过。

### 2027-01-03 P-1…P-8 生产发布与 Cloudflare 区加固（Beta 2027-01-03 00:00 批准执行）

来源：安全报告 `~/workspace/hupan-security/SECURITY-REPORT-2027-01-02.md` ④ 生产待批准清单，Beta 批准 P-1…P-8（P-9 已确认关闭：生产 bot Agent0710bot 为 Beta 本人所设；P-10/P-11 不做）。

- **P-1 合并上生产**：dev HEAD `f5ec892`（v106）全量 `tests/*.mjs`（72 文件）通过后，dev 合并进 main（零冲突，merge 提交 `3d4d325`）并推送，Cloudflare Builds 自动部署约 93 秒后生产 `data-release` 94→**106**。生产只读核验：`/api/web/config` 的 `registrationOpen=false`（符合结构性默认关）、`/api/telegram/config` 仍为 Agent0710bot（botId 8937287709，频道 @hupanofficial2）、首页/`/menu`/`/staff-login` 均 200、Worker 层 HSTS 头在。生产未做任何下单/注册/登录冒烟。
- **P-2 Always Use HTTPS=on**（区设置回读 on；实测 `http://hupan.getlantis.ai/` 301 跳 https，改前为 200 无跳转）。
- **P-3 最低 TLS=1.2**（回读 1.2；实测 TLS 1.1 握手被拒）。
- **P-4 边缘 HSTS=开**：max-age 86400（1 天灰度）、includeSubDomains 开、preload 关（回读一致；实测响应头 `Strict-Transport-Security: max-age=86400; includeSubDomains`）。
- **P-5 Bot Fight Mode=开**：API 要求同时开 JS 检测，已一并启用 `enable_js=true`（回读 fight_mode=true）。
- **P-6 边缘限流规则**：已建（ruleset `b893ea88…`，规则启用）：路径含 `/api/web/login`、`/api/web/register` 或 `/api/staff/` 前缀，同 IP 超限 block。**与批准参数的偏差**：本区为免费版，限流只支持 10 秒窗口与 10 秒阻断时长（60 秒 period/mitigation 被 API 拒绝），故落为 17 次/10 秒（≈102 次/分钟，等效速率）+ 阻断 10 秒；应用层节流（v106）仍是主闸。
- **P-7 WAF 托管规则集**：已部署并启用 Cloudflare Managed Free Ruleset（`77454fe2…`，http_request_firewall_managed 入口点，expression=true）。
- **P-8 SSL 模式=Full (Strict)**（回读 strict）。
- **区级副作用检查**（与改前基线对照）：`https://hupan.getlantis.ai` 200、`https://getlantis.ai` 200、`https://api.getlantis.ai` 200（与改前一致）、`http://getlantis.ai` 301 跳 https。回滚方式见安全报告 ④ 各行。

### 2027-01-02 v105 绑桌三缺陷修复（资源钉 104→105；仅 dev 线，待独立验收，未合 main）

来源：2027-01-02 全流程模拟（20 单）实测三缺陷，Beta 批准修。

**缺陷1 · 扫码链接绑桌不稳定——根因（诊断定案）**：顾客端入口（`dining.js` 启动段）此前只解析 `?table=` 与 Telegram startapp `t_` 令牌，短链形态 `/?t=<32位桌码>` 从未被任何代码解析——用 `?t=` 打开时 `tableCode` 恒为 null，与登录状态无关。实测中「先撞登录、登录后桌码丢失」的观感正源于此：码从未进过客户端，登录后自然也无从恢复；「已登录打开正常」的窗口实际是 `?table=` 形态或同档案既有绑定状态。`?table=` 的 SPA 登录链路经逐段审计不丢参（`pageUrl()` 保留 search 仅删 tgWebAppStartParam/view；`signedIn()` 与 `resolveIdentity()` 落定后均 `readTable()`；查桌接口 `/api/commerce/table` 匿名可查、登录只补 diningId）。**修法**：①入口新增 `?t=` 解析（值须为 32 位十六进制），命中即归一化为 `?table=` 写回地址栏，后续既有链路统一承接，未登录→登录（网页账户/TG 码登录同走 signedIn）→回点餐页照常绑桌；②兜底：入口桌码暂存 `sessionStorage`（`hp-entry-table`，2 小时过期）——同标签会话内的全页跳转（如在小程序里改点 Bot 菜单按钮、以不带桌码 URL 整页重载）会丢查询参数，会话未冷启动（`hp3-booted` 已置位）且地址栏无桌码时用暂存恢复并写回 `?table=`；冷开不恢复；离桌（`switchService`）、本桌结束（`endTable`）、桌码查无（`bindTable` 失败路径）时清除，绑桌成功时同步暂存。启动段逻辑已用 Node 沙箱实测 7 场景（短链解析/归一化/暂存、长链、同会话丢参恢复、冷开不恢复、过期不恢复、非法值不解析、TG start 回退）全过。

**缺陷2 · 绑桌弹窗粘贴完整链接被拒——根因**：`parseTableCodeInput` 此前只有 `?table=` / `t_` 令牌 / 裸码三条规则，粘贴 `?t=` 完整链接三条全落空，报「Table code not recognised」，与弹层文案「粘贴桌码链接或输入桌码」矛盾（v96 已证 `?table=` 链接可解析，失败的正是 `?t=` 形态）。**修法**：解析器新增 `[?&]t=` 规则（位于 `?table=` 之后、`t_` 之前；`?table=` 中不存在相邻 `t=` 子串，无误配），两种链接形态、t.me startapp 链接、裸码均可绑；桌号（如 T11）与 31/33 位近似串仍拒绝（桌码是能力凭证，不放宽）。

**缺陷3 · 员工端无可见退出入口——根因**：退出钮此前只存在于 operations/marketing/staff 三页的页内实现，桌台/收银台/日结/财务/审计/预约/营业设置页没有；而共用外壳 `role-nav.js`（全管理页加载）未提供退出；`staff-login.js` 在已有员工会话时 `fetch('/api/staff/me')` 命中即 `route()` 自动跳回后台，共享 iPad 换账号无路可走（`/logout` 本就不是路由，返回 404 属预期外的误探）。**修法**：①`role-nav.js` 外壳统一注入「退出登录」按钮——桌面侧栏一个、移动端「更多」面板一个（底栏以 `hp-shell-extra` 隐藏避免占位），动作与 operations 页内退出同口径：POST `/api/staff/logout`（服务端撤销 `staff_sessions` 行并清 Cookie）→ `hpAuth.clear()` → 回 `/staff-login`；`admin.css` 补 `button.hp-shell-link` 样式与锚点同外观；②`staff-login.js` 取消有会话自动跳回：改为顶部明示当前账号（名字+岗位）的面板，提供「进入后台」（仍走 `route()`，`next` 深链口径不变）与「退出当前账号」（撤销会话后重载本页）两个动作。

**测试**：新增 `tests/v105-bind-logout-test.mjs`——提取真实 `parseTableCodeInput` 求值（`?t=`/`?table=`/带参/编码链接、t.me、裸码可绑；桌号、`?t=` 31/33 位/非十六进制拒绝）；静态锁定入口归一化与暂存接线（恢复条件含 `hp3-booted` 与 2 小时过期、`switchService`/`endTable`/`bindTable` 的清除/同步点）；锁定外壳退出钮双落点、登录页不再自动跳回、服务端退出撤销会话。`tests/v98-table-bind-state-test.mjs` 的提取 harness 为新增暂存钩子补空实现打桩（其绑桌状态机断言不变）。全量 `tests/*.mjs` 通过。

### 2027-01-02 v104 核单弹窗运费文案与实际计费对齐（资源钉 103→104；仅 dev 线，待独立验收，未合 main）

**问题（独立验收实测）**：服务员核单外卖单选「迪拜云溪港」时，弹窗区域标签为「员工核实的免运区域」，无条件把所选区域称作免运区域；但 AED 111.30 的单未满 300 实际仍收运费 50、总额 161.30。计费本身正确（服务端 `deliveryQuote`：云溪港菜品小计满 300、市内（含云溪港）满 500 才免运，否则 ≤15km 50、>15km 100），错的是文案。

**修法（只改文案与提示逻辑，不动计费规则与金额计算）**

- 员工端 `operations-ui.js`：区域标签改中性「员工核实的配送区域」（英文 Verified delivery zone 不变）。
- 新增纯函数 `reviewFeeQuote(subtotalFils, zone, km)`，与服务端 `deliveryQuote` 员工核定口径逐项一致；核单弹窗新增本单运费提示行（`data-fee-hint`），随距离/区域输入实时按本单小计现算：实际运费为 0 才显示「本单免运费」；未达门槛写明门槛——如「迪拜云溪港：满 AED 300 免运费，本单未达门槛 · 本单运费 AED 50.00 · 总额 AED 161.30」「迪拜市内：满 AED 500 免运费，本单未达门槛 · …」；其他区域只报本单运费与总额（无免运门槛）；未填距离/未选区域时只显示中性引导句，不提免运。
- 自查结论：员工端其余运费文案均为服务端数据驱动（实际 `fee_fils`/待核状态），无第二处无条件免运宣称；顾客端结账预估（`dining.js`）的「免运费」由 `deliveryEstimateFils` 公式算出 0 才显示（云溪港未满 300 显示 AED 50），与服务端同口径，无同样问题，未改；设置页说明「云溪港满 300 或市内满 500 免运」本身带门槛，未改。

**测试**：新增 `tests/v104-fee-copy-test.mjs`——抽取 `reviewFeeQuote` 求值做 14 组矩阵并与服务端 `deliveryQuote` 交叉核对（验收实测组合：云溪港 111.30/1km → 运费 50、不免）；静态断言弹窗无「免运区域/免运费区域」表述、门槛文案与提示接线齐备；服务端计费断言未动（11130 fils 云溪港仍 fee 5000、total 16130）；顾客端预估门控断言（111.30 云溪港预估 50、满 300 为 0）。全量 `tests/*.mjs`（70 个文件）通过。

### 2027-01-02 v103 顾客资料持久化修复 + 外卖字母更正（资源钉 102→103；仅 dev 线，待独立验收，未合 main）

**v101 真实页面验收不通过的根因（先诊断后修，证据如下）**

验收事实（dev，网页账户 cust_5）：首单外卖填写姓名/电话/地址四段/偏好并提交成功（订单 HP-3B9BD649），二次结账预填全空、账户页 Saved details 全空、二单被电话必填拦下。

- 排除「身份键不一致」与「保存未触发」：查 dev D1——该订单行 `user_id` 就是该网页账户的 `web:<uuid>`，且 contact_name/phone/address/notes 四项齐全；`guest_preferences` 里该身份有一行，但全字段为空、`updated_at` 比订单 `created_at` 晚 29 秒，且当时段内该账户只有这一笔订单。另用新注册网页账户走真实接口复现（注册→下单→GET profile，新建行与更新行各一次）：服务端「下单自动保存→资料读取」全程正常。
- 根因一（客户端快照过期，与全部页面现象吻合）：顾客端 `S.contact` 只在启动/登录时由 `loadProfile()` 加载，下单成功后既不刷新也不本地同步；同会话内二次结账（`seedCheckoutDraft` 读快照）与账户页（表单读快照）一直用下单前的空快照渲染。
- 根因二（服务端合并无防抹空，与 D1 终局吻合）：账户页保存把当前表单整表 POST，`launchApi` 合并逻辑接受显式空字符串——表单为空（快照过期/未加载完）时保存即整表抹空已存资料；dev 里那笔晚 29 秒的全空写只有这条路径（或同页清空动作）能产生。真正清空本应只走 `clear_profile`。

**修复**

- 顾客端 `dining.js`：下单成功即把本次联系字段同步进 `S.contact`/`S.preference`（自提单不触碰已存地址段，与服务端保存口径一致）。
- 顾客端 `app.js`：新增 `profileLoadedFor` 新鲜度标记；进账户页/结账页（`go()`）时重新 `loadProfile()` 对齐服务端；`saveProfile()` 在快照未加载/已过期时先加载重渲染再读表单；退出登录清标记。
- 服务端 `launch.js`：资料 POST 合并加防抹空——已存的姓名/电话/地址四段不接受被显式空值覆盖（偏好备注、营销同意不受限），清空只走 `clear_profile`；新增导出 `readGuestContact()`。
- 服务端 `service.js`：下单兜底预填——已登录顾客（非代录、非堂食）联系字段缺失/不合法时用已存资料补齐姓名/电话，外卖地址缺段时整段回落已存默认地址；资料里也没有合格值时维持原 `invalid_order` 判定，不放宽校验。备注不兜底（保留 v101 既有口径「备注清空随提交更新」，客户端预填仍会带入偏好）。

**外卖字母更正（Beta 定版，随本版落地）**：渠道字母 O 与 0 易混，外卖由 O 改为 **W**（T=堂食 / W=外卖 / P=自提）。`ORDER_CHANNEL_LETTER`、`operations-ui.js` 的 `CHANNEL_NO`、`settlement.js` 的短号映射与 v102 测试同步改 W；新单长 ID 例 `HP-270102-W0002`、短号 `W0002`。v102 已在 dev 产生的 O 号订单（如 HP-270103-O0001）ID 不改写；其短号按当前映射显示为 W 同流水。

**测试**：新增 `tests/v103-guest-profile-e2e-test.mjs`——走 `dist/server/index.js` 真实 fetch 入口（真实注册发 Cookie、真实 `session()` 解析身份），断言：首单后资料可读、二单不带联系字段成功且落库值=已存资料、全空 POST 不抹已存字段、clear 后无字段下单恢复 invalid_order、W 字母、客户端接线。v101 原测试没拦住的原因：它用 `X-Test-Identity` 头打桩 session、直调 operations/launchApi，绕开真实 Cookie 会话层与路由装配，且只断言单次「保存→读取」顺路序列，未覆盖同会话快照过期、全空覆盖、二单免填三条路径。全量 `tests/*.mjs` 通过。

### 2027-01-02 v102 订单号改版（资源钉 101→102；仅 dev 线，待独立验收，未合 main）

Beta 指令（定版口径）：「订单号太长了，展示给管理端的应当尽量短，8 位数内；每天自动刷新；总数每日总订单量不会超 1000」+「原有长 ID 重新设计，也缩短」，最终定版：**全店唯一一条日流水，不分渠道**。

**新号格式**

- 每营业日（迪拜时区，与 POS/日结营业日口径一致）从 0001 开始唯一增长，三种渠道共用同一计数器；渠道字母只标渠道：T=堂食 / O=外卖 / P=自提。例：当日第一单堂食 T0001、第二单外卖 O0002、第三单自提 P0003。
- 长 ID = `HP-YYMMDD-<字母><4位流水>`（例 `HP-270102-T0001`，16 字符），替代旧 `HP-<8位hex>-<UUID>`（39 字符）。主显短号 = `<字母><4位流水>`（5 位，如 T0001）。
- 历史订单保留旧 ID 不迁移、不改写；其 `day_seq` 为 NULL，主显位置回落 v88 旧短码（HP-XXXXXXXX）。

**实现（`dist/server/service.js` + 迁移 `drizzle/0051_order_day_seq.sql`）**

- `guest_orders` 追加 `day_seq INTEGER` 列（渠道内无关的当日全局流水）；新表 `order_day_counters(day TEXT PK, last_seq)` 按营业日计数。`submit()` 在全部校验通过、真正入账前以单条 `INSERT … ON CONFLICT DO UPDATE … RETURNING` 原子分配流水再拼新 ID，并发不重号；订单最终未落库时流水留空号（只增不减）。运行时 `ensureDaySeq()` 按 PRAGMA 兜底补列/补表，未跑 0051 的老库照常生成新号（测试覆盖）。
- `guestOrder()` 输出新增 `day_seq` / `short_no`；员工订单列表走 `guest_orders.*` 自动带出，KDS 专用查询与收银待结批次查询显式补 `day_seq` 列。
- POS 小票号（0102-T11-02 一类）是另一套既有编号，本次未动。

**展示切换**

- 管理端（`dist/client/operations-ui.js`）：新增 `orderNo(o)`——新单主显短号、旧单回落旧短码；队列卡、详情标题、店长指挥台最新订单、合单/核单并收款弹窗、操作面板标题全部改走 orderNo，全号只留 title 与详情小字。收银页（`settlement.js`）批次小字改显短号、批次搜索可按短号命中。顾客端订单页（`dining.js`）主显 `short_no`，复制按钮复制短号，完整 ID 仍在详情小字。

**自提核验改短号（`service.js` changeOrder deliver + `operations.js` pickup-lookup）**

- 交餐核验新增短号匹配：输入 `P0003`（字母须与本单渠道一致）或纯数字流水，与本单当日流水一致且订单营业日 = 当前营业日才通过——跨日同号不会误交隔夜单；完整长 ID（新旧格式）与手机号后 4 位口径不变。`pickup-lookup` 新增 `number` 参数按短号选单（限当日未交餐自提单），结果带 `short_no/service_day` 供区分候选。员工端核验弹窗文案已改为「短号如 P0003，或完整订单号」。

**测试**：新增 `tests/v102-order-numbers-test.mjs`（同日跨渠道连续 T0001→O0002→P0003、跨日重置、8 单并发流水恰 1..8 不重号、历史单可读可核验、短号核验命中/错号拒/跨日同号拒、老库兜底、展示接线断言）；`tests/v88-orders-layout-test.mjs` 的卡片标题断言按新接线更新。全量 tests 通过。

### 2027-01-02 v101 顾客资料持久化（资源钉 100→101；仅 dev 线，待独立验收，未合 main）

Beta 指令：「持久存储用户的电话号码，地址，偏好；用户首次点需要填，第二次点外卖只需要点菜 下单 就可以了」。

**存储（`dist/server/launch.js` + 迁移 `drizzle/0050_guest_contact_profile.sql`）**

- 复用既有 `guest_preferences` 表（按 `guest_accounts.user_id` 主键，网页账户 `web:*` 与 Telegram 数字 id 同一体系），迁移 0050 追加六列：`contact_name / phone / addr_area / addr_building / addr_floor / addr_unit`（均 TEXT NOT NULL DEFAULT ''）；偏好备注复用既有 `notes` 列（与账户页「用餐偏好」、订单备注同口径）。运行时另有 `ensureGuestProfile()` 按 PRAGMA 兜底补列，未跑迁移的老库打开资料接口自动补列、不报错（测试覆盖）。
- `/api/commerce/profile` 扩展：GET 返回新增联系人/电话/地址四段；POST 支持按字段合并保存（只发联系字段也可存、旧客户端只发 `marketing_consent+notes` 形状不变）、电话格式校验（与下单 contact() 同口径，空值允许=清空）、`{clear_profile:true}` 清空联系人/电话/地址/偏好（营销同意是独立授权，不动）。CRM 查询口径未动，不带出电话/地址；电话/地址不写任何操作日志（测试断言 operation_events 全表无电话号码）。

**下单自动保存（`dist/server/service.js` submit）**

- 自提/外卖新单真正入账后（复用返回路径不重复写），把本次填写的姓名/电话/备注（偏好）自动存为该身份资料；外卖同时存地址四段，自提无地址字段、不触碰已存地址。代录单（manual，操作身份是员工）与堂食（无联系字段）不写；保存失败不影响订单本身。回头客改资料后提交即以新值更新。

**结账预填与期望时间默认（`dist/client/dining.js` / `app.js`）**

- `loadProfile()` 把已存资料载入 `S.contact/S.preference`；`checkout()` 渲染表单前 `seedCheckoutDraft()` 只填草稿里未碰过的字段（姓名/电话/地址四段/备注），顾客改动永远优先。资料晚到且顾客已停在结账页、未碰过联系字段时补渲染一次。
- 期望时间：现有字段不支持「尽快」，按最小改动给默认值——迪拜当前时间 +45 分钟向上取整到 5 分钟、钳到默认营业窗（12:00 起、22:45 截单，与服务端 serviceDate 默认日历同口径），超截单顺延次日 12:00；日期同步预填。只是预填，服务端仍按实际营业日历（含 schedule_hours 覆盖）校验。首次顾客同样受益。
- 账户页「用餐偏好」面板扩展为可查看/修改联系人、电话、默认配送地址与偏好，并加「清空已存资料」（应用内确认弹窗）；清空后下次结账恢复空白。

**测试**：新增 tests/v101-guest-profile-test.mjs（新账户为空、自提首单自动保存、外卖存地址、改后更新、自提不清空地址、账户页保存、清空、TG/网页身份隔离、校验与旧形状兼容、电话不进日志、老库运行时补列、客户端接线断言）。全量 tests/*.mjs 67 个全过。浏览器真实页面复验（首单保存→二次结账全预填→只点菜下单）留独立验收。

### 2027-01-02 v100 核单直达厨房 + 财务页默认正式账本（资源钉 99→100；仅 dev 线，待独立验收，未合 main）

Beta 指令两条：①「服务员认领核单后直接传达给厨房」；②财务页切换为正式运营（账本调查结论：dev 餐厅 live=true 早已正式运营、单据都记正式账本，缺陷只在财务页前端默认值，证据见 `~/workspace/hupan-new-pack/evidence/ledger-switch/NOTES.md`）。

**① 核单直达厨房（`dist/server/service.js` changeOrder / reviewCollect；`dist/client/operations-ui.js` 文案）**

- **流程前**：服务员「认领并核单」后订单停在 reviewed，厨房 KDS（口径=status IN preparing/ready）不可见；必须再点一次「核单确认 POS 号」录入 POS 才进备餐。外卖单另有顾客确认运费前置，确认前不得录 POS。
- **流程后**：核单完成的那一刻即自动生成 POS 号绑定订单并进 preparing，KDS 立即可见、厨房角色收到 preparing 提醒、顾客收到与旧两步一致的两段通知（已核单→备餐中）。不再需要、也不再提供第二次点击作为必经步骤；原「录 POS」服务端动作保留为存量兜底（v100 前已核单未录 POS 的旧单与异常补录，校验口径不变），员工端 reviewed 态的「核单确认 POS 号」按钮因此只会对这类旧单出现。
- **实现要点**：核单分支在落定后先算目标 POS 号（自动号按 suggestPosRef 生成；收银在核单弹窗/一步收款里预填的改号经 pos_ref/pos_auto 透传，占用顺延与改号留痕沿用原录 POS 口径），收尾段紧接着复用原 changeOrder('preparing') 一步完成推进——因为迁移 0013 的 `require_pos` 触发器要求进入 preparing 必须 OLD.status='reviewed'、已认领、NEW.pos_ref 非空，单条 UPDATE 跨两级会被触发器拦下，故分两段写，不动任何迁移与数据库不变量。推进失败不回滚核单（订单停 reviewed，响应带 pos_pending 标记，旧入口可兜底）。
- **外卖门禁保留**：核单后若 dispatch 落 confirmFee/pending（待顾客确认运费），订单停在 reviewed、无 POS 号、KDS 不可见、员工强推 preparing 仍 409 fee_pending；顾客 accept_fee 落定后由收尾段一段定向 UPDATE 自动生成 POS 号推进备餐（触发器三条件已满足；审计行由 service_progress 触发器以 last_action='preparing'、actor='guest' 记录，紧随 accept_fee 行），live 单同步补发厨房提醒与顾客通知。
- **收银不回归**：POS 号仍在核单时生成并绑定，日结待结批次（status preparing/ready + pos_ref 口径）不变；reviewCollect 一步收款把预填改号随核单透传，改号留痕断言仍过；核单后「释放认领/拒绝」入口随状态前进自然消失（拒绝须在待核态操作，与流程定义一致），店长/老板在备餐中仍可「已在收银机撤销」。
- **员工端文案**：核单弹窗提示改为「核单后直接传达厨房备餐，POS 开单号自动生成：X」；外卖核价提示补「同意后直接传达厨房备餐」；KDS 页脚注「备餐以已录 POS 批次为准」未动（批次仍是 POS 批次，只是改为核单时自动录入）。

**② 财务页默认正式账本（`dist/client/finance.js`）**

- 与日结页同口径：新增 modeInit 门禁——首屏 sync() 不带 mode 请求，服务端按餐厅营业开关返回默认账本（live 时即 live），已有的 `$('mode').value=data.mode` 回填 select 显示；用户手动切换账本后 modeInit=true，本次会话内后续请求都带其选择，不再被 select 首项（trial）重置。finance.html 的 select 首项未动（首屏值由服务端回填覆盖）。导出 CSV 链接在 render 时用回填后的 select 值，口径一致。

**测试**：新增 tests/v100-review-to-kitchen-test.mjs（堂食/自提核单一次即 preparing+自动 POS 号+KDS 可见；外卖运费一致时核单直达；外卖 confirmFee 时停 reviewed/无 POS/KDS 不可见/强推 409、accept_fee 后自动进备餐且同日同渠道顺延；日结待结批次含直达单与 POS 号；finance.js 接线断言）。既有测试按新行为更新：operations（运费确认后重复录 POS 应 409、事件序列仍 8 条）、cashier（o3/o4 改核单直达断言 + 新增存量旧单录 POS 兜底用例）、g16（accept_fee 后状态 preparing + 自动 POS 号）、launch（一步推进段）、shift（认领竞态段）、v77-commerce（平台/自提/外卖三处）、v78-table-guest-notice（核单连发两段通知）、v91（结账清台链路段）。全量 tests/*.mjs 66 个全过。浏览器真实页面复验留独立验收。

### 2027-01-02 v99 页头账户位身份未决门禁（资源钉 98→99；仅 dev 线，待独立验收，未合 main）

v98 独立复验的部分通过项：刷新购物车页/订单页（已登录）时内容区已正确出品牌转圈，但**顶部导航仍闪现「Sign in」按钮**再恢复 Member。本轮修复：

- **根因**：`dist/client/app.js` 的 `render()` 页头账户按钮只看 `S.user`、不看 `identityReady`；刷新时身份未决期间 `S.user` 暂为 null，先渲染登录入口，`resolveIdentity()` 判定完成重渲染才换成 Member。内容区在 v95/v98 已有 `identityReady` 门禁，页头漏了同一口径。
- **修法**：页头账户位先算 `accountTool`——`identityReady` 为 false 时渲染同尺寸（`.tool` 42px 圆位）中性占位：`hp-spinner hp-spinner-sm` 小转圈 + `disabled` + 无 `data-action`；判定完成后才按结果渲染 Member（`go/member`）或 Sign in（`loginPage/member`）。未用隐藏整页头的方式处理，品牌/语言/订单/购物篮各位不受影响。自动重试身份（`retryTelegramSignIn` 置 `identityReady=false`）期间同理显示占位，不再闪登录入口。
- **测试**：新增 tests/v99-header-identity-gate-test.mjs——提取 `render()` 页头构建片段（真实源码）在 VM 中以四种状态执行并断言产出 HTML：未决+已登录、未决+未登录均不得出现 Sign in/loginPage 且须为转圈占位；已决+已登录为 Member；已决+未登录才出现 Sign in。全量 tests 通过。浏览器真实页面复验留独立验收。
- **同批核查（观察项，无代码改动）**：「Leave table...」展开后无离开按钮——实为观察遗漏。入口在菜单页绑桌信息卡下方：`<details>` 摘要文案为「Leave table and start a new order / 离开桌台并新开一单」，展开后是「到店自提 / 配送」两个模式按钮；点任一按钮弹出应用内确认「离开当前桌台并新开一单？本次已选菜品将清空。」，确认后 `switchService()` 清桌码、去掉 URL 的 `?table=`、清购物车并切换模式——这是产品内唯一的离桌路径（设计上无「只解绑、停留堂食」按钮；桌台已开台时桌卡另有文案「更换桌台请联系服务员」）。按钮经全局 `data-action` 委托走 `channel` 动作，CSS 无隐藏，功能正常，故本轮不动。

### 2027-01-02 v98 v97 验收缺陷修复：绑桌误报横幅 + 网页账户退出登录 400 + 身份未决门禁（资源钉 97→98；仅 dev 线，待独立验收，未合 main）

v97 独立验收发现两缺陷与一同类观察项，本轮在 v97 基线（b24f3be）上修复：

- **缺陷2（第一优先，Beta 点名）手动绑桌首次必现误报横幅——根因已定位**：`bindTable()` 旧顺序先 `render()` 后 `readTable()`，渲染时 `tableLoading` 仍为 false、`table` 刚被置 null，`tableInfo()` 直接落进「桌码暂不可用」分支；这帧假横幅停留整个首次查桌时长（慢网/云浏览器下即验收所见「4/4 必现」，点「刷新桌台」时查桌已落定便显得是刷新修好）。复现证据：提取真实客户端函数 + 本地真实 Worker 请求链的帧级记录——修前首帧 UNAVAILABLE、次帧 BOUND；查桌延迟 600ms 时假横幅全程在屏。**修法**：绑桌改为先启动查桌再渲染（`const request=readTable();render();await request;`，与 `refreshTable` 既有口径一致），等待期只显示转圈；`readTable` 增加在途请求并入（并发调用等同一次查桌落定）与结果记录 `tableLoadError`。**同缺陷第二面**：`readTable` 旧实现吞掉非 `table_not_found` 的错误，`bindTable` 无法区分「桌码无效」与「瞬时失败」，首次查桌遇网络失败/500 时会把有效桌码误判无效并清码——修后瞬时失败保留桌码、横幅如实显示暂不可用并带「刷新桌台」、toast 提示重试；真实无效桌码仍走原无效分支（清码 + 弹层常驻错误行，v95 P3 口径不回归，回归测试场景 F 覆盖）。
- **缺陷1 网页账户退出登录必失败**：`web-accounts.js` 对所有 `/api/web/` POST 先 `r.json()` 解析请求体，客户端 logout 是无体 POST，空体解析必抛错 → 到达 logout 处理前已 400，会话永不注销。改稳健解析：先读文本，空体按 `{}` 处理（无参接口可达处理函数），非空非法 JSON 仍 400 `invalid_request`，各接口自身参数校验不放松（register 空体落 `invalid_username`、login 空体落 `invalid_credentials`、registration 缺 boolean 仍 `invalid_request`，均有测试锁定）。
- **观察项3（v95 P1 同类）身份未决闪未登录态**：`ordersPage()`/`orderPage()` 的 `if(!S.user)return signIn('orders')` 无 `identityReady` 门禁，刷新时身份未决即先闪「Sign in」——补门禁（未决时先出品牌转圈，与 checkout/reserve 同口径）；`checkout()` 的身份门禁前移到空车早返回之前，且空购物车文案在身份未决时不渲染（购物车尚未恢复，不得先报空）。
- **测试**：tests/web-accounts-test.mjs 新增无体 POST logout 闭环（200 + 清 Cookie + 旧会话已注销）与解析校验用例；新增 tests/v98-table-bind-state-test.mjs（帧级行为断言：慢查桌首帧转圈且落定前无误报、瞬时失败保码可刷新恢复、无效码原分支；观察项3 源码级门禁断言沿 bind-sheet-test 先例）。全量 tests 通过。浏览器真实页面复验留独立验收。

### 2027-01-02 v97 网页账户体系（用户名+密码）：与 Telegram 登录并存（资源钉 96→97；仅 dev 线，待 Beta 验收，未合 main）

Beta 2027-01-02 契约（`~/workspace/proactivity/hupan-web-accounts-contract-2027-01-02.md`）：为多用户全流程测试前置，浏览器可用用户名+密码注册/登录，店长可分配管理权限，管理端可关闭注册。实现要点：

- **新模块 `dist/server/web-accounts.js` + 迁移 0049**：凭据独立表 `web_accounts`（运行时幂等建表兜底）；密码 PBKDF2-HMAC-SHA256（WebCrypto、随机 16B 盐、100k 轮、恒定时间比较），明文/哈希不进日志与任何响应。用户名 3–32 位 `[A-Za-z0-9_.-]`、大小写不敏感唯一；密码 6–72 位（工程默认，契约未明示）。
- **身份衔接（不另起炉灶）**：顾客身份复用 `guest_accounts/guest_sessions`（user_id=`web:<uuid>`，同一 `hp_tg` Cookie 与 session 校验，index.session 对 web 身份追加停用校验）；员工身份复用 `staff_members/staff_sessions`（user_id 同上），角色枚举/权限矩阵/全权不变量全部沿用既有口径。网页账户被分配角色后，登录同时签发员工会话，可从顾客端登录页或员工登录页（新增网页账户区）进入后台。
- **接口**：`GET /api/web/config`（注册是否开放）、`POST /api/web/register|login|logout`；管理端（仅老板/店长全权）`GET /api/web/admin/accounts`、`POST /api/web/admin/role|enabled|registration`。停用即删顾客+员工会话且登录被拒；改角色即作废员工会话；最后一个全权账号不可降级/停用（409 last_owner，与员工管理同口径）。
- **注册开关**：存 `restaurant_settings.body.webRegistration`（默认开），员工页「网页注册账户」区切换；launch.js parseSettings 已纳入该字段，营业设置保存未携带时保留原值。关闭只拒新注册，老账户仍可登录（契约假设口径）。
- **前端**：顾客登录页新增网页账户登录/注册面板（telegram-login.js `mountWebLogin`，顾客/员工共用）；员工页新增网页账户管理面板（列表/角色下拉/停用启用/注册开关）；会员页身份标注区分网页账户。Telegram 登录与现有流程未动。
- **自查（非验收）**：新增 tests/web-accounts-test.mjs 覆盖注册/登录/哈希/角色分配/会话衔接/停用失效/开关行为；全量 tests 通过。部署后另以 curl 对 hupandev 做注册→登录→顾客接口冒烟（临时账户名见交付报告，待清理）。

### 2027-01-01 v96 绑桌「回归」调查结论：非产品回归——验收输入污染；解析契约与导入不变量锁定（资源钉 95→96；仅 dev 线）

v95 独立验收报告称：dev 上 T3 真实桌码在绑桌弹层与菜单内联卡两条路径均被「未识别桌码」拒绝（v94 同码可绑），并给出两个候选原因。本轮逐一证伪/证实如下：

- **候选②（座位图导入覆盖桌码）证伪**：`importSeating` 对既有桌的 UPDATE 只写 area/capacity/floor/zone/table_type/capacity_min/pos_x/pos_y，从不写 `code`（只有新建桌 INSERT 才生成新码）；且以拆分前备份中的 75 桌桌码逐桌调用 dev 顾客查桌 API（`/api/commerce/table`），75/75 全部返回本桌（200），证明两次导入后桌码与导入前逐字一致。
- **候选①（v95 P3 改动破坏共用解析）证伪**：`parseTableCodeInput` 及 `bindTable` 流程在 v94(4893bb9)→v95(3ef5ecd) 间逐字未变；用备份中 T3 原码在 v95 解析器下实测，裸码 / `t_` 令牌 / 站点 `?table=` 链接 / t.me startapp 链接 / 带 `t_` 的站点链接五种形态全部解析通过，线上 API 对该码返回 200（T3、未开台）。v95 对弹层的实际改动只是把原本点不动的死按钮接上直连监听并把错误显性化——同一坏输入在 v94 弹层里只会静默无反应、在内联卡上只闪一条 toast，v95 的常驻错误行反而让问题第一次被看清。
- **最终根因**：验收方粘贴的桌码串不是真码。验收截图中输入框尾部呈「…bb4aaacdee…」形态，真码对应段为「…bb4aacdee…」——粘贴串多出一位字符、十六进制段长 33 位（真码 32 位），两个锚定正则因此正确拒绝并报「未识别桌码」（查桌失败会是另一句文案，可排除服务端拒绝）。即验收输入在转抄/复制环节被污染（验收方未能提供可复核的原始字节，其工具记录不在可查范围；结论由截图形态 + 两候选逐一证伪 + 真码全路径实测三方互证）。产品侧解析与数据均无缺陷，**不放宽解析**：桌码是能力凭证，接受 33 位近似串等于允许猜码。
- **本轮动作**：新增 tests/v96-table-code-bind-test.mjs，把契约写死——真实形态（裸码/大写归一/`t_` 令牌/站点链接/带参链接/startapp 链接/URL 编码/首尾空白）必须可解析；桌号、31/33 位、含非十六进制字符、空串与乱码必须拒绝；并静态断言 `importSeating` 的 UPDATE 不含 `code` 列、顾客查桌与自动开桌均为 code 精确匹配 + enabled=1。产品代码零改动，资源钉 95→96（使验收可在新钉下以程序化取码方式复测）。自查：VM Telegram 真实路径用备份原码（脚本直灌剪贴板，不经手抄）在弹层与内联卡各绑一次成功、错码仍出常驻错误行，截图 fix96-* 存 `~/workspace/hupan-new-pack/evidence/vm-customer-ux-v94/`。
- 状态：已提交待验（dev 自动部署 hupandev）；生产未动。

### 2027-01-01 v95 顾客端体验问题打包修复：P1 冷启动登录墙竞态 / P3 绑桌内联错误 / P4 冷开落点确定 / P6 视觉小瑕疵组（Beta 2027-01-01 拍板；资源钉 94→95；仅 dev 线）

问题来源：VM 顾客端专项测试（v94）问题单 P1/P3/P4/P6（P5 购物车持久化待 Beta iPhone 复核，不在本轮）。

- **P1 根因**：身份解析把瞬时失败当终局——冷启动时 `/api/telegram/session`（6s 超时）或 initData 登录 POST 任一瞬时失败，`resolveIdentity` 的 catch 即置 `telegramSignInFailed=true`；而青瓷页 `ai()` 只看 `!S.user` 就渲染登录墙，未等身份解析完成。修复：① 青瓷未登录分支先看 `identityReady`，未完成只显示品牌转圈，登录墙只在解析完成且确已失败时出现（与 `telegramSignInNotice` 既有口径一致）；② 首次解析失败且属 Telegram 入口/initData 在场时，1.2s 后自动重试一次（`identityAutoRetried` 防循环），等待期间 `identityReady` 保持 false 不闪墙，两次都失败才落墙。**连带真缺陷**：自动重试初版被 `retryTelegramSignIn` 的旧守卫 `if(!identityReady||S.user)return` 挡回（该守卫只放行 identityReady=true 的手动重试），重试永不执行、页面会永久转圈——改为独立防重入标志 `identityRetryInFlight`，手动/自动两条路径都可进入。此缺陷由本地浏览器自查夹具实测抓到并已回归断言。
- **P3**：绑桌弹层内新增常驻内联错误行（`bindError` 状态 + `.bind-error` 行，role=alert）：未识别桌码、桌码无效/过期/不可用两类失败都写入弹层内，输入/成功/关弹层时清除；toast 保留。**连带真缺陷**：弹层主按钮「绑定桌台」原走 `#app` 上的 `data-action` 事件委托，但弹层挂在 `document.body` 上，按钮从来点不动（手动输码绑桌实际失效，此前 VM 测试的错误 toast 是从菜单页绑桌条触发的）——改直连监听 `data-bind-submit`。
- **P4 落点口径**（改成确定行为）：冷启动（新会话）只认显式入口意图——start_param / 活动参数 / 桌码 / `?view=` / `#hp-menu`，无意图一律落首页；若地址栏残留上一会话的子路径（如 /qingci），冷开时回首页并把 URL 归一为 `/`。同会话内刷新仍按路径恢复当前视图。理由：原不一致来自 WebView 对上次 URL 的恢复程度随机（有时恢复子路径、有时只恢复入口参数），落点随之漂移；顾客冷开的稳定预期是首页或明确分享意图，应用内「上次逛到哪」不跨冷启动保留（购物车/草稿的会话内恢复不变）。
- **P6 逐条**：① 首页服务入口由 flex 换行改 6 列网格（三种模式各占 2 列、订单/账户各占 3 列），第 5 个不再单独成行居中；② `.summary-row` 的左右对齐 flex 规则原只在 ≥1100px 媒体查询内（手机上标签与金额粘连），提升为全局规则；③ 日期字段加 `lang` 提示，并在字段下方常驻与界面语言一致的格式化日期行（中文「2027年1月1日」/ 英文「1 Jan 2027」，随输入同步）——原生日期控件内部文字由设备/浏览器语言决定、页面不可强制，常驻行是无歧义口径；④ 新增 `shortOrderId()`（与管理端 v88 同口径 HP-+前 8 位大写），订单卡与「我的」进行中面板改短码单行显示，完整号保留在复制按钮、title 与详情页小字行；⑤ 菜品详情页不再渲染整张绑桌卡，改单行绑定条 `tableInfoCompact()`（未绑定：一行提示+绑定桌台按钮，点开原绑桌弹层；已绑定：一行桌号/状态），菜单页与结算页仍用完整桌台卡。
- 回归：新增 tests/v95-customer-ux-fixes-test.mjs（登录墙出现条件、自动重试守卫、内联错误行与弹层按钮直连、落点口径、短码与日期格式函数实测中英双语）；v82 落点断言按新口径改写；optimization/v81/v89/v90/v93 钉断言同步 95。全量 61 个测试文件全绿。自查截图（本地 Chromium 路由兑现夹具，390×844）存 `~/workspace/hupan-new-pack/evidence/vm-customer-ux-v94/fix95-*`，含夹具环境修正说明 fix95-NOTES.md。
- 状态：已提交待验（dev 自动部署 hupandev）；生产未动。P1 的真实 Telegram 冷开复核（4 次冷开不再出墙）与 P4 落点需独立验收者在 VM Telegram / iPhone 真机复测。

### 2027-01-01 v94 顾客端文案收尾：「员工核单/核准/员工确认」统一改「餐厅确认」（Beta 2027-01-01 00:36 拍板；资源钉 93→94；仅 dev 线）

- 承接 v93 挂账两类：① 配送费预估说明「员工核单时按实际距离核定…」→「餐厅确认时按实际距离核定…」（信息不丢）；订单详情「员工核准后才会处理」→「餐厅确认后才会处理」。② 提交条款勾选「申请须经员工确认」→「申请须经餐厅确认」。
- 全量复扫顾客端同口径一并改（dining.js）：运费预估图例「以员工核实为准」→「以餐厅确认为准」；结算页「员工核实配送信息后…」→「餐厅确认配送信息后…」；费用行「待员工核实」→「待餐厅确认」；「配送费将在员工核实最终总额后另行加上」→「餐厅确认最终总额后」；定位失败 toast「由员工核实距离」→「由餐厅确认距离」；期望时间「由员工确认」→「由餐厅确认」；预约说明「须经员工确认」→「须经餐厅确认」；结账提交按钮「提交给服务员核单」→「提交给餐厅确认」（含失败复位文案）。青瓷事实回复（qing-facts.js）「提交申请后须经员工确认」→「须经餐厅确认」。英文同步改 restaurant 口径。管理端文案未动；员工代录入口（仅员工可见）与描述服务端内部流程的开发者注释未动。功能零改动。
- 回归：tests/v93-customer-copy-test.mjs 扩展 v94 断言（员工核单类措辞在 dining.js/app.js/qing-facts.js 全断言消失、新口径在位、钉 94）；v86 图例断言同步；optimization/v81/v89/v90 钉断言同步 94。全量 60 个测试文件全绿。
- 状态：已提交待验（dev 自动部署 hupandev）；生产未动。

### 2027-01-01 v93 顾客端文案口径：删内部管理概念明示（Beta 2027-01-01 00:21「用户不需要知道管理需要知道的」；资源钉 92→93；仅 dev 线）

- 点名删除：绑桌后桌台信息条「本桌将在提交订单时自动开台」与绑桌成功 toast「已找到桌台，提交订单时自动开台。」（均 v91 引入）。桌台信息条未开台态改「已绑定桌号，可直接下单」、已开台态「已绑定当前餐次」改「已绑定桌号」；绑桌 toast 两种状态统一只报「已绑定桌号 X」。信息条仍保留「到店用餐 · 桌号 X」与刷新桌台按钮，功能行为不变（服务端自动开桌逻辑未动）。
- 顺带全量排查顾客端（dining.js / app.js）后一并改：①「退出当前餐次并新开一单？」→「离开当前桌台并新开一单？」；②「退出餐次并新开一单」→「离开桌台并新开一单」；③ table_closed 报错「餐次已结束」→「本次用餐已结束」；④ 订单状态名（订单卡、进度条、app.js 状态 toast 三处）「待员工核单」→「待餐厅确认」、「已核单」→「已确认」、「已录收银机 · 备餐中」→「备餐中」（英文同步：Awaiting confirmation / Confirmed / Preparing，去 In POS）。员工侧 operations-ui.js 的同名状态标签未动（那是管理端）。
- 未改、留待拍板：配送费说明「员工核单时按实际距离核定，最终总额经您同意后才开始备餐」与订单详情「员工核准后才会处理」等——内容是顾客需要知道的费用确认流程（总额未定、须顾客同意），只是带「核单/核准」字样，是否一并换成「餐厅核实/确认」口径待 Beta 定。
- 回归：新增 tests/v93-customer-copy-test.mjs（删除句与餐次/核单/收银机措辞全断言消失、桌号信息在位、钉 93）；v91 测试原「顾客端自动开台文案在位」断言按新口径反转为「不暴露开台/餐次概念」；optimization/v81/v89/v90 钉断言同步 93。全量 60 个测试文件全绿。
- 状态：已提交待验（dev 自动部署 hupandev）；生产未动。

### 2026-12-31 v92 桌台平面图验收缺陷小修（v91 独立验收确认清单；资源钉 91→92；仅 dev 线）

- 缺陷 1【必修】二楼东南露台 T72/T75 芯片重叠、T72 座位字样被遮：`dist/server/seating-data.js` 坐标重排——T72 (80,72)→(79,72.5)、T75 (81,76)→(84,80)、T77 (80,67)→(79,65)、T78 (88,65)→(88,64)、T76 (88,70)→(88,71.5)；T69/T71/T73/T74/T70 核对后不需动。新增 tests/v92-tables-plan-fix-test.mjs 按 tables.css 桌形足迹（参考画布 1100×640）逐对断言全场 75 桌芯片零重叠。
- 缺陷 2 一楼漏「哈利法塔景观方向」地标（v91 只加到二楼 PLAN_LANDMARKS）：一楼补在 (88,96)；二楼该地标原 (93,96) 左半被 T73 圆桌芯片盖住、右半贴画布边，移到 (78,97.5) 南侧空区完整可见。
- 缺陷 3 一楼「入口 Entrance」箭头 ↓→↑（按设计图指向室内）。
- 缺陷 4 吧台位 T13/T14/T90/T91 与普通桌无区别：`.plan-table.shape-counter` 改明确宽条——min-width 112px、单行横排（flex-direction:row）、高 34px、底边加粗 4px（台面前缘）。
- 缺陷 5 二楼包厢框与大厅框中部交叠：区域框横向内边距 8→5（包厢点云右界 28 与大厅点云左界 39 间隔仅 11，两侧各 8 必交叠；改 5 后两框脱开 1 个百分点；纵向内边距仍 7）。
- 坐标变更生效方式（与 v91 同口径）：代码上线不改库内坐标，须在桌台页走一次「导入座位图」（预览→执行）把新坐标写进 dev 库；本轮已由验收方在 v91 导入过一次，本次坐标变更需再导入一次才在页面生效。
- 自查：本地 harness（抽取 tables.js 真实 drawPlan + 真实 tables.css + 标准数据集，沙盒 Chromium 渲染）两层实拍存 `~/workspace/hupan-redesign-v2/evidence-tables-redesign-v91/fix92-plan-1f.png / fix92-plan-2f.png / fix92-2f-se-terrace-closeup.png`：东南露台一带芯片全部分开、地标两层齐全且完整、入口 ↑、吧台宽条明确、包厢/大厅框脱开。全量 59 个测试文件全绿。
- 状态：已提交待验（dev 自动部署 hupandev）；生产未动。线上页面终验（导入后实拍）由独立验收方复核。

### 2026-12-31 v91 桌台管理重设计 + 扫码自动开桌 + 结账自动清台（Beta 2026-12-31 22:44 拍板、22:46 追加第 9 条；资源钉 90→91；仅 dev 线）

- 契约：`~/workspace/proactivity/hupan-tables-redesign-contract-2026-12-31.md`（9 条）。设计图原件：`~/workspace/user/media_library/image/image-d64009ea.png`（一楼座位图）、`image-c6992cf8.png`（二楼座位图）、`image-ced3b45c.png`（改前桌台页）。
- A 平面图：坐标仍存数据层（`dining_tables.pos_x/pos_y`，标准数据集 `dist/server/seating-data.js` 为源），75 桌坐标按座位图逐桌重排（北向：一楼日料吧台北/开放厨房西/大厅居中/露台环东+南/入口南中；二楼包间西/酒吧吧台北/大厅居中/T59 厅南长桌/露台环东+南）。桌台页改平面图优先默认视图（1F/2F 页签），列表退次级（筛选/搜索/卡片动作不变）；图上加地标（日料吧台、开放式厨房、入口、酒吧吧台、哈利法塔景观方向），桌形按桌型与容量区分（吧台位宽条、T59/T27 长桌、包间大圆角、≥6 人厅/露台桌圆桌），用餐中芯片直显开桌时长（列表接口 since）与本餐次金额/单量；露台区域框取消（环绕布局包围盒会盖住大厅）。点桌详情面板与全部既有动作保留。注意：dev/生产库内坐标需执行一次座位图导入（桌台页「导入座位图」）才更新到新排布，代码上线本身不改库内坐标。
- B 扫码自动开桌：耦合点在 `service.js submit()`——原口径要求 code 与 dining_id 精确匹配现行餐次，无餐次即 table_closed，顾客端 orderingBlocked 也以 table.open 拦截。现改为：只读核桌码（无效/停用/轮换仍 table_closed）→ 金额/库存/时段校验全过后、入账前由 `tables.js guestAutoOpen()` 自动开台（与员工开台同一事件+审计口径，actor=下单顾客，竞态落败方并入胜者餐次）；餐次已存在时未带 diningId 的扫码单凭桌码并入、带不匹配 diningId（旧餐次残留购物车）仍拒；桌未开台却带旧餐次号同样拒。校验失败的提交不产生开台事件。自提/配送不触发。顾客端：未开台不再拦截下单，绑桌提示与桌台信息改「提交订单时自动开台」，下单成功后自动刷新桌态拿新 diningId。
- 第 9 条结账自动清台：`tables.js autoClearIfSettled()`——餐次内订单全部终态、已完成单全部结清（settlement_order_state.settled=1 或平台已付）、且餐次至少有一单时，自动写 clear 事件（actor=auto:settlement）关餐次、吊销桌客凭证、发 cleared 提醒，与员工清台同一口径。挂钩点为 `service.js changeOrder` 的终态流转（含取消审批分支与顾客拒运费撤单）；空餐次（员工预开 0 单）不自动清；自动清台失败不影响订单动作本身，手动清台兜底。
- 回归：新增 tests/v91-tables-redesign-test.mjs（自动开桌全链、拒扫四边界、失败提交不开台、自提不触发、结清→自动清台→同桌再扫码新餐次、拒单后自动关餐次、员工预开/手动清台保留、平面图数据与前端渲染断言）；shift-test 原「手动清台成功」断言按第 9 条新口径改写（自动清台后旧版本手动清台 409、手动开台仍可用）。全量测试文件全绿。
- 状态：已提交待验（dev 自动部署 hupandev）；生产未动。真链自查（dev 环境顾客下单→图上变用餐中→结账→自动恢复空桌→再扫码）与平面图实拍对照留待独立验收。

### 2026-12-31 v90 键盘遮挡第二轮（Beta iPhone 真机判定 v89 不通过后重修；资源钉 89→90；仅 dev 线）

- v89 失效根因（逐项核实）：① 判定链断裂——syncKeyboardViewport 以「稳定高−可见高>80px」为唯一开合条件，而 visibleViewportHeight() 先读 window.visualViewport，仅在其缺失时回退 Telegram.WebApp.viewportHeight；iOS 的 visualViewport 恒存在（scale=1），且 Telegram iOS 的 WKWebView 中软件键盘不收缩 visualViewport、也不动 innerHeight，于是差值恒≈0、body.kb-open 在真机上从未加上、--hp-visible-height 从未写入。viewportChanged 监听虽在，回调读的仍是同一块不动的表。桌面模拟里 visualViewport 会动，所以 v89 自查假绿。② 隐藏目标本身没错：body.kb-open #app-controls 指向 index.html 的 <footer id="app-controls">，其内含 <nav id="main-nav"> 五项导航与 #menu-basket，特异性亦足够——错在 class 从未到达。③ 青瓷与订位是同一机制：#qing-form 与订位字段都是单一滚动容器 #app 内的流式元素（telegram-apple 下 body 为 grid：#app 1fr 可滚 + footer auto 行、position:static），均无 fixed 输入栏；键盘弹起时网格高停在稳定高，iOS 把可见区上移，footer 行恰停在键盘正上方，青瓷表单在长对话末尾被双重挤压而全不可见。
- v90 改为三路冗余信号（任一成立即开）：① visibleViewportHeight() 改为先读 Telegram 原生 WebApp.viewportHeight（随键盘升降），visualViewport 降为回退；viewportChanged 复跑同步，且稳定态回到全高时清 kbFocusHeld（键盘被划掉收起、字段仍聚焦也能恢复导航）。② 硬规则：任意可编辑字段 focusin 即置 kbFocusHeld 并立刻加 kb-open，不查任何高度阈值；focusout 到非字段才清除。③ 打开时 --hp-visible-height 写入 Telegram 可见高度（px，非 dvh/vh），根容器（body 网格）高度 min(100dvh, --tg-viewport-stable-height, --hp-visible-height) 由此驱动，#app 随之等高可见区；聚焦字段 scrollIntoView，+320ms 再跑一程居中pass（键盘动画落定后）。CSS 冗余：kb-open 除 #app-controls 外点名 #main-nav{display:none}，订位吸底提交条 .res-submit-bar 在 kb-open 时 bottom 落到 12px。
- 回归：新增 tests/v90-keyboard-round2-test.mjs（指标读取顺序、硬规则开合表达式、视口变量驱动根容器、导航本体隐藏断言）；v89/optimization/v81 钉断言同步 90；全量 57 个测试文件全绿。
- 自查（本地 rig，证据 ~/workspace/hupan-new-pack/evidence/customer-3fixes-v89/ r2- 前缀 + r2-state-log.txt）：390×844、Telegram iOS 桩（viewportHeight 可控）。菜单搜索与桌码输入两处实测：A 仅聚焦、TG 高度纹丝不动（精确复刻 v89 失效场景）→ kb-open=true、导航 display=none；B TG 高度降到 508 → --hp-visible-height=508px、body/app 高 508、聚焦框矩形完整落在可见带内、截图中导航消失且输入框带焦点环完整可见；C 失焦+高度恢复 → kb-open 摘除、变量清除、导航恢复 grid 显示。青瓷/订位输入框在 rig 内为登录墙后元素（file:// 镜像无法完成 Telegram 登录，与 v89 轮同一限制），未取得聚焦截图；两者与已验输入同为 #app 流内字段、走同一套文档级 focusin 监听，代码路径一致。真机判定仍归 Beta iPhone 复核（订位/桌码/青瓷三处）。
- 状态：已提交待验（dev 自动部署 hupandev，线上核对 data-release=90）；生产未动。

### 2026-12-31 v89 顾客端三项修复（Beta 2026-12-31 21:39 拍板，附 iPhone 实拍；资源钉 88→89；仅 dev 线）

- 首页移除「湖畔招牌」区块：gallery.js 删除 homeSignature() 与 home() 中的整段 section，app.js 删除对应的 #home-signature 局部刷新调用；首页其余区块（状态行/服务入口/青瓷入口/到店指南/频道）与菜单页点菜不受影响。v63/v66 两处招牌断言按新决定改写。
- 底部导航偶发不显示（根因）：① 链接只在 render() 最尾端由 drawNav 注入，且被「语言未变就不重建」的门闩把关——任一页面模板在 drawNav 之前抛错，#main-nav 即整场保持 :empty{display:none} 的空导航；② 平台识别只读 hash 里的 tgWebAppPlatform，query 启动（直达链接类入口）时先落入非 Apple 布局，固定底栏锚在过高的布局视口上、被推出可见区，且要等异步 SDK 到位才纠正。修复：render() 开头先 drawNav、drawNav 在导航为空时必重建、mountApp 启动即画一次、telegramLaunch 平台识别兼读 query 参数。
- 键盘遮挡输入框（根因）：旧 updateKeyboardViewport 只监听 visualViewport resize 单信号、只缩高度不清状态，且从不把聚焦输入框滚入可见区——青瓷输入框在长页底部时缩高后仍在不可见带，导航则浮在键盘上方盖住表单。修复：新增 syncKeyboardViewport 状态管理——visualViewport resize/scroll + focusin/focusout + Telegram viewportChanged 三路信号，以「有聚焦输入框且稳定高−可见高>80px」判定键盘开合；开时 body.kb-open 隐藏底部控件（dining.css）、telegram-apple 网格高收缩到 --hp-visible-height=可见高、聚焦框 scrollIntoView({block:'nearest'})；合时 class 与变量全部清除。覆盖订位表单、桌码输入、青瓷输入、菜单搜索。
- 回归：新增 tests/v89-customer-3fixes-test.mjs；optimization/v81 钉断言同步 89；全量测试绿。
- 状态：已提交待验（dev 自动部署 hupandev）。iOS 真机键盘行为（Telegram iOS WebView 的键盘动画与 visualViewport 时序）无法在本地 rig 完整复现，条目 3/4 的真机判定留待 Beta iPhone 复核与独立验收。

### 2026-12-31 v87 删除旧 40 桌 + 营销编辑器空正文修复（Beta 2026-12-31 16:26 拍板；资源钉 86→87）

- 删除旧 40 桌（生产数据，Beta 明确授权）：对象为 v86 导入 75 桌之前的旧桌（id 01–40）。执行前全量备份 115 桌至 Mac /tmp/hupan-d1/backup-tables-pre-v87-delete-20261231.json（VM 副本 ~/workspace/hupan-v87-delete/）。引用核查：guest_orders/guest_reservations 的 table_id 为纯文本无外键，历史单展示直接用 table_id 文本、预约页 area 为优雅降级（table?.area||''），硬删不破坏历史页；旧桌关联订单 10 条全终态（9 completed + 1 cancelled）、预约 2 条全 cancelled、无 seating_policies。旧 05 桌遗留一个无单幽灵会话（开台后从未下单），按清台口径先清会话（留 dining_table_events clear 痕，actor=deployment-v87）再删。删除后核对：总数 115→75、旧 40 残留 0、分区计数与标准数据集逐项一致（GF_HALL 11 / GF_JAPANESE_COUNTER 2 / GF_TERRACE 17 / FF_HALL 9 / FF_BAR_COUNTER 2 / FF_PRIVATE_ROOM 4 / FF_TERRACE 30）、75 桌全启用、历史订单 table_id 关联 10 条未丢；实测旧桌码查绑桌接口返回 404 table_not_found、新 T1 码返回 200。dining_table_events 中旧桌 78 条审计日志按日志完整性保留未删。
- 营销编辑器空正文修复（分支 feat/muse-marketing-empty-body 合入）：「发布前检查」第一项文案随标题/正文真实状态变（任一为空含纯空格显示「尚未填写标题与正文」）；保存时前端先拦，明确提示并聚焦缺失字段，不再静默失败；服务端校验不变。回归 tests/v87-marketing-empty-body-test.mjs。
- 状态：已提交待验（执行方自测证据见本轮报告），独立验收另行执行。
- 上线后修正（同日）：VM 实测发现营销表单原生 `required` 会抢先拦截 submit 事件，cefa16f 的保存提示在真实浏览器里不触发（只有原生聚焦、无明确提示）。已给 form#compose 加 `novalidate` 让 JS 守卫接管（提交 06e0741，纯 HTML 改动、版本钉不变），复测 toast「标题和正文都要填写后才能保存草稿。」正常弹出并聚焦标题；回归测试已补 novalidate 断言。

### 2026-12-31 v86 配送费预估展示（Beta 2026-12-31 拍板；资源钉 85→86）

- 背景：此前配送结账页只显示「配送费待员工核实」，顾客下单时看不到含运费总额（全功能测试发现 2）。Beta 拍板改为下单即显示预估，费率口径为餐厅官方：≤15km 50 AED、>15km 100 AED、Dubai Creek Harbour 满 300 免运、20km 内满 500 免运。
- 实现（顾客端 dining.js，纯展示）：配送结账表单新增「运费预估 · 以员工核实为准」区——区域三档（云溪港/市内其他区域/其他可配送区域，与员工核单 zone 口径同名同义）+ 距离两档（≤15km/15–20km），即时算预估运费与预估总额（应付+预估运费，运费不计 VAT，与核定后总额构成一致）。deliveryEstimateFils 与服务端 deliveryQuote 员工核定路径逐项同价（免运：creek 且小计≥30000 fils，或非 other 区域且小计≥50000 fils——服务端 city 标记即「云溪港或市内」；基数为优惠前菜品小计，与核单 quote 的 subtotal 一致）。
- 不变项：预估字段在 sendRequest 提交前剥离、不进载荷；服务端提交仍 fee 待核、expected_total 不含运费；员工核单按实际距离修正、顾客同意/不同意最终总额的兜底流程原样保留。
- 回归：tests/v86-delivery-estimate-test.mjs（14 组费率/门槛矩阵 + 与 deliveryQuote 交叉核对 + 接线静态断言）。

### 2026-12-31 v85 堂食提交时间口径修复（全功能测试收官轮；资源钉 84→85）

- 疑似缺陷定位（双端全功能测试 B1）：绑桌堂食结账提交被横幅「请选择营业时段内的未来时间」(outside_hours) 拦下。逐层核实：前端无此校验、堂食表单无时间字段；服务端 submit() 对堂食根本不读顾客提交的 date/time（day/time 恒取迪拜当前时刻）——所谓「自提残留时间污染」不是直接机制。真因：服务端对堂食单也做 serviceDate(当前时刻) 服务窗口校验，打烊后/凌晨/截单后当前时刻不在任何窗口内即整单拒绝，而餐次已由员工开台、顾客已绑桌，报错文案又是自提口径，顾客无处可选时间，形成死胡同。
- 修复：schedule.js 新增 currentServiceDay()——先按当前时刻精确匹配服务窗口；不在窗口内时回落到最近一个已开始营业的营业日（打烊日不作回落目标，两天内无已开始营业日仍返回 null 维持拦截）。service.js submit() 堂食分支改走 currentServiceDay，自提/配送分支不变（仍 serviceDate 严格校验顾客所选 date/time）。堂食单 service_day 在跨零点时归属上一营业日，与 POS 号/日结按营业日归集的既有口径一致。
- 回归：tests/v85-dinein-service-day-test.mjs（同会话先自提后堂食、载荷带残留 date/time、提交时刻为打烊后 00:30 → 堂食成功且 service_day 回落；营业内堂食不回归；自提/配送窗口外时间仍 409）。修复前该测试在堂食阶段实测 409 复现，全量测试绿后合 main。

### 2026-12-31 v84 青瓷订金问答 + 概览自动刷新（全功能测试续测轮；资源钉 83→84）

- 青瓷订金问答（分支 feat/muse-qingci-deposit-fix @ 55b31d0）：订金退款/规则问法命中 v78 不可退政策（首句给口径），不再复读包间低消或误入订位；回归 tests/qing-deposit-intent-test.mjs。
- 经营概览新单不刷新（F 项建议 1–4，总控批准；建议 5 厨房计数口径经 Beta 定版维持现状，见下条）：operations-ui.js——①轮询/渲染守卫拆分（tick 无条件拉数，文本输入中只跳过列表重绘，计数/角标照更；details 与 select 焦点移出拦截）②visibilitychange/pageshow/focus 回前台补刷 ③api() 加 10 秒 AbortController 超时并由 finally 释放 loading 锁 ④hpQueue 由 localStorage 改 sessionStorage（待核计数本就独立于筛选，未动口径）；回归 tests/v84-overview-refresh-test.mjs。全量测试绿后合 main 上线。
- 厨房版概览计数口径（F 项建议 5，Beta 2026-12-31 04:11 定版）：维持现状——厨房角色的经营概览只看备餐批次，不附带全店待核计数。此为定版设计、不是缺陷，后续勿再按缺陷提出或顺手「修复」；如需变更，先经 Beta 重新拍板。F 项建议 5 到此关闭，修复二范围以建议 1–4 为限。

### 2026-12-31 v83 双端丝滑切换（Beta 2026-12-31 02:34 截图 + 02:37 录屏反馈；资源钉 82→83）

- 录屏四点根因与对应修法：①点桌台管理瞬间侧栏消失、顶栏塌成深绿横条、EN 漂移——岗位外壳（role-nav）原在页尾、等 DOMContentLoaded 才注入，旧顶栏（.hp-legacy-nav）在此之前可见且 body 无外壳几何预留；修法：role-nav 脚本前移到 `<body>` 后第一位且 body 存在即同步 init 建壳，auth-gate 首绘给 `<html>` 加 `hp-shell-site`（CSS 首绘即隐藏旧顶栏）+ `hp-preverified` 时按外壳几何预留 padding（桌面左 224px/手机底部），外壳插入前后零位移。②桌台页标题与按钮重叠——同①的几何后生效所致，随①消除；桌台板改为静态先行 + 网格 spinner。③operations 先空白一行「正在验证 Telegram 管理员身份…」再分三段蹦入——状态行文字占位 + 工作区整块 hidden + 外壳最后注入；修法：状态行清空、订单列表区内置 spinner、外壳同步先行（数据仍为单个 overview 请求整块 draw）。④settlement 首绘顶栏错位、launch#loyalty 闪「正在验证员工权限…」——同①③；收银改为静态 #bookSpin 承接首拉、同步期间不再整本 hidden；launch 状态行清空 + #launchSpin 承接验证期。
- 统一加载组件：`admin.css` 新增 `.hp-spinner`（深绿轨+金弧，34px/16px 两档）与 `.hp-spinbox/.hp-spin-overlay/.hp-spin-inline`；`auth-gate.js` 新增 `hpSpin`（show/hide/wrap，默认 150ms 延迟防闪）与 `hpCache`（sessionStorage `hpDataCacheV1`，默认 TTL 60 秒，只存业务列表数据、绝不存权限，退出登录经 hpAuth.clear() 连带清除）。各页文字占位清零：reservations（#message「正在加载」+ #board 整页 hidden）、finance（「正在读取…」+ #book hidden）、settlement（「正在核对…」+ 同步中整本 hidden）、tables（「正在读取桌台…」+ 历史弹窗「正在读取…」）、audit（「正在验证老板/店长权限…」+ 面板 hidden）、launch（「正在验证员工权限…」+ 菜单历史「读取中…」）、marketing（「正在验证员工身份…」/「正在读取频道状态…」，且活动与图片改并行拉取）、operations（状态行 + KPI「读取桌台中…」）、staff（状态行）；三页 authSkeleton 的文字条统一换品牌转圈。
- SWR 接线：reservations 按 `res:<date>:<offset>`、finance 按 `fin:<参数>`、tables 按 `tables` 缓存最近响应，命中先渲染秒开、服务端结果回来替换并回写缓存；预约写后/手动刷新/分配前重查走 bust 跳过缓存渲染，桌台 15 秒自动刷新走 quiet 不挂转圈。服务端预约 overview 本已 Promise.all 并行，无串行可改；营销 status→campaigns→images 串行链已改并行（campaigns 与 images）。
- 顾客端同口径：`style.css` 新增同款 `.hp-spinner/.hp-spinbox`（复用既有 hp-spin keyframes）；菜单目录等待面板改纯转圈（保留 .loading-state 类供 index.html 看门狗识别）、桌台确认改行内小转圈、账号登录确认与登录码「正在连接」改转圈、青瓷等待回复改小转圈、App 启动页改转圈 + 视觉隐藏文案。目录 SWR 沿用既有机制（服务端内嵌目录或 localStorage 快照同步先行 + refreshCatalog 后台刷新，90 秒内不重拉），未改其口径；切页不丢购物车口径与 v82 一致（SPA 内视图切换、本次未动购物车状态）。
- 回归：新增 `tests/v83-smooth-test.mjs`（spinner/外壳预留静态口径、role-nav 前移位置、文字占位清零清单、外壳静态先行、SWR 接线、hpSpin/hpCache vm 行为、顾客端口径）；全量测试绿（见提交说明）。双端 GUI 实测（VM Telegram + Mac 逐页连点截图）由总控另行安排：验收要点为切换全程侧栏/顶栏不消失不漂移、中间态只有转圈、operations/launch 列首批必验、顾客端底部导航逐页 + 切页不丢购物车。

### 2026-12-31 v82 顾客端干净路由（Beta 2026-12-31 02:29 要求；已合入 main，资源钉已 bump 81→82）

- 路由映射：home `/`、menu `/menu`、reserve `/reserve`、青瓷（ai）`/qingci`、我的（member）`/account`、cart `/cart`、checkout `/checkout`、orders `/orders`；子状态复用主视图路径（detail→/menu、login→/account、order→/orders、tea→/reserve、sandbox→/checkout），子状态仍由 history.state 携带。
- 服务端 `dist/server/index.js`：新增 `CUSTOMER_ROUTES` 集合，GET 命中即走 `guestApp`；`guestApp` 改为按根文档取资产（干净路径无对应静态文件）；机器人菜单按钮改干净路径（`SITE+'/menu?from=tg'` 等）。管理端独立页（/tables、/reservations 等）与顾客路由不重名、互不影响。
- 前端 `dist/client/app.js`：新增 `PAGE_PATHS`/`PATH_PAGES`/`pageFromPath()`/`pageUrl()`；`pageHref` 改产干净路径（保留 table/from/campaign/staff 等查询参数、去掉 view 与 tgWebAppStartParam）；`go()` 未显式给 url 时按目标视图生成干净 URL（底部导航与页内跳转切换即同步地址栏，前进/后退沿用既有 popstate 状态恢复，并新增无状态首条目按路径定位的兜底）；启动定位先按 pathname、再回落 `?view=`，干净路径直达时 replace 不重复推条目；底部导航全项走 pageHref（菜单项不再用 `#hp-menu`，点击改走 openMenu 保持刷新目录口径）；`render()` 按视图设置 document.title（双语，如「预订 · HU PAN」）。
- 兼容：旧 `?view=`、`#hp-menu`（首页 gallery 入口仍在用）、startapp 深链（home/menu/reserve/ai/member/tea 与活动 c_ 链接）、`?table=` 桌码、`/stafflogin`//staff-login 全部保留可用；营销活动链接（marketing.js）仍发 `?view=` 口径靠兼容层承接，未改。购物车/草稿为 sessionStorage+内存态，SPA 内切换不丢；直达 /menu 未绑桌时沿用现有绑桌逻辑。
- 回归：新增 `tests/v82-customer-routes-test.mjs`（服务端七路由 200+目录注入、旧入口、管理端不被吞、前端静态口径）；全量 50/50 绿。**合并时必须同步 bump 资源钉 81→82**，否则 Telegram WebView 会缓存旧 app.js。

### 2026-12-31 v81 切页闪登录卡根本修复 + 侧栏滚动条隐藏 + 改名（Beta 2026-12-31 02:21/02:23/02:24）

- 根因：会话为 cookie 制，各管理页各自 fetch `/api/staff/me` 独立验证、无共享引导无跨页缓存，role-nav 另再验一次才渲染侧栏；且 marketing/operations/staff 三页 `#locked` 登录卡在静态 HTML 默认可见（studio 默认 hidden），首绘必闪登录卡，marketing/staff 还要串行等第二个接口才隐藏。
- 修法（共享机制，非逐页补丁）：新增 `dist/client/auth-gate.js`，全部 10 个管理页在 `<head>` 同步加载。同步读 sessionStorage `hpStaffAuthV1`（仅 id/label/role 展示身份 + 时间戳，TTL 10 分钟，绝不存 permissions）→ 命中给 `<html>` 加 `hp-preverified`，CSS 首绘前隐藏骨架与登录卡；立即发起全页唯一 `/api/staff/me`，`hpAuth.verify()` 向页面脚本与 role-nav 返回同一 Promise（去重）；成功刷新缓存，401 清缓存并撤预验证类，登录页落地清缓存，各页退出登录时亦清。role-nav 改为缓存先行渲染外壳、实时结果校正、401 撤下；marketing/operations/staff/launch/tables 改走 verify()，命中缓存先展开工作区骨架，只有校验明确失败才显示 `#locked`（三页该卡改默认 hidden + 新增统一品牌骨架屏 `#authSkeleton`，文案「正在加载工作台…」无登录字样）。finance/settlement/reservations/audit 本就以数据接口 401 回落登录链、无默认可见登录卡，仅接入共享引导统一口径。安全边界：缓存只作展示与骨架先行，权限判定仍用实时 verify() 结果，服务端校验不变；无会话直开 URL 仍落登录提示。
- 侧栏滚动条：`.hp-shell-nav`/`.hp-shell-sheet` 加 `scrollbar-width:none` + `::-webkit-scrollbar{display:none}`（Beta 02:23）；内容区 `.hp-table-wrap` 等功能滚动条保留（测试有反向断言）。
- 改名（Beta 02:24）：清除全站「驾驶舱」字样（含注释与测试断言文案）。role-nav 胶囊改「Hupan 经营后台」品牌行 + `<small>` 角色副标题（ROLE_NAMES：老板/店长/副店长/主管/副主管/领班/收银/服务员/收银兼服务员/厨房/营销 + 本人 label）；operations 工作区标题老板/店长改 `Hupan 经营后台 / Hupan Admin`；近7日面板改「经营数据 · 近7日 / Business data · Last 7 days」，驾驶舱 aria 改「经营数据」。内部类名 `hp-cockpit`、函数名 `drawCockpit` 为不可见标识符，未改（避免误伤样式/引用）。
- 回归：新增 `tests/v81-auth-gate-test.mjs`（静态口径 + vm 行为：去重只发一次请求、缓存不含 permissions、新鲜缓存同步预验证、过期不算、401 清缓存、登录页清缓存）；全量 47/47 绿。资源钉 80→81。

### 2026-12-31 v80 权限模型再定版（Beta 2026-12-31 02:02 拍板，覆盖 v78「老板只读」）

Beta 最新口径：「老板与店长都拥有此系统全部权限，完全同级，或者说就是两个老板、两个店长，有一个就行。」本版落地：

- **服务端**：`staff.js` 中 `rolePermissions.owner` 由只读集改回与店长相同的 FULL 全权集，删除 `OWNER_VIEW` 与 `canWrite` 角色写门；v78 为老板只读加的各处守卫逐处改回双角色同权——settlement/loyalty 的 canWrite 叠加门移除（写路径只按能力把关）、知识草稿门按能力自然放行（老板有 `knowledge_publish`）、改价核定（menu.js）、营业时间/取消审批/扩容审批（schedule.js）、订单审批与特权动作（service.js）、Bot 回调审批（index.js）、桌台配置与订金没收口径偏离守卫（tables.js）、员工管理层级守卫（staff.js：全权账号可管理任何账号含对方/同级，附加字段与 approved 审核同口径）均改为老板/店长同权。增授/收回机制（grants/revokes）保留，两人都可操作。
- **数据库不变量**：迁移 `0048_full_authority_guard.sql` 删除 0019 的 `keep_enabled_owner`，新建 `keep_full_authority`——「至少保留一个启用的全权账号（owner 或 manager）」：老板↔店长互转、停用其中一位均可，最后一个全权账号的降级/停用仍原子阻止（错误串沿用 `last_owner` 兼容服务端 409 与前端提示）。
- **前端**：员工页去掉「老板只读」全部文案与只读渲染（表单恢复、名单可编辑、角色下拉不再对店长隐藏老板/店长项）；role-nav 老板组补回「代录订单」；launch 页营业设置对老板可见、会员规则/券停用按钮对老板放行；operations 知识中心老板不再只读、订单取消审批/释放/POS 撤销按钮对老板显示；员工页停用失败提示改为「至少保留一位启用的全权账号（老板或店长）」。
- **播种脚本**：`tools/seed-initial-staff.mjs` 校验改双全权——删除「已有其他老板拒绝」（防双老板），改为播种后「防零全权」复核（至少一个启用的全权账号）；文案与 `--sql` 文件头同步。
- **回归**：新增 `tests/v80-permissions-test.mjs` 取代 `tests/v78-permissions-test.mjs`（已删除；v78 的老板写全 403 断言逐项改写为放行抽测，读可达/增减即时生效/默认不误伤覆盖保持）；`roles-test`、`staff-test`、`v77-access-test`、`v78-seed-initial-staff-test`、`notifications-test`（Bot 回调老板恢复可审批）、`launch-test`、`seating-v76-test` 的相关断言同步改写并逐处标注。全量 46 个测试文件通过。前端资源钉 v79→v80。现任老板 TG 7915864356 保持老板身份（同权后无需转店长）；店长席位仍由既有 test 店长担任，现状不变。

### 2026-12-31 首位老板/店长数据库播种（Beta 2026-12-31 00:36 拍板；播种校验口径已由 v80 更新，见上节）

原「频道创建者认领老板」引导产生不了首位店长。Beta 定版：**正式部署时直接在数据库播种老板与店长两人**。实现：`tools/seed-initial-staff.mjs`（无新迁移；真实 Telegram ID 为部署参数，从环境变量/命令行读取 `OWNER_TG_ID/OWNER_NAME/MANAGER_TG_ID/MANAGER_NAME`，四参必填、缺参报错且不落库；不写死进任何迁移/代码）。支持 `--db <sqlite>` 直连本地库与 `--sql` 生成 SQL 供远程 D1 经 wrangler 执行两种模式。播种按 Telegram ID 幂等 upsert：两人 `review_state='approved'`，重跑不产生重复行、不覆盖已有 `grants/revokes/scope/station` 档案；~~库中已有其他老板时拒绝执行（防双老板）~~（v80 已改为防零全权复核，全权账号可并存）；认领逻辑保留但已播种老板后 `mayOpenStaff` 恒拒绝再认领。正式部署步骤（先迁移 → 跑播种 → 再开放使用）已写入 README「开发、测试与部署」。餐厅员工 Telegram ID 仍待餐厅提供（待提供信息清单），拿到后部署时填入参数即可。回归：`tests/v78-seed-initial-staff-test.mjs`（播种后老板/店长同权可建员工、幂等、缺参不落库、认领不产生第二老板、SQL 模式可执行）。

### 2026-12-31 v78 四项拍板落地（本地集成分支，未部署、未 push；Beta 2026-12-31 00:07 拍板）

1. **E-P2-01 修复**：`service.js` notify() 与 `schedule.js` 预约通知发送前校验 Telegram id 为纯数字；桌客合成 id 不再以 NaN chat_id 误发，`guest_notice` 记 `skipped`（原误报 `failed`）。回归：`tests/v78-table-guest-notice-test.mjs` + E 复现脚本验证零发送。
2. **VAT 启用**：定价默认 `vatEnabled=true`、`vatRateBps=500`（菜单价不含税、结账另加、无服务费）。税基=小计−优惠（不含配送费）、half-up 舍入，沿用 `pricing.computeTotals`；关闭通道保留（老板/店长经 `POST /api/operations/pricing`）。顾客端 `dining.js` 期望总额改走 `payableFils()`（与服务端同口径），结算页分行展示小计/优惠/VAT/配送费/应付总额，未启用时不显示 VAT 行；旧单 legacy 金额不变。回归：`tests/v78-vat-enabled-test.mjs`（堂食/自提/配送/优惠券四场景口径对齐）。
3. **权限模型定版（其「老板只读」部分已被 v80 取代，见顶部 v80 条目）**：当时定版：店长为系统最高权限、老板只看不管（只读能力集，一切写操作服务端 403）；新岗位（副店长/主管/副主管/领班）ROLE_MATRIX 草案值转为正式默认；增减机制：`staff_access_profiles.revokes_json`（迁移 0047），effective=(默认 ∪ grants) − revokes，收回立即生效（此机制 v80 保留）；独立收银授权 `cashier_collect` 仍可按人授予。回归文件 `tests/v78-permissions-test.mjs` 已由 `tests/v80-permissions-test.mjs` 取代。首位店长经数据库播种的引导口径不变（见播种节）。
4. **订金没收定版**：「一旦支付，不可取消；顾客违约不退。」可收订金政策 `forfeiture` 由 `undefined` 定版为 `non_refundable`（迁移 0046：存量可收政策回填 + 预约确认快照列 `guest_reservations.policy_forfeiture`，旧快照不回写）；系统仍不自动扣款（订金线下/POS 登记）。顾客预约卡、员工端政策与预约视图均双语明示「订金一经支付不可取消、取消或未到店不予退还」。回归：`tests/v78-deposit-forfeiture-test.mjs`。

迁移链新增 0046、0047（分段号 [46,99] 总控段，`tests/muse-integration-migrations.mjs` 审计已同步）。前端资源钉 v77→v78。全量 44 个测试文件通过。未部署、未 push，线上仍为 v76。

### 2026-12-30 v77 五域并行开发集成（本地集成分支，未部署、未 push）

五域分支（权限 C 0026 / 菜单品牌 D 0031 / 桌位预约 B 0036–0040 / 交易结算 A 0041 / QA E）已按 C→D→B→A→E 合入 `feat/muse-hupan-v76-integrate` 并完成总控接线：品牌档案路由、桌客凭证优先识别、收银门按 `cashier_collect` 分离（兼容 financial_view）、清台/换并桌显式撤销桌客凭证、公开目录透出 VAT 展示字段、顾客预约偏好区域。行为变更摘要见 README「v77 行为变更」。迁移链 0000–0041 空库全链与 0025 旧库升级演练通过（E 的 muse-integration 演练已按分段编号契约适配）；全量 39 个测试文件通过。注意：集成分支的 dining_tables 已扩展为 13 列，测试夹具写该表须用显式列名。VAT 开关默认关、岗位草案未启用、自助草稿禁售、订金没收规则未定——均保持关闭/草稿，待门店确认。未做真机（iPad/Telegram）验收，未部署，线上仍为 v76。

## 历史维护更新

以下审计主体保留接手时的历史基线。本次已将青瓷 AI 改为统一读取 `QING_AI_BASE_URL`，生产配置为 `https://modelflare.dev/v1`，供应商域名不再写死于运行时代码。小程序和机器人私聊共用该配置。

已修复旧 Worker 兼容日期不支持 `redirect: "error"` 导致调用前失败的问题。改用 `manual`，跳转响应按失败处理，密钥不会随跳转发送。线上部署探针已获得真实回复及 4,109 tokens 用量，临时探针密钥随后删除。六组本地测试全部通过，新增配置地址、HTTPS 校验、禁止跳转和已登录聊天接口覆盖。未通过真实 Telegram 客户端复测完整会话，也未切换 live 或发送频道消息。

## 0. 一页结论

**这个项目是“功能完整度很高、产品判断相当克制的试运营系统”，但当前交付物是公开 release 快照，不是一份可以直接独立部署、长期维护的完整工程交接。**

已验证的事实：

- 6 个本地测试全部通过（Node 24.13.0），核心金额、库存、优惠券、收款/退款、积分、知识发布、AI 配额等规则在 SQLite 触发器 + 应用层 + 测试中有相当扎实的兜底。
- 线上参考站可访问，仍是 **trial 模式**（`/api/commerce/catalog` 返回 `live:false`）；线上 `app.js` 与本仓库字节一致，说明当前线上前端与这份快照同源。
- 项目**不是**一个简单 demo：有 Telegram 鉴权、员工角色、运营后台、上线开关、财务/CRM、会员/优惠券/评价、知识库、AI 管家、营销发布和系统化测试。
- 但项目**还不具备**独立换域名部署、直接开放 live、公开商用或安全长期维护的条件。

| 维度 | 判断 |
|---|---|
| 产品 | 单店、迪拜时区、中英双语；顾客端 + 员工端 + Telegram + AI + 营销，功能面完整。当前以 trial/模拟为主。 |
| 技术 | 单个 Cloudflare Worker + D1 + R2 + 静态资源；无框架、无 npm 运行时依赖，Vanilla JS。 |
| 代码可维护性 | `dist/` 是唯一可执行“源码”，可读但没有原始 `src/`、构建链、source map、CI、锁文件；能改，但必须按“改发布产物”的方式管理。 |
| 独立部署 | **当前不行**：`SITE` 写死、Wrangler 缺 `name`/`migrations_dir`、D1 id 为占位符；本地 POST 也因 Origin 校验失败。 |
| 线上状态 | 可访问，trial；真实 D1 数据、生产配置、旧站归属尚未核对。不能把“能看到页面”当作可接管。 |
| 上线/收款 | live 模式只支持到店/自取 + 店内收银登记；真实线上支付、live 配送、真实 USDT 均未实现。 |
| 素材/许可 | 53 张图片全部是空白占位，视频不在仓库；无顶层 LICENSE；公开可见不等于可商用。 |
| 安全 | 在可读代码与现有测试范围内，未发现无需交互的直接越权/注入；最高风险是员工/owner 登录的“批准链接”社会工程接管，以及 owner 单点、无撤销访客会话、无限流。 |
| 测试 | 6/6 通过，但没有测试 `index.js` 的登录/会话/路由/webhook，所有外部服务均为 mock，无 E2E。 |

### 建议的接手动作（按顺序）

1. **先冻结和保全**：打 tag/备份；导出生产 D1 和 R2 清单；收集所有账号、域名、Bot、频道、AI key 的归属；确认是否存在原始私有源码与素材授权。
2. **先做 staging，不动生产**：把 `SITE` 改为部署变量，补齐 Wrangler 配置，用全新 D1/R2 和**独立测试 Bot/频道**跑通；不要直接对生产库重跑迁移。
3. **把“能改”变成“可安全改”**：补 `package.json`/锁文件、Worker 入口测试、登录/Origin/webhook 测试、CI、deploy dry-run。
4. **上线前关掉 P1**：先改员工/owner 登录模型，补 owner 恢复、备份/监控、隐私与数据删除流程、限流和权限口径。
5. **素材与授权到位后再做对外演示/上线**；开发优先修可感知的 UX 缺陷，再讨论配送、真实支付、WhatsApp、OCR、积分兑换等新功能。

> **三不要**：不要把“测试全绿”当作认证安全证明；不要把 `dist/` 当普通可重建产物直接大改；不要在备份、迁移基线和账号归属确认前动生产库或切换 live。

---

## 1. 当前基线（已验证）

| 检查项 | 结果 | 证据 |
|---|---|---|
| 运行时 | Node `v24.13.0`；`node:sqlite` 仍打印 ExperimentalWarning | 本次执行 |
| 测试 | 6/6 PASS：`launch-test`、`operations-test`、`qing-ai-test`、`qing-knowledge-test`、`sandbox-payments-test`、`staff-test` | `for f in tests/*.mjs; do node "$f"; done` |
| 数据模型 | 11 个迁移；26 张业务表、15 个显式索引、12 个触发器、4 个外键 | Node SQLite 全量执行；详见[数据审计](docs/audit/data-deployment.md) |
| 迁移可重放性 | 全新库 0000–0010 可一次应用；重跑在 `0008_launch.sql` 报 `duplicate column name: mode` | Node SQLite 与本地 D1 均复现；`0009`/`0010` 也有 `ALTER TABLE ADD COLUMN` |
| 本地 Worker | Wrangler `4.177.0` 在临时副本补 `name`、`migrations_dir` 后可本地迁移并启动；`/`、`/operations` 200；catalog 可读 D1 | 细节见[数据审计 §2.4](docs/audit/data-deployment.md) |
| 本地 POST | 在 `http://127.0.0.1:8793` 发 POST 返回 `403 origin`；只有使用生产 Origin 才进入鉴权（401） | 证明 `SITE` 硬编码同时锁死本地开发 |
| 线上参考站 | HTTP 200；`/api/telegram/config` → `configured:true`、`hupan976bot`、`@HUPANDDUBAI`；`/api/commerce/catalog` → `live:false`、10 个商品 | 2026-12-26 只读探测；网络有抖动，仅一次成功核验 |
| 线上代码一致性 | 线上 `/app.js?v=22` 与仓库 `dist/client/app.js` 字节一致；线上 `/assets/hu-pan.mp4` 返回 200，而仓库没有该文件 | 只读比对；视频缺失的仓库/线上差异由此确认 |
| 访客认证手工验证 | 按 Telegram 规范自造签名，`verifyInit` 接受合法数据；301 秒过期、未来 61 秒、重复 key、篡改 cookie 均被拒；合法登录 200 并设置 HttpOnly/Secure/SameSite=Lax Cookie；错误 Origin 的登录 403；篡改 cookie 后 session 为 null | Lead 临时脚本通过 `handler` 调用；非真实 Telegram 客户端 |
| 登出 | 员工登出删除当前会话 token；访客登出只清 Cookie，旧 Cookie 在 24h 内仍可被服务端接受 | 临时探针 + 代码；属于已知设计取舍 |
| 仓库 | 2 个 commit（298 个文件在 release 中一次性加入）；无 `package.json`、锁文件、CI、LICENSE、原始 `src`；`upstream`/`origin` 都是公开仓库且同 SHA | `git` 与文件检查 |
| 密钥 | 当前树与可见历史未发现真实密钥；仅有测试占位；`.env.example` 全为空 | 详见[数据审计 §4.4](docs/audit/data-deployment.md)；历史只有 2 个公开 commit，不能保证更早历史安全 |

**尚未验证（不要默认成立）**

- 生产 D1 的实际 schema/数据/迁移记录，以及是否已有真实订单、客户 PII（本次只看到线上 catalog 为 trial，不代表生产库内容）。
- 真实 Telegram `initData`（本次是用自造 token 验证算法）、Bot API 的频道权限/置顶/通知送达、真实 WebView 的 Cookie/Origin/Back 行为。
- 真实 D1 的并发、触发器和 `batch` 语义；真实 R2 权限、上传/下载；真实 AI provider、配额与数据条款。
- 生产密钥是否已轮换、旧站点/旧 webhook 是否停用、当前域名与 Cloudflare 账号的归属。
- 素材/字体/外部引用权利、门店合规与隐私政策。

---

## 2. 项目定位、架构与代码地图

### 2.1 它是什么

面向迪拜 Creek Harbour 的 HU PAN 餐厅的单店数字餐饮平台，V22 的公开描述是“AI-powered digital dining and restaurant operations platform”。它覆盖：

- 面向顾客的中英双语站点/Telegram Mini App：品牌内容、菜单、购物车、下单、预约、会员、偏好、评价、AI 管家、USDT 模拟支付、营销归因。
- 面向餐厅员工的独立后台：员工登录与权限、接单/预约、状态推进、厨房视图、财务实收/退款、CRM、上线配置、会员与优惠、知识库、营销发布、通知。
- 面向 Telegram 的接入：Bot 菜单、Webhook、initData 登录、频道导航/活动发布、员工通知。

它**不是**：多租户 SaaS、真正的在线支付系统、真实配送平台、完整会员权益/会计/ERP 系统、通过安全审计的公开互联网收银系统。

### 2.2 运行时结构

```text
Telegram Mini App / 普通浏览器 / Telegram Bot
                    │ HTTPS
                    ▼
        Cloudflare Worker  dist/server/index.js
        ├─ 静态资源 ASSETS → dist/client（run_worker_first: true）
        ├─ 访客认证：Telegram initData → HMAC 24h Cookie
        ├─ 员工认证：challenge → Telegram 批准 → 12h 员工会话
        ├─ 路由：commerce / operations / launch / loyalty /
        │       staff / marketing / knowledge / qingci / sandbox
        ├─ 青瓷 AI → OpenAI 兼容供应商（QING_AI_BASE_URL）
        ├─ 知识库 → R2 KB_FILES（原件 knowledge/，商品图 product/）
        ├─ 通知/营销 → Telegram Bot API
        └─ D1（26 张表，库存/收款/退款/优惠/积分等由触发器兜底）
```

- 没有任何 npm 运行时依赖；服务端是原生 ES modules，直接运行在 Worker。
- 没有前端框架或打包器：6 个 HTML 入口 + 原生 JS/CSS；PDF.js 以 vendor 文件本地提交。
- 单店、单 Bot、单频道、单币种（AED，金额用 fils 整数）、迪拜时间（大量 `+4*3600000` / `Asia/Dubai` 硬编码）。扩展到多店/多时区需先抽配置。
- R2 同一个 bucket 分 `knowledge/` 和 `product/` 前缀；知识库、CRM 等敏感能力按功能分别由 owner/manager 角色控制。

### 2.3 代码地图

| 层 | 文件 | 职责 |
|---|---|---|
| 入口 | `dist/server/index.js` | Worker 路由、访客登录/会话、Telegram setup/webhook、兜底静态资源；硬编码 `SITE` 在 `:9` |
| 顾客交易 | `dist/server/operations.js` | 下单、预约、我的、取消、事件、订单/预约状态机、通知、厨房视图 |
| 上线/目录/财务 | `dist/server/launch.js` | 菜单、可用时段、商品图、偏好、live 设置、商品/图片、实收/退款、CRM |
| 会员 | `dist/server/loyalty.js` | 积分/等级/会员资料、优惠券校验/创建/停用、评价 |
| 员工 | `dist/server/staff.js` | 角色矩阵、员工登录 challenge/批准/会话、员工管理、owner bootstrap |
| 沙盒支付 | `dist/server/sandbox-payments.js` | trial 配送 USDT 模拟发票/确认、沙盒台账 |
| AI | `dist/server/qing-ai.js` | 青瓷模型调用、配额/幂等、用量、probe、聊天/统计接口 |
| 知识 | `dist/server/qing-knowledge.js` | 文档、R2 原件、草稿/发布、修订、关键词检索 |
| 营销 | `dist/server/marketing.js` | 频道状态、活动草稿/发布/删除、导航发布、访问计数 |
| 通知 | `dist/server/notifications.js` | 订单/预约事件的幂等员工通知；消息去敏 |
| 数据 | `drizzle/0000…0010.sql` | 26 表、索引、触发器、4 FK；无 down、无 drizzle meta |
| 测试 | `tests/*.mjs` | Node 24 `node:sqlite` + mock D1/R2/Telegram/AI；直接 import 函数 |
| 顾客端 | `dist/client/index.html`、`app.js`、`qing.js`、`gallery.js` + CSS | SPA；约 220 行的 `app.js` 为单文件主体 |
| 员工端 | `operations.html`/`operations-ui.js`、`launch.html`/`launch-ui.js`、`marketing.html`/`marketing-ui.js`、`staff.html`/`staff-ui.js`、`staff-login.html`/`staff-login.js`、`knowledge-ui.js`、`knowledge-extract.js` | 独立页面；无统一构建/i18n 框架 |
| 部署 | `dist/server/wrangler.json` | `main`/assets/D1/R2；缺 `name`、`migrations_dir`、环境拆分、可观测配置 |

**建议的阅读顺序（新开发者）**

1. `README.md`、`LAUNCH.md`、`TELEGRAM.md`——先建立产品边界，但注意文档有漂移（见 §5）。
2. `dist/server/index.js`——理解请求路由、访客认证和所有 Telegram 导入。
3. `dist/server/operations.js`——订单/预约主流程；重点看 `:44-88`、`:110-125`。
4. `dist/server/launch.js` + `drizzle/0008`、`0009`、`0010`——live 开关、财务 receipts/refunds、库存/优惠/积分触发器。
5. `dist/server/staff.js`——角色矩阵、owner bootstrap、登录挑战。
6. `dist/client/app.js` 与 `operations-ui.js`——实际顾客/员工流程；最后看 `tests/*.mjs` 确认哪些不变量有保护。

### 2.4 关键业务不变量（当前实现得较好的部分）

- **服务端定价**：客户端传的价格被忽略；订单/预约菜品从当前目录重算，服务端校验库存、营业时间、起送价、优惠券和总价。
- **trial/live 隔离**：订单/预约落库时固化 mode；live 菜单只取已审核商品；live 需要所有门槛（`approved`、桌位、双语条款、至少一个可售已审核商品）。
- **库存**：live 订单插入时由触发器校验并扣减；`submitted/reviewed` 取消/拒绝时回补；商品编辑用时间戳乐观锁。
- **优惠券**：启用/过期/门槛/折扣算式/全局次数/每人一次由应用 + 触发器双层校验。
- **真实收款/退款**：只允许 live、pickup/dinein、已审核/备餐/备妥、未收款的订单；金额必须等于订单总额；全额退款且一 receipt 一次；账本写入用 actor 记录；重复收款/退款被唯一约束和状态阻止。
- **完成门槛**：live 订单必须先登记收款才能完成；trial 不能登记真实收款。
- **积分/评价**：积分由订单完成触发器发放、退款反冲；评价仅限 live、已完成且已收款订单，一单一评。
- **知识发布**：草稿与发布版隔离；检索只读 published chunks；发布用 revision 校验 + `db.batch`。
- **AI 配额/幂等**：每用户 20 次/日、全局 150 次/日，单条 SQL 原子预占；Telegram update 用 `update_id` 去重；不保存对话正文。
- **数据最小化**：厨房视图隐藏联系方式/金额；员工通知不含姓名/电话/地址；R2 原件 owner-only；跨用户读取按 `user_id` 隔离。

这些结论有代码与本地测试支持，但**测试使用内存 SQLite/mock 且多为顺序执行**；不等于生产 D1 并发已验证。

---

## 3. 功能全景

图例：**✅ 已实现且有本地测试/完整闭环**；**🟡 已实现但受限、试运营、部分验证或体验不完整**；**⛔ 明确未实现/不提供**；**⚠️ 有已知缺陷或与声明不一致**。

### 3.1 顾客端

| 能力 | 状态 | 现状与边界 |
|---|---|---|
| 品牌首页、文化故事、图集、双语 | 🟡 | 内容完整、有 6 个文化故事与图集；但仓库 53 张图片全是空白占位、视频 `hu-pan.mp4` 缺失，线上有该视频。UI 却标“press photo / published venue photos” |
| 菜单、搜索、分类、菜品详情 | ✅ | 静态 10 个示例菜作为 baseline；live 只显示 owner 审核商品；图片由 R2 `product/` 读取；来源与描述可编辑 |
| 购物车、结算 | ✅ | 购物车在 localStorage；按当前目录重算；幂等 key；trial/live 同意项；仅本地单设备 |
| Telegram 登录/会话 | ✅ | initData 验签、5 分钟新鲜度、HMAC 会话、HttpOnly Cookie；本次合成验签通过；真实 Telegram 客户端未端到端验证 |
| 下单 | ✅ | pickup/delivery/dinein（live 仅 pickup/dinein）；服务端价格/库存/时段；仅 pending 可撤销；可重复下单、关联预约 |
| 真实在线支付 | ⛔ | 没有卡/钱包/线上收单；live 只能到店现金/刷卡，员工登记实收；这不只是“未开启”，是未实现 |
| 店内收款/退款（顾客视角） | — | 由员工后台登记；顾客端只看到订单状态与结果 |
| USDT 沙盒 | 🟡 | 仅 trial + delivery + USDT；固定 3.6725 汇率、15 分钟发票、模拟到账；不生成地址、不收款、不改真实支付状态 |
| 预约 | ✅ | 场景/日期/时段/人数/预算/备注/预选菜；live 才查可用时段并在确认时分配桌位；无订金、无休业日、无等位 |
| 预约与订单关联 | 🟡 | 已审核 live 预约可带预选菜下单；但订单没有日期字段，关联只校验时间/状态/mode，未校验预约日期，也未限制一预约多单（见 §5.3） |
| 会员/积分/等级 | 🟡 | owner 可配置积分率、银/金门槛、双语权益，默认关闭；只累计与显示积分/等级，无兑换、无流水、无生日权益自动化 |
| 优惠券 | 🟡 | live 结算输入并即时校验；无顾客券包/可用券列表；无效原因统一文案；trial 不可用 |
| 评价 | 🟡 | 仅 live 已完成已收款订单一次；后端资格与去重扎实；UI 用两次 `window.prompt`，无星级表单/已评价状态/展示审核 |
| 我的订单/预约、偏好、营销同意 | ✅ | 可刷新、撤销 pending、再次购买；偏好/同意持久化；无数据导出/删除；营销同意只存最新布尔值 |
| 青瓷 AI | 🟡 | 登录后真实模型；游客走本地规则并明确提示；结构化推荐/加购/模拟订位；配额/降级；真实供应商与回答质量未验证 |
| 营销归因/WhatsApp | 🟡 | 来源识别、会话级漏斗、活动访问计数、WhatsApp 分享链接；无 Business API、无私信、访问数可被刷 |

### 3.2 员工/运营端

| 能力 | 状态 | 现状与边界 |
|---|---|---|
| 员工独立登录与角色 | 🟡 | 角色矩阵完整、owner 由频道 creator 一次性认领、禁用即撤会话；但登录用“链接 + 批准”存在社会工程接管风险（§5.2）；无 owner 恢复/转让 |
| 运营总览（订单/预约） | ✅ | 分页、搜索、状态/支付筛选、详情、历史、状态推进、备注、厨房裁剪视图；无日期筛选/批量操作/导出 |
| 通知 | ✅ | v55 按角色分发+图标模板+同单合并编辑+取消回调审批+个人分类/语言偏好（取消审批必达）；幂等日志、去敏；无自动重试/重发 |
| 上线中心（菜单/营业/launch） | ✅ | 商品/价格/库存/图片、桌位/时段/条款、live 门槛；无运营审计；Settings 无乐观锁 |
| 财务 | 🟡 | 登记实收/全额退款、周期/渠道汇总、CSV（防公式注入）；无部分退款、无发票/税/对账；**cashier 实际可写，和文档“只读”冲突** |
| CRM | 🟡 | 只读客户汇总（姓名/消费/订单/同意/备注）；无搜索、导出、分群、撤回；cashier 也能看到全量 PII |
| 会员/优惠券/评价管理 | ✅ | owner 规则/券，owner+manager 可看；评价列表/均分；券只能停用、不能改/重发；无会员兑换 |
| 知识中心 | ✅ | owner only；文件（PDF/DOCX/XLSX/TXT/MD/CSV/JSON/图片，≤8MB）+ 文本；草稿/发布/撤下、修订历史、R2 原件下载；关键词检索，无 OCR/向量/FTS；发布文本可能进入访客 AI |
| 青瓷 AI 运营 | ✅ | 调用量/成功失败/tokens/关联订单与营收（标注非因果）；无成本估算（cost:null）；全局 150/日上限较低 |
| 营销中心 | 🟡 | 草稿/发布/删除、频道状态、置顶导航、模板、访问统计；无排期/DM/AI 文案；可选图片只有 5 张且均为占位；发布结果不确定时 `review` 无恢复入口 |
| 员工与权限 | 🟡 | owner 管理员工/角色/禁用/日志；marketing 被引导至营销页；无二次 owner、无 owner 恢复/转让、无离职批量处理 |
| 漏斗与归因 | 🟡 | 会话级去重指标、来源/活动归因；公开埋点可被脚本刷、无会话上限；仅作参考不做结算 |

### 3.3 支撑能力与明确缺口

| 能力 | 状态 | 说明 |
|---|---|---|
| Telegram Bot 命令/菜单/Webhook/Setup | ✅ | `/start`/`/menu`/`/reserve`/`/qingci`/`/help`、`/whoami`、`/admin`、员工登录回调；`/api/telegram/setup` 校验 Bot 并设置 webhook/menu/commands；真实 Bot 未验 |
| 部署/环境 | ⛔ | 不能独立部署：`SITE` 写死、Wrangler 缺 `name`/`migrations_dir`、D1 id 占位；无 dev/staging/prod 配置 |
| 构建/CI/锁文件 | ⛔ | 无 `package.json`、无 Wrangler 锁定、无 CI、无 lint/typecheck、无 E2E、无密钥扫描门禁 |
| 数据生命周期 | ⛔ | 无 guest 主表；PII 分散在订单/预约/偏好；无删除/导出/保留期/DSR；营销同意无历史；过期会话/挑战/漏斗无清理 |
| 安全响应头/CSP | 🟡 | 代码未设置 CSP/X-Frame-Options 等；页面用内联 onclick，需先重构再加严格 CSP；Telegram SDK 外链无 SRI |
| 多语言 | 🟡 | 顾客端基本中英；员工端存在未翻译/残留、live 状态显示“测试…”；无阿拉伯语/RTL |
| 无障碍 | 🟡 | 有 aria-live/alt/焦点样式/reduced-motion；但对比度、触控尺寸、筛选/数量语义、dialog 名称/焦点、SPA 焦点管理不足 |
| 多店/多时区/多币种 | ⛔ | 单例设置、单 Bot/频道、AED/fils、迪拜 +4 硬编码；扩展需先抽象 |
| 真实配送/WhatsApp API/OCR/向量检索/会计/POS/自动营销/员工培训 | ⛔ | 文档多已声明为后续；不要对外承诺 |

**对外演示时请明确**：当前是 trial/模拟；USDT 是沙盒；没有真实线上收款；live 也不做配送；展示素材目前是占位（除非替换）；AI 游客版是本地规则而非模型；不要把这些指标当真实营收/转化。

---

## 4. 权限、数据与测试

### 4.1 角色矩阵（代码实际行为）

| 能力 | owner | manager | cashier | kitchen | marketing |
|---|---|---|---|---|---|
| 运营总览 | ✅ 全量 | ✅ 全量 | ✅ 全量 PII | 🟡 裁剪：无姓名/电话/地址/金额 | ⛔ |
| 订单/预约状态流转 | ✅ | ✅ | ⛔ | 🟡 仅 preparing/ready | ⛔ |
| 财务查看/收款/退款 | ✅ | ✅ | ✅ **（与文档冲突）** | ⛔ | ⛔ |
| 商品/图片/CRM | ✅ | ✅ | ⛔ | ⛔ | ⛔ |
| 营业设置写 | ✅ | ⛔（只读） | ⛔ | ⛔ | ⛔ |
| 会员规则/优惠券写 | ✅ | 只读 | ⛔ | ⛔ | ⛔ |
| 知识库 | ✅ | ⛔ | ⛔ | ⛔ | ⛔ |
| 营销发布/频道导航 | ✅ | ⛔ | ⛔ | ⛔ | ✅ |
| 员工管理 | ✅ | ⛔ | ⛔ | ⛔ | ⛔ |
| 员工通知订阅 | ✅ | ✅ | ✅ | ⛔ | ⛔ |
| AI 用量/沙盒台账 | ✅ | ✅ | ✅ | ⛔ | ⛔ |

- 角色权限源：`dist/server/staff.js:16-22`。变更员工角色从 DB 实时读取，禁用会删其全部会话。
- `cashier` 有 `financial_view`，而财务收款/退款 POST 也只校验此权限；`tests/launch-test.mjs:45,51` 明确断言 cashier 收款/退款返回 200。`TELEGRAM.md:19` 的“read-only”已过时/错误，需老板定口径。
- `channelAccess`（频道 creator/管理员可发帖）是死代码；当前营销权限完全走员工 `marketing` 角色。`TELEGRAM.md` 旧段落称频道管理员可直接管理营销，与实际不符。

### 4.2 数据模型要点

- 26 张表覆盖：订单、预约、操作事件、漏斗、员工（成员/挑战/会话/日志/通知订阅）、财务（实收/退款）、偏好、设置/商品、沙盒支付、AI 用量、知识（文档/chunks/revisions）、会员（规则/积分/评价/券）、营销（活动/导航）。
- **没有独立的 guest 用户表**；Telegram `user_id` 散落在订单、预约、偏好、积分、评价等表。CRM 只能从订单派生。没有删除/导出。
- 仅 4 个外键（`sandbox_payments→guest_orders`、`qing_knowledge_chunks→qing_knowledge`、`actual_receipts→guest_orders`、`actual_refunds→actual_receipts`）；许多关系靠应用层，删除无级联。
- 金额为整数 fils/cents；USDT 固定 3.6725 仅 trial；无 currency/tax 字段。时区按迪拜 +4 处理，当前正确但硬编码。
- 12 个触发器；其中 3 个库存（guard/reserve/release）、收款/退款 4 个、优惠 1 个、积分 2 个、知识修订 2 个。完整表和索引见[数据审计 §1](docs/audit/data-deployment.md)。

### 4.3 测试证明了什么、没证明什么

- **覆盖**：权限拒绝、服务端计价、trial/live 隔离、库存扣减/回补、真实收款/退款、优惠券、积分、评价、预约桌位冲突、知识草稿/发布、AI 配额、沙盒支付、通知去敏、员工生命周期（部分用 stub）。
- **没覆盖**：`index.js` 的所有路由、`verifyInit`、会话 Cookie、Origin、Telegram setup/webhook、webhook 重试；营销发布/导航；真实 D1 并发/事务、R2、AI provider；浏览器前端；密钥扫描；部署配置。
- 除了 `staff-test`，其余测试用 header 直接注入访客/员工身份，**绕过了真实认证**。`tests` 中的 SITE/Bot/频道是生产值，换域名需同步。
- 因此“6/6 PASS”只能证明模块在给定身份/顺序 SQLite 下的业务逻辑，不足以作为上线/安全验收。

---

## 5. 主要问题与风险

严重度按“接手/上线影响”划分：**P0 = 动手前/上线前必须先解决**；**P1 = 首月必须处理**；**P2 = 计划内改进**。安全语义上，本次未发现无需交互的直接越权；最高安全风险记为 P1。

### 5.1 P0：接手与上线的硬阻塞

| # | 问题 | 证据 | 影响与处理 |
|---|---|---|---|
| P0-1 | **只有公开 release 快照，没有原始源码/构建链/CI/锁文件** | 2 个 commit；无 `src`、`package.json`、构建脚本、source map、CI；`dist/` 即运行代码 | 无法证明当前线上由哪份源构建；后续修复只能改发布产物，无法做类型/打包/依赖管理。**先向原团队要私有源码/构建仓库**；拿不到则明确把 `dist/` 当源码，立刻补格式、测试、CI 与变更流程 |
| P0-2 | **独立部署被域名/配置锁死** | `dist/server/index.js:9` 写死 `SITE`；Wrangler 缺 `name`、`migrations_dir`，D1 id 为全零占位；本地 localhost 的 POST 也被 Origin 拒；测试同样写死生产 SITE | 换域名/本地开发/多环境都不可行；重部署会把 webhook、Bot 菜单、登录链接、通知链接指向旧站。需引入 `APP_ORIGIN`/站点配置，补 Wrangler 配置，按环境独立 D1/R2/Bot/频道；`wrangler deploy --dry-run` 先过 |
| P0-3 | **生产库基线、备份与迁移风险** | `0008` 不可重跑（实测）；`0009`/`0010` 同样不可；无 down、无生产 schema 确认、无备份配置证据 | 若生产库已有数据，直接 `migrations apply --remote` 可能报错/半应用/错误记账。**先只读导出 + schema 快照 + `d1_migrations` 检查**；再决定 baseline 或 0011+ 前向迁移；不要用生产库试迁移 |
| P0-4 | **素材与许可不满足对外使用** | 53 张图全是空白占位（27 张 jpg 同一 hash，26 张 webp 同一 hash），仓库无视频；UI 标“press photo / published venue photos”；无顶层 LICENSE；README 明确“公开可见不等于开源许可” | 演示会展示空白图并错误宣称实拍；公开放图/上线有版权风险。需取得代码、品牌、照片、视频、字体、第三方引用（Dubairen/Visit Beijing/Met 等）的书面授权；替换素材/移除视频或补授权视频；在此之前不要对外发布带图营销 |

### 5.2 P1：安全、运营与上线门槛

| # | 问题 | 证据 | 建议 |
|---|---|---|---|
| P1-1 | **员工/owner 登录：批准链接可被转发，批准者身份被签发给另一浏览器**。6 位码仅用于人眼比对，服务端不校验；攻击者先创建 challenge，把 `t.me/...?start=staff_<id>` 发给 owner/manager，对方若未警觉地点 Approve，攻击者浏览器凭 challenge cookie 获得该角色会话。首次 owner 认领同路径 | `staff.js:63-69,111-134`；`tests/staff-test.mjs:20-21` 仅用 `hp_allow:<id>` 即完成登录；无 code 校验。未做真实钓鱼复现 | 改变身份绑定：首选用 Telegram `initData`/Login Widget 直接认证员工浏览器，bot 只做二次确认且会话只发给签名用户；或至少把挑战创建限定在 Telegram 内发起者并禁止把批准者身份交给另一浏览器。**仅让批准者回填同一个 6 位码不能修复**（攻击者也知道码）。补“转发链接/他人批准无效”测试 |
| P1-2 | **owner 单点，无恢复/转让/第二 owner** | `staff.js:40-50,97-99,105`：owner 只能首认领，不能改、不能禁用，没有转移/恢复 API | 老板 Telegram 账号丢失/频道易主即锁死员工/知识库/规则。设计可审计的 owner 转移与应急恢复（如需旧 owner 确认、一次性恢复码、双人审批）；同步数据库唯一 owner 约束 |
| P1-3 | **没有 Worker 入口/认证集成测试与 CI** | `tests/` 不 import `index.js`；认证层大多 stub；无 CI/lint/deploy dry-run | 先补 `verifyInit`/登录/登出/session、Origin、setup/webhook secret、路由分派、员工挑战；再做本地 D1 并发/迁移测试与 CI。无这些，修 SITE 或认证都可能回归 |
| P1-4 | **访客隐私生命周期缺失** | 姓名/电话/地址/备注/用户名/评价/偏好长期保存；trial delivery 也收真实地址；`LAUNCH.md:4` 却称 “No real address”；无删除/导出/保留期；同意只存最新值；知识库发布文本会进访客 AI；R2 私有性未验证 | 明确数据控制者/隐私政策/保留期；提供 DSR（导出/删除）和同意历史；对 trial 地址最小化或在文案/同意上改正；发布知识前做 PII/密钥检查；确认 R2 不公开、AI 供应商 DPA/跨境 |
| P1-5 | **公开写入口无限流/反滥用** | 登录、员工 challenge、公开漏斗/访问、下单/预约、优惠码校验均无限流；`/api/commerce/event`、`/api/marketing/visit` 可刷；试运营可无限下单刷通知；优惠码可枚举 | 在边缘/WAF 或 Worker 加 IP + Telegram user + 路由维度限流；限定每用户订单/预约/挑战/优惠码尝试；给公开埋点加会话去重/限额；清理过期挑战/会话；补 429/Retry-After 测试 |
| P1-6 | **备份、监控、告警、恢复未落地** | 无备份配置/恢复演练证据；全局 catch 只回通用 500；无结构化日志/告警；通知失败被吞；`tg()` 无超时；营销 `review`/导航 `sending` 无恢复入口 | 上线前做 D1 Time Travel bookmark + 导出、R2 版本/备份、Worker 版本回滚演练；加错误日志/告警/请求 ID；Telegram 调用加超时；提供频道发送结果人工确认/重置工具；把它写进 runbook |
| P1-7 | **权限/文档/产品口径冲突** | cashier 财务写入 vs `TELEGRAM.md:19` 只读；频道管理员 vs 仅员工 marketing；trial 地址 vs `LAUNCH.md`；支付偏好只有到店/USDT 两种但文档像三选；live 取消 preparing 不回补库存、评价保留、积分规则等无老板签字 | 把这些列为**老板决策清单**，定稿后同步权限、UI、文档、测试；不要一边修 bug 一边让规则随测试固化。退款至少增加 manager 复核/理由；评估 cashier 看全量 PII 的必要性 |
| P1-8 | **可感知的顾客 UX 缺陷** | 预约页改时段/人数会清空姓名/电话（`app.js:158`）；live catalog 加载失败时静默退回 trial 假设（`app.js:62-66`）；无浏览器/Telegram 返回栈；live 状态/场景/等级中英混杂；评价用 `window.prompt`；营销/Staff 390px 头部溢出 | 上线前修预约输入保持、catalog 错误阻断/重试、返回栈、live 标签本地化、评价表单、移动端后台；把这些写成 E2E 用例 |

### 5.3 P2：后续改进

- **访客会话**：24h 无状态 Cookie，登出只清 Cookie、不服务端撤销；员工只有当前 token 登出，无“全部设备登出”，过期会话无清理。
- **审计不完整**：订单/状态有 `operation_events`，但 settings、价格、桌位/时段、live 开关、会员规则、券创建/停用、营销/导航发布无操作者审计；订单审计/漏斗写入与主体非同一事务；设置无版本锁。
- **预约→订单**：不校验预约日期（订单无 date）、不限制一预约多单；预选菜只是偏好、不锁库存；live 可订时段未考虑 pending 预约（符合当前设计，但需产品确认）。
- **库存语义**：preparing 后取消不恢复库存（文档也只承诺“准备前”），但状态机允许 preparing→cancelled；需明确补偿/报废流程并在 UI 说明。
- **公开指标**：漏斗/访问/订单申请数可脚本污染；营销访问计数非唯一；不要用于结算/提成。
- **索引与规模**：缺少 `loyalty_points(user_id)`、订单状态/模式、预约查询、通知/审计等热路径索引；知识检索 `instr()` 全表扫描；数据量增长前需补索引或 FTS。
- **安全加固**：无 CSP/X-Frame-Options/X-Content-Type-Options/Referrer-Policy；Telegram SDK 外链无 SRI；内联 onclick 阻碍严格 CSP；后台页不需要 SDK 却也加载。
- **文档漂移**：`TELEGRAM.md` 的频道管理员/cashier 描述、`LAUNCH.md` “No real address”、顾客/后台的“Telegram 管理员”文案、`marketing.html` 的“频道管理员入口”等已过时。建议以代码/决策为准重写一版交接 docs。
- **可访问性/i18n**：对比度、触控目标、筛选/数量/时段 ARIA、dialog 焦点、SPA 焦点/标题；后台语言切换不完整；无 Arabic/RTL（当前文档未要求，但迪拜市场值得评估）。
- **版本/缓存**：`?v=22` 与 `?v=14` 混用、部分 CSS 无版本；无构建产物 hash；替换素材后需手动更新。

---

## 6. 如何开始：分阶段路线与首批工单

### 6.1 阶段 0（接手 0–2 天）：只读、保全、定权属

- [ ] **冻结发布**：给当前 commit 打 tag；约定“未经审批不切 live、不跑 remote 迁移、不改生产 D1/R2”。
- [ ] **拿到账号与授权**：GitHub（谁是 canonical）、Cloudflare 账号/API token、域名/DNS、D1/R2、Telegram Bot 与频道、AI key、旧站点。开启/确认 2FA、最小权限；离职人员撤销。记录现有 `getWebhookInfo`、Bot 菜单、频道管理员/导航消息。
- [ ] **备份**：D1 Time Travel bookmark + `d1 export`（含 schema/data，放站外加密存储）；R2 对象清单/备份；保存当前 Worker 版本信息与部署配置（不要存明文密钥到仓库）。
- [ ] **生产只读盘点**：实际 schema/行数/`d1_migrations`/是否有真实订单、收款、PII；旧站是否仍在收单；仓库与线上是否一致（目前仅抽样核对 API/前端）。
- [ ] **确认源码与许可**：是否存在私有 `src`/构建/CI；代码、品牌、照片、视频、字体、外部引用的书面授权；`README` 说公开不等于开源。
- [ ] **确认业务口径**：cashier 权限、trial 地址、是否已 live、支付/配送/退款/库存/会员规则。产物：决策清单 + 联系方式。

**退出标准**：任何迁移/上线动作前都有可恢复备份；关键账号可被接手者控制；知道“生产数据是什么、原始源码在哪、哪些素材不能用”。

### 6.2 阶段 1（第 1–2 周）：可安全迭代的 staging

- [ ] 决定源码路线：优先拿原仓库；否则把 `dist/` 定为事实源码，先补格式化/基线 tag/变更规范。
- [ ] 补工程基线：`package.json` + 锁文件，固定 Node 24、Wrangler 4.177.0，`test`/`dev`/`deploy:dry` 脚本；`.gitignore` 已忽略 `.dev.vars`/`.wrangler`。
- [ ] 补 Wrangler：`name`、真实 D1 id、`migrations_dir: "../../drizzle"`（或迁到根配置）；为 dev/staging/prod 建独立 Worker/D1/R2/Bot/频道；加 `APP_ORIGIN`（或 `SITE`）环境变量，替换 `index.js:9` 及测试/链接。
- [ ] 新建 staging：全新 D1 一次应用 0000–0010；本地/远程各验 26 表/12 触发器；**不要用生产库**。
- [ ] 用**独立测试 Bot + 测试频道**跑通：initData 登录、员工登录、下单/取消、预约/桌位、收款/退款、通知、知识发布、AI probe、营销草稿/导航（先别向真实公开频道发）。
- [ ] 补测试：Worker 入口/认证/Origin/webhook；营销/频道；本地 D1 并发与迁移；E2E 冒烟（可先用合成 API 或 staging）。
- [ ] 补 CI：Node 24 测试、迁移 smoke、deploy dry-run、密钥扫描；PR 门禁。
- [ ] 素材：替换 53 张占位图 + 补授权视频，或明确标注占位并暂停带图营销/对外演示；更新 `assets/README.md`。

**退出标准**：staging 有独立域名/Bot/DB，能端到端跑通主要旅程且不接触生产；CI 全绿；生产迁移基线方案在副本演练通过。

### 6.3 阶段 2（第 3–4 周）：上线门槛

- [ ] 修 P1-1 登录模型（身份绑定，不是回填 code）；补 owner 恢复/转让、员工会话撤销；评估第二 owner。
- [ ] 备份恢复演练；监控/告警/请求 ID；Telegram 超时；发布状态人工恢复；限流；清理任务。
- [ ] 隐私：DSR 导出/删除、保留期、同意历史、隐私政策/条款、员工 PII 可见范围、AI 供应商 DPA；trial 地址最小化/文案。
- [ ] 老板签字：cashier 权限、退款、库存取消、优惠券释放、积分/等级、配送/USDT 范围、退款/评价政策。
- [ ] 修 P1-8 UX（预约输入、catalog 错误、返回栈、live 标签、评价表单、移动端后台）；补安全响应头/CSP 的分步计划。
- [ ] live 演练：在 staging 或内部测试账号走 自取/堂食 → 收款 → 完成 → 退款 → 积分/评价；演练切回 trial 的处理流程；准备 staff 操作手册。
- [ ] Go/No-Go 清单与回滚方案；老域名/webhook 的停用或重定向计划；密钥轮换完成。

**退出标准**：P0/P1 关闭或有签字接受的残余风险；店主验收 staging；备份可恢复；线上切换/回滚步骤明确。

### 6.4 首批工单（建议直接建成 Issues）

| ID | 优先级 | 工单 | 完成标准（DoD） | 粗估 |
|---|---|---|---|---|
| T1 | P0 | 资产/权限盘点 + 生产只读备份 | D1 导出、schema 快照、R2 清单、账号清单、当前线上配置/旧站状态；无生产写入 | 0.5–1 天 |
| T2 | P0 | 源码、许可与素材决策 | 确认私有源码是否存在；取得代码/品牌/图片/视频授权或明确替代；记录结论 | 依赖店主/原团队 |
| T3 | P0 | 部署配置/站点参数化 | `APP_ORIGIN` 生效；`wrangler deploy --dry-run` 成功；本地/staging POST 正常；测试更新 | 1–2 天 |
| T4 | P0 | 生产迁移基线演练 | 副本/恢复库上完成 `d1_migrations` + schema 对比 + 基线或 0011+ 方案；书面记录 | 1 天 |
| T5 | P1 | CI + Worker 入口测试 | Node 24 测试、认证/Origin/webhook/路由用例、迁移 smoke、dry-run、gitleaks 进 CI | 2–3 天 |
| T6 | P1 | 员工/owner 登录安全改造 | 会话绑定签名身份或 Telegram 发起者；转发链接无法接管；测试覆盖；日志/限次 | 2–4 天 |
| T7 | P1 | owner 恢复与审计 | 可审计转移/恢复流程；关键配置写操作有 actor/变更记录；测试 | 1–2 天 |
| T8 | P1 | 隐私/DSR/政策 | 删除/导出流程、保留期、同意历史、隐私政策、知识发布 PII 检查、trial 地址决策 | 2–3 天 + 法务 |
| T9 | P1 | 备份/监控/限流/清理 | 备份恢复演练；错误日志/告警；公开入口限流；过期数据清理 cron；Telegram 超时 | 2–3 天 |
| T10 | P1/P2 | 顾客/员工 UX 修复 + 素材替换 | 预约输入不丢、catalog 失败阻断、返回栈、live 标签、评价表单、后台移动端；占位素材处理 | 2–4 天 |

> 工单估算为一名熟悉 Cloudflare/JS 的开发者；不包含等待原团队/老板的沟通时间。不要并行碰生产。

---

## 7. 本地开发与发布操作手册

### 7.1 立即可以运行的部分（已验证）

```bash
node --version   # v24.13.0（node:sqlite 需要 Node 24）
for f in tests/*.mjs; do node "$f" || exit 1; done
```

- 测试全部在内存 SQLite 中建表，不访问云；`node:sqlite` 的 ExperimentalWarning 正常。
- 测试直接 import `dist/server/*.js`；改 dist 后才会反映到测试。

### 7.2 本地 Worker（在临时副本验证过，当前仓库尚未添加）

1. 在仓库根添加 `package.json`（固定 Wrangler 4.177.0，避免版本漂移）：

   ```json
   {
     "name": "hupan-digital-dining",
     "private": true,
     "type": "module",
     "scripts": {
       "test": "for f in tests/*.mjs; do node \"$f\" || exit 1; done",
       "db:migrate:local": "wrangler d1 migrations apply hupan --local --config dist/server/wrangler.json",
       "dev": "wrangler dev --local --config dist/server/wrangler.json",
       "deploy:dry": "wrangler deploy --dry-run --config dist/server/wrangler.json"
     },
     "devDependencies": { "wrangler": "4.177.0" }
   }
   ```

   `npm install` 后生成 lockfile。若本机 npm 缓存目录权限异常，可临时用 `npm_config_cache=/tmp/hupan-npm-cache`。

2. 给 `dist/server/wrangler.json` 补：

   ```jsonc
   {
     "name": "hupan-local",
     "main": "index.js",
     "compatibility_date": "2026-12-01",
     "assets": { "directory": "../client", "binding": "ASSETS", "run_worker_first": true },
     "d1_databases": [{
       "binding": "DB",
       "database_name": "hupan",
       "database_id": "00000000-0000-4000-8000-000000000000",
       "migrations_dir": "../../drizzle"
     }],
     "r2_buckets": [{ "binding": "KB_FILES", "bucket_name": "hupan-knowledge" }]
   }
   ```

   生产/预发必须换成真实 D1 id，并为每个环境独立 Bot/频道/DB/R2。Wrangler dry-run 已验证：缺 `name` 会直接失败；补上后能读 269 个静态资产并绑定 DB/R2/ASSETS。

3. 在 `dist/server/.dev.vars` 放本地变量（已被 `.gitignore` 忽略，不要提交）：`TELEGRAM_BOT_TOKEN`、`TELEGRAM_BOT_USERNAME`、`TELEGRAM_WEBHOOK_SECRET`、`TELEGRAM_SETUP_SECRET`、`TELEGRAM_CHANNEL`、`QING_AI_BASE_URL`、`QING_AI_MODEL`、`QING_AI_KEY`；可选 `QING_AI_PROBE`。本地可以填假值；AI key 不配则 AI 走 `ai_unavailable` 降级。  
   **当前没有 `SITE`/`APP_ORIGIN` 环境变量**；完成 P0-2 改造后新增。

4. 一次性建本地库（全新库可一次应用 0000–0010；**不要重跑 0008–0010**）：

   ```bash
   npm run db:migrate:local
   npm run dev
   ```

   已验证：`/`、`/operations` 200；`/api/commerce/catalog` 能读 D1；`.dev.vars` 生效；本地状态在 `dist/server/.wrangler/state/v3/`（已忽略）。

5. **本地交互限制**：当前 `SITE` 写死，`localhost` 浏览器的 POST 会被 `403 origin` 拒绝。临时验证可以在副本中改 `SITE` 为本地 origin；正确做法是先做 `APP_ORIGIN` 参数化。本地测试 Bot 登录仍需要真实 Telegram（或测试 Bot）。
6. 不要提交 `.dev.vars`、`.wrangler/`；不要用生产 Bot 做 staging（一个 Bot 只能有一个 webhook，会抢生产流量）。

### 7.3 staging / Telegram 端到端

- 建**独立测试 Bot**（BotFather）/测试频道；让 Bot 成为频道管理员（发帖、编辑/置顶）；在 BotFather 配置 Main Mini App（需要时）。
- 部署 staging Worker 后，带 `Authorization: Bearer <TELEGRAM_SETUP_SECRET>` POST `/api/telegram/setup`，核对 `getWebhookInfo` 指向 staging 域名；然后验证 Bot 菜单/命令与 webhook。
- 首任 owner 需“尚无 owner + 频道 creator”；测试环境用测试频道 creator 的 Telegram 账号完成。之后由 owner 在 `/staff` 添加员工；员工私聊 Bot `/whoami` 取数字 ID。
- 先用测试频道验证营销发布/导航；发送结果不确定时状态是 `review`，**不要自动重试**，人工到频道确认后再处理（目前缺恢复入口，需补工具）。
- AI 供应商通过 `QING_AI_BASE_URL` 配置 HTTPS API 根地址，模型与密钥分别使用 `QING_AI_MODEL`、`QING_AI_KEY`。更换供应商无需修改代码，需确认接口兼容、配额和数据条款。`QING_AI_PROBE` 仅短时使用后移除。
- 验证完 staging 再谈生产；生产切换前完成备份、迁移基线和回滚演练，详见[数据审计 §3.5/§5.3/§5.4](docs/audit/data-deployment.md)。

### 7.4 开发约定（避免再次踩坑）

- **迁移**：只新增 `drizzle/00NN_*.sql`；不要改已应用的 0000–0010；`CREATE TRIGGER IF NOT EXISTS` 不会更新已有定义，改触发器需新迁移 drop+create；每次新迁移先在恢复副本/临时库演练并补测试。
- **金额/时间**：金额用整数 fils/cents；时间存迪拜本地时间字符串；不要引入浮点金额；若扩展多时区先抽常量。
- **信任边界**：客户端价格/会员/库存一律服务端重算；所有写操作检查员工角色/Origin；新增面向浏览器的 POST 记得走统一 Origin 校验。
- **测试**：新增业务规则必须同时加“成功 + 拒绝 + 幂等/竞态”测试；认证/路由改动必须有 Worker 入口测试；别只测 stub 身份。
- **防泄漏**：日志/通知不记录 token、initData、完整手机号/地址；R2 原件保持私有；知识库发布前人工检查 PII/密钥。
- **素材**：所有 `real-*` 文件当前是占位；替换时同步检查 `credit()`、首页文案、Marketing 模板与 `assets/README.md`。
- **文档**：产品口径（cashier、退款、库存、USDT、配送、地址）变化时同步 README/LAUNCH/TELEGRAM 与测试；不要让旧文档继续误导验收。

---

## 8. 后续产品路线建议

### 先做（0–30 天，地基 + 体验）

- 完成 §6 的 P0/P1；修顾客 UX（预约输入、返回栈、catalog 错误、评价表单、live 标签）；替换素材/关闭占位营销；后台移动端；补隐私/条款。
- 做一次“真实员工走查”：老板、店长、收银、后厨各用自己的角色走完一次真实班次（trial 亦可）；记录高频卡点。
- 为 live 上线准备操作手册：开门/切 trial/切 live、接单、收款、退款、取消、库存异常、通知失败、频道发布失败的处理。

### 1–3 个月（围绕真实经营价值）

- **订单/财务**：日期筛选与导出、收据/发票、POS/打印机对接评估、日结/对账；若做真实在线支付，选择持牌 provider 并做签名回调、对账、退款、失败恢复——USDT 真实收款在阿联酋有监管限制，需法务先行。
- **配送**：若商业上要做，接真实配送伙伴/地址校验/配送费/起送价；当前 delivery 仅 trial 演示。
- **会员/营销**：积分流水/兑换、顾客券包、同意历史与分群、评价表单与审核；WhatsApp Business API 与模板审核；消息自动化仍应先合规后做。
- **CRM/数据**：客户搜索/导出、DSR、保留期；把“AI 关联订单”保持为非因果指标；补更严谨的报表。
- **AI/知识**：知识库 OCR/向量或 FTS、回答引用、供应商可替换、成本上限与审计；不要把 AI 变成自动下单/付款代理。
- **体验**：阿拉伯语/RTL 评估；无障碍（对比度、ARIA、键盘）；性能（真实图片/视频、CDN、懒加载）。

### 暂不建议先做

- 大规模前端重写（React/Next 等）：先稳定源码/构建/E2E，当前原生实现可继续演进。
- 真实链上 USDT/钱包、自动交易、多租户 SaaS、复杂会计/ERP、无授权的图片/视频替换、自动化营销群发。
- 在没有数据或老板签字前，不要新增/调整积分、退款、库存回补、评价等业务规则。

---

## 9. 需要店主/原团队确认的问题

**必须优先（会阻塞接手/上线）**

1. 原始完整源码、构建脚本、依赖锁、CI、设计/评审记录在哪里？能否交付私有仓库与版本校验和？`vic-web3` 与 `bvibsIACUSBCIU` 哪个是 canonical？谁有权推送/部署？
2. Cloudflare 账号、D1、R2、域名/DNS、Telegram Bot/频道、AI key 的 owner 是谁？如何正式移交并轮换密钥？旧站点 `hupan-dining-vic.eth87666.chatgpt.site` 是保留、重定向还是停用？旧 webhook/旧 D1/R2 如何处理？
3. 代码、文案、品牌、照片、视频、字体、第三方引用（Dubairen/Visit Beijing/Met 等）的授权范围是什么？是否允许以 HU PAN 名义继续运营/商用？哪些素材不能公开？
4. 当前线上实际是否已切 live？已应用了哪些迁移？有没有真实订单、收款、客户 PII 在 D1/R2？仓库与生产 schema 是否完全一致？有没有手工改过的表/触发器/密钥？
5. 现在或近期是否会使用 live 模式？真实经营依赖哪些流程（接单、收银、退款、厨房、通知）？谁负责日常运营与故障响应？

**业务规则（需要老板签字）**

6. cashier 是否允许收款/退款、是否允许查看完整姓名/电话/地址？退款是否需要 manager/owner 二次确认？渠道管理员是否应自动获得营销权限，还是只允许 owner 授权员工？
7. trial delivery 是否必须采集真实地址？请修正 `LAUNCH.md` 的“No real address”，或改成不采集；真实配送何时做？
8. 支付：真实卡/现金/POS/在线支付/USDT 的规划与合规边界？是否接受“live 无在线支付、无配送”？USDT 仅模拟的说明是否足够？
9. 库存：preparing 后取消是否回补？如何记录损耗/补偿？优惠券取消后是否释放名额？积分按含折扣/含服务费的总额计算吗？等级/退款/评价/生日权益规则？
10. 会员权益是否可兑换？是否需要券包、积分流水、评价审核/回复、CRM 导出与营销自动化？中英双语是否也要求覆盖员工后台？是否要阿拉伯语？

**运营/合规/预算**

11. 隐私政策、数据保留期、DSR、营销同意、AI 数据出境供应商 DPA、增值税/会计口径、数据控制人是谁？谁做 DPO/合规负责人？UAE PDPL 与支付监管意见请专业顾问确认。
12. 员工名单/角色、通知订阅、测试 Bot/测试频道是否可准备？谁做 owner、谁备份 owner？离职账号如何撤销？预算（Cloudflare 套餐、AI token、监控、备份）与维护 SLA 如何安排？

---

## 10. 证据与边界

- **本次实际验证**：Node 测试 6/6；迁移 fresh/replay；本地 Wrangler 4.177.0 在临时副本的 dev/迁移/dry-run；线上只读探测；合成 initData 登录与 Cookie/Origin 探针；文件哈希/引用计数。
- **只读判断（代码推导）**：权限矩阵、触发器/状态机、风险与缺陷；大多数已由子审计逐行核对。
- **未验证**：生产 D1/R2、真实 Telegram/Bot/频道、真实 AI、真实浏览器/手机、生产部署/回滚、素材与法律授权。
- **子报告复核说明**：三份子审计由独立成员完成，Lead 复核并修正了两处会误导决策的结论——(1) PDF.js 的 `cmaps/` 与 `standard_fonts/` 实际存在（169 + 16 个文件），不是缺资源；(2) cashier 的财务 POST 服务端实际允许（测试断言 200），不是“仅 UI 展示、服务端拒绝”。本报告采用修正后的结论。
- **详细证据**：
  - [后端/安全审计](docs/audit/backend-security.md)：路由/API 清单、鉴权模型、权限矩阵、P0/P1/P2、测试缺口、修复顺序。
  - [前端/产品审计](docs/audit/frontend-product.md)：页面/旅程、功能矩阵、声明差异、UX/无障碍/i18n、实测缺陷。
  - [数据/部署/测试审计](docs/audit/data-deployment.md)：26 表逐项、迁移/基线/备份方案、本地 Wrangler 步骤、仓库/许可以及需要确认的问题。

---

**最终建议**：把这次接手当作“接手一家正在试运营的餐厅的数字系统”，而不是“接一个代码作业”。先确保生产数据、账号、素材和源码边界安全，再建立可复现的 staging 与测试，最后按老板签字的业务规则推进 live 与功能。按 §6 的阶段推进，预计一名熟悉 Cloudflare/JS 的开发者 3–4 周可达到“可安全迭代 + 可演练上线”的基础状态；真实支付、配送、WhatsApp、OCR 等新增能力另行估算，不应混入交接期的必做项。
