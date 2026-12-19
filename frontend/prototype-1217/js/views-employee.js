/* ============================================================
   员工端视图：登录 / 我的测评任务 / 问卷作答 / 移动端 / 我的测评 / 我的报告 / IDP
   ------------------------------------------------------------
   · 登录页不选择身份，账号由 OA 单点登录识别
   · 只要有测评任务，任何员工界面都可进入 360 作答（上级评价 / 自评 / 平级 / 下属评价）
   · 自评与他评使用完全相同的题本，不做人称称谓区分；题本中不设"无法评价"项
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App, DB = global.DB, S = A.S;
  var esc = A.esc, btn = A.btn, link = A.link, tag = A.tag, table = A.table, CH = A.CH;

  /* ---------------- 登录页 ---------------- */
  A.route('login', {
    render: function () {
      return '<div class="login-wrap"><div class="login-card">' +
        '<div class="brand-top">' + (global.logoHtml ? global.logoHtml(34, false) : '') + '</div>' +
        '<h2>360人才测评系统</h2>' +
        '<div class="sub">企业内部管理者发展诊断平台</div>' +
        '<div class="alert info" style="font-size:12.5px">通过泛微 OA 单点登录（SSO）进入，系统不单独维护账号密码。<br>' +
        '<b>登录时不需要选择身份</b>——进入系统后，消息提醒会告诉你需要做什么。</div>' +
        btn('通过泛微OA登录', 'ssoLogin', null, 'primary') +
        '<div class="roles"><p>以下为演示用各角色，真实环境不展示该内容</p>' +
        '<div class="acct-list">' +
        DB.ACCOUNTS.map(function (x) {
          var u = A.user(x.user);
          return '<button class="acct" data-act="pickAccount" data-arg="' + x.key + '">' +
            '<b>' + esc(u.name) + '</b><span>' + esc(u.org) + ' · ' + esc(u.pos) + '</span>' +
            '<em>' + esc(x.note) + '</em></button>';
        }).join('') +
        '</div></div></div></div>';
    }
  });
  A.on('ssoLogin', function () {
    S.ident = DB.ACCOUNTS[0].key;
    S.read = {};
    A.toast('登录成功：' + A.ident().name, 'ok');
    A.go(A.homeRoute());
  });
  A.on('pickAccount', function (key) {
    S.ident = key;
    S.read = {};
    A.toast('登录成功：' + A.ident().name + '（' + A.ident().role + '）', 'ok');
    A.go(A.homeRoute());
  });

  /* ---------------- 我的测评任务 ----------------
     本页统一管理本次测评中「我需要做的两类工作」：
       一、指定评价人 —— 为下属指定360评价人（由 views-relation.js 的 AssignView.section 提供）
       二、参与的测评 —— 本人需要作答的360测评（自评 / 上级评价 / 平级评价 / 下属评价）
     评价人指定工作已并入本页统一管理，不再单独设「待指定评价人」菜单 */
  function todoCard(t) {
    var subj = A.user(t.subject);
    var total = A.qTotal();
    var done = t.status === '已提交' ? total : Math.min(total, A.countAnswered(t.id));
    var pct = Math.round(done / total * 100);
    var cls = t.status === '待提交' ? 'green' : (done > 0 ? 'yellow' : 'red');
    var dot = cls;
    var over = A.cycleOver();
    var act = t.status === '已提交' ? tag('已提交', 'ok')
      : (over ? tag('已过测评周期', 'err') + ' ' + btn('查看说明', 'openSurvey', t.id, 'sm')
        : (done > 0 ? btn('继续作答', 'openSurvey', t.id, 'primary') : btn('开始作答', 'openSurvey', t.id, 'primary')));
    return '<div class="todo-card ' + cls + '">' +
      '<div class="info">' +
      '<div class="t1"><span class="dot ' + dot + '"></span>' +
      (t.roleKey === 'self' ? '自评（本人）' : '评价对象：' + esc(subj.name) + '（' + esc(subj.org) + '·' + esc(subj.pos) + '）') +
      ' ' + tag(t.role, t.roleKey === 'self' ? 'info' : 'gray') + '</div>' +
      '<div class="t2">' +
      '<span>题目：<b>' + total + '</b> 题</span>' +
      '<span>进度：<b>' + done + '/' + total + '</b>（' + pct + '%）</span>' +
      '<span>截止：<b>' + t.deadline + '</b>（剩余 9 天）</span>' +
      '<span>状态：<b>' + esc(t.status) + '</b></span>' +
      '</div>' +
      '<div style="margin-top:8px;max-width:420px">' + A.progress(pct, pct === 100 ? 'ok' : (pct > 0 ? 'warn' : 'err')) + '</div>' +
      '</div>' +
      '<div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end">' + act +
      btn('查看说明', 'showGuide', t.id, 'sm') + '</div></div>';
  }

  /* 第二部分：参与的测评（本人需要作答的任务） */
  function surveySection() {
    var f = S.qFilter || 'all';
    var all = A.myTasks();
    var list = all.filter(function (t) {
      if (f === 'todo') return t.status !== '已提交';
      if (f === 'due') return t.status !== '已提交' && A.countAnswered(t.id) === 0;
      if (f === 'done') return t.status === '已提交';
      return true;
    });
    var pending = list.filter(function (t) { return t.status !== '已提交'; });
    var done = list.filter(function (t) { return t.status === '已提交'; });
    return '<div class="toolbar"><div class="seg">' +
      [['all', '全部'], ['todo', '待完成'], ['due', '未开始'], ['done', '已完成']].map(function (x) {
        return '<button class="' + (f === x[0] ? 'on' : '') + '" data-act="todoFilter" data-arg="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div><div class="sp"></div>' +
      '<span class="mono" style="color:#7b8794">共 ' + all.length + ' 项作答任务</span></div>' +
      (pending.length ? pending.map(todoCard).join('') : '<div class="card"><div class="empty">没有待完成的作答任务</div></div>') +
      '<div class="card"><h3>已完成（' + done.length + '）</h3>' +
      (done.length ? done.map(function (t) {
        var subj = A.user(t.subject);
        return '<div class="todo-card green" style="opacity:.85"><div class="info">' +
          '<div class="t1">' + (t.roleKey === 'self' ? '自评（本人）' : '评价对象：' + esc(subj.name) + '（' + esc(subj.org) + '）') +
          ' ' + tag(t.role, 'gray') + '</div>' +
          '<div class="t2"><span>提交时间：<b>' + t.lastSave + '</b></span></div>' +
          '</div>' + tag('已提交', 'ok') + '</div>';
      }).join('') : '<div class="empty">暂无已完成任务</div>') + '</div>';
  }

  /* ---------------- 对我的评价（原「我的测评」，已并入本页） ----------------
     被评价者视角：只看得到「评价人构成」（上级 / 平级 / 下属 / 自己）与「回收进度」；
     看不到平级、下属评价人具体是谁，也看不到任何人的打分。 */
  var EVAL_GROUPS = [
    { k: 'up', name: '上级', anon: false },
    { k: 'peer', name: '平级', anon: true },
    { k: 'down', name: '下属', anon: true },
    { k: 'self', name: '自己（自评）', anon: false }
  ];
  var ST_TAG = { '已完成': 'ok', '进行中': 'warn', '未开始': 'gray' };

  function myEvalData() {
    var me = A.ident();
    var r = A.rel(me.user);
    if (!r) return null;                       // 当前账号不是被评价者 → 不展示该模块
    var prog = DB.RATER_PROGRESS[me.user] || [];
    var selfTask = DB.TASKS.filter(function (t) { return t.rater === me.user && t.roleKey === 'self'; })[0] || null;
    var rows = EVAL_GROUPS.map(function (g) {
      var members = g.k === 'self' ? [me.user] : (r[g.k] || []).slice();
      var items = members.map(function (uid) {
        var st;
        if (g.k === 'self' && selfTask) {
          st = selfTask.status === '已提交' ? '已完成' : (A.countAnswered(selfTask.id) > 0 ? '进行中' : '未开始');
        } else {
          var p = prog.filter(function (x) { return x.uid === uid && x.roleKey === g.k; })[0];
          st = p ? p.status : '未开始';
        }
        return { uid: uid, status: st };
      });
      return {
        k: g.k, name: g.name, anon: g.anon, items: items, need: items.length,
        done: items.filter(function (x) { return x.status === '已完成'; }).length,
        doing: items.filter(function (x) { return x.status === '进行中'; }).length
      };
    });
    return {
      rel: r, rows: rows, selfTask: selfTask,
      need: rows.reduce(function (s, x) { return s + x.need; }, 0),
      done: rows.reduce(function (s, x) { return s + x.done; }, 0)
    };
  }

  function myEvalSection(no) {
    var d = myEvalData();
    if (!d) return '';
    var me = A.ident();
    var r = d.rel;
    var rep = A.repOf(null, me.user);
    var sent = !!(rep && rep.send === '已授权');
    var st = (global.AssignView && global.AssignView.ST && global.AssignView.ST[r.status]) || [r.status, 'gray'];
    var pct = d.need ? Math.round(d.done / d.need * 100) : 0;
    var up = d.rows[0], peer = d.rows[1], down = d.rows[2], self = d.rows[3];

    var h = '<div class="sec-title">' + no + '、对我的评价<span class="cnt">评价人构成与回收进度 · 匿名（看不到具体评价人与任何打分）</span></div>' +
      '<div class="card"><h3>' + esc(DB.PROJECT.name) + tag(DB.PROJECT.status, 'info') + tag(st[0], st[1]) + '</h3>' +
      A.kv([
        ['测评用途', esc(DB.PROJECT.purpose)],
        ['我的角色', '被评价者（' + esc(me.desc) + '）'],
        ['评价人构成', '上级 <b>' + up.need + '</b> 人 ｜ 平级 <b>' + peer.need + '</b> 人 ｜ 下属 <b>' + down.need + '</b> 人 ｜ 自己 <b>' + self.need + '</b> 人（自评）'],
        ['回收进度', '已回收 <b>' + d.done + '</b> / ' + d.need + ' 份（' + pct + '%）'],
        ['报告开放', esc(A.authOpenText(A.normAuth(DB.PROJECT.auth)))],
        ['报告状态', sent ? tag('已授权', 'ok') : tag('未授权', 'gray') + ' <span style="color:#7b8794">需 HR 授权后你才能查看、下载报告与测评结果</span>']
      ]) +
      '<div style="margin:10px 0 14px;max-width:420px">' + A.progress(pct, pct === 100 ? 'ok' : (pct > 0 ? 'warn' : 'err')) + '</div>' +
      table([
        { label: '评价人组' }, { label: '评价人' }, { label: '应回收', num: 1 }, { label: '已回收', num: 1 },
        { label: '进行中', num: 1 }, { label: '回收进度' }
      ], d.rows.map(function (g) {
        var who;
        if (g.anon) {
          /* 平级 / 下属：只给人数与进度，不展示具体是谁 */
          who = g.need
            ? '<span class="tag gray">匿名 · ' + g.need + ' 人</span> <span style="color:#7b8794;font-size:12.5px">不展示具体是谁</span>'
            : '<span style="color:#7b8794">无</span>';
        } else {
          who = g.items.length ? g.items.map(function (it) {
            var u = A.user(it.uid);
            return esc(u.name) + (g.k === 'self' ? '（本人）' : '（' + esc(u.pos) + '）') + ' ' + tag(it.status, ST_TAG[it.status] || 'gray');
          }).join('　') : '<span style="color:#7b8794">无</span>';
        }
        var p = g.need ? Math.round(g.done / g.need * 100) : 0;
        return ['<b>' + esc(g.name) + '</b>', who, g.need, g.done, g.doing,
          '<div style="min-width:130px">' + A.progress(p, p === 100 ? 'ok' : (p > 0 ? 'warn' : 'err')) +
          '<span class="mono" style="font-size:12px;color:#7b8794">' + p + '%</span></div>'];
      })) +
      A.alert('info', '<div><b>你能看到什么、看不到什么：</b><br>' +
        '✔ 可以看到<b>评价人构成</b>（上级 / 平级 / 下属 / 自己的人数）与<b>各组回收进度</b><br>' +
        '✔ 可以看到<b>上级评价人</b>（你的直接上级）的姓名与作答状态<br>' +
        '✘ <b>看不到</b>平级、下属评价人具体是谁（匿名呈现）<br>' +
        '✘ <b>看不到</b>任何评价人的打分；报告授权前不展示任何分数<br>' +
        '✘ 报告中的分数按评价人组聚合展示，样本不足 ' + DB.PROJECT.rule.minSample + ' 份的组不展示分数</div>') +
      '<div style="margin-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
      (sent ? btn('查看报告', 'go', 'my-report', 'primary') : '<button class="btn disabled">查看报告（未授权）</button>') +
      (d.selfTask && d.selfTask.status !== '已提交' ? btn('去做自评', 'openSurvey', d.selfTask.id) : '') +
      '<span style="font-size:13px;color:#7b8794">' + A.link('查看历史对比', 'go', 'my-history') + '</span>' +
      '</div></div>' +
      '<div class="card"><h3>2025年管理者领导力360测评</h3>' +
      '<div style="font-size:13.5px;color:#52606d">测评时间：2025-11-20 ~ 2025-12-10 ｜ 报告已归档 ｜ ' +
      A.link('查看历史对比', 'go', 'my-history') + '</div></div>';
    return h;
  }

  function todoPage() {
    var me = A.ident();
    var all = A.myTasks();
    var pendingTask = all.filter(function (t) { return t.status !== '已提交'; }).length;
    var mine = S.relations.filter(function (r) { return r.by === me.user; });
    var pendingAssign = mine.filter(function (r) { return r.status === 'draft' || r.status === 'rejected'; }).length;
    /* 「指定评价人」为按需展示模块：当前账号没有需要指定评价人的下属时，整块不展示 */
    var hasAssign = mine.length > 0;
    /* 「对我的评价」为按需展示模块：当前账号在本次测评中是被评价者时才展示 */
    var isSubject = !!A.rel(me.user);

    var h = A.pageHead('我的测评任务', esc(me.name) + '（' + esc(me.desc) + '）· ' + DB.PROJECT.name) +
      (hasAssign
        ? A.alert('info', '<div><b>本页统一管理你在本次测评中的工作：</b><br>' +
          '· <b>指定评价人</b>：为你的下属指定360评价人（上级 / 平级 / 下属），满足系统默认规则后提交即生效；人数确实不足时提交规则豁免申请，由HR审核。<br>' +
          '· <b>参与的测评</b>：你需要作答的360测评。无论你在某次测评中是<b>上级评价、平级评价、下属评价还是自评</b>，都在同一入口作答；<b>自评与他评使用完全相同的题本</b>，仅"评价对象"不同。' +
          (isSubject ? '<br>· <b>对我的评价</b>：别人如何评价你——可查看评价人构成与回收进度；平级、下属评价人匿名呈现，不展示具体是谁，也不展示任何打分。' : '') +
          '</div>')
        : A.alert('info', '<div><b>本页管理你需要作答的360测评。</b>无论你在某次测评中是<b>上级评价、平级评价、下属评价还是自评</b>，都在同一入口作答；<b>自评与他评使用完全相同的题本</b>，仅"评价对象"不同。<br>' +
          '<span style="color:#7b8794">你当前没有需要指定评价人的下属，因此不展示「指定评价人」模块。</span>' +
          (isSubject ? '<br>· <b>对我的评价</b>：别人如何评价你——可查看评价人构成与回收进度；平级、下属评价人匿名呈现，不展示具体是谁，也不展示任何打分。' : '') +
          '</div>'));

    var no = 0;
    var N = function () { no++; return '一二三四'[no - 1]; };

    if (hasAssign) {
      h += '<div class="grid g4" style="margin-bottom:4px">' +
        A.stat(pendingAssign, '待我指定评价人', '共 ' + mine.length + ' 位下属需指定') +
        A.stat(pendingTask, '待我作答', pendingTask ? '每份 ' + A.qTotal() + ' 题' : '已全部完成') +
        A.stat(all.length - pendingTask, '已完成作答', '共 ' + all.length + ' 项作答任务') +
        A.stat(mine.length, '我负责的下属', '评价人指定关系') +
        '</div>';
      h += '<div class="sec-title">' + N() + '、指定评价人<span class="cnt">为下属指定360评价人 · 截止 2026-12-05</span></div>' +
        (global.AssignView ? global.AssignView.section()
          : '<div class="card"><div class="empty">指定评价人模块未加载</div></div>');
    } else {
      h += '<div class="grid g2" style="margin-bottom:4px">' +
        A.stat(pendingTask, '待我作答', pendingTask ? '每份 ' + A.qTotal() + ' 题' : '已全部完成') +
        A.stat(all.length - pendingTask, '已完成作答', '共 ' + all.length + ' 项作答任务') +
        '</div>';
    }
    h += '<div class="sec-title">' + N() + '、参与的测评<span class="cnt">我需要作答的360测评（自评 / 上级评价 / 平级评价 / 下属评价）</span></div>';
    h += surveySection();
    h += myEvalSection(N());
    return h;
  }
  A.route('todo', { render: todoPage });
  global.TodoView = { render: todoPage };
  A.on('todoFilter', function (f) { S.qFilter = f; A.render(); });

  /* 测评周期门禁：已过周期时点击作答链接的人看到「已过测评周期」提示，问卷不可被打开 */
  A.on('openSurvey', function (id) {
    if (A.cycleOver()) { A.cycleClosedModal(); return; }
    A.go('survey', { task: id });
  });
  A.on('showGuide', function (id) {
    var t = DB.TASKS.filter(function (x) { return x.id === id; })[0];
    var subj = A.user(t.subject);
    A.modal('作答说明', '<div style="font-size:13.5px;line-height:1.8">' +
      '<p><b>1. 评价对象：</b>' + esc(subj.name) + '（' + esc(subj.org) + '·' + esc(subj.pos) + '）' +
      (t.roleKey === 'self' ? '，<b>即你本人</b>' : '') + '；你的角色：' + esc(t.role) + '</p>' +
      '<p><b>2. 匿名承诺：</b>你的评价将以匿名方式呈现。被评价者只会看到"' + esc(t.role) + '组"的汇总结果，不会看到你的姓名和具体打分。</p>' +
      '<p><b>3. 评分标准：</b>5 分制行为符合度量表。点击题目下方的"查看评分参考"可展开 1/3/5 分对应的具体行为描述，请据此打分而非凭印象。</p>' +
      '<p><b>4. 全部必答：</b>题本中<b>不设"无法评价"</b>选项，所有题目均需作答。若确实不了解该行为，请按最接近的观察如实评分。</p>' +
      '<p><b>5. 中途保存：</b>点击选项即自动保存，可随时离开后继续。提交后不可修改。</p>' +
      '<p><b>6. 用途说明：</b>' + esc(DB.PROJECT.purpose) + '。</p>' +
      '<p><b>7. 题目数量：</b>共 ' + A.qTotal() + ' 题（' + DB.QBANK.length + ' 道量表题 + ' + DB.OPEN_Q.length + ' 道开放题），预计耗时 15~20 分钟。</p>' +
      '</div>', btn('我知道了', 'closeModal', null, 'primary'), 'wide');
  });

  /* ---------------- 问卷作答（PC） ---------------- */
  var SCALE = [
    { v: 5, t: '5 非常符合' }, { v: 4, t: '4 比较符合' }, { v: 3, t: '3 基本符合' },
    { v: 2, t: '2 较少符合' }, { v: 1, t: '1 很不符合' }
  ];

  function qBlock(q, task, ans) {
    var v = ans[q.id];
    var open = S.barsOpen[q.id];
    var unanswered = v == null;
    return '<div class="q-item' + (unanswered ? ' unanswered' : '') + '" id="q-' + q.id + '">' +
      '<div class="qt"><span class="no">' + q.no + '.</span>' + esc(A.questionText(q)) +
      '<span class="req">*</span></div>' +
      '<div class="opts">' +
      SCALE.map(function (s) {
        return '<span class="opt' + (v === s.v ? ' on' : '') + '" data-act="answer" data-arg="' + task.id + '|' + q.id + '|' + s.v + '">' + s.t + '</span>';
      }).join('') +
      '<span style="margin-left:auto">' + A.link(open ? '收起评分参考 ▴' : '查看评分参考 ▾', 'toggleBars', q.id) + '</span>' +
      '</div>' +
      (open ? barsHtml(q.comp) : '') +
      '</div>';
  }
  function barsHtml(code) {
    var b = DB.BARS[code];
    if (!b) return '';
    var c = A.comp(code);
    return '<div class="bars-box"><div style="color:#7b8794;margin-bottom:6px">评分参考 · ' + esc(c.name) + '（' + esc(c.desc) + '）</div>' +
      '<div><b>5 分</b>' + esc(b[5]) + '</div>' +
      '<div><b>3 分</b>' + esc(b[3]) + '</div>' +
      '<div><b>1 分</b>' + esc(b[1]) + '</div></div>';
  }
  function openBlock(o, task, ans) {
    var v = ans[o.id] || '';
    return '<div class="q-item" id="q-' + o.id + '">' +
      '<div class="qt"><span class="no">' + o.id.replace('O', '') + '.</span>' + esc(o.text) +
      (o.required ? '<span class="req">*</span>' : ' <span class="tag gray">选填</span>') + '</div>' +
      '<textarea data-input="openInput" data-arg="' + task.id + '|' + o.id + '" maxlength="' + o.max + '" placeholder="请具体描述，避免使用&quot;很好&quot;&quot;一般&quot;等笼统表述">' + esc(v) + '</textarea>' +
      '<div style="text-align:right;font-size:12px;color:#7b8794;margin-top:4px">已输入 <span id="cnt-' + o.id + '">' + v.length + '</span>/' + o.max + ' 字</div>' +
      '</div>';
  }

  function surveyPage(task) {
    var subj = A.user(task.subject);
    var ans = S.answers[task.id] || (S.answers[task.id] = {});
    var qs = A.questions();
    var total = A.qTotal();
    var done = A.countAnswered(task.id);
    var pct = Math.round(done / total * 100);
    var h = A.crumb([['我的测评任务', 'todo'], ['问卷作答', null]]) +
      A.pageHead(task.roleKey === 'self' ? '360自评（评价对象：本人）' : '360评价：' + esc(subj.name),
        '评价对象：' + esc(subj.name) + '（' + esc(subj.org) + '·' + esc(subj.pos) + '）' +
        (task.roleKey === 'self' ? ' ｜ <b>即你本人</b>' : '') + ' ｜ 你的角色：' + esc(task.role),
        btn('暂存草稿', 'saveDraft', task.id) + btn('提交问卷', 'submitSurvey', task.id, 'primary')) +
      '<div class="anon-bar"><span>🔒</span><div><b>匿名承诺：</b>你的评价将以匿名方式呈现。被评价者只会看到"' + esc(task.role) +
      '组"的汇总结果（该组有效答卷 ≥' + DB.PROJECT.rule.minSample + ' 份时才展示分数），不会看到你的姓名和具体打分。' +
      '<br><b>题本说明：</b>自评与他评使用完全相同的题本，题干统一为行为描述，不做人称称谓区分；全部题目必答，<b>不设"无法评价"</b>。</div></div>' +
      '<div class="card"><div style="display:flex;align-items:center;gap:14px">' +
      '<div style="flex:1">' + A.progress(pct, pct === 100 ? 'ok' : 'warn') + '</div>' +
      '<div class="mono" style="min-width:110px;text-align:right">' + done + ' / ' + total + ' 题（' + pct + '%）</div>' +
      '<div class="mono" style="color:#7b8794">剩余 9 天</div>' +
      '<span class="mono" style="color:#2e8b57" id="save-tip">已自动保存</span>' +
      '</div></div>';

    DB.MODEL.forEach(function (dim) {
      h += '<div class="sec-title">' + esc(dim.dim) + '<span class="cnt">' +
        dim.items.map(function (it) { return it.name; }).join(' / ') + '</span></div>';
      dim.items.forEach(function (it) {
        var list = qs.filter(function (q) { return q.comp === it.code; });
        if (!list.length) return;
        var d = list.filter(function (q) { return ans[q.id] != null; }).length;
        h += '<div style="font-size:13px;color:#52606d;margin:10px 0 6px"><b>' + esc(it.name) +
          '</b> <span class="tag gray">' + d + '/' + list.length + '</span></div>';
        list.forEach(function (q) { h += qBlock(q, task, ans); });
      });
    });
    h += '<div class="sec-title">开放题<span class="cnt">定性反馈，将匿名聚合后呈现</span></div>';
    DB.OPEN_Q.forEach(function (o) { h += openBlock(o, task, ans); });
    h += '<div class="sticky-bar">' + btn('暂存草稿', 'saveDraft', task.id) +
      btn('提交问卷', 'submitSurvey', task.id, 'primary') + '</div>';
    return h;
  }

  A.route('survey', {
    render: function (p) {
      var id = p.task || 'T1';
      var task = DB.TASKS.filter(function (t) { return t.id === id; })[0] || A.myTasks()[0] || DB.TASKS[0];
      if (A.cycleOver() && task.status !== '已提交') {
        return A.crumb([['我的测评任务', 'todo'], ['问卷作答', null]]) +
          '<div class="card"><h3>已过测评周期</h3>' + A.cycleClosedHtml() +
          '<div style="margin-top:12px">' + btn('返回我的测评任务', 'go', 'todo', 'primary') + '</div></div>';
      }
      if (task.status === '已提交') {
        return A.crumb([['我的测评任务', 'todo'], ['问卷作答', null]]) +
          '<div class="card"><div class="empty">该问卷已提交，不可修改。<br><br>' +
          btn('返回我的测评任务', 'go', 'todo', 'primary') + '</div></div>';
      }
      return surveyPage(task);
    }
  });

  A.on('answer', function (arg) {
    if (A.cycleOver()) { A.cycleClosedModal(); return; }
    var p = arg.split('|'), tid = p[0], qid = p[1], v = p[2];
    var ans = S.answers[tid] || (S.answers[tid] = {});
    ans[qid] = +v;
    A.render();
    var tip = document.getElementById('save-tip');
    if (tip) tip.textContent = '已保存 ' + A.nowTime().slice(0, 5);
    A.toast('已自动保存', 'ok');
  });
  A.on('toggleBars', function (qid) {
    S.barsOpen[qid] = !S.barsOpen[qid];
    A.render();
  });
  A.on('openInput', function (arg, el) {
    if (A.cycleOver()) { A.cycleClosedModal(); return; }
    var p = arg.split('|'), tid = p[0], oid = p[1];
    var ans = S.answers[tid] || (S.answers[tid] = {});
    ans[oid] = el.value;
    var c = document.getElementById('cnt-' + oid);
    if (c) c.textContent = el.value.length;
  });
  A.on('saveDraft', function (tid) {
    if (A.cycleOver()) { A.cycleClosedModal(); return; }
    var t = DB.TASKS.filter(function (x) { return x.id === tid; })[0];
    t.answered = A.countAnswered(tid);
    t.lastSave = '2026-12-11 ' + A.nowTime().slice(0, 5);
    if (t.status === '未开始') t.status = '进行中';
    A.logAudit('保存答卷草稿', A.uname(t.subject) + '·' + t.role);
    A.toast('草稿已保存（' + t.answered + '/' + A.qTotal() + '）', 'ok');
  });
  A.on('submitSurvey', function (tid) {
    if (A.cycleOver()) { A.cycleClosedModal(); return; }
    var t = DB.TASKS.filter(function (x) { return x.id === tid; })[0];
    var ans = S.answers[tid] || {};
    var miss = [];
    A.questions().forEach(function (q) { if (ans[q.id] == null) miss.push(q.id); });
    DB.OPEN_Q.forEach(function (o) { if (o.required && !ans[o.id]) miss.push(o.id); });
    if (miss.length) {
      A.modal('无法提交', '<div class="alert err">还有 <b>' + miss.length + '</b> 道必答题未作答（题本不设"无法评价"，全部题目均需作答）。</div>' +
        '<div style="font-size:13.5px">未答题目：' + miss.slice(0, 12).join('、') + (miss.length > 12 ? ' 等' : '') + '</div>' +
        '<div style="font-size:13px;color:#7b8794;margin-top:8px">点击"定位到第一道未答题"可自动跳转。</div>',
        btn('取消', 'closeModal') + btn('定位到第一道未答题', 'jumpMissing', tid + '|' + miss[0], 'primary'), 'narrow');
      return;
    }
    A.confirm('确认提交', '提交后<b>不可修改</b>，确认提交？<br><span style="color:#7b8794;font-size:13px">已作答 ' +
      A.countAnswered(tid) + '/' + A.qTotal() + ' 题</span>', '确认提交', function () {
      t.status = '已提交';
      t.answered = A.qTotal();
      t.lastSave = '2026-12-11 ' + A.nowTime().slice(0, 5);
      A.logAudit('提交答卷', A.uname(t.subject) + '·' + t.role);
      A.toast('提交成功，感谢你的评价', 'ok');
      A.go('todo');
    });
  });
  A.on('jumpMissing', function (arg) {
    var p = arg.split('|');
    A.closeModal();
    A.render();
    var el = document.getElementById('q-' + p[1]);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.style.boxShadow = '0 0 0 3px rgba(192,57,43,.25)';
      setTimeout(function () { el.style.boxShadow = ''; }, 1800);
    }
  });

  /* 「我的测评」已融合进「我的测评任务」页（第三部分「对我的评价」）；
     旧入口 my-eval 保留为兼容别名，直接回落到「我的测评任务」页。
     移动端原型已拆分为独立单文件（360移动端原型-单文件版.html），不再并入本原型。 */
  A.route('my-eval', { render: todoPage });

  /* ---------------- 我的报告（被评价者） ----------------
     先展示「报告汇总」（哪一年 / 哪个测评项目 / 什么报告），
     每条提供「查看报告」（新页面打开，页面内同样可下载）与「下载报告」按钮。 */
  var REPORT_KIND = '个人360度评估报告（完整版）';
  function myReportDir() {
    var me = A.ident();
    var uid = me.user;
    var u = A.user(uid);
    var H = global.Hist;
    var cycles = H ? H.cyclesOf(uid) : [];
    var rep = A.repOf(null, uid);
    var curId = H && H.CYCLES.length ? H.CYCLES[H.CYCLES.length - 1].id : null;

    var h = A.pageHead('报告汇总', esc(u.name) + '（' + esc(u.org) + '·' + esc(u.pos) + '）· 历年测评报告汇总');
    h += A.alert('info', '<div><b>本页汇总你历年来的全部 360 测评报告。</b><br>' +
      '· 点击<b>「查看报告」</b>将在<b>新页面</b>打开报告内容（原页面保持不变），报告页面内同样提供<b>下载</b>按钮<br>' +
      '· 点击<b>「下载报告」</b>直接下载 PDF 文件<br>' +
      '· 报告状态为<b>「待生成」</b>的期次，报告尚未生成，操作列暂无可选操作项<br>' +
      '· <b>报告需由 HR 授权后你才能查看、下载</b>：授权状态为「待授权」的期次，报告内容与测评信息均不可见；HR 切换为「已授权」后即可查看、下载<br>' +
      '· HR <b>更新报告</b>（并入补充评价）后，你会收到「报告已更新」提醒，页面上的报告即为<b>最新版本</b><br>' +
      '· 所有查看与下载行为均记入审计日志</div>');

    if (!cycles.length) {
      return h + '<div class="card"><div class="empty">暂无测评报告</div></div>';
    }

    var rows = cycles.map(function (c) {
      var isCur = c.id === curId;
      var snap = H.snap(uid, c.id);
      var sc = H.scFor(uid, c.id);
      var sent = A.repSent(c.id, uid);
      var issued = isCur ? !!(rep && rep.status === '已生成') : true;
      var stText = isCur ? (rep ? rep.status : '待生成') : '已归档';
      var st = !issued ? tag('待生成', 'gray')
        : (sent ? tag('已生成', 'ok') + ' ' + tag('已授权', 'ok') : tag('已生成', 'ok') + ' ' + tag('待授权', 'warn'));
      if (issued && sent && isCur && rep && rep.rev > 1) st += ' <span class="tag info">第 ' + rep.rev + ' 版</span>';
      /* 报告待生成 → 无可选操作；已生成但 HR 未授权 → 提示等待授权 */
      var ops = !issued
        ? '<span style="color:#c3cbd5">—</span>'
        : (sent
          ? btn('查看报告', 'openMyReport', uid + '|' + c.id, 'sm primary') + ' ' +
            btn('下载报告', 'dlMyReport', uid + '|' + c.id, 'sm')
          : '<span style="color:#7b8794;font-size:12.5px">待授权</span>');
      return [
        '<b>' + esc(c.short) + ' 年</b>' + (isCur ? ' ' + tag('本期', 'info') : ''),
        esc(c.name),
        esc(REPORT_KIND),
        esc(c.period),
        esc(c.model) + ' / ' + esc(c.qb),
        snap ? esc(snap.org + '·' + snap.level + '·' + snap.pos) : '—',
        st,
        ops
      ];
    });

    h += '<div class="card"><h3>报告汇总<span class="more">共 ' + cycles.length + ' 份</span></h3>' +
      table([
        { label: '年度' }, { label: '测评项目' }, { label: '报告类型' }, { label: '测评时间' },
        { label: '能力模型 / 题本' }, { label: '当期组织·职级·岗位' },
        { label: '报告状态' }, { label: '操作', act: 1 }
      ], rows) +
      '<div class="hint" style="margin-top:10px">往期报告按当期能力模型与题本版本出具，未在所有期次设置的能力项在报告中标注「该期未设此项」；' +
      '本期报告状态以系统实际生成与授权情况为准。</div></div>';

    h += '<div class="card"><h3>说明</h3><div style="font-size:13.5px;line-height:1.9">' +
      '· 报告中的分数按评价人组聚合展示，不展示任何评价人的个人打分<br>' +
      '· 某评价人组有效答卷少于 ' + DB.PROJECT.rule.minSample + ' 份时不展示该组分数（上级评价人不匿名，不适用该规则）<br>' +
      '· 报告仅用于个人发展诊断，不与绩效考核、薪酬晋升直接挂钩</div></div>';
    return h;
  }
  A.route('my-report', { render: myReportDir });

  A.on('openMyReport', function (arg) {
    var p = (arg || '').split('|'), uid = p[0], cid = p[1];
    var c = global.Hist ? global.Hist.cycle(cid) : null;
    var cv = A.canView(cid, uid, 'self');
    if (!cv.ok) { A.toast('无法查看：' + cv.why, 'err'); return; }
    A.logAudit('查看本人报告', A.uname(uid) + ' · ' + (c ? c.name : cid), true);
    if (global.openReportWindow && global.openReportWindow(uid, 'self', cid)) {
      A.toast('报告已在新页面打开', 'ok');
      return;
    }
    A.toast('浏览器拦截了新页面，请允许弹出窗口后重试', 'warn');
  });
  A.on('dlMyReport', function (arg) {
    var p = (arg || '').split('|'), uid = p[0], cid = p[1];
    var c = global.Hist ? global.Hist.cycle(cid) : null;
    var cv = A.canView(cid, uid, 'self');
    if (!cv.ok) { A.toast('无法下载：' + cv.why, 'err'); return; }
    var who = downloaderText();
    A.logAudit('下载本人报告', A.uname(uid) + ' · ' + (c ? c.name : cid) + ' · PDF · 下载者 ' + who, true);
    S.exportLogs.unshift({
      t: '2026-12-11 ' + A.nowTime().slice(0, 5), who: A.ident().name,
      kind: '个人报告', fmt: 'PDF', scope: A.uname(uid) + ' · ' + (c ? c.short + '年' : ''),
      wm: watermarkText() + ' + 下载者：' + who
    });
    A.toast('已生成 PDF 文件，下载记录已记入审计日志', 'ok');
  });

  /* 报告主体（被评价者 / 上级 / HR 共用）
     cyc：可选，指定期次时按该期项目信息与能力模型渲染（用于历年报告） */
  function reportView(subj, sc, viewer, cyc) {
    var proj = cyc
      ? { name: cyc.name, start: cyc.period.split(' ~ ')[0], end: cyc.period.split(' ~ ')[1],
          qbank: cyc.qb, model: cyc.model, purpose: DB.PROJECT.purpose, short: cyc.short }
      : { name: DB.PROJECT.name, start: DB.PROJECT.start, end: DB.PROJECT.end,
          qbank: DB.PROJECT.qbank, model: '能力模型 V1.2', purpose: DB.PROJECT.purpose, short: '2026' };
    var labels = sc.items.map(function (it) { return A.comp(it.code).name; });
    var others = sc.items.map(function (it) { return it.other; });
    var selfs = sc.items.map(function (it) { return it.self; });
    var valid = sc.items.filter(function (it) { return it.other != null; });
    var total = valid.length
      ? (valid.reduce(function (s, it) { return s + it.other; }, 0) / valid.length).toFixed(2)
      : '—';
    var radar = CH.radar(labels, [
      { name: '自评', color: '#f0a500', data: selfs },
      { name: '他评均分', color: '#1f4e79', data: others }
    ], 320);

    var rep = A.repOf(null, subj.id);
    var edited = !cyc && rep && rep.editor;
    var dlArg = subj.id + '|' + (cyc ? cyc.id : 'cur');

    var h = '<div class="report">' + wmLayer(watermarkText(), downloaderText()) +
      '<div class="report-brand">' + (global.logoHtml ? global.logoHtml(30, false) : '') +
      '<span style="font-size:12.5px;color:#7b8794">' + esc((global.BRAND && global.BRAND.name) || '') + ' · 360度评估报告</span></div>' +
      '<div style="display:flex;align-items:flex-start;gap:12px">' +
      '<div><div style="font-size:20px;font-weight:700;color:#1f4e79">360度评估报告 · ' + esc(subj.name) +
      (cyc ? ' <span style="font-size:14px;font-weight:600;color:#52606d">（' + esc(cyc.short) + ' 年）</span>' : '') + '</div>' +
      '<div style="font-size:13px;color:#52606d;margin-top:4px">' + esc(subj.org) + ' · ' + esc(subj.pos) + ' ｜ 项目：' + esc(proj.name) +
      ' ｜ 测评时间：' + esc(proj.start) + ' ~ ' + esc(proj.end) + '</div></div>' +
      '<div style="margin-left:auto;display:flex;gap:8px">' +
      btn('下载报告（PDF）', 'exportReport', dlArg + '|pdf', 'sm primary') + btn('导出Word', 'exportReport', dlArg + '|docx', 'sm') + '</div></div>' +
      A.alert('info', '🔒 本报告为保密文件，仅限<b>授权对象</b>与 HR 查阅；获得授权即同时可查看、可下载完整报告。所有查看与导出行为均记入审计日志。') +
      (edited ? A.alert('warn', '✎ 本报告在授权前由 <b>' + esc(rep.editor) + '</b> 手动编辑过（得分或内容），编辑痕迹记入审计日志。') : '') +
      '<div class="report-toc">' +
      ['一、测评说明', '二、总体结果', '三、能力项明细', '四、优势与待发展', '五、开放题反馈', '六、发展建议', '七、附录'].map(function (t, i) {
        return '<a data-act="scrollSec" data-arg="sec' + (i + 1) + '">' + t + '</a>';
      }).join('') + '</div>' +

      '<h2 id="sec1">一、测评说明</h2>' +
      '<div style="font-size:13.5px;line-height:1.9">' + esc(proj.purpose) + '。<br>' +
      '本次测评采用 5 分制行为符合度量表，由上级、平级、下属及本人共同评价。得分越高表示该行为越经常出现。<br>' +
      '<b>匿名与样本量规则：</b>各评价人组的得分以组内平均呈现，不展示个人打分；平级、下属等匿名评价人组有效答卷少于 ' + DB.PROJECT.rule.minSample +
      ' 份时不展示该组分数，相应能力项的他评均分也不计算。上级评价人不匿名（本人可见其姓名），有 1 份有效答卷即展示该组分数。</div>' +

      '<h2 id="sec2">二、总体结果</h2><div class="sec-note">自评与他评均分对比（1~5 分）</div>' +
      '<div class="two-col"><div>' + radar + CH.legend([{ name: '自评', color: '#f0a500' }, { name: '他评均分', color: '#1f4e79' }]) + '</div>' +
      '<div>' + A.kv([
        ['评价人构成', '上级 ' + sc.groups.up + ' 人 ｜ 平级 ' + sc.groups.peer + ' 人 ｜ 下属 ' + sc.groups.down + ' 人'],
        ['自评', sc.groups.self + ' 人'],
        ['有效答卷', sc.groups.valid + ' / ' + sc.groups.total + ' 份'],
        ['他评总分', '<span style="font-size:20px;font-weight:700;color:#1f4e79">' + total + '</span> / 5.00'],
        ['群体参照', '同层级（' + esc(subj.level) + '）前 35%'],
        ['测评用途', esc(proj.purpose)]
      ]) + '</div></div>' +

      '<h2 id="sec3">三、能力项明细</h2><div class="sec-note">自评与他评差异 ≥0.5 分时标记提示</div>' +
      table([
        { label: '能力维度' }, { label: '能力项' }, { label: '自评', num: 1 }, { label: '上级', num: 1 }, { label: '平级', num: 1 },
        { label: '下属', num: 1 }, { label: '他评均分', num: 1 }, { label: '差异', num: 1 }, { label: '标记' }
      ], sc.items.map(function (it) {
        var c = A.comp(it.code);
        var cell = function (v, isDown, bold) {
          if (it.na) return '<span class="tag gray">该期未设此项</span>';
          if (v == null) return '<span class="tag gray">' + (isDown && it.downNA ? '不适用' : '样本不足') + '</span>';
          return bold ? '<b>' + v.toFixed(1) + '</b>' : v.toFixed(1);
        };
        var diff = it.diff == null ? '-' :
          '<span class="' + (it.diff > 0 ? 'diff-pos' : 'diff-neg') + '">' + (it.diff > 0 ? '+' : '') + it.diff.toFixed(2) + '</span>';
        return [tag(A.dimOf(it.code), 'gray'), esc(c.name), cell(it.self, false, true), cell(it.up), cell(it.peer), cell(it.down, true),
          it.other == null ? '<span class="tag gray">' + (it.na ? '该期未设此项' : '-') + '</span>' : '<b>' + it.other.toFixed(2) + '</b>', diff,
          it.flag ? tag(it.flag, it.flag === '盲区' ? 'err' : (it.flag === '被低估' ? 'ok' : 'gray')) : ''];
      })) +
      /* 差异提示按当前计分结果动态生成，调整分数后自动同步 */
      sc.items.filter(function (it) { return it.flag === '盲区'; }).map(function (it) {
        return A.alert('warn', '⚠ <b>"' + esc(A.comp(it.code).name) + '"</b>自评明显高于他评（' +
          (it.diff > 0 ? '+' : '') + it.diff.toFixed(2) + '），建议关注自我认知与他人实际感受之间的差异。');
      }).join('') +
      sc.items.filter(function (it) { return it.flag === '被低估'; }).map(function (it) {
        return A.alert('ok', '💡 <b>"' + esc(A.comp(it.code).name) + '"</b>他评高于自评（' +
          it.diff.toFixed(2) + '），说明你在该方面的表现被自己低估了。');
      }).join('') +

      '<h2 id="sec4">四、优势与待发展</h2>' +
      '<div class="two-col"><div class="card" style="margin:0;border-color:#bfe3cd;background:#f6fbf8"><h3 style="color:#1f6a41">优势项</h3>' +
      valid.slice().sort(function (a, b) { return b.other - a.other; }).slice(0, 2).map(function (it) {
        return '<div style="margin-bottom:8px"><b>' + esc(A.comp(it.code).name) + '</b>　他评均分 <b>' + it.other.toFixed(2) + '</b>' +
          '<div style="font-size:13px;color:#52606d">' + esc(A.comp(it.code).desc) + '</div></div>';
      }).join('') + '</div>' +
      '<div class="card" style="margin:0;border-color:#f0d9a8;background:#fffaf0"><h3 style="color:#8a5a08">待发展项</h3>' +
      valid.slice().sort(function (a, b) { return a.other - b.other; }).slice(0, 2).map(function (it) {
        return '<div style="margin-bottom:8px"><b>' + esc(A.comp(it.code).name) + '</b>　他评均分 <b>' + it.other.toFixed(2) + '</b>' +
          '<div style="font-size:13px;color:#52606d">' + esc(A.comp(it.code).desc) + '</div></div>';
      }).join('') + '</div></div>' +

      '<h2 id="sec5">五、开放题反馈</h2><div class="sec-note">匿名聚合呈现，相似意见已合并</div>' +
      sc.open.map(function (g) {
        return '<div class="open-q"><div class="grp">' + esc(g.grp) + '</div>' +
          g.items.map(function (t) { return '<div>· "' + esc(t) + '"</div>'; }).join('') + '</div>';
      }).join('') +

      '<h2 id="sec6">六、发展建议</h2><div class="sec-note">AI 生成，HR 可在授权前编辑</div>' +
      '<div class="ai-block"><div class="lab">优势解读</div>' + esc(sc.ai.strength) + '</div>' +
      '<div class="ai-block"><div class="lab">待改进项</div>' + esc(sc.ai.improve) + '</div>' +
      '<div class="ai-block"><div class="lab">建议行动项</div>' +
      '<table class="tbl"><thead><tr><th style="width:34px">#</th><th>行动项</th><th style="width:90px">责任人</th><th style="width:100px">完成时间</th></tr></thead><tbody>' +
      sc.ai.actions.map(function (a, i) {
        return '<tr><td>' + (i + 1) + '</td><td>' + esc(a.t) + '</td><td>' + esc(a.owner) + '</td><td>' + esc(a.due) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +

      '<h2 id="sec7">七、附录</h2>' +
      A.kv([
        ['评分标准', '5=非常符合（始终如一表现该行为）／4=比较符合／3=基本符合／2=较少符合／1=很不符合；全部题目必答，题本不设"无法评价"'],
        ['题本口径', '自评与他评使用完全相同的题本，题干为行为描述，不做人称称谓区分'],
        ['计分口径', '他评均分 =（上级均分 + 平级均分 + 下级均分）÷ 3，三组均分的算术平均；自评单独呈现，不计入他评均分'],
        ['样本量规则', '平级、下属等匿名评价人组有效答卷 <' + DB.PROJECT.rule.minSample + ' 份时不展示该组分数；上级评价人不匿名，1 份即展示'],
        ['能力模型版本', esc(proj.model)],
        ['题本版本', esc(proj.qbank)],
        ['报告生成时间', cyc ? esc(cyc.period.split(' ~ ')[1]) + ' 18:00' : '2026-12-11 10:15']
      ]) +
      (viewer === 'hr' ? '<div style="margin-top:16px">' + btn('进入编辑（得分与内容）', 'go', 'report-edit') + '</div>' : '') +
      '</div>';
    return h;
  }
  function watermarkText() {
    var p = DB.SETTINGS.params.filter(function (x) { return x.k === '导出水印'; })[0];
    return p ? p.v : '内部机密';
  }
  /* 下载/导出者身份水印：工号 + 姓名（系统自动追加，不可关闭） */
  function downloaderText() {
    var u = A.user(A.ident().user);
    return (u.name || '未知') + ' · 工号 ' + (u.no || '-');
  }
  /* 完整水印说明：固定水印文字 + 下载者工号/姓名 */
  function watermarkLabel() {
    return watermarkText() + ' + 下载者：' + downloaderText();
  }
  /* 报告水印层：预览与导出文件使用同一水印（斜向平铺）
     每个水印单元两行：第一行固定水印文字，第二行下载者工号/姓名 */
  function wmLayer(text, who, n) {
    var s = '';
    for (var i = 0; i < (n || 24); i++) {
      s += '<span>' + esc(text) + (who ? '<em>' + esc(who) + '</em>' : '') + '</span>';
    }
    return '<div class="wm-layer" aria-hidden="true">' + s + '</div>';
  }
  A.on('scrollSec', function (id) {
    var el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  A.on('exportReport', function (arg) {
    /* 参数：uid | 期次id | 格式（兼容旧格式 uid | 格式） */
    var p = (arg || 'u2|pdf').split('|');
    var uid = p[0];
    var fmt = (p.length > 2 ? p[2] : p[1] || 'pdf').toUpperCase();
    var cid = p.length > 2 ? p[1] : null;
    var c = (cid && global.Hist) ? global.Hist.cycle(cid) : null;
    var who = downloaderText();
    A.logAudit('导出个人报告', A.uname(uid) + ' 360报告' + (c ? '（' + c.short + '年）' : '') + ' · ' + fmt + ' · 下载者 ' + who, true);
    S.exportLogs.unshift({
      t: '2026-12-11 ' + A.nowTime().slice(0, 5), who: A.ident().name,
      kind: '个人报告', fmt: fmt, scope: A.uname(uid) + (c ? ' · ' + c.short + '年' : ''),
      wm: watermarkText() + ' + 下载者：' + who
    });
    A.toast('已生成 ' + fmt + ' 文件，下载记录已记入审计日志', 'ok');
  });

  /* ---------------- 反馈与 IDP ----------------
     · 历次 IDP：原则上每次 360 之后制订一次 IDP 计划，也可以不制订（需记录原因）
     · IDP 计划可上传个人发展计划附件（Word / Excel / PDF）
     · 反馈记录：历次反馈（报告反馈、IDP 执行反馈等），每条均可挂附件（反馈凭证、沟通纪要等），形成完整记录链 */
  var IDP_TYPES = ['报告反馈', 'IDP执行反馈', '发展对话', '阶段性回顾'];
  var IDP_ACCEPT = '.doc,.docx,.xls,.xlsx,.pdf';
  function idpOf(uid) {
    var d = DB.IDP[uid] || DB.IDP.u2;
    if (!d.plans) d.plans = [];
    if (!d.feedback) d.feedback = [];
    return d;
  }
  function fmtSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }
  function meLabel() { var me = A.ident(); return me.name + '（' + me.role + '）'; }
  function nowLabel() { return '2026-12-11 ' + A.nowTime().slice(0, 5); }
  function fileRows(files, kind, key) {
    if (!files || !files.length) return '<div style="font-size:12.5px;color:#9aa5b1">暂无附件</div>';
    return files.map(function (f, i) {
      return '<div style="display:flex;align-items:center;gap:8px;font-size:12.5px;margin-top:4px">' +
        '<span class="tag info">附件</span><b>' + esc(f.name) + '</b>' +
        '<span style="color:#7b8794">' + esc(f.size) + ' · ' + esc(f.t) + ' · ' + esc(f.who) + '</span>' +
        '<a data-act="idpFileDel" data-arg="' + esc(kind + '|' + key + '|' + i) + '" style="color:#c0392b">删除</a></div>';
    }).join('');
  }
  /* 附件上传入口（label 包裹隐藏 input，保持与按钮一致的观感） */
  function uploadBtn(kind, key, text) {
    return '<label class="btn sm" style="cursor:pointer;margin:0">' + (text || '上传附件') +
      '<input type="file" accept="' + IDP_ACCEPT + '" data-change="idpFile" data-arg="' + esc(kind + '|' + key) +
      '" style="display:none"></label>';
  }

  A.route('idp', {
    render: function (p) {
      var uid = p.subject || A.ident().user;
      var d = idpOf(uid);
      var subj = A.user(uid);
      var H = global.Hist;
      var cycles = H ? H.CYCLES.slice().reverse() : [];
      var rows = cycles.map(function (c) {
        return { c: c, plan: d.plans.filter(function (x) { return x.cid === c.id; })[0] || null };
      });
      var made = rows.filter(function (x) { return x.plan && x.plan.made; });
      var cur = made.length ? made[0] : null;      /* 最新一期已制订的 IDP */
      var fb = d.feedback;

      var h = A.pageHead('反馈与IDP', esc(subj.name) + '（' + esc(subj.org) + '·' + esc(subj.pos) + '）· 历次 IDP 制订与落实情况、历次反馈记录',
        btn('新增反馈', 'addFeedback', uid) + btn('制订 / 补充 IDP', 'addPlan', uid, 'primary'));

      h += '<div class="grid g4">' +
        A.stat(cycles.length, '已参评期次', '每次 360 之后原则上制订一次 IDP') +
        A.stat(made.length + ' / ' + cycles.length, '已制订 IDP 期次', made.length < cycles.length ? '有 ' + (cycles.length - made.length) + ' 期未制订' : '每期均已制订') +
        A.stat(cur ? cur.plan.progress + '%' : '—', '当前 IDP 落实进度', cur ? cur.c.short + '年 · ' + cur.plan.status : '暂无在执行的 IDP') +
        A.stat(fb.length, '反馈记录', '含报告反馈与 IDP 执行反馈') +
        '</div>';

      h += A.alert('info', '<div><b>记录链说明：</b>每次 360 测评之后<b>原则上都会制订一次 IDP 计划</b>，也可以不制订（需填写原因）。<br>' +
        '· IDP 计划可上传<b>个人发展计划附件</b>（Word / Excel / PDF 均可）<br>' +
        '· 反馈记录覆盖<b>报告反馈、IDP 执行反馈</b>等，每一次反馈都可以上传附件（反馈凭证、沟通纪要等），形成完整记录链</div>');

      /* 一、历次 IDP 制订与落实情况 */
      h += '<div class="card"><h3>一、历次 IDP 制订与落实情况<span class="more">按测评期次倒序</span></h3>' +
        table([{ label: '期次' }, { label: '测评项目' }, { label: '是否制订' }, { label: '制订时间' }, { label: '责任人' },
          { label: '目标数', num: 1 }, { label: '落实进度' }, { label: 'IDP 附件' }, { label: '操作', act: 1 }],
          rows.map(function (x) {
            var c = x.c, pl = x.plan;
            if (!pl || !pl.made) {
              return ['<b>' + esc(c.short) + ' 年</b>', esc(c.name),
                tag('未制订', 'gray') + (pl && pl.reason ? '<div style="font-size:12px;color:#7b8794;margin-top:4px">原因：' + esc(pl.reason) + '</div>' : ''),
                '—', '—', '—', '—',
                '<span style="color:#c3cbd5">—</span>',
                btn('补充制订', 'addPlan', uid + '|' + c.id, 'sm')];
            }
            var done = pl.goals.reduce(function (a, g) {
              return a + g.actions.filter(function (ac) { return ac.done; }).length;
            }, 0);
            var all = pl.goals.reduce(function (a, g) { return a + g.actions.length; }, 0);
            return ['<b>' + esc(c.short) + ' 年</b>', esc(c.name),
              tag('已制订', 'ok'),
              esc(pl.madeAt || '-'), esc(pl.owner || '-'),
              pl.goals.length + ' 个<div style="font-size:12px;color:#7b8794">行动项 ' + done + '/' + all + '</div>',
              '<div style="min-width:130px">' + A.progress(pl.progress, pl.progress >= 100 ? 'ok' : 'warn') +
                '<div style="font-size:12px;color:#7b8794;margin-top:3px">' + pl.progress + '% · ' + esc(pl.status) + '</div></div>',
              '<div style="min-width:230px">' + fileRows(pl.files, 'plan', c.id) +
                '<div style="margin-top:6px">' + uploadBtn('plan', c.id) + '</div></div>',
              btn('查看计划', 'viewPlan', uid + '|' + c.id, 'sm')];
          })) + '</div>';

      /* 二、当前 IDP 计划详情（最新一期已制订的 IDP） */
      if (cur) {
        var pl = cur.plan;
        h += '<div class="card"><h3>二、当前 IDP 计划详情<span class="more">' + esc(cur.c.short) + ' 年 · ' + esc(cur.c.name) +
          ' · 制订于 ' + esc(pl.madeAt || '-') + '</span></h3>' +
          (pl.summary ? '<div class="alert info" style="margin-bottom:10px">' + esc(pl.summary) + '</div>' : '') +
          pl.goals.map(function (g, gi) {
            return '<div style="border:1px solid #e1e7ee;border-radius:6px;padding:12px 14px;margin-bottom:10px">' +
              '<div style="display:flex;align-items:center;gap:10px">' +
              '<b>' + esc(g.g) + '</b>' + tag(g.comp, 'info') + tag(g.status, g.status === '已完成' ? 'ok' : (g.status === '进行中' ? 'warn' : 'gray')) +
              '<span style="margin-left:auto;font-size:12.5px;color:#7b8794">目标完成时间 ' + esc(g.due) + '</span></div>' +
              '<div style="margin:8px 0">' + A.progress(g.progress, g.progress >= 100 ? 'ok' : (g.progress > 0 ? 'warn' : '')) + '</div>' +
              '<div style="font-size:13px;color:#52606d;margin-bottom:6px">行动项：</div>' +
              g.actions.map(function (a, ai) {
                return '<label class="inline" style="font-size:13.5px;display:flex;margin-bottom:4px">' +
                  '<input type="checkbox" ' + (a.done ? 'checked' : '') + ' data-change="toggleAction" data-arg="' + uid + '|' + cur.c.id + '|' + gi + '|' + ai + '"> ' +
                  '<span style="' + (a.done ? 'text-decoration:line-through;color:#7b8794' : '') + '">' + esc(a.t) + '</span></label>';
              }).join('') + '</div>';
          }).join('') +
          '<div class="toolbar" style="margin:0">' + btn('新增发展目标', 'addGoal', uid + '|' + cur.c.id) +
          '<div class="sp"></div>' + uploadBtn('plan', cur.c.id, '上传 IDP 个人发展计划附件') + '</div></div>';
      } else {
        h += '<div class="card"><h3>二、当前 IDP 计划详情</h3><div class="empty">该成员尚未制订任何 IDP 计划</div></div>';
      }

      /* 三、历次反馈记录 */
      h += '<div class="card"><h3>三、反馈记录<span class="more">共 ' + fb.length + ' 条 · 每条反馈均可上传附件</span></h3>' +
        (fb.length ? '<div class="timeline">' + fb.map(function (f, i) {
          var cyc = (H && f.cid) ? H.cycle(f.cid) : null;
          return '<div class="tl"><div class="t">' + esc(f.t) + ' · ' + esc(f.who) + ' · ' + tag(f.type, 'info') +
            (cyc ? ' <span class="tag gray">' + esc(cyc.short) + ' 年</span>' : '') + '</div>' +
            '<div style="font-size:13.5px;margin-top:3px">' + esc(f.note) + '</div>' +
            '<div style="margin-top:4px">' + fileRows(f.files, 'fb', i) +
            '<div style="margin-top:6px">' + uploadBtn('fb', i, '上传附件（反馈凭证 / 沟通纪要）') + '</div></div></div>';
        }).join('') + '</div>'
          : '<div class="empty">暂无反馈记录</div>') +
        '<div class="hint" style="margin-top:10px">反馈类型覆盖<b>报告反馈</b>（报告解读面谈等）与<b>IDP 执行反馈</b>（阶段性回顾、落实跟踪等）；' +
        '每条反馈均可挂载附件，形成「测评 → 报告反馈 → IDP 制订 → 执行反馈」的完整记录链。</div></div>';
      return h;
    }
  });

  /* 行动项勾选：实时重算目标进度与计划落实进度 */
  A.on('toggleAction', function (arg, el) {
    var p = String(arg).split('|'), uid = p[0], cid = p[1], gi = +p[2], ai = +p[3];
    var d = idpOf(uid);
    var pl = d.plans.filter(function (x) { return x.cid === cid; })[0];
    if (!pl) return;
    var g = pl.goals[gi];
    g.actions[ai].done = el.checked;
    var done = g.actions.filter(function (a) { return a.done; }).length;
    g.progress = Math.round(done / g.actions.length * 100);
    g.status = done === g.actions.length ? '已完成' : (done > 0 ? '进行中' : '未开始');
    var all = pl.goals.reduce(function (a, x) { return a + x.actions.length; }, 0);
    var allDone = pl.goals.reduce(function (a, x) { return a + x.actions.filter(function (y) { return y.done; }).length; }, 0);
    pl.progress = all ? Math.round(allDone / all * 100) : 0;
    pl.status = pl.progress >= 100 ? '已完成' : (pl.progress > 0 ? '进行中' : '未开始');
    A.render();
  });

  /* 新增发展目标（针对某一期 IDP） */
  A.on('addGoal', function (arg) {
    var p = String(arg).split('|'), uid = p[0], cid = p[1];
    A.modal('新增发展目标',
      '<div class="form-row"><label>目标描述</label><div class="ctl"><input type="text" id="g-name" placeholder="例如：提升班组物料损耗控制能力"></div></div>' +
      '<div class="form-row"><label>关联能力项</label><div class="ctl"><select id="g-comp">' +
      A.allComps().map(function (it) { return '<option value="' + it.name + '">' + it.name + '</option>'; }).join('') +
      '</select></div></div>' +
      '<div class="form-row"><label>完成时间</label><div class="ctl"><input type="date" id="g-due" value="2027-06-30"></div></div>' +
      '<div class="form-row"><label>行动项</label><div class="ctl"><textarea id="g-act" placeholder="每行一条行动项"></textarea></div></div>',
      btn('取消', 'closeModal') + btn('保存', 'saveGoal', uid + '|' + cid, 'primary'));
  });
  A.on('saveGoal', function (arg) {
    var p = String(arg).split('|'), uid = p[0], cid = p[1];
    var name = document.getElementById('g-name').value.trim();
    if (!name) { A.toast('请填写目标描述', 'err'); return; }
    var acts = document.getElementById('g-act').value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    var pl = idpOf(uid).plans.filter(function (x) { return x.cid === cid; })[0];
    if (!pl) { A.toast('该期尚未制订 IDP，请先补充制订', 'err'); return; }
    pl.goals.push({
      g: name, comp: document.getElementById('g-comp').value,
      due: document.getElementById('g-due').value, status: '未开始', progress: 0,
      actions: (acts.length ? acts : ['待补充行动项']).map(function (t) { return { t: t, done: false }; })
    });
    A.closeModal();
    A.toast('发展目标已添加', 'ok');
    A.render();
  });

  /* 制订 / 补充某一期的 IDP 计划 */
  A.on('addPlan', function (arg) {
    var p = String(arg).split('|'), uid = p[0], cid = p[1] || '';
    var H = global.Hist;
    var cycles = H ? H.CYCLES.slice().reverse() : [];
    A.modal('制订 / 补充 IDP 计划',
      '<div class="form-row"><label>对应期次</label><div class="ctl"><select id="p-cid">' +
      cycles.map(function (c) {
        return '<option value="' + c.id + '"' + (c.id === cid ? ' selected' : '') + '>' + esc(c.short + ' 年 · ' + c.name) + '</option>';
      }).join('') + '</select></div></div>' +
      '<div class="form-row"><label>是否制订</label><div class="ctl">' +
      '<label class="inline" style="margin-right:16px"><input type="radio" name="p-made" value="1" checked> 制订 IDP 计划</label>' +
      '<label class="inline"><input type="radio" name="p-made" value="0"> 本期不制订</label></div></div>' +
      '<div class="form-row"><label>目标描述</label><div class="ctl"><input type="text" id="p-goal" placeholder="例如：提升团队指导能力"></div></div>' +
      '<div class="form-row"><label>关联能力项</label><div class="ctl"><select id="p-comp">' +
      A.allComps().map(function (it) { return '<option value="' + it.name + '">' + it.name + '</option>'; }).join('') +
      '</select></div></div>' +
      '<div class="form-row"><label>完成时间</label><div class="ctl"><input type="date" id="p-due" value="2027-06-30"></div></div>' +
      '<div class="form-row"><label>行动项</label><div class="ctl"><textarea id="p-act" placeholder="每行一条行动项"></textarea></div></div>' +
      '<div class="form-row"><label>不制订原因</label><div class="ctl"><textarea id="p-reason" placeholder="选择「本期不制订」时必填"></textarea></div></div>' +
      '<div class="form-row"><label>IDP 附件</label><div class="ctl">' +
      '<input type="file" id="p-file" accept="' + IDP_ACCEPT + '" data-change="planFile"> ' +
      '<span style="font-size:12.5px;color:#7b8794">个人发展计划附件，支持 Word / Excel / PDF</span></div></div>',
      btn('取消', 'closeModal') + btn('保存', 'savePlan', uid, 'primary'), 'wide');
  });
  A.on('planFile', function (v, el) {
    var f = el && el.files && el.files[0];
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) { A.toast('附件不能超过 20MB', 'err'); el.value = ''; return; }
    S.planPendingFile = { name: f.name, size: fmtSize(f.size), t: nowLabel(), who: meLabel() };
    A.toast('已选择附件「' + f.name + '」，保存后生效', 'ok');
  });
  A.on('savePlan', function (uid) {
    var d = idpOf(uid);
    var cid = document.getElementById('p-cid').value;
    var madeEl = document.querySelector('input[name="p-made"]:checked');
    var isMade = !madeEl || madeEl.value === '1';
    var reason = document.getElementById('p-reason').value.trim();
    var pl = d.plans.filter(function (x) { return x.cid === cid; })[0];
    if (!isMade) {
      if (!reason) { A.toast('本期不制订 IDP 时，请填写原因', 'err'); return; }
      if (pl) { pl.made = false; pl.reason = reason; pl.goals = []; pl.files = []; }
      else d.plans.push({ cid: cid, made: false, reason: reason });
      A.closeModal();
      A.toast('已记录本期不制订 IDP 及原因', 'warn');
      A.render();
      return;
    }
    var goal = document.getElementById('p-goal').value.trim();
    if (!goal) { A.toast('请填写目标描述', 'err'); return; }
    var acts = document.getElementById('p-act').value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    var newGoal = {
      g: goal, comp: document.getElementById('p-comp').value,
      due: document.getElementById('p-due').value, status: '未开始', progress: 0,
      actions: (acts.length ? acts : ['待补充行动项']).map(function (t) { return { t: t, done: false }; })
    };
    if (pl && pl.made) {
      pl.goals.push(newGoal);
      if (S.planPendingFile) pl.files.push(S.planPendingFile);
    } else {
      d.plans = d.plans.filter(function (x) { return x.cid !== cid; });
      d.plans.push({
        cid: cid, made: true, madeAt: '2026-12-11', owner: meLabel(), status: '未开始', progress: 0,
        goals: [newGoal], files: S.planPendingFile ? [S.planPendingFile] : []
      });
    }
    S.planPendingFile = null;
    A.logAudit('制订IDP计划', A.uname(uid) + ' · ' + cid, true);
    A.closeModal();
    A.toast('IDP 计划已保存', 'ok');
    A.render();
  });

  /* 查看某一期 IDP 计划 */
  A.on('viewPlan', function (arg) {
    var p = String(arg).split('|'), uid = p[0], cid = p[1];
    var d = idpOf(uid);
    var pl = d.plans.filter(function (x) { return x.cid === cid; })[0];
    if (!pl || !pl.made) { A.toast('该期尚未制订 IDP', 'warn'); return; }
    var H = global.Hist, c = H ? H.cycle(cid) : null;
    A.modal('IDP 计划 · ' + esc(A.uname(uid)) + (c ? '（' + esc(c.short) + ' 年）' : ''),
      A.kv([['对应期次', c ? esc(c.short + ' 年 · ' + c.name) : cid], ['制订时间', esc(pl.madeAt || '-')],
        ['责任人', esc(pl.owner || '-')], ['落实进度', pl.progress + '% · ' + esc(pl.status)]]) +
      (pl.summary ? '<div class="alert info" style="margin-top:10px">' + esc(pl.summary) + '</div>' : '') +
      '<div style="margin-top:12px">' + pl.goals.map(function (g) {
        return '<div style="border:1px solid #e1e7ee;border-radius:6px;padding:10px 12px;margin-bottom:8px">' +
          '<b>' + esc(g.g) + '</b> ' + tag(g.comp, 'info') + tag(g.status, g.status === '已完成' ? 'ok' : (g.status === '进行中' ? 'warn' : 'gray')) +
          '<div style="font-size:12.5px;color:#7b8794;margin-top:4px">目标完成时间 ' + esc(g.due) + ' · 进度 ' + g.progress + '%</div>' +
          g.actions.map(function (a) {
            return '<div style="font-size:13px;margin-top:4px">' + (a.done ? '✔' : '○') + ' ' +
              '<span style="' + (a.done ? 'text-decoration:line-through;color:#7b8794' : '') + '">' + esc(a.t) + '</span></div>';
          }).join('') + '</div>';
      }).join('') + '</div>' +
      '<div style="margin-top:10px"><b>IDP 附件</b>' + fileRows(pl.files, 'plan', cid) + '</div>',
      btn('关闭', 'closeModal', null, 'primary'), 'wide');
  });

  /* 新增反馈记录（可挂附件） */
  A.on('addFeedback', function (uid) {
    var H = global.Hist;
    var cycles = H ? H.CYCLES.slice().reverse() : [];
    S.fbPendingFiles = [];
    A.modal('新增反馈记录',
      '<div class="form-row"><label>反馈类型</label><div class="ctl"><select id="f-type">' +
      IDP_TYPES.map(function (t) { return '<option>' + t + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="form-row"><label>关联期次</label><div class="ctl"><select id="f-cid">' +
      cycles.map(function (c) { return '<option value="' + c.id + '">' + esc(c.short + ' 年 · ' + c.name) + '</option>'; }).join('') +
      '</select></div></div>' +
      '<div class="form-row"><label>反馈内容</label><div class="ctl"><textarea id="f-note" placeholder="记录面谈要点、本人反馈与后续约定"></textarea></div></div>' +
      '<div class="form-row"><label>附件</label><div class="ctl">' +
      '<input type="file" accept="' + IDP_ACCEPT + '" data-change="fbFile"> ' +
      '<span style="font-size:12.5px;color:#7b8794">反馈凭证、沟通纪要等，支持 Word / Excel / PDF</span>' +
      '<div id="f-files" style="margin-top:6px"></div></div></div>',
      btn('取消', 'closeModal') + btn('保存', 'saveFeedback', uid, 'primary'), 'wide');
  });
  A.on('fbFile', function (v, el) {
    var f = el && el.files && el.files[0];
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) { A.toast('附件不能超过 20MB', 'err'); el.value = ''; return; }
    if (!S.fbPendingFiles) S.fbPendingFiles = [];
    S.fbPendingFiles.push({ name: f.name, size: fmtSize(f.size), t: nowLabel(), who: meLabel() });
    var box = document.getElementById('f-files');
    if (box) box.innerHTML = S.fbPendingFiles.map(function (x) {
      return '<div style="font-size:12.5px;margin-top:3px"><span class="tag info">附件</span> <b>' + esc(x.name) + '</b> ' +
        '<span style="color:#7b8794">' + esc(x.size) + '</span></div>';
    }).join('');
    el.value = '';
    A.toast('已添加附件「' + f.name + '」', 'ok');
  });
  A.on('saveFeedback', function (uid) {
    var note = document.getElementById('f-note').value.trim();
    if (!note) { A.toast('请填写反馈内容', 'err'); return; }
    var d = idpOf(uid);
    d.feedback.unshift({
      t: nowLabel(), who: meLabel(),
      type: document.getElementById('f-type').value,
      cid: document.getElementById('f-cid').value,
      note: note,
      files: (S.fbPendingFiles || []).slice()
    });
    S.fbPendingFiles = [];
    A.logAudit('新增反馈记录', A.uname(uid) + ' · ' + document.getElementById('f-type').value, true);
    A.closeModal();
    A.toast('反馈已记录', 'ok');
    A.render();
  });

  /* 列表内直接上传附件：kind=plan（按期次）｜fb（按反馈序号） */
  A.on('idpFile', function (v, el) {
    var f = el && el.files && el.files[0];
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) { A.toast('附件不能超过 20MB', 'err'); el.value = ''; return; }
    var arg = el.getAttribute('data-arg') || '';
    var parts = arg.split('|'), kind = parts[0], key = parts[1];
    var uid = (S.params && S.params.subject) || A.ident().user;
    var d = idpOf(uid);
    var item = { name: f.name, size: fmtSize(f.size), t: nowLabel(), who: meLabel() };
    if (kind === 'plan') {
      var pl = d.plans.filter(function (x) { return x.cid === key; })[0];
      if (!pl || !pl.made) { A.toast('该期尚未制订 IDP，无法上传附件', 'err'); el.value = ''; return; }
      if (!pl.files) pl.files = [];
      pl.files.push(item);
    } else {
      var fb = d.feedback[+key];
      if (!fb) return;
      if (!fb.files) fb.files = [];
      fb.files.push(item);
    }
    A.logAudit('上传IDP/反馈附件', A.uname(uid) + ' · ' + f.name, true);
    A.toast('附件已上传：' + f.name, 'ok');
    A.render();
  });
  A.on('idpFileDel', function (arg) {
    var parts = String(arg).split('|'), kind = parts[0], key = parts[1], i = +parts[2];
    var uid = (S.params && S.params.subject) || A.ident().user;
    var d = idpOf(uid);
    var arr = kind === 'plan'
      ? ((d.plans.filter(function (x) { return x.cid === key; })[0] || {}).files || [])
      : ((d.feedback[+key] || {}).files || []);
    arr.splice(i, 1);
    A.toast('附件已删除', 'warn');
    A.render();
  });

  global.ReportView = reportView;
  global.watermarkText = watermarkText;
  global.downloaderText = downloaderText;
  global.watermarkLabel = watermarkLabel;

  /* ---------------- 报告独立窗口（新开网页，不覆盖原页面） ---------------- */
  function cssText() {
    var out = '', links = '';
    var styles = document.querySelectorAll('style');
    for (var i = 0; i < styles.length; i++) out += styles[i].textContent || '';
    var ls = document.querySelectorAll('link[rel="stylesheet"]');
    for (var j = 0; j < ls.length; j++) links += '<' + 'link rel="stylesheet" href="' + ls[j].href + '">';
    return { inline: out, links: links };
  }
  var POPUP_CSS = [
    'body{background:#f4f6f9}',
    '.rp-bar{position:sticky;top:0;z-index:60;background:#1f4e79;color:#fff;height:48px;display:flex;align-items:center;padding:0 18px;gap:10px;font-size:13.5px}',
    '.rp-bar b{font-size:15px}',
    '.rp-bar .sp{flex:1}',
    '.rp-bar button{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:4px;padding:5px 12px;font-size:13px;cursor:pointer}',
    '.rp-bar button:hover{background:rgba(255,255,255,.26)}',
    '.rp-main{max-width:1060px;margin:0 auto;padding:18px 20px 60px}',
    '.report>.wm-layer span em{display:block;font-style:normal;font-size:15px;font-weight:600;letter-spacing:1px;margin-top:3px;color:#1f4e79}',
    '.rp-tip{max-width:1060px;margin:14px auto 0;padding:0 20px;font-size:12.5px;color:#7b8794}',
    '.rp-toast{position:fixed;left:50%;bottom:34px;transform:translateX(-50%);background:#1f2933;color:#fff;padding:9px 18px;border-radius:6px;font-size:13.5px;z-index:99;box-shadow:0 8px 28px rgba(16,32,56,.25)}',
    '@media print{.rp-bar,.rp-tip{display:none}.rp-main{padding:0;max-width:none}}'
  ].join('\n');
  var POPUP_JS = [
    'document.addEventListener("click",function(e){',
    '  var t=e.target.closest("[data-act]");if(!t)return;',
    '  var act=t.getAttribute("data-act"),arg=t.getAttribute("data-arg")||"";',
    '  if(act==="scrollSec"){var el=document.getElementById(arg);if(el)el.scrollIntoView({behavior:"smooth",block:"start"});return;}',
    '  if(act==="exportReport"||act==="dlSubReport"){',
    '    var parts=arg.split("|");var f=(parts[parts.length-1]||"pdf").toUpperCase();',
    '    var d=document.createElement("div");d.className="rp-toast";',
    '    d.textContent="已生成 "+f+" 文件，下载记录已记入审计日志";',
    '    document.body.appendChild(d);setTimeout(function(){if(d.parentNode)d.parentNode.removeChild(d);},2600);',
    '    if(window.opener&&window.opener.App&&window.opener.App.logAudit){',
    '      try{window.opener.App.logAudit("导出个人报告",window.__SUBJ__+" 360报告 · "+f+" · 下载者 "+window.__WM_WHO__,true);}catch(err){}',
    '    }',
    '    return;',
    '  }',
    '  if(act==="closeWin"){window.close();return;}',
    '  if(act==="printWin"){window.print();return;}',
    '});'
  ].join('\n');

  /* 在新窗口打开某人的 360 报告；cid 可选，指定期次时打开该年度的历史报告；成功返回 true */
  function openReportWindow(uid, viewer, cid) {
    var H = global.Hist;
    /* 兜底门禁：任何路径打开报告都要过这一关 */
    var cv = A.canView(cid, uid, viewer || 'up');
    if (!cv.ok) { A.toast('无法查看报告：' + cv.why, 'err'); return false; }
    var cyc = (cid && H) ? H.cycle(cid) : null;
    var sc = cyc ? (H.scFor(uid, cid) || DB.SCORES[uid]) : DB.SCORES[uid];
    if (!sc) { A.toast('该成员暂无计分数据，报告尚未生成', 'warn'); return false; }
    var subj = A.user(uid);
    var body = reportView(subj, sc, viewer || 'up', cyc);
    var css = cssText();
    var wm = watermarkText();
    var who = downloaderText();
    var title = '360度评估报告 · ' + subj.name + (cyc ? '（' + cyc.short + '年）' : '');
    var dlArg = uid + '|' + (cyc ? cyc.id : 'cur') + '|pdf';
    var doc = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + esc(title) + '</title>' + css.links +
      '<style>' + css.inline + '\n' + POPUP_CSS + '</style></head><body>' +
      '<div class="rp-bar">' + (global.logoHtml ? global.logoHtml(22, true) : '') + '<b>' + esc(title) + '</b>' +
      '<span>新页面打开 · 原页面保持不变</span><span class="sp"></span>' +
      '<button data-act="exportReport" data-arg="' + esc(dlArg) + '">下载报告（PDF）</button>' +
      '<button data-act="printWin">打印</button>' +
      '<button data-act="closeWin">关闭本页</button></div>' +
      '<div class="rp-tip">本报告在新页面独立展示，关闭或切换标签页不会影响原页面。</div>' +
      '<div class="rp-main">' + body + '</div>' +
      '<script>window.__WM__=' + JSON.stringify(wm) + ';window.__WM_WHO__=' + JSON.stringify(who) +
      ';window.__SUBJ__=' + JSON.stringify(subj.name) + ';\n' +
      POPUP_JS + '<\/script></body></html>';
    var w = null;
    try { w = window.open('', '_blank'); } catch (e) { w = null; }
    if (!w || !w.document) { A.toast('浏览器拦截了新页面，请允许弹出窗口后重试', 'warn'); return false; }
    w.document.open();
    w.document.write(doc);
    w.document.close();
    try { w.focus(); } catch (e2) {}
    return true;
  }
  global.openReportWindow = openReportWindow;
})(window);
