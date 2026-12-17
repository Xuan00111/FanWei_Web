/* ============================================================
   历史测评数据（跨期对比）
   ------------------------------------------------------------
   口径与当期一致：总分（加权）= 上级均分×up% + 自评×self% + 平级均分×peer% + 下属均分×down%
   （权重取该期测评项目的计分规则；默认 30% / 25% / 20% / 25%，测评管理员调整后公式同步变化）
   （权重取该期测评项目的计分规则；某组无有效数值时不参与加权，权重按其余有效组重新归一）
   跨期可比性：① 能力项是否存在于该期能力模型 ② 该期是否参评
              ③ 该期样本量是否达到 minSample ④ 组织/职级是否变动
   最新一期（2026）直接取当期计分结果，保证与其它页面数据完全一致
   ============================================================ */
(function (global) {
  'use strict';
  var DB = global.DB, V = global.Compare;
  var CODES = DB.MODEL.reduce(function (a, d) { return a.concat(d.items.map(function (i) { return i.code; })); }, []);
  var OLD = CODES.filter(function (c) { return ['L9', 'L10'].indexOf(c) < 0; });   // 往期未设「灵活适应」「责任感」
  var MIN = DB.PROJECT.rule.minSample;
  var TEAM_MIN = 3;   /* 团队 / 群体均值门槛，与评价人组最小样本量相互独立 */

  /* ---------- 历次测评项目（期次） ----------
     modelId 指向该期所用的能力模型；同一套模型的不同版本（如 V1.0 / V1.2）视为同一模型，
     可跨期比较；不同模型（如通用领导力 vs 职能序列）能力项不通用，不可直接比较。 */
  var CYCLES = [
    { id: 'P2023', short: '2023', name: '2023年度管理者领导力360测评',
      period: '2023-04-03 ~ 2023-04-28', model: '通用领导力模型 V0.8', modelId: 'M-LEAD', qb: '通用领导力360题本 V0.8',
      items: OLD.filter(function (c) { return c !== 'L5'; }), subjects: 74, source: '线下Excel导入',
      note: '本期能力模型尚未设置「协同增效」「灵活适应」「责任感」' },
    { id: 'P2024', short: '2024', name: '2024年度管理者领导力360测评',
      period: '2024-04-08 ~ 2024-05-06', model: '通用领导力模型 V0.9', modelId: 'M-LEAD', qb: '通用领导力360题本 V0.9',
      items: OLD.slice(), subjects: 78, source: '线下Excel导入',
      note: '新增「协同增效」能力项' },
    { id: 'P2025', short: '2025', name: '2025年度管理者领导力360测评',
      period: '2025-05-06 ~ 2025-05-30', model: '通用领导力模型 V0.9', modelId: 'M-LEAD', qb: '通用领导力360题本 V0.9',
      items: OLD.slice(), subjects: 83, source: '系统内测评',
      note: '「培育他人」由 4 题调整为 5 题，题目措辞修订' },
    { id: 'P2026', short: '2026', name: '2026年管理者领导力360测评',
      period: '2026-12-01 ~ 2026-12-20', model: '通用领导力模型 V1.0', modelId: 'M-LEAD', qb: '通用领导力360题本 V1.0',
      items: CODES.slice(), subjects: 86, source: '系统内测评', current: true,
      note: '本期新增「灵活适应」「责任感」两项，十大核心能力齐备' }
  ];

  /* ---------- 演示用确定性随机 ---------- */
  function h(s) {
    var x = 0;
    for (var i = 0; i < s.length; i++) x = (x * 131 + s.charCodeAt(i)) % 1000003;
    return x;
  }
  function rnd(s) { return (h(s) % 1000) / 1000; }
  function r2(x) { return Math.round(x * 100) / 100; }
  function clamp(x) { return Math.min(4.8, Math.max(2.8, x)); }
  function avg(a) { return a.reduce(function (s, x) { return s + x; }, 0) / a.length; }

  /* ---------- 参评与组织/职级变动 ---------- */
  /* 首次参评期次序号（0=2023）；早于该期次的期次视为"未参评" */
  var FIRST = { u18: 1, u25: 1, u22: 2 };
  /* 组织变动（按期次快照） */
  var ORG_HIST = {
    u10: ['一工厂二班', '一工厂二班', '一工厂三班', '一工厂三班'],
    u21: ['二工厂一班', '二工厂一班', '二工厂一班', '二工厂一班']
  };
  /* 职级变动（按期次快照） */
  var LVL_HIST = {
    u2: ['组长', '主管', '主管', '主管'],
    u3: ['组长', '主管', '主管', '主管'],
    u9: ['组长', '组长', '组长', '组长']
  };
  var POS_BY_LEVEL = { '经理': '厂长', '主管': '主管', '组长': '班组长' };

  /* 王建国（u2）为需求说明书中的演示对象，历史数据按脚本固化，保证叙事连贯 */
  var CURATED = {
    u2: {
      P2023: { other: { L1: 2.90, L2: 3.52, L3: 3.80, L4: 3.18, L5: null, L6: 3.70, L7: 2.95, L8: 3.42, L9: null, L10: null },
               self:  { L1: 3.20, L2: 3.60, L3: 4.00, L4: 3.40, L5: null, L6: 3.90, L7: 3.80, L8: 3.50, L9: null, L10: null } },
      P2024: { other: { L1: 2.98, L2: 3.60, L3: 3.90, L4: 3.25, L5: 4.05, L6: 3.78, L7: 3.05, L8: 3.50, L9: null, L10: null },
               self:  { L1: 3.25, L2: 3.65, L3: 4.05, L4: 3.45, L5: 3.40, L6: 3.95, L7: 3.90, L8: 3.55, L9: null, L10: null } },
      P2025: { other: { L1: 3.05, L2: 3.66, L3: 4.00, L4: 3.32, L5: 4.18, L6: 3.85, L7: 3.12, L8: 3.55, L9: null, L10: null },
               self:  { L1: 3.30, L2: 3.70, L3: 4.15, L4: 3.50, L5: 3.50, L6: 4.00, L7: 4.05, L8: 3.60, L9: null, L10: null } }
    }
  };

  /* ---------- 生成快照 ---------- */
  var SNAP = {};      // SNAP[uid][cycleId] = {org, level, pos, other:{}, self:{}, n:{}}
  var UMAP = {};
  var LAST = CYCLES.length - 1;

  V.allSubjects().forEach(function (u) {
    UMAP[u.id] = u;
    SNAP[u.id] = {};
    var cur = DB.SCORES[u.id];
    var curOther = V.vec(u.id), curSelf = V.selfVec(u.id);
    var first = FIRST[u.id] || 0;

    CYCLES.forEach(function (cy, ci) {
      if (ci < first) { SNAP[u.id][cy.id] = null; return; }
      var org = (ORG_HIST[u.id] && ORG_HIST[u.id][ci]) || u.org;
      var level = (LVL_HIST[u.id] && LVL_HIST[u.id][ci]) || u.level;
      var pos = (level === u.level) ? u.pos : (POS_BY_LEVEL[level] || u.pos);
      var other = {}, self = {};

      CODES.forEach(function (code) {
        if (cy.items.indexOf(code) < 0) { other[code] = null; self[code] = null; return; }
        if (ci === LAST) { other[code] = curOther[code]; self[code] = curSelf[code]; return; }
        var cu = CURATED[u.id] && CURATED[u.id][cy.id];
        if (cu) { other[code] = cu.other[code]; self[code] = cu.self[code]; return; }

        var back = LAST - ci;
        var drift = -0.12 + 0.32 * rnd(u.id + code + 'd');        // 年均变化（正=逐年提升）
        var noise = (rnd(u.id + code + cy.id) - 0.5) * 0.18;
        var b = curOther[code];
        other[code] = b == null ? null : r2(clamp(b - back * drift + noise));
        var sb = curSelf[code];
        self[code] = sb == null ? null : r2(clamp(sb - back * drift * 1.15 + noise * 1.2));
      });

      SNAP[u.id][cy.id] = {
        cycle: cy.id, org: org, level: level, pos: pos,
        other: other, self: self,
        n: { up: cur.groups.up, peer: cur.groups.peer, down: cur.groups.down, self: cur.groups.self, valid: cur.groups.valid }
      };
    });
  });

  /* ---------- 对外接口 ---------- */
  var H = {};
  H.CODES = CODES;
  H.MIN = MIN;
  H.TEAM_MIN = TEAM_MIN;
  H.CYCLES = CYCLES;
  H.cycle = function (cid) {
    for (var i = 0; i < CYCLES.length; i++) if (CYCLES[i].id === cid) return CYCLES[i];
    return null;
  };
  H.cycleIndex = function (cid) {
    for (var i = 0; i < CYCLES.length; i++) if (CYCLES[i].id === cid) return i;
    return -1;
  };
  /* 计分调整后刷新当期快照：往期数据为历史事实，保持不变；仅最新一期跟随当前计分结果 */
  H.refresh = function (uid) {
    var cur = DB.SCORES[uid], snap = (SNAP[uid] || {})[CYCLES[LAST].id];
    WBOTH = {};
    if (!cur || !snap) return;
    var o = V.vec(uid), sf = V.selfVec(uid);
    CODES.forEach(function (c) {
      if (CYCLES[LAST].items.indexOf(c) < 0) { snap.other[c] = null; snap.self[c] = null; return; }
      snap.other[c] = o[c];
      snap.self[c] = sf[c];
    });
    snap.n = { up: cur.groups.up, peer: cur.groups.peer, down: cur.groups.down, self: cur.groups.self, valid: cur.groups.valid };
  };

  /* 某期是否设置该能力项 */
  H.hasItem = function (cid, code) {
    var cy = H.cycle(cid);
    return !!cy && cy.items.indexOf(code) >= 0;
  };
  H.snap = function (uid, cid) { return (SNAP[uid] || {})[cid] || null; };
  /* kind: 'both' = 总分（自评 + 他评叠加，每能力项取两者算术平均）；'self' = 自评；'other' = 他评均分
     对比分析统一采用总分口径，'self' / 'other' 仅在「总分 / 自评 / 他评 历史数值对比」中作为分项展示 */
  /* 总分（加权）向量缓存：计分调整后由 H.refresh 清空 */
  var WBOTH = {};
  H.clearCache = function () { WBOTH = {}; };
  H.vec = function (uid, cid, kind) {
    var s = H.snap(uid, cid);
    if (!s) return null;
    if (kind === 'self') return s.self;
    if (kind === 'both') {
      /* 总分（加权）：按该期计分规则对 上级 / 自评 / 平级 / 下属 四组均分加权 */
      var key = uid + '|' + cid;
      if (WBOTH[key]) return WBOTH[key];
      var o = {}, sc = H.scFor(uid, cid);
      if (sc) {
        var w = V.ruleOf(cid);
        sc.items.forEach(function (it) { o[it.code] = V.weightedItem(it, w); });
      }
      WBOTH[key] = o;
      return o;
    }
    return s.other;
  };
  H.total = function (v) {
    if (!v) return null;
    var ks = CODES.filter(function (c) { return v[c] != null; });
    if (!ks.length) return null;
    return r2(avg(ks.map(function (c) { return v[c]; })));
  };

  /* 某期参与测评的全部被评价者 */
  H.participants = function (cid) {
    return Object.keys(SNAP).filter(function (uid) { return !!SNAP[uid][cid]; })
      .map(function (uid) { return UMAP[uid]; });
  };
  H.membersOf = function (org, cid) {
    return H.participants(cid).filter(function (u) {
      var s = SNAP[u.id][cid];
      return s.org === org || s.org.indexOf(org) === 0;
    });
  };
  H.meanOf = function (members, cid, kind) {
    if (!members || members.length < TEAM_MIN) return null;
    var o = {};
    CODES.forEach(function (c) {
      var vs = members.map(function (u) { var v = H.vec(u.id, cid, kind); return v ? v[c] : null; })
        .filter(function (x) { return x != null; });
      o[c] = vs.length >= TEAM_MIN ? r2(avg(vs)) : null;
    });
    return o;
  };
  H.teamVec = function (org, cid, kind) { return H.meanOf(H.membersOf(org, cid), cid, kind); };
  H.companyVec = function (cid, kind) { return H.meanOf(H.participants(cid), cid, kind); };

  /* ---------- 某一期的完整报告计分对象（供「我的报告」历年报告目录查看/下载） ----------
     · 最新一期直接返回当前计分结果 DB.SCORES[uid]，与其它页面完全一致（含计分调整后的数值）
     · 往期由快照派生：自评 / 他评均分取自快照；上级 / 平级 / 下属各组得分按确定性规则还原，
       并保证「三组均分的算术平均」恰好等于该期他评均分，保证报告内部自洽
     · 该期能力模型未设置的能力项标记 na=true，报告展示为「该期未设此项」 */
  function buildOpenFor(uid, cy, items, groups) {
    var valid = items.filter(function (it) { return it.other != null; });
    if (!valid.length) return [{ grp: '评价人组', items: ['该期暂无有效评价数据。'] }];
    var top = valid.slice().sort(function (a, b) { return b.other - a.other; })[0];
    var low = valid.slice().sort(function (a, b) { return a.other - b.other; })[0];
    var nm = function (code) {
      var all = DB.MODEL.reduce(function (a, d) { return a.concat(d.items); }, []);
      var c = all.filter(function (x) { return x.code === code; })[0];
      return c ? c.name : code;
    };
    var g = [];
    if (groups.down) {
      g.push({ grp: '下属组（' + groups.down + '条）', items: [
        '在"' + nm(top.code) + '"方面的表现获得团队一致认可。',
        '希望能在"' + nm(low.code) + '"上给予更多具体指导与标准说明。' ] });
    }
    g.push({ grp: '平级组（' + (groups.peer || 0) + '条）', items: [
      '跨部门配合时态度积极，愿意协调资源。',
      '在"' + nm(low.code) + '"方面还有提升空间，建议加强经验沉淀。' ] });
    g.push({ grp: '上级组（' + (groups.up || 0) + '条）', items: [
      '执行力与责任心稳定；"' + nm(low.code) + '"需重点改进。' ] });
    return g;
  }
  function buildAIFor(u, cy, items) {
    var valid = items.filter(function (it) { return it.other != null; });
    if (!valid.length) {
      return { strength: u.name + '在' + cy.short + '年测评中暂无有效他评数据。', improve: '暂无待改进项分析。', actions: [] };
    }
    var nm = function (code) {
      var all = DB.MODEL.reduce(function (a, d) { return a.concat(d.items); }, []);
      var c = all.filter(function (x) { return x.code === code; })[0];
      return c ? c.name : code;
    };
    var sorted = valid.slice().sort(function (a, b) { return b.other - a.other; });
    var top = sorted[0], top2 = sorted[1] || sorted[0];
    var low = sorted[sorted.length - 1], low2 = sorted[sorted.length - 2] || low;
    var blind = items.filter(function (it) { return it.flag === '盲区'; })[0];
    var under = items.filter(function (it) { return it.flag === '被低估'; })[0];
    var s = u.name + '在' + cy.short + '年测评中，"' + nm(top.code) + '"（他评均分 ' + top.other.toFixed(2) + '）与"' +
      nm(top2.code) + '"（' + top2.other.toFixed(2) + '）两项获得各评价人组的一致认可，是当期最可靠的能力优势。';
    var im = '"' + nm(low.code) + '"（' + low.other.toFixed(2) + '）与"' + nm(low2.code) + '"（' +
      low2.other.toFixed(2) + '）是当期他评得分相对较低的两项。';
    if (blind) im += '其中"' + nm(blind.code) + '"自评 ' + blind.self.toFixed(1) + ' 与他评 ' +
      blind.other.toFixed(2) + ' 存在 +' + blind.diff.toFixed(2) + ' 的显著差异，提示本人自我评价高于他人实际感受。';
    if (under) im += '"' + nm(under.code) + '"他评高于自评（' + under.diff.toFixed(2) + '），说明该方面表现被自己低估。';
    return {
      strength: s, improve: im,
      actions: [
        { t: '围绕"' + nm(low.code) + '"制定季度改进计划，明确 2 项可观察的行为目标（关联能力项：' + nm(low.code) + '）', owner: '本人', due: (Number(cy.short) + 1) + '-03-31' },
        { t: '与直接上级进行 1 次发展对话，澄清"' + nm(low2.code) + '"的具体差距与期望标准', owner: '本人', due: (Number(cy.short) + 1) + '-01-31' },
        { t: '在"' + nm(top.code) + '"方面沉淀 1 份可复用的做法总结，供同班组参考', owner: '本人', due: (Number(cy.short) + 1) + '-04-30' }
      ]
    };
  }

  H.scFor = function (uid, cid) {
    var cy = H.cycle(cid), s = H.snap(uid, cid);
    if (!cy || !s) return null;
    if (cid === CYCLES[LAST].id && DB.SCORES[uid]) return DB.SCORES[uid];   /* 当期：实时计分结果 */
    var u = UMAP[uid];
    var n = s.n || { up: 1, peer: 3, down: 0, self: 1, valid: 0 };
    var groups = { up: n.up || 0, peer: n.peer || 0, down: n.down || 0, self: n.self || 0,
      valid: (n.up || 0) + (n.peer || 0) + (n.down || 0) + (n.self || 0),
      total: (n.up || 0) + (n.peer || 0) + (n.down || 0) + (n.self || 0) };
    /* 展示规则与当期一致：上级组不匿名，1 份即展示；平级 / 下属需达到最小样本量 */
    var wU = groups.up >= 1 ? groups.up : 0;
    var wP = groups.peer >= MIN ? groups.peer : 0;
    var wD = (groups.down >= MIN && s.downNA !== true) ? groups.down : 0;

    var items = CODES.map(function (code) {
      if (cy.items.indexOf(code) < 0) {
        return { code: code, self: null, up: null, peer: null, down: null, other: null, diff: null,
          flag: '', na: true, downNA: groups.down === 0 };
      }
      var self = s.self[code], other = s.other[code];
      if (other == null) {
        return { code: code, self: self, up: null, peer: null, down: null, other: null, diff: null,
          flag: '样本不足', downNA: groups.down === 0 };
      }
      /* 还原各组得分：使「有效组的算术平均」严格等于该期他评均分。
         做法：给前 n-1 个有效组加确定性偏移，最后一个有效组由 other 反推。 */
      var nG = (wU ? 1 : 0) + (wP ? 1 : 0) + (wD ? 1 : 0);
      var da = (rnd(uid + code + cid + 'gu') - 0.5) * 0.26;
      var db = (rnd(uid + code + cid + 'gp') - 0.5) * 0.18;
      var up = null, peer = null, down = null;
      if (nG === 3) {
        up = r2(clamp(other + da));
        peer = r2(clamp(other + db));
        down = r2(clamp(other * 3 - up - peer));
      } else if (nG === 2) {
        if (wU && wP) { up = r2(clamp(other + da)); peer = r2(clamp(other * 2 - up)); }
        else if (wU && wD) { up = r2(clamp(other + da)); down = r2(clamp(other * 2 - up)); }
        else { peer = r2(clamp(other + db)); down = r2(clamp(other * 2 - peer)); }
      } else if (nG === 1) {
        if (wU) up = r2(other); else if (wP) peer = r2(other); else down = r2(other);
      }
      var diff = (self == null) ? null : r2(self - other);
      var flag = diff == null ? '' : (diff >= 0.5 ? '盲区' : (diff <= -0.5 ? '被低估' : ''));
      return { code: code, self: self, up: up, peer: peer, down: down, other: other, diff: diff,
        flag: flag, downNA: groups.down === 0 };
    });

    return { groups: groups, items: items, open: buildOpenFor(uid, cy, items, groups), ai: buildAIFor(u, cy, items), _cycle: cy.id };
  };
  /* 某被评价者参评过的全部期次（按年份倒序），用于「我的报告」历年报告目录 */
  H.cyclesOf = function (uid) {
    return CYCLES.filter(function (c) { return !!H.snap(uid, c.id); }).slice().reverse();
  };

  H.orgList = function (cid) {
    var seen = {}, out = [];
    H.participants(cid).forEach(function (u) {
      var o = SNAP[u.id][cid].org;
      if (!seen[o]) { seen[o] = 1; out.push(o); }
    });
    return out;
  };
  /* 全部期次出现过的组织（用于下拉，避免某期无该组织时选项消失） */
  H.allOrgs = function () {
    var seen = {}, out = [];
    CYCLES.forEach(function (cy) {
      H.orgList(cy.id).forEach(function (o) { if (!seen[o]) { seen[o] = 1; out.push(o); } });
    });
    return out;
  };

  /* 逐能力项的跨期差值；不可比项给出原因 */
  H.deltaRows = function (cidA, va, cidB, vb, naReason) {
    return CODES.map(function (c) {
      var a = va ? va[c] : null, b = vb ? vb[c] : null;
      var reason = '';
      if (!va || !vb) reason = naReason || '该期未参评';
      else if (!H.hasItem(cidA, c) || !H.hasItem(cidB, c)) reason = '该期未设此能力项';
      else if (a == null || b == null) reason = '样本不足';
      var d = (a != null && b != null && !reason) ? r2(b - a) : null;
      return { code: c, a: a, b: b, d: d, comparable: d != null, reason: reason };
    });
  };
  /* 变化量分级 */
  H.grade = function (d) {
    if (d == null) return { t: '不可比', cls: 'gray' };
    if (d >= 0.5) return { t: '显著提升', cls: 'ok' };
    if (d >= 0.2) return { t: '稳步提升', cls: 'ok' };
    if (d > -0.2) return { t: '基本持平', cls: 'gray' };
    if (d > -0.5) return { t: '有所下降', cls: 'warn' };
    return { t: '显著下降', cls: 'err' };
  };

  global.Hist = H;
})(window);
