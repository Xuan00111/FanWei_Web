/* ============================================================
   启动
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App;
  A.S.route = 'login';
  A.render();

  /* 演示便捷：支持 URL 参数 ?account=u26&page=progress 直接进入
     （account 为登录账号的人员ID；登录页本身不选择身份） */
  var q = location.search.replace(/^\?/, '');
  if (q) {
    var m = {};
    q.split('&').forEach(function (kv) { var p = kv.split('='); m[p[0]] = decodeURIComponent(p[1] || ''); });
    var acc = m.account || m.role;      // 兼容旧参数 ?role=
    if (acc) {
      var hit = global.DB.ACCOUNTS.filter(function (a) { return a.key === acc || a.user === acc; })[0];
      if (hit) { A.S.ident = hit.key; A.S.read = {}; }
    }
    if (m.page) { A.go(m.page); return; }
    if (acc) A.go('workbench');
  }
})(window);
