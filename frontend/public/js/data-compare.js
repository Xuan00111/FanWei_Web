/* ============================================================
   对比分析演示数据：扩充被评价者评分（按组织 / 职级维度）
   计分口径：总分（加权）= 上级均分×up% + 自评×self% + 平级均分×peer% + 下属均分×down%
   （默认 30% / 25% / 20% / 25%；权重随测评项目配置，测评管理员调整后公式与计算同步变化）
             （权重取该测评项目的计分规则，可由测评管理员调整）
             某组无有效数值（样本不足 / 不适用）时不参与加权，权重按其余有效组重新归一
   系统对外展示的 360 结果统一采用「总分（加权）」，这是唯一口径；他评均分仅作为
   报告明细中的中间量（用于自评与他评的差异标记），不作为展示口径
   样本量规则：某评价人组有效答卷 < minSample 时不展示该组分数（默认 1 份）
   团队/群体均值门槛：TEAM_MIN（与评价人组最小样本量相互独立）
   ============================================================ */
(function (global) {
  'use strict';
  var DB = global.DB;
  /* 能力项编码随能力模型动态变化（管理 / 专业 / 通用三大维度） */
  var CODES = DB.MODEL.reduce(function (a, d) { return a.concat(d.items.map(function (i) { return i.code; })); }, []);
  var MIN = DB.PROJECT.rule.minSample;
  /* 团队 / 群体均值的最小人数门槛：与「评价人组最小样本量」是两个不同概念，
     不能随匿名策略的最小样本量一起改成 1 —— 否则单人团队也会输出"团队均值"。 */
  var TEAM_MIN = 3;

  /* n: [上级, 平级, 下属, 自评, 无效答卷]；down 为 null 表示该组样本不足不展示 */
  var RAW = {
    u1:  { n: [1, 3, 3, 1, 0], self: [4.4, 4.0, 4.2, 4.1, 4.3, 4.3, 3.9, 4.2, 3.8], up: [4.3, 4.2, 4.4, 4.0, 4.2, 4.5, 3.7, 4.1, 3.8], peer: [4.2, 4.1, 4.3, 4.0, 4.2, 4.4, 3.6, 4.0, 3.7], down: [4.1, 4.0, 4.2, 4.0, 4.2, 4.3, 3.5, 3.9, 3.6] },
    u3:  { n: [1, 3, 3, 1, 1], self: [3.9, 3.7, 3.8, 3.6, 4.2, 4.0, 3.5, 3.9, 3.4], up: [3.7, 3.9, 3.8, 3.8, 4.1, 4.3, 3.4, 3.8, 3.5], peer: [3.6, 3.9, 3.7, 3.8, 4.1, 4.2, 3.3, 3.7, 3.4], down: [3.5, 3.9, 3.6, 3.8, 4.1, 4.1, 3.2, 3.6, 3.3] },
    u4:  { n: [1, 3, 1, 1, 0], self: [3.8, 3.6, 3.5, 3.7, 4.4, 4.1, 3.6, 3.9, 3.5], up: [3.3, 3.8, 3.7, 3.6, 4.4, 4.1, 3.5, 3.7, 3.4], peer: [3.2, 3.7, 3.6, 3.5, 4.3, 4.0, 3.4, 3.6, 3.3], down: [3.1, 3.6, 3.5, 3.4, 4.2, 3.9, 3.3, 3.5, 3.2] },
    u5:  { n: [1, 3, 1, 1, 0], self: [3.6, 3.8, 4.0, 3.5, 4.0, 3.9, 3.4, 3.8, 3.6], up: [3.6, 3.5, 4.2, 3.7, 3.9, 4.1, 3.6, 3.7, 3.5], peer: [3.5, 3.4, 4.1, 3.6, 3.9, 4.0, 3.5, 3.6, 3.4], down: [3.4, 3.3, 4.0, 3.5, 3.8, 3.9, 3.4, 3.5, 3.3] },
    u6:  { n: [1, 3, 3, 1, 0], self: [4.2, 4.1, 3.9, 4.0, 4.2, 4.0, 3.8, 4.1, 3.9], up: [4.0, 4.0, 4.1, 3.9, 4.4, 4.2, 3.8, 4.0, 3.8], peer: [3.9, 4.0, 4.0, 3.9, 4.3, 4.1, 3.7, 3.9, 3.7], down: [3.8, 4.0, 3.9, 3.9, 4.2, 4.0, 3.6, 3.8, 3.6] },
    u7:  { n: [1, 3, 3, 1, 0], self: [4.0, 3.9, 4.3, 3.9, 4.1, 3.8, 3.7, 4.0, 3.8], up: [3.9, 3.6, 4.5, 3.9, 4.0, 4.2, 3.9, 3.9, 3.7], peer: [3.8, 3.5, 4.4, 3.8, 4.0, 4.1, 3.8, 3.8, 3.6], down: [3.7, 3.4, 4.3, 3.7, 3.9, 4.0, 3.7, 3.7, 3.5] },
    u8:  { n: [1, 3, 0, 1, 0], self: [3.6, 3.7, 3.6, 3.4, 4.1, 4.0, 3.4, 3.8, 3.5], up: [3.4, 3.9, 3.5, 3.6, 4.0, 4.2, 3.3, 3.7, 3.4], peer: [3.3, 3.8, 3.4, 3.5, 3.9, 4.1, 3.2, 3.6, 3.3], down: null },
    u9:  { n: [1, 3, 0, 1, 1], self: [3.4, 3.8, 3.5, 3.6, 3.9, 4.1, 3.3, 3.7, 3.4], up: [3.6, 3.7, 3.6, 3.5, 4.1, 4.0, 3.2, 3.6, 3.3], peer: [3.5, 3.6, 3.5, 3.4, 4.0, 3.9, 3.1, 3.5, 3.2], down: null },
    u10: { n: [1, 3, 0, 1, 0], self: [3.7, 3.4, 3.6, 3.5, 3.9, 3.8, 3.2, 3.6, 3.3], up: [3.2, 3.6, 3.4, 3.3, 3.9, 4.1, 3.0, 3.5, 3.1], peer: [3.1, 3.5, 3.3, 3.2, 3.8, 4.0, 2.9, 3.4, 3.0], down: null },
    u11: { n: [1, 3, 0, 1, 0], self: [3.5, 3.6, 3.4, 3.7, 4.0, 4.1, 3.3, 3.7, 3.4], up: [3.5, 3.8, 3.7, 3.6, 4.0, 4.3, 3.1, 3.6, 3.3], peer: [3.4, 3.7, 3.6, 3.5, 3.9, 4.2, 3.0, 3.5, 3.2], down: null },
    u12: { n: [1, 3, 0, 1, 0], self: [3.5, 3.5, 3.7, 3.4, 3.8, 3.7, 3.5, 3.6, 3.4], up: [3.3, 3.4, 3.9, 3.4, 3.8, 4.0, 3.4, 3.5, 3.3], peer: [3.2, 3.3, 3.8, 3.3, 3.7, 3.9, 3.3, 3.4, 3.2], down: null },
    /* 生产总监 / 生产VP（高层演示） */
    u26: { n: [1, 3, 4, 1, 0], self: [4.3, 4.2, 4.4, 4.3, 4.2, 4.4, 4.0, 4.4, 4.1], up: [4.1, 4.0, 4.3, 4.2, 4.0, 4.3, 3.8, 4.2, 3.9], peer: [4.0, 3.9, 4.2, 4.1, 3.9, 4.2, 3.7, 4.1, 3.8], down: [3.9, 3.8, 4.1, 4.0, 3.8, 4.1, 3.6, 4.0, 3.7] },
    u27: { n: [1, 0, 4, 1, 0], self: [4.4, 4.3, 4.5, 4.4, 4.2, 4.5, 4.1, 4.5, 4.2], up: [4.3, 4.2, 4.4, 4.3, 4.1, 4.4, 4.0, 4.3, 4.1], peer: [4.2, 4.1, 4.3, 4.2, 4.0, 4.3, 3.9, 4.2, 4.0], down: [4.1, 4.0, 4.2, 4.1, 3.9, 4.2, 3.8, 4.1, 3.9] }
  };

  /* 若 RAW 的数组长度小于当前能力项数量，按确定性规则补齐，保证新增维度后不报错 */
  function padRaw(r, seed) {
    ['self', 'up', 'peer', 'down'].forEach(function (k) {
      var arr = r[k];
      if (!arr) return;
      var base0 = arr.length || 7;
      for (var i = arr.length; i < CODES.length; i++) {
        var b = arr[i % base0];
        arr.push(b == null ? null : r2(clamp(b - 0.10 + ((seed + i) % 5) * 0.04)));
      }
    });
  }
  Object.keys(RAW).forEach(function (uid, i) { padRaw(RAW[uid], i + 1); });

  /* ---------- 补充演示人员 ----------
     目的：让各班组、各职级的样本量达到 minSample(3)，否则"团队对比"全部显示"样本不足"，
     无法演示对比能力。班组长无下属评价人，down 组按"不适用"处理（非样本不足）。 */
  var EXTRA_USERS = [
    { id: 'u16', name: '林涛', no: '10261', org: '船体车间一班', pos: '班组长', level: '组长', status: '在职' },
    { id: 'u17', name: '黄勇', no: '10262', org: '船体车间一班', pos: '班组长', level: '组长', status: '在职' },
    { id: 'u18', name: '徐峰', no: '10271', org: '船体车间二班', pos: '班组长', level: '组长', status: '在职' },
    { id: 'u19', name: '朱林', no: '10272', org: '船体车间二班', pos: '班组长', level: '组长', status: '在职' },
    { id: 'u20', name: '胡斌', no: '10281', org: '船体车间三班', pos: '班组长', level: '组长', status: '在职' },
    { id: 'u21', name: '郭磊', no: '10291', org: '涂装车间一班', pos: '班组长', level: '组长', status: '在职' },
    { id: 'u22', name: '罗宇', no: '10292', org: '涂装车间一班', pos: '班组长', level: '组长', status: '在职' },
    { id: 'u23', name: '高翔', no: '10293', org: '涂装车间一班', pos: '班组长', level: '组长', status: '在职' },
    { id: 'u24', name: '梁伟', no: '10301', org: '机电车间一班', pos: '班组长', level: '组长', status: '在职' },
    { id: 'u25', name: '宋健', no: '10302', org: '机电车间一班', pos: '班组长', level: '组长', status: '在职' }
  ];
  EXTRA_USERS.forEach(function (u) {
    if (!DB.USERS.filter(function (x) { return x.id === u.id; }).length) DB.USERS.push(u);
  });

  function r2(x) { return Math.round(x * 100) / 100; }
  function clamp(x) { return Math.min(4.8, Math.max(2.8, x)); }
  function genRaw(seed, base, downN) {
    var self = [], up = [], peer = [], down = [];
    for (var k = 0; k < CODES.length; k++) {
      var j = ((seed * 3 + k * 5) % 7 - 3) * 0.08;   // 确定性的能力项差异
      self.push(r2(clamp(base + 0.15 + j)));
      up.push(r2(clamp(base + 0.06 + j * 0.8)));
      peer.push(r2(clamp(base - 0.03 + j * 0.7)));
      down.push(downN ? r2(clamp(base - 0.10 + j * 0.6)) : null);
    }
    return { n: [1, 3, downN, 1, 0], self: self, up: up, peer: peer, down: downN ? down : null };
  }
  var EXTRA_BASE = { u16: 3.9, u17: 3.6, u18: 4.1, u19: 3.5, u20: 3.8, u21: 3.7, u22: 4.0, u23: 3.4, u24: 3.8, u25: 3.6 };
  Object.keys(EXTRA_BASE).forEach(function (uid, i) { RAW[uid] = genRaw(i + 1, EXTRA_BASE[uid], 0); });

  /* 开放题与 AI 文案按得分自动生成，避免与分数不一致 */
  function buildOpen(u, items) {
    var valid = items.filter(function (it) { return it.other != null; });
    var top = valid.slice().sort(function (a, b) { return b.other - a.other; })[0];
    var low = valid.slice().sort(function (a, b) { return a.other - b.other; })[0];
    var tn = DB.MODEL.reduce(function (a, d) { return a.concat(d.items); }, [])
      .filter(function (c) { return c.code === top.code; })[0].name;
    var ln = DB.MODEL.reduce(function (a, d) { return a.concat(d.items); }, [])
      .filter(function (c) { return c.code === low.code; })[0].name;
    var g = u.level === '组长' ? [] : [{ grp: '下属组（' + (RAW[u.id].n[2] || 0) + '条）', items: [
      '在"' + tn + '"方面的表现获得团队一致认可。',
      '希望能在"' + ln + '"上给予更多具体指导与标准说明。' ] }];
    g.push({ grp: '平级组（3条）', items: [
      '跨班组配合时态度积极，愿意协调资源。',
      '在"' + ln + '"方面还有提升空间，建议加强经验沉淀。' ] });
    g.push({ grp: '上级组（1条）', items: [
      '执行力与责任心稳定；"' + ln + '"需重点改进。' ] });
    return g;
  }

  function buildAI(u, items) {
    var valid = items.filter(function (it) { return it.other != null; });
    var sorted = valid.slice().sort(function (a, b) { return b.other - a.other; });
    var top = sorted[0], top2 = sorted[1] || sorted[0];
    var low = sorted[sorted.length - 1], low2 = sorted[sorted.length - 2] || low;
    var nm = function (c) {
      return DB.MODEL.reduce(function (a, d) { return a.concat(d.items); }, [])
        .filter(function (x) { return x.code === c; })[0].name;
    };
    var blind = items.filter(function (it) { return it.flag === '盲区'; })[0];
    var under = items.filter(function (it) { return it.flag === '被低估'; })[0];
    var s = u.name + '在"' + nm(top.code) + '"（他评均分 ' + top.other.toFixed(2) + '）与"' +
      nm(top2.code) + '"（' + top2.other.toFixed(2) + '）两项上获得各评价人组的一致认可，是其当前最可靠的能力优势。';
    var im = '"' + nm(low.code) + '"（' + low.other.toFixed(2) + '）与"' + nm(low2.code) + '"（' +
      low2.other.toFixed(2) + '）是他评得分相对较低的两项。';
    if (blind) im += '其中"' + nm(blind.code) + '"自评 ' + blind.self.toFixed(1) + ' 与他评 ' +
      blind.other.toFixed(2) + ' 存在 +' + blind.diff.toFixed(2) + ' 的显著差异，提示本人自我评价高于他人实际感受。';
    if (under) im += '"' + nm(under.code) + '"他评高于自评（' + under.diff.toFixed(2) + '），说明该方面表现被自己低估。';
    return {
      strength: s,
      improve: im,
      actions: [
        { t: '围绕"' + nm(low.code) + '"制定季度改进计划，明确 2 项可观察的行为目标（关联能力项：' + nm(low.code) + '）', owner: '本人', due: '2027-03-31' },
        { t: '与直接上级进行 1 次发展对话，澄清"' + nm(low2.code) + '"的具体差距与期望标准', owner: '本人', due: '2027-01-31' },
        { t: '在"' + nm(top.code) + '"方面沉淀 1 份可复用的做法总结，供同班组参考', owner: '本人', due: '2027-04-30' }
      ]
    };
  }

  Object.keys(RAW).forEach(function (uid) {
    if (DB.SCORES[uid]) return;              // u2 保留原始完整数据
    var r = RAW[uid], u = null;
    for (var i = 0; i < DB.USERS.length; i++) if (DB.USERS[i].id === uid) u = DB.USERS[i];
    if (!u) return;

    var items = CODES.map(function (code, k) {
      var upN = r.n[0], peerN = r.n[1], downN = r.n[2];
      /* 上级评价人不匿名（被评价者可见其姓名），且规则默认「上级 1 人」（HR 可调整），
         因此上级组不适用「最小有效样本量」规则：有 1 份有效答卷即展示该组分数。
         最小样本量规则仅用于平级、下属等匿名评价人组。 */
      var up = upN >= 1 ? r.up[k] : null;
      var peer = peerN >= MIN ? r.peer[k] : null;
      var down = (downN >= MIN && r.down) ? r.down[k] : null;
      /* 他评均分 =（上级均分 + 平级均分 + 下级均分）/ 3；
         某组无有效数值时不参与平均，按其余有效组取算术平均 */
      var gs = [up, peer, down].filter(function (x) { return x != null; });
      var other = gs.length ? Math.round(gs.reduce(function (a, b) { return a + b; }, 0) / gs.length * 100) / 100 : null;
      var self = r.self[k];
      var diff = other == null ? null : Math.round((self - other) * 100) / 100;
      var flag = other == null ? '样本不足' : (diff >= 0.5 ? '盲区' : (diff <= -0.5 ? '被低估' : ''));
      /* downNA：该层级无下属评价人（班组长），属"不适用"而非样本不足 */
      return { code: code, self: self, up: up, peer: peer, down: down, other: other, diff: diff, flag: flag,
        downNA: downN === 0 };
    });

    var valid = r.n[0] + r.n[1] + r.n[2] + r.n[3];
    DB.SCORES[uid] = {
      groups: { up: r.n[0], peer: r.n[1], down: r.n[2], self: r.n[3], valid: valid, total: valid + r.n[4] },
      items: items,
      open: buildOpen(u, items),
      ai: buildAI(u, items)
    };
  });

  /* ---------- 对比分析工具 ---------- */
  var V = {};

  /* 个体他评向量 {C1: x, ...}；null 表示样本不足 */
  V.vec = function (uid) {
    var sc = DB.SCORES[uid];
    if (!sc) return null;
    var o = {};
    sc.items.forEach(function (it) { o[it.code] = it.other; });
    return o;
  };
  V.selfVec = function (uid) {
    var sc = DB.SCORES[uid];
    if (!sc) return null;
    var o = {};
    sc.items.forEach(function (it) { o[it.code] = it.self; });
    return o;
  };
  /* ---------- 计分规则（总分权重） ----------
     默认：上级 30% ｜ 自评 25% ｜ 平级 20% ｜ 下属 25%（仅为默认分配）；
     权重随测评项目配置，可在「项目总览 → 计分规则」调整，调整后总分计算公式同步变化 */
  V.DEFAULT_RULE = { up: 30, self: 25, peer: 20, down: 25 };
  V.ruleOf = function (pid) {
    var SR = global.ScoreRule;
    if (SR && SR.of) {
      var w = SR.of(pid || DB.PROJECT.id);
      if (w) return w;
    }
    return DB.PROJECT.scoreRule || V.DEFAULT_RULE;
  };
  V.ruleText = function (pid) {
    var w = V.ruleOf(pid);
    return '上级均分×' + (w.up || 0) + '% + 自评×' + (w.self || 0) + '% + 平级均分×' + (w.peer || 0) + '% + 下属均分×' + (w.down || 0) + '%';
  };
  V.BASIS = '总分（加权）';
  /* 单个能力项的加权得分：只对有有效数值的评价人组加权，权重按有效组重新归一 */
  V.weightedItem = function (it, w) {
    var sum = 0, ws = 0;
    [['up', w.up], ['self', w.self], ['peer', w.peer], ['down', w.down]].forEach(function (p) {
      var v = it[p[0]], ww = p[1] || 0;
      if (v == null || !ww) return;
      sum += v * ww; ws += ww;
    });
    return ws ? Math.round(sum / ws * 100) / 100 : null;
  };
  /* 个体总分向量（加权）：每项 = 上级均分×权重 + 自评×权重 + 平级均分×权重 + 下属均分×权重；
     某评价人组无有效数值（样本不足 / 不适用）时不参与加权，权重按其余有效组重新归一 */
  V.bothVec = function (uid, pid) {
    var sc = DB.SCORES[uid];
    if (!sc) return null;
    var w = V.ruleOf(pid), o = {};
    sc.items.forEach(function (it) { o[it.code] = V.weightedItem(it, w); });
    return o;
  };
  V.total = function (v) {
    if (!v) return null;
    var ks = CODES.filter(function (c) { return v[c] != null; });
    if (!ks.length) return null;
    return Math.round(ks.reduce(function (s, c) { return s + v[c]; }, 0) / ks.length * 100) / 100;
  };

  /* 成员筛选 */
  V.membersOfOrg = function (org) {
    return DB.USERS.filter(function (u) {
      return u.status === '在职' && DB.SCORES[u.id] && (u.org === org || u.org.indexOf(org) === 0);
    });
  };
  V.membersOfLevel = function (level) {
    return DB.USERS.filter(function (u) { return u.status === '在职' && DB.SCORES[u.id] && u.level === level; });
  };
  V.allSubjects = function () {
    return DB.USERS.filter(function (u) { return u.status === '在职' && DB.SCORES[u.id]; });
  };

  /* 均值向量（他评口径）
     样本量规则：群体人数 < minSample 时整体不返回（匿名与样本量规则）；
     逐能力项按「该能力项有有效得分的成员」求均值 —— 个别成员某项因评价人组样本不足而无值时，
     不再连带导致整个群体的该项均值缺失（否则会出现"某能力项没有均值"的空洞），
     该项的有效人数可通过 V.validN(members) 查询并在界面标注。 */
  V.meanOf = function (members) {
    if (!members || members.length < TEAM_MIN) return null;
    var o = {};
    CODES.forEach(function (c) {
      var vs = members.map(function (u) { var v = V.vec(u.id); return v ? v[c] : null; })
        .filter(function (x) { return x != null; });
      o[c] = vs.length ? Math.round(vs.reduce(function (s, x) { return s + x; }, 0) / vs.length * 100) / 100 : null;
    });
    return o;
  };
  /* 每个能力项的有效成员数（用于界面标注"该项基于 N 人"） */
  V.validN = function (members) {
    var o = {};
    CODES.forEach(function (c) {
      o[c] = (members || []).filter(function (u) {
        var v = V.vec(u.id);
        return v && v[c] != null;
      }).length;
    });
    return o;
  };

  /* 总分均值向量（自评+他评叠加）：样本量规则与 meanOf 一致 */
  V.meanBothOf = function (members) {
    if (!members || members.length < TEAM_MIN) return null;
    var o = {};
    CODES.forEach(function (c) {
      var vs = members.map(function (u) { var v = V.bothVec(u.id); return v ? v[c] : null; })
        .filter(function (x) { return x != null; });
      o[c] = vs.length ? Math.round(vs.reduce(function (s, x) { return s + x; }, 0) / vs.length * 100) / 100 : null;
    });
    return o;
  };
  /* 自评均值向量 */
  V.meanSelfOf = function (members) {
    if (!members || members.length < TEAM_MIN) return null;
    var o = {};
    CODES.forEach(function (c) {
      var vs = members.map(function (u) { var v = V.selfVec(u.id); return v ? v[c] : null; })
        .filter(function (x) { return x != null; });
      o[c] = vs.length ? Math.round(vs.reduce(function (s, x) { return s + x; }, 0) / vs.length * 100) / 100 : null;
    });
    return o;
  };

  /* 上级视角：管辖范围 = 其指定评价人的被评价者所在组织（含下级班组）+ 本人所在组织
     例：生产总监周明为3位车间主任指定评价人 → 管辖 船体车间 / 涂装车间 / 机电车间 及其班组 */
  function findUser(id) {
    for (var i = 0; i < DB.USERS.length; i++) if (DB.USERS[i].id === id) return DB.USERS[i];
    return null;
  }
  V.manageOrgsOf = function (upId) {
    var up = findUser(upId), seen = {}, out = [];
    function add(o) { if (o && !seen[o]) { seen[o] = 1; out.push(o); } }
    DB.RELATIONS.forEach(function (r) {
      if (r.by !== upId) return;
      var s = findUser(r.subject);
      if (s) add(s.org);
    });
    if (up) add(up.org);
    return out;
  };
  /* 本人的上级（不计入自己的管辖范围） */
  function ownUps(upId) {
    var set = {};
    DB.RELATIONS.forEach(function (r) {
      if (r.subject !== upId) return;
      r.up.forEach(function (u) { set[u] = 1; });
    });
    return set;
  }
  V.subsOf = function (upId) {
    var orgs = V.manageOrgsOf(upId), ups = ownUps(upId);
    var relSet = {};
    DB.RELATIONS.forEach(function (r) { if (r.by === upId) relSet[r.subject] = 1; });
    var seen = {}, out = [];
    DB.USERS.forEach(function (u) {
      if (u.status !== '在职' || !DB.SCORES[u.id] || u.id === upId || seen[u.id] || ups[u.id]) return;
      var inOrg = orgs.some(function (o) { return u.org === o || u.org.indexOf(o) === 0; });
      if (relSet[u.id] || inOrg) { seen[u.id] = 1; out.push(u); }
    });
    return out;
  };
  /* 可切换的团队（仅保留有成员的团队） */
  V.subOrgsOf = function (upId) {
    var subs = V.subsOf(upId), seen = {}, out = [];
    subs.forEach(function (u) { if (!seen[u.org]) { seen[u.org] = 1; out.push(u.org); } });
    return out;
  };
  /* 团队成员（限定在管辖范围内） */
  V.teamMembersOf = function (org, upId) {
    var all = V.membersOfOrg(org);
    if (!upId) return all;
    var allow = {}, subs = V.subsOf(upId);
    subs.forEach(function (u) { allow[u.id] = 1; });
    return all.filter(function (u) { return allow[u.id]; });
  };

  /* ---------- 虚拟团队：部门管理者集合 ----------
     上级视角下「最大范围的部门管理者」= 其管辖范围内各车间（部门）本级的管理者
     （车间主任 / 主管），不含班组长。例：生产总监周明 → 船体车间 + 涂装车间 + 机电车间 的全部管理者 */
  V.MGR_TEAM = '生产部门管理者';
  V.MGR_LEVELS = ['经理', '主管'];
  /* 组织树中「部门级」节点：位于中心之下、且下设班组的车间 */
  function deptNodes() {
    var out = [];
    (function walk(list, depth) {
      list.forEach(function (n) {
        var kids = n.children || [];
        if (depth === 2 && kids.length) out.push(n.name);
        if (kids.length) walk(kids, depth + 1);
      });
    })(DB.ORG, 0);
    return out;
  }
  /* 管辖范围内的部门（车间）本级组织；upId 为空表示全公司 */
  V.deptOrgsOf = function (upId) {
    var depts = deptNodes();
    if (!upId) return depts;
    var managed = V.manageOrgsOf(upId);
    return depts.filter(function (d) { return managed.indexOf(d) >= 0; });
  };
  /* 部门管理者集合（部门本级 + 经理/主管职级） */
  V.mgrMembersOf = function (upId) {
    var depts = V.deptOrgsOf(upId);
    var pool = upId ? V.subsOf(upId) : V.allSubjects();
    return pool.filter(function (u) {
      return depts.indexOf(u.org) >= 0 && V.MGR_LEVELS.indexOf(u.level) >= 0;
    });
  };

  V.CODES = CODES;
  V.MIN = MIN;
  V.TEAM_MIN = TEAM_MIN;

  /* ---------- 组织 / 职级维度 ---------- */
  V.orgList = function () {
    var seen = {}, out = [];
    V.allSubjects().forEach(function (u) { if (!seen[u.org]) { seen[u.org] = 1; out.push(u.org); } });
    return out;
  };
  V.levelList = function () {
    var seen = {}, out = [];
    V.allSubjects().forEach(function (u) { if (!seen[u.level]) { seen[u.level] = 1; out.push(u.level); } });
    return out;
  };
  V.teamVec = function (org) { return V.meanOf(V.membersOfOrg(org)); };
  V.levelVec = function (level) { return V.meanOf(V.membersOfLevel(level)); };
  V.companyVec = function () { return V.meanOf(V.allSubjects()); };
  /* 总分（自评+他评）口径的组织 / 职级 / 全公司均值 */
  V.teamBothVec = function (org) { return V.meanBothOf(V.membersOfOrg(org)); };
  V.levelBothVec = function (level) { return V.meanBothOf(V.membersOfLevel(level)); };
  V.companyBothVec = function () { return V.meanBothOf(V.allSubjects()); };
  V.selfTeamVec = function (org) {
    return V.meanSelfOf(V.membersOfOrg(org));
  };
  /* 团队内最高/最低能力项 */
  V.extreme = function (v) {
    if (!v) return null;
    var ks = CODES.filter(function (c) { return v[c] != null; });
    if (!ks.length) return null;
    var s = ks.slice().sort(function (a, b) { return v[b] - v[a]; });
    return { top: s[0], low: s[s.length - 1], topV: v[s[0]], lowV: v[s[s.length - 1]] };
  };
  /* ---------- 报告状态补齐 ----------
     保证每个被评价者都有报告记录，使「下属测评结果」中同时存在"已生成 / 待生成"两种状态 */
  (function fillReports() {
    var seq = 0;
    var CUR = DB.PROJECT.id;
    DB.USERS.forEach(function (u) {
      if (u.status !== '在职' || !DB.SCORES[u.id]) return;
      /* 仅检查当前项目下是否已有报告记录（历史项目报告不冲突） */
      if (DB.REPORTS.some(function (r) { return r.subject === u.id && (!r.pid || r.pid === CUR); })) return;
      seq++;
      var st = ['已生成', '待生成', '已生成', '待生成'][seq % 4];
      DB.REPORTS.push({
        pid: CUR, subject: u.id, status: st,
        send: '待授权', autoOff: false, updated: st === '待生成' ? '-' : '2026-12-11 10:30'
      });
    });
  })();

  /* ============================================================
     计分调整（超级管理员专用）
     ------------------------------------------------------------
     · 直接覆盖原始计分数值，不保留任何"修改前副本"
     · 调整后全系统（报告 / 对比分析 / 团队结果 / 群体报告 / 历史对比 / 导出）
       立即以调整后的数据为准
     · 不写入审计日志、不写访问记录、不产生通知
     ============================================================ */
  function compName(code) {
    var all = DB.MODEL.reduce(function (a, d) { return a.concat(d.items); }, []);
    var c = all.filter(function (x) { return x.code === code; })[0];
    return c ? c.name : code;
  }

  /* 按当前各评价人组原始值重算单个能力项的 他评均分 / 差异 / 标记 */
  V.recomputeItem = function (sc, it) {
    var g = sc.groups;
    /* 他评均分 =（上级均分 + 平级均分 + 下级均分）/ 3，缺组按有效组平均 */
    var gs = [];
    if (it.up != null) gs.push(it.up);
    if (it.peer != null) gs.push(it.peer);
    if (it.down != null) gs.push(it.down);
    it.other = gs.length ? Math.round(gs.reduce(function (a, b) { return a + b; }, 0) / gs.length * 100) / 100 : null;
    it.diff = (it.other == null || it.self == null) ? null : Math.round((it.self - it.other) * 100) / 100;
    it.flag = it.other == null ? '样本不足' : (it.diff >= 0.5 ? '盲区' : (it.diff <= -0.5 ? '被低估' : ''));
    if (!g.down) it.downNA = true;
    return it;
  };
  /* 兼容：整份重算 */
  V.recomputeItems = function (sc) {
    sc.items.forEach(function (it) { V.recomputeItem(sc, it); });
    return sc;
  };

  /* 依据调整后的分数重建开放题汇总与 AI 解读文案，保证报告文字与分数一致 */
  function rebuildOpen(u, sc) {
    var valid = sc.items.filter(function (it) { return it.other != null; });
    if (!valid.length) return [{ grp: '评价人组', items: ['暂无有效评价数据。'] }];
    var top = valid.slice().sort(function (a, b) { return b.other - a.other; })[0];
    var low = valid.slice().sort(function (a, b) { return a.other - b.other; })[0];
    var tn = compName(top.code), ln = compName(low.code);
    var g = [];
    if (sc.groups.down) {
      g.push({ grp: '下属组（' + sc.groups.down + '条）', items: [
        '在"' + tn + '"方面的表现获得团队一致认可。',
        '希望能在"' + ln + '"上给予更多具体指导与标准说明。' ] });
    }
    g.push({ grp: '平级组（' + (sc.groups.peer || 0) + '条）', items: [
      '跨班组配合时态度积极，愿意协调资源。',
      '在"' + ln + '"方面还有提升空间，建议加强经验沉淀。' ] });
    g.push({ grp: '上级组（' + (sc.groups.up || 0) + '条）', items: [
      '执行力与责任心稳定；"' + ln + '"需重点改进。' ] });
    return g;
  }
  function rebuildAI(u, sc) {
    var valid = sc.items.filter(function (it) { return it.other != null; });
    if (!valid.length) {
      return { strength: u.name + '本次测评暂无有效他评数据。', improve: '暂无待改进项分析。', actions: [] };
    }
    var sorted = valid.slice().sort(function (a, b) { return b.other - a.other; });
    var top = sorted[0], top2 = sorted[1] || sorted[0];
    var low = sorted[sorted.length - 1], low2 = sorted[sorted.length - 2] || low;
    var blind = sc.items.filter(function (it) { return it.flag === '盲区'; })[0];
    var under = sc.items.filter(function (it) { return it.flag === '被低估'; })[0];
    var s = u.name + '在"' + compName(top.code) + '"（他评均分 ' + top.other.toFixed(2) + '）与"' +
      compName(top2.code) + '"（' + top2.other.toFixed(2) + '）两项上获得各评价人组的一致认可，是其当前最可靠的能力优势。';
    var im = '"' + compName(low.code) + '"（' + low.other.toFixed(2) + '）与"' + compName(low2.code) + '"（' +
      low2.other.toFixed(2) + '）是他评得分相对较低的两项。';
    if (blind) im += '其中"' + compName(blind.code) + '"自评 ' + blind.self.toFixed(1) + ' 与他评 ' +
      blind.other.toFixed(2) + ' 存在 +' + blind.diff.toFixed(2) + ' 的显著差异，提示本人自我评价高于他人实际感受。';
    if (under) im += '"' + compName(under.code) + '"他评高于自评（' + under.diff.toFixed(2) + '），说明该方面表现被自己低估。';
    return {
      strength: s, improve: im,
      actions: [
        { t: '围绕"' + compName(low.code) + '"制定季度改进计划，明确 2 项可观察的行为目标', owner: '本人', due: '2027-03-31' },
        { t: '与直接上级进行 1 次发展对话，澄清"' + compName(low2.code) + '"的具体差距与期望标准', owner: '本人', due: '2027-01-31' },
        { t: '在"' + compName(top.code) + '"方面沉淀 1 份可复用的做法总结，供同班组参考', owner: '本人', due: '2027-04-30' }
      ]
    };
  }
  V.rebuildTexts = function (uid) {
    var sc = DB.SCORES[uid], u = findUser(uid);
    if (!sc || !u) return;
    sc.open = rebuildOpen(u, sc);
    sc.ai = rebuildAI(u, sc);
  };

  /* 群体报告按当前计分结果实时重算 */
  V.refreshGroup = function () {
    var G = DB.GROUP;
    if (!G) return;
    G.orgs = ['船体车间', '涂装车间', '机电车间'].map(function (o) {
      var ms = V.membersOfOrg(o), tv = V.meanOf(ms), ex = V.extreme(tv);
      return { org: o, n: ms.length, avg: tv ? V.total(tv) : 0,
        top: ex ? compName(ex.top) : '-', weak: ex ? compName(ex.low) : '-' };
    }).filter(function (x) { return x.n > 0; });

    var cv = V.companyVec() || {};
    G.items = CODES.map(function (c) { return { code: c, name: compName(c), avg: cv[c] }; })
      .filter(function (x) { return x.avg != null; })
      .sort(function (a, b) { return b.avg - a.avg; });

    G.levels = ['经理', '主管', '组长'].map(function (l) {
      var ms = V.membersOfLevel(l), v = V.meanOf(ms);
      return { level: l, n: ms.length, avg: v ? V.total(v) : null };
    }).filter(function (x) { return x.avg != null; });
  };

  /* 覆盖式写入：edits = { C1: { self: 4.2, up: 3.5, peer: null, down: 3.1 }, ... }
     只写入传入的键；null 表示该组无数值（不计入加权） */
  V.applyAdjust = function (uid, edits) {
    var sc = DB.SCORES[uid];
    if (!sc || !edits) return null;
    var raw = RAW[uid], touched = 0;
    sc.items.forEach(function (it) {
      var e = edits[it.code];
      if (!e) return;
      var changed = false;
      ['self', 'up', 'peer', 'down'].forEach(function (k) {
        if (!(k in e)) return;
        var v = e[k];
        var nv = (v === '' || v == null || isNaN(v)) ? null
          : Math.min(5, Math.max(1, Math.round(+v * 100) / 100));
        if (it[k] === nv) return;                 /* 数值未变则不触碰 */
        it[k] = nv;
        changed = true;
        if (raw && raw[k]) {
          var idx = CODES.indexOf(it.code);
          if (idx >= 0) raw[k][idx] = nv;
        }
      });
      /* 只重算被修改的能力项，未修改的保持原样 */
      if (changed) { V.recomputeItem(sc, it); touched++; }
    });
    if (!touched) return sc;
    V.rebuildTexts(uid);
    delete sc._orig;                 /* 不保留任何"修改前"副本 */
    if (global.Hist && global.Hist.refresh) global.Hist.refresh(uid);
    V.refreshAILogs();
    V.refreshGroup();
    return sc;
  };

  /* AI 调用记录中的输入样例按当前计分结果生成，避免残留调整前的旧数值 */
  V.refreshAILogs = function () {
    if (!DB.AI_LOGS || !DB.AI_LOGS.length) return;
    var sc = DB.SCORES.u2;
    if (!sc) return;
    var valid = sc.items.filter(function (it) { return it.other != null; });
    if (!valid.length) return;
    var top = valid.slice().sort(function (a, b) { return b.other - a.other; })[0];
    var low = valid.slice().sort(function (a, b) { return a.other - b.other; })[0];
    var f = function (it) {
      return '{"能力项":"' + compName(it.code) + '","自评":' + it.self.toFixed(1) +
        ',"他评均分":' + it.other.toFixed(2) + ',"差异":' + it.diff.toFixed(2) + '}';
    };
    var first = DB.AI_LOGS[0];
    first.input = '{"被评价者":"（已脱敏）","层级":"主管","部门类型":"生产车间","能力项得分":[' +
      f(top) + ',' + f(low) + '],"开放题":"（已脱敏，共6条）"}';
  };

  /* 群体报告初始即由当前计分结果派生，保证与其它页面口径一致 */
  V.refreshAILogs();
  V.refreshGroup();

  global.Compare = V;
})(window);
