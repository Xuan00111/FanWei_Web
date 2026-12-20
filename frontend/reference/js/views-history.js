/* ============================================================
   历史测评数据对比
   ------------------------------------------------------------
   Tab 1 个体历史对比：同一被评价者多次测评的总分/自评/他评历史数值对比、各期能力趋势变化（柱形图）与可比性说明
   Tab 2 团队/部门历史对比：同一组织多次测评的团队均分趋势
   权限：HR=全公司；上级=本人管辖；被评价者=本人
   依赖：global.Compare（data-compare.js）、global.Hist（data-history.js）
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App, DB = global.DB, S = A.S, V = global.Compare, H = global.Hist;
  var esc = A.esc, btn = A.btn, tag = A.tag, table = A.table, CH = A.CH;

  var CODES = H.CODES, MIN = H.MIN, TEAM_MIN = H.TEAM_MIN || 3;
  var COL = ['#1f4e79', '#f0a500', '#2e8b57', '#c0392b', '#7b5ea7', '#00868b'];
  var C_UP = '#2e8b57', C_DOWN = '#c0392b', C_FLAT = '#9aa5b1';

  function me() { return A.ident(); }
  function isHr() { return A.hasRole('hr'); }
  function isSelfOnly() { return !isHr() && !A.hasRole('up'); }
  /* 某人在某期次的测评信息是否可见：HR 始终可见；本人 / 上级需 HR 已授权（往期读授权记录） */
  function visOf(uid, cid) { return A.canView(cid, uid, 'up').ok; }
  /* 团队均值：仅统计该期已可见的成员 */
  function teamVecVis(org, cid, kind) {
    var ms = H.membersOf(org, cid).filter(function (u) { return visOf(u.id, cid); });
    return H.meanOf(ms, cid, kind);
  }
  function teamNVis(org, cid) {
    return H.membersOf(org, cid).filter(function (u) { return visOf(u.id, cid); }).length;
  }

  /* 可见范围（与「对比分析」保持一致：上级按管辖团队） */
  function teamList() {
    if (isHr()) return V.orgList();
    if (A.hasRole('up')) {
      var out = [];
      V.manageOrgsOf(me().user).forEach(function (o) {
        if (V.teamMembersOf(o, me().user).length) out.push(o);
      });
      return out;
    }
    return [A.user(me().user).org];
  }
  function membersOfTeam(org) {
    if (isHr()) return V.membersOfOrg(org);
    if (A.hasRole('up')) return V.teamMembersOf(org, me().user);
    return V.membersOfOrg(org).filter(function (u) { return u.id === me().user; });
  }
  function scope() {
    if (isHr()) return { members: V.allSubjects(), orgs: teamList(), label: '全公司（' + V.allSubjects().length + ' 人）' };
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
  /* 「我的报告-历史对比」专用范围：只允许查看本人，与「团队-对比分析」中的下属历史对比分离 */
  function selfScope() {
    var u = A.user(me().user);
    if (!DB.SCORES[u.id]) return { members: [], orgs: [], label: '本人', self: true };
    return { members: [u], orgs: [u.org], label: '本人（' + u.name + '）', self: true };
  }

  if (!S.hist) {
    S.hist = {
      tab: 'person', uid: 'u2', kind: 'both',
      cycles: ['P2023', 'P2024', 'P2025', 'P2026'],
      codes: ['C1', 'C2', 'C5', 'C7'],
      orgs: ['一工厂', '二工厂'], mainOrg: '一工厂'
    };
  }
  /* 趋势变化与明细数据固定采用总分（加权）口径 —— 系统唯一口径 */
  var BASIS = '总分（加权）';
  /* 兼容旧状态：历史遗留的 'other' / 'self' 一律回落到总分口径 */
  if (S.hist.kind !== 'both') S.hist.kind = 'both';

  function fx(x) { return x == null ? '<span class="tag gray">样本不足</span>' : x.toFixed(2); }
  /* 单元格：区分"该期未设此能力项"与"样本不足" */
  function cell(v, cy, code) {
    if (!H.hasItem(cy.id, code)) return '<span class="tag gray">未设此项</span>';
    return fx(v ? v[code] : null);
  }
  function chip(text, act, arg, on) {
    return '<button class="btn sm' + (on ? ' primary' : '') + '" data-act="' + act + '" data-arg="' + esc(arg) + '">' +
      (on ? '✓ ' : '') + esc(text) + '</button>';
  }
  function nameOf(c) { return A.comp(c).name; }

  function r2(x) { return Math.round(x * 100) / 100; }

  /* ---------------- 波动水平指标 ----------------
     平均变化 = 各相邻期次变化量的算术平均；波动幅度 = 各期得分的极差 */
  function volStats(vals) {
    var v = vals.filter(function (x) { return x != null; });
    if (v.length < 2) return { avg: null, range: null, n: v.length };
    var diffs = [];
    for (var i = 1; i < vals.length; i++) {
      if (vals[i] != null && vals[i - 1] != null) diffs.push(vals[i] - vals[i - 1]);
    }
    var avg = diffs.length ? diffs.reduce(function (s, x) { return s + x; }, 0) / diffs.length : null;
    return {
      avg: avg == null ? null : r2(avg),
      range: r2(Math.max.apply(null, v) - Math.min.apply(null, v)),
      n: v.length
    };
  }
  function volCells(vals) {
    var st = volStats(vals);
    if (st.avg == null) return ['<span class="tag gray">不可比</span>', '<span class="tag gray">不可比</span>'];
    var col = st.avg > 0.001 ? C_UP : (st.avg < -0.001 ? C_DOWN : C_FLAT);
    var lvl = st.range < 0.15 ? '<span class="tag gray">稳定</span>' :
      (st.range < 0.4 ? '<span class="tag warn">小幅波动</span>' : '<span class="tag err">波动较大</span>');
    return ['<b style="color:' + col + '">' + (st.avg >= 0 ? '+' : '') + st.avg.toFixed(2) + '</b>',
      st.range.toFixed(2) + ' ' + lvl];
  }

  /* ---------------- 麦肯锡式分组柱形图（带斜率箭头） ----------------
     groups: [{ name, vals: [每期数值], why: [每期不可比原因] }]
     · 每个分组内按期次先后排列柱形，柱内顶部标注数值
     · 相邻两期柱形之间用「斜向箭头 + 差值」连接：箭头从左柱顶连到右柱顶，
       斜率完全由相邻两柱的高度差决定（差值越大越陡）
     · 纵轴 2.5~5.0 截断坐标轴；分组较多时自动换行，不压缩字号 */
  function arrowHead(x1, y1, x2, y2, col) {
    var ang = Math.atan2(y2 - y1, x2 - x1), s = 6;
    var bx = x2 - Math.cos(ang) * s * 0.85, by = y2 - Math.sin(ang) * s * 0.85;
    var p2 = [x2 - s * Math.cos(ang - 0.42), y2 - s * Math.sin(ang - 0.42)];
    var p3 = [x2 - s * Math.cos(ang + 0.42), y2 - s * Math.sin(ang + 0.42)];
    return '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + bx.toFixed(1) + '" y2="' + by.toFixed(1) +
      '" stroke="' + col + '" stroke-width="1.4"/>' +
      '<polygon points="' + x2.toFixed(1) + ',' + y2.toFixed(1) + ' ' + p2[0].toFixed(1) + ',' + p2[1].toFixed(1) + ' ' +
      p3[0].toFixed(1) + ',' + p3[1].toFixed(1) + '" fill="' + col + '"/>';
  }

  function mckBars(groups, cyc, opt) {
    opt = opt || {};
    var m = cyc.length;
    var bw = opt.bw || 24, ag = opt.ag || 34, gp = opt.gp || 18;
    var padL = 44, padR = 16, padT = 38, padB = 74, plotH = opt.plotH || 190;
    var min = 2.5, max = 5, base = padT + plotH;
    var groupW = m * bw + (m - 1) * ag;
    var maxW = opt.maxW || 1180;
    var perRow = Math.max(1, Math.floor((maxW - padL - padR + gp) / (groupW + gp)));
    var rowsN = Math.max(1, Math.ceil(groups.length / perRow));
    var per = Math.ceil(groups.length / rowsN);
    var rowH = padT + plotH + padB;
    var Y = function (v) { return base - plotH * (v - min) / (max - min); };
    var g = '', w = 0;

    for (var ri = 0; ri < rowsN; ri++) {
      var row = groups.slice(ri * per, (ri + 1) * per);
      if (!row.length) break;
      var oy = ri * rowH;
      var rw = padL + padR + row.length * groupW + (row.length - 1) * gp;
      if (rw > w) w = rw;

      [2.5, 3, 3.5, 4, 4.5, 5].forEach(function (v) {
        g += '<line x1="' + padL + '" y1="' + (oy + Y(v)).toFixed(1) + '" x2="' + (rw - padR) + '" y2="' + (oy + Y(v)).toFixed(1) +
          '" stroke="' + (v === min ? '#cfd8e3' : '#eef2f6') + '"/>';
        g += '<text x="' + (padL - 6) + '" y="' + (oy + Y(v) + 4).toFixed(1) + '" font-size="11" fill="#7b8794" text-anchor="end">' +
          v.toFixed(1) + '</text>';
      });

      row.forEach(function (grp, gi) {
        var x0 = padL + gi * (groupW + gp), tops = [];
        if (gi > 0) {
          g += '<line x1="' + (x0 - gp / 2).toFixed(1) + '" y1="' + (oy + padT - 14) + '" x2="' + (x0 - gp / 2).toFixed(1) +
            '" y2="' + (oy + base) + '" stroke="#f0f3f7"/>';
        }
        cyc.forEach(function (c, j) {
          var x = x0 + j * (bw + ag), v = grp.vals[j];
          if (v == null) {
            var why = (grp.why && grp.why[j]) || '无可比数据';
            g += '<rect x="' + x + '" y="' + (oy + base - 8) + '" width="' + bw + '" height="8" fill="#e1e7ee" rx="2"><title>' +
              esc(grp.name) + ' · ' + c.short + '年：' + esc(why) + '</title></rect>' +
              '<text x="' + (x + bw / 2) + '" y="' + (oy + base - 13) + '" font-size="10.5" fill="#9aa5b1" text-anchor="middle">—</text>';
            tops.push(null);
            return;
          }
          var y = oy + Y(v), bh = oy + base - y;
          g += '<rect x="' + x + '" y="' + y.toFixed(1) + '" width="' + bw + '" height="' + bh.toFixed(1) + '" fill="' +
            COL[j % COL.length] + '" rx="3"><title>' + esc(grp.name) + ' · ' + c.short + '年 ' + v.toFixed(2) + '</title></rect>';
          if (bh >= 24) {
            g += '<text x="' + (x + bw / 2) + '" y="' + (y + 15).toFixed(1) + '" font-size="10.5" font-weight="700" fill="#fff" text-anchor="middle">' +
              v.toFixed(2) + '</text>';
          } else {
            g += '<text x="' + (x + bw / 2) + '" y="' + (y - 5).toFixed(1) + '" font-size="10.5" font-weight="700" fill="#1f2933" text-anchor="middle">' +
              v.toFixed(2) + '</text>';
          }
          tops.push({ x: x + bw / 2, y: y, v: v });
        });
        /* 相邻柱形之间：斜向箭头（斜率由两柱高度差决定）+ 差值 */
        for (var j2 = 1; j2 < m; j2++) {
          var a = tops[j2 - 1], b = tops[j2];
          if (!a || !b) continue;
          var d = r2(b.v - a.v);
          var col = d > 0.001 ? C_UP : (d < -0.001 ? C_DOWN : C_FLAT);
          var ax1 = a.x + bw / 2 + 3, ay1 = a.y - 7;
          var ax2 = b.x - bw / 2 - 3, ay2 = b.y - 7;
          g += arrowHead(ax1, ay1, ax2, ay2, col);
          g += '<text x="' + ((ax1 + ax2) / 2).toFixed(1) + '" y="' + (Math.min(ay1, ay2) - 6).toFixed(1) +
            '" font-size="10.5" font-weight="700" fill="' + col + '" text-anchor="middle">' + (d >= 0 ? '+' : '') + d.toFixed(2) + '</text>';
        }
        var cx = x0 + groupW / 2;
        g += '<text transform="translate(' + cx.toFixed(1) + ',' + (oy + base + 14) + ') rotate(-28)" font-size="11.5" fill="#52606d" text-anchor="end">' +
          esc(grp.name) + '</text>';
      });
    }

    var totalH = rowsN * rowH;
    return '<div style="overflow-x:auto;padding:2px 0 6px"><svg width="' + w + '" height="' + totalH + '" viewBox="0 0 ' + w + ' ' + totalH +
      '" style="display:block;margin:0 auto">' + g + '</svg></div>';
  }

  /* 能力项各期分组 */
  function abilityGroups(cyc, vecs) {
    return CODES.map(function (code) {
      return {
        name: nameOf(code),
        vals: vecs.map(function (v) { return v ? v[code] : null; }),
        why: cyc.map(function (c) { return H.hasItem(c.id, code) ? '样本不足' : '该期未设此项'; })
      };
    });
  }

  /* ---------------- 评估概览 ---------------- */
  function personText(u, cyc, snaps) {
    var first = cyc[0], last = cyc[cyc.length - 1];
    var sA = snaps[0], sB = snaps[snaps.length - 1];
    var vA = sA ? H.vec(u.id, first.id, 'both') : null;
    var vB = sB ? H.vec(u.id, last.id, 'both') : null;
    var rows = H.deltaRows(first.id, vA, last.id, vB).filter(function (r) { return r.comparable; });
    if (!rows.length) return '<div class="empty">所选期次之间没有可比数据，无法生成说明</div>';
    var tA = H.total(vA), tB = H.total(vB);
    var d = Math.round((tB - tA) * 100) / 100;
    var sorted = rows.slice().sort(function (a, b) { return b.d - a.d; });
    var top = sorted[0], low = sorted[sorted.length - 1];
    var big = rows.filter(function (r) { return Math.abs(r.d) >= 0.3; });
    var inc = rows.filter(function (r) { return r.d >= 0.2; }).length;
    var dec = rows.filter(function (r) { return r.d <= -0.2; }).length;
    var h = '<ul style="margin:0;padding-left:18px;line-height:1.9">';
    h += '<li><b>口径：</b>以下全部数值均为<b>' + BASIS + '</b>（按该期测评项目的计分规则对上级 / 自评 / 平级 / 下属四组均分加权；默认权重为上级 30% / 自评 25% / 平级 20% / 下属 25%，测评管理员在「项目总览 → 计分规则」调整权重后，总分计算公式随之同步调整；某组无有效数值时不参与加权，权重按其余有效组重新归一）。</li>';
    h += '<li><b>总体：</b>' + esc(u.name) + ' 总分均分由 ' + first.short + ' 年的 ' +
      tA.toFixed(2) + ' 变化到 ' + last.short + ' 年的 ' + tB.toFixed(2) + '，变化 <b style="color:' +
      (d >= 0 ? C_UP : C_DOWN) + '">' + (d >= 0 ? '+' : '') + d.toFixed(2) + '</b>。</li>';
    h += '<li><b>提升最明显：</b>' + esc(nameOf(top.code)) + '（' + top.a.toFixed(2) + ' → ' + top.b.toFixed(2) +
      '，' + (top.d >= 0 ? '+' : '') + top.d.toFixed(2) + '）。</li>';
    h += '<li><b>' + (low.d < 0 ? '下降最明显' : '提升幅度最小') + '：</b>' + esc(nameOf(low.code)) + '（' +
      low.a.toFixed(2) + ' → ' + low.b.toFixed(2) + '，' + (low.d >= 0 ? '+' : '') + low.d.toFixed(2) + '）。</li>';
    h += '<li><b>结构变化：</b>可比能力项中 ' + inc + ' 项提升（≥ +0.20）、' + dec + ' 项下降（≤ -0.20），其余基本持平。</li>';
    if (big.length) {
      h += '<li><b>显著变化项（|变化| ≥ 0.30）：</b>' + big.map(function (r) {
        return esc(nameOf(r.code)) + ' ' + (r.d >= 0 ? '+' : '') + r.d.toFixed(2);
      }).join('、') + '。</li>';
    } else {
      h += '<li>各能力项变化均在 ±0.30 以内，能力结构基本稳定。</li>';
    }
    var chg = [];
    if (sA && sB && sA.level !== sB.level) chg.push('职级由「' + sA.level + '」变为「' + sB.level + '」');
    if (sA && sB && sA.org !== sB.org) chg.push('组织由「' + sA.org + '」变为「' + sB.org + '」');
    if (chg.length) h += '<li><b>口径提示：</b>期间' + esc(chg.join('；')) + '，评价人构成随之变化，趋势解读需结合当期评价人结构。</li>';
    h += '</ul>';
    return h;
  }

  function teamText(org, cyc, vecs) {
    var first = cyc[0], last = cyc[cyc.length - 1];
    var vA = vecs[0], vB = vecs[vecs.length - 1];
    var rows = H.deltaRows(first.id, vA, last.id, vB, '该期样本不足').filter(function (r) { return r.comparable; });
    if (!rows.length) return '<div class="empty">所选期次之间没有可比数据（样本量不足或未参评），无法生成说明</div>';
    var tA = H.total(vA), tB = H.total(vB);
    var d = Math.round((tB - tA) * 100) / 100;
    var sorted = rows.slice().sort(function (a, b) { return b.d - a.d; });
    var top = sorted[0], low = sorted[sorted.length - 1];
    var big = rows.filter(function (r) { return Math.abs(r.d) >= 0.3; });
    var h = '<ul style="margin:0;padding-left:18px;line-height:1.9">';
    h += '<li><b>口径：</b>以下全部数值均为<b>' + BASIS + '</b>（按该期测评项目的计分规则对上级 / 自评 / 平级 / 下属四组均分加权；默认权重为上级 30% / 自评 25% / 平级 20% / 下属 25%，测评管理员在「项目总览 → 计分规则」调整权重后，总分计算公式随之同步调整；某组无有效数值时不参与加权，权重按其余有效组重新归一）。</li>';
    h += '<li><b>总体：</b>' + esc(org) + ' 团队总分均分由 ' + first.short + ' 年的 ' + tA.toFixed(2) + ' 变化到 ' +
      last.short + ' 年的 ' + tB.toFixed(2) + '，变化 <b style="color:' + (d >= 0 ? C_UP : C_DOWN) + '">' +
      (d >= 0 ? '+' : '') + d.toFixed(2) + '</b>。</li>';
    h += '<li><b>改善最明显：</b>' + esc(nameOf(top.code)) + '（' + top.a.toFixed(2) + ' → ' + top.b.toFixed(2) +
      '，' + (top.d >= 0 ? '+' : '') + top.d.toFixed(2) + '）。</li>';
    h += '<li><b>' + (low.d < 0 ? '下滑最明显' : '改善幅度最小') + '：</b>' + esc(nameOf(low.code)) + '（' +
      low.a.toFixed(2) + ' → ' + low.b.toFixed(2) + '，' + (low.d >= 0 ? '+' : '') + low.d.toFixed(2) + '）。</li>';
    if (big.length) {
      h += '<li><b>显著变化项（|变化| ≥ 0.30）：</b>' + big.map(function (r) {
        return esc(nameOf(r.code)) + ' ' + (r.d >= 0 ? '+' : '') + r.d.toFixed(2);
      }).join('、') + '，建议作为下一轮组织级培养的重点。</li>';
    } else {
      h += '<li>各能力项变化均在 ±0.30 以内，团队能力结构稳定。</li>';
    }
    h += '<li><b>解读提示：</b>团队均分变化同时受<b>人员构成变化</b>与<b>评价人构成变化</b>影响，不能直接等同于培养成效。</li>';
    h += '</ul>';
    return h;
  }

  /* ---------------- 可比性提示 ---------------- */
  function compareAlert(cyc) {
    var models = {}, qbs = {};
    cyc.forEach(function (c) { models[c.model] = 1; qbs[c.qb] = 1; });
    var diffModel = Object.keys(models).length > 1;
    var diffQb = Object.keys(qbs).length > 1;
    if (!diffModel && !diffQb) {
      return A.alert('ok', '<b>可比性：</b>所选期次使用同一能力模型版本与同一题本版本，能力项口径一致，可直接比较。');
    }
    return A.alert('warn', '<b>跨期可比性提示：</b>所选期次存在口径差异 —— ' +
      (diffModel ? '能力模型版本不同（' + cyc.map(function (c) { return c.short + '年：' + c.model; }).join('；') + '）；' : '') +
      (diffQb ? '题本版本不同（' + cyc.map(function (c) { return c.short + '年：' + c.qb; }).join('；') + '）。' : '。') +
      '能力项口径可能存在差异，趋势<b>仅供参考</b>；未在所有期次设置的能力项不参与变化量计算。');
  }

  /* ---------------- 期次选择器 ---------------- */
  function cycleChips() {
    return '<div class="form-row" style="margin-bottom:0"><label>参与对比的期次</label><div class="ctl" style="display:flex;gap:8px;flex-wrap:wrap">' +
      H.CYCLES.map(function (c) {
        return chip(c.short + '年' + (c.current ? '（本期）' : ''), 'histCycle', c.id, S.hist.cycles.indexOf(c.id) >= 0);
      }).join('') +
      '<span class="hint" style="margin:0;align-self:center">至少选择 2 期，最多 4 期</span></div></div>';
  }
  function selCycles() {
    var cs = H.CYCLES.filter(function (c) { return S.hist.cycles.indexOf(c.id) >= 0; });
    if (cs.length < 2) cs = H.CYCLES.slice(-2);
    return cs;
  }

  /* ================= Tab 1：个体历史对比 ================= */
  /* 个体历史对比面板（可嵌入「对比分析」页复用）
     opt.self  = true 时为「我的报告-历史对比」：固定本人、不可切换对象、不提供团队页签
     opt.embed = true 时为「下属测评结果 → 历次测评情况」：固定对象，不提供对象切换与导出
     opt.outer = true 时由「对比分析 → 历史数据对比」承载：提供对象切换，页级导出与下载条由外层统一提供 */
  function personPanel(uid, opt) {
    opt = opt || {};
    var sc = opt.self ? selfScope() : scope();
    if (!sc.members.length) return A.alert('warn', '当前身份无可查看对象，暂无数据');
    var ids = sc.members.map(function (x) { return x.id; });
    if (opt.self) uid = me().user;
    else if (!opt.embed && ids.indexOf(uid) < 0) uid = ids[0];
    S.hist.uid = uid;
    var u = A.user(uid);
    var cyc = selCycles();
    /* 门禁：HR 未授权的期次不展示任何分数 */
    var vis = cyc.map(function (c) { return visOf(uid, c.id); });
    var hidden = cyc.filter(function (c, i) { return !vis[i]; });
    var snaps = cyc.map(function (c, i) { return vis[i] ? H.snap(uid, c.id) : null; });
    /* 趋势变化与明细数据统一采用总分（加权）口径 */
    var vecs = cyc.map(function (c, i) { return vis[i] ? H.vec(uid, c.id, 'both') : null; });
    var labels = cyc.map(function (c) { return c.short + '年'; });

    var h = '';
    /* 选择器 */
    h += '<div class="card">' +
      (opt.embed
        ? '<div class="form-row"><label>被评价者</label><div class="ctl"><b>' + esc(u.name) + '</b>　' +
          '<span style="color:#52606d">' + esc(u.org + '·' + u.pos) + '</span>　' +
          tag('下属', 'info') + '　<span style="font-size:12.5px;color:#7b8794">对象由「下属测评结果」的模糊搜索选定；如需更换，请在上方搜索框重新检索</span></div></div>'
        : opt.self
        ? '<div class="form-row"><label>被评价者</label><div class="ctl"><b>' + esc(u.name) + '</b>　' +
          '<span style="color:#52606d">' + esc(u.org) + '·' + esc(u.pos) + '</span>　' +
          tag('本人', 'info') + '　<span style="font-size:12.5px;color:#7b8794">本页仅展示你本人的历次测评；下属的历史对比请前往「团队-对比分析 → 历史数据对比」</span></div></div>'
        : '<div class="form-row"><label>选择个体</label><div class="ctl"><select data-change="histUser">' +
          sc.members.map(function (x) {
            return '<option value="' + x.id + '"' + (x.id === uid ? ' selected' : '') + '>' +
              esc(x.name) + '（' + esc(x.org) + '·' + esc(x.pos) + '）</option>';
          }).join('') + '</select></div></div>') +
      cycleChips() + '</div>';

    h += '<div class="toolbar"><span class="tag info">口径：' + BASIS + '</span>' +
      (opt.self || opt.embed || opt.outer ? '' : '<div class="sp"></div>' + btn('导出历史对比', 'exportHist', 'person')) + '</div>';
    h += A.alert('info', '<b>对比口径：</b>「各期能力趋势变化」与「明细数据」中的所有数值均为<b>' + BASIS + '</b>（按该期测评项目的计分规则对上级 / 自评 / 平级 / 下属四组均分加权；默认权重为上级 30% / 自评 25% / 平级 20% / 下属 25%，测评管理员在「项目总览 → 计分规则」调整权重后，总分计算公式随之同步调整；某组无有效数值时不参与加权，权重按其余有效组重新归一）。' +
      '系统不再以他评均分作为展示口径；仅「总分 / 自评 历史数值对比」一张图中，自评作为总分之外的<b>分项</b>单独列示。');
    h += compareAlert(cyc);
    if (hidden.length) {
      h += A.alert('warn', '<b>部分期次暂不可见：</b>' +
        hidden.map(function (c) { return '<b>' + esc(c.short + ' 年 · ' + c.name) + '</b>'; }).join('、') +
        ' 的报告<b>尚未由 HR 授权</b>，因此本页不展示这些期次的任何分数与图表；HR 授权后自动恢复显示。');
    }

    /* 概览 */
    var n = cyc.length;
    var joined = snaps.filter(function (s) { return !!s; }).length;
    var tA = H.total(vecs[0]), tB = H.total(vecs[n - 1]);
    var d = (tA != null && tB != null) ? Math.round((tB - tA) * 100) / 100 : null;
    var rows = H.deltaRows(cyc[0].id, vecs[0], cyc[n - 1].id, vecs[n - 1], '该期报告尚未由 HR 授权');
    var cmp = rows.filter(function (r) { return r.comparable; });
    var inc = cmp.filter(function (r) { return r.d >= 0.2; }).length;
    var dec = cmp.filter(function (r) { return r.d <= -0.2; }).length;
    h += '<div class="grid g4">' +
      A.stat(joined + ' / ' + n, '参评期次', '所选 ' + n + ' 期中参与 ' + joined + ' 期') +
      A.stat(tB == null ? '—' : tB.toFixed(2), cyc[n - 1].short + '年总分均分', '满分 5.00') +
      A.stat(d == null ? '—' : (d >= 0 ? '+' : '') + d.toFixed(2), cyc[0].short + '→' + cyc[n - 1].short + ' 总分变化',
        d == null ? '首末两期不可比' : (d >= 0 ? '整体提升' : '整体下降')) +
      A.stat(inc + ' 升 / ' + dec + ' 降', '能力项变化结构', '可比 ' + cmp.length + ' 项，阈值 ±0.20') +
      '</div>';

    /* 图表 1：总分 / 自评 历史数值对比（柱形图，均为所有维度均分） */
    var totSelf = snaps.map(function (s) { return s ? H.total(s.self) : null; });
    var totBoth = vecs.map(function (v) { return H.total(v); });
    var scoreGroups = [
      { name: '总分（加权）', vals: totBoth, why: cyc.map(function () { return '该期未参评'; }) },
      { name: '自评均分', vals: totSelf, why: cyc.map(function () { return '该期未参评'; }) }
    ];
    h += '<div class="card"><h3>总分 / 自评 历史数值对比<span class="more">均为所有维度的均分（1~5 分）</span></h3>' +
      mckBars(scoreGroups, cyc, { bw: 34, ag: 46, gp: 44, plotH: 240, maxW: 2400 }) +
      CH.legend(cyc.map(function (c, i) { return { name: c.short + '年', color: COL[i % COL.length] }; })) +
      '<div class="hint" style="margin-top:8px"><b>总分（加权）</b> = 各能力项按计分规则加权后再取均分；<b>自评</b>为该期所有能力项的自评均分，仅作为总分之外的<b>分项</b>列示。' +
      '相邻两期柱形之间以<b>斜向箭头</b>连接（斜率由两柱高度差决定），箭头上方数字为相对上一期的差值：绿色=提升，红色=下降。</div></div>';

    /* 图表 2：各期能力趋势变化（麦肯锡式柱形图，替代原「能力轮廓叠加 + 能力项趋势」两张图） */
    h += '<div class="card"><h3>各期能力趋势变化<span class="more">口径：' + BASIS + '</span></h3>' +
      mckBars(abilityGroups(cyc, vecs), cyc) +
      CH.legend(cyc.map(function (c, i) { return { name: c.short + '年', color: COL[i % COL.length] }; })) +
      '<div class="hint" style="margin-top:8px">柱内数字为当期该能力项的<b>总分（加权）</b>；' +
      '相邻柱形之间的<b>斜向箭头</b>斜率由两柱高度差决定，箭头上方数字为相对上一期的差值。' +
      '纵轴为 2.5~5.0 截断坐标轴，变化幅度以标注差值为准。</div></div>';

    h += '<div class="card"><h3>评估概览</h3>' + personText(u, cyc, snaps) + '</div>';

    /* 明细表 */
    h += '<div class="card"><h3>明细数据<span class="more">口径：' + BASIS + '</span></h3>' +
      table([{ label: '能力项' }].concat(labels.map(function (l) { return { label: l, num: 1 }; }))
        .concat([{ label: '平均变化', num: 1 }, { label: '波动幅度', num: 1 }, { label: '趋势' }, { label: '说明' }]),
        CODES.map(function (code) {
          var r = rows.filter(function (x) { return x.code === code; })[0];
          var g = H.grade(r.d);
          var vals = vecs.map(function (v) { return v ? v[code] : null; });
          var vc = volCells(vals);
          return [esc(nameOf(code))]
            .concat(vecs.map(function (v, i) { return vis[i] ? cell(v, cyc[i], code) : '<span class="tag gray">待授权</span>'; }))
            .concat([vc[0], vc[1], tag(g.t, g.cls),
              r.comparable ? '<span class="tag gray">可比</span>' : '<span class="tag warn">' + esc(r.reason) + '</span>']);
        })) +
      '<div class="hint" style="margin-top:10px"><b>平均变化</b> = 各相邻期次变化量的算术平均；<b>波动幅度</b> = 各期得分的极差（最高 − 最低）。</div></div>';

    /* 历次快照 */
    h += '<div class="card"><h3>历次测评快照<span class="more">用于判断跨期可比性</span></h3>' +
      table([{ label: '期次' }, { label: '测评时间' }, { label: '能力模型' }, { label: '题本版本' }, { label: '当期组织' },
        { label: '当期职级' }, { label: '有效答卷', num: 1 }, { label: '数据来源' }, { label: '状态' }],
        cyc.map(function (c, i) {
          var s = snaps[i];
          return [esc(c.short + '年'), esc(c.period), esc(c.model), esc(c.qb),
            s ? esc(s.org) : '—', s ? esc(s.level + '·' + s.pos) : '—',
            s ? s.n.valid : '—', esc(c.source),
            !vis[i] ? '<span class="tag warn">待授权</span>'
              : (s ? '<span class="tag ok">已参评</span>' : '<span class="tag gray">未参评</span>')];
        })) + '</div>';

    /* 上期待发展项跟踪 */
    if (n >= 2) {
      var pa = vecs[n - 2], pb = vecs[n - 1];
      if (pa && pb) {
        var low2 = CODES.filter(function (c) { return pa[c] != null && pb[c] != null; })
          .sort(function (x, y) { return pa[x] - pa[y]; }).slice(0, 2);
        if (low2.length) {
          h += '<div class="card"><h3>上期待发展项跟踪<span class="more">' + cyc[n - 2].short + '年得分最低的两项</span></h3>' +
            table([{ label: '能力项' }, { label: cyc[n - 2].short + '年', num: 1 }, { label: cyc[n - 1].short + '年', num: 1 },
              { label: '平均变化', num: 1 }, { label: '结论' }],
              low2.map(function (c) {
                var dd = Math.round((pb[c] - pa[c]) * 100) / 100;
                var txt = dd >= 0.2 ? '<span class="tag ok">已改善</span>' :
                  (dd <= -0.2 ? '<span class="tag err">进一步下滑</span>' : '<span class="tag warn">未见明显改善</span>');
                return [esc(nameOf(c)), pa[c].toFixed(2), pb[c].toFixed(2),
                  '<b style="color:' + (dd >= 0 ? C_UP : C_DOWN) + '">' + (dd >= 0 ? '+' : '') + dd.toFixed(2) + '</b>', txt];
              })) +
            '<div class="hint" style="margin-top:10px">该结果应与 IDP 目标完成情况合并判断：得分未改善不等于改进措施未执行，需结合过程记录。</div></div>';
        }
      }
    }

    h += A.alert('warn', '<b>使用边界：</b>历史对比仅用于<b>发展诊断与培养效果跟踪</b>，不得用于个人排名、绩效评价或薪酬决策。' +
      '某评价人组有效答卷 &lt; ' + MIN + ' 份的期次，该组分数在数据层即不返回；未在所有期次设置的能力项不计算变化量。');
    /* 页面底部：下载对比分析结果（PDF）——嵌入 / 外层承载时由外层统一提供 */
    h += (opt.embed || opt.outer) ? '' : (global.CompareExport ? global.CompareExport.bar() : '');
    return h;
  }

  function personView(opt) {
    opt = opt || {};
    var sc = opt.self ? selfScope() : scope();
    if (!sc.members.length) return A.pageHead(opt.self ? '我的历史对比' : '历史测评数据对比', '当前身份无可查看对象') + A.alert('warn', '暂无数据');
    var h = A.pageHead(opt.self ? '我的历史对比' : '历史测评数据对比',
      '范围：' + esc(sc.label) + '　｜　跨期对比基于<b>' + (opt.self ? '你本人' : '同一被评价者') + '</b>的历次测评结果',
      opt.self ? '' : btn('导出历史对比', 'exportHist', 'person', 'primary'));
    if (!opt.self) {
      h += '<div class="toolbar"><div class="seg">' +
        '<button class="on" data-act="histTab" data-arg="person">个体历史对比</button>' +
        (isSelfOnly() ? '' : '<button data-act="histTab" data-arg="team">团队/部门历史对比</button>') +
        '</div></div>';
    }
    h += personPanel(S.hist.uid, opt);
    return h;
  }

  /* 「我的报告-历史对比」：只看本人，不提供对象切换与团队页签 */
  function myHistoryView() {
    var h = personView({ self: true });
    h += A.alert('info', '<b>说明：</b>本页展示<b>你本人</b>历年来的测评结果对比。' +
      '下属 / 团队的历史对比请前往「团队 → 对比分析 → 历史数据对比」。');
    return h;
  }

  /* ================= Tab 2：团队/部门历史对比 ================= */
  /* 团队/部门历史对比面板（可嵌入「对比分析」页复用）
     opt.embed = true 时不渲染页头与页签，由外层页面提供 */
  function teamPanel(opt) {
    opt = opt || {};
    if (isSelfOnly()) {
      return A.alert('warn', '<b>权限限制：</b>被评价者仅可查看<b>本人</b>的历史测评数据，团队/部门历史对比不对本人开放。') +
        (opt.embed ? '' : btn('返回个体历史对比', 'histTab', 'person', 'primary'));
    }
    var sc = scope();
    if (!sc.orgs.length) return A.alert('warn', '当前身份无可查看对象，暂无数据');
    var sel = (S.hist.orgs || []).filter(function (o) { return sc.orgs.indexOf(o) >= 0; });
    if (!sel.length) sel = sc.orgs.slice(0, 2);
    if (sel.indexOf(S.hist.mainOrg) < 0) S.hist.mainOrg = sel[0];
    var org = S.hist.mainOrg;
    var cyc = selCycles();
    var labels = cyc.map(function (c) { return c.short + '年'; });
    var vecs = cyc.map(function (c) { return teamVecVis(org, c.id, 'both'); });
    var ns = cyc.map(function (c) { return teamNVis(org, c.id); });

    var h = '<div class="card">' +
      '<div class="form-row"><label>对比团队</label><div class="ctl" style="display:flex;gap:8px;flex-wrap:wrap">' +
      sc.orgs.map(function (o) {
        return chip(o + '（' + membersOfTeam(o).length + '人）', 'histOrg', o, sel.indexOf(o) >= 0);
      }).join('') + '<span class="hint" style="margin:0;align-self:center">最多选择 3 个</span></div></div>' +
      '<div class="form-row"><label>主分析团队</label><div class="ctl"><select data-change="histMainOrg">' +
      sel.map(function (o) {
        return '<option value="' + esc(o) + '"' + (o === org ? ' selected' : '') + '>' + esc(o) + '</option>';
      }).join('') + '</select></div></div>' +
      cycleChips() + '</div>';

    h += compareAlert(cyc);
    h += A.alert('info', '<b>可见性：</b>团队均分<b>仅统计该期已由 HR 授权报告的成员</b>；未授权的成员不计入该期团队均分。');
    h += A.alert('info', '<b>对比口径：</b>本页所有数值（含各期能力趋势变化与明细数据）均为<b>' + BASIS + '</b>（按该期测评项目的计分规则对上级 / 自评 / 平级 / 下属四组均分加权；默认权重为上级 30% / 自评 25% / 平级 20% / 下属 25%，测评管理员在「项目总览 → 计分规则」调整权重后，总分计算公式随之同步调整；某组无有效数值时不参与加权，权重按其余有效组重新归一）。' +
      '团队均分为该团队成员总分的均值。');

    /* 概览 */
    var tA = H.total(vecs[0]), tB = H.total(vecs[vecs.length - 1]);
    var d = (tA != null && tB != null) ? Math.round((tB - tA) * 100) / 100 : null;
    var rows = H.deltaRows(cyc[0].id, vecs[0], cyc[cyc.length - 1].id, vecs[vecs.length - 1], '该期样本不足或报告尚未由 HR 授权');
    var cmp = rows.filter(function (r) { return r.comparable; });
    h += '<div class="grid g4">' +
      A.stat(org, '主分析团队', '当期 ' + ns[ns.length - 1] + ' 人报告已授权') +
      A.stat(tB == null ? '—' : tB.toFixed(2), cyc[cyc.length - 1].short + '年团队总分均分', tB == null ? '样本不足 ' + TEAM_MIN + ' 人' : '满分 5.00') +
      A.stat(d == null ? '—' : (d >= 0 ? '+' : '') + d.toFixed(2), cyc[0].short + '→' + cyc[cyc.length - 1].short + ' 总分变化',
        d == null ? '首末两期不可比' : (d >= 0 ? '整体提升' : '整体下降')) +
      A.stat(cmp.length + ' / ' + CODES.length, '可比能力项', '其余因口径或样本不足不参与计算') +
      '</div>';

    /* 图1：多团队总分趋势 */
    var sTeam = sel.slice(0, 3).map(function (o, i) {
      return {
        name: o, color: COL[i % COL.length],
        data: cyc.map(function (c) { var v = teamVecVis(o, c.id, 'both'); return v ? H.total(v) : null; })
      };
    });
    h += '<div class="card"><h3>团队总分均分趋势（多团队叠加）<span class="more">口径：' + BASIS + '</span></h3>' + CH.line(labels, sTeam, 640, 250) + CH.legend(sTeam) +
      '<div class="hint" style="margin-top:8px">某期该团队<b>已由 HR 授权报告</b>的成员不足 ' + TEAM_MIN + ' 人时，该期不展示团队均分（折线断开）。</div></div>';

    /* 图2：各期能力维度变化（麦肯锡式柱形图，替代原「能力轮廓 + 能力项趋势 + 变化量」三张图） */
    h += '<div class="card"><h3>' + esc(org) + ' 各期能力趋势变化<span class="more">口径：' + BASIS + '</span></h3>' +
      mckBars(abilityGroups(cyc, vecs), cyc) +
      CH.legend(cyc.map(function (c, i) { return { name: c.short + '年', color: COL[i % COL.length] }; })) +
      '<div class="hint" style="margin-top:8px">柱内数字为当期该能力项的<b>团队总分均分（加权）</b>；' +
      '相邻柱形之间的<b>斜向箭头</b>斜率由两柱高度差决定，箭头上方数字为相对上一期的差值：绿色=提升，红色=下降。' +
      '纵轴为 2.5~5.0 截断坐标轴，变化幅度以标注差值为准。</div></div>';

    h += '<div class="card"><h3>评估概览</h3>' + teamText(org, cyc, vecs) + '</div>';

    h += '<div class="card"><h3>明细数据<span class="more">' + esc(org) + '·' + BASIS + '</span></h3>' +
      table([{ label: '能力项' }].concat(labels.map(function (l) { return { label: l, num: 1 }; }))
        .concat([{ label: '平均变化', num: 1 }, { label: '波动幅度', num: 1 }, { label: '趋势' }, { label: '说明' }]),
        CODES.map(function (code) {
          var r = rows.filter(function (x) { return x.code === code; })[0];
          var g = H.grade(r.d);
          var vals = vecs.map(function (v) { return v ? v[code] : null; });
          var vc = volCells(vals);
          return [esc(nameOf(code))]
            .concat(vecs.map(function (v, i) { return cell(v, cyc[i], code); }))
            .concat([vc[0], vc[1], tag(g.t, g.cls),
              r.comparable ? '<span class="tag gray">可比</span>' : '<span class="tag warn">' + esc(r.reason) + '</span>']);
        })) +
      '<div class="hint" style="margin-top:10px"><b>平均变化</b> = 各相邻期次变化量的算术平均；<b>波动幅度</b> = 各期得分的极差（最高 − 最低）。</div></div>';

    h += '<div class="card"><h3>各期参评情况<span class="more">样本量变化直接影响可比性</span></h3>' +
      table([{ label: '期次' }, { label: '测评时间' }, { label: '能力模型' }, { label: '题本版本' },
        { label: '参评人数', num: 1 }, { label: '团队总分均分', num: 1 }, { label: '状态' }],
        cyc.map(function (c, i) {
          var v = vecs[i], t = H.total(v);
          return [esc(c.short + '年'), esc(c.period), esc(c.model), esc(c.qb), ns[i],
            t == null ? '<span class="tag gray">样本不足</span>' : '<b>' + t.toFixed(2) + '</b>',
            ns[i] < TEAM_MIN ? '<span class="tag warn">已授权不足 ' + TEAM_MIN + ' 人，不展示均分</span>' : '<span class="tag ok">可展示</span>'];
        })) + '</div>';

    h += A.alert('warn', '<b>使用边界：</b>团队历史对比仅用于<b>组织诊断与培养效果跟踪</b>，不得用于部门排名或绩效考核。' +
      '团队均分在参评人数 &lt; ' + TEAM_MIN + ' 人时不展示；团队均分变化同时受人员构成与评价人构成变化影响。');
    /* 页面底部：下载对比分析结果（PDF）——嵌入 / 外层承载时由外层统一提供 */
    h += (opt.embed || opt.outer) ? '' : (global.CompareExport ? global.CompareExport.bar() : '');
    return h;
  }

  function teamView() {
    if (isSelfOnly()) {
      return A.pageHead('历史测评数据对比', '团队/部门历史对比') + teamPanel();
    }
    var sc = scope();
    var h = A.pageHead('历史测评数据对比', '范围：' + esc(sc.label) + '　｜　跨期对比基于<b>同一组织</b>的历次团队均分',
      btn('导出历史对比', 'exportHist', 'team', 'primary'));
    h += '<div class="toolbar"><div class="seg">' +
      '<button data-act="histTab" data-arg="person">个体历史对比</button>' +
      '<button class="on" data-act="histTab" data-arg="team">团队/部门历史对比</button></div></div>';
    h += teamPanel();
    return h;
  }

  /* ---------------- 路由 ---------------- */
  A.route('history', {
    render: function () {
      if (S.hist.tab === 'team') return teamView();
      return personView();
    }
  });
  /* 「我的报告-历史对比」：固定本人 */
  A.route('my-history', { render: myHistoryView });

  A.on('histTab', function (t) { S.hist.tab = t; A.go('history'); });
  /* 口径已固定为总分；保留动作以兼容旧页面状态，切换请求一律回落为总分 */
  A.on('histKind', function () { S.hist.kind = 'both'; A.render(); });
  A.on('histUser', function (v) { if (v) { S.hist.uid = v; A.render(); } });
  A.on('histMainOrg', function (v) { S.hist.mainOrg = v; A.render(); });
  A.on('histCycle', function (cid) {
    var m = S.hist.cycles.slice();
    var i = m.indexOf(cid);
    if (i >= 0) {
      if (m.length <= 2) { A.toast('至少保留 2 个期次', 'warn'); return; }
      m.splice(i, 1);
    } else {
      if (m.length >= 4) { A.toast('最多选择 4 个期次', 'warn'); return; }
      m.push(cid);
    }
    S.hist.cycles = H.CYCLES.filter(function (c) { return m.indexOf(c.id) >= 0; }).map(function (c) { return c.id; });
    A.render();
  });
  A.on('histCode', function (code) {
    var m = S.hist.codes.slice();
    var i = m.indexOf(code);
    if (i >= 0) {
      if (m.length <= 1) { A.toast('至少保留 1 个能力项', 'warn'); return; }
      m.splice(i, 1);
    } else {
      if (m.length >= 6) { A.toast('最多选择 6 个能力项', 'warn'); return; }
      m.push(code);
    }
    S.hist.codes = m;
    A.render();
  });
  A.on('histOrg', function (org) {
    var sc = scope();
    var m = (S.hist.orgs || []).filter(function (o) { return sc.orgs.indexOf(o) >= 0; });
    var i = m.indexOf(org);
    if (i >= 0) {
      if (m.length <= 1) { A.toast('至少保留 1 个团队', 'warn'); return; }
      m.splice(i, 1);
    } else {
      if (m.length >= 3) { A.toast('最多选择 3 个团队', 'warn'); return; }
      m.push(org);
    }
    S.hist.orgs = m;
    A.render();
  });
  global.HistoryView = { personPanel: personPanel, teamPanel: teamPanel, scope: scope, teamList: teamList, membersOfTeam: membersOfTeam };

  A.on('exportHist', function (kind) {
    A.logAudit('导出历史对比', (kind === 'team' ? '团队历史对比：' + S.hist.mainOrg : '个体历史对比：' + A.uname(S.hist.uid)), true);
    A.toast('已导出 PNG', 'ok');
  });
})(window);
