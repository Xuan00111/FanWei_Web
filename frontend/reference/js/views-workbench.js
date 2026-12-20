/* ============================================================
   消息提醒工作台
   ------------------------------------------------------------
   登录不选择身份：进入系统后先看消息提醒，就知道自己要做什么。
   同一账号可能同时是 上级 + 被评价者 + 评价人，工作台按"待我处理"聚合。
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App, DB = global.DB, S = A.S;
  var esc = A.esc, btn = A.btn, tag = A.tag, table = A.table;

  var KIND_TAG = { '邀请': 'info', '作答': 'err', '指定': 'err', '进度': 'gray', '报告': 'ok', '异常答卷': 'err', '豁免审核': 'warn', '关系审核': 'warn' };

  A.route('workbench', {
    render: function () {
      var me = A.ident();
      var msgs = A.inbox();
      var todo = msgs.filter(function (m) { return !!m.act; });
      var info = msgs.filter(function (m) { return !m.act; });

      /* 指标卡 */
      var myTask = A.myTasks();
      var pending = myTask.filter(function (t) { return t.status !== '已提交'; });
      var assign = S.relations.filter(function (r) { return r.by === me.user && (r.status === 'draft' || r.status === 'rejected'); });
      var hrAnomaly = S.anomalies.filter(function (a) { return a.status === '待审核'; }).length;
      var hrExempt = S.relations.filter(function (r) { return r.status === 'exempt'; }).length;
      var hrRep = A.reportsOf().filter(function (r) { return r.send !== '已授权'; }).length;

      var cards = '<div class="grid g4" style="margin-bottom:14px">' +
        A.stat(pending.length, '待我作答', pending.length ? '共 ' + A.qTotal() + ' 题 / 份' : '已全部完成') +
        A.stat(assign.length, '待我指定评价人', assign.length ? '默认规则：上级1+自评+平级≥3+下属≥3' : '暂无') +
        (A.hasRole('hr')
          ? A.stat(hrAnomaly, '异常答卷待审核', '系统自动识别并推送') + A.stat(hrExempt, '豁免申请待审核', '通过后仍可开展360测评')
          : A.stat(A.hasRole('subject') ? 1 : 0, '我参与的测评', esc(DB.PROJECT.name)) +
            A.stat(msgs.length, '消息提醒', '未读 ' + A.unreadCount() + ' 条')) +
        '</div>';
      if (A.hasRole('hr')) {
        cards += '<div class="grid g4" style="margin-bottom:14px">' +
          A.stat(hrRep, '报告待授权', '默认需 HR 授权后本人与上级才可见') +
          A.stat(A.reportsOf().filter(function (r) { return r.status === '待生成'; }).length, '报告待生成', '计分完成后自动生成') +
          A.stat(S.relations.length, '被评价者（演示样本）', '全项目 ' + DB.PROJECT.subjects + ' 人') +
          A.stat(A.unreadCount(), '未读消息', '共 ' + msgs.length + ' 条') + '</div>';
      }

      var roleTags = me.roles.map(function (r) {
        var m = { hr: 'HR（测评管理员）', admin: '超级管理员', up: '上级', subject: '被评价者', rater: '评价人' };
        return tag(m[r], r === 'hr' || r === 'admin' ? 'info' : 'gray');
      }).join(' ');

      var h = A.pageHead('消息提醒', '你好，' + esc(me.name) + '（' + esc(me.desc) + '）　当前项目：' + esc(DB.PROJECT.name),
        btn('全部标为已读', 'readAll') + btn('我的测评任务', 'go', 'todo', 'primary')) +
        '<div class="card" style="padding:12px 16px"><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
        '<b>你在本项目中的角色：</b>' + roleTags +
        '<span style="color:#7b8794;font-size:12.5px">角色由你在项目中的实际身份自动判定，无需登录时选择；同一个人可以同时是上级、被评价者与评价人。</span>' +
        '</div></div>' +
        cards;

      /* 待我处理 */
      h += '<div class="card"><h3>待我处理（' + todo.length + '）</h3>' +
        (todo.length ? todo.map(function (m) {
          return '<div class="todo-card ' + (m.level === 'err' ? 'red' : (m.level === 'warn' ? 'yellow' : 'green')) + '">' +
            '<div class="info"><div class="t1"><span class="dot ' + (m.level === 'err' ? 'red' : (m.level === 'warn' ? 'yellow' : 'green')) + '"></span>' +
            esc(m.title) + ' ' + tag(m.kind, KIND_TAG[m.kind] || 'gray') +
            (S.read[m.id] ? '' : ' <span class="tag err">未读</span>') + '</div>' +
            '<div class="t2" style="margin-top:4px;display:block">' + esc(m.body) + '</div>' +
            '<div style="font-size:12px;color:#7b8794;margin-top:4px">' + m.t + '</div></div>' +
            '<div>' + btn(m.btn, 'msgGo', m.id + '|' + m.act + '|' + (m.arg || ''), 'primary') + '</div></div>';
        }).join('') : '<div class="empty">当前没有需要你处理的事项</div>') + '</div>';

      /* 通知类消息 */
      h += '<div class="card"><h3>通知与提醒（' + info.length + '）</h3>' +
        table([{ label: '时间' }, { label: '类型' }, { label: '标题' }, { label: '内容' }],
          info.map(function (m) {
            return [m.t, tag(m.kind, KIND_TAG[m.kind] || 'gray'), '<b>' + esc(m.title) + '</b>' + (S.read[m.id] ? '' : ' <span class="tag err">未读</span>'), esc(m.body)];
          })) + '</div>' +
        A.alert('info', '<div><b>消息提醒的来源：</b><br>' +
          '· <b>系统自动</b>：项目启动邀请、指定评价人待办、作答提醒、报告授权通知、异常答卷与豁免申请提醒<br>' +
          '· <b>HR 手动</b>：催办提醒、自定义通知（发送记录见「通知与提醒」）<br>' +
          '· 推送渠道：泛微 OA 待办 / 企业邮件，点击后直接跳转本系统对应页面，无需二次登录</div>');
      return h;
    }
  });

  A.on('msgGo', function (arg) {
    var p = arg.split('|'), id = p[0], act = p[1], a = p[2];
    S.read[id] = true;
    if (act === 'go') { A.go(a); return; }
    if (act === 'goScoringRun') { S.scoreTab = 'run'; A.go('scoring'); return; }
    if (act === 'openSurvey') { A.go('survey', { task: a }); return; }
    if (act === 'openAssign') { A.go('assign', { subject: a }); return; }
    A.render();
  });
  A.on('readAll', function () {
    A.inbox().forEach(function (m) { S.read[m.id] = true; });
    A.toast('已全部标为已读', 'ok');
    A.render();
  });
})(window);
