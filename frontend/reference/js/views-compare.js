/* ============================================================
   对比分析 / 下属测评结果（HR / 上级）
   ------------------------------------------------------------
   · 对比分析：个体对比（管辖范围内 2 个及以上个体）／团队对比（2 个及以上团队）
     → 雷达图 + 柱状图（显示各维度数值）+ 评估概览 + 明细数据
     · 刚进入时为空白：不预选任何对比对象，选择完成后才显示详细对比结果
     · 对比口径统一为「总分（加权）」= 上级评价均分×up% + 自评×self% + 平级评价均分×peer% + 下属评价均分×down%
       （默认 30% / 25% / 20% / 25%；测评管理员调整权重后，公式与各处总分计算同步变化）
       （权重随测评项目的计分规则；上级一般仅 1 人，其均分即上级评分，平级与下属通常多人取均分）
       总分（加权）是本系统 360 评估结果的唯一展示口径，不以他评均分作为展示 / 对比口径
     · 参与对比的对象通过「组织架构逐级选择」或「姓名/团队名模糊搜索」指定，不平铺全部下属名单
     · 所有对比分析页面底部均提供「下载对比分析结果（PDF）」
   · 对比分析内可直接进入「历史数据对比」（对比分析的一种）：个人历史对比 / 团队·部门历史对比
   · 下属测评结果：右上角切换团队 → 展示该团队整体情况 + 每个个体情况（不跳转对比分析）
   · 团队整体分析仅基于「已生成报告」的成员，随报告出具情况动态更新
   · 报告未生成的成员：详细数据为空白，且不显示任何操作按钮
   · 「查看报告详情」在新窗口打开报告，不覆盖原页面
   依赖：global.Compare（data-compare.js）、global.HistoryView（views-history.js）
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App, DB = global.DB, S = A.S, V = global.Compare;
  var esc = A.esc, btn = A.btn, link = A.link, tag = A.tag, table = A.table, CH = A.CH;

  var CODES = V.CODES, MIN = V.MIN, TEAM_MIN = V.TEAM_MIN || 3;
  var C_A = '#1f4e79', C_B = '#f0a500', C_C = '#2e8b57', C_D = '#c0392b';
  var COLORS = [C_A, C_B, C_C, C_D, '#7b5ea7', '#00868b', '#b5651d', '#c2185b'];
  var MAX_MULTI = 6, MIN_MULTI = 2;

  function isHr() { return A.hasRole('hr'); }
  function isUp() { return !isHr() && A.hasRole('up'); }
  function isSelfOnly() { return !isHr() && !A.hasRole('up'); }
  function me() { return A.ident(); }
  function r2(x) { return Math.round(x * 100) / 100; }

  /* ---------- 团队与成员（限定在可见范围内） ---------- */
  function teamList() {
    if (isHr()) return V.orgList();
    if (A.hasRole('up')) {
      var out = [];
      V.manageOrgsOf(me().user).forEach(function (o) {
        if (V.teamMembersOf(o, me().user).length) out.push(o);
      });
      return out;
    }
    var u = A.user(me().user);
    return [u.org];
  }
  /* 「下属测评结果」右上角可选的团队 = 虚拟团队「生产部门管理者」+ 实际团队 */
  function teamSelList() {
    var list = teamList();
    if (A.hasRole('up')) {
      var mgrs = V.mgrMembersOf(me().user);
      if (mgrs.length) list = [V.MGR_TEAM].concat(list);
    }
    return list;
  }
  function isMgrTeam(org) { return org === V.MGR_TEAM; }
  function membersOfTeam(org) {
    if (isMgrTeam(org)) {
      return isHr() ? V.mgrMembersOf(null) : V.mgrMembersOf(me().user);
    }
    if (isHr()) return V.membersOfOrg(org);
    if (A.hasRole('up')) return V.teamMembersOf(org, me().user);
    return V.membersOfOrg(org).filter(function (u) { return u.id === me().user; });
  }
  /* 虚拟团队下辖的工厂（用于子团队对比） */
  function subTeamsOf(org) {
    if (isMgrTeam(org)) {
      var depts = isHr() ? V.deptOrgsOf(null) : V.deptOrgsOf(me().user);
      return depts.filter(function (d) { return membersOfTeam(d).length; });
    }
    return teamList().filter(function (o) { return o !== org && o.indexOf(org) === 0; });
  }

  /* ---------- 报告状态 ---------- */
  function repOf(uid) {
    return A.repOf(null, uid);
  }
  /* 仅「已生成」的报告才计入团队整体分析、才允许查看与下载 */
  function repGen(uid) {
    var r = repOf(uid);
    return !!r && r.status === '已生成';
  }
  /* ---------- 测评项目（期次）维度 ----------
     当期（P2026）直接取当前计分结果；往期取历史快照，报告视为已生成 */
  function cycles() { var H = global.Hist; return H ? H.CYCLES.slice().reverse() : []; }
  function curCid() { return DB.PROJECT.id; }
  function isCurCid(cid) { return !cid || cid === curCid(); }
  function cycleOf(cid) { var H = global.Hist; return H ? H.cycle(cid) : null; }

  /* 某团队在某个测评项目中的成员（上级限定在本人管辖范围内） */
  function membersOfTeamCid(org, cid) {
    if (isCurCid(cid)) return membersOfTeam(org);
    var H = global.Hist;
    if (!H) return [];
    var pool;
    if (isMgrTeam(org)) {
      var depts = isHr() ? V.deptOrgsOf(null) : V.deptOrgsOf(me().user);
      pool = H.participants(cid).filter(function (u) {
        var sn = H.snap(u.id, cid);
        return !!sn && depts.indexOf(sn.org) >= 0 && V.MGR_LEVELS.indexOf(sn.level) >= 0;
      });
    } else {
      pool = H.membersOf(org, cid);
    }
    if (isHr()) return pool;
    var allow = {};
    (A.hasRole('up') ? V.subsOf(me().user) : [A.user(me().user)]).forEach(function (u) { allow[u.id] = 1; });
    return pool.filter(function (u) { return allow[u.id]; });
  }
  /* 某人在某个项目下的报告：当期取报告管理数据，往期视为已生成（已归档） */
  function repOfCid(uid, cid) {
    if (isCurCid(cid)) return A.repOf(cid, uid);
    var H = global.Hist;
    return (H && H.snap(uid, cid)) ? { status: '已生成', send: '已授权', archived: true } : null;
  }
  function repGenCid(uid, cid) {
    var r = repOfCid(uid, cid);
    return !!r && r.status === '已生成';
  }
  /* 某人在某个项目下的得分向量：kind = 'both' 总分（加权，唯一展示口径）｜ 'self' 自评 ｜ 'other' 他评均分（仅作报告明细的中间量） */
  function vecCid(uid, cid, kind) {
    if (isCurCid(cid)) {
      if (kind === 'self') return V.selfVec(uid);
      if (kind === 'both') return V.bothVec(uid);
      return V.vec(uid);
    }
    var H = global.Hist;
    if (!H) return null;
    return H.vec(uid, cid, kind === 'self' ? 'self' : (kind === 'both' ? 'both' : 'other'));
  }
  function totalCid(uid, cid, kind) {
    var v = vecCid(uid, cid, kind);
    return v ? V.total(v) : null;
  }
  /* 团队均值向量：逐能力项按「该项有有效得分的成员」求均值；人数 < TEAM_MIN 时整体不返回 */
  function meanVecCid(members, cid, kind) {
    if (!members || members.length < TEAM_MIN) return null;
    var o = {};
    CODES.forEach(function (c) {
      var vs = members.map(function (u) { var v = vecCid(u.id, cid, kind); return v ? v[c] : null; })
        .filter(function (x) { return x != null; });
      o[c] = vs.length ? r2(vs.reduce(function (a, b) { return a + b; }, 0) / vs.length) : null;
    });
    return o;
  }
  /* 测评信息可见性：报告已生成，且 HR 已授权（HR 身份不受此限制）
     未授权 → 上级 / 本人看不到该成员的分数、雷达图与报告入口，也无法下载 */
  function visCid(uid, cid) {
    if (!repGenCid(uid, cid)) return false;
    return A.canView(cid, uid, 'up').ok;
  }
  /* 已生成且已授权的成员（团队整体分析的口径） */
  function reportedMembers(org, cid) {
    return membersOfTeamCid(org, cid).filter(function (u) { return visCid(u.id, cid); });
  }
  function teamVecOf(org, cid) { return meanVecCid(reportedMembers(org, cid), cid, 'other'); }
  /* 对比分析口径：总分（加权）的团队均值，仅统计已生成报告的成员 */

  /* 可见范围：HR=全公司；上级=本人管辖；仅被评价者=本人 */
  function scope() {
    if (isHr()) {
      return { members: V.allSubjects(), orgs: teamList(), label: '全公司（' + V.allSubjects().length + ' 人）' };
    }
    if (A.hasRole('up')) {
      var subs = V.subsOf(me().user);
      return { members: subs, orgs: teamList(), label: '本人管辖范围（' + subs.length + ' 人）' };
    }
    if (A.hasRole('subject')) {
      var u = A.user(me().user);
      return { members: [u], orgs: [u.org], label: '本人' };
    }
    return { members: [], orgs: [], label: '无权限' };
  }

  function names() { return CODES.map(function (c) { return A.comp(c).name; }); }
  function arr(v) { return CODES.map(function (c) { return v ? v[c] : null; }); }
  function fx(x) { return x == null ? '<span class="tag gray">样本不足</span>' : x.toFixed(2); }
  function blank() { return '<span style="color:#c3cbd5">—</span>'; }
  /* 详细结果中的总分（加权）与自评分项一律加粗 */
  function fxb(x) { return x == null ? '<span class="tag gray">样本不足</span>' : '<b>' + x.toFixed(2) + '</b>'; }

  /* 报告状态列：已生成 → 在线查看（新窗口）+ 下载报告；待生成 → 不显示任何按钮 */
  function repCell(uid, cid) {
    var r = repOfCid(uid, cid), repArg = uid + (cid && !isCurCid(cid) ? '|' + cid : '');
    if (!repGenCid(uid, cid)) {
      return tag('待生成', 'gray') +
        '<div style="font-size:12px;color:#7b8794;margin-top:4px">' +
        (r && r.err ? '上次生成失败：' + esc(r.err) : '计分完成后生成') + '</div';
    }
    if (!visCid(uid, cid)) {
      return tag('已生成', 'ok') + ' ' + tag('待授权', 'warn') +
        '<div style="font-size:12px;color:#7b8794;margin-top:4px">HR 授权后你才能查看该成员的测评信息与报告</div>';
    }
    return tag('已生成', 'ok') + (r && r.send === '已授权' ? ' ' + tag('已授权', 'info') : '') +
      '<div style="margin-top:5px">' + link('查看报告详情', 'openSubReport', repArg) + '</div>' +
      '<div style="margin-top:5px">' + btn('下载报告', 'dlSubReport', repArg, 'sm') + '</div>';
  }

  if (!S.cmp) {
    /* 刚进入时为空白：不预选任何对比对象 */
    S.cmp = { mode: 'multi-person', a: 'u2', b: 'u3', orgA: '一工厂', orgB: '二工厂', multi: [], multiOrg: [] };
  }
  if (!S.cmp.multi) S.cmp.multi = [];
  if (!S.cmp.multiOrg) S.cmp.multiOrg = [];
  /* 组织架构逐级选择的路径 / 模糊搜索关键词 */
  if (!S.cmp.nav) S.cmp.nav = { person: [], team: [] };
  if (!S.cmp.nav.person) S.cmp.nav.person = [];
  if (!S.cmp.nav.team) S.cmp.nav.team = [];
  if (!S.cmp.kw) S.cmp.kw = { person: '', team: '' };
  /* 「历史数据对比」二级页签：person = 个人历史对比；team = 团队/部门历史对比 */
  if (!S.cmp.histTab) S.cmp.histTab = 'person';

  /* 未选择对比对象（或不足 2 个）时的空白态：不显示任何图表与明细 */
  function blankResult(kind, n) {
    var isTeam = kind === 'team';
    var unit = isTeam ? '个团队' : '名个体';
    var head = n === 0 ? '尚未选择对比对象'
      : '已选择 ' + n + ' ' + unit + '，还需至少再选 ' + (MIN_MULTI - n) + ' ' + (isTeam ? '个' : '名');
    return '<div class="card"><h3>对比结果</h3><div class="empty" style="line-height:1.95">' +
      '<b>' + head + '</b><br>请在上方通过「按组织架构逐级选择」或「模糊搜索」指定对比' + (isTeam ? '团队' : '个体') +
      '（至少 ' + MIN_MULTI + ' ' + unit + '，最多 ' + MAX_MULTI + ' ' + unit + '）。<br>' +
      '选择完成后，此处才会显示雷达图对比、柱状图对比、评估概览与明细数据。</div></div>';
  }
  /* 所有对比分析页面底部：下载对比分析结果（PDF） */
  function dlBar() {
    var wm = global.watermarkText ? global.watermarkText() : '内部机密';
    var who = global.downloaderText ? global.downloaderText() : '';
    return '<div class="card cmp-dl" style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">' +
      '<div style="font-size:13px;color:#52606d;line-height:1.8;flex:1;min-width:280px">' +
      '<b>下载对比分析结果：</b>将本页的图表、评估概览与明细数据导出为 <b>PDF</b>；' +
      '导出行为记入审计日志与导出记录，仅用于发展诊断，不得用于个人排名、绩效评价或薪酬决策。</div>' +
      '<div>' + btn('下载对比分析结果（PDF）', 'exportComparePdf', null, 'primary') + '</div></div>';
  }
  global.CompareExport = { bar: dlBar };

  /* ---------------- 两对象对比：评估概览与明细 ---------------- */
  function diffText(la, va, lb, vb) {
    var rows = CODES.map(function (c) {
      var a = va ? va[c] : null, b = vb ? vb[c] : null;
      return { c: c, name: A.comp(c).name, a: a, b: b, d: (a != null && b != null) ? r2(a - b) : null };
    }).filter(function (r) { return r.d != null; });
    if (!rows.length) return '<div class="empty">可比数据不足，无法生成说明</div>';
    var up = rows.slice().sort(function (x, y) { return y.d - x.d; });
    var top = up[0], low = up[up.length - 1];
    var big = rows.filter(function (r) { return Math.abs(r.d) >= 0.3; });
    var h = '<ul style="margin:0;padding-left:18px;line-height:1.9">';
    h += '<li><b>总体：</b>' + esc(la) + ' 均分 ' + V.total(va).toFixed(2) + '，' + esc(lb) + ' 均分 ' +
      V.total(vb).toFixed(2) + '，差值 ' + (V.total(va) - V.total(vb) >= 0 ? '+' : '') +
      (V.total(va) - V.total(vb)).toFixed(2) + '。</li>';
    h += '<li><b>' + esc(la) + ' 相对更强：</b>' + esc(top.name) + '（' + top.a.toFixed(2) + ' vs ' +
      top.b.toFixed(2) + '，' + (top.d >= 0 ? '+' : '') + top.d.toFixed(2) + '）。</li>';
    h += '<li><b>' + esc(la) + ' 相对较弱：</b>' + esc(low.name) + '（' + low.a.toFixed(2) + ' vs ' +
      low.b.toFixed(2) + '，' + (low.d >= 0 ? '+' : '') + low.d.toFixed(2) + '）。</li>';
    if (big.length) {
      h += '<li><b>显著差异项（|差值| ≥ 0.30）：</b>' + big.map(function (r) {
        return esc(r.name) + ' ' + (r.d >= 0 ? '+' : '') + r.d.toFixed(2);
      }).join('、') + '。</li>';
    } else {
      h += '<li>各能力项差值均在 0.30 以内，两者表现接近。</li>';
    }
    h += '</ul>';
    return h;
  }

  function diffTable(la, va, lb, vb) {
    return table([{ label: '能力项' }, { label: la, num: 1 }, { label: lb, num: 1 }, { label: '差值', num: 1 }, { label: '解读' }],
      CODES.map(function (c) {
        var a = va ? va[c] : null, b = vb ? vb[c] : null;
        var d = (a != null && b != null) ? r2(a - b) : null;
        var txt = d == null ? '<span class="tag gray">不可比</span>' :
          (Math.abs(d) < 0.15 ? '<span class="tag gray">基本持平</span>' :
            (d > 0 ? '<span class="tag ok">' + esc(la) + ' 更高</span>' : '<span class="tag warn">' + esc(lb) + ' 更高</span>'));
        return [esc(A.comp(c).name), fxb(a), fxb(b),
          d == null ? '-' : '<b style="color:' + (d >= 0 ? C_C : C_D) + '">' + (d >= 0 ? '+' : '') + d.toFixed(2) + '</b>', txt];
      }));
  }

  /* ---------------- 多个体 / 多团队对比 ---------------- */
  /* 均值口径提示：逐能力项按「该项有有效得分的成员」求均值；
     当某项有效人数少于参与人数时，明确列出，避免出现"没有均值"的困惑 */
  function basisNote(members, total) {
    if (!members || !members.length) return '';
    var n = V.validN(members), lack = [];
    CODES.forEach(function (c) {
      if (n[c] < members.length) {
        lack.push(A.comp(c).name + '（' + n[c] + '/' + members.length + ' 人）');
      }
    });
    var base = '均值逐能力项按<b>该项有有效得分的成员</b>计算；个别成员某项因评价人组样本不足而无值时，' +
      '不会连带导致该项均值缺失。';
    return lack.length
      ? '<div class="hint" style="margin-top:8px">' + base + '<br>当前有效人数不足全员的能力项：' + lack.join('、') + '。</div>'
      : '<div class="hint" style="margin-top:8px">' + base + '</div>';
  }

  /* 对比对象统一采用总分（加权）口径；self / other 仅用于明细的悬停说明 */
  function personObjs(ids) {
    return ids.map(function (id, i) {
      var u = A.user(id), vec = V.bothVec(id);
      return { key: 'u:' + id, name: u.name, sub: u.org + '·' + u.pos, vec: vec,
        self: V.selfVec(id), other: V.vec(id),
        color: COLORS[i % COLORS.length], total: V.total(vec) };
    });
  }
  function orgObjs(orgs) {
    return orgs.map(function (o, i) {
      var ms = membersOfTeam(o), vec = V.meanBothOf(ms);
      return { key: 'o:' + o, name: o + ' 均值', sub: '团队均值（' + ms.length + ' 人）', vec: vec,
        self: V.meanSelfOf(ms), other: V.meanOf(ms), members: ms,
        color: COLORS[i % COLORS.length], total: V.total(vec) };
    });
  }
  /* 明细单元格：主数值为总分，悬停可看自评 / 他评构成 */
  function scoreCell(o, code, mark) {
    var v = o.vec ? o.vec[code] : null;
    if (v == null) return '<span class="tag gray">样本不足</span>';
    var sv = o.self ? o.self[code] : null, ov = o.other ? o.other[code] : null;
    var tip = '总分（加权）' + v.toFixed(2) +
      '｜自评 ' + (sv == null ? '—' : sv.toFixed(2)) + '｜他评 ' + (ov == null ? '—' : ov.toFixed(2));
    return '<b title="' + esc(tip) + '">' + v.toFixed(2) + '</b>' + (mark || '');
  }

  function multiRows(objs) {
    return CODES.map(function (c) {
      var vs = objs.map(function (o) { return { o: o, v: o.vec ? o.vec[c] : null }; })
        .filter(function (x) { return x.v != null; });
      if (vs.length < 2) return { code: c, name: A.comp(c).name, ok: false };
      vs.sort(function (a, b) { return b.v - a.v; });
      return {
        code: c, name: A.comp(c).name, ok: true,
        hi: vs[0], lo: vs[vs.length - 1], range: r2(vs[0].v - vs[vs.length - 1].v), n: vs.length
      };
    });
  }

  function multiText(objs, kind) {
    var ok = objs.filter(function (o) { return !!o.vec; });
    if (ok.length < MIN_MULTI) {
      return '<div class="empty">可比对象不足 ' + MIN_MULTI + ' 个（团队均分需样本量 ≥ ' + TEAM_MIN + ' 人），无法生成说明</div>';
    }
    var byTotal = ok.slice().sort(function (a, b) { return b.total - a.total; });
    var hiT = byTotal[0], loT = byTotal[byTotal.length - 1];
    var rows = multiRows(objs).filter(function (r) { return r.ok; });
    if (!rows.length) return '<div class="empty">所选对象之间没有可比能力项，无法生成说明</div>';
    var byRange = rows.slice().sort(function (a, b) { return b.range - a.range; });
    var big = rows.filter(function (r) { return r.range >= 0.5; });
    var flat = rows.filter(function (r) { return r.range < 0.15; });
    var unit = kind === 'team' ? '个团队' : '名个体';
    var h = '<ul style="margin:0;padding-left:18px;line-height:1.9">';
    h += '<li><b>参与对象：</b>共 ' + ok.length + ' ' + unit + ' —— ' +
      ok.map(function (o) { return esc(o.name) + '（' + o.total.toFixed(2) + '）'; }).join('、') + '。</li>';
    h += '<li><b>总体水平：</b>总分（加权）最高为 ' + esc(hiT.name) + '（' + hiT.total.toFixed(2) + '），最低为 ' +
      esc(loT.name) + '（' + loT.total.toFixed(2) + '），相差 ' + r2(hiT.total - loT.total).toFixed(2) + ' 分。</li>';
    h += '<li><b>分化最明显的能力项：</b>' + esc(byRange[0].name) + '（最高 ' + esc(byRange[0].hi.o.name) + ' ' +
      byRange[0].hi.v.toFixed(2) + '，最低 ' + esc(byRange[0].lo.o.name) + ' ' + byRange[0].lo.v.toFixed(2) +
      '，极差 ' + byRange[0].range.toFixed(2) + '）。</li>';
    if (big.length) {
      h += '<li><b>显著差异项（极差 ≥ 0.50）：</b>' + big.map(function (r) {
        return esc(r.name) + '（' + esc(r.hi.o.name) + ' ' + r.hi.v.toFixed(2) + ' / ' +
          esc(r.lo.o.name) + ' ' + r.lo.v.toFixed(2) + '）';
      }).join('；') + '。</li>';
    } else {
      h += '<li>各能力项极差均小于 0.50，所选对象之间不存在显著分化。</li>';
    }
    if (flat.length) {
      h += '<li><b>表现一致的能力项（极差 &lt; 0.15）：</b>' + flat.map(function (r) { return esc(r.name); }).join('、') +
        '，可视为该范围的共同水平。</li>';
    }
    h += kind === 'team'
      ? '<li><b>解读提示：</b>团队对比用于识别<b>组织间能力结构差异</b>与<b>团队整体短板</b>，不得用于部门排名或绩效考核；团队均分在样本量 &lt; ' + TEAM_MIN + ' 人时不参与对比。</li>'
      : '<li><b>解读提示：</b>个体对比用于识别<b>能力结构差异</b>与<b>共性短板</b>，不得用于个人排名或绩效评价；参与对比的个体均需已生成报告。</li>';
    h += '</ul>';
    return h;
  }

  function multiTable(objs) {
    var rows = multiRows(objs);
    return table([{ label: '能力项' }]
      .concat(objs.map(function (o) { return { label: o.name, num: 1 }; }))
      .concat([{ label: '最高', num: 1 }, { label: '最低', num: 1 }, { label: '极差', num: 1 }, { label: '解读' }]),
      rows.map(function (r) {
        var cells = objs.map(function (o) {
          var mark = '';
          if (r.ok && r.hi.o.key === o.key) mark = ' <span class="tag ok">最高</span>';
          else if (r.ok && r.lo.o.key === o.key && r.hi.o.key !== r.lo.o.key) mark = ' <span class="tag warn">最低</span>';
          return scoreCell(o, r.code, mark);
        });
        if (!r.ok) {
          return [esc(r.name)].concat(cells).concat(['-', '-', '-', '<span class="tag gray">可比对象不足 2 个</span>']);
        }
        var txt = r.range < 0.15 ? '<span class="tag gray">基本持平</span>' :
          (r.range >= 0.5 ? '<span class="tag err">分化明显</span>' : '<span class="tag warn">存在差异</span>');
        return [esc(r.name)].concat(cells).concat([
          esc(r.hi.o.name) + ' ' + r.hi.v.toFixed(2),
          esc(r.lo.o.name) + ' ' + r.lo.v.toFixed(2),
          '<b style="color:' + (r.range >= 0.5 ? C_D : (r.range >= 0.15 ? C_B : '#52606d')) + '">' + r.range.toFixed(2) + '</b>',
          txt
        ]);
      }));
  }

  /* ---------------- 对比模式定义 ---------------- */
  var MODES = [
    { k: 'multi-person', t: '个体对比' },
    { k: 'multi-team', t: '团队对比' },
    { k: 'sub-history', t: '历史数据对比' },
    { k: 'self-other', t: '个体自评 vs 他评' },
    { k: 'person-level', t: '个体 vs 同职级均值' }
  ];

  function personOpts(sel) {
    return scope().members.map(function (u) {
      return '<option value="' + u.id + '"' + (u.id === sel ? ' selected' : '') + '>' +
        esc(u.name) + '（' + esc(u.org) + '·' + esc(u.pos) + '）</option>';
    }).join('');
  }
  function orgOpts(sel) {
    return scope().orgs.map(function (o) {
      var n = membersOfTeam(o).length;
      return '<option value="' + esc(o) + '"' + (o === sel ? ' selected' : '') + '>' + esc(o) + '（' + n + '人）</option>';
    }).join('');
  }
  /* 「下属测评结果」团队下拉：含虚拟团队「生产部门管理者」 */
  function teamSelOpts(sel) {
    return teamSelList().map(function (o) {
      var n = membersOfTeam(o).length;
      return '<option value="' + esc(o) + '"' + (o === sel ? ' selected' : '') + '>' + esc(o) + '（' + n + '人）</option>';
    }).join('');
  }
  function levelOpts(sel) {
    return V.levelList().map(function (l) {
      return '<option value="' + esc(l) + '"' + (l === sel ? ' selected' : '') + '>' + esc(l) + '级（' +
        V.membersOfLevel(l).length + '人）</option>';
    }).join('');
  }
  function chip(k, text, act) {
    var on = (act === 'cmpMultiToggle' ? S.cmp.multi : S.cmp.multiOrg).indexOf(k) >= 0;
    return '<button class="btn sm' + (on ? ' primary' : '') + '" data-act="' + act + '" data-arg="' + esc(k) + '">' +
      (on ? '✓ ' : '') + esc(text) + '</button>';
  }

  /* ---------------- 组织架构逐级选择 / 模糊搜索 ----------------
     mode: 'person'（选个体）｜ 'team'（选团队）
     · 不平铺全部下属名单：组织树逐级下钻，或按姓名 / 工号 / 岗位 / 团队名模糊搜索 */
  function nodeMatch(mode) {
    if (mode === 'team') {
      var orgs = scope().orgs;
      return function (n) { return orgs.indexOf(n.name) >= 0; };
    }
    var ms = scope().members;
    return function (n) { return ms.some(function (u) { return u.org === n.name; }); };
  }
  function pruneTree(nodes, match) {
    var out = [];
    nodes.forEach(function (n) {
      var kids = pruneTree(n.children || [], match);
      var hit = match(n);
      if (hit || kids.length) out.push({ id: n.id, name: n.name, hit: hit, children: kids });
    });
    return out;
  }
  function treeOf(mode) { return pruneTree(DB.ORG, nodeMatch(mode)); }
  function subtreeNames(n) {
    var out = [n.name];
    (n.children || []).forEach(function (c) { out = out.concat(subtreeNames(c)); });
    return out;
  }
  /* 单链节点（如「实达 → 生产中心」）自动下钻，不占用用户的选择层级 */
  function autoNodes(mode) {
    var nodes = treeOf(mode), auto = [], guard = 0;
    while (nodes.length === 1 && (nodes[0].children || []).length && guard < 6) {
      auto.push(nodes[0]);
      nodes = nodes[0].children;
      guard++;
    }
    return { auto: auto, nodes: nodes };
  }
  function currentNode(mode) {
    var nav = S.cmp.nav[mode] || [];
    if (!nav.length) return null;                 /* 未显式选择节点时不列出清单 */
    var nodes = autoNodes(mode).nodes, cur = null;
    for (var i = 0; i < nav.length; i++) {
      var n = nodes.filter(function (x) { return x.id === nav[i]; })[0];
      if (!n) break;
      cur = n;
      nodes = n.children || [];
    }
    return cur;
  }
  /* 逐级下拉：每一级一个下拉，选择后才出现下一级 */
  function cascadeHtml(mode) {
    var nav = S.cmp.nav[mode] || [], st = autoNodes(mode), nodes = st.nodes, h = '', depth = 0;
    while (nodes && nodes.length && depth < 6) {
      var sel = nav[depth] || '';
      h += (depth ? '<span class="pk-arrow">›</span>' : '') +
        '<select data-change="cmpNav" data-mode="' + mode + '" data-lv="' + depth + '" style="width:168px">' +
        '<option value="">' + (depth === 0 ? '（全部范围）' : '（不限）') + '</option>' +
        nodes.map(function (n) {
          return '<option value="' + n.id + '"' + (n.id === sel ? ' selected' : '') + '>' + esc(n.name) + '</option>';
        }).join('') + '</select>';
      var picked = nodes.filter(function (n) { return n.id === sel; })[0];
      nodes = picked ? picked.children : [];
      depth++;
    }
    var path = st.auto.length
      ? '<span class="pk-path">' + st.auto.map(function (n) { return esc(n.name); }).join(' › ') + '</span>'
      : '';
    return '<div class="pk-cascade">' + path + h + '</div>';
  }
  /* 当前节点下的候选（人员或团队） */
  function nodeItems(mode) {
    var cur = currentNode(mode);
    if (!cur) return { cur: null, items: [] };
    var names = subtreeNames(cur);
    if (mode === 'team') {
      return { cur: cur, items: scope().orgs.filter(function (o) { return names.indexOf(o) >= 0; }) };
    }
    return { cur: cur, items: scope().members.filter(function (u) { return names.indexOf(u.org) >= 0; }) };
  }
  function kwItems(mode) {
    var kw = (S.cmp.kw[mode] || '').trim().toLowerCase();
    if (!kw) return [];
    if (mode === 'team') {
      return scope().orgs.filter(function (o) { return o.toLowerCase().indexOf(kw) >= 0; }).slice(0, 12);
    }
    return scope().members.filter(function (u) {
      return (u.name + ' ' + u.no + ' ' + u.org + ' ' + u.pos).toLowerCase().indexOf(kw) >= 0;
    }).slice(0, 12);
  }
  function isPicked(mode, key) {
    return (mode === 'team' ? S.cmp.multiOrg : S.cmp.multi).indexOf(key) >= 0;
  }
  /* 候选行右侧的「添加 / 已选」标签：两种检索方式（逐级选择、模糊搜索）共用，
     点击即在两种状态间切换 —— 未选时点击加入对比，已选时点击取消选择 */
  function itemRow(mode, it) {
    var key = mode === 'team' ? it : it.id;
    var label = mode === 'team' ? esc(it) + '（' + membersOfTeam(it).length + '人）'
      : '<b>' + esc(it.name) + '</b><span>' + esc(it.org + ' · ' + it.pos) + '</span>';
    var on = isPicked(mode, key);
    var act = mode === 'team' ? 'cmpOrgPick' : 'cmpPersonPick';
    return '<div class="pk-row' + (on ? ' on' : '') + '"><div class="pk-name">' + label + '</div>' +
      '<button class="pk-pick' + (on ? ' on' : '') + '" data-act="' + act + '" data-arg="' + esc(key) + '"' +
      ' title="' + (on ? '点击取消选择' : '点击加入对比') + '">' + (on ? '已选' : '添加') + '</button></div>';
  }
  var LIST_MAX = 10;
  function listHtml(mode, items, emptyHint) {
    if (!items.length) return '<div class="pk-empty">' + emptyHint + '</div>';
    var h = items.slice(0, LIST_MAX).map(function (it) { return itemRow(mode, it); }).join('');
    if (items.length > LIST_MAX) {
      h += '<div class="pk-more">还有 ' + (items.length - LIST_MAX) + ' 项，请继续逐级选择或使用搜索</div>';
    }
    return h;
  }
  function nodeListHtml(mode) {
    var r = nodeItems(mode);
    if (!r.cur) {
      return '<div class="pk-empty">请先在上方逐级选择组织节点（不选则表示全部范围），' +
        '或直接使用右侧模糊搜索指定' + (mode === 'team' ? '团队' : '人员') + '。</div>';
    }
    var head = '<div class="pk-head">' + esc(r.cur.name) + '　共 ' + r.items.length + (mode === 'team' ? ' 个团队' : ' 人') +
      (r.items.length > MIN_MULTI ? '　' + btn('添加本节点' + (mode === 'team' ? '团队' : '成员'), mode === 'team' ? 'cmpOrgAddNode' : 'cmpPersonAddNode', null, 'sm') : '') +
      '</div>';
    return head + listHtml(mode, r.items, '该节点下暂无可选' + (mode === 'team' ? '团队' : '人员'));
  }
  function kwListHtml(mode) {
    var kw = (S.cmp.kw[mode] || '').trim();
    if (!kw) return '<div class="pk-empty">输入' + (mode === 'team' ? '团队名称' : '姓名 / 工号 / 岗位') + '进行模糊搜索，最多显示 12 条。</div>';
    return listHtml(mode, kwItems(mode), '未找到匹配的' + (mode === 'team' ? '团队' : '人员'));
  }
  function selChips(mode) {
    if (mode === 'team') {
      return S.cmp.multiOrg.map(function (o) {
        return '<span class="pk-chip">' + esc(o) + '<a data-act="cmpOrgToggle" data-arg="' + esc(o) + '" title="移除">✕</a></span>';
      }).join('');
    }
    return S.cmp.multi.map(function (id) {
      var u = A.user(id);
      return '<span class="pk-chip">' + esc(u.name) + '<i>' + esc(u.org + '·' + u.pos) + '</i>' +
        '<a data-act="cmpMultiToggle" data-arg="' + esc(id) + '" title="移除">✕</a></span>';
    }).join('');
  }
  function pickerCard(mode) {
    var isTeam = mode === 'team';
    var picked = isTeam ? S.cmp.multiOrg : S.cmp.multi;
    var unit = isTeam ? '个团队' : '名个体';
    var h = '<div class="card"><h3>选择对比' + (isTeam ? '团队' : '个体') +
      '<span class="more">已选 ' + picked.length + ' ' + unit + ' ｜ 至少 ' + MIN_MULTI + '，最多 ' + MAX_MULTI +
      '；仅限本人管辖范围</span></h3>';
    h += '<div class="picker">' +
      '<div class="pk-col">' +
        '<div class="pk-t">方式一：按组织架构逐级选择</div>' +
        cascadeHtml(mode) +
        '<div class="pk-list" id="cmp-node-list">' + nodeListHtml(mode) + '</div>' +
      '</div>' +
      '<div class="pk-col">' +
        '<div class="pk-t">方式二：按' + (isTeam ? '团队名称' : '姓名') + '模糊搜索</div>' +
        '<input type="text" id="cmp-kw" data-input="cmpKw" data-mode="' + mode + '" placeholder="输入' +
        (isTeam ? '团队名称' : '姓名 / 工号 / 岗位') + '" value="' + esc(S.cmp.kw[mode] || '') + '">' +
        '<div class="pk-list" id="cmp-kw-res">' + kwListHtml(mode) + '</div>' +
      '</div></div>';
    h += '<div class="pk-sel"><span class="pk-sel-t">已选对比' + (isTeam ? '团队' : '个体') + '：</span>' +
      (picked.length ? selChips(mode) : '<span class="pk-empty" style="padding:0">尚未选择</span>') +
      '<span class="pk-sel-op">' + btn('清空重选', isTeam ? 'cmpOrgClear' : 'cmpMultiClear', null, 'sm') + '</span></div>';
    h += '</div>';
    return h;
  }

  function build() {
    var m = S.cmp.mode;
    var a, b, la, lb, note = '';
    if (m === 'self-other') {
      var u = A.user(S.cmp.a);
      a = V.selfVec(u.id); b = V.vec(u.id);
      la = u.name + ' 自评'; lb = u.name + ' 他评';
      var sc2 = DB.SCORES[u.id];
      if (sc2) {
        var blind = sc2.items.filter(function (i) { return i.flag === '盲区'; });
        var under = sc2.items.filter(function (i) { return i.flag === '被低估'; });
        note = '<b>自他评差异诊断：</b>' +
          (blind.length ? '盲区项（自评明显高于他评）' + blind.map(function (i) { return esc(A.comp(i.code).name) + ' +' + i.diff.toFixed(2); }).join('、') + '；' : '无显著盲区项；') +
          (under.length ? '被低估项（他评高于自评）' + under.map(function (i) { return esc(A.comp(i.code).name) + ' ' + i.diff.toFixed(2); }).join('、') + '。' : '无被低估项。');
      }
    } else {
      var p = A.user(S.cmp.a);
      a = V.bothVec(p.id); b = V.levelBothVec(p.level);
      la = p.name; lb = '公司' + p.level + '级均值';
      note = '同职级均值取<b>全公司</b>同职级人员（不限于本人管辖范围），用于判断个体在同层级中的相对位置。';
    }
    return { a: a, b: b, la: la, lb: lb, note: note,
      basis: m === 'self-other' ? '自评 vs 他评' : '总分（加权）' };
  }

  /* ---------------- 对比分析页 ---------------- */
  A.route('compare', {
    render: function () {
      var sc = scope();
      if (!sc.members.length) return A.pageHead('对比分析', '当前身份无可查看对象') + A.alert('warn', '暂无数据');
      /* 「个体 vs 所属团队均值」模式已删除：历史状态自动回落到个体对比 */
      if (!MODES.some(function (x) { return x.k === S.cmp.mode; })) S.cmp.mode = 'multi-person';
      var ids = sc.members.map(function (u) { return u.id; });
      if (ids.indexOf(S.cmp.a) < 0) S.cmp.a = ids[0];
      if (sc.orgs.indexOf(S.cmp.orgA) < 0) S.cmp.orgA = sc.orgs[0];

      var h = A.pageHead('对比分析', '范围：' + esc(sc.label) + '　｜　所有对比均基于<b>总分（加权）</b>');

      if (S.cmp.mode !== 'sub-history') {
        h += A.alert('info', '<b>对比口径：</b>对比分析中的所有数值均为<b>总分（加权）</b>，' +
          '即每个能力项按该测评项目的计分规则加权得出：<b>' + esc(V.ruleText()) + '</b>' +
          '（上级一般仅 1 人，其均分即上级评分；平级与下属通常多人，取均分；' +
          '权重可在「项目总览 → 计分规则」中调整，调整后公式与各处总分同步按新权重计算）。' +
          '总分（加权）是本系统 360 评估结果的<b>唯一展示口径</b>，不以他评均分作为对比依据；' +
          '在明细数据中将鼠标悬停于数值上，可查看该数值的自评 / 他评构成。' +
          (S.cmp.mode === 'self-other' ? '<br>当前为「个体自评 vs 他评」模式，按模式本身口径展示自评与他评两条数据。' : ''));
      }

      h += '<div class="toolbar"><div class="seg">' +
        MODES.map(function (x) {
          return '<button class="' + (x.k === S.cmp.mode ? 'on' : '') + '" data-act="cmpMode" data-arg="' + x.k + '">' + x.t + '</button>';
        }).join('') + '</div></div>';

      /* ---- 历史数据对比（对比分析的一种：个人历史对比 / 团队历史对比） ---- */
      if (S.cmp.mode === 'sub-history') {
        var ht = S.cmp.histTab === 'team' ? 'team' : 'person';
        h += A.alert('info', '<div><b>历史数据对比</b>是<b>对比分析</b>的一种，指同一对象<b>跨期次</b>的纵向对比，' +
          '与「个体对比 / 团队对比」的<b>同期横向</b>对比互补。分为两类：<br>' +
          '· <b>个人历史对比</b>：选择任一被评价者，查看其<b>历次测评</b>的总分 / 自评历史数值对比（柱形图，相邻柱形之间以斜向箭头与差值标注变化）、' +
          '各期能力趋势变化与可比性说明，并自动生成评估概览与明细数据<br>' +
          '· <b>团队/部门历史对比</b>：选择任一组织，查看该组织<b>历次测评的团队均分趋势</b>与各期能力趋势变化<br>' +
          '· 跨期对比会校验：能力项是否存在于该期能力模型、该期是否参评、样本量是否达标、组织/职级是否变动。</div>');
        h += '<div class="toolbar"><div class="seg">' +
          '<button class="' + (ht === 'person' ? 'on' : '') + '" data-act="cmpHistTab" data-arg="person">个人历史对比</button>' +
          '<button class="' + (ht === 'team' ? 'on' : '') + '" data-act="cmpHistTab" data-arg="team">团队/部门历史对比</button>' +
          '</div></div>';
        if (!global.HistoryView) { h += A.alert('warn', '历史对比模块未加载'); return h; }
        h += ht === 'team'
          ? global.HistoryView.teamPanel({ outer: true })
          : global.HistoryView.personPanel(S.hist ? S.hist.uid : ids[0], { outer: true });
        h += dlBar();
        return h;
      }

      /* ---- 个体对比 ---- */
      if (S.cmp.mode === 'multi-person') {
        var sel = (S.cmp.multi || []).filter(function (id) { return ids.indexOf(id) >= 0; });
        S.cmp.multi = sel;
        h += pickerCard('person');
        /* 刚进入时为空白：未选满 2 个对象时不显示任何对比结果 */
        h += sel.length < MIN_MULTI ? blankResult('person', sel.length) : multiBlocks(personObjs(sel), 'person');
        h += dlBar();
        return h;
      }

      /* ---- 团队对比 ---- */
      if (S.cmp.mode === 'multi-team') {
        var selOrg = (S.cmp.multiOrg || []).filter(function (o) { return sc.orgs.indexOf(o) >= 0; });
        S.cmp.multiOrg = selOrg;
        h += pickerCard('team');
        h += selOrg.length < MIN_MULTI ? blankResult('team', selOrg.length) : multiBlocks(orgObjs(selOrg), 'team');
        h += dlBar();
        return h;
      }

      /* ---- 两对象对比 ---- */
      var r = build();
      var sel2 = '<div class="card"><div class="form-row" style="margin-bottom:0">';
      if (S.cmp.mode === 'person-level') {
        sel2 += '<label>选择个体</label><div class="ctl"><select data-change="cmpA">' + personOpts(S.cmp.a) + '</select></div>' +
          '<label style="width:auto">同职级</label><div class="ctl"><select disabled>' + levelOpts(A.user(S.cmp.a).level) + '</select></div>';
      } else {
        sel2 += '<label>选择个体</label><div class="ctl"><select data-change="cmpA">' + personOpts(S.cmp.a) + '</select></div>';
      }
      sel2 += '</div></div>';
      h += sel2;

      var ns2 = names();
      var sr = [{ name: r.la, color: C_A, data: arr(r.a) }, { name: r.lb, color: C_B, data: arr(r.b) }];
      h += '<div class="card"><h3>雷达图对比</h3><div style="text-align:center">' + CH.radar(ns2, sr, 340) + '</div>' +
        CH.legend(sr) + '</div>' +
        '<div class="card"><h3>柱状图对比<span class="more">柱顶为各维度数值</span></h3>' + CH.vbar(ns2, sr) + CH.legend(sr) + '</div>';
      h += '<div class="card"><h3>评估概览</h3>' + (r.note ? '<div class="alert info" style="margin-bottom:10px">' + r.note + '</div>' : '') +
        diffText(r.la, r.a, r.lb, r.b) + '</div>';
      h += '<div class="card"><h3>明细数据<span class="more">口径：' + esc(r.basis) + '</span></h3>' +
        diffTable(r.la, r.a, r.lb, r.b) + '</div>';

      h += A.alert('warn', '<b>使用边界：</b>对比结果仅用于<b>发展诊断</b>，不得用于个人排名、绩效评价或薪酬决策。' +
        '群体均值在样本量 &lt; ' + TEAM_MIN + ' 人时不展示；个体对比需双方报告均已生成。');
      h += dlBar();
      return h;
    }
  });

  /* 多个体 / 多团队对比的公共输出：图表 + 评估概览 + 明细数据 */
  function multiBlocks(objs, kind) {
    if (objs.length < MIN_MULTI) {
      return '<div class="card"><div class="empty">请在上方至少选择 ' + MIN_MULTI + ' ' +
        (kind === 'team' ? '个团队' : '名个体') + '参与对比（最多 ' + MAX_MULTI + ' ' +
        (kind === 'team' ? '个' : '名') + '）。</div></div>';
    }
    var ns = names();
    var series = objs.map(function (o) { return { name: o.name, color: o.color, data: arr(o.vec) }; });
    var h = '<div class="grid g2">' +
      '<div class="card"><h3>雷达图对比<span class="more">' + objs.length + ' 个对象</span></h3><div style="text-align:center">' +
      CH.radar(ns, series, 340) + '</div>' + CH.legend(series) + '</div>' +
      '<div class="card"><h3>评估概览<span class="more">系统根据所选对象自动生成</span></h3>' + multiText(objs, kind) + '</div></div>';

    h += '<div class="card"><h3>柱状图对比<span class="more">柱顶为各维度数值（1~5 分）</span></h3>' +
      CH.vbar(ns, series) + CH.legend(series) +
      '<div class="hint" style="margin-top:8px">每根柱顶标注该对象在该能力项上的<b>总分（加权）</b>；柱宽随对象数量自适应，对象较多时可横向滚动查看。</div>' +
      (kind === 'team' ? basisNote(objs.reduce(function (acc, o) { return acc.concat(o.members || []); }, [])) : '') +
      '</div>';
    h += '<div class="card"><h3>明细数据<span class="more">口径：总分（加权）</span></h3>' + multiTable(objs) +
      '<div class="hint" style="margin-top:8px">明细数据随「下载对比分析结果」一并导出为 PDF。</div></div>';

    h += A.alert('warn', '<b>使用边界：</b>对比结果仅用于<b>发展诊断</b>，不得用于个人排名、绩效评价或薪酬决策。' +
      '群体均值在样本量 &lt; ' + TEAM_MIN + ' 人时不展示；参与对比的个体需报告已生成。');
    return h;
  }

  A.on('cmpMode', function (k) { S.cmp.mode = k; A.go('compare'); });
  /* 历史数据对比的二级页签：个人 / 团队 */
  A.on('cmpHistTab', function (t) { S.cmp.histTab = t === 'team' ? 'team' : 'person'; A.render(); });
  A.on('cmpA', function (v) { if (v) { S.cmp.a = v; A.render(); } });
  A.on('cmpTeamPick', function (v) { if (v) { S.cmp.orgA = v; } });
  /* 组织架构逐级选择：修改第 lv 级后，其下级选择作废 */
  A.on('cmpNav', function (v, el) {
    var mode = el.getAttribute('data-mode') || 'person';
    var lv = parseInt(el.getAttribute('data-lv'), 10) || 0;
    var nav = (S.cmp.nav[mode] || []).slice(0, lv);
    if (v) nav.push(v);
    S.cmp.nav[mode] = nav;
    A.render();
  });
  /* 模糊搜索：只刷新结果区，避免输入框失焦 */
  A.on('cmpKw', function (v, el) {
    var mode = el.getAttribute('data-mode') || 'person';
    S.cmp.kw[mode] = v;
    var box = document.getElementById('cmp-kw-res');
    if (box) box.innerHTML = kwListHtml(mode);
  });
  function addPick(mode, key) {
    var list = (mode === 'team' ? S.cmp.multiOrg : S.cmp.multi).slice();
    if (list.indexOf(key) >= 0) return false;
    if (list.length >= MAX_MULTI) { A.toast('最多选择 ' + MAX_MULTI + (mode === 'team' ? ' 个对比团队' : ' 名对比个体'), 'warn'); return false; }
    list.push(key);
    if (mode === 'team') { S.cmp.multiOrg = list; S.cmp.orgUser = true; }
    else { S.cmp.multi = list; S.cmp.multiUser = true; }
    return true;
  }
  A.on('cmpPersonAdd', function (id) { if (addPick('person', id)) A.render(); });
  A.on('cmpOrgAdd', function (org) { if (addPick('team', org)) A.render(); });
  /* 候选行「添加 / 已选」标签：点击在两种状态间切换（两种检索方式共用） */
  function togglePick(mode, key, el) {
    var list = (mode === 'team' ? S.cmp.multiOrg : S.cmp.multi).slice();
    var i = list.indexOf(key);
    if (i >= 0) {
      /* 已选 → 取消选择（允许移除到 0 个，回到空白态） */
      list.splice(i, 1);
    } else {
      if (list.length >= MAX_MULTI) {
        A.toast('最多选择 ' + MAX_MULTI + (mode === 'team' ? ' 个对比团队' : ' 名对比个体'), 'warn');
        return;
      }
      list.push(key);
    }
    if (mode === 'team') { S.cmp.multiOrg = list; S.cmp.orgUser = true; }
    else { S.cmp.multi = list; S.cmp.multiUser = true; }
    /* 若点击来自模糊搜索结果，整页重绘后把焦点还给搜索框，便于连续检索 */
    var fromKw = !!(el && el.closest && el.closest('#cmp-kw-res'));
    A.render();
    if (fromKw) {
      var again = document.getElementById('cmp-kw');
      if (again) {
        again.focus();
        var n = again.value.length;
        try { again.setSelectionRange(n, n); } catch (e) { /* 忽略 */ }
      }
    }
  }
  A.on('cmpPersonPick', function (id, el) { if (id) togglePick('person', id, el); });
  A.on('cmpOrgPick', function (org, el) { if (org) togglePick('team', org, el); });
  A.on('cmpPersonAddNode', function () {
    var items = nodeItems('person').items, n = 0;
    items.forEach(function (u) { if (addPick('person', u.id)) n++; });
    A.toast(n ? '已添加 ' + n + ' 名成员' : '已达上限或已全部在对比名单中', n ? 'ok' : 'warn');
    A.render();
  });
  A.on('cmpOrgAddNode', function () {
    var items = nodeItems('team').items, n = 0;
    items.forEach(function (o) { if (addPick('team', o)) n++; });
    A.toast(n ? '已添加 ' + n + ' 个团队' : '已达上限或已全部在对比名单中', n ? 'ok' : 'warn');
    A.render();
  });
  A.on('cmpMultiToggle', function (id) {
    var m = (S.cmp.multi || []).slice();
    var i = m.indexOf(id);
    if (i >= 0) {
      /* 允许移除到 0 个：回到空白态 */
      m.splice(i, 1);
    } else {
      if (m.length >= MAX_MULTI) { A.toast('最多选择 ' + MAX_MULTI + ' 名对比个体', 'warn'); return; }
      m.push(id);
    }
    S.cmp.multi = m;
    S.cmp.multiUser = true;
    A.render();
  });
  A.on('cmpMultiClear', function () {
    S.cmp.multi = [];
    S.cmp.multiUser = true;
    S.cmp.nav.person = [];
    S.cmp.kw.person = '';
    A.render();
  });
  A.on('cmpMultiTeam', function () { A.actions.cmpPersonAddNode(); });
  A.on('cmpOrgToggle', function (org) {
    var m = (S.cmp.multiOrg || []).slice();
    var i = m.indexOf(org);
    if (i >= 0) {
      /* 允许移除到 0 个：回到空白态 */
      m.splice(i, 1);
    } else {
      if (m.length >= MAX_MULTI) { A.toast('最多选择 ' + MAX_MULTI + ' 个对比团队', 'warn'); return; }
      m.push(org);
    }
    S.cmp.multiOrg = m;
    S.cmp.orgUser = true;
    A.render();
  });
  A.on('cmpOrgClear', function () {
    S.cmp.multiOrg = [];
    S.cmp.orgUser = true;
    S.cmp.nav.team = [];
    S.cmp.kw.team = '';
    A.render();
  });
  A.on('exportCompare', function () {
    A.logAudit('导出对比分析', '对比分析图表');
    A.toast('已导出 PNG', 'ok');
  });

  /* ---------------- 下载对比分析结果（PDF） ---------------- */
  function cssText() {
    var out = '', links = '';
    var styles = document.querySelectorAll('style');
    for (var i = 0; i < styles.length; i++) out += styles[i].textContent || '';
    var ls = document.querySelectorAll('link[rel="stylesheet"]');
    for (var j = 0; j < ls.length; j++) links += '<' + 'link rel="stylesheet" href="' + ls[j].href + '">';
    return { inline: out, links: links };
  }
  /* 水印层：与个人报告导出使用同一水印（斜向平铺）
     每个水印单元两行：第一行固定水印文字，第二行下载者工号/姓名 */
  function wmLayer(text, who, n) {
    var s = '';
    for (var i = 0; i < (n || 24); i++) {
      s += '<span>' + esc(text) + (who ? '<em>' + esc(who) + '</em>' : '') + '</span>';
    }
    return '<div class="wm-layer" aria-hidden="true">' + s + '</div>';
  }
  /* 抓取当前页面正文，去掉按钮、下拉、输入框等交互控件（PDF 中不需要） */
  function mainSnapshot() {
    var main = document.querySelector('#app .main');
    if (!main) return '';
    var c = main.cloneNode(true);
    var kill = c.querySelectorAll('button,select,input,textarea,a[data-act],.pk-col,.toolbar .seg,' +
      '.page-head,.cmp-dl');
    for (var i = kill.length - 1; i >= 0; i--) {
      if (kill[i].parentNode) kill[i].parentNode.removeChild(kill[i]);
    }
    return c.innerHTML;
  }
  function pdfTitle() {
    if (S.route === 'history') {
      return '历史数据对比 · ' + (S.hist && S.hist.tab === 'team' ? '团队/部门历史对比' : '个体历史对比');
    }
    var m = MODES.filter(function (x) { return x.k === S.cmp.mode; })[0];
    return '对比分析 · ' + (m ? m.t : '对比分析');
  }
  var PRINT_CSS = [
    'body{background:#f4f6f9}',
    '.rp-bar{position:sticky;top:0;z-index:60;background:#1f4e79;color:#fff;height:48px;display:flex;align-items:center;padding:0 18px;gap:10px;font-size:13.5px}',
    '.rp-bar b{font-size:15px}',
    '.rp-bar .sp{flex:1}',
    '.rp-bar button{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:4px;padding:5px 12px;font-size:13px;cursor:pointer}',
    '.rp-bar button:hover{background:rgba(255,255,255,.26)}',
    '.rp-main{max-width:1060px;margin:0 auto;padding:18px 20px 60px}',
    '.rp-tip{max-width:1060px;margin:14px auto 0;padding:0 20px;font-size:12.5px;color:#7b8794;line-height:1.8}',
    '.rp-head{max-width:1060px;margin:0 auto;padding:16px 20px 0}',
    '.rp-head h1{margin:0;font-size:21px;color:#1f4e79}',
    '.rp-head .meta{font-size:12.5px;color:#52606d;margin-top:6px;line-height:1.8}',
    '.report>.wm-layer span em{display:block;font-style:normal;font-size:15px;font-weight:600;letter-spacing:1px;margin-top:3px;color:#1f4e79}',
    '@media print{.rp-bar,.rp-tip{display:none!important}body{background:#fff}.rp-main{padding:0;max-width:none}' +
      '.rp-head{padding:0;max-width:none}.report{overflow:visible!important}' +
      '.report>.wm-layer{opacity:.08;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.card{break-inside:avoid;page-break-inside:avoid}}'
  ].join('\n');
  var PRINT_JS = [
    'document.addEventListener("click",function(e){',
    '  var t=e.target.closest("[data-act]");if(!t)return;',
    '  var act=t.getAttribute("data-act");',
    '  if(act==="printWin"){window.print();return;}',
    '  if(act==="closeWin"){window.close();return;}',
    '});',
    'window.addEventListener("load",function(){setTimeout(function(){try{window.print();}catch(err){}},700);});'
  ].join('\n');

  A.on('exportComparePdf', function () {
    /* 未选满对比对象时没有可导出的结果 */
    if (S.route === 'compare' && S.cmp.mode === 'multi-person' && (S.cmp.multi || []).length < MIN_MULTI) {
      A.toast('请先选择至少 ' + MIN_MULTI + ' 名对比个体，再下载对比分析结果', 'warn'); return;
    }
    if (S.route === 'compare' && S.cmp.mode === 'multi-team' && (S.cmp.multiOrg || []).length < MIN_MULTI) {
      A.toast('请先选择至少 ' + MIN_MULTI + ' 个对比团队，再下载对比分析结果', 'warn'); return;
    }
    var body = mainSnapshot();
    if (!body) { A.toast('当前页面没有可导出的内容', 'err'); return; }
    var title = pdfTitle();
    var wm = global.watermarkText ? global.watermarkText() : '内部机密';
    var who = global.downloaderText ? global.downloaderText() : A.ident().name;
    var me = A.ident();
    var meta = '导出人：' + esc(me.name) + '（' + esc(me.role) + '）　｜　导出时间：2026-12-11 ' + A.nowTime() +
      '　｜　范围：' + esc(scope().label) + '　｜　口径：总分（加权）' +
      '';
    var css = cssText();
    var doc = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + esc(title) + '</title>' + css.links +
      '<style>' + css.inline + '\n' + PRINT_CSS + '</style></head><body>' +
      '<div class="rp-bar"><b>' + esc(title) + '</b><span>PDF · 新窗口打开</span><span class="sp"></span>' +
      '<button data-act="printWin">另存为 PDF（打印）</button>' +
      '<button data-act="closeWin">关闭本页</button></div>' +
      '<div class="rp-tip">在打印窗口中将「目标打印机」选择为<b>另存为 PDF</b> 即可保存 PDF 文件；' +
      '若未自动弹出打印窗口，可点击右上角「另存为 PDF（打印）」。</div>' +
      '<div class="rp-head"><h1>' + esc(title) + '</h1><div class="meta">' + meta + '</div></div>' +
      '<div class="rp-main"><div class="report">' + wmLayer(wm, who, 90) + body + '</div></div>' +
      '<script>' + PRINT_JS + '<\/script></body></html>';
    var w = null;
    try { w = window.open('', '_blank'); } catch (e) { w = null; }
    if (!w || !w.document) { A.toast('浏览器拦截了新窗口，请允许弹出窗口后重试', 'warn'); return; }
    w.document.open();
    w.document.write(doc);
    w.document.close();
    try { w.focus(); } catch (e2) {}
    A.logAudit('下载对比分析结果', title + ' · PDF · 下载者 ' + who, true);
    S.exportLogs.unshift({
      t: '12-11 ' + A.nowTime().slice(0, 5), who: me.name,
      kind: '对比分析结果', fmt: 'PDF', scope: title, wm: wm + ' + 下载者：' + who
    });
    A.toast('已生成对比分析结果 PDF，在打印窗口选择「另存为 PDF」即可保存', 'ok');
  });

  /* 登录 / 切换账号后清空对比对象：进入对比分析时为空白 */
  function resetSelection() {
    S.cmp.multi = [];
    S.cmp.multiOrg = [];
    S.cmp.multiUser = true;
    S.cmp.orgUser = true;
    S.cmp.nav = { person: [], team: [] };
    S.cmp.kw = { person: '', team: '' };
  }
  ['ssoLogin', 'pickAccount', 'switchAccount'].forEach(function (name) {
    var orig = A.actions[name];
    if (!orig) return;
    A.actions[name] = function () { resetSelection(); return orig.apply(this, arguments); };
  });

  /* ---------------- 下属测评结果 ----------------
     筛选方式（两种模式，均需选择测评项目，测评项目一次只能选一个）：
     · 按部门 + 岗位：部门可多选（含下级班组）、岗位可多选
     · 按姓名检索：姓名 / 工号模糊搜索，命中的人可多选
     筛选后立即展示命中人员：报告状态（已生成 / 待生成）+ 在线查看 / 下载报告按钮，
     即原「成员详细结果」整块上移，改名为「详细结果」
     再往下保留：团队整体口径分析、团队均值雷达图、成员雷达图（成员雷达图只展示总分）
     · 不同测评项目参加的人不同，每次项目生成的报告也不同，因此成员、报告状态与得分均按所选项目取数
     · 不展示团队均值与公司均值的对比 */

  if (S.teamMember === undefined) S.teamMember = null;
  var SUB_KIND = '个人360度评估报告（完整版）';

  /* ---------- 筛选状态 ---------- */
  function trState() {
    if (!S.tr) S.tr = { orgs: [], poss: [], cid: '', uids: [] };
    if (!S.tr.orgs) S.tr.orgs = [];
    if (!S.tr.poss) S.tr.poss = [];
    if (!S.tr.uids) S.tr.uids = [];
    /* excluded：被点 ✕ 剔除的人员；mselOpen：当前展开的下拉；mselKw：下拉内搜索词 */
    if (!S.tr.excluded) S.tr.excluded = [];
    /* orgsOff：被单独取消的部门节点（含其下级），用于「勾选上级 → 下级全选；取消某个下级 → 上级半选」 */
    if (!S.tr.orgsOff) S.tr.orgsOff = [];
    if (!S.tr.mselKw) S.tr.mselKw = {};
    if (S.tr.mselOpen === undefined) S.tr.mselOpen = '';
    /* nbSel：当前选中的九宫格；nbFb：缺数据者是否改用最近一期已授权的往期 360 数据 */
    if (S.tr.nbFb === undefined) S.tr.nbFb = false;
    return S.tr;
  }
  /* 某测评项目下、可见范围内的全部被评价者（带该期的组织 / 岗位 / 职级） */
  function poolOfCid(cid) {
    var out = [], H = global.Hist;
    if (isCurCid(cid)) {
      scope().members.forEach(function (u) {
        if (!DB.SCORES[u.id]) return;
        out.push({ u: u, org: u.org, pos: u.pos, level: u.level });
      });
      return out;
    }
    if (!H) return out;
    var allow = null;
    if (!isHr()) {
      allow = {};
      (A.hasRole('up') ? V.subsOf(me().user) : [A.user(me().user)]).forEach(function (x) { allow[x.id] = 1; });
    }
    H.participants(cid).forEach(function (u) {
      if (allow && !allow[u.id]) return;
      var sn = H.snap(u.id, cid);
      if (!sn) return;
      out.push({ u: u, org: sn.org, pos: sn.pos, level: sn.level });
    });
    return out;
  }
  function uniqOf(arr) {
    var seen = {}, out = [];
    arr.forEach(function (x) { if (x && !seen[x]) { seen[x] = 1; out.push(x); } });
    return out;
  }
  /* 组织架构：部门名 → 其完整上级链（含自身），用于「选上级 = 含全部下级」的精确匹配 */
  var ORG_ANC = (function () {
    var map = {};
    (function walk(nodes, anc) {
      nodes.forEach(function (n) {
        var a = anc.concat([n.name]);
        map[n.name] = a;
        if (n.children && n.children.length) walk(n.children, a);
      });
    })(DB.ORG, []);
    return map;
  })();
  /* 组织架构节点索引：部门名 → 树节点（用于级联与三态计算） */
  var ORG_NODE = (function () {
    var map = {};
    (function walk(nodes) {
      nodes.forEach(function (n) {
        map[n.name] = n;
        if (n.children && n.children.length) walk(n.children);
      });
    })(DB.ORG, []);
    return map;
  })();
  /* 某部门节点及其全部下级名称（自身 + 全部后代） */
  function orgWithKids(name) {
    var node = ORG_NODE[name], res = [];
    if (!node) return [name];
    (function walk(n) {
      res.push(n.name);
      (n.children || []).forEach(walk);
    })(node);
    return res;
  }
  /* 组织级联：有效命中的部门集合 = 已勾选节点及其全部下级 － 被单独取消的节点及其全部下级 */
  function trOrgEff() {
    var st = trState(), on = {}, off = {};
    st.orgs.forEach(function (n) { orgWithKids(n).forEach(function (x) { on[x] = 1; }); });
    st.orgsOff.forEach(function (n) { orgWithKids(n).forEach(function (x) { off[x] = 1; }); });
    var eff = {};
    Object.keys(on).forEach(function (k) { if (!off[k]) eff[k] = 1; });
    return eff;
  }
  /* 节点三态：on（全选）/ ind（半选）/ off（未选） */
  function trNodeState(n, eff) {
    var kids = n.children || [];
    var self = !!eff[n.name];
    if (!kids.length) return self ? 'on' : 'off';
    var kOn = 0, kInd = 0;
    kids.forEach(function (c) {
      var s2 = trNodeState(c, eff);
      if (s2 === 'on') kOn++; else if (s2 === 'ind') kInd++;
    });
    if (self && kOn === kids.length) return 'on';
    if (!self && kOn === 0 && kInd === 0) return 'off';
    return 'ind';
  }
  /* 渲染后把半选节点的真实 indeterminate 置上（innerHTML 字符串里写不了这个属性） */
  A.afterRender(function () {
    var els = document.querySelectorAll('#app .msel input[data-ind="1"]');
    for (var i = 0; i < els.length; i++) els[i].indeterminate = true;
  });
  /* 部门选项：按组织架构树分级输出（带缩进层级），只保留当前项目下有人参与的分支 */
  function orgOptsOf(pool) {
    var have = {};
    pool.forEach(function (m) { have[m.org] = 1; });
    var out = [];
    (function walk(nodes, depth) {
      nodes.forEach(function (n) {
        var sub = (function has(x) {
          if (have[x.name]) return true;
          return (x.children || []).some(has);
        })(n);
        if (!sub) return;
        out.push({ v: n.name, t: n.name, depth: depth, has: !!(n.children && n.children.length) });
        if (n.children && n.children.length) walk(n.children, depth + 1);
      });
    })(DB.ORG, 0);
    /* 兜底：历史快照里出现、但不在当前组织架构树中的部门 */
    var seen = {};
    out.forEach(function (o) { seen[o.v] = 1; });
    pool.forEach(function (m) {
      if (!seen[m.org]) { seen[m.org] = 1; out.push({ v: m.org, t: m.org, depth: 0, has: false, orphan: true }); }
    });
    return out;
  }
  function posOptsOf(pool) {
    return uniqOf(pool.map(function (m) { return m.pos; })).map(function (x) { return { v: x, t: x, depth: 0 }; });
  }
  function usrOptsOf(pool) {
    return pool.map(function (m) {
      return { v: m.u.id, t: m.u.name, depth: 0, sub: m.u.no + ' · ' + m.org + ' · ' + m.pos };
    });
  }
  /* 命中人员：
     · 部门（按组织架构级联，勾选上级含全部下级；被单独取消的下级不计入）+ 岗位 → 两者之间取交集
     · 人员检索 → 与「部门 + 岗位」的结果是**累加（并集）**关系：在部门/岗位结果之外**追加**指定人员，
       不会把前面按部门 + 岗位筛出来的人删掉
     · 已点 ✕ 剔除的人员不再计入 */
  function filteredMembers() {
    var st = trState(), pool = poolOfCid(st.cid);
    var eff = st.orgs.length ? trOrgEff() : null;
    var hasOrgPos = st.orgs.length > 0 || st.poss.length > 0;
    var byOrgPos = pool.filter(function (m) {
      if (eff && !eff[m.org]) return false;
      if (st.poss.length && st.poss.indexOf(m.pos) < 0) return false;
      return true;
    });
    var list;
    if (!hasOrgPos && !st.uids.length) list = pool.slice();
    else if (!st.uids.length) list = byOrgPos;
    else if (!hasOrgPos) list = pool.filter(function (m) { return st.uids.indexOf(m.u.id) >= 0; });
    else {
      /* 并集：先保留部门 + 岗位结果，再把指定人员追加到末尾（同一人不重复） */
      var seen = {};
      list = [];
      byOrgPos.forEach(function (m) { seen[m.u.id] = 1; list.push(m); });
      pool.forEach(function (m) {
        if (!seen[m.u.id] && st.uids.indexOf(m.u.id) >= 0) { seen[m.u.id] = 1; list.push(m); }
      });
    }
    if (!st.excluded.length) return list;
    return list.filter(function (m) { return st.excluded.indexOf(m.u.id) < 0; });
  }
  /* 当前项目下某类筛选的可选项（org 部门树 / pos 岗位 / usr 人员） */
  function trOpts(kind) {
    var pool = poolOfCid(trState().cid);
    return kind === 'org' ? orgOptsOf(pool) : (kind === 'pos' ? posOptsOf(pool) : usrOptsOf(pool));
  }
  function trSelOf(st, kind) {
    return kind === 'org' ? st.orgs : (kind === 'pos' ? st.poss : st.uids);
  }
  /* ---------- 下拉多选组件（部门 / 岗位） ----------
     kind: 'org' | 'pos'；结构：触发器（回显已选）+ 展开面板（搜索框 + 复选列表 + 清空/完成） */
  function trMselValText(sel, kind, items) {
    if (!sel.length) {
      return kind === 'org' ? '请选择部门（可多选）' : (kind === 'pos' ? '请选择岗位（可多选）' : '请选择人员（可多选）');
    }
    var lab = function (v) {
      var hit = (items || []).filter(function (x) { return x.v === v; })[0];
      return hit ? hit.t : v;
    };
    if (sel.length <= 2) return sel.map(lab).join('、');
    return '已选 ' + sel.length + (kind === 'usr' ? ' 人' : ' 项');
  }
  function trMselListHtml(kind, items, sel) {
    var st = trState(), kw = (st.mselKw && st.mselKw[kind]) || '';
    var list = items.filter(function (x) {
      return !kw || x.t.indexOf(kw) >= 0 || (x.sub && x.sub.indexOf(kw) >= 0);
    });
    if (!list.length) return '<div class="msel-empty">无匹配项</div>';
    var chg = kind === 'org' ? 'trFOrg' : (kind === 'pos' ? 'trFPos' : 'trFUsr');
    /* 部门按组织架构三态渲染：勾选上级 → 下级自动显示为已勾选；取消某个下级 → 上级显示半选 */
    var eff = kind === 'org' ? trOrgEff() : null;
    return list.map(function (x) {
      var on, ind = false;
      if (kind === 'org') {
        var node = ORG_NODE[x.v];
        var s2 = node ? trNodeState(node, eff) : (sel.indexOf(x.v) >= 0 ? 'on' : 'off');
        on = s2 === 'on'; ind = s2 === 'ind';
      } else {
        on = sel.indexOf(x.v) >= 0;
      }
      var pad = x.depth ? ' style="padding-left:' + (10 + x.depth * 18) + 'px"' : '';
      var pre = (kind === 'org' && x.depth)
        ? '<span style="color:#9aa5b1">' + (x.has ? '▾ ' : '└ ') + '</span>' : '';
      return '<label class="msel-opt"' + pad + '><input type="checkbox" ' + (on ? 'checked' : '') +
        (ind ? ' data-ind="1"' : '') +
        ' data-change="' + chg + '" data-arg="' + esc(x.v) + '">' +
        '<span>' + pre + esc(x.t) +
        (ind ? '<span style="font-size:11.5px;color:#7b8794">　部分</span>' : '') +
        (x.sub ? '<span style="color:#7b8794;font-size:12px">　' + esc(x.sub) + '</span>' : '') +
        '</span></label>';
    }).join('');
  }
  function trMselHtml(kind, items, sel) {
    var st = trState();
    var open = st.mselOpen === kind;
    sel = sel || [];
    var ph = kind === 'org' ? '搜索部门名称' : (kind === 'pos' ? '搜索岗位名称' : '搜索姓名 / 工号 / 部门');
    return '<div class="msel' + (open ? ' on' : '') + '" data-kind="' + kind + '" style="max-width:none">' +
      '<div class="msel-trig" data-act="trMsel" data-arg="' + kind + '">' +
        '<span class="msel-val' + (sel.length ? '' : ' ph') + '" id="tr-msel-val-' + kind + '">' + esc(trMselValText(sel, kind, items)) + '</span>' +
        '<span class="msel-arrow"></span></div>' +
      (open ? '<div class="msel-panel">' +
        '<input type="text" class="msel-kw" data-input="trMselKw" data-kind="' + kind + '" value="' + esc((st.mselKw && st.mselKw[kind]) || '') + '" placeholder="' + ph + '">' +
        '<div class="msel-list" id="tr-msel-list-' + kind + '">' + trMselListHtml(kind, items, sel) + '</div>' +
        '<div class="msel-foot"><a data-act="trMselClear" data-arg="' + kind + '">清空已选</a>' +
          '<span class="msel-cnt" id="tr-msel-cnt-' + kind + '">已选 ' + sel.length + (kind === 'usr' ? ' 人' : ' 项') + '</span>' +
          '<button class="btn sm primary" data-act="trMselDone" data-arg="' + kind + '">完成</button></div>' +
      '</div>' : '') +
      '</div>';
  }

  /* ---------- 个体视角：某位下属的历年测评报告目录 + 历次测评情况 ---------- */
  function subMemberView(uid) {
    var H = global.Hist, u = A.user(uid);
    var cys = H ? H.cyclesOf(uid) : [];
    var gen = cys.filter(function (c) { return repGenCid(uid, c.id); });
    var vis = cys.filter(function (c) { return visCid(uid, c.id); });
    var last = cys[0] || null;

    var h = A.pageHead('下属测评结果 · ' + esc(u.name),
      esc(u.org + ' · ' + u.pos + ' · ' + u.level) + '　｜　个体视角：历次测评情况与报告',
      btn('返回筛选结果', 'clearSub', null, 'primary'));

    h += A.alert('info', '<b>当前为个体视角：</b>展示 <b>' + esc(u.name) + '</b> 历次参加 360 测评的情况与报告' +
      '（不区分部门与岗位，按期次倒序）；如需回到「部门 + 岗位 + 测评项目」的筛选结果，' +
      '请点击右上角<b>「返回筛选结果」</b>。');

    var lastRep = last ? repOfCid(uid, last.id) : null;
    var lastSt = !last ? '—' : (!repGenCid(uid, last.id) ? '待生成' : (visCid(uid, last.id) ? '已生成 · 已授权' : '已生成 · 待授权'));
    h += A.alert('info', '<b>报告概览：</b>该下属共参评 <b>' + cys.length + '</b> 期，已生成报告 <b>' + gen.length + '</b> 份' +
      (gen.length < cys.length ? '（有 ' + (cys.length - gen.length) + ' 期报告尚未生成）' : '') +
      (vis.length < gen.length ? '，其中 <b>' + (gen.length - vis.length) + '</b> 份<b>待授权</b>（授权后才能查看、下载）' : '') + '；' +
      (last ? '最新一期为 <b>' + esc(last.short + ' 年 · ' + last.name) + '</b>，报告状态 <b>' + esc(lastSt) + '</b>' : '暂无参评记录') +
      '。各期报告可在下方目录中<b>查看报告详情</b>（新窗口打开）或<b>下载报告</b>。');

    h += '<div class="card"><h3>一、历年测评报告目录<span class="more">' + esc(u.name) + ' · 共 ' + cys.length + ' 份</span></h3>';
    if (!cys.length) {
      h += '<div class="empty">该成员暂无参评记录</div></div>';
    } else {
      h += table([{ label: '年度' }, { label: '测评项目' }, { label: '报告类型' }, { label: '测评时间' },
        { label: '能力模型 / 题本' }, { label: '当期组织·职级·岗位' }, { label: '报告状态' }, { label: '操作', act: 1 }],
        cys.map(function (c) {
          var snap = H.snap(uid, c.id);
          var issued = repGenCid(uid, c.id);
          var visible = visCid(uid, c.id);
          var st = !issued ? tag('待生成', 'gray')
            : (visible ? tag('已生成', 'ok') + ' ' + tag('已授权', 'info') : tag('已生成', 'ok') + ' ' + tag('待授权', 'warn'));
          var rc = isCurCid(c.id) ? A.repOf(c.id, uid) : null;
          if (visible && rc && rc.rev > 1) st += ' <span class="tag info">第 ' + rc.rev + ' 版</span>';
          var arg = uid + (isCurCid(c.id) ? '' : '|' + c.id);
          var ops = !issued
            ? '<span style="color:#c3cbd5">—</span>'
            : (visible
              ? '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
                link('查看报告详情', 'openSubReport', arg) + btn('下载报告', 'dlSubReport', arg, 'sm') + '</div>'
              : '<span style="color:#7b8794;font-size:12.5px">待授权</span>');
          return [
            '<b>' + esc(c.short) + ' 年</b>' + (isCurCid(c.id) ? ' ' + tag('本期', 'info') : ''),
            esc(c.name), esc(SUB_KIND), esc(c.period),
            esc(c.model + ' / ' + c.qb),
            snap ? esc(snap.org + '·' + snap.level + '·' + snap.pos) : '—',
            st, ops
          ];
        })) +
        '<div class="hint" style="margin-top:10px">往期报告按当期能力模型与题本版本出具，未在所有期次设置的能力项在报告中标注「该期未设此项」；' +
        '「查看报告详情」在新窗口打开，不覆盖本页；报告状态为「待生成」的期次暂无报告，操作列无可选操作项；' +
        '状态为「待授权」的期次需等 HR 在「报告管理」中授权后才能查看、下载。</div></div>';
    }

    h += '<div class="card"><h3>二、历次测评情况<span class="more">' + esc(u.name) + ' · 跨期趋势、评估概览与明细数据</span></h3>' +
      '<div class="hint">以下内容与「历史数据对比」口径一致，展示该下属历次 360 测评的总分（加权）/ 自评变化、' +
      '各期能力趋势、评估概览与明细数据；可在上方「参与对比的期次」中增减期次。</div></div>';
    h += global.HistoryView ? global.HistoryView.personPanel(uid, { embed: true }) : '';

    h += A.alert('warn', '<b>使用边界：</b>本页数据仅用于<b>发展诊断与培养效果跟踪</b>，不得用于个人排名、绩效评价或薪酬决策。');
    return h;
  }

  A.on('pickSub', function (uid) {
    if (!uid) return;
    var ids = scope().members.map(function (x) { return x.id; });
    if (ids.indexOf(uid) < 0) { A.toast('该成员不在你的可见范围内', 'err'); return; }
    S.teamMember = uid;
    A.render();
  });
  A.on('clearSub', function () { S.teamMember = null; A.render(); });

  /* ---------- 筛选动作 ---------- */
  /* ---------- 下拉多选动作 ---------- */
  A.on('trMsel', function (kind) {
    var st = trState();
    st.mselOpen = (st.mselOpen === kind) ? '' : kind;
    A.render();
    if (st.mselOpen) {
      var inp = document.querySelector('.msel[data-kind="' + kind + '"] .msel-kw');
      if (inp) inp.focus();
    }
  });
  A.on('trMselDone', function () { trState().mselOpen = ''; A.render(); });
  /* 面板内搜索：只重绘列表，保持输入框焦点 */
  A.on('trMselKw', function (v, el) {
    var st = trState(), kind = el.getAttribute('data-kind');
    st.mselKw[kind] = el.value || '';
    var box = document.getElementById('tr-msel-list-' + kind);
    if (box) box.innerHTML = trMselListHtml(kind, trOpts(kind), trSelOf(st, kind));
  });
  A.on('trMselClear', function (kind) {
    var st = trState();
    if (kind === 'org') { st.orgs = []; st.orgsOff = []; } else if (kind === 'pos') st.poss = []; else st.uids = [];
    A.render();
  });
  /* 部门级联：勾选上级 → 其全部下级自动同步勾选；取消上级 → 其全部下级同步取消；
     单独取消某个下级 → 该下级及其下级取消，上级显示半选 */
  A.on('trFOrg', function (x, el) {
    var st = trState(), self = orgWithKids(x);
    if (el.checked) {
      if (st.orgs.indexOf(x) < 0) st.orgs.push(x);
      /* 重新勾选上级时，其下级此前被单独取消的记录一并清除 */
      st.orgsOff = st.orgsOff.filter(function (o) { return self.indexOf(o) < 0; });
    } else {
      st.orgs = st.orgs.filter(function (o) { return self.indexOf(o) < 0; });
      if (st.orgsOff.indexOf(x) < 0) st.orgsOff.push(x);
    }
    A.render();
  });
  A.on('trFPos', function (x, el) {
    var st = trState(), i = st.poss.indexOf(x);
    if (el.checked && i < 0) st.poss.push(x);
    if (!el.checked && i >= 0) st.poss.splice(i, 1);
    A.render();
  });
  A.on('trFUsr', function (uid, el) {
    var st = trState(), i = st.uids.indexOf(uid);
    if (el.checked && i < 0) st.uids.push(uid);
    if (!el.checked && i >= 0) st.uids.splice(i, 1);
    A.render();
  });
  A.on('trClearOrg', function () { trState().orgs = []; A.render(); });
  A.on('trClearPos', function () { trState().poss = []; A.render(); });
  /* ---------- 符合条件人员：点姓名右上角 ✕ 剔除 / 恢复 ---------- */
  A.on('trExclude', function (uid) {
    var st = trState();
    if (st.excluded.indexOf(uid) < 0) st.excluded.push(uid);
    A.toast('已剔除：' + A.uname(uid), 'ok');
    A.render();
  });
  A.on('trRestoreAll', function () { trState().excluded = []; A.render(); });
  A.on('trReset', function () {
    var st = trState();
    st.orgs = []; st.orgsOff = []; st.poss = []; st.uids = [];
    st.excluded = []; st.mselOpen = ''; st.mselKw = {};
    A.render();
  });
  /* 点击下拉面板外部时自动收起 */
  document.addEventListener('click', function (e) {
    var st = S.tr;
    if (!st || !st.mselOpen) return;
    if (e.target.closest && e.target.closest('.msel')) return;
    if (e.target.closest && e.target.closest('[data-act="trMsel"]')) return;
    st.mselOpen = '';
    /* 点的是表单控件时先不重绘：change 在 click 之后才派发，整页重绘会把控件从 DOM 摘掉，
       导致 change 冒泡不到 document、事件委托收不到 */
    /* 仅「点击后会派发 change 的控件」需要跳过：复选框 / 单选 / 下拉 / label（label 会转发 click 给内部复选框）。
       文本输入框点击时不派发 input，可正常收起。 */
    if (e.target.closest && e.target.closest('input[type=checkbox],input[type=radio],select,label')) return;
    A.render();
  });
  A.on('trNbSel', function (v) { trState().nbSel = v; A.render(); });

  /* ---------- 人才九宫格（下属测评结果） ----------
     人群 = 可见范围内、符合上方筛选条件的在职人员（不要求参评所选测评项目）
     360 维度固定取「总分（加权）」，默认取本页所选测评项目；缺数据者分三类说明，
     可勾选改用「最近一期已出具且已授权的往期 360 数据」参与落位；
     不同职级若使用不同分界数值，按分界拆成多张九宫格分别渲染，避免主管级 / 经理级混在一张图里 */
  var NB_HIDE = { u13: 1, u14: 1 };   /* HR / 超级管理员本人不作为盘点对象 */
  var NB_LEVELS = ['组长', '主管', '经理', '总监', 'VP', '高管', '职能'];
  function nbShort(pid) { var c = cycleOf(pid); return c ? c.short : (pid || '—'); }
  /* 可见范围内的在职人员（不要求参评任何项目） */
  function nbPool() {
    var base;
    if (isHr()) base = DB.USERS.filter(function (u) { return u.status === '在职'; });
    else if (A.hasRole('up')) {
      var my = me().user, orgs = V.manageOrgsOf(my), ups = {}, rel = {};
      DB.RELATIONS.forEach(function (r) {
        if (r.by === my) rel[r.subject] = 1;
        if (r.subject === my) (r.up || []).forEach(function (x) { ups[x] = 1; });
      });
      base = DB.USERS.filter(function (u) {
        if (u.status !== '在职' || u.id === my || ups[u.id]) return false;
        return rel[u.id] || orgs.some(function (o) { return u.org === o || u.org.indexOf(o) === 0; });
      });
    } else base = [A.user(me().user)];
    return base.filter(function (u) { return !NB_HIDE[u.id]; })
      .map(function (u) { return { u: u, org: u.org, pos: u.pos, level: u.level }; });
  }
  /* 按当前筛选条件（部门级联 / 岗位 / 人员累加 / 已剔除）过滤九宫格人群 */
  function nbPoolFiltered() {
    var st = trState(), pool = nbPool();
    var eff = st.orgs.length ? trOrgEff() : null;
    var hasOrgPos = st.orgs.length > 0 || st.poss.length > 0;
    var byOrgPos = pool.filter(function (m) {
      if (eff && !eff[m.org]) return false;
      if (st.poss.length && st.poss.indexOf(m.pos) < 0) return false;
      return true;
    });
    var list;
    if (!hasOrgPos && !st.uids.length) list = pool.slice();
    else if (!st.uids.length) list = byOrgPos;
    else if (!hasOrgPos) list = pool.filter(function (m) { return st.uids.indexOf(m.u.id) >= 0; });
    else {
      var seen = {}, out = [];
      byOrgPos.forEach(function (m) { seen[m.u.id] = 1; out.push(m); });
      pool.forEach(function (m) {
        if (!seen[m.u.id] && st.uids.indexOf(m.u.id) >= 0) { seen[m.u.id] = 1; out.push(m); }
      });
      list = out;
    }
    if (st.excluded.length) list = list.filter(function (m) { return st.excluded.indexOf(m.u.id) < 0; });
    return list;
  }
  /* 某人在某期是否参评 */
  function nbPart(uid, cid) {
    if (isCurCid(cid)) return !!DB.SCORES[uid];
    var H = global.Hist;
    return !!(H && H.snap(uid, cid));
  }
  /* 某人在所选测评项目下的 360 数据状态：
     ok 报告已出具且 HR 已授权 ｜ noreport 已参评但报告未出具 ｜ noauth 报告已出具但 HR 未授权 ｜ nopart 未参加该期测评 */
  function nb360State(uid, cid) {
    if (!nbPart(uid, cid)) return 'nopart';
    if (!repGenCid(uid, cid)) return 'noreport';
    if (!A.repSent(cid, uid)) return 'noauth';
    return 'ok';
  }
  /* 全部期次按时间先后排序（历史期次 + 项目列表），用于查找「最近一期往期」 */
  function nbCycleOrder() {
    var H = global.Hist, out = [], seen = {};
    (H ? H.CYCLES : []).forEach(function (c) {
      seen[c.id] = 1;
      out.push({ id: c.id, modelId: c.modelId || null, ts: String(c.period || '').slice(0, 10) || c.id });
    });
    (S.projects || []).forEach(function (p) {
      if (seen[p.id]) return;
      out.push({ id: p.id, modelId: p.modelId || (p.id === DB.PROJECT.id ? DB.PROJECT.modelId : null), ts: p.start || '' });
    });
    out.sort(function (a, b) { return String(a.ts).localeCompare(String(b.ts)); });
    return out;
  }
  /* 早于 basePid、最近一期「参评 + 报告已出具 + 已授权 + 能力模型与轴一致」的 360 期次。
     能力模型不一致的往期一律跳过 —— 不同模型的结果不可混用 */
  function nbFallbackPid(uid, basePid, mid) {
    var ord = nbCycleOrder(), idx = -1;
    for (var i = 0; i < ord.length; i++) if (ord[i].id === basePid) { idx = i; break; }
    if (idx < 0) return null;
    for (var j = idx - 1; j >= 0; j--) {
      var c = ord[j];
      if (mid && c.modelId !== mid) continue;
      if (!nbPart(uid, c.id)) continue;
      if (!repGenCid(uid, c.id)) continue;
      if (!A.repSent(c.id, uid)) continue;
      return c.id;
    }
    return null;
  }
  /* 轴的基准取数期次：
     · 360 轴绑定的能力模型 === 所选测评项目的能力模型 → 直接取所选测评项目（direct）
     · 不一致 → 退回该轴自身配置的固定项目（若其模型与轴一致）
     · 两者都没有 → 该轴本期无数据（problem 说明原因），绝不静默跨模型取数 */
  function nbAxisBase(dim, cid) {
    var NB = global.NineBox;
    if (!dim || dim.src !== '360') return { ext: true, pid: null, mid: null, direct: false, problem: '' };
    var mid = NB.dimModelId(dim);
    var cmid = NB.cycleModelId(cid);
    if (cmid && cmid === mid) return { ext: false, pid: cid, mid: mid, direct: true, problem: '' };
    var own = dim.follow ? '' : (dim.pid || '');
    if (own && NB.cycleModelId(own) === mid) return { ext: false, pid: own, mid: mid, direct: false, problem: '' };
    return { ext: false, pid: '', mid: mid, direct: false,
      problem: '所选测评项目基于「' + (cmid ? A.modelLabel(cmid) : '未知模型') + '」，与本轴绑定的「' + A.modelLabel(mid) +
        '」不一致，且本轴未配置同模型的固定项目' };
  }
  /* 强制某轴取指定期次（保留轴绑定的模型与能力范围） */
  function nbDimOf(dim, pid) {
    var NB = global.NineBox;
    return { src: '360', pid: pid, follow: true, scope: dim.scope, modelId: NB.dimModelId(dim) };
  }
  /* 某人在某轴上的取值：
     本期（基准期次）数据可用 → 直接取；否则改用最近一期已出具且已授权、且能力模型一致的往期数据 */
  function nbAxisVal(uid, dim, base) {
    var NB = global.NineBox;
    if (base.ext) return { v: NB.dimValue(uid, dim, {}), pid: null, st: 'ok', fb: false };
    if (base.problem || !base.pid) return { v: null, pid: null, st: 'na', fb: false, problem: base.problem };
    var st = nb360State(uid, base.pid);
    if (st === 'ok') return { v: NB.dimValue(uid, nbDimOf(dim, base.pid), { pid: base.pid }), pid: base.pid, st: st, fb: false };
    var fp = nbFallbackPid(uid, base.pid, base.mid);
    if (fp) return { v: NB.dimValue(uid, nbDimOf(dim, fp), { pid: fp }), pid: fp, st: st, fb: true };
    return { v: null, pid: null, st: st, fb: false };
  }
  /* 计算某人的落位；任一轴用了往期数据时，badge 标注所用期次 */
  function nbRowOf(cfg, uid, cid) {
    var NB = global.NineBox;
    var bx = nbAxisBase(cfg.x, cid), by = nbAxisBase(cfg.y, cid);
    var vx = nbAxisVal(uid, cfg.x, bx), vy = nbAxisVal(uid, cfg.y, by);
    var cuts = NB.cutsOf(cfg, uid);
    var fb = [];
    [vx, vy].forEach(function (v) { if (v.fb && v.pid && fb.indexOf(v.pid) < 0) fb.push(v.pid); });
    return { uid: uid, user: A.user(uid), p: NB.place(cfg, vx.v, vy.v, cuts), cuts: cuts,
      x: vx, y: vy, fb: fb, badge: fb.map(function (id) { return nbShort(id) + '年'; }).join('/') };
  }
  /* 渲染用配置：把 360 轴固定到实际的基准取数期次，保证标题与模型标注条口径一致 */
  function nbRenderCfg(cfg, cid) {
    var bx = nbAxisBase(cfg.x, cid), by = nbAxisBase(cfg.y, cid);
    return { id: cfg.id, name: cfg.name, cells: cfg.cells, cuts: cfg.cuts, cutsByLevel: cfg.cutsByLevel,
      showNames: cfg.showNames, on: cfg.on, granted: cfg.granted,
      x: bx.ext ? cfg.x : nbDimOf(cfg.x, bx.pid || cfg.x.pid),
      y: by.ext ? cfg.y : nbDimOf(cfg.y, by.pid || cfg.y.pid) };
  }
  /* 按「所用分界数值」分组：分界不同的人群各自渲染一张九宫格 */
  function nbGroups(rows) {
    var map = {}, order = [];
    rows.forEach(function (r) {
      var c = r.cuts, key = c.x.join('/') + '|' + c.y.join('/');
      if (!map[key]) { map[key] = { key: key, cuts: c, levels: {}, rows: [], custom: !!c.custom }; order.push(map[key]); }
      map[key].rows.push(r);
      map[key].levels[c.level] = 1;
    });
    order.forEach(function (g) {
      g.levelTxt = NB_LEVELS.filter(function (l) { return g.levels[l]; }).join('、') || '—';
      g.lvIdx = NB_LEVELS.reduce(function (m, l) { return g.levels[l] ? Math.min(m, NB_LEVELS.indexOf(l)) : m; }, 99);
    });
    order.sort(function (a, b) {
      if (a.custom !== b.custom) return a.custom ? -1 : 1;
      return a.lvIdx - b.lvIdx;
    });
    return order;
  }
  /* 勾选框（旧交互）已改为自动回退：保留动作以兼容历史调用 */
  A.on('trNbFallback', function () { A.render(); });
  /* 点击九宫格中的人员：展示两个维度取值、所用期次、所用分界与落位 */
  A.on('trNbPick', function (uid, el) {
    var NB = global.NineBox;
    var cfg = NB.list().filter(function (x) { return x.id === el.getAttribute('data-cfg'); })[0];
    if (!cfg) return;
    var st = trState(), cid = st.cid, u = A.user(uid);
    var r = nbRowOf(cfg, uid, cid);
    var s = nb360State(uid, cid);
    var bx = nbAxisBase(cfg.x, cid), by = nbAxisBase(cfg.y, cid);
    var stTxt = { ok: tag('报告已出具且已授权', 'ok'), noreport: tag('报告未出具', 'warn'),
      noauth: tag('报告未授权', 'warn'), nopart: tag('未参加本期测评', 'gray') }[s];
    function axisRows(nm, dim, base, val) {
      var rows = [[nm + '维度', esc(NB.dimLabel(dim, base.ext ? {} : { pid: base.pid }))]];
      var mid = NB.dimModelId(dim);
      if (mid) rows.push([nm + '基于能力模型', '<b>' + esc(A.modelLabel(mid)) + '</b>']);
      if (base.problem) rows.push([nm + '口径问题', '<span style="color:#c0392b">' + esc(base.problem) + '</span>']);
      rows.push([nm + '数值', val.v == null ? '无数据' : val.v]);
      if (!base.ext && base.pid) {
        rows.push([nm + '取数期次', val.fb
          ? tag(nbShort(val.pid) + ' 年（往期：最近一期已出具且已授权、且能力模型一致）', 'warn')
          : tag(nbShort(val.pid) + ' 年（本期）', 'info')]);
        if (val.fb) rows.push([nm + '本期状态', { noreport: '报告未出具', noauth: '报告未授权', nopart: '未参加本期测评' }[val.st] || '—']);
      }
      return rows;
    }
    var rows = [['部门 / 岗位', esc(u.org + ' · ' + u.pos)], ['职级', esc(u.level)],
      ['本期（' + esc(nbShort(cid) + ' 年') + '）数据状态', stTxt]]
      .concat(axisRows('横轴', cfg.x, bx, r.x))
      .concat(axisRows('纵轴', cfg.y, by, r.y));
    rows.push(['适用分界', '横轴 ' + r.cuts.x.join(' / ') + '　纵轴 ' + r.cuts.y.join(' / ') +
      (r.cuts.custom ? '（' + esc(r.cuts.level) + '级专用）' : '（默认）')]);
    rows.push(['落位', r.p.cell ? tag(r.p.cell, 'ok') : tag('未落位（缺少维度数据）', 'gray')]);
    A.modal(esc(u.name) + ' · ' + esc(cfg.name), A.kv(rows), btn('关闭', 'closeModal'));
  });
  A.on('teamCidSel', function (v) {
    if (!v) return;
    var st = trState();
    st.cid = v;
    st.orgs = []; st.orgsOff = []; st.poss = []; st.uids = [];
    st.excluded = []; st.mselOpen = ''; st.mselKw = {};
    A.render();
  });

  A.route('team-result', {
    render: function () {
      if (isSelfOnly()) {
        return A.pageHead('部门/团队测评结果', '当前账号无团队查看权限') +
          A.alert('warn', '<b>权限限制：</b>仅 HR 与上级可查看部门/团队测评结果。你可以在「我的报告」「历史对比」中查看本人数据。') +
          btn('返回消息提醒', 'go', 'workbench', 'primary');
      }
      var sc = scope();
      if (!sc.members.length) return A.pageHead('下属测评结果', '暂无数据') + A.alert('warn', '当前账号无可查看对象');
      /* 个体视角 */
      if (S.teamMember && sc.members.map(function (x) { return x.id; }).indexOf(S.teamMember) < 0) S.teamMember = null;
      if (S.teamMember) return subMemberView(S.teamMember);

      var st = trState();
      var cys = cycles();
      if (!cys.length) return A.pageHead('下属测评结果', '暂无测评项目') + A.alert('warn', '当前没有可查看的测评项目');
      if (!st.cid || !cys.some(function (c) { return c.id === st.cid; })) st.cid = cys[0].id;
      var cid = st.cid, cy = cycleOf(cid);

      var pool = poolOfCid(cid);
      var orgOpts = orgOptsOf(pool), posOpts = posOptsOf(pool), usrOpts = usrOptsOf(pool);
      /* 切换项目后清掉已失效的筛选项 */
      st.orgs = st.orgs.filter(function (o) { return orgOpts.some(function (x) { return x.v === o; }); });
      st.orgsOff = st.orgsOff.filter(function (o) { return orgOpts.some(function (x) { return x.v === o; }); });
      st.poss = st.poss.filter(function (x) { return posOpts.some(function (y) { return y.v === x; }); });
      st.uids = st.uids.filter(function (id) { return pool.some(function (m) { return m.u.id === id; }); });

      var hits = filteredMembers();
      var issuedAll = hits.filter(function (m) { return repGenCid(m.u.id, cid); });
      var done = hits.filter(function (m) { return visCid(m.u.id, cid); });
      var tv = meanVecCid(done.map(function (m) { return m.u; }), cid, 'both');
      var ext = V.extreme(tv);

      var h = A.pageHead(isUp() ? '下属测评结果' : '部门/团队测评结果',
        '范围：' + esc(sc.label) + '　｜　按「测评项目 + 部门 + 岗位」筛选，再按人员检索累加',
        btn('进入对比分析', 'go', 'compare', 'primary'));

      /* 一、筛选条件：测评项目 / 部门 / 岗位三类选择并排放在一起 */
      var flab = 'font-size:13px;color:#52606d;margin-bottom:6px;font-weight:600';
      h += '<div class="card"><h3>筛选条件<span class="more">测评项目单选 · 部门 / 岗位 / 人员均可多选</span></h3>' +
        '<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;align-items:start">' +
        '<div><div style="' + flab + '">测评项目</div>' +
        '<select data-change="teamCidSel" style="width:100%">' +
        cys.map(function (c) {
          return '<option value="' + c.id + '"' + (c.id === cid ? ' selected' : '') + '>' +
            esc(c.short + '年 · ' + c.name) + '</option>';
        }).join('') + '</select></div>' +
        '<div><div style="' + flab + '">部门（可多选 · 按组织架构分级 · 勾选上级自动全选下级）</div>' + trMselHtml('org', orgOpts, st.orgs) + '</div>' +
        '<div><div style="' + flab + '">岗位（可多选）</div>' + trMselHtml('pos', posOpts, st.poss) + '</div>' +
        '<div><div style="' + flab + '">人员（可多选 · 姓名 / 工号检索 · 累加）</div>' + trMselHtml('usr', usrOpts, st.uids) + '</div>' +
        '</div>' +
        '<div class="toolbar" style="margin:12px 0 0">' +
        '<span style="font-size:12.5px;color:#7b8794">生效条件：' +
        '项目 <b>' + esc(cy ? cy.short + '年' : '—') + '</b>' +
        ' ｜ 部门 ' + (st.orgs.length ? '<b>' + esc(st.orgs.join('、')) + '</b>（含其下级' +
          (st.orgsOff.length ? '，已排除 ' + esc(st.orgsOff.join('、')) : '') + '）' : '全部') +
        ' ｜ 岗位 ' + (st.poss.length ? '<b>' + esc(st.poss.join('、')) + '</b>' : '全部') +
        ' ｜ 人员 ' + (st.uids.length ? '<b>累加 ' + st.uids.length + ' 人</b>' : '无') + '</span>' +
        '<div class="sp"></div>' + btn('重置筛选', 'trReset', null, 'sm') + '</div>' +
        '<div class="hint" style="margin:8px 0 0">' +
        '· <b>部门 + 岗位</b>：部门按<b>组织架构分级</b>展示（如「一工厂」下设一班 / 二班 / 三班）；' +
        '<b>勾选上级部门，其下级自动同步勾选</b>，取消上级则下级同步取消；单独取消某个下级时，上级显示为<b>半选</b>。' +
        '部门与岗位之间取<b>交集</b>。<br>' +
        '· <b>人员检索</b>：与「部门 + 岗位」的结果是<b>累加（并集）</b>关系——在已按部门 + 岗位筛出的人员之外<b>追加</b>指定人员，' +
        '不会把前面筛出来的人删掉。<br>' +
        '· 未选择任何条件时，默认展示该项目下你的可见范围内全部人员；下方「符合条件人员」会随上方勾选<b>实时变化</b>。' +
        '</div>';

      /* 符合条件人员：姓名右上角带 ✕，点击即剔除 */
      h += '<div style="margin-top:14px;padding-top:14px;border-top:1px dashed var(--line)">' +
        '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">' +
        '<b style="font-size:14px">符合条件人员</b>' +
        '<span style="font-size:12.5px;color:#7b8794">共 ' + hits.length + ' 人 · 点击姓名右上角 ✕ 可把该人从结果中剔除</span>' +
        '<div class="sp" style="flex:1"></div>' +
        (st.excluded.length ? btn('恢复已剔除（' + st.excluded.length + '）', 'trRestoreAll', null, 'sm') : '') +
        '</div>' +
        (hits.length
          ? '<div class="pool-box" style="padding:14px 12px 10px;max-height:220px;overflow:auto">' +
            hits.map(function (m) {
              return '<span class="pool-chip">' + esc(m.u.name) +
                '<a data-act="trExclude" data-arg="' + esc(m.u.id) + '" title="剔除 ' + esc(m.u.name) + '">✕</a></span>';
            }).join('') + '</div>'
          : '<div class="empty" style="padding:20px 0">当前筛选条件下没有符合条件的人员</div>') +
        '<div class="toolbar" style="margin:12px 0 0">' +
        btn('导出所选人员报告', 'exportTeamMembers', null, 'primary') +
        '<div class="sp"></div>' +
        '<span style="font-size:12.5px;color:#7b8794">导出范围 = 上方符合条件人员（已剔除的不导出）</span>' +
        '</div></div>';
      h += '</div>';

      if (cy) {
        h += A.alert('info', '<b>当前测评项目：</b>' + esc(cy.short + ' 年 · ' + cy.name) + '　｜　测评时间 ' + esc(cy.period) +
          '　｜　能力模型 ' + esc(cy.model) + '　｜　题本 ' + esc(cy.qb) +
          (cy.note ? '<br>· ' + esc(cy.note) : '') +
          '<br>· 不同测评项目参加的人不同，每次项目生成的报告也不同；本页的人员、报告状态与得分均按<b>所选项目</b>取数');
      }

      /* 一之补、人才九宫格：人群 = 可见范围内符合筛选条件的在职人员（含未参评者）
         取数规则：
         · 360 轴绑定的能力模型 === 所选测评项目的能力模型 → 直接取所选测评项目
         · 本期暂无可用能力数据者（报告未出具 / 未授权 / 未参加）→ 自动改用最近一期已出具且已授权、
           且能力模型一致的往期 360 数据，并在姓名旁标注所用期次
         · 与所选测评项目无关的轴（如潜力 × 绩效）→ 正常展示，不受 360 报告状态影响 */
      var NB = global.NineBox;
      var nbAll = NB ? NB.authedList(me().user) : [];
      if (NB && nbAll.length) {
        var st2 = trState();
        if (!st2.nbSel || !nbAll.some(function (c) { return c.id === st2.nbSel; })) st2.nbSel = nbAll[0].id;
        var nbCfg = nbAll.filter(function (c) { return c.id === st2.nbSel; })[0];
        var nbHas360 = nbCfg.x.src === '360' || nbCfg.y.src === '360';
        var nbPeople = nbPoolFiltered();
        var nbCyTxt = cy ? cy.short + ' 年「' + cy.name + '」' : '所选测评项目';
        var bx = nbAxisBase(nbCfg.x, cid), by = nbAxisBase(nbCfg.y, cid);
        var nbDirect = (nbCfg.x.src === '360' && bx.direct) || (nbCfg.y.src === '360' && by.direct);
        var nbCls = nbPeople.map(function (m) { return { m: m, st: nb360State(m.u.id, cid) }; });
        var nbOk = nbCls.filter(function (x) { return x.st === 'ok'; });
        var nbNoRep = nbCls.filter(function (x) { return x.st === 'noreport'; });
        var nbNoAuth = nbCls.filter(function (x) { return x.st === 'noauth'; });
        var nbNoPart = nbCls.filter(function (x) { return x.st === 'nopart'; });
        /* 全部符合条件人员都参与落位：360 轴按「本期 → 同模型往期」自动回退 */
        var nbRowsAll = nbPeople.map(function (m) { return nbRowOf(nbCfg, m.u.id, cid); });
        var nbFbUsed = nbRowsAll.filter(function (r) { return r.fb.length; });
        var nbNone = nbRowsAll.filter(function (r) { return !r.p || r.p.cell == null; });
        var nbGps = nbGroups(nbRowsAll);
        var nbNames = function (arr) {
          return arr.length ? esc(arr.map(function (x) { return x.m.u.name; }).join('、')) : '无';
        };
        var nbRCfg = nbRenderCfg(nbCfg, cid);
        h += '<div class="card"><h3>人才九宫格<span class="more">符合条件 ' + nbPeople.length + ' 人 · 参与落位 ' +
          (nbRowsAll.length - nbNone.length) + ' 人' + (nbFbUsed.length ? ' · 其中往期数据 ' + nbFbUsed.length + ' 人' : '') + '</span></h3>' +
          (nbAll.length > 1
            ? '<div class="toolbar"><span style="font-size:13px;color:#52606d">选择九宫格</span><select data-change="trNbSel" style="width:300px">' +
              nbAll.map(function (c) {
                return '<option value="' + esc(c.id) + '"' + (c.id === nbCfg.id ? ' selected' : '') + '>' + esc(c.name) + '</option>';
              }).join('') + '</select></div>'
            : '') +
          '<div class="hint">横轴：<b>' + esc(NB.dimLabel(nbRCfg.x, bx.ext ? {} : { pid: bx.pid })) + '</b>　｜　纵轴：<b>' +
          esc(NB.dimLabel(nbRCfg.y, by.ext ? {} : { pid: by.pid })) + '</b>。' +
          (nbHas360 ? '360 维度固定取<b>总分（加权）</b>。' : '') +
          '分界线按<b>每个人的职级</b>取用；当不同职级使用<b>不同的分界数值</b>时（如主管级与经理级），' +
          '会按分界<b>拆成多张九宫格分别展示</b>，避免不同职级混在一张图里。点击姓名可查看该人的两个维度取值、所用期次与分界。</div>';
        /* 取数口径说明 */
        h += '<div class="nb-explain">' +
          (nbHas360
            ? '<div><span class="k">取数规则</span>' +
              (nbDirect
                ? '本九宫格的 360 轴绑定「' + esc(A.modelLabel(NB.dimModelId(nbCfg.x.src === '360' ? nbCfg.x : nbCfg.y))) +
                  '」，与所选测评项目<b>' + esc(nbCyTxt) + '</b>的能力模型一致 → <b>直接取该测评项目的数据</b>。'
                : '本九宫格的 360 轴绑定「' + esc(A.modelLabel(NB.dimModelId(nbCfg.x.src === '360' ? nbCfg.x : nbCfg.y))) +
                  '」，与所选测评项目的能力模型<b>不一致</b> → 按该轴自身配置的项目取数，<b>不与所选测评项目混用</b>。') +
              '本期暂无可用能力数据的人员（报告未出具 / 报告未授权 / 未参加本期测评），' +
              '<b>自动改用其最近一期已出具且已授权、且能力模型一致的往期 360 数据</b>参与落位，并在姓名旁标注所用期次。</div>'
            : '<div><span class="k">取数规则</span>本九宫格的两个维度均<b>与所选测评项目无关</b>（' +
              esc(NB.dimLabel(nbCfg.x, {}) + ' × ' + NB.dimLabel(nbCfg.y, {})) + '），' +
              '因此<b>正常展示</b>全部符合条件人员，不受 360 报告出具 / 授权状态影响。</div>') +
          (bx.problem ? '<div><span class="k">横轴无数据</span><span style="color:#c0392b">' + esc(bx.problem) + '</span></div>' : '') +
          (by.problem ? '<div><span class="k">纵轴无数据</span><span style="color:#c0392b">' + esc(by.problem) + '</span></div>' : '') +
          '</div>';
        if (nbDirect) {
          h += '<div class="nb-explain">' +
            '<div><span class="k">本期可落位</span>报告已出具且 HR 已授权 <b>' + nbOk.length + '</b> 人：' + nbNames(nbOk) + '</div>' +
            '<div><span class="k">报告未出具</span>已参加 ' + esc(nbCyTxt) + '，但报告尚未生成 <b>' + nbNoRep.length + '</b> 人：' + nbNames(nbNoRep) + '</div>' +
            '<div><span class="k">报告未授权</span>报告已生成，但 HR 尚未授权 <b>' + nbNoAuth.length + '</b> 人：' + nbNames(nbNoAuth) + '</div>' +
            '<div><span class="k">未参加本期测评</span>未参与 ' + esc(nbCyTxt) + ' <b>' + nbNoPart.length + '</b> 人：' + nbNames(nbNoPart) + '</div>' +
            '</div>' +
            '<div class="hint" style="margin-top:6px">已按往期数据补入 <b>' + nbFbUsed.length + '</b> 人' +
            (nbFbUsed.length ? '（' + esc(nbFbUsed.map(function (r) { return r.user.name + ' ← ' + r.badge; }).join('、')) + '）' : '') +
            (nbNone.length ? '；另有 <b>' + nbNone.length + '</b> 人既无本期数据、也没有更早一期已出具且已授权的同模型 360 数据，仍无法落位：' +
              esc(nbNone.map(function (r) { return r.user.name; }).join('、')) : '') + '。</div>';
        }
        if (!nbRowsAll.length) {
          h += '<div class="empty">当前筛选范围内没有可用于落位的人员</div>';
        } else {
          nbGps.forEach(function (g, gi) {
            h += '<div class="nb-group">' +
              '<div class="nb-group-hd">' + (nbGps.length > 1 ? '<b>九宫格 ' + (gi + 1) + ' / ' + nbGps.length + '</b>' : '<b>适用分界</b>') +
              '<span>横轴 ' + g.cuts.x.join(' / ') + '　纵轴 ' + g.cuts.y.join(' / ') + '</span>' +
              '<span>适用职级：' + esc(g.levelTxt) + (g.custom ? '（该职级专用分界）' : '（默认分界）') + '</span>' +
              '<span>' + g.rows.length + ' 人</span></div>' +
              NB.gridHtml(nbRCfg, g.rows, { showVal: true, act: 'trNbPick', pid: cid }) +
              '</div>';
          });
        }
        h += '</div>';
      }

      /* 二、详细结果（筛选后立即展示命中人员 + 报告状态 + 在线查看 / 下载） */
      h += '<div class="card"><h3>详细结果<span class="more">命中 ' + hits.length + ' 人 · 已生成报告 ' + issuedAll.length +
        ' 人 · HR 已授权 ' + done.length + ' 人 · ' + esc(cy ? cy.short + '年' : '') + '</span></h3>' +
        '<div class="hint">下表为<b>符合上方筛选条件</b>的人员清单：报告状态为<b>已生成且 HR 已授权</b>时可<b>查看报告详情</b>（新窗口打开，不覆盖本页）并<b>下载报告</b>；' +
        '报告状态为<b>待生成</b>或授权状态为<b>待授权</b>的人员，其详细数据为空白，且不显示报告查看 / 下载按钮。</div>';
      if (!hits.length) {
        h += '<div class="empty">当前筛选条件下没有命中人员，请调整部门 / 岗位或姓名筛选</div>';
      } else {
        h += table([{ label: '成员', nowrap: 1 }, { label: '部门' }, { label: '岗位' }, { label: '报告状态与操作', sticky: 1 },
          { label: '总分（加权）', num: 1 }, { label: '自评（分项）', num: 1 }]
          .concat(CODES.map(function (c) { return { label: A.comp(c).name, num: 1 }; }))
          .concat([{ label: '盲区项' }, { label: '更多操作', act: 1 }]),
          hits.map(function (m) {
            var u = m.u;
            var nameCell = '<b>' + esc(u.name) + '</b><div style="font-size:12px;color:#7b8794">' + esc(u.no) + ' · ' +
              esc(m.level) + '</div>';
            var repCol = '<div style="min-width:190px">' + repCell(u.id, cid) + '</div>';
            if (!visCid(u.id, cid)) {
              return [nameCell, esc(m.org), esc(m.pos), repCol, blank(), blank()]
                .concat(CODES.map(function () { return blank(); }))
                .concat([blank(), blank()]);
            }
            var bv = vecCid(u.id, cid, 'both'), sv = vecCid(u.id, cid, 'self');
            var sc2 = DB.SCORES[u.id];
            var blinds = (!isCurCid(cid) || !sc2) ? [] : sc2.items.filter(function (i) { return i.flag === '盲区'; });
            return [nameCell, esc(m.org), esc(m.pos), repCol, fxb(V.total(bv)), fxb(V.total(sv))]
              .concat(CODES.map(function (c) { return fx(bv ? bv[c] : null); }))
              .concat([
                blinds.length ? '<span class="tag warn">' + blinds.map(function (i) { return esc(A.comp(i.code).name); }).join('、') + '</span>' : '<span class="tag gray">无</span>',
                '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  btn('对比', 'cmpWith', u.id, 'sm primary') + btn('历史对比', 'cmpHistory', u.id, 'sm') +
                  btn('历次测评与报告', 'pickSub', u.id, 'sm') + '</div>'
              ]);
          }));
      }
      h += '</div>';

      /* 三、团队整体口径分析 */
      var tot = tv ? V.total(tv) : null;
      h += '<div class="card"><h3>团队整体口径分析<span class="more">仅统计已生成且 HR 已授权的成员</span></h3>' +
        A.alert('info', '<b>口径：</b>仅统计<b>已生成报告且 HR 已授权</b>的成员 —— 当前筛选范围内应生成报告 <b>' + hits.length +
          '</b> 人，已生成 <b>' + issuedAll.length + '</b> 人，其中 HR 已授权 <b>' + done.length + '</b> 人，整体分析基于这 ' + done.length + ' 人；' +
          '其余成员报告出具 / 授权后，整体分析会自动更新。') +
        '<div class="grid g4">' +
        A.stat(done.length + ' / ' + hits.length, '已授权报告人数 / 应生成报告人数',
          done.length < TEAM_MIN ? '不足 ' + TEAM_MIN + ' 人，不展示团队均分' : '整体分析基于已授权报告的成员') +
        A.stat(tot == null ? '—' : tot.toFixed(2), '团队均分（总分加权）', tot == null ? '样本不足' : '满分 5.00') +
        A.stat(ext ? ext.topV.toFixed(2) : '—', '团队优势项', ext ? A.comp(ext.top).name : '—') +
        A.stat(ext ? ext.lowV.toFixed(2) : '—', '团队待发展项', ext ? A.comp(ext.low).name : '—') +
        '</div></div>';

      /* 四、团队均值雷达图 */
      var ns = names();
      if (tv) {
        var sr = [{ name: '筛选范围团队均值（HR 已授权 ' + done.length + ' 人）', color: C_A, data: arr(tv) }];
        h += '<div class="card"><h3>团队均值雷达图<span class="more">' + esc(cy ? cy.short + '年' : '') +
          ' · 各维度已标注数值</span></h3><div style="text-align:center">' +
          CH.radar(ns, sr, 380, { showVals: true }) + '</div>' + CH.legend(sr) +
          basisNote(done.map(function (m) { return m.u; })) + '</div>';
      } else {
        h += '<div class="card"><h3>团队均值雷达图</h3>' +
          A.alert('warn', '当前筛选范围内<b>已生成且 HR 已授权</b>的成员不足 ' + TEAM_MIN + ' 人，按样本量规则<b>不展示团队均值</b>，仅展示个体明细。') + '</div>';
      }

      /* 五、成员雷达图（每人一张，不叠加；只展示总分）
         勾选「替代数据」后，本期暂无可用能力数据的人员改用最近一期已出具且已授权的往期 360 数据出图，
         并在姓名牌上标注所用期次 */
      /* 自动回退：本期暂无可用能力数据者，改用最近一期已出具且已授权、且能力模型一致的往期数据 */
      var fbOn = true;
      var fbMid = NB ? NB.cycleModelId(cid) : null;
      var fbRows = [], fbNone = [];
      nbPoolFiltered().forEach(function (m) {
        if (nb360State(m.u.id, cid) === 'ok') return;                       /* 本期已可出图 */
        if (done.some(function (x) { return x.u.id === m.u.id; })) return;   /* 已在本期名单中 */
        var fp = nbFallbackPid(m.u.id, cid, fbMid);
        if (fp) fbRows.push({ m: m, pid: fp, fb: true });
        else fbNone.push(m);
      });
      var radarAll = done.map(function (m) { return { m: m, pid: cid, fb: false }; }).concat(fbRows);
      h += '<div class="card"><h3>成员雷达图<span class="more">' + esc(cy ? cy.short + '年' : '') +
        ' · 共 ' + radarAll.length + ' 人' + (fbRows.length ? '（含替代数据 ' + fbRows.length + ' 人）' : '') +
        ' · 每人一张，不叠加</span></h3>' +
        '<div class="hint">以下为<b>符合上方筛选条件</b>且<b>已生成报告、HR 已授权</b>的成员雷达图，每张图仅展示该成员本人，' +
        '<b>不与其他成员叠加</b>，并在各维度标注数值；雷达图只展示<b>总分（加权）</b>，不区分自评与他评。' +
        '<br>本期暂无可用能力数据的人员（报告未出具 / 报告未授权 / 未参加本期测评），其雷达图' +
        '<b>改用最近一期已出具且已授权、且能力模型一致的往期 360 测评数据</b>出具，并在<b>姓名牌上标注所用期次</b>。' +
        '</div>';
      if (radarAll.length) {
        h += '<div class="grid g3" style="margin-top:10px">' + radarAll.map(function (r, i) {
          var u = r.m.u, pid = r.pid;
          var bv = vecCid(u.id, pid, 'both');
          var ser = [{ name: u.name + ' 总分', color: COLORS[i % COLORS.length], data: arr(bv) }];
          var tB = V.total(bv);
          var badge = r.fb
            ? '<span class="tag warn" title="本期暂无可用能力数据，改用最近一期已出具且已授权的往期 360 数据">' +
              esc(nbShort(pid) + ' 年数据（替代）') + '</span>'
            : '<span class="tag info">' + esc(nbShort(pid) + ' 年（本期）') + '</span>';
          return '<div style="border:1px solid ' + (r.fb ? '#f0d9b8' : '#e1e7ee') + ';border-radius:6px;padding:10px 12px">' +
            '<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap"><b>' + esc(u.name) + '</b>' +
            badge +
            '<span style="font-size:12px;color:#7b8794">' + esc(r.m.org + ' · ' + r.m.pos) + '</span></div>' +
            '<div style="font-size:12.5px;color:#52606d;margin-bottom:4px">总分 <b>' + (tB == null ? '—' : tB.toFixed(2)) + '</b>' +
            (r.fb ? '　<span style="color:#b0651d">取自 ' + esc(nbShort(pid) + ' 年 · ' + (cycleOf(pid) ? cycleOf(pid).name : '')) + '</span>' : '') +
            '</div>' +
            '<div style="text-align:center">' + CH.radar(ns, ser, 300, { showVals: true }) + '</div>' +
            CH.legend(ser) + '</div>';
        }).join('') + '</div>';
      } else {
        h += '<div class="empty">当前筛选范围内暂无已生成且 HR 已授权报告的成员</div>';
      }
      if (fbNone.length) {
        h += '<div class="hint" style="margin-top:8px">另有 <b>' + fbNone.length + '</b> 人既无本期数据、也没有更早一期已授权的 360 数据，无法出具雷达图：' +
          esc(fbNone.map(function (m) { return m.u.name; }).join('、')) + '。</div>';
      }
      h += '</div>';

      /* 六、所选部门对比（多选 ≥2 个部门时） */
      if (st.orgs.length >= 2) {
        var effCmp = trOrgEff();
        var ser2 = st.orgs.slice(0, 4).map(function (o, i) {
          var ms = hits.filter(function (m) {
            return effCmp[m.org] && (m.org === o || (ORG_ANC[m.org] || []).indexOf(o) >= 0);
          })
            .map(function (m) { return m.u; })
            .filter(function (u) { return visCid(u.id, cid); });
          return { name: o, color: COLORS[i % COLORS.length], data: arr(meanVecCid(ms, cid, 'both')) };
        }).filter(function (s2) { return s2.data.some(function (x) { return x != null; }); });
        if (ser2.length >= 2) {
          h += '<div class="card"><h3>所选部门对比</h3>' +
            '<div style="text-align:center">' + CH.radar(ns, ser2, 320) + '</div>' +
            CH.vbar(ns, ser2) + CH.legend(ser2) + '</div>';
        }
      }

      h += A.alert('info', '<b>匿名说明：</b>本页仅展示<b>被评价者本人</b>的得分，不展示任何评价人身份。' +
        '某评价人组有效答卷 &lt; ' + MIN + ' 份时，该组分数在数据层即不返回，界面显示"样本不足"。');
      return h;
    }
  });

  A.on('cmpWith', function (uid) {
    S.cmp.mode = 'multi-person';
    var m = (S.cmp.multi || []).slice();
    if (m.indexOf(uid) < 0) {
      if (m.length >= MAX_MULTI) m = m.slice(0, MAX_MULTI - 1);
      m.push(uid);
    }
    S.cmp.multi = m;
    S.cmp.multiUser = true;
    A.go('compare');
    if (m.length < MIN_MULTI) {
      A.toast('已带入 ' + A.uname(uid) + '，请再选择至少 ' + (MIN_MULTI - m.length) + ' 名对比个体', 'warn');
    }
  });
  A.on('cmpHistory', function (uid) {
    if (!S.hist) S.hist = { tab: 'person', uid: uid, kind: 'other', cycles: ['P2023', 'P2024', 'P2025', 'P2026'], codes: ['C1', 'C2', 'C5', 'C7'], orgs: [], mainOrg: '' };
    S.hist.uid = uid;
    S.cmp.mode = 'sub-history';
    S.cmp.histTab = 'person';
    A.go('compare');
  });
  /* 某成员参评过的最新一期（多次参评时默认导出最新一期） */
  function latestCycleOf(uid) {
    var H = global.Hist;
    if (!H) return null;
    var last = null;
    H.CYCLES.forEach(function (c) { if (H.snap(uid, c.id)) last = c; });
    return last;
  }
  function cyclesOf(uid) {
    var H = global.Hist;
    if (!H) return [];
    return H.CYCLES.filter(function (c) { return !!H.snap(uid, c.id); });
  }

  /* 导出该团队所有成员报告：系统不生成团队报告，改为按成员批量导出个人报告；
     成员参与过多次 360 测评时，默认导出最新一期的报告 */
  A.on('exportTeamMembers', function () {
    var st = trState();
    var cy = cycleOf(st.cid);
    var ms = filteredMembers().map(function (m) { return m.u; });
    var ok = ms.filter(function (u) { return visCid(u.id, st.cid); });
    var skip = ms.filter(function (u) { return !visCid(u.id, st.cid); });
    if (!ok.length) { A.toast('当前筛选范围内暂无 HR 已授权的成员报告', 'err'); return; }

    var rows = ok.map(function (u) {
      var cs = cyclesOf(u.id);
      return ['<b>' + esc(u.name) + '</b><div style="font-size:12px;color:#7b8794">' + esc(u.org) + ' · ' + esc(u.pos) + '</div>',
        cs.length ? cs.map(function (c) { return c.short + '年'; }).join('、') : '—',
        cy ? '<b>' + esc(cy.name) + '</b>' : '—',
        tag('已授权', 'ok')];
    });

    var body = A.alert('info', '<b>系统不生成团队报告。</b>本功能按<b>当前筛选结果</b>批量导出<b>个人 360 报告</b>：<br>' +
      '· 共 <b>' + ok.length + '</b> 名成员报告已授权，将逐份导出' + (skip.length ? '；另有 <b>' + skip.length + '</b> 人报告尚未生成或待授权，本次不导出' : '') + '<br>' +
      '· 导出的是<b>所选测评项目</b>（' + esc(cy ? cy.short + '年 · ' + cy.name : st.cid) + '）的报告；往期报告可在「历史数据对比」中查看') +
      table([{ label: '成员', nowrap: 1 }, { label: '参评期次' }, { label: '本次导出的报告期次' }, { label: '报告状态' }], rows);

    A.modal('导出所选人员报告 · ' + (cy ? cy.short + '年' : ''), body,
      btn('取消', 'closeModal') +
      btn('导出 Word', 'doExportTeamMembers', 'docx') +
      btn('导出 PDF', 'doExportTeamMembers', 'pdf', 'primary'), 'wide');
  });

  A.on('doExportTeamMembers', function (arg) {
    var st = trState();
    var cy = cycleOf(st.cid);
    var fmt = String(arg || 'pdf').toUpperCase();
    var scopeTxt = (cy ? cy.short + '年 · ' + cy.name : st.cid) + ' 筛选范围';
    var ok = filteredMembers().map(function (m) { return m.u; }).filter(function (u) { return visCid(u.id, st.cid); });
    var multi = ok.filter(function (u) { return cyclesOf(u.id).length > 1; }).length;
    var who = global.downloaderText ? global.downloaderText() : A.ident().name;
    var wm = global.watermarkText() + ' + 下载者：' + who;
    A.closeModal();
    A.logAudit('导出筛选成员报告', scopeTxt + ' · ' + ok.length + ' 份个人报告 · ' + fmt + ' · 下载者 ' + who, true);
    S.exportLogs.unshift({
      t: '12-11 ' + A.nowTime().slice(0, 5), who: A.ident().name,
      kind: '筛选成员报告', fmt: fmt, scope: scopeTxt + '（' + ok.length + ' 人' + (multi ? '，' + multi + ' 人有多期报告' : '') + '）',
      wm: wm
    });
    A.toast('已导出 ' + ok.length + ' 份成员报告（' + fmt + '）', 'ok');
    A.render();
  });

  /* 供其它模块调用 */
  global.CompareView = { scope: scope, diffText: diffText, diffTable: diffTable, multiText: multiText, multiTable: multiTable,
    repGen: repGen, visCid: visCid, reportedMembers: reportedMembers, resetSelection: resetSelection };
})(window);
