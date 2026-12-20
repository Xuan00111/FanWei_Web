/* ============================================================
   报告管理（M11）
   ------------------------------------------------------------
   · 报告管理按测评项目查看与管理（顶部切换项目）
   · 指定的评价人全部作答完成后系统自动计分并输出报告；HR 也可手动点「生成报告」
   · 报告是否授权、授权给谁在「项目总览 → 报告授权设置」中配置（授权对象 + 授权方式）
   · 授权方式（手动 / 按时间节点自动）与授权对象（本人 / 若干层上级 / 指定人员）在「报告授权设置」中配置
   · 获得授权即同时可查看、可下载完整报告（PDF / Word），无需另行开通下载权限
   · HR 可在授权前手动编辑——无论是得分还是内容
   · 往期项目的报告默认已授权查阅；HR 可在「往期报告查阅授权」中按项目撤回 / 恢复授权
   · 报告状态只有「已生成 / 待生成」两种：
     - 待生成：可「查看进度」（哪些受邀评价者尚未完成评价）；HR 认为当前人数已足够时，
       可在操作列点「生成报告」（部分受邀者催办后仍不评价时使用）
     - 已生成：若报告生成后又有受邀者补充了评价，操作列出现「更新报告」，
       把最新评价数据并入报告（报告版本 +1）
   · 授权状态只有「已授权 / 待授权」两种，测评管理员可在列表「授权状态」列直接点击切换：
     - 已授权：授权对象可查看、下载完整报告
     - 待授权：授权对象均看不到报告（分数、雷达图、团队均值均不展示）
   · 报告为「待生成」时不可授权（尚无报告可授权）
   · 操作列另有「取消自动授权」：对某人取消自动授权后，
     系统不会自动授权给该受测者及其上级，需由 HR 手动授权
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App, DB = global.DB, S = A.S;
  var esc = A.esc, btn = A.btn, link = A.link, tag = A.tag, table = A.table, CH = A.CH;

  /* 当前选中的测评项目（报告管理按项目切换） */
  function curPid() { return S.repPid || DB.PROJECT.id; }
  function projOf(pid) {
    var ps = S.projects || [];
    for (var i = 0; i < ps.length; i++) if (ps[i].id === pid) return ps[i];
    return { id: pid, name: DB.PROJECT.name, status: DB.PROJECT.status, scoreRule: DB.PROJECT.scoreRule,
      autoSendSelf: DB.PROJECT.autoSendSelf, autoSendUp: DB.PROJECT.autoSendUp, reportOpen: DB.PROJECT.reportOpen,
      auth: DB.PROJECT.auth };
  }
  /* 灵活授权表单助手（与「新建项目向导」共用同一套实现） */
  var UI = A.authUi || {};
  function authFormHtml(prefix, pol, opt) {
    opt = opt || {};
    pol = A.normAuth(pol);
    var upHtml = UI.authUpHtml ? UI.authUpHtml(prefix, pol)
      : '<div class="hint">上级层级勾选组件未加载</div>';
    return '<div class="form-row"><label>授权对象</label><div class="ctl">' +
      '<div class="hint" style="margin-bottom:10px;padding:8px 10px;background:#f2f7fd;border:1px solid #d6e6f7;border-radius:6px;color:#1f4e79">' +
      '<b>权限口径：</b>凡<b>获得授权</b>的对象，<b>默认同时可查看、可下载完整报告</b>（PDF / Word），无需另行开通下载权限。</div>' +
      '<div style="margin-bottom:8px"><label class="inline" style="font-weight:normal">' +
      '<input type="checkbox" id="' + prefix + '-auth-self" ' + (pol.self ? 'checked' : '') + '> <b>① 被评价者本人</b></label></div>' +
      '<div style="margin-bottom:8px"><b>② 被评价者的上级</b>　<span style="font-size:12.5px;color:#7b8794">可勾选任意层级（不勾选＝不授权上级）；勾选的若干层<b>一次性全部授权</b>，无需逐层单独操作</span>' +
      '<div style="margin-top:6px">' + upHtml + '</div></div>' +
      '<div><b>③ 指定人员</b>（如 CHO、CEO、HRBP）　<span style="font-size:12.5px;color:#7b8794">与本人 / 上级互不排斥，可叠加；通过组织架构或模糊搜索检索</span>' +
      '<div style="margin-top:6px">' + (UI.authExtraHtml ? UI.authExtraHtml(prefix, pol.extra) : '') + '</div></div>' +
      '</div></div>' +
      '<div class="form-row"><label>授权方式</label><div class="ctl">' +
      '<label class="inline" style="display:block;margin-bottom:6px"><input type="radio" name="' + prefix + '-auth-mode" value="manual"' + (pol.mode === 'manual' ? ' checked' : '') + '> ' +
      '<b>手动授权</b>：由 HR 在「报告管理」逐人 / 批量点击「授权」</label>' +
      '<label class="inline" style="display:block;margin-bottom:6px"><input type="radio" name="' + prefix + '-auth-mode" value="auto"' + (pol.mode === 'auto' ? ' checked' : '') + '> ' +
      '<b>按时间节点自动授权</b>：到达设定时间后，系统自动把已生成的报告授权给上述对象' +
      '<input type="datetime-local" id="' + prefix + '-auth-at" value="' + esc(pol.autoAt) + '" style="margin-left:8px;width:210px"></label>' +
      '<div class="hint">留空时间表示「报告生成后立即自动授权」。已取消自动授权的人员不会被自动授权。</div></div></div>' +
      (opt.extraHtml || '');
  }
  /* 授权方式的中文描述 */
  function howText(pol) {
    pol = A.normAuth(pol);
    return pol.mode === 'auto'
      ? (pol.autoAt ? '到点自动授权（' + pol.autoAt.replace('T', ' ') + '）' : '生成后立即自动授权')
      : '手动授权（HR 点击）';
  }
  function roleLabel(role, level) {
    if (role === 'self') return '本人';
    if (role === 'extra') return '指定人员';
    return level > 1 ? '上级（第 ' + level + ' 层）' : '直接上级';
  }
  /* 取某项目下某被评价者的报告 */
  function repOf(pid, subject) {
    for (var i = 0; i < S.reports.length; i++) {
      if (S.reports[i].subject === subject && (!S.reports[i].pid || S.reports[i].pid === pid)) return S.reports[i];
    }
    return null;
  }
  /* 兼容旧调用：默认取当前项目 */
  function rep(subject) { return repOf(curPid(), subject); }
  function reportsOf(pid) {
    return S.reports.filter(function (r) { return !r.pid || r.pid === pid; });
  }
  global.Rep = { curPid: curPid, projOf: projOf, of: repOf, rep: rep, list: reportsOf };

  /* 取该被评价者的计分对象；演示数据不足时以 u2 为模板复制一份，保证编辑互不影响 */
  function scFor(uid) {
    if (DB.SCORES[uid]) return DB.SCORES[uid];
    DB.SCORES[uid] = JSON.parse(JSON.stringify(DB.SCORES.u2));
    return DB.SCORES[uid];
  }
  var ST_TAG = { '待生成': 'gray', '已生成': 'ok' };
  var ROLE_TAG = { up: '上级', peer: '平级', down: '下属', self: '自评' };

  /* 报告是否已生成（报告状态只有「已生成 / 待生成」两种） */
  function isIssued(r) {
    return !!r && r.status === '已生成';
  }
  /* 报告生成时间：优先取生成时记录的时间 */
  function issuedAtOf(r) {
    if (r.issuedAt) return r.issuedAt;
    return (r.updated && r.updated !== '-') ? r.updated : '2026-12-11 10:30';
  }
  /* 受邀评价人清单：优先取项目数据；缺失时按确定性规则补齐，保证每份报告都能查看进度 */
  function ratersOf(sid) {
    if (DB.RATER_PROGRESS[sid]) return DB.RATER_PROGRESS[sid];
    var u = A.user(sid), list = [], seen = {};
    function h(str) { var x = 0; for (var i = 0; i < str.length; i++) x = (x * 131 + str.charCodeAt(i)) % 1000003; return x; }
    function push(uid, g) {
      if (!uid || seen[uid + g]) return;
      seen[uid + g] = 1;
      var k = h(uid + sid + g) % 10;
      var st = k < 5 ? '已完成' : (k < 7 ? '进行中' : '未开始');
      list.push({
        uid: uid, roleKey: g, status: st,
        answered: st === '已完成' ? 999 : (st === '进行中' ? 6 + (k * 5) % 30 : 0),
        lastSave: st === '已完成' ? '2026-12-0' + (3 + k % 6) + ' 1' + (k % 9) + ':20'
          : (st === '进行中' ? '2026-12-11 0' + (8 + k % 2) + ':30' : '')
      });
    }
    var dept = u.org.indexOf('工厂') >= 0 ? u.org.split('工厂')[0] + '工厂' : u.org;
    DB.USERS.filter(function (x) {
      return x.status === '在职' && x.id !== sid && x.org === dept && (x.level === '主管' || x.level === '经理');
    }).slice(0, 1).forEach(function (x) { push(x.id, 'up'); });
    DB.USERS.filter(function (x) {
      return x.status === '在职' && x.id !== sid && x.org === u.org && x.level === u.level;
    }).slice(0, 3).forEach(function (x) { push(x.id, 'peer'); });
    push(sid, 'self');
    DB.RATER_PROGRESS[sid] = list;
    return list;
  }
  /* 报告生成后补充完成评价的评价人（演示：按确定性规则生成，最多 2 人） */
  function lateMap(r) {
    if (!S.repLate) S.repLate = {};
    var k = (r.pid || DB.PROJECT.id) + '|' + r.subject;
    if (!S.repLate[k]) {
      var m = {}, n = 0;
      if (isIssued(r)) {
        ratersOf(r.subject).forEach(function (x, j) {
          if (x.status !== '已完成' || n >= 2) return;
          if ((j + r.subject.charCodeAt(r.subject.length - 1)) % 3 !== 0) return;
          n++;
          m[x.uid + '|' + x.roleKey] = '2026-12-11 1' + (4 + n) + ':30';
        });
      }
      S.repLate[k] = m;
    }
    return S.repLate[k];
  }
  function lateRaters(r) {
    var m = lateMap(r);
    return ratersOf(r.subject).filter(function (x) { return !!m[x.uid + '|' + x.roleKey]; });
  }
  function lateTime(r, x) { return lateMap(r)[x.uid + '|' + x.roleKey] || ''; }
  function lateKey(r) { return (r.pid || DB.PROJECT.id) + '|' + r.subject; }
  function nowLabel() { return '2026-12-11 ' + A.nowTime().slice(0, 5); }

  function ruleText(w) {
    if (!w) return '';
    return '上级 ' + (w.up || 0) + '% ｜ 自评 ' + (w.self || 0) + '% ｜ 平级评价 ' + (w.peer || 0) + '% ｜ 下属 ' + (w.down || 0) + '%';
  }

  /* ---------------- 报告列表（HR，按测评项目） ---------------- */
  A.route('report-list', {
    render: function () {
      var pid = curPid();
      var pr = projOf(pid);
      var f = S.repFilter || 'all';
      var kw = (S.repKw || '').trim();
      var all = reportsOf(pid);
      var archived = pr.status === '已归档';
      var issuedCnt = all.filter(isIssued).length;
      var unissuedCnt = all.length - issuedCnt;
      var lateCnt = archived ? 0 : all.filter(function (r) { return isIssued(r) && lateRaters(r).length; }).length;
      var list = all.filter(function (r) {
        if (f === '已生成' && !isIssued(r)) return false;
        if (f === '待生成' && isIssued(r)) return false;
        if (kw) {
          var u = A.user(r.subject);
          var hay = u.name + ' ' + u.org + ' ' + u.pos + ' ' + u.no;
          if (hay.toLowerCase().indexOf(kw.toLowerCase()) < 0) return false;
        }
        return true;
      });
      var waitSend = all.filter(function (r) { return isIssued(r) && r.send !== '已授权'; }).length;
      var projPol = A.authPolicyOf(pid);
      var autoOn = projPol.mode === 'auto' || !!(pr.autoSendSelf || pr.autoSendUp);
      var offCnt = all.filter(function (r) { return r.autoOff; }).length;
      var dueCnt = all.filter(function (r) { return isIssued(r) && r.send !== '已授权' && !r.autoOff && A.authDue(pid, r.subject); }).length;

      var h = A.pageHead('报告管理', '报告状态仅「已生成 / 待生成」两种 · 授权状态仅「已授权 / 待授权」两种，可在列表中直接点击切换 · 授权对象（本人 / 若干层上级 / 指定人员）与授权方式（手动 / 按时间节点自动）均可逐份灵活配置',
        btn('报告模板与AI提示词', 'go', 'report-tpl') +
        btn('报告授权设置', 'openSendSetting', pid) +
        btn('批量生成', 'batchGen', null, 'primary'));

      /* 子页签：报告列表 / 计分核对（计分结果已降级为报告管理内的子页签，不再占一级菜单） */
      h += A.repTabs ? A.repTabs('list') : '';

      /* 项目切换 + 项目级配置摘要 */
      h += '<div class="card"><h3>测评项目<span class="more">' +
        tag(pr.status, pr.status === '已归档' ? 'gray' : 'info') + '</span></h3>' +
        '<div class="form-row"><label>切换项目</label><div class="ctl"><select data-change="repProj">' +
        (S.projects || []).map(function (p) {
          return '<option value="' + p.id + '"' + (p.id === pid ? ' selected' : '') + '>' + esc(p.name) + '（' + esc(p.status) + '）</option>';
        }).join('') + '</select> ' +
        '<span style="font-size:12.5px;color:#7b8794">报告按项目独立管理，切换项目后列表、统计与操作均只针对该项目</span></div></div>' +
        A.kv([
          ['报告总数', all.length + ' 份（已生成 ' + issuedCnt + ' 份 · 待生成 ' + unissuedCnt + ' 份 · 待授权 ' + waitSend + ' 份）'],
          ['计分规则（总分权重）', ruleText(pr.scoreRule) + '　' + link('调整', 'openScoreRule', pid)],
          ['项目级授权对象', esc(A.authText(projPol)) + '　<span style="color:#7b8794">（单份报告可单独覆盖）</span>'],
          ['项目级授权方式', esc(howText(projPol)) + (projPol.mode === 'auto' && projPol.autoAt
            ? (dueCnt ? '　' + tag('已到点 ' + dueCnt + ' 份待授权', 'warn') : '　' + tag('暂无到点报告', 'gray'))
            : '') +
            '　报告开放：' + esc(A.authOpenText(projPol)) + '　' + link('修改', 'openSendSetting', pid)],
          ['权限口径', '<b>获得授权即同时可查看、可下载完整报告</b>（PDF / Word），无需另行开通下载权限'],
          ['已取消自动授权', offCnt + ' 人' + (offCnt ? '（系统不会自动授权给这些人）' : '')]
        ]) + '</div>';

      /* 状态统计（点击筛选）：报告状态仅「已生成 / 待生成」两种 */
      h += '<div class="grid g4" style="margin-bottom:14px">' +
        '<div class="stat" style="cursor:pointer" data-act="repFilter" data-arg="已生成">' +
        '<div class="v" style="color:#2e8b57">' + issuedCnt + '</div><div class="l">已生成</div></div>' +
        '<div class="stat" style="cursor:pointer" data-act="repFilter" data-arg="待生成">' +
        '<div class="v" style="color:#c0392b">' + unissuedCnt + '</div><div class="l">待生成</div></div>' +
        '<div class="stat"><div class="v" style="color:#1f4e79">' + waitSend + '</div><div class="l">待授权</div></div>' +
        '<div class="stat"><div class="v" style="color:#f0a500">' + lateCnt + '</div><div class="l">有补充评价待更新</div></div>' +
        '</div>';

      h += '<div class="toolbar"><div class="seg">' +
        [['all', '全部'], ['已生成', '已生成'], ['待生成', '待生成']].map(function (x) {
          return '<button class="' + (f === x[0] ? 'on' : '') + '" data-act="repFilter" data-arg="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div>' +
        '<input type="text" placeholder="搜索姓名 / 部门 / 岗位 / 工号" value="' + esc(kw) + '" data-input="repKw" style="width:230px;margin-left:10px">' +
        '<div class="sp"></div>' +
        btn('执行到点自动授权' + (dueCnt ? '（' + dueCnt + '）' : ''), 'runAutoNow', pid) +
        btn('授权全部待授权（' + waitSend + '）', 'batchPub', null, 'primary') + btn('导出汇总', 'exportRepSum') + '</div>';

      h += '<div class="card">' + table([
        { label: '被评价者' }, { label: '部门' }, { label: '岗位' }, { label: '报告状态' },
        { label: '评价进度' }, { label: '授权对象与方式' }, { label: '授权状态' }, { label: '更新时间' }, { label: '操作', act: 1 }
      ], list.map(function (r) {
        var u = A.user(r.subject);
        var sent = r.send === '已授权';
        var issued = isIssued(r);
        var raters = ratersOf(r.subject);
        var dn = raters.filter(function (x) { return x.status === '已完成'; }).length;
        var late = (!archived && issued) ? lateRaters(r) : [];
        var pol = A.authOf(pid, r.subject);
        var own = !!r.auth;

        /* 报告状态：只有「已生成 / 待生成」两种 */
        var st = issued
          ? tag('已生成', 'ok') + (r.rev > 1 ? ' <span class="tag info">第 ' + r.rev + ' 版</span>' : '')
          : tag('待生成', 'gray');
        if (!issued) {
          st += '<div style="font-size:12px;color:#7b8794;margin-top:4px">' +
            (r.err ? '上次生成失败：' + esc(r.err) + '　' + link('查看原因', 'failReason', r.subject)
              : '评价人全部作答完成后系统自动计分并输出报告；HR 也可手动点「生成报告」') + '</div>';
        } else {
          st += '<div style="font-size:12px;color:#7b8794;margin-top:4px">生成于 ' + esc(issuedAtOf(r)) + '</div>';
        }

        /* 授权状态：只有「已授权 / 待授权」两种，测评管理员可直接点击切换 */
        var grantCell;
        if (!issued) {
          grantCell = tag('待授权', 'gray') +
            '<div style="font-size:12px;color:#7b8794;margin-top:4px">报告生成后可授权</div>';
        } else {
          grantCell = '<button class="tag sw ' + (sent ? 'ok' : 'warn') + '" data-act="toggleGrant" data-arg="' +
            esc(r.subject) + '" title="点击切换授权状态">' + (sent ? '已授权' : '待授权') + '</button>' +
            '<div style="font-size:12px;color:#7b8794;margin-top:4px">' +
            (sent ? esc(A.authText(pol)) + ' 可查看、下载' : '授权范围内的人不可见') + '</div>';
        }

        /* 评价进度：已完成 / 受邀人数；待生成时可点开看具体谁未完成 */
        var prog = '<div style="min-width:130px">' +
          '<div style="font-size:12.5px;color:#52606d;margin-bottom:3px">已完成 <b>' + dn + '</b> / ' + raters.length + ' 人</div>' +
          A.progress(raters.length ? Math.round(dn / raters.length * 100) : 0, dn === raters.length ? 'ok' : (dn ? 'warn' : 'err')) +
          (late.length ? '<div style="margin-top:4px">' + tag('生成后补充 ' + late.length + ' 人', 'warn') + '</div>' : '') +
          '</div>';

        /* 授权对象与方式：本人 / 若干层上级 / 指定人员 + 手动 or 按时间节点自动 */
        var targets = A.authTargets(pid, r.subject);
        var autoCell = '<div style="min-width:210px">' +
          '<div style="font-size:12.5px;color:#52606d">' + esc(A.authText(pol)) + '</div>' +
          '<div style="font-size:12px;color:#7b8794;margin-top:3px">' + esc(howText(pol)) + '</div>' +
          '<div style="font-size:12px;color:#7b8794;margin-top:3px">共 ' + targets.length + ' 人可查看、下载　' +
          link('设置', 'repAuthSet', r.subject) + '　' + link('名单', 'repAuthWho', r.subject) + '</div>' +
          (own ? '<div style="margin-top:3px">' + tag('本报告单独设置', 'info') + '</div>' : '') +
          (r.autoOff ? '<div style="margin-top:3px">' + tag('已取消自动授权', 'warn') + '</div>' : '') +
          '</div>';

        /* 操作列：查看进度 / 生成报告 / 更新报告 + 取消自动授权（授权状态在「授权状态」列点击切换） */
        var ops = [];
        if (!issued) {
          ops.push(btn('查看进度', 'repProgress', r.subject, 'sm'));
          if (!archived) ops.push(btn('生成报告', 'genReport', r.subject, 'sm primary'));
        } else {
          ops.push(btn('查看报告', 'viewReport', r.subject, 'sm'));
          if (late.length) ops.push(btn('更新报告', 'updReport', r.subject, 'sm primary'));
        }
        ops.push(btn('授权设置', 'repAuthSet', r.subject, 'sm'));
        if (autoOn && !sent && issued) {
          ops.push(r.autoOff ? btn('恢复自动授权', 'toggleAutoOff', r.subject, 'sm') : btn('取消自动授权', 'toggleAutoOff', r.subject, 'sm'));
        }
        return [link(esc(u.name), 'viewReport', r.subject), esc(u.org), esc(u.pos), st,
          prog, autoCell, grantCell, r.updated,
          '<div style="display:flex;gap:6px;flex-wrap:wrap;min-width:200px">' + ops.join('') + '</div>'];
      })) + '</div>';

      h += grantCardHtml();
      h += A.alert('info', '<div><b>报告状态只有两种：</b><b>已生成</b>与<b>待生成</b>；<b>授权状态也只有两种：</b><b>已授权</b>与<b>待授权</b><br>' +
        '· <b>授权状态可直接点击切换</b>：点击列表「授权状态」列的标签即可在「已授权 / 待授权」之间切换<br>' +
        '· <b>已授权</b>：<b>授权范围内</b>的人（本人 / 若干层上级 / 指定人员）可在自己的界面<b>查看、下载</b>报告；<b>待授权</b>：范围内的人<b>均看不到</b>报告（分数、雷达图、团队均值均不展示）<br>' +
        '· <b>授权对象</b>三类可任意组合：① 被评价者<b>本人</b>；② 本人的<b>上级</b>——选「向上 N 层」或「全部上级链」时，<b>若干层直接上级一次性全部授权</b>，无需逐层操作；③ <b>指定人员</b>（如 CHO、CEO、HRBP），通过<b>组织架构</b>或<b>模糊搜索</b>检索后勾选<br>' +
        '· <b>授权方式</b>两种：<b>手动授权</b>（HR 逐人 / 批量点击）与<b>按时间节点自动授权</b>（到达设定时间后系统自动授权；留空时间＝报告生成后立即自动授权）；报告何时开放即由授权方式决定<br>' +
        '· <b>权限口径</b>：凡<b>获得授权</b>的对象，<b>默认同时可查看、可下载完整报告</b>（PDF / Word），无需另行开通下载权限<br>' +
        '· <b>逐份灵活配置</b>：点行内「授权设置」可对<b>单份报告</b>单独指定授权对象与授权方式（报告级覆盖项目级）；点「名单」可查看该报告实际被授权的人员清单<br>' +
        '· <b>待生成</b>：指定的评价人<b>全部作答完成后系统自动计分并输出报告</b>；点「查看进度」可看到<b>具体哪些受邀评价者尚未完成评价</b>，并可单独催办；' +
        '若 HR 认为<b>当前已完成人数已足够</b>（部分受邀者催办后仍不评价），可直接点<b>「生成报告」</b>，系统同样自动计分并输出报告，未完成者不计入本次报告；报告为「待生成」时不可授权<br>' +
        '· <b>已生成</b>：若报告生成后又有受邀者<b>补充了评价</b>，操作列出现<b>「更新报告」</b>，点击后把最新评价数据并入报告（报告版本 +1）<br>' +
        '· <b>项目级默认</b>在「报告授权设置」中配置；此处可对<b>个别人取消自动授权</b>——取消后系统<b>不会</b>自动授权该报告，需由 HR 手动切换为「已授权」<br>' +
        '· 点击姓名可查看报告，并在授权前<b>手动编辑得分与内容</b></div>');
      return h;
    }
  });
  /* ---------------- 往期报告查阅授权 ----------------
     往期项目在归档当年已完成授权，默认授权本人与上级查阅；HR 可按项目撤回 / 恢复授权 */
  function pastCycles() {
    var H = global.Hist;
    if (!H || !H.CYCLES) return [];
    return H.CYCLES.filter(function (c) { return c.id !== DB.PROJECT.id; });
  }
  function grantStat(cid) {
    var H = global.Hist;
    var ps = (H && H.participants) ? H.participants(cid) : [];
    var on = ps.filter(function (u) { return !!A.grantOf(cid, u.id); }).length;
    return { total: ps.length, on: on, off: ps.length - on };
  }
  function grantCardHtml() {
    var cs = pastCycles();
    if (!cs.length) return '';
    return '<div class="card"><h3>往期报告查阅授权<span class="more">默认已授权（归档当年已完成授权）· HR 可按项目撤回 / 恢复</span></h3>' +
      table([{ label: '测评项目' }, { label: '测评时间' }, { label: '参评人数', num: 1 },
        { label: '已授权查阅', num: 1 }, { label: '已撤回', num: 1 }, { label: '操作', act: 1 }],
        cs.map(function (c) {
          var g = grantStat(c.id);
          return [esc(c.short + ' 年 · ' + c.name), esc(c.period), g.total,
            '<b style="color:#2e8b57">' + g.on + '</b>',
            g.off ? '<b style="color:#c0392b">' + g.off + '</b>' : '<span style="color:#c3cbd5">0</span>',
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              btn('全部授权', 'grantCycle', c.id, 'sm') +
              btn('全部撤回', 'revokeCycle', c.id, 'sm danger') + '</div>'];
        })) +
      A.alert('info', '· <b>已授权</b>：受测者本人与其上级可查看该期报告与测评信息<br>' +
        '· <b>撤回授权</b>后，该期报告对受测者与上级不可见（列表中显示「待授权」，分数与图表均不展示），直至 HR 重新授权<br>' +
        '· 当期项目不走此授权表，由报告管理中的「授权」动作直接控制可见性') + '</div>';
  }
  A.on('grantCycle', function (cid) {
    var H = global.Hist;
    if (!H || !H.participants) return;
    var ps = H.participants(cid), n = 0;
    ps.forEach(function (u) { if (A.grant(cid, u.id, A.ident().name)) n++; });
    A.logAudit('授权往期报告查阅', (H.cycle(cid) || {}).name + ' · ' + n + ' 人', true);
    A.toast(n ? '已授权 ' + n + ' 人查阅该期报告' : '该期报告已全部授权', 'ok');
    A.render();
  });
  A.on('revokeCycle', function (cid) {
    var H = global.Hist;
    if (!H || !H.participants) return;
    var cy = H.cycle(cid) || {};
    A.confirm('撤回往期报告查阅授权 · ' + esc(cy.name || cid),
      '撤回后，该期报告对<b>受测者本人与其上级</b>不可见：报告目录显示「待授权」，' +
      '「下属测评结果」与「历史数据对比」中该期的分数、雷达图与团队均值均不展示。<br><br>可随时重新授权。',
      '确认撤回', function () {
        var ps = H.participants(cid), n = 0;
        ps.forEach(function (u) { if (A.revoke(cid, u.id)) n++; });
        A.logAudit('撤回往期报告查阅授权', cy.name + ' · ' + n + ' 人', true);
        A.toast('已撤回 ' + n + ' 人的查阅授权', 'warn');
        A.render();
      });
  });

  /* 待生成：查看进度 —— 具体哪些受邀评价者尚未完成评价 */
  A.on('repProgress', function (sid) {
    var r = rep(sid), u = A.user(sid);
    var raters = ratersOf(sid);
    var total = A.qTotal();
    var dn = raters.filter(function (x) { return x.status === '已完成'; }).length;
    var undone = raters.filter(function (x) { return x.status !== '已完成'; });
    var body = A.alert('info', '<b>' + esc(u.name) + '</b>（' + esc(u.org + ' · ' + u.pos) + '）的报告<b>尚未生成</b>。<br>' +
      '受邀评价人共 <b>' + raters.length + '</b> 人，已完成 <b>' + dn + '</b> 人，<b>未完成 ' + undone.length + ' 人</b>（下方标红）。') +
      table([{ label: '评价人' }, { label: '部门' }, { label: '评价角色' }, { label: '是否完成' },
        { label: '已答', num: 1 }, { label: '最后保存' }, { label: '已催办', num: 1 }, { label: '操作', act: 1 }],
        raters.map(function (x) {
          var ru = A.user(x.uid);
          var ans = x.status === '已完成' ? total : Math.min(total, x.answered || 0);
          return [esc(ru.name) + (x.uid === sid ? ' <span class="tag gray">本人</span>' : ''), esc(ru.org),
            tag(ROLE_TAG[x.roleKey], x.roleKey === 'self' ? 'info' : 'gray'),
            x.status === '已完成' ? tag('已完成', 'ok') : (x.status === '进行中' ? tag('进行中', 'warn') : tag('未开始', 'err')),
            ans + ' / ' + total, x.lastSave || '-', (x.sent || 0) + ' 次',
            x.status === '已完成' ? '<span class="tag gray">无需催办</span>'
              : btn('催办', 'urgeRater', sid + '|' + x.uid + '|' + x.roleKey, 'sm')];
        })) +
      A.alert('warn', '若 HR 认为<b>当前已完成的 ' + dn + ' 人已足够</b>生成报告（部分受邀者催办后仍不评价），' +
        '可关闭本窗口后点击该行的<b>「生成报告」</b>；未完成的评价人本次不计入报告，' +
        '其后续补充的评价可在报告生成后通过<b>「更新报告」</b>并入。');
    A.modal('报告生成进度 · ' + esc(u.name), body,
      btn('关闭', 'closeModal') +
      (undone.length ? btn('催办全部未完成（' + undone.length + '）', 'urgeSubject', sid) : '') +
      btn('生成报告', 'genReport', sid, 'primary'), 'wide');
  });

  /* 待生成：生成报告（HR 确认当前已完成人数足够） */
  A.on('genReport', function (sid) {
    var r = rep(sid), u = A.user(sid);
    if (!r) return;
    var raters = ratersOf(sid);
    var dn = raters.filter(function (x) { return x.status === '已完成'; }).length;
    var undone = raters.filter(function (x) { return x.status !== '已完成'; });
    A.confirm('生成报告 · ' + esc(u.name),
      '将基于<b>当前已完成的 ' + dn + ' / ' + raters.length + '</b> 位评价人的数据生成报告。' +
      (undone.length ? '<br><br>仍有 <b>' + undone.length + '</b> 位受邀评价者未完成（' +
        undone.slice(0, 5).map(function (x) { return esc(A.uname(x.uid)) + '（' + ROLE_TAG[x.roleKey] + '）'; }).join('、') +
        (undone.length > 5 ? ' 等' : '') + '），<b>本次不计入报告</b>；其后续补充的评价可在报告生成后通过「更新报告」并入。' : '') +
      '<br><br>生成后报告状态变为<b>已生成</b>；授权状态仍为「待授权」，需由 HR 在列表中点击切换为「已授权」后，受测者与其上级才能查看、下载。',
      '确认生成报告', function () {
        r.status = '已生成'; r.err = '';
        r.issuedAt = nowLabel(); r.updated = nowLabel();
        r.rev = 1;
        S.repLate = S.repLate || {};
        S.repLate[lateKey(r)] = {};
        A.logAudit('生成报告', A.uname(sid) + ' · 基于 ' + dn + '/' + raters.length + ' 位评价人', true);
        A.toast(A.uname(sid) + ' 的报告已生成（基于 ' + dn + ' 位评价人）', 'ok');
        A.render();
      });
  });

  /* 已生成：有受邀者补充评价 → 更新报告，把最新评价数据并入
     若该报告已授权给受测者及其上级，更新后自动向二者推送「报告已更新」提醒 */
  A.on('updReport', function (sid) {
    var r = rep(sid), u = A.user(sid);
    if (!r) return;
    var late = lateRaters(r);
    if (!late.length) { A.toast('该报告暂无需要并入的补充评价', 'ok'); return; }
    var sent = r.send === '已授权';
    var upId = A.mgrOf ? A.mgrOf(sid) : null;
    var upName = upId ? A.uname(upId) : '';
    A.confirm('更新报告 · ' + esc(u.name),
      '报告生成（' + esc(issuedAtOf(r)) + '）后，有 <b>' + late.length + '</b> 位受邀评价者补充了评价：<br><br>' +
      late.map(function (x) {
        return '· ' + esc(A.uname(x.uid)) + '（' + ROLE_TAG[x.roleKey] + '）　提交于 ' + esc(lateTime(r, x));
      }).join('<br>') +
      '<br><br>点击确认后，系统将<b>重新计分并把这些最新评价数据并入报告</b>，报告版本升为<b>第 ' + ((r.rev || 1) + 1) + ' 版</b>。' +
      (sent
        ? '<br><br>该报告<b>已授权</b>：更新后系统会自动向 <b>' + esc(u.name) + '</b> 本人' +
          (upId ? ' 与其直接上级 <b>' + esc(upName) + '</b>' : '（该员工无直接上级，仅通知本人）') +
          ' 推送「报告已更新」提醒，二者随即可查看、下载<b>最新版本</b>的报告。'
        : '<br><br>该报告<b>尚未授权</b>：本次不推送提醒；待 HR 授权后，受测者与上级看到的就是最新版本。'),
      '确认更新报告', function () {
        r.rev = (r.rev || 1) + 1;
        r.issuedAt = nowLabel(); r.updated = nowLabel();
        S.repLate = S.repLate || {};
        S.repLate[lateKey(r)] = {};
        A.logAudit('更新报告', A.uname(sid) + ' · 并入 ' + late.length + ' 位评价人的补充评价 · 第 ' + r.rev + ' 版', true);
        var rec = A.pushRepUpdate ? A.pushRepUpdate(r.pid || DB.PROJECT.id, sid, r.rev, late.length) : null;
        if (rec) {
          var targets = [sid].concat(rec.up ? [rec.up] : []);
          S.notifyLogs.unshift({
            t: '12-12 ' + A.nowTime().slice(0, 5), type: 'HR 手动', tpl: '报告已更新通知',
            target: targets.map(function (x) { return A.uname(x); }).join('、'),
            channel: 'OA待办 + 邮件', ok: targets.length, fail: 0
          });
          A.logAudit('推送报告更新提醒', A.uname(sid) + ' · 第 ' + r.rev + ' 版 · 通知 ' + targets.length + ' 人', true);
          A.toast(A.uname(sid) + ' 的报告已更新至第 ' + r.rev + ' 版，已向 ' + targets.length + ' 人推送更新提醒', 'ok');
        } else {
          A.toast(A.uname(sid) + ' 的报告已更新至第 ' + r.rev + ' 版（未授权，暂不推送提醒）', 'ok');
        }
        A.render();
      });
  });

  A.on('repProj', function (pid) { S.repPid = pid; S.repFilter = 'all'; A.render(); });
  /* 报告管理子页签：报告列表 ⇄ 计分核对（计分核对沿用 scoring 路由） */
  A.on('repTab', function (t) { A.go(t === 'scoring' ? 'scoring' : 'report-list'); });
  A.on('repFilter', function (f) { S.repFilter = f; A.render(); });
  A.on('repKw', function (v) {
    S.repKw = v;
    /* 输入时保持光标：仅重绘列表区域不可行，这里整页重绘并恢复焦点 */
    var el = document.querySelector('[data-input="repKw"]');
    var pos = el ? el.selectionStart : null;
    A.render();
    var el2 = document.querySelector('[data-input="repKw"]');
    if (el2) { el2.focus(); try { if (pos != null) el2.setSelectionRange(pos, pos); } catch (e) {} }
  });

  /* 取消 / 恢复某人的自动授权 */
  A.on('toggleAutoOff', function (sid) {
    var r = rep(sid), pr = projOf(curPid());
    var who = A.uname(sid);
    if (!r.autoOff) {
      A.confirm('取消自动授权', '取消后，系统<b>不会</b>自动授权 <b>' + esc(who) + '</b> 的这份报告，' +
        '需由 HR 在本列表中手动点击「授权」。<br>项目「' + esc(pr.name) + '」的授权设置本身不受影响。',
        '确认取消自动授权', function () {
          r.autoOff = true;
          r.updated = '2026-12-11 ' + A.nowTime().slice(0, 5);
          A.logAudit('取消报告自动授权', who, true);
          A.toast('已取消 ' + who + ' 的自动授权，报告将停留在待授权', 'warn');
          A.render();
        });
    } else {
      r.autoOff = false;
      r.updated = '2026-12-11 ' + A.nowTime().slice(0, 5);
      A.logAudit('恢复报告自动授权', who, true);
      A.toast('已恢复 ' + who + ' 的自动授权', 'ok');
      A.render();
    }
  });

  /* ---------------- 单份报告的灵活授权（授权对象 + 授权方式） ---------------- */
  var authDraft = null;   /* { prefix, extra:[] } */
  function draftOf(prefix, pol) {
    authDraft = { prefix: prefix, extra: (pol.extra || []).slice() };
    return authDraft;
  }
  /* 「指定人员」选择器（组织架构 + 模糊搜索）选中项变化时，同步进当前弹窗草稿 */
  ['ra', 'ba'].forEach(function (prefix) {
    if (!UI.authPickBind) return;
    UI.authPickBind(prefix, function (sel) {
      if (!authDraft || authDraft.prefix !== prefix) return;
      authDraft.extra = sel.slice();
    });
  });

  /* 授权对象名单弹窗 */
  A.on('repAuthWho', function (sid) {
    var pid = curPid(), r = rep(sid);
    if (!r) return;
    var pol = A.authOf(pid, sid), ts = A.authTargets(pid, sid);
    A.modal('授权对象名单 · ' + esc(A.uname(sid)),
      A.alert('info', '当前生效配置：<b>' + esc(A.authText(pol)) + '</b>　｜　' + esc(howText(pol)) +
        (r.auth ? '　<span class="tag info">本报告单独设置</span>' : '　<span class="tag gray">沿用项目级设置</span>')) +
      (ts.length
        ? table([{ label: '姓名' }, { label: '部门' }, { label: '岗位' }, { label: '授权身份' }],
          ts.map(function (t) {
            var u = A.user(t.uid);
            return [esc(u.name), esc(u.org), esc(u.pos), tag(roleLabel(t.role, t.level), t.role === 'extra' ? 'info' : (t.role === 'self' ? 'ok' : 'gray'))];
          }))
        : A.alert('warn', '当前配置下<b>没有任何人</b>被授权——授权后也不会有人能看到这份报告。请在「授权设置」中至少勾选本人、上级或指定人员。')) +
      A.alert('info', '· <b>本人</b>：被评价者自己；<b>上级</b>：按组织架构向上取 N 层，授权时<b>一次性全部授权</b>；<b>指定人员</b>：如 CHO、CEO、HRBP，与本人 / 上级互不排斥<br>' +
        '· 报告处于「待授权」时，即使在授权对象范围内也<b>看不到</b>报告；须先切换为「已授权」'),
      btn('关闭', 'closeModal', null, 'primary'), 'wide');
  });

  /* 单份报告授权设置弹窗 */
  A.on('repAuthSet', function (sid) {
    var pid = curPid(), r = rep(sid);
    if (!r) return;
    var pol = A.authOf(pid, sid), projPol = A.authPolicyOf(pid);
    draftOf('ra', pol);
    var body =
      A.alert('info', '对 <b>' + esc(A.uname(sid)) + '</b> 的这份报告单独设置授权对象与授权方式；<b>报告级设置优先于项目级设置</b>。<br>' +
        '项目级默认：' + esc(A.authText(projPol)) + '　｜　' + esc(howText(projPol))) +
      authFormHtml('ra', pol) +
      A.alert('warn', '⚠ 保存后仅影响<b>这一份</b>报告。如需对整个项目统一调整，请使用「报告授权设置」。');
    A.modal('授权设置 · ' + esc(A.uname(sid)),
      body,
      btn('取消', 'closeModal') +
      (r.auth ? btn('恢复为项目级设置', 'repAuthReset', sid) : '') +
      btn('保存本报告设置', 'repAuthSave', sid, 'primary'), 'wide');
  });
  A.on('repAuthSave', function (sid) {
    var pid = curPid(), r = rep(sid);
    if (!r) return;
    var cur = { extra: authDraft && authDraft.prefix === 'ra' ? authDraft.extra : [] };
    var a = UI.readAuth ? UI.readAuth('ra', cur) : A.normAuth(cur);
    r.auth = a;
    r.updated = nowLabel();
    A.closeModal();
    A.logAudit('设置报告授权', A.uname(sid) + ' · ' + A.authText(a) + ' · ' + howText(a), true);
    A.toast('已保存：' + A.authText(a) + '　｜　' + howText(a), 'ok');
    A.render();
  });
  A.on('repAuthReset', function (sid) {
    var r = rep(sid);
    if (!r) return;
    delete r.auth;
    r.updated = nowLabel();
    A.closeModal();
    A.logAudit('恢复项目级授权设置', A.uname(sid), true);
    A.toast('已恢复为项目级授权设置', 'ok');
    A.render();
  });

  /* 立即执行「按时间节点自动授权」 */
  A.on('runAutoNow', function (pid) {
    var p = pid || curPid();
    var n = A.runAutoAuth(p);
    A.logAudit('执行按时间节点自动授权', projOf(p).name + ' · ' + n + ' 份', true);
    A.toast(n ? '已自动授权 ' + n + ' 份到点报告' : '当前没有「已到时间节点且待授权」的报告', n ? 'ok' : 'warn');
    A.render();
  });

  A.on('batchGen', function () {
    var n = reportsOf(curPid()).filter(function (r) { return r.status === '待生成'; }).length;
    A.modal('批量生成报告 · ' + esc(projOf(curPid()).name),
      '<div class="form-row"><label>生成范围</label><div class="ctl">' +
      '<label class="inline"><input type="radio" name="bg" checked> 本项目全部待生成（' + n + '）</label>　' +
      '<label class="inline"><input type="radio" name="bg"> 按部门</label>　' +
      '<label class="inline"><input type="radio" name="bg"> 手动勾选</label></div></div>' +
      '<div class="form-row"><label>报告模板</label><div class="ctl"><select><option>标准个人报告 V1</option><option>精简版（仅总分与建议）</option></select></div></div>' +
      '<div class="form-row"><label>AI 解读</label><div class="ctl"><label class="inline"><input type="checkbox" checked> 生成（生成后<b>无需审核</b>，HR 可在授权前编辑）</label></div></div>' +
      '<div class="form-row"><label>并发数</label><div class="ctl"><input type="number" value="3" style="width:90px"> <span style="font-size:12.5px;color:#7b8794">建议不超过 5，避免触发大模型限流</span></div></div>' +
      A.alert('info', '计分完成后系统会自动触发报告生成；此处为手动补生成入口。生成后按项目设置决定是否自动授权（已取消自动授权的人员除外）。'),
      btn('取消', 'closeModal') + btn('开始生成', 'doBatchGen', null, 'primary'));
  });
  A.on('doBatchGen', function () {
    var n = 0;
    reportsOf(curPid()).forEach(function (r) {
      if (r.status === '待生成') {
        r.status = '已生成'; r.err = ''; r.issuedAt = nowLabel();
        r.updated = nowLabel(); r.rev = r.rev || 1;
        S.repLate = S.repLate || {};
        S.repLate[lateKey(r)] = {};
        n++;
      }
    });
    A.logAudit('批量生成报告', projOf(curPid()).name + ' · ' + n + ' 份', true);
    A.closeModal();
    A.toast(n ? '已生成 ' + n + ' 份报告，授权状态仍为「待授权」' : '本项目没有待生成的报告', n ? 'ok' : 'warn');
    A.render();
  });
  A.on('genOne', function (sid) {
    var r = rep(sid);
    if (!r) return;
    r.status = '已生成'; r.err = '';
    r.issuedAt = nowLabel(); r.updated = nowLabel(); r.rev = r.rev || 1;
    S.repLate = S.repLate || {};
    S.repLate[lateKey(r)] = {};
    A.logAudit('生成报告', A.uname(sid), true);
    A.toast(A.uname(sid) + ' 的报告已生成', 'ok');
    A.render();
  });
  A.on('failReason', function (sid) {
    var r = rep(sid);
    A.modal('上次生成失败原因 · ' + esc(A.uname(sid)),
      A.alert('err', '<b>' + esc(r.err || '大模型接口超时') + '</b>') +
      A.kv([['失败时间', r.updated], ['模型', 'qwen-plus'], ['重试次数', '2 次'], ['影响范围', '仅 AI 发展建议章节，其余章节已正常生成']]) +
      A.alert('info', '该报告当前状态为<b>待生成</b>。处理方式：点击「重试」重新调用；或选择「使用模板文案兜底」，由 HR 手工填写发展建议。'),
      btn('关闭', 'closeModal') + btn('使用模板文案兜底', 'fallbackTpl', sid) + btn('重试', 'genOne', sid, 'primary'));
  });
  A.on('fallbackTpl', function (sid) {
    var r = rep(sid);
    r.status = '已生成'; r.err = '';
    r.issuedAt = nowLabel(); r.updated = nowLabel(); r.rev = r.rev || 1;
    A.logAudit('报告使用模板文案兜底', A.uname(sid), true);
    A.closeModal();
    A.toast('已使用模板文案，请 HR 手工编辑发展建议', 'warn');
    A.go('report-edit', { subject: sid });
  });
  A.on('exportRepSum', function () {
    var who = global.downloaderText ? global.downloaderText() : A.ident().name;
    A.logAudit('导出报告汇总', projOf(curPid()).name + ' · 下载者 ' + who);
    A.toast('已导出 Excel，下载记录已记入审计日志', 'ok');
  });

  /* ---------------- HR 查看个人报告 ---------------- */
  A.route('report-view', {
    render: function (p) {
      var uid = p.subject || 'u2';
      return A.crumb([['报告管理', 'report-list'], [A.uname(uid) + ' · 报告', null]]) +
        '<div style="margin-bottom:12px">' + btn('返回列表', 'go', 'report-list') + ' ' + btn('进入编辑（得分与内容）', 'openEdit', uid, 'primary') + '</div>' +
        global.ReportView(A.user(uid), scFor(uid), 'hr');
    }
  });
  A.on('viewReport', function (sid) {
    A.logAudit('查看报告', A.uname(sid) + ' 360报告', true);
    A.go('report-view', { subject: sid });
  });

  /* ---------------- 报告编辑页（授权前编辑得分与内容） ---------------- */
  A.route('report-edit', {
    render: function (p) {
      var uid = p.subject || 'u2';
      var sc = scFor(uid);
      var subj = A.user(uid);
      var r = rep(uid) || { status: '已生成', send: '待授权' };
      var tab = S.editTab || 'content';
      var sec = S.editSec || 'strength';
      var secs = [
        { k: 'strength', n: '优势解读' }, { k: 'improve', n: '待改进项' }, { k: 'actions', n: '建议行动项' }
      ];
      var val = sec === 'actions'
        ? sc.ai.actions.map(function (a, i) { return (i + 1) + '. ' + a.t + '（责任人：' + a.owner + '，完成时间：' + a.due + '）'; }).join('\n')
        : sc.ai[sec];

      var left = '<div class="card"><h3>报告内容预览<span class="more">' + tag(r.status, ST_TAG[r.status] || 'gray') +
        ' ' + tag(r.send, r.send === '已授权' ? 'ok' : 'warn') + '</span></h3>' +
        '<div class="scroll-y">' +
        '<div style="font-size:13px;color:#7b8794;margin-bottom:8px">二、总体结果（雷达图）· 三、能力项明细 · 四、优势与待发展 · 五、开放题反馈（图表由系统渲染）</div>' +
        table([{ label: '能力项' }, { label: '自评', num: 1 }, { label: '上级', num: 1 }, { label: '平级', num: 1 }, { label: '下属', num: 1 }, { label: '他评均分', num: 1 }],
          sc.items.map(function (it) {
            var f = function (v, bold) { return v == null ? '<span class="tag gray">-</span>' : (bold ? '<b>' + v.toFixed(2) + '</b>' : v.toFixed(2)); };
            return [esc(A.comp(it.code).name), f(it.self, true), f(it.up), f(it.peer), f(it.down), it.other == null ? '-' : '<b>' + it.other.toFixed(2) + '</b>'];
          })) +
        '<div class="ai-block" style="margin-top:12px"><div class="lab">[AI] 优势解读</div>' + esc(sc.ai.strength) + '</div>' +
        '<div class="ai-block"><div class="lab">[AI] 待改进项</div>' + esc(sc.ai.improve) + '</div>' +
        '<div class="ai-block"><div class="lab">[AI] 建议行动项</div>' +
        '<ol style="margin:4px 0 0 18px;padding:0">' + sc.ai.actions.map(function (a) { return '<li>' + esc(a.t) + '</li>'; }).join('') + '</ol></div>' +
        '</div></div>';

      var right;
      if (tab === 'score') {
        right = '<div class="card"><h3>得分编辑</h3>' +
          A.alert('warn', '⚠ 手动修改得分会<b>影响报告结论</b>。修改后系统自动重算他评均分、差异与标记，并保留原始计分值与修改痕迹（记入审计日志）。') +
          '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>能力项</th><th class="num">自评</th><th class="num">上级</th><th class="num">平级</th><th class="num">下属</th></tr></thead><tbody>' +
          sc.items.map(function (it, i) {
            var inp = function (k) {
              return '<input type="number" step="0.1" min="1" max="5" class="sc-in" data-idx="' + i + '" data-key="' + k + '" value="' +
                (it[k] == null ? '' : it[k]) + '" style="width:66px;padding:3px 6px;text-align:right">';
            };
            return '<tr><td>' + esc(A.comp(it.code).name) + '</td><td class="num">' + inp('self') + '</td><td class="num">' + inp('up') +
              '</td><td class="num">' + inp('peer') + '</td><td class="num">' + inp('down') + '</td></tr>';
          }).join('') + '</tbody></table></div>' +
          '<div class="form-row" style="margin-top:12px"><label>修改原因</label><div class="ctl">' +
          '<input type="text" id="sc-reason" placeholder="必填，如：复核后修正录入错误"></div></div>' +
          '<div style="display:flex;gap:8px;justify-content:flex-end">' +
          btn('恢复系统计分', 'restoreScore', uid) + btn('保存得分修改', 'saveScore', uid, 'primary') + '</div></div>';
      } else {
        right = '<div class="card"><h3>内容编辑</h3>' +
          '<div class="form-row"><label>章节</label><div class="ctl"><select data-change="editSec">' +
          secs.map(function (s) { return '<option value="' + s.k + '"' + (s.k === sec ? ' selected' : '') + '>' + s.n + '</option>'; }).join('') +
          '</select></div></div>' +
          '<div class="editor-toolbar"><button data-act="noop"><b>B</b></button><button data-act="noop"><i>I</i></button>' +
          '<button data-act="noop">• 列表</button><button data-act="noop">1. 编号</button><button data-act="noop">插入变量</button></div>' +
          '<div class="editor-area" contenteditable="true" id="edit-area">' + esc(val).replace(/\n/g, '<br>') + '</div>' +
          '<div class="toolbar" style="margin-top:10px">' +
          btn('重新生成本节', 'regenSec', sec, 'sm') + btn('恢复AI原文', 'restoreSec', sec, 'sm') +
          btn('AI 调用日志', 'aiLogs', null, 'sm') + '</div>' +
          A.alert('warn', '⚠ <b>内容提示：</b>检测到 1 处敏感表述——"执行力不足"，建议改为具体行为描述（如"在任务标准说明上不够具体"）。') +
          '<div style="display:flex;gap:8px;justify-content:flex-end">' +
          btn('保存内容修改', 'saveEdit', uid, 'primary') + '</div></div>';
      }

      return A.crumb([['报告管理', 'report-list'], ['报告编辑', null]]) +
        A.pageHead('报告编辑 · ' + esc(subj.name), esc(subj.org) + '·' + esc(subj.pos) + ' ｜ 授权前可编辑得分与内容',
          btn('返回列表', 'go', 'report-list') + btn('查看完整报告', 'viewReport', uid)) +
        '<div class="toolbar"><div class="seg">' +
        [['content', '内容编辑'], ['score', '得分编辑']].map(function (x) {
          return '<button class="' + (tab === x[0] ? 'on' : '') + '" data-act="editTab" data-arg="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div><div class="sp"></div>' +
        (r.send === '已授权'
          ? tag('已授权，不可再编辑', 'gray') + ' ' + btn('切换为待授权', 'toggleGrant', uid, 'sm')
          : btn('切换为已授权', 'toggleGrant', uid, 'primary')) + '</div>' +
        '<div class="split">' + left + right + '</div>';
    }
  });
  A.on('openEdit', function (sid) { A.go('report-edit', { subject: sid }); });
  A.on('editTab', function (t) { S.editTab = t; A.render(); });
  A.on('editSec', function (v) { S.editSec = v; A.render(); });
  A.on('regenSec', function (sec) {
    A.toast('正在重新生成该章节…', 'ok');
    setTimeout(function () {
      var sc = scFor(S.params.subject || 'u2');
      if (sec !== 'actions') sc.ai[sec] = sc.ai[sec] + '（已重新生成，措辞更具体）';
      A.toast('已重新生成，请复核', 'ok');
      A.render();
    }, 900);
  });
  A.on('restoreSec', function (sec) {
    A.toast('已恢复为 AI 原文', 'ok');
    A.render();
  });
  A.on('saveEdit', function (uid) {
    var el = document.getElementById('edit-area');
    var sc = scFor(uid), sec = S.editSec || 'strength';
    if (el && sec !== 'actions') sc.ai[sec] = el.innerText;
    var r = rep(uid);
    if (r) { r.editor = A.ident().name; r.updated = '2026-12-11 ' + A.nowTime().slice(0, 5); }
    A.logAudit('编辑报告内容', A.uname(uid) + ' · ' + sec, true);
    A.toast('内容已保存（编辑痕迹已记录）', 'ok');
    A.render();
  });

  /* 得分编辑：保存并重算他评均分 / 差异 / 标记 */
  function recompute(sc) {
    var g = sc.groups;
    sc.items.forEach(function (it) {
      var w = 0, v = 0;
      if (it.up != null) { w += it.up * g.up; v += g.up; }
      if (it.peer != null) { w += it.peer * g.peer; v += g.peer; }
      if (it.down != null) { w += it.down * g.down; v += g.down; }
      it.other = v ? Math.round(w / v * 100) / 100 : null;
      it.diff = (it.other == null || it.self == null) ? null : Math.round((it.self - it.other) * 100) / 100;
      it.flag = it.other == null ? '样本不足' : (it.diff >= 0.5 ? '盲区' : (it.diff <= -0.5 ? '被低估' : ''));
    });
  }
  A.on('saveScore', function (uid) {
    var reason = (document.getElementById('sc-reason') || {}).value || '';
    if (!reason.trim()) { A.toast('请填写修改原因（必填）', 'err'); return; }
    var sc = scFor(uid);
    if (!sc._orig) sc._orig = JSON.parse(JSON.stringify(sc.items));
    var els = document.querySelectorAll('.sc-in');
    for (var i = 0; i < els.length; i++) {
      var idx = +els[i].getAttribute('data-idx'), key = els[i].getAttribute('data-key');
      var v = els[i].value === '' ? null : Math.min(5, Math.max(1, +els[i].value));
      sc.items[idx][key] = v;
    }
    recompute(sc);
    var r = rep(uid);
    if (r) { r.editor = A.ident().name; r.updated = '2026-12-11 ' + A.nowTime().slice(0, 5); }
    A.logAudit('编辑报告得分', A.uname(uid), true, reason.trim());
    A.toast('得分已保存并重算，修改痕迹已记录', 'ok');
    A.render();
  });
  A.on('restoreScore', function (uid) {
    var sc = scFor(uid);
    if (!sc._orig) { A.toast('当前没有可恢复的修改', 'ok'); return; }
    sc.items = JSON.parse(JSON.stringify(sc._orig));
    recompute(sc);
    A.logAudit('恢复系统计分', A.uname(uid), true);
    A.toast('已恢复为系统计分结果', 'ok');
    A.render();
  });

  /* AI 调用日志抽屉 */
  A.on('aiLogs', function () {
    A.drawer('AI 调用记录',
      DB.AI_LOGS.map(function (l) {
        return '<div style="border:1px solid #e1e7ee;border-radius:6px;padding:12px;margin-bottom:10px">' +
          '<div style="display:flex;align-items:center;gap:8px;font-size:13px">' +
          '<b>' + l.t + '</b><span class="tag gray">' + l.model + '</span><span>耗时 ' + l.cost + '</span>' +
          (l.ok ? tag('成功', 'ok') : tag('失败', 'err')) + '</div>' +
          '<div style="font-size:12.5px;color:#7b8794;margin:6px 0">tokens：in ' + l.tin + ' / out ' + l.tout + '</div>' +
          '<div style="font-size:12.5px;color:#52606d">输入（已脱敏，无姓名工号）：</div>' +
          '<pre class="code">' + esc(l.input) + '</pre>' +
          '<div style="font-size:12.5px;color:#52606d">输出：</div>' +
          '<pre class="code">' + esc(l.output) + '</pre>' +
          (l.ok ? btn('以此版本为准', 'noop', null, 'sm') : '') + '</div>';
      }).join('') +
      A.alert('info', '🔒 <b>脱敏规则：</b>送入大模型的数据不含姓名、工号、手机号等个人标识，仅包含层级、能力项得分与已脱敏的开放题文本。调用记录保留 180 天。'),
      btn('关闭', 'closeModal', null, 'primary'));
  });

  /* ---------------- 报告模板与 AI 提示词 ---------------- */
  A.route('report-tpl', {
    render: function () {
      var secs = ['一、测评说明', '二、总体结果（雷达图）', '三、能力项明细（分组柱状图）', '四、优势与待发展项',
        '五、认知差异分析', '六、开放题反馈', '七、发展建议（AI）', '八、附录（评分标准/样本量）'];
      return A.crumb([['报告管理', 'report-list'], ['报告模板', null]]) +
        A.pageHead('报告模板与 AI 提示词', '标准个人报告 V1',
          btn('返回', 'go', 'report-list') + btn('预览模板', 'noop') + btn('保存', 'saveTplCfg', null, 'primary')) +
        '<div class="two-col">' +
        '<div class="card"><h3>章节配置</h3>' +
        secs.map(function (s) {
          return '<label class="inline" style="display:flex;margin-bottom:6px;font-size:13.5px">' +
            '<input type="checkbox" checked> ' + esc(s) + '</label>';
        }).join('') +
        '<hr class="sep"><div class="form-row"><label>企业标识</label><div class="ctl">' +
        (global.logoHtml ? global.logoHtml(24, false) : '') +
        ' <span style="font-size:12.5px;color:#7b8794">由超级管理员在「系统设置 → 企业标识」统一维护</span></div></div>' +
        '<div class="form-row"><label>主色</label><div class="ctl"><input type="text" value="#1F4E79" class="mono"></div></div>' +
        '<div class="form-row"><label>页眉</label><div class="ctl"><input type="text" value="360度评估报告 · 保密"></div></div>' +
        '<div class="form-row"><label>水印</label><div class="ctl"><input type="text" value="' + esc(global.watermarkText()) + '"></div></div>' +
        '<div class="form-row"><label>下载者水印</label><div class="ctl"><input type="text" value="' +
        esc(global.downloaderText ? global.downloaderText() : '') + '" readonly> ' +
        '<span style="font-size:12.5px;color:#7b8794">导出时自动叠加当前下载者的工号 + 姓名，系统强制</span></div></div>' +
        '<div class="form-row"><label>开放题展示</label><div class="ctl">' +
        '<label class="inline"><input type="radio" name="oq" checked> 按评价人组聚合</label>　' +
        '<label class="inline"><input type="radio" name="oq"> 全部合并</label><br>' +
        '<span style="font-size:12.5px;color:#7b8794">相似回答合并阈值</span> <input type="text" value="0.8" style="width:70px"></div></div></div>' +
        '<div class="card"><h3>AI 提示词模板</h3>' +
        '<div class="form-row"><label>模板</label><div class="ctl"><select><option>发展建议生成</option><option>开放题摘要</option><option>优势解读</option></select></div></div>' +
        '<div class="form-row"><label>系统提示词</label><div class="ctl"><textarea style="min-height:190px" class="mono">你是一名人才发展顾问，基于以下结构化测评数据撰写发展建议。要求：\n1. 不编造数据中不存在的分数或排名\n2. 不评价人格，不使用负面攻击性表述\n3. 所有结论必须能追溯到给定数据\n4. 行动项须具体、可执行、有时间建议\n5. 输出严格 JSON，字段为：优势解读、待改进项、建议行动项[]</textarea></div></div>' +
        '<div class="form-row"><label>用户提示词</label><div class="ctl"><textarea class="mono" style="min-height:80px">{{结构化得分数据JSON}}\n{{开放题文本（已脱敏）}}</textarea></div></div>' +
        '<div class="form-row"><label>模型</label><div class="ctl"><select><option>qwen-plus</option><option>qwen-max</option><option>本地部署模型</option></select>　温度 <input type="text" value="0.3" style="width:70px"></div></div>' +
        A.alert('warn', '⚠ 提示词中<b>不得</b>要求模型输出分数、排名或等级；模型只负责文字解读，数字一律由系统计算。') +
        '<div style="display:flex;gap:8px;justify-content:flex-end">' + btn('测试调用', 'testAI') + btn('保存', 'saveTplCfg', null, 'primary') + '</div></div></div>';
    }
  });
  A.on('saveTplCfg', function () { A.logAudit('修改报告模板与AI提示词', '标准个人报告 V1'); A.toast('配置已保存', 'ok'); });
  A.on('testAI', function () {
    A.modal('测试调用', A.alert('info', '使用样例数据（已脱敏）调用模型，验证输出格式是否符合 JSON 约束。') +
      '<div style="font-size:13px;color:#52606d">输入：</div><pre class="code">' +
      esc((DB.AI_LOGS[0] || {}).input || '') + '</pre>' +
      '<div style="font-size:13px;color:#52606d">输出（耗时 7.8s）：</div>' +
      '<pre class="code">{"优势解读":"……","待改进项":"……","建议行动项":[{"行动":"……","关联能力项":"团队领导","建议周期":"3个月"}]}</pre>' +
      A.alert('ok', '✔ JSON 结构校验通过；✔ 未出现分数/排名类表述；✔ 未出现个人标识。'),
      btn('关闭', 'closeModal', null, 'primary'), 'wide');
  });

  /* ---------------- 授权（手动）与批量授权 ----------------
     「报告授权设置」在「项目总览」；此处负责手动授权动作，并可对批量授权统一指定授权对象与方式 */
  A.on('batchPub', function () {
    var pid = curPid(), pr = projOf(pid);
    var pend = reportsOf(pid).filter(function (r) { return isIssued(r) && r.send !== '已授权'; });
    var off = pend.filter(function (r) { return r.autoOff; });
    var pol = A.authPolicyOf(pid);
    draftOf('ba', pol);
    A.modal('授权全部待授权 · ' + esc(pr.name),
      A.alert('warn', '⚠ 授权后<b>授权范围内</b>的人（本人 / 若干层上级 / 指定人员）将立即可查看、下载报告，且查看行为会记入访问记录。') +
      '<div class="form-row"><label>授权范围</label><div class="ctl">' +
      '<label class="inline"><input type="radio" name="pb" checked> 本项目全部已生成且待授权（' + pend.length + '）</label>　' +
      '<label class="inline"><input type="radio" name="pb"> 按部门</label>　' +
      '<label class="inline"><input type="radio" name="pb"> 手动勾选</label></div></div>' +
      '<div class="form-row"><label>授权配置</label><div class="ctl">' +
      '<label class="inline" style="font-weight:normal"><input type="checkbox" id="ba-apply" checked> ' +
      '同时把下方<b>授权对象与授权方式</b>应用到这批报告（取消勾选则各报告沿用自己现有的配置）</label>' +
      '<div class="hint">项目级默认：' + esc(A.authText(pol)) + '　｜　' + esc(howText(pol)) + '</div></div></div>' +
      authFormHtml('ba', pol) +
      (off.length ? A.alert('info', '其中 <b>' + off.length + '</b> 人已取消自动授权，本次批量授权<b>会一并授权</b>；如需保留，请在列表中单独操作。') : '') +
      A.alert('info', '本操作仅处理当前项目下仍处于「已生成且待授权」的报告；「按时间节点自动授权」由系统到点自动执行，也可用工具栏的「执行到点自动授权」立即触发。'),
      btn('取消', 'closeModal') + btn('确认授权', 'doPublish', null, 'primary'), 'wide');
  });
  A.on('doPublish', function () {
    var pid = curPid(), pr = projOf(pid);
    var pend = reportsOf(pid).filter(function (r) { return isIssued(r) && r.send !== '已授权'; });
    if (!pend.length) { A.toast('本项目没有「已生成且待授权」的报告', 'warn'); return; }
    /* 先把弹窗里的授权配置读出来（确认框会替换掉弹窗） */
    var applyEl = document.getElementById('ba-apply');
    var apply = applyEl ? applyEl.checked : false;
    var a = null;
    if (apply && UI.readAuth) {
      a = UI.readAuth('ba', { extra: authDraft && authDraft.prefix === 'ba' ? authDraft.extra : [] });
    }
    var how = a ? '，并统一按「' + A.authText(a) + '　｜　' + howText(a) + '」配置授权对象与方式' : '（各报告沿用自己现有的授权配置）';
    A.confirm('确认授权', '将把 <b>' + pend.length + '</b> 份报告的授权状态切换为<b>已授权</b>' + how +
      '：授权范围内的人随即可在自己的界面查看、下载报告，并收到通知。', '确认授权', function () {
      pend.forEach(function (r) {
        r.send = '已授权'; r.updated = nowLabel();
        if (a) r.auth = A.normAuth(a);
      });
      A.logAudit('授权报告', pr.name + ' · ' + pend.length + ' 份' + (a ? ' · ' + A.authText(a) + ' · ' + howText(a) : ''), true);
      A.toast('已授权 ' + pend.length + ' 份报告，通知已发出', 'ok');
      A.render();
    });
  });
  A.on('pubOne', function (sid) {
    var r0 = rep(sid);
    if (!r0) return;
    if (!isIssued(r0)) { A.toast('该报告尚未生成，暂不可授权', 'warn'); return; }
    var pol0 = A.authOf(curPid(), sid);
    A.confirm('授权报告', '将把 <b>' + esc(A.uname(sid)) + '</b> 的报告授权状态切换为<b>已授权</b>：' +
      '授权范围内的人（' + esc(A.authText(pol0)) + '）可查看、下载该报告。', '确认授权', function () {
      var r = rep(sid);
      if (!r) return;
      r.send = '已授权'; r.updated = nowLabel();
      A.logAudit('授权报告', A.uname(sid) + ' · ' + A.authText(pol0), true);
      A.toast('已授权', 'ok');
      A.render();
    });
  });

  /* 授权状态点击切换：已授权 ⇄ 待授权（仅报告「已生成」时可切换） */
  A.on('toggleGrant', function (sid) {
    var r = rep(sid);
    if (!r) return;
    if (!isIssued(r)) { A.toast('该报告尚未生成，暂不可授权', 'warn'); return; }
    var who = A.uname(sid);
    var pol = A.authOf(curPid(), sid);
    if (r.send === '已授权') {
      A.confirm('切换为待授权 · ' + esc(who),
        '切换为<b>待授权</b>后，<b>' + esc(who) + '</b> 的授权对象（' + esc(A.authText(pol)) + '）将<b>立即看不到</b>该报告：' +
        '报告目录显示「待授权」，分数、雷达图与团队均值均不展示，也无法下载。<br><br>可随时再次点击切换回「已授权」。',
        '确认切换为待授权', function () {
          r.send = '待授权'; r.updated = nowLabel();
          A.logAudit('取消报告授权', who + '（' + A.authText(pol) + '）', true);
          A.toast('已切换为待授权，授权范围内的人将看不到报告', 'warn');
          A.render();
        });
    } else {
      A.confirm('切换为已授权 · ' + esc(who),
        '切换为<b>已授权</b>后，<b>' + esc(who) + '</b> 的授权对象（' + esc(A.authText(pol)) + '）可<b>立即查看、下载</b>该报告，并收到通知。',
        '确认切换为已授权', function () {
          r.send = '已授权'; r.updated = nowLabel();
          A.logAudit('授权报告', who + '（' + A.authText(pol) + '）', true);
          A.toast('已切换为已授权，授权范围内的人可查看、下载报告', 'ok');
          A.render();
        });
    }
  });
})(window);
