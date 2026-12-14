/* ============================================================
   评价关系管理（M6）
   ------------------------------------------------------------
   · 系统默认360评价规则：上级 1 + 自评1 + 平级≥3 + 下属≥3（新建项目时 HR 可调整）
   · 上级指定评价人；达标后提交即生效
   · 人数确实不足 → 上级通过系统推送至HR，HR在"评价关系"中审核查看，通过后仍可开展360测评
   · HR 不代指定评价人，评价人必须由受测者上级指定
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App, DB = global.DB, S = A.S;
  var esc = A.esc, btn = A.btn, link = A.link, tag = A.tag, table = A.table;

  var GROUP_NAME = { up: '上级评价人', peer: '平级评价人', down: '下属评价人' };
  var RULE = DB.PROJECT.rule;
  /* 项目级规则：新建项目时 HR 可自定义评价规则，随评价关系一起保存；老关系回落到系统默认 */
  function ruleOf(r) { return (r && r.rule) || RULE; }
  function ruleTextOf(r) {
    var x = ruleOf(r);
    return '上级 ' + x.up + ' + 自评 1 + 平级 ≥' + x.peer + ' + 下属 ≥' + x.down + '（总数 ≤' + x.max + '）';
  }

  function projName(pid) {
    var ps = (S.projects || []).filter(function (x) { return x.id === pid; })[0];
    return ps ? ps.name : pid;
  }
  function evalCount(uid) {
    var n = 0;
    S.relations.forEach(function (r) {
      if (r.up.indexOf(uid) >= 0 || r.peer.indexOf(uid) >= 0 || r.down.indexOf(uid) >= 0) n++;
    });
    return n;
  }
  function check(r) {
    var RL = ruleOf(r);
    var ok = r.up.length >= RL.up && r.peer.length >= RL.peer && r.down.length >= RL.down;
    var total = r.up.length + r.peer.length + r.down.length + 1;
    return { ok: ok && total <= RL.max, total: total, over: total > RL.max,
      lack: { up: Math.max(0, RL.up - r.up.length), peer: Math.max(0, RL.peer - r.peer.length), down: Math.max(0, RL.down - r.down.length) } };
  }
  function stTag(v, need) {
    var ok = v >= need;
    return '<span class="st ' + (ok ? 'ok' : 'no') + '">' + v + '/' + need + (ok ? ' ✓' : ' ✗') + '</span>';
  }
  var ST = {
    draft: ['待上级指定', 'err'], exempt: ['豁免待HR审核', 'warn'],
    approved: ['已生效', 'ok'], rejected: ['HR退回', 'err']
  };
  function statusTag(r) { return tag(ST[r.status][0], ST[r.status][1]); }
  function canEdit(r) { return S.ident === r.by && (r.status === 'draft' || r.status === 'rejected'); }

  /* ---------------- 上级端：指定评价人 ----------------
     指定评价人的工作已统一并入「我的测评任务」页面（第一部分），
     本模块只负责提供该区块的渲染；assign-list 旧入口直接回落到「我的测评任务」页 */
  function assignSection() {
    var me = A.ident();
    var mine = S.relations.filter(function (r) { return r.by === me.user; });
    if (!mine.length) {
      return '<div class="card"><div class="empty">你当前没有需要指定评价人的下属</div></div>';
    }
    var f = S.relFilter || 'all';
    var list = mine.filter(function (r) {
      if (f === 'todo') return r.status === 'draft' || r.status === 'rejected';
      if (f === 'done') return r.status === 'approved' || r.status === 'exempt';
      return true;
    });
    var h = A.alert('info', '<div><b>评价规则由测评项目统一配置</b>（新建项目时 HR 可调整）：默认 上级 ' + RULE.up + ' 人 ｜ 自评 1 人（系统自动生成）｜ 平级 ≥' + RULE.peer +
      ' 人 ｜ 下属 ≥' + RULE.down + ' 人 ｜ 评价人总数 ≤' + RULE.max + ' 人。每位下属的具体规则见其卡片下方。<br>' +
      '<b>人数确实不足时：</b>（例如班组长没有直接下属）请提交<b>规则豁免申请</b>，系统推送至HR审核；HR审核通过后，该被评价者依然可以正常开展360测评。</div>') +
      '<div class="toolbar"><div class="seg">' +
      [['all', '全部'], ['todo', '待指定'], ['done', '已提交/已生效']].map(function (x) {
        return '<button class="' + (f === x[0] ? 'on' : '') + '" data-act="relFilter" data-arg="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div><div class="sp"></div>' +
      '<span class="mono" style="color:#7b8794">共 ' + mine.length + ' 位下属</span></div>';

    h += list.length ? list.map(function (r) {
      var s = A.user(r.subject);
      var RL = ruleOf(r);
      var c = check(r);
      var dot = (r.status === 'draft' || r.status === 'rejected') ? 'red' : (r.status === 'approved' ? 'green' : 'yellow');
      var actBtn = (r.status === 'draft' || r.status === 'rejected')
        ? btn(r.status === 'rejected' ? '重新指定' : (r.up.length + r.peer.length + r.down.length > 1 ? '继续指定' : '开始指定'), 'openAssign', r.subject, 'primary')
        : btn('查看', 'openAssign', r.subject, 'sm');
      return '<div class="todo-card ' + (dot === 'red' ? 'red' : (dot === 'yellow' ? 'yellow' : 'green')) + '">' +
        '<div class="info"><div class="t1"><span class="dot ' + dot + '"></span>' + esc(s.name) +
        '（' + esc(s.org) + '·' + esc(s.pos) + '） ' + statusTag(r) + '</div>' +
        '<div class="t2" style="margin-top:6px">' +
        '<span>上级 ' + stTag(r.up.length, RL.up) + '</span>' +
        '<span>平级 ' + stTag(r.peer.length, RL.peer) + '</span>' +
        '<span>下属 ' + stTag(r.down.length, RL.down) + '</span>' +
        '<span>自评 <b>1 ✓</b></span>' +
        '<span>合计 <b>' + c.total + '</b> 人</span></div>' +
        (r.pid && r.pid !== DB.PROJECT.id ? '<div style="margin-top:6px;font-size:12.5px;color:#7b8794">所属项目：' +
          esc(projName(r.pid)) + '　｜　本项目规则：' + esc(ruleTextOf(r)) + '</div>' : '') +
        (r.status === 'rejected' ? '<div style="margin-top:8px;font-size:13px;color:#96291d">HR退回原因：' + esc(r.rejectReason || '') + '</div>' : '') +
        (r.status === 'exempt' ? '<div style="margin-top:8px;font-size:13px;color:#8a5a08">豁免申请已推送HR审核：' + esc(r.exemptReason || '') + '</div>' : '') +
        '</div><div>' + actBtn + '</div></div>';
    }).join('') : '<div class="card"><div class="empty">该筛选条件下没有需要指定的下属</div></div>';
    return h;
  }
  global.AssignView = {
    section: assignSection,
    check: check, evalCount: evalCount, stTag: stTag, statusTag: statusTag, canEdit: canEdit,
    GROUP_NAME: GROUP_NAME, RULE: RULE, ST: ST, ruleOf: ruleOf, ruleTextOf: ruleTextOf
  };

  /* 兼容旧入口：assign-list 直接渲染「我的测评任务」页（指定评价人已并入该页统一管理） */
  A.route('assign-list', {
    render: function () {
      return global.TodoView ? global.TodoView.render() : assignSection();
    }
  });
  A.on('relFilter', function (f) { S.relFilter = f; A.render(); });
  A.on('openAssign', function (sid) { A.go('assign', { subject: sid }); });

  /* ---------------- 指定评价人（核心页面） ---------------- */
  A.route('assign', {
    render: function (p) {
      var sid = p.subject || 'u2';
      var r = A.rel(sid);
      if (!r) return A.pageHead('指定评价人') + '<div class="card"><div class="empty">未找到该被评价者</div></div>';
      var s = A.user(sid);
      var RL = ruleOf(r);
      var c = check(r);
      var editable = canEdit(r);
      var isHr = A.hasRole('hr');
      var readonly = !editable;
      var backRoute = isHr && S.ident !== r.by ? 'rel-hr' : 'todo';

      var h = A.crumb([[backRoute === 'rel-hr' ? '评价关系' : '我的测评任务', backRoute], [s.name, null]]) +
        A.pageHead('指定评价人 › ' + esc(s.name),
          esc(s.org) + ' · ' + esc(s.pos) + '（' + esc(s.level) + '）｜ 指定人：' + esc(A.uname(r.by)) +
          (S.ident !== r.by ? ' ｜ 当前为查看模式' : ''),
          btn(backRoute === 'rel-hr' ? '返回评价关系' : '返回我的测评任务', 'go', backRoute));

      if (S.ident !== r.by) {
        h += A.alert('info', isHr
          ? '👁 <b>HR 仅可查看与审核，不可代指定评价人。</b>评价人必须由受测者的上级指定。'
          : '👁 该评价关系由 <b>' + esc(A.uname(r.by)) + '</b> 负责指定，你当前为查看模式。');
      }
      if (r.status === 'rejected') h += A.alert('err', '<b>HR 退回：</b>' + esc(r.rejectReason || ''));
      if (r.status === 'exempt') h += A.alert('warn', '<b>规则豁免申请待 HR 审核：</b>' + esc(r.exemptReason || ''));
      if (r.status === 'approved') h += A.alert('ok', '该评价关系已生效，系统已<b>自动推送相关人员</b>邀请其参与评价' +
        (r.invitedAt ? '（推送时间 ' + esc(r.invitedAt) + '）' : '') + '。' + (r.exemptReason ? '（已核准规则豁免：' + esc(r.exemptReason) + '）' : ''));

      h += '<div class="rule-bar">' +
        '<span class="need">本项目评价规则：上级 ' + RL.up + '　自评 1（系统自动）　平级 ≥' + RL.peer + '　下属 ≥' + RL.down + '</span>' +
        '<span style="margin-left:auto">当前进度：上级 ' + stTag(r.up.length, RL.up) + '　平级 ' + stTag(r.peer.length, RL.peer) +
        '　下属 ' + stTag(r.down.length, RL.down) + '　自评 <span class="st ok">1 ✓</span></span>' +
        '<span>合计 <b>' + c.total + '</b> 人（上限 ' + RL.max + '）</span></div>';

      ['up', 'peer', 'down'].forEach(function (g) {
        var need = RL[g];
        var ok = r[g].length >= need;
        h += '<div class="rel-group"><div class="gh">' + GROUP_NAME[g] +
          '<span class="st ' + (ok ? 'ok' : 'no') + '">' + r[g].length + '/' + need + (ok ? ' ✓' : ' ✗ 还差 ' + (need - r[g].length) + ' 人') + '</span>' +
          (editable ? '<span style="margin-left:auto">' + btn('+ 添加' + GROUP_NAME[g], 'openAdd', sid + '|' + g, 'sm') + '</span>' : '') +
          '</div><div class="gb">' +
          table([{ label: '姓名' }, { label: '部门' }, { label: '岗位' }, { label: '来源' }, { label: '本次已评价', num: 1 }, { label: '操作', act: 1 }],
            r[g].length ? r[g].map(function (uid) {
              var u = A.user(uid);
              var auto = (g === 'up' && uid === r.by);
              return [esc(u.name) + (auto ? ' <span class="tag gray">我</span>' : ''), esc(u.org), esc(u.pos),
                auto ? tag('系统自动（直接上级）', 'info') : tag('上级添加', 'gray'),
                evalCount(uid) + ' 人',
                auto ? '<span class="tag gray">不可移除</span>' :
                  (editable ? btn('移除', 'removePerson', sid + '|' + g + '|' + uid, 'sm danger') : '-')];
            }) : []) +
          '</div></div>';
      });

      h += '<div class="card" style="background:#fafbfc"><h3>自评</h3>' +
        '<div style="font-size:13.5px">' + esc(s.name) + '（本人）　' + tag('系统自动生成', 'info') +
        '　<span style="color:#7b8794">自评与他评使用完全相同的题本，题干为行为描述，不做人称称谓区分</span></div></div>';

      h += A.alert('info', '💡 <b>选人建议：</b>平级评价人建议优先选择<b>跨部门有协作关系</b>的同事；下属评价人建议覆盖<b>不同班组/工种</b>，避免全部来自同一小团队。');

      if (editable) {
        h += '<div class="card"><h3>提交</h3>' +
          (c.ok
            ? A.alert('ok', '✔ 已满足系统默认规则，提交后评价关系<b>立即生效</b>，评价人将收到作答邀请。')
            : A.alert('warn', '⚠ 未满足默认规则（还差：上级 ' + c.lack.up + ' / 平级 ' + c.lack.peer + ' / 下属 ' + c.lack.down +
              ' 人）。若因人员结构确实无法满足，请填写原因并<b>推送至HR审核</b>；HR审核通过后仍可正常开展360测评。')) +
          (c.ok ? '' : '<div class="form-row"><label>豁免申请原因</label><div class="ctl">' +
            '<input type="text" id="ex-reason" placeholder="必填，如：被评价者为班组长，层级上无直接下属"></div></div>') +
          '<div class="toolbar" style="margin:0">' +
          btn('保存草稿', 'saveRel', sid) +
          (c.ok ? btn('提交并生效', 'submitRel', sid, 'primary') : btn('推送HR审核（申请豁免）', 'applyExempt', sid, 'primary')) +
          '</div></div>';
      } else if (S.ident === r.by && r.status === 'approved') {
        h += '<div class="card"><h3>后续变更</h3>' +
          '<div style="font-size:13.5px;color:#52606d;margin-bottom:10px">评价关系已生效。如遇评价人离职、长期休假或岗位调动，可由你发起替换。</div>' +
          btn('替换评价人', 'replaceRater', sid) + '</div>';
      }

      /* 审核痕迹 */
      if (r.audit && r.audit.length) {
        h += '<div class="card"><h3>处理记录</h3><div class="timeline">' +
          r.audit.map(function (a) {
            return '<div class="tl"><div class="t">' + a.t + ' · ' + esc(a.who) + ' · ' + esc(a.act) + '</div>' +
              (a.note ? '<div style="font-size:13px;margin-top:2px;color:#52606d">' + esc(a.note) + '</div>' : '') + '</div>';
          }).join('') + '</div></div>';
      }
      return h;
    }
  });

  /* 添加人员弹窗 */
  A.on('openAdd', function (arg) {
    var p = arg.split('|'), sid = p[0], g = p[1];
    S.pick = { sid: sid, g: g, sel: [], kw: '', org: '' };
    renderPick();
  });
  function renderPick() {
    var pk = S.pick, r = A.rel(pk.sid), subj = A.user(pk.sid);
    var list = DB.USERS.filter(function (u) {
      if (u.status !== '在职') return false;
      if (u.id === pk.sid) return false;
      if (pk.kw && (u.name + u.no + u.org + u.pos).indexOf(pk.kw) < 0) return false;
      if (pk.org && u.org.indexOf(pk.org) < 0) return false;
      return true;
    });
    var rows = list.map(function (u) {
      var why = '', disabled = false;
      var existG = ['up', 'peer', 'down'].filter(function (g) { return r[g].indexOf(u.id) >= 0; })[0];
      if (existG) { why = '已是本被评价者的"' + GROUP_NAME[existG] + '"，不可重复添加'; disabled = true; }
      if (u.id === r.by && pk.g !== 'up') { why = '该员工是被评价者的直接上级，不宜作为' + GROUP_NAME[pk.g]; disabled = true; }
      var sel = pk.sel.indexOf(u.id) >= 0;
      return '<div class="pick-row' + (disabled ? ' disabled' : '') + '">' +
        '<input type="checkbox" ' + (sel ? 'checked' : '') + ' ' + (disabled ? 'disabled' : '') +
        ' data-change="pickToggle" data-arg="' + u.id + '">' +
        '<span class="nm">' + esc(u.name) + '</span>' +
        '<span class="meta">' + esc(u.no) + ' · ' + esc(u.org) + ' · ' + esc(u.pos) + '</span>' +
        (why ? '<span class="why">' + why + '</span>' : '') + '</div>';
    }).join('');

    var body = '<div class="form-row"><label>搜索</label><div class="ctl">' +
      '<input type="text" id="pick-kw" value="' + esc(pk.kw) + '" placeholder="姓名 / 工号 / 部门 / 岗位" data-input="pickKw"></div></div>' +
      '<div class="form-row"><label>组织筛选</label><div class="ctl"><select data-change="pickOrg">' +
      '<option value="">全部组织</option>' +
      ['船体车间', '涂装车间', '机电车间', '生产中心本部'].map(function (o) {
        return '<option value="' + o + '"' + (pk.org === o ? ' selected' : '') + '>' + o + '</option>';
      }).join('') + '</select></div></div>' +
      A.alert('info', '被评价者：<b>' + esc(subj.name) + '</b>（' + esc(subj.org) + '·' + esc(subj.pos) + '）　当前添加：<b>' + GROUP_NAME[pk.g] + '</b>') +
      '<div class="pick-list">' + (rows || '<div class="empty">无匹配人员（离职人员已自动过滤）</div>') + '</div>' +
      '<div style="font-size:12.5px;color:#7b8794;margin-top:8px">已选 <b id="pick-cnt">' + pk.sel.length + '</b> 人 ｜ 离职人员不在列表中显示</div>';

    A.modal('添加' + GROUP_NAME[pk.g], body,
      btn('取消', 'closeModal') + btn('确认添加', 'confirmAdd', null, 'primary'));
    var kw = document.getElementById('pick-kw');
    if (kw && pk.kw) { kw.focus(); kw.setSelectionRange(pk.kw.length, pk.kw.length); }
  }
  A.on('pickKw', function (v) { S.pick.kw = v; renderPick(); });
  A.on('pickOrg', function (v) { S.pick.org = v; renderPick(); });
  A.on('pickToggle', function (uid, el) {
    var i = S.pick.sel.indexOf(uid);
    if (el.checked && i < 0) S.pick.sel.push(uid);
    if (!el.checked && i >= 0) S.pick.sel.splice(i, 1);
    var c = document.getElementById('pick-cnt');
    if (c) c.textContent = S.pick.sel.length;
  });
  A.on('confirmAdd', function () {
    var pk = S.pick, r = A.rel(pk.sid);
    if (!pk.sel.length) { A.toast('请先选择人员', 'err'); return; }
    pk.sel.forEach(function (uid) { if (r[pk.g].indexOf(uid) < 0) r[pk.g].push(uid); });
    var c = check(r);
    A.closeModal();
    A.toast('已添加 ' + pk.sel.length + ' 人' + (c.ok ? '，已满足默认规则，可提交生效' : ''), 'ok');
    A.render();
  });
  A.on('removePerson', function (arg) {
    var p = arg.split('|'), r = A.rel(p[0]), g = p[1], uid = p[2];
    A.confirm('移除评价人', '确认将 <b>' + esc(A.uname(uid)) + '</b> 从' + GROUP_NAME[g] + '中移除？<br>' +
      '<span style="font-size:13px;color:#7b8794">若该评价人已开始作答，其未完成答卷将标记为"已失效"。</span>',
      '确认移除', function () {
        var i = r[g].indexOf(uid);
        if (i >= 0) r[g].splice(i, 1);
        A.logAudit('移除评价人', A.uname(p[0]) + ' · ' + A.uname(uid));
        A.toast('已移除', 'ok');
        A.render();
      });
  });
  A.on('saveRel', function (sid) {
    var r = A.rel(sid);
    A.logAudit('保存评价关系草稿', A.uname(sid));
    A.toast('草稿已保存（' + check(r).total + ' 人）', 'ok');
  });
  /* ---------------- 评价关系生效后：自动推送作答邀请 ----------------
     为关系中全部评价人（上级 / 平级 / 下属）与被评价者本人（自评）创建作答任务，
     并写入通知发送记录；已存在的任务不重复创建 */
  function inviteRaters(r) {
    var now = '2026-12-11 ' + A.nowTime().slice(0, 5);
    var pid = r.pid || DB.PROJECT.id;
    var pr = (S.projects || []).filter(function (x) { return x.id === pid; })[0];
    var deadline = (pr && pr.end) || DB.PROJECT.end;
    var res = { created: 0, existed: 0, raters: {}, rows: [], byRole: { up: 0, peer: 0, down: 0, self: 0 } };
    var groups = [['up', r.up || []], ['peer', r.peer || []], ['down', r.down || []], ['self', [r.subject]]];
    groups.forEach(function (g) {
      var key = g[0];
      g[1].forEach(function (uid) {
        var has = DB.TASKS.some(function (t) { return t.rater === uid && t.subject === r.subject && t.roleKey === key; });
        if (has) { res.existed++; return; }
        DB.TASKS.push({
          id: 'R' + (DB.TASKS.length + 1) + '-' + r.subject + '-' + key,
          rater: uid, subject: r.subject, roleKey: key, role: DB.ROLE_NAME[key],
          status: '未开始', answered: 0, lastSave: '', deadline: deadline, pid: pid
        });
        res.created++; res.byRole[key]++; res.raters[uid] = 1;
        var ru = A.user(uid);
        res.rows.push([esc(ru.name), esc(ru.org + '·' + ru.pos),
          tag(key === 'self' ? '自评' : GROUP_NAME[key], key === 'self' ? 'info' : 'gray'),
          tag('已推送邀请', 'ok'), esc(deadline)]);
      });
    });
    var n = Object.keys(res.raters).length;
    if (res.created) {
      S.notifyLogs.unshift({
        t: '12-11 ' + A.nowTime().slice(0, 5), type: '系统自动', tpl: '评价关系生效 · 作答邀请推送',
        target: A.uname(r.subject) + ' 的 ' + n + ' 位评价人（新建 ' + res.created + ' 项作答任务）',
        channel: 'OA待办 + 邮件', ok: res.created, fail: 0
      });
    }
    r.audit.push({ t: now, who: '系统', act: '评价关系生效：自动向 ' + n + ' 位评价人推送作答邀请（新建 ' + res.created + ' 项作答任务）' });
    r.invitedAt = now;
    return res;
  }
  /* 推送结果弹窗 */
  function inviteModal(r, iv, title) {
    var subj = A.user(r.subject);
    var n = Object.keys(iv.raters).length;
    var body = A.alert('ok', '<b>' + esc(subj.name) + '</b> 的评价关系已生效，系统已<b>自动推送作答邀请</b>：' +
        '共向 <b>' + n + '</b> 位评价人发送邀请，新建 <b>' + iv.created + '</b> 项作答任务' +
        (iv.existed ? '（另有 ' + iv.existed + ' 项任务此前已存在，不重复创建）' : '') + '。') +
      '<div class="grid g4" style="margin-bottom:10px">' +
      A.stat(iv.byRole.up, '上级评价人', '已推送') +
      A.stat(iv.byRole.peer, '平级评价人', '已推送') +
      A.stat(iv.byRole.down, '下属评价人', '已推送') +
      A.stat(iv.byRole.self, '自评', '系统自动生成') + '</div>' +
      (iv.rows.length ? table([{ label: '评价人' }, { label: '部门·岗位' }, { label: '评价角色' }, { label: '推送状态' }, { label: '作答截止' }], iv.rows) : '') +
      A.alert('info', '· 被邀请的评价人将在<b>消息提醒</b>与<b>我的测评任务</b>中看到作答入口，点击后直接进入答题<br>' +
        '· 推送渠道：OA 待办 + 企业邮件；系统按项目提醒策略自动提醒（截止前 7 天 / 2 天、逾期后每日 09:00）<br>' +
        '· 本次推送已记入「通知与提醒」发送记录与审计日志');
    A.modal(title + ' · ' + esc(subj.name), body, btn('知道了', 'closeModal', null, 'primary'), 'wide');
  }

  /* 达标 → 提交即生效 */
  A.on('submitRel', function (sid) {
    var r = A.rel(sid), c = check(r);
    if (!c.ok) { A.toast('未满足默认规则，请补充或提交豁免申请', 'err'); return; }
    A.confirm('提交并生效', '已满足系统默认规则，提交后评价关系<b>立即生效</b>。<br>' +
      '生效后系统将<b>自动推送相关人员</b>，邀请他们参与对 <b>' + esc(A.uname(sid)) + '</b> 的评价（合计 <b>' + c.total + '</b> 人）。',
      '确认提交', function () {
        r.status = 'approved';
        r.submittedAt = '2026-12-11 ' + A.nowTime().slice(0, 5);
        r.audit.push({ t: r.submittedAt, who: A.ident().name, act: '提交评价关系（规则校验通过，自动生效）' });
        var iv = inviteRaters(r);
        A.logAudit('提交评价关系', A.uname(sid) + ' · 自动推送 ' + Object.keys(iv.raters).length + ' 位评价人（新建 ' + iv.created + ' 项任务）');
        A.toast('评价关系已生效，已自动推送作答邀请', 'ok');
        A.go('todo');
        inviteModal(r, iv, '评价关系已生效');
      });
  });
  /* 不达标 → 推送HR审核豁免 */
  A.on('applyExempt', function (sid) {
    var reason = (document.getElementById('ex-reason') || {}).value || '';
    if (!reason.trim()) { A.toast('请填写豁免申请原因（必填）', 'err'); return; }
    var r = A.rel(sid), c = check(r);
    A.confirm('推送HR审核', '当前指定人数未满足系统默认规则。<br>确认将<b>规则豁免申请</b>推送至 HR 审核？<br>' +
      '<span style="font-size:13px;color:#7b8794">HR 审核通过后，该被评价者依然可以正常开展360测评。当前合计 ' + c.total + ' 人。</span>',
      '确认推送', function () {
        r.status = 'exempt';
        r.exemptReason = reason.trim();
        r.submittedAt = '2026-12-11 ' + A.nowTime().slice(0, 5);
        r.audit.push({ t: r.submittedAt, who: A.ident().name, act: '提交规则豁免申请', note: reason.trim() });
        S.notifyLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), type: '系统自动', tpl: '规则豁免申请待审核提醒', target: '郑HR', channel: 'OA待办 + 邮件', ok: 1, fail: 0 });
        A.logAudit('提交规则豁免申请', A.uname(sid), false, reason.trim());
        A.toast('已推送至HR审核', 'ok');
        A.go('todo');
      });
  });

  /* ---------------- HR端：评价关系总览与审核 ---------------- */
  A.route('rel-hr', {
    render: function () {
      var PU = global.ProjUtil;
      var pid = S.relPid || DB.PROJECT.id;
      var pr = PU ? PU.of(pid) : { name: DB.PROJECT.name, status: DB.PROJECT.status, start: DB.PROJECT.start, end: DB.PROJECT.end, subjects: DB.PROJECT.subjects };
      var f = S.hrRelFilter || 'all';
      var all = S.relations.filter(function (r) { return PU ? PU.inProj(r, pid) : true; });
      var list = all.filter(function (r) {
        if (f === 'todo') return r.status === 'draft' || r.status === 'rejected';
        if (f === 'audit') return r.status === 'exempt';
        if (f === 'approved') return r.status === 'approved';
        return true;
      });
      var cnt = { total: all.length, done: 0, audit: 0, todo: 0 };
      all.forEach(function (r) {
        if (r.status === 'approved') cnt.done++;
        else if (r.status === 'exempt') cnt.audit++;
        else cnt.todo++;
      });
      var other = pid !== DB.PROJECT.id;
      return A.pageHead('评价关系', 'HR 审核查看，不代指定评价人；评价人必须由受测者的上级指定',
        btn('批量催办', 'urgeAll', null) + btn('导出清单', 'exportRel', null)) +
        (PU ? PU.pick('relPid', [
          ['测评周期', pr.start + ' ~ ' + pr.end],
          ['被评价者', pr.subjects + ' 人'],
          ['评价规则', '上级 ' + RULE.up + ' + 自评 1 + 平级 ≥' + RULE.peer + ' + 下属 ≥' + RULE.down + '（总数 ≤' + RULE.max + '）']
        ]) : '') +
        (other ? (PU ? PU.hint(pid) : '') + '<div class="card"><div class="empty">该项目下暂无评价关系</div></div>' : '') +
        A.alert('info', '<div><b>HR 在本模块的职责：</b><br>' +
          '· <b>查看</b>全部评价关系：达标的关系由上级提交后<b>自动生效</b>，无需HR审核，HR可随时查看与催办<br>' +
          '· <b>审核规则豁免申请</b>：上级因人员结构无法满足默认规则时提交申请，HR 审核查看后通过，该被评价者<b>依然可以进行360测评</b><br>' +
          '· <b>不代指定评价人</b>：评价人必须由受测者的上级指定；HR 可查看、催办、退回，但不可代替上级指定</div>') +
        '<div class="grid g4" style="margin-bottom:14px">' +
        A.stat(cnt.total, '被评价者（演示样本）', '全项目 ' + pr.subjects + ' 人') +
        A.stat(cnt.done, '已生效', '可开始作答') +
        A.stat(cnt.audit, '豁免申请待审核', '通过后仍可开展360测评') +
        A.stat(cnt.todo, '待上级指定', '需催办上级') + '</div>' +
        '<div class="toolbar"><div class="seg">' +
        [['all', '全部'], ['audit', '豁免待审核'], ['todo', '待上级指定'], ['approved', '已生效']].map(function (x) {
          return '<button class="' + (f === x[0] ? 'on' : '') + '" data-act="hrRelFilter" data-arg="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div><div class="sp"></div>' +
        '<span class="mono" style="color:#7b8794">当前账号：' + esc(A.ident().name) + '（' + esc(A.ident().role) + '）</span></div>' +
        '<div class="card">' + table([
          { label: '被评价者' }, { label: '部门' }, { label: '岗位' }, { label: '上级', num: 1 }, { label: '平级', num: 1 },
          { label: '下属', num: 1 }, { label: '自评', num: 1 }, { label: '状态' }, { label: '指定人' }, { label: '操作', act: 1 }
        ], list.map(function (r) {
          var s = A.user(r.subject);
          var RL = ruleOf(r);
          var cell = function (arr, need) {
            var ok = arr.length >= need;
            return '<span style="color:' + (ok ? '#2e8b57' : '#c0392b') + ';font-weight:700">' + arr.length + (ok ? ' ✓' : ' ✗') + '</span>' +
              (!ok && r.exemptReason ? ' <span class="tag gray">豁免</span>' : '');
          };
          var ops = [];
          if (r.status === 'exempt') ops.push(btn('审核豁免', 'auditExempt', r.subject, 'sm primary'));
          if (r.status === 'approved') ops.push(btn('退回上级修改', 'hrReturn', r.subject, 'sm danger'));
          if (r.status === 'draft' || r.status === 'rejected') ops.push(btn('催办', 'urgeUp', r.subject, 'sm'));
          ops.push(btn('查看', 'openAssign', r.subject, 'sm'));
          return [esc(s.name) + (r.pid && r.pid !== DB.PROJECT.id ? '<div style="font-size:12px;color:#7b8794">' + esc(projName(r.pid)) + '</div>' : ''),
            esc(s.org), esc(s.pos), cell(r.up, RL.up), cell(r.peer, RL.peer),
            cell(r.down, RL.down), '1 ✓', statusTag(r), esc(A.uname(r.by)), ops.join(' ')];
        })) + '</div>';
    }
  });
  A.on('hrRelFilter', function (f) { S.hrRelFilter = f; A.render(); });

  /* ---------- 项目级「评价关系处理」（项目总览 → 操作 → 评价关系处理） ----------
     HR 可在此集中查看该项目待上级指定的评价关系，并逐个 / 全部催办；不可代上级指定评价人 */
  function relInProj(r, pid) { return global.ProjUtil ? global.ProjUtil.inProj(r, pid) : true; }
  function pendingRels(pid) {
    return S.relations.filter(function (r) { return relInProj(r, pid) && (r.status === 'draft' || r.status === 'rejected'); });
  }
  function handleProject(pid) {
    var list = pendingRels(pid);
    if (!list.length) { A.toast('该项目下没有待上级指定的评价关系', 'ok'); return; }
    var byMgr = {};
    list.forEach(function (r) { (byMgr[r.by] = byMgr[r.by] || []).push(r); });
    var mgrs = Object.keys(byMgr);
    var rows = mgrs.map(function (m) {
      var u = A.user(m);
      return [esc(u.name), esc(u.org + '·' + u.pos), byMgr[m].length + ' 位',
        byMgr[m].map(function (r) { return esc(A.uname(r.subject)); }).join('、'),
        btn('催办', 'urgeUp', byMgr[m][0].subject, 'sm')];
    });
    A.modal('评价关系处理 · ' + esc(projName(pid)),
      A.alert('info', '该项目共有 <b>' + list.length + '</b> 条评价关系<b>待上级指定</b>，涉及 <b>' + mgrs.length + '</b> 位上级。<br>' +
        '· <b>HR 不可代指定评价人</b>，只能查看、催办、退回；评价人必须由受测者的上级指定<br>' +
        '· 催办将使用项目默认的「指定评价人提醒」模板发送，并记入通知记录与审计日志') +
      table([{ label: '上级' }, { label: '部门·岗位' }, { label: '待指定', num: 1 }, { label: '被评价者' }, { label: '操作', act: 1 }], rows),
      btn('关闭', 'closeModal') + btn('全部催办（' + mgrs.length + ' 位上级）', 'urgeAllProj', pid, 'primary'), 'wide');
  }
  A.on('urgeAllProj', function (pid) {
    var list = pendingRels(pid);
    var mgrs = {};
    list.forEach(function (r) { mgrs[r.by] = 1; });
    var names = Object.keys(mgrs);
    if (!names.length) { A.closeModal(); A.toast('没有需要催办的上级', 'ok'); return; }
    names.forEach(function (m) {
      S.notifyLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), type: 'HR手动', tpl: '指定评价人提醒', target: A.uname(m), channel: 'OA待办 + 邮件', ok: 1, fail: 0 });
    });
    A.logAudit('批量催办指定评价人', projName(pid) + ' · ' + names.length + ' 位上级 · 覆盖 ' + list.length + ' 条待指定关系');
    A.closeModal();
    A.toast('已向 ' + names.length + ' 位上级发送「指定评价人」催办', 'ok');
    A.render();
  });
  global.RelView = { handleProject: handleProject, urgeProject: handleProject, pending: pendingRels, inProj: relInProj };

  /* HR 退回（已生效 / 任意状态退回给上级修改，不代指定） */
  A.on('hrReturn', function (sid) {
    var r = A.rel(sid), s = A.user(sid);
    A.modal('退回上级修改：' + esc(s.name),
      A.alert('warn', '退回后由上级 <b>' + esc(A.uname(r.by)) + '</b> 重新指定评价人。<b>HR 不可代为指定</b>。') +
      '<div class="form-row"><label>退回原因</label><div class="ctl">' +
      '<input type="text" id="audit-note" placeholder="必填，如：评价人存在利益冲突，请重新指定"></div></div>',
      btn('取消', 'closeModal') + btn('确认退回', 'doReject', sid, 'danger'), 'wide');
  });
  A.on('urgeUp', function (sid) {
    var r = A.rel(sid);
    S.notifyLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), type: 'HR手动', tpl: '指定评价人提醒', target: A.uname(r.by), channel: 'OA待办 + 邮件', ok: 1, fail: 0 });
    A.logAudit('催办指定评价人', A.uname(r.by) + ' → ' + A.uname(sid));
    A.toast('已向 ' + A.uname(r.by) + ' 发送催办提醒', 'ok');
  });
  A.on('doReject', function (sid) {
    var note = (document.getElementById('audit-note') || {}).value || '';
    if (!note.trim()) { A.toast('退回时必须填写原因', 'err'); return; }
    var r = A.rel(sid);
    r.status = 'rejected';
    r.rejectReason = note;
    r.audit.push({ t: '2026-12-11 ' + A.nowTime().slice(0, 5), who: A.ident().name, act: 'HR退回修改', note: note });
    A.logAudit('退回评价关系', A.uname(sid), false, note);
    A.closeModal();
    A.toast('已退回给上级修改', 'warn');
    A.render();
  });

  /* 豁免审核 */
  A.on('auditExempt', function (sid) {
    var r = A.rel(sid), s = A.user(sid), c = check(r);
    var lack = [];
    if (c.lack.up) lack.push('上级缺 ' + c.lack.up + ' 人');
    if (c.lack.peer) lack.push('平级缺 ' + c.lack.peer + ' 人');
    if (c.lack.down) lack.push('下属缺 ' + c.lack.down + ' 人');
    A.modal('审核规则豁免申请：' + esc(s.name),
      A.alert('warn', '<b>申请原因：</b>' + esc(r.exemptReason || '') + '<br><b>未满足项：</b>' + (lack.join('、') || '-')) +
      A.kv([
        ['指定人', esc(A.uname(r.by)) + '（' + esc(A.user(r.by).pos) + '）'],
        ['上级（' + r.up.length + '）', r.up.map(A.uname).join('、') || '-'],
        ['平级（' + r.peer.length + '）', r.peer.map(A.uname).join('、') || '-'],
        ['下属（' + r.down.length + '）', r.down.map(A.uname).join('、') || '-'],
        ['自评（1）', esc(s.name)],
        ['提交时间', r.submittedAt || '-']
      ]) +
      A.alert('info', '审核通过后，该被评价者<b>依然可以正常开展360测评</b>；HR 不可代为增补评价人，如需补充应退回由上级修改。') +
      '<div class="form-row" style="margin-top:12px"><label>审核意见</label><div class="ctl">' +
      '<input type="text" id="ex-note" placeholder="退回时必填"></div></div>',
      btn('取消', 'closeModal') + btn('退回上级修改', 'rejectExempt', sid, 'danger') +
      btn('通过豁免', 'approveExempt', sid, 'primary'), 'wide');
  });
  A.on('approveExempt', function (sid) {
    var r = A.rel(sid);
    var note = (document.getElementById('ex-note') || {}).value || '';
    r.status = 'approved';
    r.audit.push({ t: '2026-12-11 ' + A.nowTime().slice(0, 5), who: A.ident().name, act: '豁免审核通过', note: note });
    var iv = inviteRaters(r);
    A.logAudit('通过规则豁免申请', A.uname(sid) + ' · 自动推送 ' + Object.keys(iv.raters).length + ' 位评价人（新建 ' + iv.created + ' 项任务）', true, note);
    A.closeModal();
    A.toast('豁免已通过，已自动推送作答邀请', 'ok');
    A.render();
    inviteModal(r, iv, '豁免已通过 · 已自动推送作答邀请');
  });
  A.on('rejectExempt', function (sid) {
    var note = (document.getElementById('ex-note') || {}).value || '';
    if (!note.trim()) { A.toast('退回时必须填写意见', 'err'); return; }
    var r = A.rel(sid);
    r.status = 'rejected';
    r.rejectReason = note;
    r.audit.push({ t: '2026-12-11 ' + A.nowTime().slice(0, 5), who: A.ident().name, act: '豁免审核退回', note: note });
    A.logAudit('退回规则豁免申请', A.uname(sid), false, note);
    A.closeModal();
    A.toast('已退回上级修改', 'warn');
    A.render();
  });

  /* 替换评价人（由上级发起） */
  A.on('replaceRater', function (sid) {
    var r = A.rel(sid), s = A.user(sid);
    var all = r.up.concat(r.peer, r.down);
    A.modal('替换评价人 › ' + esc(s.name),
      '<div class="form-row"><label>原评价人</label><div class="ctl"><select id="rp-old">' +
      all.map(function (u) { return '<option value="' + u + '">' + esc(A.uname(u)) + '（' + esc(A.user(u).org) + '）</option>'; }).join('') +
      '</select></div></div>' +
      '<div class="form-row"><label>替换为</label><div class="ctl"><select id="rp-new">' +
      DB.USERS.filter(function (u) { return u.status === '在职' && u.id !== sid && all.indexOf(u.id) < 0; }).map(function (u) {
        return '<option value="' + u.id + '">' + esc(u.name) + '（' + esc(u.org) + '·' + esc(u.pos) + '）</option>';
      }).join('') + '</select></div></div>' +
      '<div class="form-row"><label>变更原因</label><div class="ctl"><input type="text" id="rp-reason" placeholder="必填，如：人员离职 / 长期休假 / 岗位调动"></div></div>' +
      A.alert('warn', '<div><b>影响说明：</b><br>· 原评价人的<b>未完成答卷</b>将标记为"已失效"，不计入统计<br>' +
      '· 原评价人<b>已提交</b>的答卷（如有）保留并计入<br>· 新评价人将收到新的作答任务通知<br>· 操作记入审计日志</div>'),
      btn('取消', 'closeModal') + btn('确认替换', 'doReplace', sid, 'primary'), 'wide');
  });
  A.on('doReplace', function (sid) {
    var oldU = document.getElementById('rp-old').value;
    var newU = document.getElementById('rp-new').value;
    var reason = document.getElementById('rp-reason').value.trim();
    if (!reason) { A.toast('请填写变更原因', 'err'); return; }
    var r = A.rel(sid);
    ['up', 'peer', 'down'].forEach(function (g) {
      var i = r[g].indexOf(oldU);
      if (i >= 0) r[g][i] = newU;
    });
    r.audit.push({ t: '2026-12-11 ' + A.nowTime().slice(0, 5), who: A.ident().name, act: '替换评价人', note: A.uname(oldU) + ' → ' + A.uname(newU) + '：' + reason });
    /* 原评价人未完成的答卷标记为已失效 */
    DB.TASKS.forEach(function (t) {
      if (t.rater === oldU && t.subject === sid && t.status !== '已提交') t.status = '已失效';
    });
    var iv = inviteRaters(r);
    A.logAudit('替换评价人', A.uname(sid) + '：' + A.uname(oldU) + ' → ' + A.uname(newU) + ' · 新增 ' + iv.created + ' 项作答任务', true, reason);
    A.closeModal();
    A.toast('已替换，新评价人已收到作答邀请', 'ok');
    A.render();
  });

  A.on('urgeAll', function () {
    var n = S.relations.filter(function (r) { return r.status === 'draft' || r.status === 'rejected'; }).length;
    A.confirm('批量催办', '将向 <b>' + n + '</b> 位未完成指定的上级发送提醒。<br><span style="font-size:13px;color:#7b8794">渠道：OA待办 + 企业邮件</span>',
      '发送', function () {
        S.notifyLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), type: 'HR手动', tpl: '指定评价人提醒', target: n + ' 位上级', channel: 'OA待办 + 邮件', ok: n, fail: 0 });
        A.logAudit('批量催办', '指定评价人提醒 ' + n + ' 人');
        A.toast('催办已发送', 'ok');
      });
  });
  A.on('exportRel', function () {
    var who = global.downloaderText ? global.downloaderText() : A.ident().name;
    A.logAudit('导出评价关系清单', DB.PROJECT.name + ' · 下载者 ' + who);
    A.toast('已导出 Excel，下载记录已记入审计日志', 'ok');
  });

  /* ---------------- 上级端：在线查看下属 360 报告 ----------------
     「下属报告」列表页已删除；报告统一从「下属测评结果」的报告状态列进入在线查看 */
  A.route('sub-report', {
    render: function (p) {
      var uid = p.subject || 'u2';
      var cv = A.canView(p.cid || null, uid, 'up');
      if (!cv.ok) {
        return A.crumb([[A.hasRole('hr') ? '部门/团队结果' : '下属测评结果', 'team-result'], ['无访问权限', null]]) +
          A.alert('err', '<b>无法查看该报告：</b>' + esc(cv.why) + '。请等待授权后再查看。');
      }
      var sc = DB.SCORES[uid] || DB.SCORES.u2;
      var back = A.hasRole('hr') ? 'team-result' : 'team-result';
      return A.crumb([[A.hasRole('hr') ? '部门/团队结果' : '下属测评结果', back], [A.uname(uid) + ' · 360报告', null]]) +
        '<div style="margin-bottom:12px">' + btn('返回', 'go', back) + ' ' +
        btn('下载 PDF', 'dlSubReport', uid, 'primary') + '</div>' +
        global.ReportView(A.user(uid), sc, 'up');
    }
  });
  /* 参数：uid 或 uid|期次id（往期报告按该期快照渲染） */
  A.on('openSubReport', function (arg) {
    var parts = String(arg || '').split('|'), uid = parts[0], cid = parts[1] || null;
    var c = (cid && global.Hist) ? global.Hist.cycle(cid) : null;
    var cv = A.canView(cid, uid, 'up');
    if (!cv.ok) { A.toast('无法查看：' + cv.why, 'err'); return; }
    A.logAudit('查看报告', A.uname(uid) + ' 360报告' + (c ? '（' + c.short + '年）' : ''), true);
    /* 新开网页展示报告，不覆盖原页面；浏览器拦截弹窗时降级为页内打开 */
    if (global.openReportWindow && global.openReportWindow(uid, 'up', cid)) {
      A.toast('报告已在新窗口打开', 'ok');
      return;
    }
    A.go('sub-report', { subject: uid, cid: cid });
  });
  A.on('dlSubReport', function (arg) {
    var parts = String(arg || '').split('|'), uid = parts[0], cid = parts[1] || null;
    var c = (cid && global.Hist) ? global.Hist.cycle(cid) : null;
    var cv = A.canView(cid, uid, 'up');
    if (!cv.ok) { A.toast('无法下载：' + cv.why, 'err'); return; }
    var who = global.downloaderText ? global.downloaderText() : A.ident().name;
    A.logAudit('导出个人报告', A.uname(uid) + ' 360报告' + (c ? '（' + c.short + '年）' : '') + ' · PDF · 下载者 ' + who, true);
    A.toast('已生成 PDF 文件，下载记录已记入审计日志', 'ok');
  });
})(window);
