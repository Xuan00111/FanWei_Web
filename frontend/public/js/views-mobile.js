/* ============================================================
   移动端原型（仅保留「我的测评」模块）—— 独立单文件版的数据与交互层
   ------------------------------------------------------------
   · 移动端只承载「我的测评」：消息提醒 + 我的测评任务
   · 「指定评价人」为按需展示模块：当前账号没有需要指定评价人的下属时整块不展示，
     直接展示「参与的测评」
   · 手机上可直接完成：指定评价人（添加 / 移除 / 提交生效 / 申请豁免）、参与测评（一题一屏作答）
   · 入口：泛微 OA 待办 / 企业邮件通知直接跳转，无需二次登录
   · 本文件不再并入 PC 原型：由 test/build-mobile.js 打包为
     「360移动端原型-单文件版.html」，双击即可在任意电脑浏览器打开
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App, DB = global.DB, S = A.S;
  var esc = A.esc;

  var RULE = DB.PROJECT.rule;
  /* 项目级规则：新建项目时 HR 可自定义，随评价关系保存；老关系回落到系统默认 */
  function ruleOf(r) { return (r && r.rule) || RULE; }
  var GROUP_NAME = { up: '上级评价人', peer: '平级评价人', down: '下属评价人' };
  var SCALE = [
    { v: 5, t: '5 非常符合' }, { v: 4, t: '4 比较符合' }, { v: 3, t: '3 基本符合' },
    { v: 2, t: '2 较少符合' }, { v: 1, t: '1 很不符合' }
  ];
  var KIND_TAG = { '邀请': 'info', '作答': 'err', '指定': 'err', '进度': 'gray', '报告': 'ok',
    '异常答卷': 'err', '豁免审核': 'warn', '关系审核': 'warn' };

  /* ---------------- 移动端状态 ---------------- */
  function M() {
    if (!S.m) {
      S.m = { tab: 'task', page: 'home', sid: '', tid: '', idx: 0, kw: '', org: '', sel: [], g: '', cfm: null, exReason: '' };
    }
    return S.m;
  }
  function resetM() {
    S.m = { tab: 'task', page: 'home', sid: '', tid: '', idx: 0, kw: '', org: '', sel: [], g: '', cfm: null, exReason: '' };
  }
  function AV() { return global.AssignView || {}; }

  function mbtn(text, act, arg, cls) {
    return '<button class="mbtn ' + (cls || '') + '" data-act="' + act + '"' +
      (arg != null ? ' data-arg="' + esc(arg) + '"' : '') + '>' + text + '</button>';
  }
  function mtag(text, type) { return '<span class="mtag ' + (type || 'gray') + '">' + esc(text) + '</span>'; }

  function mineRelations() {
    var me = A.ident();
    return S.relations.filter(function (r) { return r.by === me.user; });
  }
  function taskOf(tid) {
    return DB.TASKS.filter(function (t) { return t.id === tid; })[0] || A.myTasks()[0] || DB.TASKS[0];
  }
  function relOf(sid) { return A.rel(sid); }

  /* ---------------- 底部导航 ---------------- */
  function tabbar(cur) {
    var unread = A.unreadCount();
    var pending = A.myTasks().filter(function (t) { return t.status !== '已提交'; }).length +
      mineRelations().filter(function (r) { return r.status === 'draft' || r.status === 'rejected'; }).length;
    var items = [
      ['msg', '消息', unread],
      ['task', '任务', pending],
      ['me', '我的', 0]
    ];
    return '<div class="tabbar">' + items.map(function (it) {
      return '<div class="' + (cur === it[0] ? 'on' : '') + '" data-act="mTab" data-arg="' + it[0] + '">' + it[1] +
        (it[2] ? '<span class="mbadge">' + it[2] + '</span>' : '') + '</div>';
    }).join('') + '</div>';
  }

  /* ---------------- Tab 1：消息提醒 ---------------- */
  function msgBody() {
    var msgs = A.inbox();
    var todo = msgs.filter(function (m) { return !!m.act; });
    var info = msgs.filter(function (m) { return !m.act; });
    var h = '';
    h += '<div class="msec">待我处理<span class="cnt">' + todo.length + ' 项</span></div>';
    h += todo.length ? todo.map(function (m) {
      var actBtn;
      if (m.act === 'openSurvey') actBtn = A.cycleOver() ? mbtn('已过测评周期', 'mOpenSurvey', m.arg, 'sm') : mbtn(m.btn || '去作答', 'mOpenSurvey', m.arg, 'sm primary');
      else if (m.act === 'openAssign') actBtn = mbtn(m.btn || '去指定', 'mOpenAssign', m.arg, 'sm primary');
      else actBtn = '<span class="mtag gray">请在PC端处理</span>';
      return '<div class="mcard">' +
        '<div class="t1">' + esc(m.title) + mtag(m.kind, KIND_TAG[m.kind] || 'gray') +
        (S.read[m.id] ? '' : ' <span class="mtag err">未读</span>') + '</div>' +
        '<div class="t2">' + esc(m.body) + '</div>' +
        '<div class="row"><span class="t3">' + m.t + '</span><span style="margin-left:auto">' + actBtn + '</span></div>' +
        '</div>';
    }).join('') : '<div class="mempty">当前没有需要你处理的事项</div>';

    h += '<div class="msec">通知与提醒<span class="cnt">' + info.length + ' 条</span></div>';
    h += info.length ? info.map(function (m) {
      return '<div class="mcard">' +
        '<div class="t1">' + esc(m.title) + mtag(m.kind, KIND_TAG[m.kind] || 'gray') + '</div>' +
        '<div class="t2">' + esc(m.body) + '</div>' +
        '<div class="t3">' + m.t + '</div></div>';
    }).join('') : '<div class="mempty">暂无通知</div>';
    return h;
  }

  /* ---------------- Tab 2：我的测评任务 ---------------- */
  function taskBody() {
    var me = A.ident();
    var mine = mineRelations();
    var hasAssign = mine.length > 0;
    var all = A.myTasks();
    var h = '<div class="mme"><span class="avatar">' + esc(me.name.charAt(0)) + '</span>' +
      '<div><div class="n">' + esc(me.name) + '</div><div class="d">' + esc(me.desc) + '</div></div></div>';

    if (hasAssign) {
      var pendingAssign = mine.filter(function (r) { return r.status === 'draft' || r.status === 'rejected'; }).length;
      h += '<div class="mstat"><div><div class="v">' + pendingAssign + '</div><div class="l">待我指定评价人</div></div>' +
        '<div><div class="v">' + all.filter(function (t) { return t.status !== '已提交'; }).length + '</div><div class="l">待我作答</div></div></div>';
      h += '<div class="msec">一、指定评价人<span class="cnt">共 ' + mine.length + ' 位下属</span></div>';
      h += '<div class="mrule">系统默认规则：上级 ' + RULE.up + '　自评 1（自动）　平级 ≥' + RULE.peer + '　下属 ≥' + RULE.down +
        '<br>人数确实不足时可提交<b>规则豁免申请</b>，由 HR 审核。</div>';
      h += mine.map(function (r) {
        var s = A.user(r.subject);
        var st = AV().ST ? AV().ST[r.status] : [r.status, 'gray'];
        var editable = r.status === 'draft' || r.status === 'rejected';
        var label = r.status === 'rejected' ? '重新指定'
          : (editable ? (r.up.length + r.peer.length + r.down.length > 1 ? '继续指定' : '开始指定') : '查看');
        return '<div class="mcard" data-act="mOpenAssign" data-arg="' + r.subject + '" style="cursor:pointer">' +
          '<div class="t1">' + esc(s.name) + mtag(st[0], st[1]) + '</div>' +
          '<div class="t2">' + esc(s.org) + ' · ' + esc(s.pos) + '</div>' +
          '<div class="mrow"><span class="meta">上级 ' + r.up.length + '/' + RULE.up + '</span>' +
          '<span class="meta">平级 ' + r.peer.length + '/' + RULE.peer + '</span>' +
          '<span class="meta">下属 ' + r.down.length + '/' + RULE.down + '</span>' +
          '<span style="margin-left:auto">' + mbtn(label, 'mOpenAssign', r.subject, 'sm ' + (editable ? 'primary' : '')) + '</span></div>' +
          (r.status === 'rejected' ? '<div class="t3" style="color:#c0392b">HR退回：' + esc(r.rejectReason || '') + '</div>' : '') +
          (r.status === 'exempt' ? '<div class="t3" style="color:#8a5a08">豁免申请待HR审核</div>' : '') +
          '</div>';
      }).join('');
      h += '<div class="msec">二、参与的测评<span class="cnt">共 ' + all.length + ' 项</span></div>';
    } else {
      h += '<div class="mstat"><div><div class="v">' + all.filter(function (t) { return t.status !== '已提交'; }).length +
        '</div><div class="l">待我作答</div></div>' +
        '<div><div class="v">' + (all.length - all.filter(function (t) { return t.status !== '已提交'; }).length) +
        '</div><div class="l">已完成作答</div></div></div>';
      h += '<div class="msec">参与的测评<span class="cnt">共 ' + all.length + ' 项</span></div>';
    }

    var pending = all.filter(function (t) { return t.status !== '已提交'; });
    var done = all.filter(function (t) { return t.status === '已提交'; });
    h += pending.length ? pending.map(taskCard).join('') : '<div class="mempty">没有待完成的作答任务</div>';
    if (done.length) {
      h += '<div class="msec">已完成<span class="cnt">' + done.length + ' 项</span></div>';
      h += done.map(function (t) {
        var subj = A.user(t.subject);
        return '<div class="mcard" style="opacity:.8"><div class="t1">' +
          (t.roleKey === 'self' ? '自评（本人）' : '评价：' + esc(subj.name)) + mtag(t.role, 'gray') + '</div>' +
          '<div class="t3">提交时间：' + t.lastSave + '</div></div>';
      }).join('');
    }
    return h;
  }

  function taskCard(t) {
    var subj = A.user(t.subject);
    var total = A.qTotal();
    var done = Math.min(total, A.countAnswered(t.id));
    var pct = Math.round(done / total * 100);
    return '<div class="mcard">' +
      '<div class="t1">' + (t.roleKey === 'self' ? '自评（本人）' : '评价：' + esc(subj.name)) + mtag(t.role, t.roleKey === 'self' ? 'info' : 'gray') + '</div>' +
      '<div class="t2">' + (t.roleKey === 'self' ? '评价对象：本人' : '评价对象：' + esc(subj.name) + '（' + esc(subj.org) + '·' + esc(subj.pos) + '）') + '</div>' +
      '<div class="t3">题目 ' + total + ' 题　｜　截止 ' + t.deadline + '　｜　进度 ' + done + '/' + total + '（' + pct + '%）</div>' +
      '<div style="margin-top:8px">' + A.progress(pct, pct === 100 ? 'ok' : (pct > 0 ? 'warn' : 'err')) + '</div>' +
      '<div class="row"><span style="margin-left:auto">' +
      (A.cycleOver() ? mtag('已过测评周期', 'err') + ' ' + mbtn('查看说明', 'mOpenSurvey', t.id, 'sm')
        : mbtn(done > 0 ? '继续作答' : '开始作答', 'mOpenSurvey', t.id, 'primary')) + '</span></div>' +
      '</div>';
  }

  /* ---------------- Tab 3：我的 ---------------- */
  function meBody() {
    var me = A.ident();
    var u = A.user(me.user);
    var roleMap = { hr: 'HR（测评管理员）', admin: '超级管理员', up: '上级', subject: '被评价者', rater: '评价人' };
    var h = '<div class="mme"><span class="avatar">' + esc(me.name.charAt(0)) + '</span>' +
      '<div><div class="n">' + esc(me.name) + '</div><div class="d">' + esc(u.org) + ' · ' + esc(u.pos) + '</div></div></div>';
    h += '<div class="mcard"><div class="t2" style="line-height:2">' +
      '<div>工号：<b>' + u.no + '</b></div>' +
      '<div>部门：<b>' + esc(u.org) + '</b></div>' +
      '<div>岗位：<b>' + esc(u.pos) + '</b></div>' +
      '<div>层级：<b>' + esc(u.level) + '</b></div>' +
      '<div>登录方式：<b>泛微 OA 单点登录（SSO）</b></div></div></div>';
    h += '<div class="mcard"><div class="t1">你在本项目中的角色</div>' +
      '<div class="t2" style="margin-top:6px">' + me.roles.map(function (r) {
        return mtag(roleMap[r] || r, r === 'hr' || r === 'admin' ? 'info' : 'gray');
      }).join(' ') + '</div>' +
      '<div class="t3">角色由你在项目中的实际身份自动判定，无需登录时选择。</div></div>';
    h += '<div class="mcard"><div class="t1">当前项目</div>' +
      '<div class="t2">' + esc(DB.PROJECT.name) + '</div>' +
      '<div class="t3">' + DB.PROJECT.start + ' ~ ' + DB.PROJECT.end + ' · ' + esc(DB.PROJECT.status) + '</div></div>';
    h += '<div class="mcard"><div class="t1">演示：切换账号</div>' +
      '<div class="t2" style="margin-top:8px"><select class="msel" data-change="mSwitchAccount">' +
      DB.ACCOUNTS.map(function (x) {
        var uu = A.user(x.user);
        return '<option value="' + x.key + '"' + (x.key === S.ident ? ' selected' : '') + '>' +
          esc(uu.name) + '（' + esc(uu.pos) + '）</option>';
      }).join('') + '</select></div></div>';
    h += '<div style="margin-top:14px">' + mbtn('退出登录', 'mLogout', null, 'block') + '</div>';
    return h;
  }

  /* ---------------- 子页：指定评价人 ---------------- */
  function assignBody() {
    var m = M();
    var r = relOf(m.sid);
    if (!r) return '<div class="mempty">未找到该被评价者</div>';
    var s = A.user(m.sid);
    var c = AV().check(r);
    var editable = AV().canEdit(r);
    var h = '<div class="mcard"><div class="t1">' + esc(s.name) + (AV().statusTag ? AV().statusTag(r) : '') + '</div>' +
      '<div class="t2">' + esc(s.org) + ' · ' + esc(s.pos) + '（' + esc(s.level) + '）</div>' +
      '<div class="t3">指定人：' + esc(A.uname(r.by)) + (S.ident !== r.by ? ' ｜ 当前为查看模式' : '') + '</div></div>';

    if (r.status === 'rejected') h += '<div class="mrule" style="background:#fdecea;border-color:#f3c6c0;color:#96291d"><b>HR 退回：</b>' + esc(r.rejectReason || '') + '</div>';
    if (r.status === 'exempt') h += '<div class="mrule" style="background:#fdf4e3;border-color:#f0d9a8;color:#8a5a08"><b>规则豁免申请待 HR 审核：</b>' + esc(r.exemptReason || '') + '</div>';
    if (r.status === 'approved') h += '<div class="mrule" style="background:#eaf6ef;border-color:#bfe3cd;color:#1f6b43"><b>已生效：</b>评价人已收到作答邀请。</div>';

    h += '<div class="mrule">系统默认规则：上级 ' + RULE.up + '　自评 1（自动）　平级 ≥' + RULE.peer + '　下属 ≥' + RULE.down +
      '<br>当前：上级 <span class="st ' + (r.up.length >= RULE.up ? 'ok' : 'no') + '">' + r.up.length + '/' + RULE.up + '</span>' +
      '　平级 <span class="st ' + (r.peer.length >= RULE.peer ? 'ok' : 'no') + '">' + r.peer.length + '/' + RULE.peer + '</span>' +
      '　下属 <span class="st ' + (r.down.length >= RULE.down ? 'ok' : 'no') + '">' + r.down.length + '/' + RULE.down + '</span>' +
      '　合计 <b>' + c.total + '</b> 人（上限 ' + RULE.max + '）</div>';

    ['up', 'peer', 'down'].forEach(function (g) {
      var need = RULE[g], ok = r[g].length >= need;
      h += '<div class="mcard"><div class="t1">' + GROUP_NAME[g] +
        '<span class="st ' + (ok ? 'ok' : 'no') + '" style="margin-left:auto;font-size:12.5px">' + r[g].length + '/' + need +
        (ok ? ' ✓' : ' ✗ 还差 ' + (need - r[g].length) + ' 人') + '</span></div>';
      h += r[g].length ? r[g].map(function (uid) {
        var u = A.user(uid);
        var auto = (g === 'up' && uid === r.by);
        return '<div class="mrow"><div><div class="nm">' + esc(u.name) + (auto ? ' <span class="mtag gray">我</span>' : '') + '</div>' +
          '<div class="meta">' + esc(u.org) + ' · ' + esc(u.pos) + '</div></div>' +
          '<span style="margin-left:auto">' + (auto ? '<span class="mtag gray">系统自动</span>'
            : (editable ? mbtn('移除', 'mRemove', m.sid + '|' + g + '|' + uid, 'sm danger') : '')) + '</span></div>';
      }).join('') : '<div class="mempty" style="padding:12px 0">尚未指定</div>';
      if (editable) {
        h += '<div class="row"><span style="margin-left:auto">' + mbtn('+ 添加' + GROUP_NAME[g], 'mAdd', m.sid + '|' + g, 'sm') + '</span></div>';
      }
      h += '</div>';
    });

    h += '<div class="mcard"><div class="t1">自评</div>' +
      '<div class="t2">' + esc(s.name) + '（本人）　' + mtag('系统自动生成', 'info') + '</div></div>';

    if (editable && !c.ok) {
      h += '<div class="mcard"><div class="t1">规则豁免申请</div>' +
        '<div class="t2">未满足默认规则（还差：上级 ' + c.lack.up + ' / 平级 ' + c.lack.peer + ' / 下属 ' + c.lack.down +
        ' 人）。若因人员结构确实无法满足，请填写原因并推送至 HR 审核。</div>' +
        '<div style="margin-top:8px"><textarea class="mta" data-input="mExReason" placeholder="必填，如：被评价者为班组长，层级上无直接下属">' +
        esc(m.exReason || '') + '</textarea></div></div>';
    }
    return h;
  }
  function assignFoot() {
    var m = M();
    var r = relOf(m.sid);
    if (!r || !AV().canEdit(r)) return mbtn('返回', 'mBack', null, 'block');
    var c = AV().check(r);
    return mbtn('保存草稿', 'mSaveRel', m.sid) +
      (c.ok ? mbtn('提交并生效', 'mSubmitRel', m.sid, 'primary') : mbtn('推送HR审核', 'mApplyExempt', m.sid, 'primary'));
  }

  /* ---------------- 子页：添加评价人 ---------------- */
  function pickRows() {
    var m = M();
    var r = relOf(m.sid);
    var list = DB.USERS.filter(function (u) {
      if (u.status !== '在职') return false;
      if (u.id === m.sid) return false;
      if (m.kw && (u.name + u.no + u.org + u.pos).indexOf(m.kw) < 0) return false;
      if (m.org && u.org.indexOf(m.org) < 0) return false;
      return true;
    });
    if (!list.length) return '<div class="mempty">无匹配人员（离职人员已自动过滤）</div>';
    return list.map(function (u) {
      var why = '', dis = false;
      var existG = ['up', 'peer', 'down'].filter(function (g) { return r[g].indexOf(u.id) >= 0; })[0];
      if (existG) { why = '已是' + GROUP_NAME[existG]; dis = true; }
      if (u.id === r.by && m.g !== 'up') { why = '是被评价者的直接上级'; dis = true; }
      var on = m.sel.indexOf(u.id) >= 0;
      return '<div class="mpickrow' + (on ? ' on' : '') + (dis ? ' dis' : '') + '"' +
        (dis ? '' : ' data-act="mPickToggle" data-arg="' + u.id + '" style="cursor:pointer"') + '>' +
        '<span class="ck">' + (on ? '✓' : '') + '</span>' +
        '<div style="min-width:0"><div class="nm">' + esc(u.name) + '</div>' +
        '<div class="meta">' + esc(u.no) + ' · ' + esc(u.org) + ' · ' + esc(u.pos) + '</div></div>' +
        (why ? '<span class="why">' + why + '</span>' : '') + '</div>';
    }).join('');
  }
  function pickBody() {
    var m = M();
    var subj = A.user(m.sid);
    return '<div class="mrule">被评价者：<b>' + esc(subj.name) + '</b>（' + esc(subj.org) + '·' + esc(subj.pos) + '）　当前添加：<b>' +
      GROUP_NAME[m.g] + '</b></div>' +
      '<input type="text" class="minput" id="m-kw" value="' + esc(m.kw) + '" placeholder="搜索姓名 / 工号 / 部门 / 岗位" data-input="mPickKw">' +
      '<select class="msel" data-change="mPickOrg" style="margin-bottom:10px">' +
      '<option value="">全部组织</option>' +
      ['船体车间', '涂装车间', '机电车间', '生产中心本部'].map(function (o) {
        return '<option value="' + o + '"' + (m.org === o ? ' selected' : '') + '>' + o + '</option>';
      }).join('') + '</select>' +
      '<div id="m-pick-list">' + pickRows() + '</div>';
  }
  function pickFoot() {
    var m = M();
    return mbtn('取消', 'mBack', null) + mbtn('确认添加（' + m.sel.length + '）', 'mPickOk', null, 'primary');
  }

  /* ---------------- 子页：参与测评（一题一屏） ---------------- */
  function surveyItems() {
    var qs = A.questions();
    return qs.map(function (q) { return { type: 'q', q: q }; })
      .concat(DB.OPEN_Q.map(function (o) { return { type: 'o', o: o }; }));
  }
  function surveyBody() {
    var m = M();
    var t = taskOf(m.tid);
    var ans = S.answers[t.id] || (S.answers[t.id] = {});
    var all = surveyItems();
    var idx = Math.max(0, Math.min(m.idx || 0, all.length - 1));
    m.idx = idx;
    var cur = all[idx];
    var total = A.qTotal();
    var done = A.countAnswered(t.id);
    var pct = Math.round(done / total * 100);
    var h = '<div style="margin-bottom:10px">' + A.progress(pct, pct === 100 ? 'ok' : 'warn') +
      '<div class="t3" style="margin-top:4px">已答 ' + done + ' / ' + total + ' 题（' + pct + '%）· 第 ' + (idx + 1) + ' / ' + all.length + ' 题</div></div>';
    h += '<div class="manon">🔒 匿名承诺：被评价者只会看到本组汇总结果，不会看到你的姓名与打分。</div>';
    if (cur.type === 'q') {
      var v = ans[cur.q.id];
      h += '<div class="mcard"><div class="t3">' + esc(A.comp(cur.q.comp).name) + ' · 第 ' + cur.q.no + ' / ' + A.questions().length + ' 题</div>' +
        '<div style="font-size:15px;line-height:1.7;margin:6px 0 12px">' + esc(A.questionText(cur.q)) + '</div>' +
        SCALE.map(function (s) {
          return '<span class="opt-v' + (v === s.v ? ' on' : '') + '" data-act="mAnswer" data-arg="' + t.id + '|' + cur.q.id + '|' + s.v + '">' + s.t + '</span>';
        }).join('') +
        '<div style="margin-top:4px">' + A.link(S.barsOpen[cur.q.id] ? '收起评分参考 ▴' : '查看评分参考 ▾', 'mBars', cur.q.id) + '</div>' +
        (S.barsOpen[cur.q.id] ? barsHtml(cur.q.comp) : '') + '</div>';
    } else {
      h += '<div class="mcard"><div class="t3">开放题 · ' + cur.o.id.replace('O', '') + ' / ' + DB.OPEN_Q.length +
        (cur.o.required ? ' · 必答' : ' · 选填') + '</div>' +
        '<div style="font-size:15px;line-height:1.7;margin:6px 0 10px">' + esc(cur.o.text) + '</div>' +
        '<textarea class="mta" data-input="mOpenInput" data-arg="' + t.id + '|' + cur.o.id + '" maxlength="' + cur.o.max + '" placeholder="请具体描述，避免使用&quot;很好&quot;&quot;一般&quot;等笼统表述">' +
        esc(ans[cur.o.id] || '') + '</textarea>' +
        '<div class="t3" style="text-align:right">已输入 <span id="m-cnt-' + cur.o.id + '">' + (ans[cur.o.id] || '').length + '</span>/' + cur.o.max + ' 字</div></div>';
    }
    return h;
  }
  function barsHtml(code) {
    var b = DB.BARS[code];
    if (!b) return '';
    var c = A.comp(code);
    return '<div class="bars-box" style="margin-top:8px"><div style="color:#7b8794;margin-bottom:6px">评分参考 · ' + esc(c.name) + '</div>' +
      '<div><b>5 分</b>' + esc(b[5]) + '</div>' +
      '<div><b>3 分</b>' + esc(b[3]) + '</div>' +
      '<div><b>1 分</b>' + esc(b[1]) + '</div></div>';
  }
  function surveyFoot() {
    var m = M();
    var t = taskOf(m.tid);
    var all = surveyItems();
    var last = (m.idx || 0) >= all.length - 1;
    return mbtn('上一题', 'mPrev', null) + mbtn('暂存', 'mSaveDraft', t.id) +
      (last ? mbtn('提交', 'mSubmit', t.id, 'primary') : mbtn('下一题', 'mNext', null, 'primary'));
  }

  /* ---------------- 手机壳 ---------------- */
  function renderPhone() {
    var m = M();
    var h = '', foot = '', tabs = true, title = '', back = false;
    if (m.page === 'assign') {
      title = '指定评价人'; back = true; tabs = false; h = assignBody(); foot = assignFoot();
    } else if (m.page === 'pick') {
      title = '添加' + GROUP_NAME[m.g]; back = true; tabs = false; h = pickBody(); foot = pickFoot();
    } else if (m.page === 'survey') {
      var t = taskOf(m.tid);
      title = t.roleKey === 'self' ? '360自评' : '评价：' + A.uname(t.subject);
      back = true; tabs = false;
      if (A.cycleOver() && t.status !== '已提交') {
        /* 已过测评周期：问卷不可被打开、填写、提交 */
        title = '已过测评周期';
        h = '<div class="mcard"><div class="t1" style="color:#c0392b">已过测评周期</div>' +
          '<div class="t2" style="margin-top:6px;line-height:1.8">本次测评的作答周期为 <b>' + esc(A.cycleOf().start) + ' ~ ' + esc(A.cycleOf().end) +
          '</b>，当前已超过截止日期，问卷<b>不能被打开、填写或提交</b>。<br>如需补答，请联系测评管理员在「项目总览 → 调整测评周期」中延长周期。</div></div>';
        foot = mbtn('返回', 'mBack', null, 'primary');
      } else { h = surveyBody(); foot = surveyFoot(); }
    } else if (m.tab === 'msg') { title = '消息提醒'; h = msgBody(); }
    else if (m.tab === 'me') { title = '我的'; h = meBody(); }
    else { title = '我的测评任务'; h = taskBody(); }

    if (m.cfm) {
      h += '<div class="mcfm"><div class="t">' + esc(m.cfm.title) + '</div><div class="x">' + m.cfm.msg + '</div></div>';
      foot = mbtn('取消', 'mCfmCancel', null) + mbtn(m.cfm.ok || '确认', 'mCfmOk', null, 'primary');
    }

    return '<div class="phone">' +
      '<div class="ph-head"><div style="display:flex;align-items:center;gap:8px">' +
      (back ? '<span class="mback" data-act="mBack">‹</span>' : '') +
      '<b>' + esc(title) + '</b>' +
      (m.page === 'home' ? '<span style="margin-left:auto;font-size:11.5px;opacity:.85">' + esc(DB.PROJECT.name) + '</span>' : '') +
      '</div></div>' +
      '<div class="ph-body" id="m-body">' + h + '</div>' +
      (foot ? '<div class="ph-foot">' + foot + '</div>' : '') +
      (tabs ? tabbar(m.tab) : '') +
      '</div>';
  }

  /* ---------------- 独立版外壳：标题 / 账号切换 / 说明 ---------------- */
  function pageName() {
    var m = M();
    return m.page === 'home' ? ({ msg: '消息提醒', task: '我的测评任务', me: '我的' })[m.tab]
      : m.page === 'assign' ? '指定评价人' : m.page === 'pick' ? '添加评价人' : '参与测评';
  }
  function shellPage() {
    var me = A.ident();
    var mine = mineRelations();
    return '<div class="mshell">' +
      '<div class="mshell-top">' +
      '<div class="mshell-title">' + (global.logoHtml ? global.logoHtml(24, false) : '') + '360人才测评系统 · 移动端原型</div>' +
      '<div class="mshell-sub">独立单文件 · 双击即可在任意电脑浏览器打开（无需联网、无需安装）　｜　当前账号：' +
      esc(me.name) + '（' + esc(me.desc) + '）</div>' +
      '</div>' +
      '<div class="phone-wrap">' + renderPhone() +
      '<div class="phone-note">' +
      '<div class="card"><h3>移动端范围</h3><div style="font-size:13.5px;line-height:1.9">' +
      '· <b>只保留「我的测评」模块</b>：消息提醒 + 我的测评任务；报告查看、对比分析、数据导出等重交互功能仅在 PC 端提供<br>' +
      '· <b>指定评价人为按需展示模块</b>：当前账号没有需要指定评价人的下属时，任务页不展示该区块，直接展示「参与的测评」<br>' +
      '· <b>手机上可直接完成</b>：指定评价人（逐组添加 / 移除 / 提交生效 / 申请豁免）、参与测评（一题一屏作答）<br>' +
      '· <b>入口</b>：泛微 OA 待办 / 企业邮件通知直接跳转，无需二次登录' +
      '</div></div>' +
      '<div class="card"><h3>交互设计要点</h3><div style="font-size:13.5px;line-height:1.9">' +
      '· <b>一题一屏</b>：减少滚动，单手可完成作答<br>' +
      '· <b>纵向大按钮</b>：选项与操作按钮高度 ≥44px，符合手指点击习惯<br>' +
      '· <b>匿名承诺常驻</b>：作答页首屏展示，降低一线员工顾虑<br>' +
      '· <b>进度可见</b>：顶部进度条 + 已答/总题数<br>' +
      '· <b>自动保存</b>：每次点击即保存，中断后可从断点继续<br>' +
      '· <b>内联确认</b>：提交 / 豁免 / 移除等操作在页面内确认，不弹独立窗口<br>' +
      '· <b>选人即点即选</b>：整行可点，已选高亮；不可选人员直接标注原因' +
      '</div></div>' +
      '<div class="card"><h3>演示操作</h3>' +
      '<div style="font-size:13px;color:#52606d;margin-bottom:8px">切换账号查看不同角色下的移动端（指定评价人模块按需展示）：</div>' +
      '<div class="toolbar"><div class="seg">' +
      DB.ACCOUNTS.map(function (x) {
        var u = A.user(x.user);
        return '<button class="' + (x.key === S.ident ? 'on' : '') + '" data-act="mSwitchAccount" data-arg="' + x.key + '">' + esc(u.name) + '</button>';
      }).join('') + '</div></div>' +
      '<div style="font-size:13px;color:#52606d;margin-top:10px">当前页面：<b>' + esc(pageName()) +
      '</b>　｜　下属需指定：<b>' + mine.length + '</b> 位</div>' +
      '<div style="font-size:12.5px;color:#7b8794;margin-top:8px">本文件为演示原型，全部数据为演示数据，不含任何真实人员信息。</div>' +
      '</div></div></div></div>';
  }

  /* 独立版登录页（退出后展示，模拟 OA 单点登录） */
  function loginPage() {
    return '<div class="login-wrap"><div class="login-card">' +
      '<div class="brand-top">' + (global.logoHtml ? global.logoHtml(32, false) : '') + '</div>' +
      '<h2>360人才测评系统 · 移动端</h2>' +
      '<div class="sub">企业内部管理者发展诊断平台</div>' +
      '<div class="alert info" style="font-size:12.5px">通过泛微 OA 单点登录（SSO）进入，系统不单独维护账号密码。<br>' +
      '<b>登录时不需要选择身份</b>——进入系统后，消息提醒会告诉你需要做什么。</div>' +
      '<button class="btn primary" data-act="mSsoLogin">通过泛微OA登录</button>' +
      '<div class="roles"><p>以下为演示用各角色，真实环境不展示该内容</p>' +
      '<div class="acct-list">' +
      DB.ACCOUNTS.map(function (x) {
        var u = A.user(x.user);
        return '<button class="acct" data-act="mSwitchAccount" data-arg="' + x.key + '">' +
          '<b>' + esc(u.name) + '</b><span>' + esc(u.org) + ' · ' + esc(u.pos) + '</span>' +
          '<em>' + esc(x.note) + '</em></button>';
      }).join('') +
      '</div></div></div></div>';
  }

  /* 独立版渲染入口：接管 App.render / App.go，不依赖 PC 端外壳 */
  function renderStandalone() {
    var app = document.getElementById('app');
    if (!app) return;
    app.innerHTML = S.mLoggedOut ? loginPage() : shellPage();
    try { window.scrollTo(0, 0); } catch (e) {}
  }
  A.render = renderStandalone;
  A.go = function (id) {
    if (id === 'login') { S.mLoggedOut = true; resetM(); }
    else { S.mLoggedOut = false; }
    renderStandalone();
  };
  if (A.actions) A.actions.go = function (arg) { A.go(arg); };

  /* ---------------- 动作 ---------------- */
  A.on('mTab', function (t) { var m = M(); m.tab = t; m.page = 'home'; m.cfm = null; A.render(); });
  A.on('mBack', function () {
    var m = M();
    if (m.page === 'pick') { m.page = 'assign'; m.sel = []; m.kw = ''; m.org = ''; }
    else { m.page = 'home'; m.idx = 0; }
    m.cfm = null;
    A.render();
  });
  A.on('mOpenAssign', function (sid) {
    var m = M(); m.page = 'assign'; m.sid = sid; m.cfm = null; m.exReason = '';
    A.render();
  });
  A.on('mOpenSurvey', function (tid) {
    /* 已过测评周期时仍可点击链接，但只展示「已过测评周期」提示，不进入作答 */
    var m = M(); m.page = 'survey'; m.tid = tid; m.idx = 0; m.cfm = null;
    A.render();
    if (A.cycleOver()) A.toast('已过测评周期，问卷不能被打开、填写或提交', 'err');
  });

  /* 指定评价人 */
  A.on('mAdd', function (arg) {
    var p = arg.split('|'), m = M();
    m.sid = p[0]; m.g = p[1]; m.page = 'pick'; m.sel = []; m.kw = ''; m.org = ''; m.cfm = null;
    A.render();
  });
  A.on('mPickKw', function (v) {
    var m = M(); m.kw = v;
    var box = document.getElementById('m-pick-list');
    if (box) box.innerHTML = pickRows();
  });
  A.on('mPickOrg', function (v) { M().org = v; A.render(); });
  A.on('mPickToggle', function (uid) {
    var m = M(), i = m.sel.indexOf(uid);
    if (i >= 0) m.sel.splice(i, 1); else m.sel.push(uid);
    A.render();
  });
  A.on('mPickOk', function () {
    var m = M(), r = relOf(m.sid);
    if (!m.sel.length) { A.toast('请先选择人员', 'err'); return; }
    m.sel.forEach(function (uid) { if (r[m.g].indexOf(uid) < 0) r[m.g].push(uid); });
    var c = AV().check(r);
    A.toast('已添加 ' + m.sel.length + ' 人' + (c.ok ? '，已满足默认规则' : ''), 'ok');
    m.page = 'assign'; m.sel = [];
    A.render();
  });
  A.on('mRemove', function (arg) {
    var p = arg.split('|'), m = M();
    m.cfm = {
      title: '移除评价人',
      msg: '确认将 <b>' + esc(A.uname(p[2])) + '</b> 从' + GROUP_NAME[p[1]] + '中移除？<br>若该评价人已开始作答，其未完成答卷将标记为"已失效"。',
      ok: '确认移除',
      fn: function () {
        var r = relOf(p[0]), i = r[p[1]].indexOf(p[2]);
        if (i >= 0) r[p[1]].splice(i, 1);
        A.logAudit('移除评价人', A.uname(p[0]) + ' · ' + A.uname(p[2]));
        A.toast('已移除', 'ok');
      }
    };
    A.render();
  });
  A.on('mExReason', function (v) { M().exReason = v; });
  A.on('mSaveRel', function (sid) {
    var r = relOf(sid);
    A.logAudit('保存评价关系草稿', A.uname(sid));
    A.toast('草稿已保存（' + AV().check(r).total + ' 人）', 'ok');
  });
  A.on('mSubmitRel', function (sid) {
    var r = relOf(sid), c = AV().check(r);
    if (!c.ok) { A.toast('未满足默认规则，请补充或提交豁免申请', 'err'); return; }
    M().cfm = {
      title: '提交并生效',
      msg: '已满足系统默认规则，提交后评价关系<b>立即生效</b>，评价人将收到作答邀请。合计 <b>' + c.total + '</b> 人。',
      ok: '确认提交',
      fn: function () {
        r.status = 'approved';
        r.submittedAt = '2026-12-11 ' + A.nowTime().slice(0, 5);
        r.audit.push({ t: r.submittedAt, who: A.ident().name, act: '提交评价关系（移动端 · 规则校验通过，自动生效）' });
        A.logAudit('提交评价关系', A.uname(sid));
        A.toast('评价关系已生效，评价人将收到作答邀请', 'ok');
        var m = M(); m.page = 'home'; m.tab = 'task';
      }
    };
    A.render();
  });
  A.on('mApplyExempt', function (sid) {
    var m = M(), reason = (m.exReason || '').trim();
    if (!reason) { A.toast('请填写豁免申请原因（必填）', 'err'); return; }
    var r = relOf(sid), c = AV().check(r);
    m.cfm = {
      title: '推送HR审核',
      msg: '当前指定人数未满足系统默认规则。确认将<b>规则豁免申请</b>推送至 HR 审核？<br>HR 审核通过后，该被评价者依然可以正常开展360测评。当前合计 ' + c.total + ' 人。',
      ok: '确认推送',
      fn: function () {
        r.status = 'exempt';
        r.exemptReason = reason;
        r.submittedAt = '2026-12-11 ' + A.nowTime().slice(0, 5);
        r.audit.push({ t: r.submittedAt, who: A.ident().name, act: '提交规则豁免申请（移动端）', note: reason });
        S.notifyLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), type: '系统自动', tpl: '规则豁免申请待审核提醒',
          target: '郑HR', channel: 'OA待办 + 邮件', ok: 1, fail: 0 });
        A.logAudit('提交规则豁免申请', A.uname(sid), false, reason);
        A.toast('已推送至HR审核', 'ok');
        var mm = M(); mm.page = 'home'; mm.tab = 'task'; mm.exReason = '';
      }
    };
    A.render();
  });

  /* 参与测评 */
  A.on('mAnswer', function (arg) {
    if (A.cycleOver()) { A.toast('已过测评周期，问卷不能被打开、填写或提交', 'err'); A.render(); return; }
    var p = arg.split('|');
    var ans = S.answers[p[0]] || (S.answers[p[0]] = {});
    ans[p[1]] = +p[2];
    var t = taskOf(p[0]);
    t.answered = A.countAnswered(p[0]);
    t.lastSave = '2026-12-11 ' + A.nowTime().slice(0, 5);
    if (t.status === '未开始') t.status = '进行中';
    A.render();
    A.toast('已保存', 'ok');
  });
  A.on('mBars', function (qid) { S.barsOpen[qid] = !S.barsOpen[qid]; A.render(); });
  A.on('mOpenInput', function (arg, el) {
    if (A.cycleOver()) { A.toast('已过测评周期，问卷不能被打开、填写或提交', 'err'); A.render(); return; }
    var p = arg.split('|');
    var ans = S.answers[p[0]] || (S.answers[p[0]] = {});
    ans[p[1]] = el.value;
    var c = document.getElementById('m-cnt-' + p[1]);
    if (c) c.textContent = el.value.length;
  });
  A.on('mPrev', function () { var m = M(); m.idx = Math.max(0, (m.idx || 0) - 1); A.render(); });
  A.on('mNext', function () { var m = M(); m.idx = (m.idx || 0) + 1; A.render(); });
  A.on('mSaveDraft', function (tid) {
    if (A.cycleOver()) { A.toast('已过测评周期，问卷不能被打开、填写或提交', 'err'); A.render(); return; }
    var t = taskOf(tid);
    t.answered = A.countAnswered(tid);
    t.lastSave = '2026-12-11 ' + A.nowTime().slice(0, 5);
    if (t.status === '未开始') t.status = '进行中';
    A.logAudit('保存答卷草稿', A.uname(t.subject) + '·' + t.role);
    A.toast('草稿已保存（' + t.answered + '/' + A.qTotal() + '）', 'ok');
  });
  A.on('mSubmit', function (tid) {
    if (A.cycleOver()) { A.toast('已过测评周期，问卷不能被打开、填写或提交', 'err'); A.render(); return; }
    var t = taskOf(tid);
    var ans = S.answers[tid] || {};
    var miss = [];
    A.questions().forEach(function (q) { if (ans[q.id] == null) miss.push(q.id); });
    DB.OPEN_Q.forEach(function (o) { if (o.required && !ans[o.id]) miss.push(o.id); });
    if (miss.length) {
      var all = surveyItems(), first = -1;
      for (var i = 0; i < all.length; i++) {
        var id = all[i].type === 'q' ? all[i].q.id : all[i].o.id;
        if (id === miss[0]) { first = i; break; }
      }
      var m = M();
      if (first >= 0) m.idx = first;
      A.toast('还有 ' + miss.length + ' 道必答题未作答，已定位到第一道', 'err');
      A.render();
      return;
    }
    M().cfm = {
      title: '确认提交',
      msg: '提交后<b>不可修改</b>，确认提交？<br>已作答 ' + A.countAnswered(tid) + '/' + A.qTotal() + ' 题。',
      ok: '确认提交',
      fn: function () {
        t.status = '已提交';
        t.answered = A.qTotal();
        t.lastSave = '2026-12-11 ' + A.nowTime().slice(0, 5);
        A.logAudit('提交答卷', A.uname(t.subject) + '·' + t.role);
        A.toast('提交成功，感谢你的评价', 'ok');
        var mm = M(); mm.page = 'home'; mm.tab = 'task'; mm.idx = 0;
      }
    };
    A.render();
  });

  /* 内联确认 */
  A.on('mCfmCancel', function () { M().cfm = null; A.render(); });
  A.on('mCfmOk', function () {
    var m = M(), fn = m.cfm && m.cfm.fn;
    m.cfm = null;
    if (fn) fn();
    A.render();
  });

  /* 账号 */
  A.on('mSwitchAccount', function (key) {
    S.ident = key;
    S.read = {};
    S.mLoggedOut = false;
    resetM();
    A.toast('已切换登录账号：' + A.ident().name + '（' + A.ident().role + '）', 'ok');
    A.render();
  });
  A.on('mLogout', function () { resetM(); A.go('login'); });
  A.on('mSsoLogin', function () {
    S.ident = DB.ACCOUNTS[0].key;
    S.read = {};
    S.mLoggedOut = false;
    resetM();
    A.toast('登录成功：' + A.ident().name, 'ok');
    A.render();
  });

  /* 独立版所需的「指定评价人」规则校验（不依赖 PC 端 views-relation.js） */
  if (!global.AssignView) {
    var ST = {
      draft: ['待上级指定', 'err'], exempt: ['豁免待HR审核', 'warn'],
      approved: ['已生效', 'ok'], rejected: ['HR退回', 'err']
    };
    global.AssignView = {
      GROUP_NAME: GROUP_NAME, RULE: RULE, ST: ST,
      evalCount: function (uid) {
        var n = 0;
        S.relations.forEach(function (r) {
          if (r.up.indexOf(uid) >= 0 || r.peer.indexOf(uid) >= 0 || r.down.indexOf(uid) >= 0) n++;
        });
        return n;
      },
      check: function (r) {
        var RL = ruleOf(r);
        var ok = r.up.length >= RL.up && r.peer.length >= RL.peer && r.down.length >= RL.down;
        var total = r.up.length + r.peer.length + r.down.length + 1;
        return {
          ok: ok && total <= RL.max, total: total, over: total > RL.max,
          lack: {
            up: Math.max(0, RL.up - r.up.length), peer: Math.max(0, RL.peer - r.peer.length),
            down: Math.max(0, RL.down - r.down.length)
          }
        };
      },
      statusTag: function (r) { return A.tag(ST[r.status][0], ST[r.status][1]); },
      canEdit: function (r) { return S.ident === r.by && (r.status === 'draft' || r.status === 'rejected'); }
    };
  }

  global.MobileView = { reset: resetM, phone: renderPhone, shell: shellPage, state: M };

  /* 独立版启动：默认以「生产总监」账号演示（同时含指定评价人与参与的测评） */
  S.ident = 'u26';
  S.read = {};
  resetM();
  renderStandalone();
})(window);
