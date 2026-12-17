/* ============================================================
   核心框架：状态、路由、组件助手、SVG 图表、账号与角色
   ============================================================ */
(function (global) {
  'use strict';
  var DB = global.DB;

  /* ---------- 全局状态 ---------- */
  var S = {
    ident: 'u13',          // 当前登录账号（人员ID）
    route: 'login',
    params: {},
    answers: JSON.parse(JSON.stringify(DB.ANSWERS)),
    relations: JSON.parse(JSON.stringify(DB.RELATIONS)),
    reports: JSON.parse(JSON.stringify(DB.REPORTS)),
    anomalies: JSON.parse(JSON.stringify(DB.ANOMALIES)).map(function (a) {
      /* 兼容旧数据：状态只有「待处理 / 已处理」两态，处置结论记在 result */
      if (!a.status || a.status === '待审核') { a.status = '待处理'; }
      else if (a.status !== '待处理') {
        if (!a.result) a.result = a.status === '已保留' ? '判定有效' : (a.status === '已删除' ? '已删除' : (a.status === '已退回' ? '退回重答' : a.status));
        a.status = '已处理';
      }
      if (a.result === undefined) a.result = '';
      return a;
    }),
    audit: DB.AUDIT.slice(),
    notifyLogs: DB.NOTIFY_LOGS.slice(),
    exportLogs: DB.EXPORT_LOGS.slice(),
    read: {},
    barsOpen: {},
    qFilter: 'all',
    qTab: 'pc'
  };

  /* ---------- 工具 ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function user(id) {
    for (var i = 0; i < DB.USERS.length; i++) if (DB.USERS[i].id === id) return DB.USERS[i];
    return { id: id, name: '未知', org: '-', pos: '-', level: '-' };
  }
  function uname(id) { return user(id).name; }
  function comp(code) {
    for (var i = 0; i < DB.MODEL.length; i++) {
      var items = DB.MODEL[i].items;
      for (var j = 0; j < items.length; j++) if (items[j].code === code) return items[j];
    }
    return { code: code, name: code, desc: '' };
  }
  function allComps() {
    return DB.MODEL.reduce(function (a, d) { return a.concat(d.items); }, []);
  }
  function dimOf(code) {
    for (var i = 0; i < DB.MODEL.length; i++) {
      for (var j = 0; j < DB.MODEL[i].items.length; j++) if (DB.MODEL[i].items[j].code === code) return DB.MODEL[i].dim;
    }
    return '';
  }

  /* ---------- 多套能力模型 / 多版本题本 ----------
     DB.MODEL / DB.QBANK 是默认模型与默认题本（计分引擎与历史数据建立在其上）；
     下面这些接口用于按模型 / 按题本取数，支撑多模型并存。 */
  function models() { return DB.MODELS || []; }
  function model(id) {
    var ms = models();
    for (var i = 0; i < ms.length; i++) if (ms[i].id === id) return ms[i];
    return null;
  }
  /* 模型全称：名称 + 版本，用于界面明确标注"基于哪套模型" */
  function modelLabel(id) {
    var m = model(id);
    if (!m) return id || '未知模型';
    return m.name + ' ' + m.ver + (m.on ? '' : '（已停用）');
  }
  function modelCodes(id) {
    var m = model(id) || model((DB.PROJECT && DB.PROJECT.modelId) || 'M-LEAD');
    return m ? m.dims.reduce(function (a, d) { return a.concat(d.items.map(function (i) { return i.code; })); }, []) : [];
  }
  /* 在指定模型内查能力项；不传 modelId 时退回默认模型（兼容既有调用） */
  function compIn(modelId, code) {
    var m = modelId ? model(modelId) : null;
    var dims = m ? m.dims : DB.MODEL;
    for (var i = 0; i < dims.length; i++) {
      var items = dims[i].items;
      for (var j = 0; j < items.length; j++) if (items[j].code === code) return items[j];
    }
    return { code: code, name: code, desc: '' };
  }
  function dimIn(modelId, code) {
    var m = modelId ? model(modelId) : null;
    var dims = m ? m.dims : DB.MODEL;
    for (var i = 0; i < dims.length; i++) {
      for (var j = 0; j < dims[i].items.length; j++) if (dims[i].items[j].code === code) return dims[i].dim;
    }
    return '';
  }
  function qbanks() { return DB.QBANKS || []; }
  function qbank(id) {
    var qs = qbanks();
    for (var i = 0; i < qs.length; i++) if (qs[i].id === id) return qs[i];
    return null;
  }
  /* 题本全称：名称 + 版本 */
  function qbankLabel(id) {
    var q = qbank(id);
    if (!q) return id || '未知题本';
    return q.name + ' ' + q.ver + (q.on ? '' : '（已停用）');
  }
  /* 题本 → 其背后的能力模型：新建项目时"选择题本即绑定模型"的唯一依据 */
  function modelOfQbank(qbankId) {
    var q = qbank(qbankId);
    return q ? model(q.modelId) : null;
  }
  function qbankCount(id) {
    var q = qbank(id);
    return q ? q.qbank.length + q.openQ.length : 0;
  }

  /* ---------- 账号与角色 ----------
     登录不选择身份；角色由该员工在项目中的实际身份决定，可多重叠加 */
  var ROLE_LABEL = { hr: 'HR（测评管理员）', admin: '超级管理员', up: '上级', subject: '被评价者', rater: '评价人' };
  function rolesOf(uid) {
    var r = [];
    if (uid === 'u13') r.push('hr');
    if (uid === 'u14') r.push('admin');
    if (S.relations.some(function (x) { return x.by === uid; })) r.push('up');
    if (S.relations.some(function (x) { return x.subject === uid; })) r.push('subject');
    if (DB.TASKS.some(function (t) { return t.rater === uid && t.roleKey !== 'self'; })) r.push('rater');
    return r;
  }
  function hasRole(r) { return rolesOf(S.ident).indexOf(r) >= 0; }
  function ident() {
    var acc = DB.ACCOUNTS.filter(function (a) { return a.key === S.ident; })[0] || DB.ACCOUNTS[0];
    var u = user(acc.user);
    var rs = rolesOf(acc.user);
    return {
      key: acc.key, user: acc.user, name: u.name,
      desc: u.org + '·' + u.pos,
      roles: rs,
      role: rs.map(function (x) { return ROLE_LABEL[x]; }).join(' / ') || '员工'
    };
  }

  function rel(subjectId) {
    for (var i = 0; i < S.relations.length; i++) if (S.relations[i].subject === subjectId) return S.relations[i];
    return null;
  }

  /* ---------- 报告（按测评项目归属） ----------
     报告管理按项目切换；其余页面（消息、我的报告、团队分析）默认只看当前项目 */
  function reportsOf(pid) {
    var p = pid || DB.PROJECT.id;
    return S.reports.filter(function (r) { return !r.pid || r.pid === p; });
  }
  function repOf(pid, uid) {
    var rs = reportsOf(pid);
    for (var i = 0; i < rs.length; i++) if (rs[i].subject === uid) return rs[i];
    return null;
  }

  /* ---------- 报告可见性门禁 ----------
     规则：HR 未授权前，受测者本人与其上级看不到该人的测评信息与报告，也无法查看 / 下载报告。
     · HR 始终可见
     · 当期项目：报告必须「已生成」，且 S.reports[].send === '已授权'
     · 往期项目：读 S.grants 授权记录（默认关闭，需 HR 按项目批量授权）
     门禁必须落在「打开报告 / 下载 / 列表渲染」三处，不能只藏在列表层。 */
  if (!S.grants) S.grants = [];
  /* 报告更新记录：HR 点「更新报告」后写入，供受测者与上级在「消息提醒」中看到「报告已更新」 */
  if (!S.repUpdates) S.repUpdates = [];
  /* 某人的直接上级（组织架构推导；无上级返回 null） */
  function mgrOf(uid) { return (DB.MGR && DB.MGR[uid]) || null; }
  /* 记录一次报告更新：只有报告已授权时才需要通知受测者与上级 */
  function pushRepUpdate(pid, uid, rev, late) {
    var r = repOf(pid, uid);
    if (!r || r.status !== '已生成' || r.send !== '已授权') return null;
    var up = mgrOf(uid);
    var rec = {
      id: 'upd-' + (pid || DB.PROJECT.id) + '-' + uid + '-' + rev,
      pid: pid || DB.PROJECT.id, uid: uid, up: up, rev: rev,
      late: late || 0, t: '2026-12-12 ' + nowTime().slice(0, 5), who: ident().name
    };
    /* 同一版本只记一次 */
    for (var i = 0; i < S.repUpdates.length; i++) if (S.repUpdates[i].id === rec.id) return null;
    S.repUpdates.unshift(rec);
    return rec;
  }
  /* 往期项目（已归档）在当年已完成授权：初始化为已授权，保证历史对比可演示。
     当期项目不在此列 —— 必须由 HR 在「报告管理」逐人 / 批量授权后才可见。 */
  (function () {
    var H = global.Hist;
    if (!H || !H.CYCLES) return;
    H.CYCLES.forEach(function (cy) {
      if (cy.id === DB.PROJECT.id) return;
      H.participants(cy.id).forEach(function (u) {
        S.grants.push({ pid: cy.id, uid: u.id, who: '系统（历史项目归档时已授权）', t: cy.period.split(' ~ ')[1] || '' });
      });
    });
  })();
  function isCurPid(pid) { return !pid || pid === DB.PROJECT.id; }
  /* 某人在某项目下的报告是否已由 HR 授权（对本人 / 上级可见） */
  function repSent(pid, uid) {
    if (isCurPid(pid)) {
      var r = repOf(pid, uid);
      return !!(r && r.status === '已生成' && r.send === '已授权');
    }
    for (var i = 0; i < S.grants.length; i++) {
      var g = S.grants[i];
      if (g.pid === pid && g.uid === uid) return true;
    }
    return false;
  }
  /* 授权记录（往期报告） */
  function grantOf(pid, uid) {
    for (var i = 0; i < S.grants.length; i++) {
      var g = S.grants[i];
      if (g.pid === pid && g.uid === uid) return g;
    }
    return null;
  }
  function grant(pid, uid, who) {
    if (grantOf(pid, uid)) return false;
    S.grants.push({ pid: pid, uid: uid, who: who || ident().name, t: '2026-12-12 ' + nowTime().slice(0, 5) });
    return true;
  }
  function revoke(pid, uid) {
    for (var i = S.grants.length - 1; i >= 0; i--) {
      if (S.grants[i].pid === pid && S.grants[i].uid === uid) { S.grants.splice(i, 1); return true; }
    }
    return false;
  }
  /* ---------- 灵活授权：授权对象 + 授权方式 ----------
     授权对象（三类，可任意组合）：
       · self    被评价者本人
       · upLv    勾选的上级层级集合（可任意勾选：第 1 层 / 第 2 层 / … / 'all' 全部上级链）；
                 upLevels 为兼容字段（'all' / 最大层数 / 0 = 不授权上级）
       · extra   指定人员（如 CHO、CEO、HRBP 等），与本人 / 上级互不排斥；由组织架构或模糊搜索检索后勾选
     授权方式：
       · mode = 'manual' 手动授权：HR 在「报告管理」逐人 / 批量点击授权
       · mode = 'auto'   按时间节点自动授权：到达 autoAt（日期时间）后系统自动授权
     生效优先级：报告级覆盖（r.auth） > 项目级策略（project.auth） > 系统默认 */
  function normAuth(a) {
    a = a || {};
    var lv = a.upLevels;
    /* upLv：勾选的上级层级集合，如 [1,2]（第 1、2 层）或 ['all']（全部上级链）。
       未显式给出时由旧的 upLevels 推导（1..N 连续层 / 'all' / 0=不授权上级）。 */
    var upLv = a.upLv;
    if (!Array.isArray(upLv)) {
      upLv = [];
      if (lv === 'all' || lv == null || lv === '') upLv = ['all'];
      else {
        var n0 = Math.max(0, Math.min(9, parseInt(lv, 10) || 0));
        for (var i = 1; i <= n0; i++) upLv.push(i);
      }
    }
    var hasAll = false, nums = [];
    upLv.forEach(function (x) {
      if (x === 'all' || x === 'ALL') { hasAll = true; return; }
      var n = parseInt(x, 10);
      if (n >= 1 && n <= 9 && nums.indexOf(n) < 0) nums.push(n);
    });
    nums.sort(function (p, q) { return p - q; });
    var norm = hasAll ? ['all'] : nums;
    return {
      mode: a.mode === 'auto' ? 'auto' : 'manual',
      autoAt: a.autoAt || '',
      self: a.self !== false,
      /* 兼容字段：'all' / 最大层数 / 0（不授权上级） */
      upLevels: hasAll ? 'all' : (nums.length ? nums[nums.length - 1] : 0),
      upLv: norm,
      extra: (a.extra || []).slice()
    };
  }
  /* 某层级是否在授权范围内 */
  function upLvOn(pol, level) {
    if (!pol.upLv.length) return false;
    return pol.upLv.indexOf('all') >= 0 || pol.upLv.indexOf(level) >= 0;
  }
  /* 上级链中第 level 层的人是否被授权 */
  function upAllowed(pol, uid, me) {
    var chain = upChain(uid, 'all'), idx = chain.indexOf(me);
    if (idx < 0) return false;
    return upLvOn(pol, idx + 1);
  }
  function authPolicyOf(pid) {
    var p = (S.projects || []).filter(function (x) { return x.id === (pid || DB.PROJECT.id); })[0];
    return normAuth((p && p.auth) || DB.PROJECT.auth);
  }
  /* 某人某报告实际生效的授权配置 */
  function authOf(pid, uid) {
    var r = repOf(pid, uid);
    if (r && r.auth) return normAuth(r.auth);
    return authPolicyOf(pid);
  }
  /* 沿组织架构向上取上级链；levels='all' 取到顶，否则只取前 levels 层（levels<=0 表示不授权上级） */
  function upChain(uid, levels) {
    var out = [], cur = mgrOf(uid), guard = 0;
    if (levels !== 'all' && !(levels > 0)) return out;
    while (cur && guard < 20) {
      out.push(cur);
      if (levels !== 'all' && out.length >= levels) break;
      cur = mgrOf(cur);
      guard++;
    }
    return out;
  }
  /* 评价关系里记录的上级（指定评价人的上级 + 上级评价人），作为组织架构之外的补充 */
  function relUps(uid) {
    var out = [];
    (S.relations || []).forEach(function (r) {
      if (r.subject !== uid) return;
      (r.up || []).forEach(function (u) { if (out.indexOf(u) < 0) out.push(u); });
      if (r.by && out.indexOf(r.by) < 0) out.push(r.by);
    });
    return out;
  }
  /* 某份报告的授权对象清单（用于界面展示与校验） */
  function authTargets(pid, uid) {
    var pol = authOf(pid, uid), out = [];
    if (pol.self) out.push({ uid: uid, role: 'self', level: 0 });
    upChain(uid, 'all').forEach(function (u, i) {
      if (upLvOn(pol, i + 1)) out.push({ uid: u, role: 'up', level: i + 1 });
    });
    if (pol.upLv.length) {
      relUps(uid).forEach(function (u) {
        if (!out.some(function (x) { return x.uid === u; })) out.push({ uid: u, role: 'up', level: 1 });
      });
    }
    pol.extra.forEach(function (u) {
      if (u !== uid && !out.some(function (x) { return x.uid === u; })) out.push({ uid: u, role: 'extra', level: 0 });
    });
    return out;
  }
  /* 授权对象的中文描述 */
  function authText(pol) {
    pol = normAuth(pol);
    var parts = [];
    parts.push(pol.self ? '本人' : '不含本人');
    parts.push(!pol.upLv.length ? '不含上级'
      : (pol.upLv.indexOf('all') >= 0 ? '全部上级' : '上级（第 ' + pol.upLv.join('、') + ' 层）'));
    if (pol.extra.length) parts.push('指定人员 ' + pol.extra.length + ' 人');
    return parts.join(' + ');
  }
  /* 报告何时对授权对象开放（由授权方式推导，取代原「报告开放时间」字段）：
     手动授权 → HR 点击授权后立即开放；自动授权 → 到时间节点自动开放（留空＝报告生成后立即）。 */
  function authOpenText(pol) {
    pol = normAuth(pol);
    if (pol.mode !== 'auto') return 'HR 点击授权后立即开放';
    return pol.autoAt ? pol.autoAt.replace('T', ' ') + ' 自动开放' : '报告生成后立即自动开放';
  }
  /* 授权对象获得的权限口径：获得授权即同时可查看 + 可下载完整报告（无需另行开通下载权限） */
  var AUTH_RIGHT_TEXT = '获得授权即同时可查看、可下载完整报告';
  /* 是否已到自动授权的时间节点 */
  function authDue(pid, uid) {
    var pol = authOf(pid, uid);
    if (pol.mode !== 'auto' || !pol.autoAt) return false;
    return today() >= String(pol.autoAt).slice(0, 10);
  }
  /* 执行「按时间节点自动授权」：把已生成且未授权的报告授权出去（尊重个别人的「取消自动授权」） */
  function runAutoAuth(pid) {
    var p = pid || DB.PROJECT.id, n = 0;
    reportsOf(p).forEach(function (r) {
      if (r.status !== '已生成' || r.send === '已授权' || r.autoOff) return;
      if (!authDue(p, r.subject)) return;
      r.send = '已授权';
      r.authBy = '系统（按时间节点自动授权）';
      r.updated = today() + ' ' + nowTime().slice(0, 5);
      n++;
    });
    return n;
  }

  /* 当前身份能否查看某人在某项目下的报告与测评信息
     viewer: 'self' 本人 / 'up' 上级 / 'hr'；viewerUid 可显式指定查看人（默认取当前登录账号）
     返回 { ok, why } */
  function canView(pid, uid, viewer, viewerUid) {
    var me = viewerUid || S.ident;
    if (viewer === 'hr' || rolesOf(S.ident).indexOf('hr') >= 0) return { ok: true };
    /* 一、报告必须已生成且已授权 */
    if (isCurPid(pid)) {
      var r = repOf(pid, uid);
      if (!r || r.status !== '已生成') return { ok: false, why: '报告尚未生成' };
      if (r.send !== '已授权') return { ok: false, why: 'HR 尚未授权该报告' };
    } else if (!grantOf(pid, uid)) {
      return { ok: false, why: '该期报告尚未由 HR 授权查阅' };
    }
    /* 二、查看人必须在授权对象范围内 */
    var pol = authOf(pid, uid);
    if (me === uid) {
      return pol.self ? { ok: true } : { ok: false, why: '本次授权范围未包含被评价者本人' };
    }
    if (pol.extra.indexOf(me) >= 0) return { ok: true };
    if (upAllowed(pol, uid, me)) return { ok: true };
    var ru = relUps(uid);
    if (pol.upLv.length) {
      if (ru.indexOf(me) >= 0) return { ok: true };
    }
    /* 全部上级时：管辖范围内的人员同样可见（与「下属测评结果」的可见范围保持一致） */
    if (pol.upLv.indexOf('all') >= 0) {
      var V = global.Compare;
      if (V && V.subsOf) {
        try {
          if (V.subsOf(me).some(function (u) { return u.id === uid; })) return { ok: true };
        } catch (e) { /* 管辖范围推导失败时按未授权处理 */ }
      }
    }
    return { ok: false, why: '你不在该报告的授权范围内（' + authText(pol) + '）' };
  }

  /* ---------- 题本 ----------
     自评与他评使用完全相同的题本，不做人称称谓区分 */
  function questions() {
    return DB.QBANK.map(function (q, i) {
      return { id: 'Q' + (i + 1), no: i + 1, comp: q.comp, stem: q.stem };
    });
  }
  function questionText(q) { return q.stem + '。'; }
  function qTotal() { return DB.QBANK.length + DB.OPEN_Q.length; }
  function taskTotal(t) { return qTotal(); }
  function countAnswered(taskId) {
    var a = S.answers[taskId] || {}, n = 0;
    questions().forEach(function (q) { if (a[q.id] != null && a[q.id] !== '') n++; });
    DB.OPEN_Q.forEach(function (o) { if (a[o.id] != null && a[o.id] !== '') n++; });
    return n;
  }
  function myTasks(uid) {
    return DB.TASKS.filter(function (t) { return t.rater === (uid || S.ident); });
  }

  /* ---------- 测评周期（HR 在「项目总览 → 调整测评周期」修改后立即生效） ----------
     周期内：问卷可正常打开 / 填写 / 提交；
     已过周期：问卷不能被打开、填写、提交，点击作答链接的人会看到「已过测评周期」提示 */
  function today() { return S.today || '2026-12-11'; }
  function cycleOf(pid) {
    var ps = S.projects || [];
    var p = ps.filter(function (x) { return x.id === (pid || DB.PROJECT.id); })[0];
    if (!p) p = DB.PROJECT;
    return { pid: p.id || DB.PROJECT.id, name: p.name || DB.PROJECT.name,
      start: p.start || DB.PROJECT.start, end: p.end || DB.PROJECT.end };
  }
  function cycleState(pid) {
    var cy = cycleOf(pid), t = today();
    if (t < cy.start) return 'before';
    if (t > cy.end) return 'over';
    return 'open';
  }
  function cycleOver(pid) { return cycleState(pid) === 'over'; }
  function cycleTag(pid) {
    var st = cycleState(pid);
    return st === 'over' ? tag('已过测评周期', 'err') : (st === 'before' ? tag('未到测评周期', 'gray') : tag('测评进行中', 'ok'));
  }
  /* 已过测评周期时的统一提示：点击作答链接 / 消息入口的人都会看到 */
  function cycleClosedHtml(pid) {
    var cy = cycleOf(pid);
    return '<div class="alert err"><b>已过测评周期</b><br>' +
      '本次测评的作答周期为 <b>' + esc(cy.start) + ' ~ ' + esc(cy.end) + '</b>，当前已超过截止日期，' +
      '问卷<b>不能被打开、填写或提交</b>。<br>如需补答，请联系测评管理员在「项目总览 → 调整测评周期」中延长周期。</div>';
  }
  function cycleClosedModal(pid) {
    modal('已过测评周期', cycleClosedHtml(pid), btn('我知道了', 'closeModal', null, 'primary'), 'narrow');
  }

  function logAudit(act, obj, sensitive, note) {
    var me = ident();
    S.audit.unshift({
      t: '2026-12-11 ' + nowTime(), who: me.name, role: me.role, act: act, obj: obj,
      ip: '10.8.5.12', sensitive: !!sensitive, note: note || ''
    });
  }
  function nowTime() {
    var d = new Date();
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  /* 项目名 / 项目级评价规则的读取（新建项目后，评价关系与任务会带 pid / rule） */
  function projNameOf(pid) {
    var ps = (S.projects || []).filter(function (x) { return x.id === pid; })[0];
    return ps ? ps.name : pid;
  }
  function ruleTextOf(r) {
    var x = (r && r.rule) || DB.PROJECT.rule;
    return '上级 ' + x.up + ' + 自评1 + 平级≥' + x.peer + ' + 下属≥' + x.down + '（总数≤' + x.max + '）';
  }

  /* ---------- 消息提醒（进入系统后由消息得知要做什么） ---------- */
  function inbox(uid) {
    uid = uid || S.ident;
    var msgs = [];
    var rs = rolesOf(uid);
    var total = qTotal();

    /* 项目启动邀请 */
    msgs.push({
      id: 'start', t: '12-01 09:00', kind: '邀请', level: 'info',
      title: '诚邀参与「' + DB.PROJECT.name + '」',
      body: '本次测评用于管理者发展诊断，不与绩效考核、薪酬晋升直接挂钩。感谢您的参与和支持！',
      btn: null
    });

    /* 我需要作答的任务 */
    DB.TASKS.filter(function (t) { return t.rater === uid && t.status !== '已提交'; }).forEach(function (t) {
      var s = user(t.subject);
      var done = countAnswered(t.id);
      msgs.push({
        id: 'task-' + t.id, t: t.lastSave || '12-11 09:00', kind: '作答', level: done ? 'warn' : 'err',
        title: t.roleKey === 'self' ? '请完成本人的360自评' : '请完成对 ' + s.name + ' 的' + t.role,
        body: '评价对象：' + s.name + '（' + s.org + '·' + s.pos + '）｜ 你的角色：' + t.role +
          ' ｜ 进度 ' + done + '/' + total + ' 题 ｜ 截止 ' + t.deadline +
          (t.pid && t.pid !== DB.PROJECT.id ? ' ｜ 项目：' + projNameOf(t.pid) : ''),
        act: 'openSurvey', arg: t.id, btn: done ? '继续作答' : '开始作答'
      });
    });

    /* 我需要为下属指定评价人 */
    S.relations.filter(function (r) { return r.by === uid && (r.status === 'draft' || r.status === 'rejected'); }).forEach(function (r) {
      var s = user(r.subject);
      msgs.push({
        id: 'assign-' + r.subject, t: '12-09 09:00', kind: '指定', level: 'err',
        title: '请为下属 ' + s.name + ' 指定360评价人',
        body: '本项目评价规则：' + ruleTextOf(r) + '。若人员结构确实无法满足，请提交规则豁免申请，由HR审核。' +
          (r.pid && r.pid !== DB.PROJECT.id ? '　｜　项目：' + projNameOf(r.pid) : '') +
          (r.status === 'rejected' ? '（HR退回：' + (r.rejectReason || '') + '）' : ''),
        act: 'openAssign', arg: r.subject, btn: r.status === 'rejected' ? '重新指定' : '去指定'
      });
    });

    /* 我提交的豁免申请进展 */
    S.relations.filter(function (r) { return r.by === uid && r.status === 'exempt'; }).forEach(function (r) {
      msgs.push({
        id: 'exempt-' + r.subject, t: r.submittedAt || '12-10 11:20', kind: '进度', level: 'info',
        title: '规则豁免申请已提交，等待HR审核：' + uname(r.subject),
        body: '审核通过后，该被评价者仍可正常开展360测评。',
        btn: null
      });
    });

    /* 被评价者：报告通知 */
    if (rs.indexOf('subject') >= 0) {
      var rep = repOf(null, uid);
      if (rep && rep.send === '已授权') {
        msgs.push({
          id: 'report-' + uid, t: rep.updated, kind: '报告', level: 'ok',
          title: '你的360评估报告已开放', body: '请登录系统查看，查看与导出行为均记入审计日志。',
          act: 'go', arg: 'my-report', btn: '查看报告'
        });
      }
    }

    /* 报告已更新：HR 点「更新报告」后推送（仅当该报告已授权时才有此消息） */
    (S.repUpdates || []).forEach(function (u) {
      /* 授权状态被切回「待授权」后，不再展示该报告的更新提醒 */
      if (!repSent(u.pid, u.uid)) return;
      if (u.uid === uid) {
        msgs.push({
          id: u.id, t: u.t, kind: '报告', level: 'ok',
          title: '你的360评估报告已更新至第 ' + u.rev + ' 版',
          body: 'HR 已把最新补充的评价数据并入你的报告，现在可以查看、下载最新版本。',
          act: 'go', arg: 'my-report', btn: '查看最新报告'
        });
      } else if (u.up === uid) {
        msgs.push({
          id: u.id + '-up', t: u.t, kind: '报告', level: 'ok',
          title: '下属 ' + uname(u.uid) + ' 的360评估报告已更新至第 ' + u.rev + ' 版',
          body: 'HR 已把最新补充的评价数据并入报告，你可以在「下属测评结果」中查看、下载最新版本。',
          act: 'go', arg: 'team-result', btn: '查看最新报告'
        });
      }
    });

    /* HR：待处理事项 */
    if (rs.indexOf('hr') >= 0) {
      var an = S.anomalies.filter(function (a) { return a.status === '待处理'; });
      if (an.length) msgs.push({
        id: 'hr-anomaly', t: '12-11 08:12', kind: '异常答卷', level: 'err',
        title: '有 ' + an.length + ' 份异常答卷待处理',
        body: '系统已自动识别并推送。可判定有效、退回重答或删除，处理结果影响计分与报告。',
        act: 'go', arg: 'anomaly', btn: '去审核'
      });
      var ex = S.relations.filter(function (r) { return r.status === 'exempt'; });
      if (ex.length) msgs.push({
        id: 'hr-exempt', t: '12-10 11:21', kind: '豁免审核', level: 'warn',
        title: '有 ' + ex.length + ' 条评价规则豁免申请待审核',
        body: '上级因人员结构无法满足默认规则而提交申请，审核通过后该被评价者可正常开展360测评。',
        act: 'go', arg: 'rel-hr', btn: '去审核'
      });
      var pend = reportsOf().filter(function (r) { return r.send !== '已授权'; });
      if (pend.length) msgs.push({
        id: 'hr-report', t: '12-11 10:15', kind: '报告', level: 'info',
        title: '有 ' + pend.length + ' 份报告待授权',
        body: '报告默认需 HR 审核并点击授权后，受测者本人与其上级才能在自己的界面查看、下载报告。HR 可在授权前手动编辑得分与内容；已取消自动授权的人员需手动授权。',
        act: 'go', arg: 'report-list', btn: '去处理'
      });
    }
    return msgs;
  }
  function unreadCount(uid) {
    return inbox(uid).filter(function (m) { return !S.read[m.id]; }).length;
  }

  /* ---------- 组件助手 ---------- */
  function tag(text, type) { return '<span class="tag ' + (type || 'gray') + '">' + esc(text) + '</span>'; }
  function btn(text, act, arg, cls, extra) {
    return '<button class="btn ' + (cls || '') + '" data-act="' + act + '"' +
      (arg != null ? ' data-arg="' + esc(arg) + '"' : '') + (extra || '') + '>' + text + '</button>';
  }
  function link(text, act, arg) {
    return '<a data-act="' + act + '"' + (arg != null ? ' data-arg="' + esc(arg) + '"' : '') + '>' + text + '</a>';
  }
  function alertBox(type, html) { return '<div class="alert ' + type + '">' + html + '</div>'; }
  function stat(v, l, d) {
    return '<div class="stat"><div class="v">' + v + '</div><div class="l">' + l + '</div>' +
      (d ? '<div class="d">' + d + '</div>' : '') + '</div>';
  }
  function progress(pct, cls) {
    return '<div class="progress ' + (cls || '') + '"><i style="width:' + Math.max(0, Math.min(100, pct)) + '%"></i></div>';
  }
  function kv(pairs) {
    return '<dl class="kv">' + pairs.map(function (p) {
      return '<dt>' + p[0] + '</dt><dd>' + p[1] + '</dd>';
    }).join('') + '</dl>';
  }
  function table(headers, rows, opts) {
    opts = opts || {};
    var clsOf = function (x) {
      if (!x) return '';
      var c = [];
      if (x.num) c.push('num');
      if (x.act) c.push('act');
      if (x.sticky) c.push('sticky-r');
      if (x.nowrap) c.push('nw');
      return c.length ? ' class="' + c.join(' ') + '"' : '';
    };
    var h = '<div class="tbl-wrap"><table class="tbl"><thead><tr>' +
      headers.map(function (x) { return '<th' + clsOf(x) + '>' + x.label + '</th>'; }).join('') +
      '</tr></thead><tbody>';
    if (!rows.length) {
      h += '<tr><td colspan="' + headers.length + '"><div class="empty">暂无数据</div></td></tr>';
    } else {
      rows.forEach(function (r) {
        h += '<tr>' + r.map(function (c, i) { return '<td' + clsOf(headers[i]) + '>' + c + '</td>'; }).join('') + '</tr>';
      });
    }
    return h + '</tbody></table></div>';
  }
  function steps(list, cur) {
    return '<div class="steps">' + list.map(function (s, i) {
      var cls = i === cur ? 'on' : (i < cur ? 'done' : '');
      return '<div class="st ' + cls + '"><span class="n">' + (i < cur ? '✓' : (i + 1)) + '</span>' + esc(s) + '</div>' +
        (i < list.length - 1 ? '<div class="ln"></div>' : '');
    }).join('') + '</div>';
  }
  function pageHead(title, sub, actions) {
    return '<div class="page-head"><div><h1>' + title + '</h1>' +
      (sub ? '<div class="sub">' + sub + '</div>' : '') + '</div>' +
      (actions ? '<div class="actions">' + actions + '</div>' : '') + '</div>';
  }
  /* 「报告管理」子页签：报告列表 / 计分核对（HR 端共用） */
  function repTabs(cur) {
    var items = [['list', '报告列表'], ['scoring', '计分核对']];
    return '<div class="toolbar" style="margin-bottom:12px"><div class="seg">' +
      items.map(function (it) {
        return '<button class="' + (it[0] === cur ? 'on' : '') + '" data-act="repTab" data-arg="' + it[0] + '">' + it[1] + '</button>';
      }).join('') +
      '</div><span class="hint" style="margin:0 0 0 12px;align-self:center">计分核对用于授权前逐人核对各评价人组得分与加权总分；系统已自动计分，此处仅供核对与重新计分</span></div>';
  }
  function crumb(items) {
    return '<div class="crumb">' + items.map(function (it, i) {
      return i < items.length - 1 ? link(esc(it[0]), 'go', it[1]) + ' › ' : '<span>' + esc(it[0]) + '</span>';
    }).join('') + '</div>';
  }

  /* ---------- 弹窗 / 抽屉 / 提示 ---------- */
  function modal(title, body, footer, cls) {
    document.getElementById('modal-root').innerHTML =
      '<div class="mask" data-act="closeModal"><div class="modal ' + (cls || '') + '">' +
      '<div class="mh">' + title + '<span class="x" data-act="closeModal">✕</span></div>' +
      '<div class="mb">' + body + '</div>' +
      (footer ? '<div class="mf">' + footer + '</div>' : '') +
      '</div></div>';
  }
  function drawer(title, body, footer) {
    document.getElementById('modal-root').innerHTML =
      '<div class="drawer-mask" data-act="closeModal"></div>' +
      '<div class="drawer"><div class="mh">' + title + '<span class="x" data-act="closeModal" style="margin-left:auto;cursor:pointer;color:#7b8794">✕</span></div>' +
      '<div class="mb">' + body + '</div>' +
      (footer ? '<div class="mf" style="padding:12px 18px;border-top:1px solid #e1e7ee;display:flex;justify-content:flex-end;gap:8px">' + footer + '</div>' : '') +
      '</div>';
  }
  function closeModal() { document.getElementById('modal-root').innerHTML = ''; }
  function toast(msg, type) {
    var root = document.getElementById('toast-root');
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 2200);
  }
  function confirmBox(title, msg, okText, onOk) {
    modal(title, '<div style="font-size:14px">' + msg + '</div>',
      btn('取消', 'closeModal') + '<button class="btn primary" id="ok-btn">' + okText + '</button>', 'narrow');
    document.getElementById('ok-btn').onclick = function () { closeModal(); onOk(); };
  }

  /* ---------- SVG 图表 ---------- */
  var CH = {
    /* opts.showVals：在各维度顶点旁标注数值（团队均值雷达图 / 个人雷达图使用） */
    radar: function (labels, series, size, opts) {
      opts = opts || {};
      size = size || 300;
      var cx = size / 2, cy = size / 2, R = size * 0.34, n = labels.length, max = 5;
      var g = '';
      for (var lv = 1; lv <= 5; lv++) {
        var pts = [];
        for (var i = 0; i < n; i++) {
          var a = -Math.PI / 2 + i * 2 * Math.PI / n, r = R * lv / max;
          pts.push((cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1));
        }
        g += '<polygon points="' + pts.join(' ') + '" fill="' + (lv % 2 ? '#fafcfe' : '#fff') +
          '" stroke="#e1e7ee" stroke-width="1"/>';
      }
      for (var k = 0; k < n; k++) {
        var ang = -Math.PI / 2 + k * 2 * Math.PI / n;
        g += '<line x1="' + cx + '" y1="' + cy + '" x2="' + (cx + R * Math.cos(ang)).toFixed(1) +
          '" y2="' + (cy + R * Math.sin(ang)).toFixed(1) + '" stroke="#e1e7ee"/>';
      }
      series.forEach(function (s) {
        var pts = [], dots = '';
        s.data.forEach(function (v, i) {
          if (v == null) return;
          var a = -Math.PI / 2 + i * 2 * Math.PI / n, r = R * v / max;
          var x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
          pts.push(x.toFixed(1) + ',' + y.toFixed(1));
          dots += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="3" fill="' + s.color + '"/>';
        });
        if (pts.length > 1) {
          g += '<polygon points="' + pts.join(' ') + '" fill="' + s.color + '" fill-opacity="0.14" stroke="' + s.color + '" stroke-width="2"/>';
        }
        g += dots;
        /* 数值标注：沿半径方向外推，避免压住多边形边线 */
        if (opts.showVals) {
          s.data.forEach(function (v, i) {
            if (v == null) return;
            var a2 = -Math.PI / 2 + i * 2 * Math.PI / n, r2 = R * v / max + 13;
            var x2 = cx + r2 * Math.cos(a2), y2 = cy + r2 * Math.sin(a2);
            var an = Math.abs(Math.cos(a2)) < 0.25 ? 'middle' : (Math.cos(a2) > 0 ? 'start' : 'end');
            g += '<text x="' + x2.toFixed(1) + '" y="' + (y2 + 4).toFixed(1) + '" font-size="11" font-weight="700" fill="' + s.color + '" text-anchor="' + an + '">' + v.toFixed(2) + '</text>';
          });
        }
      });
      for (var m = 0; m < n; m++) {
        var aa = -Math.PI / 2 + m * 2 * Math.PI / n, rr = R + 20;
        var lx = cx + rr * Math.cos(aa), ly = cy + rr * Math.sin(aa);
        var anchor = Math.abs(Math.cos(aa)) < 0.25 ? 'middle' : (Math.cos(aa) > 0 ? 'start' : 'end');
        g += '<text x="' + lx.toFixed(1) + '" y="' + (ly + 4).toFixed(1) + '" font-size="11.5" fill="#52606d" text-anchor="' + anchor + '">' +
          esc(labels[m]) + '</text>';
      }
      /* 画布四周留白，保证较长的能力项名称不被裁切 */
      var pad = 58, W = size + pad * 2;
      return '<svg width="100%" viewBox="' + (-pad) + ' ' + (-pad) + ' ' + W + ' ' + W + '" style="max-width:' + W + 'px;overflow:visible">' + g + '</svg>';
    },
    bar: function (labels, series, w, h) {
      w = w || 560; h = h || 230;
      var padL = 36, padB = 40, padT = 14, padR = 10;
      var iw = (w - padL - padR) / labels.length, n = series.length, bw = Math.min(26, (iw * 0.68) / n);
      var g = '', max = 5;
      for (var v = 0; v <= max; v++) {
        var y = h - padB - (h - padT - padB) * v / max;
        g += '<line x1="' + padL + '" y1="' + y + '" x2="' + (w - padR) + '" y2="' + y + '" stroke="#eef2f6"/>';
        g += '<text x="' + (padL - 6) + '" y="' + (y + 4) + '" font-size="11" fill="#7b8794" text-anchor="end">' + v + '</text>';
      }
      labels.forEach(function (lb, i) {
        var x0 = padL + iw * i + (iw - bw * n) / 2;
        series.forEach(function (s, j) {
          var val = s.data[i];
          if (val == null) return;
          var bh = (h - padT - padB) * val / max;
          g += '<rect x="' + (x0 + bw * j).toFixed(1) + '" y="' + (h - padB - bh).toFixed(1) + '" width="' + (bw - 2) +
            '" height="' + bh.toFixed(1) + '" fill="' + s.color + '" rx="2"><title>' + esc(lb) + ' ' + s.name + ' ' + val + '</title></rect>';
        });
        /* 标签过长时按可用列宽截断，完整名称保留在 title 中 */
        var maxChars = Math.max(2, Math.floor((iw - 4) / 11));
        var txt = String(lb).length > maxChars ? String(lb).slice(0, maxChars - 1) + '…' : String(lb);
        g += '<text x="' + (padL + iw * i + iw / 2).toFixed(1) + '" y="' + (h - 18) + '" font-size="11" fill="#52606d" text-anchor="middle">' +
          '<title>' + esc(lb) + '</title>' + esc(txt) + '</text>';
      });
      g += '<line x1="' + padL + '" y1="' + (h - padB) + '" x2="' + (w - padR) + '" y2="' + (h - padB) + '" stroke="#cfd8e3"/>';
      return '<svg width="100%" viewBox="0 0 ' + w + ' ' + h + '" style="max-width:' + w + 'px">' + g + '</svg>';
    },
    /* 带数值标注的分组柱形图（对比分析用）
       · 每根柱顶标注数值，长名称倾斜显示不截断
       · 宽度按「能力项数 × 对象数」自适应，超出容器时横向滚动，不压缩字号
       opts: { bw, ig, gp, h, min, max } */
    vbar: function (labels, series, opts) {
      opts = opts || {};
      var bw = opts.bw || 24, ig = opts.ig == null ? 8 : opts.ig, gp = opts.gp == null ? 30 : opts.gp;
      var h = opts.h || 300, padL = 44, padR = 18, padT = 28, padB = 76;
      var min = opts.min == null ? 0 : opts.min, max = opts.max || 5;
      var n = labels.length, m = series.length;
      var groupW = m * bw + (m - 1) * ig;
      var w = padL + padR + n * groupW + (n - 1) * gp;
      var Y = function (v) { return h - padB - (h - padT - padB) * (v - min) / (max - min); };
      var g = '';
      var step = (max - min) / 5;
      for (var k = 0; k <= 5; k++) {
        var tv = Math.round((min + step * k) * 100) / 100;
        g += '<line x1="' + padL + '" y1="' + Y(tv).toFixed(1) + '" x2="' + (w - padR) + '" y2="' + Y(tv).toFixed(1) +
          '" stroke="' + (k === 0 ? '#cfd8e3' : '#eef2f6') + '"/>';
        g += '<text x="' + (padL - 8) + '" y="' + (Y(tv) + 4).toFixed(1) + '" font-size="11" fill="#7b8794" text-anchor="end">' +
          tv.toFixed(1) + '</text>';
      }
      labels.forEach(function (lb, i) {
        var x0 = padL + i * (groupW + gp);
        series.forEach(function (s, j) {
          var x = x0 + j * (bw + ig), val = s.data[i];
          if (val == null) {
            g += '<rect x="' + x + '" y="' + (h - padB - 8) + '" width="' + bw + '" height="8" fill="#e1e7ee" rx="2"><title>' +
              esc(lb) + ' · ' + esc(s.name) + '：无可比数据</title></rect>' +
              '<text x="' + (x + bw / 2) + '" y="' + (h - padB - 13) + '" font-size="10" fill="#9aa5b1" text-anchor="middle">—</text>';
            return;
          }
          var y = Y(val), bh = h - padB - y;
          g += '<rect x="' + x + '" y="' + y.toFixed(1) + '" width="' + bw + '" height="' + bh.toFixed(1) + '" fill="' + s.color +
            '" rx="3"><title>' + esc(lb) + ' · ' + esc(s.name) + ' ' + val.toFixed(2) + '</title></rect>';
          g += '<text x="' + (x + bw / 2) + '" y="' + (y - 6).toFixed(1) + '" font-size="10" font-weight="700" fill="#1f2933" text-anchor="middle">' +
            val.toFixed(2) + '</text>';
        });
        var cx = x0 + groupW / 2;
        g += '<text transform="translate(' + cx.toFixed(1) + ',' + (h - padB + 15) + ') rotate(-28)" font-size="11.5" fill="#52606d" text-anchor="end">' +
          esc(lb) + '</text>';
      });
      return '<div style="overflow-x:auto;padding:4px 0 6px"><svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h +
        '" style="display:block;margin:0 auto">' + g + '</svg></div>';
    },
    hbar: function (items, w) {
      w = w || 520;
      var rowH = 30, padL = 108, padR = 46, h = items.length * rowH + 10, g = '';
      items.forEach(function (it, i) {
        var y = i * rowH + 8, bw = (w - padL - padR) * it.v / 5;
        g += '<text x="' + (padL - 8) + '" y="' + (y + 13) + '" font-size="12" fill="#52606d" text-anchor="end">' + esc(it.label) + '</text>';
        g += '<rect x="' + padL + '" y="' + y + '" width="' + (w - padL - padR) + '" height="16" fill="#f1f4f7" rx="3"/>';
        g += '<rect x="' + padL + '" y="' + y + '" width="' + bw.toFixed(1) + '" height="16" fill="' + (it.color || '#2e6da4') + '" rx="3"/>';
        g += '<text x="' + (padL + bw + 8).toFixed(1) + '" y="' + (y + 13) + '" font-size="12" fill="#1f2933">' + it.v.toFixed(2) + '</text>';
      });
      return '<svg width="100%" viewBox="0 0 ' + w + ' ' + h + '" style="max-width:' + w + 'px">' + g + '</svg>';
    },
    line: function (labels, series, w, h) {
      w = w || 520; h = h || 220;
      var padL = 36, padB = 30, padT = 14, padR = 14, min = 2.5, max = 5;
      var X = function (i) { return padL + (w - padL - padR) * i / Math.max(1, labels.length - 1); };
      var Y = function (v) { return h - padB - (h - padT - padB) * (v - min) / (max - min); };
      var g = '';
      [3, 3.5, 4, 4.5, 5].forEach(function (v) {
        g += '<line x1="' + padL + '" y1="' + Y(v) + '" x2="' + (w - padR) + '" y2="' + Y(v) + '" stroke="#eef2f6"/>';
        g += '<text x="' + (padL - 6) + '" y="' + (Y(v) + 4) + '" font-size="11" fill="#7b8794" text-anchor="end">' + v + '</text>';
      });
      labels.forEach(function (lb, i) {
        g += '<text x="' + X(i) + '" y="' + (h - 10) + '" font-size="11.5" fill="#52606d" text-anchor="middle">' + esc(lb) + '</text>';
      });
      series.forEach(function (s) {
        var pts = [], dots = '';
        s.data.forEach(function (v, i) {
          if (v == null) return;
          pts.push(X(i).toFixed(1) + ',' + Y(v).toFixed(1));
          dots += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="3.5" fill="' + s.color + '"/>';
        });
        g += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + s.color + '" stroke-width="2"/>' + dots;
      });
      return '<svg width="100%" viewBox="0 0 ' + w + ' ' + h + '" style="max-width:' + w + 'px">' + g + '</svg>';
    },
    legend: function (series) {
      return '<div class="legend">' + series.map(function (s) {
        return '<span><i style="background:' + s.color + '"></i>' + esc(s.name) + '</span>';
      }).join('') + '</div>';
    }
  };

  /* ---------- 路由 ---------- */
  var ROUTES = {};
  function route(id, def) { ROUTES[id] = def; }
  function go(id, params) {
    S.route = id;
    S.params = params || {};
    render();
    try { window.scrollTo(0, 0); } catch (e) {}
  }

  /* ---------- 菜单：按当前账号的角色并集动态生成 ----------
     · 超级管理员只保留「系统管理」，不展示「我的测评」等业务菜单
     · 测评管理员：测评项目管理（含异常答卷、报告管理）/ 测评结果分析 / 数据与配置 / 系统 */
  function buildMenu() {
    var rs = rolesOf(S.ident);
    var groups = [], seen = {};
    function add(g, items) {
      var ex = groups.filter(function (x) { return x.g === g; })[0];
      if (!ex) { ex = { g: g, items: [] }; groups.push(ex); }
      items.forEach(function (it) {
        if (seen[it[0]]) return;
        seen[it[0]] = 1;
        ex.items.push(it);
      });
    }
    var isAdmin = rs.indexOf('admin') >= 0;
    if (isAdmin) {
      add('系统管理', [['users', '用户与权限'], ['org', '组织与人员'], ['score-adjust', '计分调整'], ['audit', '审计日志'], ['settings', '系统设置']]);
      return groups;
    }
    add('我的测评', [['workbench', '消息提醒'], ['todo', '我的测评任务']]);
    /* 「待指定评价人」已并入「我的测评任务」页面统一管理，不再单列菜单；
       「我的测评」已融合进「我的测评任务」页（第三部分「对我的评价」），不再单列菜单；
       移动端原型已拆分为独立单文件，不在本原型内提供入口 */
    /* 「我的报告-历史对比」只展示本人；下属的历史对比统一在「对比分析 → 历史数据对比」中查看 */
    if (rs.indexOf('subject') >= 0) add('我的报告', [['my-report', '报告汇总'], ['my-history', '历史对比'], ['idp', '反馈与IDP']]);
    if (rs.indexOf('up') >= 0) add('团队', [['team-result', '下属测评结果'], ['compare', '对比分析'], ['idp', '反馈与IDP']]);
    if (rs.indexOf('hr') >= 0) {
      add('测评项目管理', [['project', '项目总览'], ['rel-hr', '评价关系'], ['progress', '进度看板'], ['anomaly', '异常答卷'], ['report-list', '报告管理'], ['notify', '通知与提醒']]);
      /* 「计分结果」已降级为「报告管理」内的子页签「计分核对」，不再占一级菜单；
         「历史对比」是对比分析的一种，统一在「对比分析 → 历史数据对比」中查看；
         「群体报告」功能已删除 */
      add('测评结果分析', [['team-result', '部门/团队结果'], ['compare', '对比分析']]);
      add('数据与配置', [['export', '数据导出'], ['import', '数据导入'], ['ninebox', '九宫格配置'], ['model', '能力模型'], ['qbank', '题本管理'], ['org', '组织与人员']]);
      add('系统', [['audit', '审计日志'], ['settings', '系统设置']]);
    }
    return groups.filter(function (g) { return g.items.length; });
  }

  /* 登录后的默认落地页：超级管理员进「用户与权限」，其他人进「消息提醒」 */
  function homeRoute() {
    return rolesOf(S.ident).indexOf('admin') >= 0 ? 'users' : 'workbench';
  }

  function sidebar() {
    var menus = buildMenu();
    var h = '';
    menus.forEach(function (m) {
      h += '<div class="grp">' + m.g + '</div>';
      m.items.forEach(function (it) {
        var badge = '';
        if (it[0] === 'workbench') {
          var n = unreadCount();
          if (n) badge = '<span class="badge">' + n + '</span>';
        }
        if (it[0] === 'todo') {
          /* 徽标 = 待我作答 + 待我指定评价人（两类工作已统一到本页） */
          var n2 = myTasks().filter(function (t) { return t.status !== '已提交'; }).length +
            S.relations.filter(function (r) { return r.by === S.ident && (r.status === 'draft' || r.status === 'rejected'); }).length;
          if (n2) badge = '<span class="badge gray">' + n2 + '</span>';
        }
        if (it[0] === 'rel-hr' && hasRole('hr')) {
          var m3 = S.relations.filter(function (r) { return r.status === 'exempt'; }).length;
          if (m3) badge = '<span class="badge">' + m3 + '</span>';
        }
        if (it[0] === 'anomaly' && hasRole('hr')) {
          var m4 = S.anomalies.filter(function (a) { return a.status === '待处理'; }).length;
          if (m4) badge = '<span class="badge">' + m4 + '</span>';
        }
        h += '<a class="' + (S.route === it[0] ? 'on' : '') + '" data-act="go" data-arg="' + it[0] + '">' + it[1] + badge + '</a>';
      });
    });
    return h;
  }

  function topbar() {
    var me = ident();
    var n = unreadCount();
    var isAdmin = rolesOf(S.ident).indexOf('admin') >= 0;
    return '<div class="topbar">' +
      '<div class="logo">' + (global.logoHtml ? global.logoHtml(26, true) : '') +
      '<span class="sys-name">360人才测评系统</span><span>企业内部 · 演示原型</span></div>' +
      '<div class="proj">' + esc(DB.PROJECT.name) + ' · ' + esc(DB.PROJECT.status) + '</div>' +
      '<div class="right">' +
      '<span class="demo-flag">演示数据</span>' +
      (isAdmin ? '' : '<a class="bell" data-act="go" data-arg="workbench">🔔 消息' + (n ? '<span class="badge">' + n + '</span>' : '') + '</a>') +
      '<div class="role-switch">切换账号：<select data-change="switchAccount">' +
      DB.ACCOUNTS.map(function (x) {
        var u = user(x.user);
        return '<option value="' + x.key + '"' + (x.key === S.ident ? ' selected' : '') + '>' +
          esc(u.name) + '（' + esc(u.pos) + '）</option>';
      }).join('') + '</select></div>' +
      '<div class="me"><span class="avatar">' + esc(me.name.charAt(0)) + '</span>' +
      '<span>' + esc(me.name) + '<span class="me-role">' + esc(me.role) + '</span></span>' +
      '<a class="logout" data-act="doLogout">退出</a></div>' +
      '</div></div>';
  }

  /* 渲染后钩子：checkbox 的半选（indeterminate）等需要真实 DOM 的状态只能在 innerHTML 之后设置 */
  var AFTER_RENDER = [];
  function afterRender(fn) { AFTER_RENDER.push(fn); }

  function render() {
    var app = document.getElementById('app');
    if (S.route === 'login') {
      app.innerHTML = ROUTES.login.render();
      return;
    }
    var def = ROUTES[S.route] || ROUTES['workbench'];
    app.innerHTML = topbar() +
      '<div class="layout"><div class="sidebar">' + sidebar() + '</div>' +
      '<div class="main">' + def.render(S.params) + '</div></div>';
    for (var i = 0; i < AFTER_RENDER.length; i++) {
      try { AFTER_RENDER[i](); } catch (e) { /* 钩子出错不影响页面 */ }
    }
  }

  /* ---------- 事件委托 ---------- */
  var ACTIONS = {};
  function on(name, fn) { ACTIONS[name] = fn; }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t) return;
    var name = t.getAttribute('data-act');
    var fn = ACTIONS[name];
    if (!fn) return;
    /* 点击弹窗内部的控件时，祖先 .mask[data-act=closeModal] 会被 closest 命中。
       此时必须直接返回：一旦 preventDefault，复选框 / 单选框的默认勾选行为会被取消，
       弹窗里的所有勾选类控件都会「点不动」。 */
    if (name === 'closeModal' && t.classList && t.classList.contains('mask') && e.target !== t) return;
    e.preventDefault();
    fn(t.getAttribute('data-arg'), t, e);
  });
  /* change / input 委托的统一取值：
     · 元素带 data-arg 时优先传 data-arg（复选框、文本域、文件框靠它区分目标）
     · 否则传当前值 t.value（下拉、输入框） */
  function delegateArg(t) {
    var a = t.getAttribute && t.getAttribute('data-arg');
    return a != null ? a : t.value;
  }
  document.addEventListener('change', function (e) {
    var t = e.target;
    var name = t.getAttribute && t.getAttribute('data-change');
    if (name && ACTIONS[name]) ACTIONS[name](delegateArg(t), t, e);
  });
  /* ESC 关闭当前弹窗 / 抽屉 */
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.keyCode === 27) {
      var root = document.getElementById('modal-root');
      if (root && root.firstChild) { closeModal(); }
    }
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    var name = t.getAttribute && t.getAttribute('data-input');
    if (name && ACTIONS[name]) ACTIONS[name](delegateArg(t), t, e);
  });

  on('go', function (arg) { go(arg); });
  /* 只有直接点击遮罩层（.mask）才关闭；点击弹窗内部空白处（事件冒泡到遮罩）不关闭 */
  on('closeModal', function (arg, t, e) {
    if (t && t.classList && t.classList.contains('mask') && e && e.target !== t) return;
    closeModal();
  });
  on('noop', function () {});
  on('switchAccount', function (key) {
    S.ident = key;
    S.read = {};
    A.toast('已切换登录账号：' + ident().name + '（' + ident().role + '）');
    go(homeRoute());
  });
  /* 兼容旧动作：切换账号 */
  on('switchIdent', function (key) { ACTIONS.switchAccount(key); });
  on('doLogout', function () { go('login'); });

  var A = {
    S: S, DB: DB, go: go, route: route, render: render, on: on, actions: ACTIONS,
    afterRender: afterRender,
    esc: esc, user: user, uname: uname, comp: comp, allComps: allComps, dimOf: dimOf,
    models: models, model: model, modelLabel: modelLabel, modelCodes: modelCodes,
    compIn: compIn, dimIn: dimIn,
    qbanks: qbanks, qbank: qbank, qbankLabel: qbankLabel, modelOfQbank: modelOfQbank, qbankCount: qbankCount,
    ident: ident, rolesOf: rolesOf, hasRole: hasRole, rel: rel, homeRoute: homeRoute,
    reportsOf: reportsOf, repOf: repOf,
    isCurPid: isCurPid, repSent: repSent, grantOf: grantOf, grant: grant, revoke: revoke, canView: canView,
    normAuth: normAuth, authPolicyOf: authPolicyOf, authOf: authOf, authTargets: authTargets,
    authText: authText, authOpenText: authOpenText, AUTH_RIGHT_TEXT: AUTH_RIGHT_TEXT,
    authDue: authDue, runAutoAuth: runAutoAuth, upChain: upChain, relUps: relUps,
    mgrOf: mgrOf, pushRepUpdate: pushRepUpdate,
    questions: questions, questionText: questionText, qTotal: qTotal, taskTotal: taskTotal,
    countAnswered: countAnswered, myTasks: myTasks,
    inbox: inbox, unreadCount: unreadCount,
    tag: tag, btn: btn, link: link, alert: alertBox, stat: stat, progress: progress,
    kv: kv, table: table, steps: steps, pageHead: pageHead, crumb: crumb, repTabs: repTabs,
    modal: modal, drawer: drawer, closeModal: closeModal, toast: toast, confirm: confirmBox,
    CH: CH, logAudit: logAudit, nowTime: nowTime, pad: pad,
    today: today, cycleOf: cycleOf, cycleState: cycleState, cycleOver: cycleOver, cycleTag: cycleTag,
    cycleClosedHtml: cycleClosedHtml, cycleClosedModal: cycleClosedModal
  };
  global.App = A;
})(window);
