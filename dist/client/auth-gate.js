'use strict';
/* v81 全站共享会话引导（Beta 2026-12-31「从根本上改」）：所有管理页同一套身份验证逻辑。
   此前各页各自 fetch /api/staff/me 且 marketing/operations/staff 三页的 #locked 登录卡
   在静态 HTML 默认可见，首绘必闪「请从独立员工后台登录」；role-nav 还要再单独验一次
   才渲染侧边栏。本脚本在 <head> 同步加载，统一收敛为：
   1) 同步读 sessionStorage 会话缓存（仅展示身份 id/label/role + 验证时间戳，TTL 10 分钟）：
      命中即给 <html> 加 hp-preverified 类，CSS 在首绘前就隐藏登录卡与骨架屏，
      页面脚本与 role-nav 可据缓存同步渲染外壳/工作区骨架，不等网络。
   2) 立即发起全页唯一一次 /api/staff/me 验证，hpAuth.verify() 向所有调用方
      （页面脚本、role-nav）返回同一个 Promise，去重合并。
   3) 验证成功刷新缓存；明确 401 时清缓存，页面回落各自原有的锁定/跳转逻辑。
   安全边界：缓存只存「已验证」标记与展示身份，绝不存 permissions；
   每页的权限判定仍以 verify() 的实时结果为准，每个 API 仍由服务端校验。
   无会话直接打开页面 URL 时：无缓存 → 骨架屏（中性品牌加载态，无登录文案）
   → verify 401 → 页面显示登录提示，与改造前等价。 */
(function () {
  var KEY = 'hpStaffAuthV1';
  var DKEY = 'hpDataCacheV1'; /* v83 业务列表缓存（hpCache），声明前置供 clear() 引用 */
  var TTL = 10 * 60 * 1000;
  function read() {
    try {
      var v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      if (v && v.staff && v.staff.role && (Date.now() - v.at) < TTL) return v.staff;
    } catch (e) {}
    return null;
  }
  function write(staff) {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({
        at: Date.now(),
        staff: { id: staff.id, label: staff.label || staff.name || '', role: staff.role }
      }));
    } catch (e) {}
  }
  function clear() {
    try { sessionStorage.removeItem(KEY); } catch (e) {}
    try { sessionStorage.removeItem(DKEY); } catch (e) {} /* 退出登录连带清业务数据缓存 */
  }

  if (location.pathname === '/staff-login') clear();
  /* v83：管理页（加载本脚本且非登录页）首绘即标记外壳站点，admin.css 据此
     在外壳注入前就隐藏旧顶栏（.hp-legacy-nav），消除切页时顶栏闪现/按钮漂移。 */
  else document.documentElement.classList.add('hp-shell-site');

  var cached = read();
  if (cached) document.documentElement.classList.add('hp-preverified');

  var promise = null;
  function verify() {
    if (promise) return promise;
    var fetched;
    try {
      fetched = fetch('/api/staff/me').then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (body) {
          return { status: r.status, ok: r.ok, body: body };
        });
      });
    } catch (e) {
      fetched = Promise.reject(e);
    }
    promise = fetched.then(function (res) {
      if (res.ok && res.body && res.body.staff) write(res.body.staff);
      else if (res.status === 401) { clear(); document.documentElement.classList.remove('hp-preverified'); }
      return res;
    });
    return promise;
  }

  window.hpAuth = {
    cached: cached,          // 展示身份（可能为空）；仅供外壳/骨架同步渲染，不作权限依据
    verify: verify,          // 全页共享的实时验证 Promise<{status, ok, body}>
    mark: write,             // 页面以其他通道拿到 staff 时可回填缓存
    clear: clear             // 退出登录时调用（登录页加载时亦自动清理）
  };
  verify();

  /* ===== v83 统一加载指示 hpSpin（Beta：切页只许转圈承接，不许文字占位/空白页） =====
     show(el,{delay,overlay,inline,small})：delay 默认 150ms，极快返回不闪；
     overlay 模式把 spinner 浮在数据区上（旧内容保留），inline 模式是状态行内小转圈。
     hide(el) 必须与 show 成对（wrap 已代办）。同一元素同时只挂一个。 */
  function spinState(el) { return el.__hpSpin || (el.__hpSpin = { timer: null, box: null }); }
  function spinShow(el, opts) {
    if (!el) return;
    opts = opts || {};
    var st = spinState(el);
    if (st.box && !st.box.isConnected) st.box = null;
    if (st.box || st.timer) return;
    var make = function () {
      st.timer = null;
      if (st.box) return;
      var box = document.createElement('div');
      box.className = 'hp-spinbox' + (opts.overlay ? ' hp-spin-overlay' : '') + (opts.inline ? ' hp-spin-inline' : '');
      box.setAttribute('role', 'status');
      box.setAttribute('aria-label', 'Loading');
      var ring = document.createElement('span');
      ring.className = 'hp-spinner' + (opts.small || opts.inline ? ' hp-spinner-sm' : '');
      box.appendChild(ring);
      if (opts.overlay) el.classList.add('hp-spin-host');
      el.appendChild(box);
      st.box = box;
    };
    var delay = opts.delay == null ? 150 : opts.delay;
    if (delay <= 0) make(); else st.timer = setTimeout(make, delay);
  }
  function spinHide(el) {
    if (!el || !el.__hpSpin) return;
    var st = el.__hpSpin;
    if (st.timer) { clearTimeout(st.timer); st.timer = null; }
    if (st.box) { st.box.remove(); st.box = null; }
  }
  window.hpSpin = {
    html: '<div class="hp-spinbox" role="status" aria-label="Loading"><span class="hp-spinner"></span></div>',
    show: spinShow,
    hide: spinHide,
    wrap: function (el, promise, opts) {
      spinShow(el, opts);
      return Promise.resolve(promise).then(
        function (v) { spinHide(el); return v; },
        function (e) { spinHide(el); throw e; });
    }
  };

  /* ===== v83 业务列表短时缓存 hpCache（stale-while-revalidate） =====
     进页先用上次数据秒开、后台刷新替换，二次进入近乎瞬时。只存业务列表数据
     （预约/桌台/财务聚合），绝不存权限判定；sessionStorage 随标签页会话消亡，
     退出登录经 clear() 连带清除。默认 TTL 60 秒。 */
  function cacheReadAll() {
    try { return JSON.parse(sessionStorage.getItem(DKEY) || '{}') || {}; } catch (e) { return {}; }
  }
  window.hpCache = {
    get: function (key) {
      var v = cacheReadAll()[key];
      if (v && (Date.now() - v.at) < (v.ttl || 60000)) return v.data;
      return null;
    },
    set: function (key, data, ttl) {
      try {
        var m = cacheReadAll();
        m[key] = { at: Date.now(), ttl: ttl || 60000, data: data };
        sessionStorage.setItem(DKEY, JSON.stringify(m));
      } catch (e) {}
    }
  };
})();
