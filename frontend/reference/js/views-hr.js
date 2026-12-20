/* ============================================================
   HR 端：项目管理 / 进度看板 / 通知提醒 / 计分与异常答卷 / 数据导出
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App, DB = global.DB, S = A.S;
  var esc = A.esc, btn = A.btn, link = A.link, tag = A.tag, table = A.table, CH = A.CH;

  if (!S.projects) {
    S.projects = [
      { id: 'P2026', name: DB.PROJECT.name, status: '作答中', scope: DB.PROJECT.scope, qbank: DB.PROJECT.qbank,
        qbankId: DB.PROJECT.qbankId, modelId: DB.PROJECT.modelId,
        start: DB.PROJECT.start, end: DB.PROJECT.end, subjects: 86, relRate: 72, ansRate: 63, owner: '郑HR', created: '2026-11-20',
        scoreRule: { up: 30, self: 25, peer: 20, down: 25 },
        anomalyRule: defaultAnomalyRule(),
        autoSendSelf: DB.PROJECT.autoSendSelf, autoSendUp: DB.PROJECT.autoSendUp, reportOpen: DB.PROJECT.reportOpen,
        auth: A.normAuth(DB.PROJECT.auth) },
      { id: 'P2025', name: '2025年管理者领导力360测评', status: '已归档', scope: '全序列管理者', qbank: '通用领导力360题本 V0.9',
        qbankId: 'QB-LEAD-V10', modelId: 'M-LEAD',
        start: '2025-11-20', end: '2025-12-10', subjects: 78, relRate: 100, ansRate: 96, owner: '郑HR', created: '2025-11-05',
        scoreRule: { up: 30, self: 25, peer: 20, down: 25 },
        anomalyRule: defaultAnomalyRule(),
        autoSendSelf: true, autoSendUp: true, reportOpen: '2025-12-25',
        auth: { mode: 'manual', autoAt: '', self: true, upLevels: 'all', extra: [] } },
      /* 职能序列项目：演示多套能力模型并存 —— 它基于 M-FUNC，与通用领导力模型的 360 结果不可混用 */
      { id: 'P2026F', name: '2026年职能序列管理者360测评', status: '作答中', scope: '职能序列管理者', qbank: '职能序列360题本 V1.0',
        qbankId: 'QB-FUNC-V10', modelId: 'M-FUNC',
        start: '2026-12-01', end: '2026-12-20', subjects: 0, relRate: 0, ansRate: 0, owner: '郑HR', created: '2026-12-05',
        scoreRule: { up: 30, self: 25, peer: 20, down: 25 },
        anomalyRule: defaultAnomalyRule(),
        autoSendSelf: false, autoSendUp: false, reportOpen: '2026-12-25',
        auth: { mode: 'manual', autoAt: '', self: true, upLevels: 'all', extra: [] } }
    ];
  }

  /* ---------- 计分规则（项目级，可在发起测评项目时自定义） ----------
     某个能力项的总分 = 上级评价均分×up% + 自评×self% + 平级评价均分×peer% + 下属评价均分×down%，四项权重合计 100%
     默认：上级 30% ｜ 自评 25% ｜ 平级 20% ｜ 下属 25%
     上级组一般仅 1 人，其「均分」即该上级的评分；平级组与下属组通常多人，取组内算术平均
     总分（加权）是本系统 360 评估结果的唯一展示口径，他评均分 / 自评仅作报告明细的分项与中间量 */
  var W_KEYS = [
    { k: 'up', n: '上级评价', d: '直接上级对该被评价者的评价' },
    { k: 'self', n: '自评', d: '被评价者本人的自评' },
    { k: 'peer', n: '平级评价', d: '同层级同事的评价' },
    { k: 'down', n: '下属评价', d: '直接下属的评价' }
  ];
  function projOf(pid) {
    return S.projects.filter(function (p) { return p.id === pid; })[0] || S.projects[0];
  }
  /* 只取「该项目自己」的计分规则；项目不存在（如更早的历史期次）时回落到当期项目规则 */
  function scoreRuleOf(pid) {
    var p = S.projects.filter(function (x) { return x.id === pid; })[0];
    return (p && p.scoreRule) || DB.PROJECT.scoreRule || { up: 30, self: 25, peer: 20, down: 25 };
  }
  function ruleSum(w) { return (w.up || 0) + (w.self || 0) + (w.peer || 0) + (w.down || 0); }
  /* 公式项名称：平级组 / 下属组通常多人，必须写明取「均分」，否则会误读为单人评分 */
  var W_FORMULA_NAME = { up: '上级评价', self: '自评', peer: '平级评价均分', down: '下属评价均分' };
  function ruleFormula(w) {
    return W_KEYS.map(function (x) { return W_FORMULA_NAME[x.k] + ' × ' + (w[x.k] || 0) + '%'; }).join(' + ');
  }
  /* 完整公式文案：某个能力项的总分 = 上级评价均分×a% + 自评×b% + 平级评价均分×c% + 下属评价均分×d% */
  function ruleFormulaFull(w) {
    return '上级评价均分×' + (w.up || 0) + '% + 自评×' + (w.self || 0) + '% + 平级评价均分×' + (w.peer || 0) + '% + 下属评价均分×' + (w.down || 0) + '%';
  }
  /* 单个能力项的加权得分：只对有有效数值的评价人组加权，权重按有效组重新归一 */
  function weightedItem(it, w) {
    var sum = 0, ws = 0;
    W_KEYS.forEach(function (x) {
      var v = it[x.k], ww = w[x.k] || 0;
      if (v == null || !ww) return;
      sum += v * ww; ws += ww;
    });
    return ws ? Math.round(sum / ws * 100) / 100 : null;
  }
  function weightedTotal(sc, w) {
    var vals = sc.items.map(function (it) { return weightedItem(it, w); }).filter(function (v) { return v != null; });
    if (!vals.length) return null;
    return Math.round(vals.reduce(function (a, b) { return a + b; }, 0) / vals.length * 100) / 100;
  }
  global.ScoreRule = {
    KEYS: W_KEYS, projOf: projOf, of: scoreRuleOf, sum: ruleSum,
    formula: ruleFormula, formulaFull: ruleFormulaFull, item: weightedItem, total: weightedTotal
  };

  /* ---------- 顶部「选择测评项目」组件（与报告管理同款，各模块统一） ---------- */
  function projStatusTag(st) {
    return tag(st, (st === '已归档' || st === '已关闭') ? 'gray' : (st === '草稿' ? 'warn' : 'info'));
  }
  function projPickerHtml(key, extraKv) {
    var pid = S[key] || DB.PROJECT.id;
    var pr = projOf(pid);
    return '<div class="card"><h3>测评项目<span class="more">' + projStatusTag(pr.status) + '</span></h3>' +
      '<div class="form-row"><label>选择项目</label><div class="ctl"><select data-change="projPick" data-arg="' + key + '">' +
      S.projects.map(function (x) {
        return '<option value="' + x.id + '"' + (x.id === pid ? ' selected' : '') + '>' + esc(x.name) + '（' + esc(x.status) + '）</option>';
      }).join('') + '</select> ' +
      '<span style="font-size:12.5px;color:#7b8794">本模块按测评项目独立管理，切换项目后下方数据、统计与操作均只针对该项目</span></div></div>' +
      (extraKv && extraKv.length ? A.kv(extraKv) : '') + '</div>';
  }
  A.on('projPick', function (key, el) { S[key] = el.value; A.render(); });
  function projSampleHint(pid) {
    return A.alert('warn', '当前选择的是「' + esc(projOf(pid).name) + '」。演示数据仅当期项目（' + esc(DB.PROJECT.name) + '）含样本记录，其他项目下暂无数据。');
  }
  /* 记录是否属于某测评项目：pids 数组优先，其次 pid；无项目标记的历史数据归属当期项目 */
  function recInProj(rec, pid) {
    if (rec.pids && rec.pids.length) return rec.pids.indexOf(pid) >= 0;
    if (rec.pid) return rec.pid === pid;
    return pid === DB.PROJECT.id;
  }
  /* 带上项目跳转到某个模块（项目总览的快捷入口用） */
  A.on('projGo', function (arg) {
    var p2 = String(arg || '').split('|'), route = p2[0], pid = p2[1];
    var keyMap = { 'rel-hr': 'relPid', progress: 'progPid', anomaly: 'anomPid', notify: 'notifyPid', scoring: 'scoringPid', 'report-list': 'repPid' };
    if (keyMap[route]) S[keyMap[route]] = pid;
    A.go(route);
  });
  global.ProjUtil = { pick: projPickerHtml, of: projOf, hint: projSampleHint, inProj: recInProj, statusTag: projStatusTag };

  var FLOW = ['草稿', '已发布', '评价关系指定中', '作答中', '已计分', '报告已生成', '报告已授权', '已关闭'];
  var WIZ = ['基本信息', '对象与题本', '评价规则与通知模板', '计分规则', '异常问卷判定规则', '报告与授权', '确认发布'];

  /* ---------------- 项目列表 ---------------- */
  A.route('project', {
    render: function () {
      return A.pageHead('项目总览', '每个项目独立配置题本、计分规则（含总分权重）、异常问卷判定规则、匿名策略与报告授权设置',
        btn('新建项目', 'newProject', null, 'primary')) +
        '<div class="card">' + table([
          { label: '项目名称' }, { label: '状态' }, { label: '测评周期' }, { label: '被评价者', num: 1 },
          { label: '计分规则（总分权重）' }, { label: '报告授权' },
          { label: '关系完成率', num: 1 }, { label: '答卷回收率', num: 1 }, { label: '负责人' }, { label: '操作', act: 1 }
        ], S.projects.map(function (p) {
          var st = (p.status === '作答中' || p.status === '评价关系指定中') ? 'info' : ((p.status === '已归档' || p.status === '已关闭') ? 'gray' : 'warn');
          var w = p.scoreRule || DB.PROJECT.scoreRule;
          return [link(esc(p.name), 'openProject', p.id), tag(p.status, st),
            p.start + ' ~ ' + p.end + '<div style="margin-top:3px">' + A.cycleTag(p.id) + '</div>', p.subjects + ' 人',
            '<span style="font-size:12.5px">' + W_KEYS.map(function (x) { return x.n + ' ' + (w[x.k] || 0) + '%'; }).join(' ｜ ') + '</span>',
            (p.reportAudit === false ? tag('无需HR授权', 'gray') : tag('需HR点击授权', 'info')) +
              '<div style="font-size:12px;color:#52606d;margin-top:4px;max-width:230px">' +
              esc(authSummary(p.auth || DB.PROJECT.auth)) + '</div>',
            p.relRate + '%', p.ansRate + '%', esc(p.owner),
            '<div class="ops">' +
            '<div class="ops-row">' + (p.status === '草稿' ? btn('继续编辑', 'editDraft', p.id, 'sm primary') : '') +
            btn('详情', 'openProject', p.id, 'sm') +
            btn('调整测评周期', 'projCycle', p.id, 'sm') +
            btn('计分规则', 'openScoreRule', p.id, 'sm') +
            btn('报告授权设置', 'openSendSetting', p.id, 'sm') +
            btn('复制', 'projCopy', p.id, 'sm') + '</div>' +
            '<div class="ops-row">' +
            btn('评价关系处理', 'projRelHandle', p.id, 'sm') +
            btn('异常答卷处理', 'projAnomaly', p.id, 'sm') +
            btn('进度看板', 'projGo', 'progress|' + p.id, 'sm') + '</div></div>'];
        })) + '</div>' +
        A.alert('info', '<div><b>项目状态流转：</b>草稿 → 已发布 → <b>评价关系指定中</b>（上级为被评价者指定评价人）→ 作答中 → 已计分 → 报告已生成 → 报告已授权 → 已关闭<br>' +
        '· 操作列的<b>「评价关系处理」</b>可直接处理该项目<b>待上级指定</b>的评价关系（查看 / 催办）；<b>「异常答卷处理」</b>直接跳转到该项目的<b>异常答卷</b>模块，在页面上逐条处理（判定有效 / 退回重答 / 删除）<br>' +
        '· <b>「复制」</b>可一键复制该项目的<b>全部设置</b>（对象与题本、评价规则与通知模板、计分规则、异常问卷判定规则、报告与授权、通知渠道），' +
        '在弹出的向导中调整后<b>保存草稿或直接发布</b>；<b>不复制</b>项目状态、评价关系、答卷、计分结果与报告，副本是全新项目，<b>不会覆盖原项目</b><br>' +
        '· <b>「调整测评周期」</b>可修改作答起止日期；<b>一旦过了测评周期，问卷将不能被打开、填写和提交</b>，点击作答链接的人会看到「已过测评周期」提示<br>' +
        '· <b>计分规则</b>在发起项目时自定义，默认总分权重：上级 30% ｜ 自评 25% ｜ 平级评价 20% ｜ 下属 25%；' +
        '测评管理员可随时调整，<b>调整后总分计算公式随之变化</b><br>' +
        '· <b>报告授权设置</b>同样在项目中配置：<b>授权对象</b>（本人 / 若干层上级 / 指定人员）三类可任意勾选，<b>授权方式</b>支持手动授权与按时间节点自动授权；<b>获得授权即同时可查看、可下载完整报告</b><br>' +
        '· 状态为<b>草稿</b>的项目仅保存配置，未发布、不会触发指定评价人与邀请作答任务，可随时点「继续编辑」后发布<br>' +
        '每个状态决定可执行的操作，例如"作答中"阶段才允许替换评价人，"已计分"后不允许再修改答卷。</div>');
    }
  });
  A.on('openProject', function (id) { A.go('project-detail', { id: id }); });
  A.on('openScoreRule', function (id) { S.projId = id; A.go('score-rule'); });
  A.on('openSendSetting', function (id) { S.projId = id; A.go('send-setting'); });
  /* 项目总览 → 评价关系处理：跳到该项目的关系页并直接打开处理弹窗 */
  A.on('projRelHandle', function (pid) {
    S.relPid = pid;
    A.go('rel-hr');
    if (global.RelView && global.RelView.handleProject) global.RelView.handleProject(pid);
  });
  /* 兼容旧入口 */
  A.on('projUrgeRel', function (pid) { A.actions.projRelHandle(pid); });

  /* 项目总览 → 调整测评周期：周期过后问卷不可被打开、填写、提交 */
  A.on('projCycle', function (pid) {
    var pr = projOf(pid);
    A.modal('调整测评周期 · ' + esc(pr.name),
      A.alert('warn', '测评周期决定问卷<b>可被打开、填写与提交</b>的时间范围。<b>一旦过了测评周期，问卷将不能被打开、填写和提交</b>；' +
        '此时点击作答链接（OA 待办 / 企业邮件 / 站内消息）的人会看到<b>「已过测评周期」</b>提示。') +
      A.kv([['当前测评周期', pr.start + ' ~ ' + pr.end], ['当前状态', A.cycleTag(pr.id)]]) +
      '<div class="form-row"><label>开始日期</label><div class="ctl"><input type="date" id="cy-start" value="' + esc(pr.start) + '"></div></div>' +
      '<div class="form-row"><label>结束日期</label><div class="ctl"><input type="date" id="cy-end" value="' + esc(pr.end) + '"></div></div>' +
      '<div class="form-row"><label>调整原因</label><div class="ctl"><input type="text" id="cy-note" placeholder="选填，如：生产旺季延长作答时间"></div></div>',
      btn('取消', 'closeModal') + btn('保存周期', 'saveProjCycle', pid, 'primary'), 'wide');
  });
  A.on('saveProjCycle', function (pid) {
    var pr = projOf(pid);
    var s = document.getElementById('cy-start').value;
    var e = document.getElementById('cy-end').value;
    var note = (document.getElementById('cy-note').value || '').trim();
    if (!s || !e) { A.toast('请填写完整的开始与结束日期', 'err'); return; }
    if (e < s) { A.toast('结束日期不能早于开始日期', 'err'); return; }
    var from = pr.start + ' ~ ' + pr.end;
    pr.start = s; pr.end = e;
    if (pr.id === DB.PROJECT.id) {
      DB.PROJECT.start = s; DB.PROJECT.end = e;
      DB.TASKS.forEach(function (t) { t.deadline = e; });
    }
    A.logAudit('调整测评周期', pr.name + ' · ' + from + ' → ' + s + ' ~ ' + e, false, note);
    A.closeModal();
    var over = A.cycleOver(pid);
    A.toast(over ? '周期已保存：已过测评周期，问卷将不能被打开、填写与提交' : '测评周期已保存', over ? 'warn' : 'ok');
    A.render();
  });
  /* 项目总览 → 异常答卷处理：直接跳到该项目的「异常答卷」模块，在页面上逐条处理（不再弹窗，避免与页面表格重复） */
  A.on('projAnomaly', function (pid) {
    S.anomPid = pid;
    A.go('anomaly');
  });
  /* ---------- 异常答卷：状态两态 + 固定四个操作 ----------
     状态列只有「待处理 / 已处理」；点击判定有效 / 退回重答 / 删除任一，状态即变为「已处理」，
     处置结论（判定有效 / 退回重答 / 已删除）记录在 result，并保留处理人、处理时间与备注 */
  function anomalyOps(i) {
    return btn('查看', 'viewSheet', i, 'sm') + ' ' + btn('判定有效', 'keepSheet', i, 'sm') + ' ' +
      btn('退回重答', 'returnSheet', i, 'sm') + ' ' + btn('删除', 'dropSheet', i, 'sm danger');
  }
  function anomalyStateCell(a) {
    if (a.status !== '已处理') return tag('待处理', 'err') +
      '<div style="font-size:12px;color:#7b8794;margin-top:3px">等待 HR 处理</div>';
    return tag('已处理', 'ok') +
      '<div style="font-size:12px;color:#52606d;margin-top:3px">处置：<b>' + esc(a.result || '-') + '</b></div>' +
      (a.decidedBy ? '<div style="font-size:12px;color:#7b8794">' + esc(a.decidedBy) +
        (a.decidedAt ? ' · ' + esc(a.decidedAt) : '') + '</div>' : '') +
      (a.note ? '<div style="font-size:12px;color:#7b8794">备注：' + esc(a.note) + '</div>' : '');
  }
  /* 已删除的答卷不可再处理 */
  function anomalyGuard(a) {
    if (a.result === '已删除') { A.toast('该答卷已删除，不可再处理', 'warn'); return false; }
    return true;
  }

  /* ---------------- 复制项目：把该项目的全部设置带入向导，HR 调整后即可发布 ----------------
     · 只复制「配置」：基本信息、对象与题本（含对象池与部门/岗位筛选条件）、评价规则与通知模板、
       计分规则、异常问卷判定规则、匿名策略、报告生成与授权、通知渠道
     · 不复制「运行数据」：项目状态、评价关系、答卷、计分结果、报告、进度与回收率
     · 副本是全新项目：不继承原项目的草稿 ID，保存草稿 / 发布都会生成新项目，不会覆盖原项目 */
  function wizFromProject(p) {
    var w;
    if (p.wiz) {
      /* 草稿：完整保留原向导配置（含筛选条件、手动加入/移出名单、通知模板） */
      w = JSON.parse(JSON.stringify(p.wiz));
    } else {
      w = {
        step: 0, name: p.name, purpose: p.purpose || DB.PROJECT.purpose,
        scope: p.scope || DB.PROJECT.scope, qbank: p.qbank || DB.PROJECT.qbank,
        qbankId: p.qbankId || DB.PROJECT.qbankId || 'QB-PROD-V10',
        modelId: p.modelId || DB.PROJECT.modelId || 'M-LEAD',
        start: p.start, end: p.end, subjects: 0,
        tpls: JSON.parse(JSON.stringify(DB.NOTIFY_TPL)),
        pool: [], poolB: [], poolEx: [],
        fOrgs: [], fOrgsOff: [], fPoss: [], kw: '',
        rule: JSON.parse(JSON.stringify(p.rule || defaultRule())),
        anonMode: p.anonMode || 'full', shortMode: p.shortMode || 'hide',
        minSample: p.minSample || DB.PROJECT.rule.minSample, anon: p.anon !== false,
        autoGen: p.autoGen !== false, reportParts: (p.reportParts || ['chart', 'ai', 'open', 'idp']).slice(),
        reportAudit: p.reportAudit !== false,
        scoreRule: JSON.parse(JSON.stringify(p.scoreRule || DB.PROJECT.scoreRule)),
        anomalyRule: normAnomalyRule(p.anomalyRule),
        autoSendSelf: !!p.autoSendSelf, autoSendUp: !!p.autoSendUp, upFull: p.upFull !== false,
        reportOpen: p.reportOpen || DB.PROJECT.reportOpen,
        auth: A.normAuth(p.auth || (p.wiz && p.wiz.auth)),
        channels: (p.channels || ['OA', '邮件']).slice()
      };
      /* 已发布项目没有保留向导配置：对象池按项目记录或「适用对象」预设带出，HR 可再调整 */
      w.poolB = (p.pool && p.pool.length) ? p.pool.slice()
        : scopeMembers(w.scope).map(function (u) { return u.id; });
    }
    /* 副本必须是全新项目：不能继承原草稿 ID，否则保存会覆盖原项目 */
    delete w.draftId;
    w.step = 0;
    w.mselOpen = '';
    w.mselKw = {};
    w.kw = '';
    w.name = (p.name || '') + '（副本）';
    /* 对象池只保留仍在职的人员（复制时点的人员状态为准） */
    var onJob = {};
    DB.USERS.forEach(function (u) { if (u.status === '在职') onJob[u.id] = 1; });
    w.poolB = (w.poolB || []).filter(function (id) { return onJob[id]; });
    w.poolEx = (w.poolEx || []).filter(function (id) { return onJob[id]; });
    /* 评价规则：与系统默认合并，避免历史记录缺字段 */
    var dr = defaultRule(), r = w.rule || {};
    ['up', 'peer', 'down', 'self', 'max', 'minSample'].forEach(function (k) { if (r[k] != null) dr[k] = r[k]; });
    dr.allowExempt = !(r.allowExempt === false);
    if (!(dr.up >= 1)) dr.up = 1;
    w.rule = dr;
    w.scoreRule = JSON.parse(JSON.stringify(w.scoreRule || DB.PROJECT.scoreRule));
    w.anomalyRule = normAnomalyRule(w.anomalyRule);
    w.tpls = JSON.parse(JSON.stringify(w.tpls || DB.NOTIFY_TPL));
    if (!w.channels || !w.channels.length) w.channels = ['OA', '邮件'];
    if (!w.reportParts || !w.reportParts.length) w.reportParts = ['chart', 'ai', 'open', 'idp'];
    w.copyFrom = { id: p.id, name: p.name, status: p.status };
    syncPool(w);
    w.subjects = poolOf(w).length;
    return w;
  }
  /* 生成不与现有项目冲突的新项目 ID（复制项目时尤其重要：绝不能覆盖原项目） */
  function uniqueProjId(prefix) {
    var n = 2027 + S.projects.length, id = prefix + n;
    var guard = 0;
    while (S.projects.some(function (x) { return x.id === id; }) && guard < 500) { n++; id = prefix + n; guard++; }
    return id;
  }
  A.on('projCopy', function (pid) {
    var p = S.projects.filter(function (x) { return x.id === pid; })[0];
    if (!p) { A.toast('未找到该项目', 'err'); return; }
    S.wiz = wizFromProject(p);
    A.logAudit('复制测评项目', '复制「' + p.name + '」的全部设置，生成新项目（未发布）');
    renderWiz();
    A.toast('已复制「' + p.name + '」的全部设置，请调整后保存草稿或发布', 'ok');
  });

  /* ---------------- 灵活授权：授权对象 + 授权方式（向导与授权设置页共用） ----------------
     授权对象：本人 / 向上若干层直接上级 / 指定人员（如 CHO、CEO）——三类可任意组合
     授权方式：手动授权（HR 点击）/ 按时间节点自动授权（到达时间后系统自动授权） */
  /* 上级层级：每一层都可单独勾选（可任意组合，不勾选 = 不授权上级） */
  var UP_LV_OPTS = [
    ['1', '第 1 层（直接上级）'], ['2', '第 2 层'], ['3', '第 3 层'], ['4', '第 4 层'], ['5', '第 5 层'],
    ['all', '全部上级链（直到顶层）']
  ];
  function upLvLabel(a) {
    a = A.normAuth(a);
    if (!a.upLv.length) return '不含上级';
    if (a.upLv.indexOf('all') >= 0) return '全部上级链（直到顶层）';
    return '上级第 ' + a.upLv.join('、') + ' 层';
  }
  /* 兼容旧调用：按旧的 upLevels 取标签 */
  function upLevelLabel(v) { return upLvLabel({ upLevels: v }); }
  /* 上级层级勾选组（三类授权对象之一，与本人 / 指定人员同为「勾选」语义） */
  function authUpHtml(prefix, pol) {
    pol = A.normAuth(pol);
    return '<div class="auth-up">' + UP_LV_OPTS.map(function (x) {
      var on = pol.upLv.indexOf(x[0] === 'all' ? 'all' : parseInt(x[0], 10)) >= 0;
      return '<label class="inline" style="font-weight:normal;margin:0 14px 6px 0">' +
        '<input type="checkbox" name="' + prefix + '-auth-up" value="' + x[0] + '"' + (on ? ' checked' : '') + '> ' + x[1] + '</label>';
    }).join('') + '</div>';
  }
  /* 可被指定为授权对象的人员：在职人员（本人与上级之外，典型如 CHO、CEO、HRBP） */
  function authExtraCandidates() {
    return DB.USERS.filter(function (u) { return u.status === '在职'; });
  }

  /* ---------- 指定人员选择器：组织架构 + 模糊搜索 ----------
     不平铺全部人员：默认不列出任何候选人，HR 须从左侧组织架构点选部门（含其下级），
     或在右侧输入姓名 / 工号 / 部门 / 岗位做模糊检索，再勾选具体人员。
     状态按 prefix 分桶：sel 已选人员、org 当前部门、kw 检索词、sink 选中项回调 */
  var AUTH_PICK = {};
  var AUTH_PREFIXES = ['w', 'ss', 'ra', 'ba'];
  function pickState(prefix) {
    return AUTH_PICK[prefix] || (AUTH_PICK[prefix] = { sel: [], org: '', kw: '', sink: null });
  }
  /* 组织架构选项：每个节点带「自身 + 全部下级部门名」，点选后按部门（含下级）筛人 */
  var AUTH_ORG_OPTS = (function () {
    var out = [];
    function namesOf(n) {
      var arr = [n.name];
      (function collect(kids) {
        (kids || []).forEach(function (c) { arr.push(c.name); if (c.children && c.children.length) collect(c.children); });
      })(n.children);
      return arr;
    }
    (function walk(ns, depth) {
      ns.forEach(function (n) {
        out.push({ v: n.name, t: n.name, depth: depth, has: !!(n.children && n.children.length), names: namesOf(n) });
        if (n.children && n.children.length) walk(n.children, depth + 1);
      });
    })(DB.ORG, 0);
    /* 兜底：人员表里出现、但不在组织树中的部门 */
    var seen = {};
    out.forEach(function (o) { seen[o.v] = 1; });
    DB.USERS.forEach(function (u) { if (!seen[u.org]) { seen[u.org] = 1; out.push({ v: u.org, t: u.org, depth: 0, has: false, names: [u.org], orphan: true }); } });
    return out;
  })();
  function pickMatches(st) {
    if (!st.org && !(st.kw || '').trim()) return [];
    var node = null;
    AUTH_ORG_OPTS.forEach(function (o) { if (o.v === st.org) node = o; });
    var kw = (st.kw || '').trim().toLowerCase();
    return authExtraCandidates().filter(function (u) {
      if (node && node.names.indexOf(u.org) < 0) return false;
      if (kw) {
        var hay = (u.name + ' ' + u.no + ' ' + u.org + ' ' + u.pos).toLowerCase();
        if (hay.indexOf(kw) < 0) return false;
      }
      return true;
    });
  }
  function pickChipsHtml(prefix, st) {
    if (!st.sel.length) return '<div class="hint" style="margin:0">尚未指定任何人员</div>';
    return st.sel.map(function (uid) {
      var u = A.user(uid);
      return '<span class="tag info" style="display:inline-flex;align-items:center;gap:6px;margin:0 6px 6px 0;padding:2px 8px">' +
        esc(u.name) + '<span style="color:#7b8794;font-weight:normal">' + esc(u.org + ' · ' + u.pos) + '</span>' +
        '<a data-act="authPickUnpick" data-arg="' + prefix + '|' + esc(uid) + '" title="移除" ' +
        'style="cursor:pointer;color:#7b8794;text-decoration:none">✕</a></span>';
    }).join('') +
      '<a data-act="authPickClear" data-arg="' + prefix + '" style="font-size:12.5px;margin-left:2px">清空</a>';
  }
  function pickTreeHtml(prefix, st) {
    return AUTH_ORG_OPTS.map(function (o) {
      var on = st.org === o.v;
      var pre = o.depth ? (o.has ? '▾ ' : '└ ') : (o.has ? '▾ ' : '');
      return '<a data-act="authPickOrg" data-arg="' + prefix + '|' + esc(o.v) + '" style="display:block;padding:5px 8px 5px ' +
        (8 + o.depth * 14) + 'px;font-size:13px;cursor:pointer;border-radius:4px;' +
        (on ? 'background:var(--brand-3);color:var(--brand);font-weight:600' : 'color:var(--text)') + '">' +
        pre + esc(o.t) + '</a>';
    }).join('');
  }
  function pickListHtml(prefix, st) {
    if (!st.org && !(st.kw || '').trim()) {
      return '<div class="msel-empty">请先在左侧<b>选择部门</b>，或在上方输入<b>姓名 / 工号 / 部门 / 岗位</b>检索</div>';
    }
    var list = pickMatches(st);
    if (!list.length) return '<div class="msel-empty">无匹配人员</div>';
    return list.map(function (u) {
      var on = st.sel.indexOf(u.id) >= 0;
      return '<label class="msel-opt"><input type="checkbox"' + (on ? ' checked' : '') +
        ' data-change="' + prefix + 'AuthExtra" data-arg="' + esc(u.id) + '">' +
        '<span>' + esc(u.name) + '<span style="color:#7b8794;font-size:12px">　' + esc(u.no + ' · ' + u.org + ' · ' + u.pos) + '</span>' +
        (on ? ' <span class="tag ok" style="margin-left:4px">已指定</span>' : '') + '</span></label>';
    }).join('');
  }
  function authExtraHtml(prefix, extra) {
    var st = pickState(prefix);
    st.sel = (extra || []).slice();
    st.org = '';
    st.kw = '';
    return '<div class="auth-pick" id="' + prefix + '-auth-pick" data-prefix="' + prefix + '">' +
      '<div id="' + prefix + '-auth-picked" style="margin-bottom:8px">' + pickChipsHtml(prefix, st) + '</div>' +
      '<div style="display:flex;gap:10px;align-items:stretch;flex-wrap:wrap">' +
        '<div style="width:200px;flex:none;max-height:236px;overflow:auto;border:1px solid var(--line);border-radius:var(--radius);padding:4px">' +
          '<div style="font-size:12px;color:var(--text-3);padding:4px 8px">组织架构（点选部门，含下级）</div>' +
          '<div id="' + prefix + '-auth-tree">' + pickTreeHtml(prefix, st) + '</div>' +
        '</div>' +
        '<div style="flex:1;min-width:260px">' +
          '<input type="text" id="' + prefix + '-auth-kw" data-input="authPickKw" data-arg="' + prefix + '" value="" ' +
          'placeholder="模糊搜索姓名 / 工号 / 部门 / 岗位">' +
          '<div class="msel-list" id="' + prefix + '-auth-list" style="max-height:180px;margin-top:6px">' + pickListHtml(prefix, st) + '</div>' +
          '<div class="msel-foot"><span class="msel-cnt" id="' + prefix + '-auth-cnt">已指定 ' + st.sel.length + ' 人</span></div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }
  /* 局部重绘：保持外部表单不动，只刷新选择器内部 */
  function pickSync(prefix) {
    var st = pickState(prefix);
    var c = document.getElementById(prefix + '-auth-picked');
    if (c) c.innerHTML = pickChipsHtml(prefix, st);
    var t = document.getElementById(prefix + '-auth-tree');
    if (t) t.innerHTML = pickTreeHtml(prefix, st);
    var l = document.getElementById(prefix + '-auth-list');
    if (l) l.innerHTML = pickListHtml(prefix, st);
    var n = document.getElementById(prefix + '-auth-cnt');
    if (n) n.textContent = '已指定 ' + st.sel.length + ' 人';
  }
  function pickCommit(prefix) {
    var st = pickState(prefix);
    if (st.sink) st.sink(st.sel);
    pickSync(prefix);
  }
  /* 供各模块登记「选中项变化」回调（把选择器结果同步进各自的草稿） */
  function authPickBind(prefix, sink) { pickState(prefix).sink = sink; }
  function authPickSel(prefix) { return pickState(prefix).sel.slice(); }
  A.on('authPickOrg', function (arg) {
    var p = String(arg).split('|'), prefix = p[0], org = p.slice(1).join('|');
    var st = pickState(prefix);
    st.org = (st.org === org) ? '' : org;   /* 再点一次同一个部门 = 取消部门筛选 */
    pickSync(prefix);
  });
  A.on('authPickKw', function (prefix, el) {
    var st = pickState(prefix);
    st.kw = el && el.value != null ? el.value : '';
    var l = document.getElementById(prefix + '-auth-list');
    if (l) l.innerHTML = pickListHtml(prefix, st);
  });
  A.on('authPickUnpick', function (arg) {
    var p = String(arg).split('|'), prefix = p[0], uid = p.slice(1).join('|');
    var st = pickState(prefix), i = st.sel.indexOf(uid);
    if (i >= 0) st.sel.splice(i, 1);
    pickCommit(prefix);
  });
  A.on('authPickClear', function (prefix) {
    var st = pickState(prefix);
    st.sel = [];
    pickCommit(prefix);
  });
  AUTH_PREFIXES.forEach(function (prefix) {
    A.on(prefix + 'AuthExtra', function (uid, el) {
      var st = pickState(prefix), i = st.sel.indexOf(uid);
      if (el.checked && i < 0) st.sel.push(uid);
      if (!el.checked && i >= 0) st.sel.splice(i, 1);
      pickCommit(prefix);
    });
  });
  /* 由表单值推导授权策略 */
  function readAuth(prefix, cur) {
    var selfEl = document.getElementById(prefix + '-auth-self');
    /* 上级层级：读取勾选的层级（页面上有勾选组时以勾选为准） */
    var upBox = document.querySelector('input[name="' + prefix + '-auth-up"]');
    var upLv = null;
    if (upBox) {
      upLv = [];
      var upOn = document.querySelectorAll('input[name="' + prefix + '-auth-up"]:checked');
      for (var ui = 0; ui < upOn.length; ui++) upLv.push(upOn[ui].value === 'all' ? 'all' : parseInt(upOn[ui].value, 10));
    }
    var modeEl = document.querySelector('input[name="' + prefix + '-auth-mode"]:checked');
    var atEl = document.getElementById(prefix + '-auth-at');
    /* 指定人员以选择器状态为准（选择器在页面上时才采用），否则回落到传入的草稿 */
    var extra;
    if (document.getElementById(prefix + '-auth-pick')) extra = pickState(prefix).sel.slice();
    else extra = (cur && cur.extra) ? cur.extra.slice() : [];
    var a = {
      self: selfEl ? selfEl.checked : (cur ? cur.self !== false : true),
      upLv: upLv,
      upLevels: (cur ? cur.upLevels : 'all'),
      extra: extra,
      mode: modeEl ? modeEl.value : (cur ? cur.mode : 'manual'),
      autoAt: atEl ? atEl.value : (cur ? cur.autoAt : '')
    };
    /* 「报告生成后立即自动授权」是自动授权的一种：勾选即视为自动授权（无时间节点） */
    var sEl = document.getElementById(prefix + '-send-self'), uEl = document.getElementById(prefix + '-send-up');
    if ((sEl && sEl.checked) || (uEl && uEl.checked)) { a.mode = 'auto'; if (!a.autoAt) a.autoAt = ''; }
    if (a.mode === 'auto' && a.autoAt) a.mode = 'auto';
    return A.normAuth(a);
  }
  function authSummary(a) {
    a = A.normAuth(a);
    var parts = [];
    parts.push(a.self ? '本人' : '不含本人');
    parts.push(upLvLabel(a));
    if (a.extra.length) parts.push('指定人员 ' + a.extra.map(function (id) { return A.uname(id); }).join('、'));
    var how = a.mode === 'auto'
      ? (a.autoAt ? '按时间节点自动授权（' + a.autoAt + '）' : '报告生成后立即自动授权')
      : '手动授权（HR 点击）';
    return parts.join(' + ') + '　｜　' + how;
  }
  /* 暴露给「报告管理」等其它模块复用同一套授权表单（授权对象 + 授权方式） */
  A.authUi = {
    UP_LV_OPTS: UP_LV_OPTS, upLvLabel: upLvLabel, upLevelLabel: upLevelLabel, authUpHtml: authUpHtml,
    authExtraCandidates: authExtraCandidates, authExtraHtml: authExtraHtml,
    authPickBind: authPickBind, authPickSel: authPickSel,
    readAuth: readAuth, authSummary: authSummary
  };

  /* ---------------- 新建项目向导 ---------------- */
  A.on('newProject', function () {
    S.wiz = {
      step: 0, name: '', purpose: DB.PROJECT.purpose, scope: DB.PROJECT.scope, qbank: DB.PROJECT.qbank,
      /* 选题本即绑定能力模型：qbankId → modelId，项目 360 结果只属于这套模型 */
      qbankId: DB.PROJECT.qbankId || 'QB-LEAD-V10', modelId: DB.PROJECT.modelId || 'M-LEAD',
      start: '2027-11-01', end: '2027-11-20', subjects: 0,
      tpls: JSON.parse(JSON.stringify(DB.NOTIFY_TPL)),
      /* 对象池：初始为空，由 HR 通过「方式 A 部门+岗位筛选」或「方式 B 模糊检索」添加
         · poolB：方式 B 手动加入（以及「按适用对象预设」一键填充）的人
         · poolEx：HR 手动点 ✕ 移出的人（重算时不会被方式 A 自动加回）
         · pool：最终对象池 = 方式 A 命中 ∪ 方式 B 手动 － 手动移出 */
      pool: [], poolB: [], poolEx: [],
      fOrgs: [], fOrgsOff: [], fPoss: [], kw: '',
      /* 评价规则（项目级，可编辑） */
      rule: defaultRule(),
      /* 匿名策略 */
      anonMode: 'full', shortMode: 'hide', minSample: DB.PROJECT.rule.minSample, anon: true,
      /* 报告生成 */
      autoGen: true, reportParts: ['chart', 'ai', 'open', 'idp'],
      /* 报告授权：默认需 HR 审核并点击授权后受测者与上级才可查看、下载，不自动授权 */
      reportAudit: true,
      scoreRule: { up: 30, self: 25, peer: 20, down: 25 },
      anomalyRule: defaultAnomalyRule(),
      autoSendSelf: false, autoSendUp: false, upFull: true, reportOpen: '2027-12-25',
      /* 灵活授权：默认授权本人 + 全部上级链，手动授权 */
      auth: { mode: 'manual', autoAt: '', self: true, upLevels: 'all', extra: [] },
      channels: ['OA', '邮件']
    };
    renderWiz();
  });
  /* 适用对象 → 岗位层级映射；用于实时估算预计被评价者 */
  var SCOPE_LEVELS = {
    '全序列管理者（一线组长 / 主管 / 经理 / 总监）': ['组长', '主管', '经理', '总监'],
    '全序列管理者（仅主管及以上）': ['主管', '经理', '总监'],
    '全公司管理者': ['组长', '主管', '经理', '总监', 'VP', '高管']
  };
  function scopeMembers(scope) {
    var ls = SCOPE_LEVELS[scope] || SCOPE_LEVELS['全序列管理者（一线组长 / 主管 / 经理 / 总监）'];
    return DB.USERS.filter(function (u) { return u.status === '在职' && ls.indexOf(u.level) >= 0; });
  }
  function scopeInfoHtml(scope) {
    var ms = scopeMembers(scope), byLv = {}, byOrg = {};
    ms.forEach(function (u) { byLv[u.level] = (byLv[u.level] || 0) + 1; });
    ms.forEach(function (u) { var o = u.org.replace(/[一二三四五六]班$/, ''); byOrg[o] = (byOrg[o] || 0) + 1; });
    var lvTxt = Object.keys(byLv).map(function (k) { return k + ' ' + byLv[k] + ' 人'; }).join(' ｜ ');
    var orgTxt = Object.keys(byOrg).map(function (k) { return k + ' ' + byOrg[k] + ' 人'; }).join(' ｜ ');
    return '<div class="card" style="background:#fafbfc"><h3>预计被评价者<span class="more">按组织架构与岗位层级自动筛选（仅在职）</span></h3>' +
      '<div class="grid g4" style="margin-bottom:10px">' +
      A.stat(ms.length, '预计被评价者', '发布后由上级逐人指定评价人') +
      A.stat(Object.keys(byLv).length, '覆盖职级', lvTxt) +
      A.stat(Object.keys(byOrg).length, '覆盖部门', orgTxt) +
      A.stat(DB.QBANK.length + ' + ' + DB.OPEN_Q.length, '题量（量表 + 开放题）', '全部题目必答') +
      '</div>' +
      '<div class="hint">名单预览（演示数据仅含部分人员）：' +
      ms.map(function (u) { return esc(u.name) + '（' + esc(u.org + '·' + u.pos) + '）'; }).join('、') + '</div></div>';
  }
  /* 匿名策略的可读标签 */
  var ANON_LABEL = { full: '完全匿名', upReal: '仅上级实名（平级/下属匿名）', real: '全部实名' };
  function anonLabel(w) { return ANON_LABEL[w.anonMode || 'full'] || '完全匿名'; }

  /* ---------- 对象池（测评对象） ---------- */
  /* 组织架构节点索引 + 带层级的部门选项：部门下拉按「分级目录（组织树）」渲染，而非平级列表 */
  var WIZ_ORG_NODE = (function () {
    var map = {};
    (function walk(ns) { ns.forEach(function (n) { map[n.name] = n; if (n.children && n.children.length) walk(n.children); }); })(DB.ORG);
    return map;
  })();
  var WIZ_ORG_OPTS = (function () {
    var out = [];
    (function walk(ns, depth) {
      ns.forEach(function (n) {
        out.push({ v: n.name, t: n.name, depth: depth, has: !!(n.children && n.children.length) });
        if (n.children && n.children.length) walk(n.children, depth + 1);
      });
    })(DB.ORG, 0);
    /* 兜底：人员表里出现、但不在组织树中的部门 */
    var seen = {};
    out.forEach(function (o) { seen[o.v] = 1; });
    DB.USERS.forEach(function (u) { if (!seen[u.org]) { seen[u.org] = 1; out.push({ v: u.org, t: u.org, depth: 0, has: false, orphan: true }); } });
    return out;
  })();
  var WIZ_ORGS = WIZ_ORG_OPTS.map(function (o) { return o.v; });
  var WIZ_POS = (function () {
    var seen = {}, out = [];
    DB.USERS.forEach(function (u) { if (!seen[u.pos]) { seen[u.pos] = 1; out.push(u.pos); } });
    return out;
  })();
  function poolOf(w) { if (!w.pool) w.pool = []; return w.pool; }
  /* 组织级联：每个节点取「最近的显式勾选/取消祖先」的状态
     · 勾选上级 → 其下架构全选（除非某个下级被单独取消）
     · 取消某个下级 → 只影响该下级及其下属，上级显示半选
     · 取消上级后再单独勾选某个下级 → 该下级重新生效（不会被上级的取消记录吞掉） */
  function wizOrgEff(w) {
    var on = {}, off = {};
    (w.fOrgs || []).forEach(function (n) { on[n] = 1; });
    (w.fOrgsOff || []).forEach(function (n) { off[n] = 1; });
    var eff = {};
    (function walk(nodes, inherited) {
      nodes.forEach(function (n) {
        var st = on[n.name] ? 'on' : (off[n.name] ? 'off' : inherited);
        if (st === 'on') eff[n.name] = 1;
        if (n.children && n.children.length) walk(n.children, st);
      });
    })(DB.ORG, null);
    /* 兜底：不在组织树中的部门，仅按显式勾选判断 */
    (w.fOrgs || []).forEach(function (n) { if (!WIZ_ORG_NODE[n] && !off[n]) eff[n] = 1; });
    return eff;
  }
  /* 节点三态：on（全选）/ ind（半选）/ off（未选） */
  function wizNodeState(n, eff) {
    var kids = n.children || [];
    var self = !!eff[n.name];
    if (!kids.length) return self ? 'on' : 'off';
    var kOn = 0, kInd = 0;
    kids.forEach(function (c) {
      var s2 = wizNodeState(c, eff);
      if (s2 === 'on') kOn++; else if (s2 === 'ind') kInd++;
    });
    if (self && kOn === kids.length) return 'on';
    if (!self && kOn === 0 && kInd === 0) return 'off';
    return 'ind';
  }
  function matchByFilter(w) {
    var orgs = w.fOrgs || [], poss = w.fPoss || [];
    /* 未选任何部门与岗位时，方式 A 视为「没有筛选条件」→ 不命中任何人（对象池保持为空） */
    if (!orgs.length && !poss.length) return [];
    var allow = orgs.length ? wizOrgEff(w) : null;
    return DB.USERS.filter(function (u) {
      if (u.status !== '在职') return false;
      if (allow && !allow[u.org]) return false;
      if (poss.length && poss.indexOf(u.pos) < 0) return false;
      return true;
    });
  }
  /* 对象池 = 方式 A 命中 ∪ 方式 B 手动加入 － HR 手动移出（去重）
     勾选 / 取消勾选部门或岗位后调用，人员实时进出对象池 */
  function syncPool(w) {
    var ex = w.poolEx || [], b = w.poolB || [];
    var pool = [], seen = {};
    matchByFilter(w).forEach(function (u) {
      if (ex.indexOf(u.id) >= 0 || seen[u.id]) return;
      seen[u.id] = 1; pool.push(u.id);
    });
    b.forEach(function (id) {
      if (ex.indexOf(id) >= 0 || seen[id]) return;
      seen[id] = 1; pool.push(id);
    });
    w.pool = pool;
    return pool;
  }
  function matchByKw(w) {
    var kw = (w.kw || '').trim();
    if (!kw) return [];
    return DB.USERS.filter(function (u) {
      return u.status === '在职' && (u.name + u.no + u.org + u.pos).indexOf(kw) >= 0;
    }).slice(0, 12);
  }
  /* 「选题本即绑定模型」的绑定结果展示：明确告知 HR 本项目 360 结果属于哪套能力模型 */
  function qbankModelHtml(w) {
    var q = A.qbank(w.qbankId);
    var m = q ? A.model(q.modelId) : null;
    if (!q || !m) return A.alert('err', '请选择题本');
    var nComp = A.modelCodes(m.id).length;
    return '<div class="card" style="background:#f4f8fb;border-color:#c3d9ec;margin-bottom:10px">' +
      '<div style="font-size:13px;color:#1f4e79;margin-bottom:6px"><b>本项目绑定的能力模型</b></div>' +
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
      '<span style="font-size:15px;font-weight:700;color:#1f4e79">' + esc(A.modelLabel(m.id)) + '</span>' +
      tag(m.seq || '—', 'info') +
      '<span style="font-size:12.5px;color:#52606d">' + m.dims.length + ' 个维度 · ' + nComp + ' 个能力项</span></div>' +
      '<div style="font-size:12.5px;color:#52606d;margin-top:8px;line-height:1.7">' +
      '· 题本 <b>' + esc(A.qbankLabel(q.id)) + '</b> → 能力模型 <b>' + esc(A.modelLabel(m.id)) + '</b>，绑定关系由系统维护，HR 不可手工拆开<br>' +
      '· 本项目所有被评价者的 360 结果<b>只属于这套模型</b>；九宫格等跨人分析会按模型隔离，' +
      '<b>不会与其他能力模型的结果混在一起比较</b><br>' +
      '· 能力项：' + esc(m.dims.map(function (d) { return d.dim + '（' + d.items.map(function (i) { return i.name; }).join('、') + '）'; }).join('　')) +
      '</div></div>';
  }
  /* ---------- 下拉多选组件（部门 / 岗位） ----------
     kind: 'org' | 'pos'；items: 全量选项；sel: 已选数组
     结构：触发器（回显已选）+ 展开面板（搜索框 + 复选列表 + 清空/完成） */
  function mselKw(w, kind) { return (w.mselKw && w.mselKw[kind]) || ''; }
  function mselValText(sel, kind) {
    if (!sel.length) return kind === 'org' ? '请选择部门（可多选）' : '请选择岗位（可多选）';
    return sel.length <= 3 ? sel.join('、') : '已选 ' + sel.length + ' 项';
  }
  function mselListHtml(w, kind, items, sel) {
    var kw = mselKw(w, kind);
    if (kind === 'org') return orgTreeListHtml(w, kw);
    var list = items.filter(function (x) { return !kw || x.indexOf(kw) >= 0; });
    if (!list.length) return '<div class="msel-empty">无匹配项</div>';
    return list.map(function (x) {
      var on = sel.indexOf(x) >= 0;
      return '<label class="msel-opt"><input type="checkbox" ' + (on ? 'checked' : '') +
        ' data-change="wizFPos" data-arg="' + esc(x) + '">' +
        '<span>' + esc(x) + '</span></label>';
    }).join('');
  }
  /* 部门：按组织架构分级目录渲染，勾选上级 → 其下架构全选；取消某个下级 → 上级半选 */
  function orgTreeListHtml(w, kw) {
    var eff = wizOrgEff(w);
    var opts = WIZ_ORG_OPTS.filter(function (o) { return !kw || o.t.indexOf(kw) >= 0; });
    if (!opts.length) return '<div class="msel-empty">无匹配项</div>';
    return opts.map(function (o) {
      var node = WIZ_ORG_NODE[o.v];
      var s2 = node ? wizNodeState(node, eff) : (eff[o.v] ? 'on' : 'off');
      var on = s2 === 'on', ind = s2 === 'ind';
      var pad = o.depth ? ' style="padding-left:' + (10 + o.depth * 18) + 'px"' : '';
      var pre = o.depth ? '<span style="color:#9aa5b1">' + (o.has ? '▾ ' : '└ ') + '</span>' : (o.has ? '<span style="color:#9aa5b1">▾ </span>' : '');
      return '<label class="msel-opt"' + pad + '><input type="checkbox" ' + (on ? 'checked' : '') + (ind ? ' data-ind="1"' : '') +
        ' data-change="wizFOrg" data-arg="' + esc(o.v) + '">' +
        '<span>' + pre + esc(o.t) +
        (ind ? '<span style="font-size:11.5px;color:#7b8794">　部分</span>' : '') + '</span></label>';
    }).join('');
  }
  /* innerHTML 里写不了 indeterminate 属性，渲染后补上 */
  function applyInd() {
    var els = document.querySelectorAll('#modal-root .msel input[data-ind="1"]');
    for (var i = 0; i < els.length; i++) els[i].indeterminate = true;
  }
  function mselHtml(w, kind, items, sel) {
    var open = w.mselOpen === kind;
    sel = sel || [];
    return '<div class="msel' + (open ? ' on' : '') + '" data-kind="' + kind + '">' +
      '<div class="msel-trig" data-act="wizMsel" data-arg="' + kind + '">' +
        '<span class="msel-val' + (sel.length ? '' : ' ph') + '" id="w-msel-val-' + kind + '">' + esc(mselValText(sel, kind)) + '</span>' +
        '<span class="msel-arrow"></span></div>' +
      (open ? '<div class="msel-panel">' +
        '<input type="text" class="msel-kw" data-input="wizMselKw" data-kind="' + kind + '" value="' + esc(mselKw(w, kind)) + '" placeholder="搜索' + (kind === 'org' ? '部门' : '岗位') + '名称">' +
        '<div class="msel-list" id="w-msel-list-' + kind + '"' + (kind === 'org' ? ' style="max-height:264px"' : '') + '>' + mselListHtml(w, kind, items, sel) + '</div>' +
        '<div class="msel-foot"><a data-act="wizMselClear" data-arg="' + kind + '">清空已选</a>' +
          '<span class="msel-cnt" id="w-msel-cnt-' + kind + '">已选 ' + sel.length + ' 项</span>' +
          '<button class="btn sm primary" data-act="wizMselDone" data-arg="' + kind + '">完成</button></div>' +
      '</div>' : '') +
      '</div>';
  }
  function orgChips(w) { return mselHtml(w, 'org', WIZ_ORGS, w.fOrgs || []); }
  function posChips(w) { return mselHtml(w, 'pos', WIZ_POS, w.fPoss || []); }
  /* 只同步触发器文案与计数，不重建列表（避免搜索框失焦） */
  function syncMsel(w, kind) {
    var sel = (kind === 'org' ? w.fOrgs : w.fPoss) || [];
    var v = document.getElementById('w-msel-val-' + kind);
    if (v) { v.textContent = mselValText(sel, kind); v.className = 'msel-val' + (sel.length ? '' : ' ph'); }
    var c = document.getElementById('w-msel-cnt-' + kind);
    if (c) c.textContent = '已选 ' + sel.length + ' 项';
  }
  function filterInfoHtml(w) {
    var orgs = w.fOrgs || [], poss = w.fPoss || [];
    if (!orgs.length && !poss.length) {
      var has = poolOf(w).length;
      return '<div class="hint">' + (has
        ? '尚未选择任何部门或岗位：对象池中现有 <b>' + has + '</b> 人（' + (w.copyFrom ? '复制自带 / 方式 B 加入' : '方式 B 加入') + '）。<b>勾选部门或岗位后，符合条件的人员会立即进入对象池</b>（取消勾选即自动移出）。'
        : '尚未选择任何部门或岗位：<b>勾选后，符合条件的人员会立即进入下方测评对象池</b>（取消勾选即自动移出）。') + '</div>';
    }
    var ms = matchByFilter(w), pool = poolOf(w);
    var ex = w.poolEx || [];
    var removed = ms.filter(function (u) { return ex.indexOf(u.id) >= 0; }).length;
    var inPool = ms.filter(function (u) { return pool.indexOf(u.id) >= 0; }).length;
    if (!ms.length) return '<div class="hint">当前筛选条件下没有匹配的在职人员。</div>';
    return '<div class="hint">符合条件 <b>' + ms.length + '</b> 人，已自动加入对象池 <b>' + inPool + '</b> 人' +
      (removed ? '（另有 <b>' + removed + '</b> 人被你手动移出，未自动加回）' : '') + '：' +
      ms.slice(0, 14).map(function (u) { return esc(u.name) + '（' + esc(u.org + '·' + u.pos) + '）'; }).join('、') +
      (ms.length > 14 ? ' 等 ' + ms.length + ' 人' : '') + '</div>';
  }
  function kwResHtml(w) {
    var kw = (w.kw || '').trim();
    if (!kw) return '<div class="hint">输入姓名 / 工号 / 部门 / 岗位即可检索并逐个加入对象池，不限人数。</div>';
    var list = matchByKw(w), pool = poolOf(w);
    if (!list.length) return '<div class="empty">无匹配人员（离职人员已自动排除）</div>';
    return '<div class="pick-list">' + list.map(function (u) {
      var inPool = pool.indexOf(u.id) >= 0;
      return '<div class="pick-row"><span class="nm">' + esc(u.name) + '</span>' +
        '<span class="meta">' + esc(u.no) + ' · ' + esc(u.org) + ' · ' + esc(u.pos) + '</span>' +
        '<span style="margin-left:auto">' + (inPool ? tag('已在对象池', 'ok')
          : btn('+ 加入', 'wizAddOne', u.id, 'sm primary')) + '</span></div>';
    }).join('') + '</div>' +
      '<div style="font-size:12.5px;color:#7b8794;margin-top:6px">最多显示 12 条；可继续输入缩小范围，分多次添加任意数量人员。</div>';
  }
  function poolHtml(w) {
    var pool = poolOf(w);
    if (!pool.length) return '<div class="empty">对象池为空：请在上方<b>方式 A</b>勾选部门 / 岗位（符合条件者自动入池），或用<b>方式 B</b>模糊检索逐个加入。两者结果取并集。</div>';
    return '<div class="pool-box">' + pool.map(function (uid) {
      var u = A.user(uid);
      return '<span class="pool-chip" title="' + esc(u.no + ' · ' + u.org + ' · ' + u.pos) + '">' + esc(u.name) +
        '<a data-act="wizDelOne" data-arg="' + uid + '" title="移出对象池">✕</a></span>';
    }).join('') + '</div>';
  }
  function poolStatHtml(w) {
    var pool = poolOf(w);
    var byOrg = {}, byLv = {};
    pool.forEach(function (uid) {
      var u = A.user(uid);
      var o = u.org.replace(/[一二三四五六]班$/, '');
      byOrg[o] = (byOrg[o] || 0) + 1; byLv[u.level] = (byLv[u.level] || 0) + 1;
    });
    var orgTxt = Object.keys(byOrg).map(function (k) { return k + ' ' + byOrg[k] + ' 人'; }).join(' ｜ ') || '—';
    var lvTxt = Object.keys(byLv).map(function (k) { return k + ' ' + byLv[k] + ' 人'; }).join(' ｜ ') || '—';
    return '<div class="grid g3" style="margin-bottom:10px">' +
      A.stat(pool.length, '测评对象（对象池）', pool.length ? '发布后按此名单推送待办' : '尚未添加') +
      A.stat(Object.keys(byLv).length, '覆盖职级', lvTxt) +
      A.stat(Object.keys(byOrg).length, '覆盖部门', orgTxt) + '</div>';
  }

  /* ---------- 评价规则（项目级，可编辑） ---------- */
  var RULE_KEYS = [
    { k: 'up', n: '上级评价人', d: '被评价者的直接上级，系统自动带出；<b>默认 1 人，HR 可按项目调整</b>' },
    { k: 'peer', n: '平级评价人', d: '同层级同事' },
    { k: 'down', n: '下属评价人', d: '被评价者的直接下属' }
  ];
  function defaultRule() {
    var r = DB.PROJECT.rule;
    /* 上级评价人默认为 1 人（被评价者的直接上级），HR 可在向导中调整 */
    return { up: (r.up == null ? 1 : r.up), peer: r.peer, down: r.down, self: r.self, max: r.max, minSample: r.minSample, allowExempt: true };
  }
  function ruleText(r) {
    r = r || DB.PROJECT.rule;
    return '上级 ' + r.up + ' + 自评 ' + (r.self || 1) + ' + 平级 ≥' + r.peer + ' + 下属 ≥' + r.down + '（评价人总数 ≤' + r.max + '）';
  }
  function ruleInputsHtml(r) {
    r = r || defaultRule();
    return '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>评价人组</th><th>说明</th><th class="num">最少人数</th></tr></thead><tbody>' +
      RULE_KEYS.map(function (x) {
        return '<tr><td class="nw"><b>' + x.n + '</b></td><td>' + x.d + '</td>' +
          '<td class="num"><input type="number" min="' + (x.k === 'up' ? 1 : 0) + '" max="10" step="1" class="sc-in wiz-r" data-key="' + x.k +
          '" data-input="wizRule" value="' + (r[x.k] || 0) + '" style="width:86px;padding:4px 8px;text-align:right"></td></tr>';
      }).join('') +
      '<tr><td class="nw"><b>评价人总数上限</b></td><td>上级 + 平级 + 下属 + 自评 合计不超过该人数</td>' +
      '<td class="num"><input type="number" min="1" max="30" step="1" class="sc-in wiz-r" data-key="max" data-input="wizRule" value="' +
      (r.max || 12) + '" style="width:86px;padding:4px 8px;text-align:right"></td></tr>' +
      '</tbody></table></div>' +
      '<div class="form-row" style="margin-top:10px"><label>规则豁免</label><div class="ctl">' +
      '<label class="inline"><input type="checkbox" id="w-exempt" ' + (r.allowExempt === false ? '' : 'checked') +
      '> 允许在人数确实不足时提交<b>规则豁免申请</b>，由 HR 审核通过后仍可开展测评</label></div></div>' +
      '<div style="display:flex;align-items:center;gap:10px;margin-top:6px;flex-wrap:wrap">' +
      '<span style="font-size:13px;color:#52606d">当前规则：<b id="w-rule-txt" style="color:#1f4e79">' + esc(ruleText(r)) + '</b></span>' +
      '<span style="margin-left:auto">' + btn('恢复默认规则', 'wizRuleReset', null, 'sm') + '</span></div>';
  }
  function readRule(w) {
    var r = JSON.parse(JSON.stringify(w.rule || defaultRule()));
    var els = document.querySelectorAll('.wiz-r');
    for (var i = 0; i < els.length; i++) {
      var k = els[i].getAttribute('data-key');
      var v = Math.max(0, Math.min(30, Math.round(+els[i].value || 0)));
      r[k] = k === 'max' ? Math.max(1, v) : Math.min(10, v);
    }
    var ex = document.getElementById('w-exempt');
    if (ex) r.allowExempt = ex.checked;
    return r;
  }
  function ruleProblem(r) {
    if (r.up < 1) return '上级评价人至少 1 人（被评价者的直接上级）';
    if (r.max < r.up + r.peer + r.down + 1) return '评价人总数上限（' + r.max + '）不能小于各组最少人数之和（' + (r.up + r.peer + r.down + 1) + '）';
    return '';
  }

  /* ---------- 异常问卷判定规则（项目级；新建项目时可配置，测评管理员可随时调整） ----------
     straight 直线作答：同一分值占比 ≥ pct%（默认 95）
     fast     作答过快：作答时长 < 题目量 × secPerQ 秒（默认 3）
     open     开放题无效：开放题为空白或无意义字符 */
  /* 注意：defaultAnomalyRule 会在模块顶部的项目初始化中被调用，不能依赖后置的 var 赋值 */
  function defaultAnomalyRule() {
    return { straight: { on: true, pct: 95 }, fast: { on: true, secPerQ: 3 }, open: { on: true } };
  }
  function normAnomalyRule(r) {
    var d = defaultAnomalyRule();
    if (!r) return d;
    if (r.straight) { d.straight.on = r.straight.on !== false; if (r.straight.pct != null) d.straight.pct = r.straight.pct; }
    if (r.fast) { d.fast.on = r.fast.on !== false; if (r.fast.secPerQ != null) d.fast.secPerQ = r.fast.secPerQ; }
    if (r.open) d.open.on = r.open.on !== false;
    return d;
  }
  function anomalyRuleOf(pid) { return normAnomalyRule(projOf(pid || DB.PROJECT.id).anomalyRule); }
  function qCount() { return DB.QBANK.length + DB.OPEN_Q.length; }
  function fastLimitText(r) {
    var sec = qCount() * (r.fast.secPerQ || 0), m = Math.floor(sec / 60), x = sec % 60;
    return m ? (m + ' 分' + (x ? ' ' + x + ' 秒' : '')) : (sec + ' 秒');
  }
  function anomalyRuleText(r) {
    r = normAnomalyRule(r);
    return [
      r.straight.on ? '直线作答（同一分值占比 ≥' + r.straight.pct + '%）' : '直线作答（已关闭）',
      r.fast.on ? '作答过快（时长 < 题目量×' + r.fast.secPerQ + ' 秒，当前 ' + qCount() + ' 题 → ' + fastLimitText(r) + '）' : '作答过快（已关闭）',
      r.open.on ? '开放题无效' : '开放题无效（已关闭）'
    ].join(' ｜ ');
  }
  function anomalyRuleInputsHtml(rule, prefix) {
    var r = normAnomalyRule(rule);
    var rows = [
      { k: 'straight', n: '直线作答', d: '整份答卷中<b>同一分值</b>的题目占比过高，视为未认真辨别',
        ctl: '同一分值占比 ≥ <input type="number" min="50" max="100" step="1" class="sc-in ' + prefix + '-ar" data-key="straight.pct" data-input="anomalyRuleInput" data-arg="' + prefix + '" value="' + r.straight.pct + '" style="width:80px;padding:4px 8px;text-align:right"> %' },
      { k: 'fast', n: '作答过快', d: '作答时长明显短于正常阅读与思考所需时间',
        ctl: '作答时长 < 题目量 × <input type="number" min="1" max="60" step="1" class="sc-in ' + prefix + '-ar" data-key="fast.secPerQ" data-input="anomalyRuleInput" data-arg="' + prefix + '" value="' + r.fast.secPerQ + '" style="width:80px;padding:4px 8px;text-align:right"> 秒' },
      { k: 'open', n: '开放题无效', d: '开放题为空白，或仅包含无意义字符',
        ctl: '开放题为空白或无意义字符（无阈值）' }
    ];
    return '<div class="tbl-wrap"><table class="tbl"><thead><tr><th style="width:64px">启用</th><th>异常类型</th><th>判定条件（阈值可调整）</th><th>说明</th></tr></thead><tbody>' +
      rows.map(function (x) {
        return '<tr><td><input type="checkbox" class="' + prefix + '-ar-on" data-key="' + x.k + '" data-change="anomalyRuleOn" data-arg="' + prefix + '|' + x.k + '"' +
          (r[x.k].on ? ' checked' : '') + '></td>' +
          '<td class="nw"><b>' + x.n + '</b></td><td>' + x.ctl + '</td>' +
          '<td style="font-size:12.5px;color:#7b8794">' + x.d + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div style="display:flex;align-items:center;gap:10px;margin-top:10px;flex-wrap:wrap">' +
      '<span style="font-size:13px;color:#52606d">当前判定规则：<b id="' + prefix + '-ar-txt" style="color:#1f4e79">' + esc(anomalyRuleText(r)) + '</b></span>' +
      '<span style="margin-left:auto">' + btn('恢复默认判定规则', 'anomalyRuleReset', prefix, 'sm') + '</span></div>' +
      '<div class="hint" style="margin-top:6px">题量按当前题本计算：' + DB.QBANK.length + ' 道量表题 + ' + DB.OPEN_Q.length + ' 道开放题 = <b>' + qCount() + '</b> 题；' +
      '「作答过快」阈值 = ' + qCount() + ' 题 × ' + r.fast.secPerQ + ' 秒 = <b>' + fastLimitText(r) + '</b>。取消勾选某条规则后，系统不再按该条识别与推送异常答卷。</div>';
  }
  function readAnomalyRule(prefix) {
    var r = defaultAnomalyRule();
    var els = document.querySelectorAll('.' + prefix + '-ar');
    for (var i = 0; i < els.length; i++) {
      var k = els[i].getAttribute('data-key');
      /* 不在此处夹紧：越界值交由 anomalyRuleProblem 校验并给出明确提示 */
      var v = Math.max(0, Math.round(+els[i].value || 0));
      if (k === 'straight.pct') r.straight.pct = v;
      if (k === 'fast.secPerQ') r.fast.secPerQ = v;
    }
    var ons = document.querySelectorAll('.' + prefix + '-ar-on');
    for (var j = 0; j < ons.length; j++) r[ons[j].getAttribute('data-key')].on = ons[j].checked;
    return r;
  }
  function anomalyRuleProblem(r) {
    if (r.straight.on && (r.straight.pct < 50 || r.straight.pct > 100)) return '「直线作答」阈值需在 50% ~ 100% 之间';
    if (r.fast.on && (r.fast.secPerQ < 1 || r.fast.secPerQ > 60)) return '「作答过快」阈值需在 1 ~ 60 秒/题 之间';
    if (!r.straight.on && !r.fast.on && !r.open.on) return '至少需启用一条异常问卷判定规则';
    return '';
  }
  function syncAnomalyRuleText(prefix) {
    var box = document.getElementById(prefix + '-ar-txt');
    if (!box) return;
    var r = readAnomalyRule(prefix);
    box.textContent = anomalyRuleText(r);
    var bad = anomalyRuleProblem(r);
    box.style.color = bad ? '#c0392b' : '#1f4e79';
  }
  A.on('anomalyRuleInput', function (prefix) { syncAnomalyRuleText(prefix); });
  A.on('anomalyRuleOn', function (arg) { syncAnomalyRuleText(String(arg || '').split('|')[0]); });
  A.on('anomalyRuleReset', function (prefix) {
    if (prefix === 'wiz') {
      S.wiz.anomalyRule = defaultAnomalyRule();
      renderWiz();
      A.toast('已恢复默认判定规则', 'ok');
      return;
    }
    var pid = S.anomPid || DB.PROJECT.id;
    projOf(pid).anomalyRule = defaultAnomalyRule();
    A.closeModal();
    anomalyRuleModal(pid);
  });
  /* 异常答卷页：调整判定规则弹窗 */
  function anomalyRuleModal(pid) {
    var pr = projOf(pid);
    A.modal('异常问卷判定规则 · ' + esc(pr.name),
      A.alert('info', '测评管理员可随时调整：<b>勾选 / 取消勾选</b>某条规则，或<b>修改阈值数值</b>。保存后系统按新规则识别异常答卷并推送 HR 审核。') +
      anomalyRuleInputsHtml(pr.anomalyRule, 'ar'),
      btn('取消', 'closeModal') + btn('保存判定规则', 'saveAnomalyRule', pid, 'primary'), 'wide');
  }
  A.on('openAnomalyRule', function (pid) { anomalyRuleModal(pid || S.anomPid || DB.PROJECT.id); });
  A.on('saveAnomalyRule', function (pid) {
    var r = readAnomalyRule('ar');
    var bad = anomalyRuleProblem(r);
    if (bad) { A.toast(bad, 'err'); return; }
    var pr = projOf(pid);
    pr.anomalyRule = r;
    if (pr.id === DB.PROJECT.id) DB.PROJECT.anomalyRule = r;
    A.logAudit('调整异常问卷判定规则', pr.name + ' · ' + anomalyRuleText(r), true);
    A.closeModal();
    A.toast('异常问卷判定规则已保存', 'ok');
    A.render();
  });

  /* 计分规则说明（原「计分与异常答卷 → 计分规则」，现随项目配置） */
  function scoreRuleKv(w) {
    w = w || DB.PROJECT.scoreRule;
    return A.kv([
      ['量表', '5 分制行为符合度；全部题目必答，题本不设"无法评价"'],
      ['题本口径', '自评与他评使用完全相同的题本，不做人称称谓区分'],
      ['分组均分', '各评价人组内取<b>算术平均</b> —— <b>上级组一般仅 1 人，其「均分」即该上级本人的评分</b>；' +
        '平级组与下属组通常有多位评价人，取组内算术平均'],
      ['总分（加权）', '<b>某个能力项的总分 = ' + ruleFormulaFull(w) + '</b>；' +
        '某评价人组没有有效数值（样本不足 / 不适用）时不参与加权，权重按其余有效组重新归一。<br>' +
        '<span style="color:#7b8794">以上为默认权重分配；测评管理员在「项目总览 → 计分规则」中调整权重后，' +
        '该公式与系统各处的总分计算同步按新权重生效。</span>'],
      ['唯一展示口径', '<b>总分（加权）是本系统 360 评估结果的唯一展示口径</b> —— 人才九宫格、对比分析、历史数据对比、团队均值等均按总分（加权）展示；' +
        '他评均分与自评仅作为报告明细中的分项 / 中间量呈现，不作为独立的展示或对比口径'],
      ['他评均分（中间量）', '（上级均分 + 平级均分 + 下级均分）÷ 3，三组均分的算术平均；某组无有效数值时不参与平均；自评单独呈现，不计入他评均分。' +
        '仅用于报告明细与差异标记，<b>不作为展示口径</b>'],
      ['最小样本量', '平级/下属组有效答卷 ≥' + DB.PROJECT.rule.minSample + ' 份；上级组 ≥1 份（通常仅 1 人）。仅约束<b>评价人组</b>，团队/群体均值另按 3 人门槛'],
      ['差异标记', '自评 − 他评均分 ≥ +0.5 标记"盲区"；≤ −0.5 标记"被低估"'],
      ['群体参照', '同层级（岗位）常模，来源于本企业历史测评数据']
    ]);
  }
  function weightInputs(w, prefix) {
    return '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>评价人组</th><th>说明</th><th class="num">权重（%）</th></tr></thead><tbody>' +
      W_KEYS.map(function (x) {
        return '<tr><td class="nw"><b>' + esc(x.n) + '</b></td><td>' + esc(x.d) + '</td>' +
          '<td class="num"><input type="number" min="0" max="100" step="1" class="sc-in ' + prefix + '-w" data-key="' + x.k +
          '" data-input="weightInput" value="' + (w[x.k] || 0) + '" style="width:86px;padding:4px 8px;text-align:right"></td></tr>';
      }).join('') +
      '</tbody></table></div>' +
      '<div style="display:flex;align-items:center;gap:10px;margin-top:10px">' +
      '<span style="font-size:13px;color:#52606d">四项权重合计须等于 <b>100%</b>　当前合计：</span>' +
      '<b id="' + prefix + '-sum" style="font-size:15px;color:#1f4e79">' + ruleSum(w) + '%</b>' +
      '<span style="margin-left:auto">' + btn('恢复默认权重（30 / 25 / 20 / 25）', 'resetWeight', prefix, 'sm') + '</span></div>';
  }
  function readWeights(prefix) {
    var w = {};
    var els = document.querySelectorAll('.' + prefix + '-w');
    for (var i = 0; i < els.length; i++) {
      w[els[i].getAttribute('data-key')] = Math.max(0, Math.min(100, Math.round(+els[i].value || 0)));
    }
    return w;
  }
  A.on('resetWeight', function (prefix) {
    var d = { up: 30, self: 25, peer: 20, down: 25 };
    var els = document.querySelectorAll('.' + prefix + '-w');
    for (var i = 0; i < els.length; i++) els[i].value = d[els[i].getAttribute('data-key')];
    var sum = document.getElementById(prefix + '-sum');
    if (sum) { sum.textContent = '100%'; sum.style.color = '#2e8b57'; }
    var fm = document.getElementById(prefix + '-formula');
    if (fm) fm.innerHTML = '<b>某个能力项的总分</b> = ' + esc(ruleFormulaFull(d));
  });
  A.on('weightInput', function (v, el) {
    var prefix = el.className.replace(/^.*\b(wiz|sr)-w\b.*$/, '$1');
    var w = readWeights(prefix);
    var sum = document.getElementById(prefix + '-sum');
    if (sum) {
      sum.textContent = ruleSum(w) + '%';
      sum.style.color = ruleSum(w) === 100 ? '#2e8b57' : '#c0392b';
    }
    /* 公式随权重实时变化 */
    var fm = document.getElementById(prefix + '-formula');
    if (fm) fm.innerHTML = '<b>某个能力项的总分</b> = ' + esc(ruleFormulaFull(w));
  });

  function renderWiz() {
    var w = S.wiz;
    var body = A.steps(WIZ, w.step);
    if (w.copyFrom) {
      body += A.alert('info', '<b>已复制项目「' + esc(w.copyFrom.name) + '」的全部设置</b>（' + esc(w.copyFrom.status) + '）：基本信息、对象与题本、评价规则与通知模板、计分规则、异常问卷判定规则、报告与授权、通知渠道。' +
        '<br>· <b>不复制</b>运行数据：项目状态、评价关系、答卷、计分结果、报告、进度与回收率<br>' +
        '· 副本是<b>全新项目</b>：保存草稿或发布都会生成新项目，<b>不会覆盖原项目</b>；请按需调整后发布');
    }
    if (w.step === 0) {
      body += '<div class="form-row"><label>项目名称</label><div class="ctl"><input type="text" id="w-name" value="' + esc(w.name) + '" placeholder="如：2027年管理者领导力360测评"></div></div>' +
        '<div class="form-row"><label>测评目的</label><div class="ctl"><textarea id="w-purpose">' + esc(w.purpose || '') + '</textarea></div></div>' +
        '<div class="form-row"><label>测评周期</label><div class="ctl"><span class="inline"><input type="date" id="w-start" value="' + esc(w.start) + '"> ~ <input type="date" id="w-end" value="' + esc(w.end) + '"></span>' +
        '<div class="hint" style="margin-top:6px">测评周期决定作答起止时间；发布后系统按「启动邀请 / 截止前 7 天 / 截止前 2 天 / 逾期后每日 09:00」自动提醒。</div></div></div>';
    } else if (w.step === 1) {
      body += A.alert('info', (w.copyFrom
        ? '<b>对象池已按原项目带出 ' + poolOf(w).length + ' 人</b>，可继续增删。「按部门 + 岗位筛选」与「模糊检索」<b>并行、互不依赖</b>，两者选中的人员<b>取并集</b>进入下方测评对象池（同一人自动去重，不会互相覆盖）。'
        : '<b>对象池初始为空</b>，需要你自己添加人员。「按部门 + 岗位筛选」与「模糊检索」<b>并行、互不依赖</b>，可任意先后使用，也可以只用其中一种；两者选中的人员<b>取并集</b>进入下方测评对象池（同一人自动去重，不会互相覆盖）。')) +
        '<div class="grid g2" style="align-items:start">' +
        '<div class="card" style="background:#fafbfc;margin-bottom:0"><h3>方式 A · 按部门 + 岗位筛选<span class="more">勾选即自动入池，无需再点按钮</span></h3>' +
        '<div class="form-row"><label>部门（多选）</label><div class="ctl" id="w-orgs">' + orgChips(w) + '</div></div>' +
        '<div class="form-row"><label>岗位（多选）</label><div class="ctl" id="w-poss">' + posChips(w) + '</div></div>' +
        '<div id="w-filter-info">' + filterInfoHtml(w) + '</div>' +
        '<div class="toolbar" style="margin:10px 0 0">' +
        btn('清空筛选条件', 'wizClearFilter', null) + '</div>' +
        '<div class="hint" style="margin:8px 0 0"><b>勾选后符合条件的人员立即进入下方对象池</b>，取消勾选即自动移出；' +
        '勾选<b>上级单位 → 其下架构自动全选</b>；单独取消某个下级 → 上级显示「部分」，该下级不再计入。' +
        '人员来源：点想数据中台（组织架构 + 人员信息），仅在职人员。</div></div>' +
        '<div class="card" style="margin-bottom:0"><h3>方式 B · 模糊检索添加<span class="more">姓名 / 工号 / 部门 / 岗位</span></h3>' +
        '<div class="form-row"><label>检索</label><div class="ctl">' +
        '<input type="text" id="w-kw" value="' + esc(w.kw || '') + '" placeholder="如：张三 / 10012 / 一工厂 / 主管" data-input="wizKw"></div></div>' +
        '<div id="w-kw-res">' + kwResHtml(w) + '</div>' +
        '<div class="hint" style="margin:8px 0 0">检索到的人可逐个「+ 加入」，与方式 A 的结果<b>累加</b>，不会把已筛出的人删掉。</div></div>' +
        '</div>' +
        '<div class="card" style="margin-top:14px"><h3>测评对象池（方式 A ∪ 方式 B 的合集）<span class="more">共 <b id="w-pool-n">' + poolOf(w).length + '</b> 人 · 点名字右上角 ✕ 移出</span></h3>' +
        '<div id="w-pool">' + poolHtml(w) + '</div>' +
        '<div class="toolbar" style="margin:10px 0 0">' +
        btn('按「适用对象」预设一键加入', 'wizResetPool', null, 'sm') +
        btn('清空对象池', 'wizClearPool', null, 'sm danger') +
        '<div class="sp"></div>' +
        '<span style="font-size:12.5px;color:#7b8794">适用对象预设：' + esc(w.scope) + '（' + scopeMembers(w.scope).length + ' 人）</span></div></div>' +
        '<div class="card" style="margin-top:14px"><h3>选用题本<span class="more">选题本即绑定其背后的能力模型</span></h3>' +
        '<div class="form-row"><label>选用题本</label><div class="ctl"><select id="w-qbank" data-change="wizQbank">' +
        A.qbanks().filter(function (q) { return q.on && (A.model(q.modelId) || {}).on; }).map(function (q) {
          return '<option value="' + esc(q.id) + '"' + (q.id === w.qbankId ? ' selected' : '') + '>' +
            esc(q.name + ' ' + q.ver) + '（' + q.qbank.length + ' 题 + ' + q.openQ.length + ' 开放题）</option>';
        }).join('') + '</select>' +
        '<div style="font-size:12.5px;color:#7b8794;margin-top:4px">仅列出<b>已启用</b>的题本；已停用的题本不可用于新项目</div></div></div>' +
        '<div id="w-qbank-model">' + qbankModelHtml(w) + '</div>' +
        A.alert('warn', '题本内容由咨询顾问交付并导入，系统仅做承载与配置。<b>已发布的题本不可直接修改</b>，如需调整请复制为新版本。') +
        A.alert('info', '<b>题本口径：</b>自评与他评使用<b>完全相同</b>的题本，题干统一为行为描述，不做人称称谓区分；全部题目必答，<b>不设"无法评价"</b>项。') + '</div>';
    } else if (w.step === 2) {
      body += '<div class="card" style="background:#fafbfc"><h3>评价规则<span class="more">HR 可按需调整；默认 上级 1 + 自评 1 + 平级 ≥3 + 下属 ≥3</span></h3>' +
        ruleInputsHtml(w.rule) +
        '<div style="font-size:13px;color:#52606d;line-height:1.8;margin-top:10px">' +
        '· <b>上级评价人默认为 1 人</b>（被评价者的直接上级，系统自动带出、不可移除），HR 可按项目需要调整为多人<br>' +
        '· 自评由系统自动生成，不占用上级/平级/下属名额<br>' +
        '· 上级指定评价人时系统实时校验；<b>达标后提交即生效</b><br>' +
        '· 若人员结构确实无法满足（如班组长无直接下属），上级可提交<b>规则豁免申请</b>，系统推送至HR审核；<b>HR审核通过后依然可以进行360测评</b><br>' +
        '· <b>HR 不代指定评价人</b>，评价人必须由受测者上级指定</div></div>' +
        '<div class="card"><h3>默认通知模板<span class="more"><span style="color:#7b8794">系统已带出缺省内容，HR 可按需编辑</span></span></h3>' +
        w.tpls.map(function (t, i) {
          return '<div style="border:1px solid #e1e7ee;border-radius:6px;padding:10px 12px;margin-bottom:10px">' +
            '<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><b>' + esc(t.name) + '</b>' + tag(t.code, 'gray') +
            '<span style="margin-left:auto">' + btn('编辑', 'wizEditTpl', i, 'sm') + '</span></div>' +
            '<div style="font-size:13px"><b>标题：</b>' + esc(t.title) + '</div>' +
            '<pre class="code" style="margin:6px 0 0">' + esc(t.body) + '</pre></div>';
        }).join('') +
        A.alert('info', '模板默认包含<b>邀请参与</b>与<b>感谢参与</b>的措辞。可用变量：{{评价人}} {{被评价者}} {{部门}} {{岗位}} {{项目名称}} {{截止日期}} {{作答链接}} {{未答题目数}} {{上级姓名}} {{下属姓名}} {{指定链接}} {{报告链接}}') + '</div>';
    } else if (w.step === 3) {
      body += '<div class="card"><h3>计分规则 · 总分权重<span class="more"><span style="color:#7b8794">发起项目时自定义，测评管理员可随时调整</span></span></h3>' +
        '<div id="wiz-formula" style="font-size:13px;color:#52606d;margin-bottom:10px"><b>某个能力项的总分</b> = ' + esc(ruleFormulaFull(w.scoreRule)) + '</div>' +
        weightInputs(w.scoreRule, 'wiz') +
        A.alert('info', '· 默认权重：上级 30% ｜ 自评 25% ｜ 平级评价 20% ｜ 下属 25%，四项合计 100%；' +
          '<b>调整权重后，上方总分公式与全系统各处的总分计算同步变化</b><br>' +
          '· <b>上级组一般只有 1 位评价人，其「均分」就是该上级的评分</b>；平级组与下属组通常有多位评价人，取组内算术平均<br>' +
          '· <b>总分（加权）是 360 评估结果的唯一展示口径</b>，他评均分 / 自评仅作报告明细的分项与中间量<br>' +
          '· <b>调整权重保存后立即生效</b>：总分公式、系统各处的总分（加权）展示与九宫格落位均按新权重重新计算') + '</div>' +
        '<div class="card"><h3>计分口径说明</h3>' + scoreRuleKv(w.scoreRule) + '</div>';
    } else if (w.step === 4) {
      body += '<div class="card"><h3>异常问卷判定规则<span class="more"><span style="color:#7b8794">系统按此规则自动识别异常答卷并推送 HR 审核；测评管理员可随时调整</span></span></h3>' +
        anomalyRuleInputsHtml(w.anomalyRule, 'wiz') +
        A.alert('info', '<div>· <b>直线作答</b>：整份答卷中同一分值的题目占比 ≥ <b>95%</b>（默认），视为未认真辨别<br>' +
          '· <b>作答过快</b>：作答时长 < <b>题目量 × 3 秒</b>（默认），视为未认真阅读与思考<br>' +
          '· <b>开放题无效</b>：开放题为空白，或仅包含无意义字符<br>' +
          '· 以上为<b>默认规则</b>；测评管理员可<b>勾选 / 取消勾选</b>任意一条，或<b>修改阈值数值</b>，保存后系统按新规则识别<br>' +
          '· <b>异常答卷不会自动剔除</b>：系统识别后推送提醒给 HR，由 HR 逐条处理，可<b>判定有效</b>、<b>退回重答</b>或<b>删除</b>；处理后状态即变为「已处理」</div>') + '</div>';
    } else if (w.step === 5) {
      var auth = A.normAuth(w.auth);
      body += '<div class="card"><h3>匿名策略<span class="more">决定「谁能看到评价人是谁」</span></h3>' +
        A.alert('info', '<b>一句话解释：</b>匿名策略管的是<b>评价人的身份要不要保密</b>。<br>' +
        '· <b>完全匿名</b>：被评价者只看到"上级组 / 平级组 / 下属组"的平均分，<b>看不到具体是谁打的分</b>——评价人因此敢如实打分。<br>' +
        '· <b>最小样本量</b>：某组有效答卷少于这个数时，报告<b>不展示该组分数</b>。设为 1 表示<b>只要有 1 份有效答卷就展示</b>（不做额外保护）；调高则可降低"猜出是谁打的分"的风险。<br>' +
        '· <b>上级是否实名</b>：上级通常只有 1 人，匿名意义有限，可选择让被评价者看到上级姓名。') +
        '<div class="form-row"><label>评价人身份</label><div class="ctl"><select id="w-anon">' +
        [['full', '完全匿名（推荐）'], ['upReal', '仅上级实名，平级/下属匿名'], ['real', '全部实名（不推荐，评价人会有顾虑）']].map(function (x) {
          return '<option value="' + x[0] + '"' + ((w.anonMode || 'full') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
        }).join('') + '</select></div></div>' +
        '<div class="form-row"><label>最小样本量</label><div class="ctl"><span class="inline"><input type="number" id="w-min" min="1" max="10" value="' +
        w.minSample + '" style="width:80px"> 份</span>' +
        '<div class="hint">平级 / 下属组有效答卷少于该份数时，报告不展示该组分数（上级组通常仅 1 人，不受此限制）</div></div></div>' +
        '<div class="form-row"><label>样本不足时</label><div class="ctl"><select id="w-short">' +
        [['hide', '不展示该组分数，标注"样本不足"（推荐）'], ['show', '照常展示（可能被猜出评价人）']].map(function (x) {
          return '<option value="' + x[0] + '"' + ((w.shortMode || 'hide') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
        }).join('') + '</select></div></div></div>' +
        '<div class="card"><h3>报告生成<span class="more">系统自动计分、自动输出报告</span></h3>' +
        /* 生成方式已固定为「系统自动」：#w-autogen 仅作兼容保留（隐藏、恒勾选） */
        '<input type="checkbox" id="w-autogen" style="display:none" checked>' +
        '<div class="form-row"><label>生成方式</label><div class="ctl">' +
        '<div>指定的评价人<b>全部作答完成</b>后，系统<b>自动计分并输出个人报告</b>；' +
        'HR 也可在「报告管理」对个别人手动点<b>「生成报告」</b>（部分受邀评价人催办后仍未完成、但 HR 认为当前人数已足够时使用），同样由系统自动计分并输出报告。</div>' +
        '<div class="hint">报告<b>是否授权、授权给谁</b>不在此处决定，统一在下方「报告授权」中配置。</div></div></div>' +
        '<div class="form-row"><label>报告内容</label><div class="ctl">' +
        ['chart|图表（雷达图 / 柱状图）', 'ai|AI 解读', 'open|开放题原话', 'idp|发展建议与 IDP 入口'].map(function (x) {
          var p2 = x.split('|'), k = p2[0];
          var on = !w.reportParts || w.reportParts.indexOf(k) >= 0;
          return '<label class="inline" style="margin-right:14px"><input type="checkbox" class="w-part" data-key="' + k + '" ' +
            (on ? 'checked' : '') + ' data-change="wizPart" data-arg="' + k + '"> ' + p2[1] + '</label>';
        }).join('') + '</div></div></div>' +
        '<div class="card"><h3>报告授权<span class="more">授权对象与授权方式均可灵活配置</span></h3>' +
        /* 「HR 审核」与下方「授权方式」功能重复（手动授权＝需 HR 审核并点击授权），此处只保留授权方式；
           隐藏的 #w-audit 仅作兼容：其值由授权方式推导（手动授权 → 需 HR 审核） */
        '<input type="checkbox" id="w-audit" style="display:none" ' + (auth.mode === 'manual' ? 'checked' : '') + '>' +
        /* 授权对象 */
        '<div class="form-row"><label>授权对象</label><div class="ctl">' +
        '<div style="margin-bottom:8px"><label class="inline" style="font-weight:normal">' +
        '<input type="checkbox" id="w-auth-self" ' + (auth.self ? 'checked' : '') + '> <b>① 被评价者本人</b></label></div>' +
        '<div style="margin-bottom:8px"><b>② 被评价者的上级</b>　<span style="font-size:12.5px;color:#7b8794">可勾选任意层级（不勾选＝不授权上级）；勾选的若干层在授权时<b>一次性全部授权</b>，无需逐层单独操作</span>' +
        '<div style="margin-top:6px">' + authUpHtml('w', auth) + '</div></div>' +
        '<div><b>③ 指定人员</b>（如 CHO、CEO、HRBP）　<span style="font-size:12.5px;color:#7b8794">与本人 / 上级互不排斥，可叠加；通过组织架构或模糊搜索检索</span>' +
        '<div style="margin-top:6px">' + authExtraHtml('w', auth.extra) + '</div></div>' +
        '</div></div>' +
        /* 授权方式 */
        '<div class="form-row"><label>授权方式</label><div class="ctl">' +
        '<label class="inline" style="display:block;margin-bottom:6px"><input type="radio" name="w-auth-mode" value="manual"' + (auth.mode === 'manual' ? ' checked' : '') + '> ' +
        '<b>手动授权</b>：报告生成后由 HR 在「报告管理」逐人 / 批量点击「授权」</label>' +
        '<label class="inline" style="display:block;margin-bottom:6px"><input type="radio" name="w-auth-mode" value="auto"' + (auth.mode === 'auto' ? ' checked' : '') + '> ' +
        '<b>按时间节点自动授权</b>：到达设定时间后，系统自动把已生成的报告授权给上述对象' +
        '<input type="datetime-local" id="w-auth-at" value="' + esc(auth.autoAt) + '" style="margin-left:8px;width:210px"></label>' +
        '<div class="hint">留空时间表示「报告生成后立即自动授权」。自动授权同样受「取消自动授权」约束：HR 可在「报告管理」对个别人取消。</div></div></div>' +
        '<div class="form-row"><label>报告自动授权</label><div class="ctl">' +
        '<label class="inline"><input type="checkbox" id="w-send-self" ' + (w.autoSendSelf ? 'checked' : '') + '> 生成后自动授权<b>被评价者本人</b>查看、下载</label><br>' +
        '<label class="inline"><input type="checkbox" id="w-send-up" ' + (w.autoSendUp ? 'checked' : '') + '> 生成后自动授权<b>被评价者上级</b>查看、下载</label>' +
        '<div class="hint">默认<b>不勾选</b>：系统不会自动授权，必须由 HR 手动点击「授权」。勾选后等同于「报告生成后立即自动授权」。' +
        '获得授权的对象<b>默认同时可查看、可下载完整报告</b>；报告何时开放由上方<b>授权方式</b>决定。</div></div></div>' +
        A.alert('info', '<b>本次授权配置：</b>' + esc(authSummary(auth)) + '<br>' +
        '报告授权设置在本步完成；项目运行中可随时在「项目总览 → 报告授权设置」中调整，也可在「报告管理」对<b>单份报告</b>单独设置授权对象与方式。') +
        A.alert('warn', '⚠ <b>匿名性必须做在数据层</b>：答卷的评价人字段与答题明细应分离存储；样本不足时在<b>数据查询层</b>就不返回分数，而非前端隐藏。');
    } else {
      body += '<div class="form-row"><label>通知渠道</label><div class="ctl">' +
        ['OA', '邮件'].map(function (c) {
          return '<label class="inline" style="margin-right:14px"><input type="checkbox" ' + (w.channels.indexOf(c) >= 0 ? 'checked' : '') + ' data-change="wizChannel" data-arg="' + c + '"> ' + c + '</label>';
        }).join('') + '</div></div>' +
        '<div class="form-row"><label>自动提醒</label><div class="ctl">启动邀请、每日 09:00 指定评价人提醒、截止前 7 天 / 2 天、逾期后每日 09:00</div></div>' +
        A.kv([
          ['项目名称', esc(w.name || '（未填写）')],
          ['测评周期', esc(w.start + ' ~ ' + w.end)],
          ['测评对象', '<b>' + poolOf(w).length + ' 人</b>（对象池）　' + poolOf(w).slice(0, 10).map(function (id) { return esc(A.uname(id)); }).join('、') + (poolOf(w).length > 10 ? ' 等' : '')],
          ['题本', esc(w.qbank) + '　→　绑定能力模型 <b>' + esc(A.modelLabel(w.modelId)) + '</b>'],
          ['评价规则', ruleText(w.rule) + (w.rule && w.rule.allowExempt === false ? '　｜不允许豁免' : '　｜允许豁免申请')],
          ['计分规则', '某个能力项的总分 = ' + ruleFormulaFull(w.scoreRule)],
          ['异常问卷判定规则', anomalyRuleText(w.anomalyRule)],
          ['匿名策略', anonLabel(w) + '，最小样本量 ' + w.minSample],
          ['报告生成', '指定的评价人全部作答完成（或 HR 手动点「生成报告」）后，系统<b>自动计分并输出个人报告</b>'],
          ['报告授权', esc(authSummary(w.auth)) + '　｜　报告开放：' + esc(A.authOpenText(w.auth)) + '　｜　获得授权即可查看、可下载完整报告'],
          ['通知模板', w.tpls.length + ' 个默认模板（已可编辑）']
        ]) +
        A.alert('ok', '发布后将向全部被评价者的<b>直接上级</b>推送「指定评价人」待办与「评价该下属」任务，并启动自动提醒策略。') +
        A.alert('info', '若暂不发布，可点击下方<b>「保存草稿」</b>：仅保存项目配置，<b>不会</b>触发指定评价人、邀请参与测评等任何任务。');
    }
    var footer = btn('取消', 'closeModal') +
      (w.step > 0 ? btn('上一步', 'wizPrev') : '') +
      btn('保存草稿', 'wizDraft') +
      (w.step < WIZ.length - 1 ? btn('下一步', 'wizNext', null, 'primary') : btn('保存并发布', 'wizDone', null, 'primary'));
    A.modal(w.copyFrom ? '复制测评项目 · 源自「' + esc(w.copyFrom.name) + '」' : '新建测评项目', body, footer, 'xwide');
    applyInd();
  }
  /* 选题本 → 同步绑定其背后的能力模型（唯一绑定入口，不允许只改模型不改题本） */
  function syncQbank(w, qbankId) {
    if (!qbankId) return;
    var q = A.qbank(qbankId);
    if (!q) return;
    w.qbankId = q.id;
    w.qbank = q.name + ' ' + q.ver;
    w.modelId = q.modelId;
  }
  function collectWiz() {
    var w = S.wiz, g = function (id) { var el = document.getElementById(id); return el ? el.value : null; };
    if (w.step === 0) { w.name = g('w-name'); w.purpose = g('w-purpose'); w.start = g('w-start') || w.start; w.end = g('w-end') || w.end; }
    if (w.step === 1) { syncQbank(w, g('w-qbank')); w.subjects = poolOf(w).length; }
    if (w.step === 2) { w.rule = readRule(w); }
    if (w.step === 3) { w.scoreRule = readWeights('wiz'); }
    if (w.step === 4) { w.anomalyRule = readAnomalyRule('wiz'); }
    if (w.step === 5) {
      w.anonMode = g('w-anon') || w.anonMode || 'full';
      w.anon = w.anonMode !== 'real';
      w.shortMode = g('w-short') || w.shortMode || 'hide';
      w.minSample = Math.max(1, Math.min(10, Math.round(+g('w-min') || w.minSample)));
      w.autoGen = true;   /* 生成方式固定为系统自动计分 + 自动输出报告 */
      /* HR 审核由授权方式推导：手动授权 = 需 HR 审核并点击授权；自动授权 = 无需 HR 逐份审核 */
      w.autoSendSelf = document.getElementById('w-send-self').checked;
      w.autoSendUp = document.getElementById('w-send-up').checked;
      /* 「上级可见内容」「报告开放时间」已并入权限口径 / 授权方式：获得授权即完整报告，开放时间＝授权方式的时间节点 */
      w.upFull = true;
      w.auth = readAuth('w', w.auth);
      w.reportAudit = w.auth.mode === 'manual';
      w.reportOpen = w.auth.autoAt ? w.auth.autoAt.slice(0, 10) : (w.reportOpen || DB.PROJECT.reportOpen);
    }
  }
  /* ---------- 第 2 步：对象池动作（局部刷新，避免输入框失焦） ---------- */
  function refreshFilter() {
    var w = S.wiz;
    var a = document.getElementById('w-filter-info'); if (a) a.innerHTML = filterInfoHtml(w);
  }
  function refreshPool() {
    var w = S.wiz;
    w.subjects = poolOf(w).length;
    var a = document.getElementById('w-pool'); if (a) a.innerHTML = poolHtml(w);
    var c = document.getElementById('w-pool-n'); if (c) c.textContent = poolOf(w).length;
    var d = document.getElementById('w-kw-res'); if (d) d.innerHTML = kwResHtml(w);
    refreshFilter();
  }
  function redrawMsel(kind) {
    var w = S.wiz;
    var box = document.getElementById(kind === 'org' ? 'w-orgs' : 'w-poss');
    if (box) box.innerHTML = kind === 'org' ? orgChips(w) : posChips(w);
    applyInd();
  }
  /* 只重绘面板内的列表（保留搜索框与其焦点），用于级联勾选后刷新三态 */
  function redrawMselList(kind) {
    var w = S.wiz;
    var box = document.getElementById('w-msel-list-' + kind);
    if (box) box.innerHTML = mselListHtml(w, kind, kind === 'org' ? WIZ_ORGS : WIZ_POS, (kind === 'org' ? w.fOrgs : w.fPoss) || []);
    applyInd();
  }
  /* 部门级联：勾选上级 → 其下架构全选；取消某个下级 → 上级半选且该下级不再计入
     勾选 / 取消后对象池实时同步：符合条件者立即入池，不再需要额外点「加入」 */
  A.on('wizFOrg', function (o, el) {
    var w = S.wiz; if (!w.fOrgs) w.fOrgs = [];
    if (!w.fOrgsOff) w.fOrgsOff = [];
    var self = orgWithChildren(o);              /* 自身 + 全部下级 */
    if (el.checked) {
      if (w.fOrgs.indexOf(o) < 0) w.fOrgs.push(o);
      /* 重新勾选上级时，其下级此前被单独取消的记录一并清除 */
      w.fOrgsOff = w.fOrgsOff.filter(function (x) { return self.indexOf(x) < 0; });
    } else {
      w.fOrgs = w.fOrgs.filter(function (x) { return self.indexOf(x) < 0; });
      if (w.fOrgsOff.indexOf(o) < 0) w.fOrgsOff.push(o);
    }
    syncMsel(w, 'org');
    redrawMselList('org');
    syncPool(w);
    refreshPool();
  });
  A.on('wizFPos', function (x, el) {
    var w = S.wiz; if (!w.fPoss) w.fPoss = [];
    var i = w.fPoss.indexOf(x);
    if (el.checked && i < 0) w.fPoss.push(x);
    if (!el.checked && i >= 0) w.fPoss.splice(i, 1);
    syncMsel(w, 'pos');
    syncPool(w);
    refreshPool();
  });
  /* 展开 / 收起下拉面板（同一时间只开一个） */
  A.on('wizMsel', function (kind) {
    var w = S.wiz;
    w.mselOpen = (w.mselOpen === kind) ? '' : kind;
    redrawMsel('org'); redrawMsel('pos');
    if (w.mselOpen) {
      var inp = document.querySelector('.msel-panel .msel-kw');
      if (inp) inp.focus();
    }
  });
  A.on('wizMselDone', function (kind) {
    S.wiz.mselOpen = '';
    redrawMsel('org'); redrawMsel('pos');
  });
  /* 面板内搜索：只重绘列表，保持输入框焦点 */
  A.on('wizMselKw', function (v, el) {
    var w = S.wiz, kind = el.getAttribute('data-kind');
    if (!w.mselKw) w.mselKw = {};
    w.mselKw[kind] = el.value || '';
    redrawMselList(kind);
  });
  A.on('wizMselClear', function (kind) {
    var w = S.wiz;
    if (kind === 'org') { w.fOrgs = []; w.fOrgsOff = []; } else w.fPoss = [];
    redrawMsel(kind);
    syncPool(w);
    refreshPool();
  });
  A.on('wizClearFilter', function () {
    var w = S.wiz;
    w.fOrgs = []; w.fOrgsOff = []; w.fPoss = [];
    w.mselOpen = '';
    redrawMsel('org'); redrawMsel('pos');
    syncPool(w);
    refreshPool();
    A.toast('已清空筛选条件，方式 A 命中的人员已移出对象池', 'ok');
  });
  /* 兼容旧入口：对象池已随勾选实时同步，这里只做一次重算 */
  A.on('wizAddByFilter', function () {
    var w = S.wiz;
    var pool = syncPool(w);
    refreshPool();
    A.toast(pool.length ? '已按当前筛选条件同步，对象池共 ' + pool.length + ' 人' : '当前筛选条件下没有可加入的人员', pool.length ? 'ok' : 'warn');
  });
  A.on('wizKw', function (v) {
    S.wiz.kw = v;
    var box = document.getElementById('w-kw-res');
    if (box) box.innerHTML = kwResHtml(S.wiz);
  });
  /* 换题本 → 立即重新绑定能力模型并刷新绑定提示（局部重绘，不整页 render，避免丢失焦点） */
  A.on('wizQbank', function (v, el) {
    var w = S.wiz;
    if (!w) return;
    syncQbank(w, el ? el.value : v);
    var box = document.getElementById('w-qbank-model');
    if (box) box.innerHTML = qbankModelHtml(w);
  });
  A.on('wizAddOne', function (uid) {
    var w = S.wiz;
    if (!w.poolB) w.poolB = [];
    if (!w.poolEx) w.poolEx = [];
    if (poolOf(w).indexOf(uid) >= 0) { A.toast('该人员已在对象池中', 'warn'); return; }
    w.poolEx = w.poolEx.filter(function (x) { return x !== uid; });
    if (w.poolB.indexOf(uid) < 0) w.poolB.push(uid);
    syncPool(w);
    refreshPool();
    A.toast('已加入：' + A.uname(uid), 'ok');
  });
  A.on('wizDelOne', function (uid) {
    var w = S.wiz, pool = poolOf(w), i = pool.indexOf(uid);
    if (i < 0) return;
    if (!w.poolB) w.poolB = [];
    if (!w.poolEx) w.poolEx = [];
    w.poolB = w.poolB.filter(function (x) { return x !== uid; });
    /* 记录到「手动移出」，避免被方式 A 的筛选条件立刻自动加回 */
    if (w.poolEx.indexOf(uid) < 0) w.poolEx.push(uid);
    syncPool(w);
    refreshPool();
    A.toast('已移出：' + A.uname(uid), 'ok');
  });
  A.on('wizResetPool', function () {
    var w = S.wiz;
    w.poolB = scopeMembers(w.scope).map(function (u) { return u.id; });
    w.poolEx = [];
    syncPool(w);
    refreshPool();
    A.toast('已按「适用对象」预设加入，对象池共 ' + poolOf(w).length + ' 人', 'ok');
  });
  A.on('wizClearPool', function () {
    var w = S.wiz;
    w.poolB = []; w.poolEx = [];
    /* 对象池由筛选条件实时派生，一并清空筛选条件，否则会立刻回填 */
    w.fOrgs = []; w.fOrgsOff = []; w.fPoss = [];
    w.mselOpen = '';
    redrawMsel('org'); redrawMsel('pos');
    syncPool(w);
    refreshPool();
    A.toast('对象池已清空（筛选条件同步清空）', 'ok');
  });

  /* 点击下拉面板外部时自动收起（事件在 document 上冒泡，不影响弹窗本身） */
  document.addEventListener('click', function (e) {
    var w = S.wiz;
    if (!w || !w.mselOpen) return;
    var root = document.getElementById('modal-root');
    if (!root) return;
    if (e.target.closest && e.target.closest('.msel')) return;
    if (e.target.closest && e.target.closest('[data-act="wizMsel"]')) return;
    w.mselOpen = '';
    /* 向导页点击面板外任意位置都立即收起：redrawMsel 只重建 #w-orgs / #w-poss 两个容器，
       不会摘除被点击的控件，其随后派发的 change 仍能正常冒泡到 document。 */
    redrawMsel('org'); redrawMsel('pos');
  });

  /* ---------- 第 3 步：评价规则动作 ---------- */
  A.on('wizRule', function (v, el) {
    var w = S.wiz, k = el.getAttribute('data-key');
    if (!w.rule) w.rule = defaultRule();
    var n = Math.max(0, Math.min(30, Math.round(+v || 0)));
    w.rule[k] = k === 'max' ? Math.max(1, n) : Math.min(10, n);
    var box = document.getElementById('w-rule-txt');
    if (box) {
      box.textContent = ruleText(w.rule);
      var bad = ruleProblem(w.rule);
      box.style.color = bad ? '#c0392b' : '#1f4e79';
    }
  });
  A.on('wizRuleReset', function () {
    S.wiz.rule = defaultRule();
    renderWiz();
    A.toast('已恢复默认评价规则', 'ok');
  });

  /* ---------- 第 5 步：报告内容模块 ---------- */
  /* 向导第 6 步「指定人员」选择器：把选中项同步进 wiz.auth.extra */
  authPickBind('w', function (sel) {
    var w = S.wiz;
    if (!w.auth) w.auth = A.normAuth(null);
    w.auth.extra = sel.slice();
  });
  A.on('wizPart', function (k, el) {
    var w = S.wiz;
    if (!w.reportParts) w.reportParts = ['chart', 'ai', 'open', 'idp'];
    var i = w.reportParts.indexOf(k);
    if (el.checked && i < 0) w.reportParts.push(k);
    if (!el.checked && i >= 0) w.reportParts.splice(i, 1);
  });
  A.on('wizChannel', function (c, el) {
    var i = S.wiz.channels.indexOf(c);
    if (el.checked && i < 0) S.wiz.channels.push(c);
    if (!el.checked && i >= 0) S.wiz.channels.splice(i, 1);
  });
  A.on('wizEditTpl', function (i) {
    var t = S.wiz.tpls[i];
    A.modal('编辑通知模板：' + esc(t.name),
      '<div class="form-row"><label>标题</label><div class="ctl"><input type="text" id="wt-title" value="' + esc(t.title) + '"></div></div>' +
      '<div class="form-row"><label>正文</label><div class="ctl"><textarea id="wt-body" style="min-height:170px">' + esc(t.body) + '</textarea></div></div>' +
      '<div style="font-size:12.5px;color:#7b8794">插入变量：' +
      ['{{评价人}}', '{{被评价者}}', '{{截止日期}}', '{{作答链接}}', '{{报告链接}}'].map(function (v) {
        return '<a data-act="insWizVar" data-arg="' + v + '">' + v + '</a> ';
      }).join('') + '</div>',
      btn('取消', 'closeModal2') + btn('保存', 'saveWizTpl', i, 'primary'), 'wide');
  });
  A.on('insWizVar', function (v) {
    var el = document.getElementById('wt-body');
    if (el) { el.value += v; el.focus(); }
  });
  A.on('saveWizTpl', function (i) {
    var t = S.wiz.tpls[i];
    t.title = document.getElementById('wt-title').value;
    t.body = document.getElementById('wt-body').value;
    A.closeModal();
    renderWiz();
  });
  A.on('closeModal2', function () { A.closeModal(); renderWiz(); });
  A.on('wizPrev', function () { collectWiz(); S.wiz.step--; renderWiz(); });
  A.on('wizNext', function () {
    collectWiz();
    if (S.wiz.step === 0 && !S.wiz.name.trim()) { A.toast('请填写项目名称', 'err'); return; }
    if (S.wiz.step === 0 && S.wiz.end < S.wiz.start) { A.toast('测评结束日期不能早于开始日期', 'err'); return; }
    if (S.wiz.step === 1 && !poolOf(S.wiz).length) { A.toast('测评对象池为空，请先按部门+岗位筛选或检索添加人员', 'err'); return; }
    if (S.wiz.step === 2) {
      var bad = ruleProblem(S.wiz.rule);
      if (bad) { A.toast(bad, 'err'); return; }
    }
    if (S.wiz.step === 3) {
      var sum = ruleSum(S.wiz.scoreRule);
      if (sum !== 100) { A.toast('四项权重合计必须等于 100%，当前 ' + sum + '%', 'err'); return; }
    }
    if (S.wiz.step === 4) {
      S.wiz.anomalyRule = readAnomalyRule('wiz');
      var badAr = anomalyRuleProblem(S.wiz.anomalyRule);
      if (badAr) { A.toast(badAr, 'err'); return; }
    }
    S.wiz.step++;
    renderWiz();
  });
  /* ---------- 发布后推送：指定评价人待办 + 上级评价任务 + 自评任务 + 自动提醒 ---------- */
  function mgrOf(uid) {
    var m = DB.MGR || {};
    return (uid in m) ? m[uid] : null;
  }
  function pushAfterPublish(w, pid) {
    var pool = poolOf(w).slice();
    var now = '2026-12-12 ' + A.nowTime().slice(0, 5);
    var res = { subjects: pool.length, newRel: 0, reuseRel: 0, assignTodo: 0, upTask: 0, selfTask: 0, noMgr: [], rows: [], mgrSet: {}, rels: [], newRels: [] };

    pool.forEach(function (uid) {
      var u = A.user(uid);
      var mgr = mgrOf(uid);
      var rel = A.rel(uid);
      var relNew = false;
      if (!mgr) {
        res.noMgr.push(uid);
        res.rows.push([esc(u.name), esc(u.org + '·' + u.pos), '<span style="color:#c0392b">无直接上级</span>',
          '—', '—', tag('需 HR 人工指定', 'err')]);
        return;
      }
      var mu = A.user(mgr);
      res.mgrSet[mgr] = (res.mgrSet[mgr] || 0) + 1;

      if (!rel) {
        rel = {
          subject: uid, up: [mgr], peer: [], down: [], status: 'draft', by: mgr,
          submittedAt: '', pid: pid, rule: JSON.parse(JSON.stringify(w.rule)),
          audit: [{ t: now, who: '系统', act: '项目发布：自动创建评价关系草稿，并向上级推送「指定评价人」待办' }]
        };
        S.relations.push(rel);
        res.newRel++; relNew = true;
        res.newRels.push(rel);
      } else {
        /* 沿用现有评价关系：不覆盖其原所属项目，仅登记本项目也引用了它 */
        rel.pids = rel.pids || (rel.pid ? [rel.pid] : []);
        if (rel.pids.indexOf(pid) < 0) rel.pids.push(pid);
        if (!rel.rule) rel.rule = JSON.parse(JSON.stringify(w.rule));
        res.reuseRel++;
      }
      res.rels.push(rel);
      if (rel.status === 'draft' || rel.status === 'rejected') res.assignTodo++;

      /* 上级评价任务（邀请直接上级参与评价） */
      var hasUp = DB.TASKS.some(function (x) { return x.rater === mgr && x.subject === uid && x.roleKey === 'up'; });
      if (!hasUp) {
        DB.TASKS.push({
          id: 'N' + (DB.TASKS.length + 1) + '-' + uid, rater: mgr, subject: uid, roleKey: 'up',
          role: DB.ROLE_NAME.up, status: '未开始', answered: 0, lastSave: '', deadline: w.end, pid: pid
        });
        res.upTask++;
      }
      /* 自评任务（系统自动生成） */
      var hasSelf = DB.TASKS.some(function (x) { return x.rater === uid && x.subject === uid && x.roleKey === 'self'; });
      if (!hasSelf) {
        DB.TASKS.push({
          id: 'NS' + (DB.TASKS.length + 1) + '-' + uid, rater: uid, subject: uid, roleKey: 'self',
          role: DB.ROLE_NAME.self, status: '未开始', answered: 0, lastSave: '', deadline: w.end, pid: pid
        });
        res.selfTask++;
      }

      res.rows.push([
        esc(u.name), esc(u.org + '·' + u.pos),
        esc(mu.name) + '<div style="font-size:12px;color:#7b8794">' + esc(mu.org + '·' + mu.pos) + '</div>',
        relNew ? tag('已推送待办', 'ok') : tag('沿用现有关系', 'gray'),
        hasUp ? tag('已存在', 'gray') : tag('已推送', 'ok'),
        hasSelf ? tag('已存在', 'gray') : tag('已生成', 'ok')
      ]);
    });

    /* 通知发送记录 */
    var ch = w.channels.join(' + ');
    var mgrN = Object.keys(res.mgrSet).length;
    S.notifyLogs.unshift({
      t: now, type: '系统自动', tpl: '指定评价人待办推送',
      target: mgrN + ' 位直接上级（覆盖 ' + (pool.length - res.noMgr.length) + ' 位被评价者）',
      channel: ch, ok: mgrN, fail: 0
    });
    S.notifyLogs.unshift({
      t: now, type: '系统自动', tpl: '测评启动邀请通知',
      target: '上级评价人 ' + res.upTask + ' 人 + 自评 ' + res.selfTask + ' 人',
      channel: ch, ok: res.upTask + res.selfTask, fail: 0
    });

    /* 项目级自动提醒策略 */
    if (!S.policies) S.policies = [];
    S.policies.unshift({
      pid: pid, pname: w.name, start: w.start, end: w.end, channel: ch,
      items: [
        ['指定评价人提醒', '项目发布后每日 09:00，未完成指定的上级'],
        ['作答提醒（中期）', '截止前 7 天，未作答评价人'],
        ['作答提醒（临期）', '截止前 2 天，未作答评价人'],
        ['逾期提醒', '逾期后每日 09:00']
      ]
    });
    return res;
  }

  A.on('wizDone', function () {
    collectWiz();
    var w = S.wiz;
    var pool = poolOf(w);
    if (!pool.length) { A.toast('测评对象池为空，无法发布', 'err'); return; }
    var bad = ruleProblem(w.rule);
    if (bad) { A.toast(bad, 'err'); return; }
    var pid = w.draftId || uniqueProjId('P');
    var rec = projectRecord(w, pid, '评价关系指定中');
    delete rec.wiz;
    var di = -1;
    for (var dk = 0; dk < S.projects.length; dk++) if (S.projects[dk].id === pid) { di = dk; break; }
    if (di >= 0) S.projects[di] = rec; else S.projects.unshift(rec);
    S.wizDoneId = pid;
    /* 项目级通知模板保存为该项目默认模板 */
    DB.NOTIFY_TPL = JSON.parse(JSON.stringify(w.tpls));
    var pr = pushAfterPublish(w, pid);
    S.wizPush = pr;
    A.logAudit('创建测评项目', w.name + ' · ' + pool.length + ' 人 · 计分规则 ' + ruleFormula(w.scoreRule));
    A.logAudit('推送指定评价人待办', w.name + ' · ' + Object.keys(pr.mgrSet).length + ' 位上级 · ' + pr.upTask + ' 项上级评价任务');
    A.closeModal();
    A.render();

    var nextSteps = [
      ['① 上级指定评价人', '已向 <b>' + Object.keys(pr.mgrSet).length + '</b> 位直接上级推送「指定评价人」待办（覆盖 ' + (pool.length - pr.noMgr.length) + ' 位被评价者）；HR 可在「评价关系」查看进度与豁免申请'],
      ['② 评价人作答', '已生成 <b>' + pr.upTask + '</b> 项上级评价任务与 <b>' + pr.selfTask + '</b> 项自评任务；关系生效后按所选渠道（' + w.channels.join(' / ') + '）发送作答邀请并自动提醒'],
      ['③ 计分', '指定的评价人<b>全部作答完成</b>后由系统<b>自动计分</b>；HR 也可随时在「计分结果」重新计分（计分规则 / 总分权重可随时调整）'],
      ['④ 报告生成', '计分完成后系统<b>自动输出个人报告</b>；指定的评价人全部作答完成，或 HR 在「报告管理」手动点「生成报告」后，系统即自动计分并输出报告'],
      ['⑤ 报告授权', '报告<b>是否授权、授权给谁</b>统一在项目中配置：' + esc(authSummary(w.auth)) +
        '；报告开放：' + esc(A.authOpenText(w.auth)) + '；<b>获得授权即可查看、可下载完整报告</b>；也可在「报告管理」对单份报告单独设置']
    ];
    var body = A.alert('ok', '<b>项目已创建并发布。</b>已向 <b>' + Object.keys(pr.mgrSet).length + '</b> 位直接上级推送「指定评价人」待办与「评价该下属」任务，并启动自动提醒策略。' +
        (pr.noMgr.length ? '<br>⚠ 有 <b>' + pr.noMgr.length + '</b> 位被评价者无直接上级，需 HR 人工指定评价人。' : '')) +
      '<div class="card"><h3>状态流转</h3>' + A.steps(FLOW, FLOW.indexOf('评价关系指定中')) + '</div>' +
      '<div class="card"><h3>发布推送明细<span class="more">共 ' + pool.length + ' 位被评价者</span></h3>' +
      table([{ label: '被评价者' }, { label: '部门·岗位' }, { label: '直接上级' }, { label: '指定评价人待办' }, { label: '上级评价任务' }, { label: '自评任务' }], pr.rows) +
      A.alert('info', '<b>推送渠道：</b>' + esc(w.channels.join(' + ')) + '　｜　<b>自动提醒：</b>每日 09:00 指定评价人提醒、截止前 7 天 / 2 天、逾期后每日 09:00（防打扰：同一接收人 24 小时内最多 1 次）') +
      '</div>' +
      '<div class="card"><h3>项目配置摘要</h3>' + A.kv([
        ['项目名称', esc(w.name)],
        ['测评周期', esc(w.start + ' ~ ' + w.end)],
        ['测评对象', '<b>' + pool.length + ' 人</b>（对象池）'],
        ['题本', esc(w.qbank) + '　→　绑定能力模型 <b>' + esc(A.modelLabel(w.modelId)) + '</b>'],
        ['评价规则', ruleText(w.rule) + (w.rule.allowExempt === false ? '　｜不允许豁免' : '　｜允许豁免申请')],
        ['计分规则', '某个能力项的总分 = ' + ruleFormulaFull(w.scoreRule)],
        ['匿名策略', anonLabel(w) + '，最小样本量 ' + w.minSample],
        ['报告生成', '指定的评价人全部作答完成（或 HR 手动点「生成报告」）后，系统<b>自动计分并输出个人报告</b>'],
        ['报告授权', esc(authSummary(w.auth)) + '　｜　报告开放：' + esc(A.authOpenText(w.auth))]
      ]) + '</div>' +
      '<div class="card"><h3>接下来会发生什么</h3>' +
      table([{ label: '阶段' }, { label: '说明' }], nextSteps.map(function (x) { return ['<b>' + x[0] + '</b>', x[1]]; })) + '</div>';
    A.modal('项目已创建并发布 · ' + esc(w.name), body,
      btn('关闭', 'wizGo', 'close') + btn('评价关系', 'wizGo', 'rel-hr') + btn('进度看板', 'wizGo', 'progress') +
      btn('报告授权设置', 'wizGo', 'send-setting') + btn('查看项目详情', 'wizGo', 'detail', 'primary'), 'xwide');
  });
  /* ---------- 保存草稿：只保存项目配置，不发布、不触发任何推送 ---------- */
  function projectRecord(w, pid, status) {
    var pool = poolOf(w);
    return {
      id: pid, name: w.name, status: status, scope: w.scope, qbank: w.qbank,
      /* 选题本即绑定模型：项目记录持久化这条绑定关系 */
      qbankId: w.qbankId, modelId: w.modelId,
      start: w.start, end: w.end, subjects: pool.length, relRate: 0, ansRate: 0,
      owner: A.ident().name, created: '2026-12-12',
      scoreRule: w.scoreRule, anomalyRule: normAnomalyRule(w.anomalyRule),
      autoSendSelf: w.autoSendSelf, autoSendUp: w.autoSendUp, reportOpen: w.reportOpen,
      auth: A.normAuth(w.auth),
      purpose: w.purpose, minSample: w.minSample, anon: w.anon, anonMode: w.anonMode, shortMode: w.shortMode,
      upFull: w.upFull, channels: (w.channels || []).slice(),
      rule: JSON.parse(JSON.stringify(w.rule)),
      autoGen: w.autoGen, reportAudit: w.reportAudit, reportParts: (w.reportParts || []).slice(),
      pool: pool.slice(),
      /* 草稿可继续编辑：完整保留向导配置 */
      wiz: JSON.parse(JSON.stringify(w))
    };
  }
  A.on('wizDraft', function () {
    collectWiz();
    var w = S.wiz;
    if (!w.name || !w.name.trim()) { A.toast('请先填写项目名称', 'err'); return; }
    var bad = ruleProblem(w.rule);
    if (bad) { A.toast(bad, 'err'); return; }
    var sum = ruleSum(w.scoreRule);
    if (sum !== 100) { A.toast('四项权重合计必须等于 100%，当前 ' + sum + '%', 'err'); return; }
    w.anomalyRule = normAnomalyRule(w.anomalyRule);
    var badAr2 = anomalyRuleProblem(w.anomalyRule);
    if (badAr2) { A.toast(badAr2, 'err'); return; }
    var pool = poolOf(w);
    var pid = w.draftId || uniqueProjId('D');
    var rec = projectRecord(w, pid, '草稿');
    var i = -1;
    for (var k = 0; k < S.projects.length; k++) if (S.projects[k].id === pid) { i = k; break; }
    if (i >= 0) S.projects[i] = rec; else S.projects.unshift(rec);
    S.wizDraftId = pid;
    A.logAudit('保存项目草稿', w.name + ' · ' + pool.length + ' 人（未发布）');
    A.closeModal();
    A.render();
    A.toast('草稿已保存：项目未发布，未触发指定评价人、邀请参与测评等任务', 'ok');
  });
  /* 从项目列表继续编辑草稿 */
  A.on('editDraft', function (pid) {
    var p = S.projects.filter(function (x) { return x.id === pid; })[0];
    if (!p || !p.wiz) { A.toast('该草稿缺少可编辑的配置', 'err'); return; }
    S.wiz = JSON.parse(JSON.stringify(p.wiz));
    S.wiz.draftId = pid;
    S.wiz.step = 0;
    S.wiz.mselOpen = '';
    renderWiz();
  });

  /* 结果弹窗内的跳转：先关闭弹窗再跳转 */
  A.on('wizGo', function (arg) {
    A.closeModal();
    var pid = S.wizDoneId;
    if (arg === 'close') return;
    if (arg === 'detail') { A.go('project-detail', { id: pid }); return; }
    if (arg === 'send-setting') { S.projId = pid; A.go('send-setting'); return; }
    A.go(arg);
  });

  /* ---------------- 计分规则（测评项目 → 计分规则） ---------------- */
  A.route('score-rule', {
    render: function () {
      var pid = S.projId || 'P2026';
      var pr = projOf(pid);
      var w = scoreRuleOf(pid);
      var h = A.crumb([['项目总览', 'project'], ['计分规则', null]]) +
        A.pageHead('计分规则 · ' + esc(pr.name), '发起测评项目时自定义；测评管理员可随时调整权重分配，某个能力项的总分计算公式随之同步调整',
          btn('返回项目列表', 'go', 'project') + btn('保存计分规则', 'saveScoreRule', null, 'primary'));
      h += '<div class="card"><h3>选择测评项目</h3><div class="form-row"><label>测评项目</label><div class="ctl"><select data-change="srProj">' +
        S.projects.map(function (p) {
          return '<option value="' + p.id + '"' + (p.id === pid ? ' selected' : '') + '>' + esc(p.name) + '（' + esc(p.status) + '）</option>';
        }).join('') + '</select></div></div></div>';
      h += '<div class="card"><h3>总分权重<span class="more"><span style="color:#7b8794">默认权重：上级 30% ｜ 自评 25% ｜ 平级评价 20% ｜ 下属 25%（可调整，上方公式随权重实时变化）</span></span></h3>' +
        '<div id="sr-formula" style="font-size:13px;color:#52606d;margin-bottom:10px"><b>某个能力项的总分</b> = ' + esc(ruleFormulaFull(w)) + '</div>' +
        weightInputs(w, 'sr') +
        A.alert('info', '· <b>上级组一般只有 1 位评价人，其「均分」就是该上级的评分</b>；平级组与下属组通常有多位评价人，取组内算术平均<br>' +
          '· 某评价人组没有有效数值（样本不足 / 不适用）时，该组不参与加权，权重按其余有效组重新归一<br>' +
          '· <b>总分（加权）是 360 评估结果的唯一展示口径</b>，他评均分 / 自评仅作报告明细的分项与中间量<br>' +
          '· <b>权重可随时调整</b>：保存后<b>上方总分公式与系统各处的总分计算同步按新权重生效</b>；' +
          '历史各期按其自身测评项目的计分规则计算，不受本期调整影响') + '</div>';
      h += '<div class="card"><h3>计分口径说明</h3>' + scoreRuleKv(w) + '</div>';
      return h;
    }
  });
  A.on('srProj', function (pid) { S.projId = pid; A.render(); });
  A.on('saveScoreRule', function () {
    var w = readWeights('sr');
    var sum = ruleSum(w);
    if (sum !== 100) { A.toast('四项权重合计必须等于 100%，当前 ' + sum + '%', 'err'); return; }
    var pr = projOf(S.projId || 'P2026');
    pr.scoreRule = w;
    if (pr.id === 'P2026') DB.PROJECT.scoreRule = w;
    if (global.Hist && global.Hist.clearCache) global.Hist.clearCache();
    A.logAudit('调整计分规则权重', pr.name + ' · ' + ruleFormula(w), true);
    A.toast('计分规则已保存：总分 = ' + ruleFormulaFull(w) + '，系统各处的总分已按新权重重新计算', 'ok');
    A.render();
  });

  /* ---------------- 报告授权设置（测评项目 → 报告授权设置） ---------------- */
  var ssDraft = null;
  /* 授权设置页「指定人员」选择器：把选中项同步进草稿 */
  authPickBind('ss', function (sel) {
    if (!ssDraft) return;
    ssDraft.extra = sel.slice();
  });
  A.route('send-setting', {
    render: function () {
      var pid = S.projId || 'P2026';
      var pr = projOf(pid);
      var auth = A.normAuth(pr.auth || (pr.wiz && pr.wiz.auth) || DB.PROJECT.auth);
      ssDraft = { extra: auth.extra.slice() };
      var h = A.crumb([['项目总览', 'project'], ['报告授权设置', null]]) +
        A.pageHead('报告授权设置 · ' + esc(pr.name), '在组建测评项目时设置；项目运行中可随时调整；单份报告还可在「报告管理」单独覆盖',
          btn('返回项目列表', 'go', 'project') + btn('保存授权设置', 'saveSendSetting', null, 'primary'));
      h += '<div class="card"><h3>选择测评项目</h3><div class="form-row"><label>测评项目</label><div class="ctl"><select data-change="srProj">' +
        S.projects.map(function (p) {
          return '<option value="' + p.id + '"' + (p.id === pid ? ' selected' : '') + '>' + esc(p.name) + '（' + esc(p.status) + '）</option>';
        }).join('') + '</select></div></div></div>';
      h += '<div class="card"><h3>授权配置<span class="more">授权对象三类可任意组合 · 授权方式支持手动与按时间节点自动</span></h3>' +
        '<div class="form-row"><label>授权对象</label><div class="ctl">' +
        '<div class="hint" style="margin-bottom:10px;padding:8px 10px;background:#f2f7fd;border:1px solid #d6e6f7;border-radius:6px;color:#1f4e79">' +
        '<b>权限口径：</b>凡<b>获得授权</b>的对象，<b>默认同时可查看、可下载完整报告</b>（PDF / Word），无需另行开通下载权限；未获授权者看不到任何分数、雷达图与报告，也无法下载。</div>' +
        '<div style="margin-bottom:8px"><label class="inline" style="font-weight:normal">' +
        '<input type="checkbox" id="ss-auth-self" ' + (auth.self ? 'checked' : '') + '> <b>① 被评价者本人</b></label></div>' +
        '<div style="margin-bottom:8px"><b>② 被评价者的上级</b>　<span style="font-size:12.5px;color:#7b8794">可勾选任意层级（不勾选＝不授权上级）；勾选的若干层在授权时<b>一次性全部授权</b>，无需逐层单独操作</span>' +
        '<div style="margin-top:6px">' + authUpHtml('ss', auth) + '</div></div>' +
        '<div><b>③ 指定人员</b>（如 CHO、CEO、HRBP）　<span style="font-size:12.5px;color:#7b8794">与本人 / 上级互不排斥，可叠加；通过组织架构或模糊搜索检索</span>' +
        '<div style="margin-top:6px">' + authExtraHtml('ss', auth.extra) + '</div></div>' +
        '</div></div>' +
        '<div class="form-row"><label>授权方式</label><div class="ctl">' +
        '<label class="inline" style="display:block;margin-bottom:6px"><input type="radio" name="ss-auth-mode" value="manual"' + (auth.mode === 'manual' ? ' checked' : '') + '> ' +
        '<b>手动授权</b>：报告生成后由 HR 在「报告管理」逐人 / 批量点击「授权」</label>' +
        '<label class="inline" style="display:block;margin-bottom:6px"><input type="radio" name="ss-auth-mode" value="auto"' + (auth.mode === 'auto' ? ' checked' : '') + '> ' +
        '<b>按时间节点自动授权</b>：到达设定时间后，系统自动把已生成的报告授权给上述对象' +
        '<input type="datetime-local" id="ss-auth-at" value="' + esc(auth.autoAt) + '" style="margin-left:8px;width:210px"></label>' +
        '<div class="hint">留空时间表示「报告生成后立即自动授权」。HR 仍可在「报告管理」对个别人取消自动授权。</div></div></div>' +
        '<div class="form-row"><label>通知方式</label><div class="ctl">' +
        '<label class="inline" style="margin-right:12px"><input type="checkbox" checked> OA 消息</label>' +
        '<label class="inline"><input type="checkbox" checked> 企业邮件</label></div></div>' +
        A.alert('info', '<b>本次配置：</b>' + esc(authSummary(auth)) + '　｜　报告开放：' + esc(A.authOpenText(auth)) + '<br>' +
          '· <b>授权对象</b>三类可任意组合：① 被评价者<b>本人</b>；② 本人的<b>上级</b>——勾选任意层级，<b>若干层直接上级一次性全部授权</b>；③ <b>指定人员</b>（如 CHO、CEO），通过<b>组织架构</b>或<b>模糊搜索</b>检索后勾选<br>' +
          '· <b>授权方式</b>：<b>手动授权</b>（HR 在「报告管理」逐人 / 批量点击，报告生成后停留在「待授权」，任何人都看不到分数、雷达图与报告）或<b>按时间节点自动授权</b>（到点后系统自动授权）<br>' +
          '· <b>获得授权即同时可查看、可下载完整报告</b>；报告何时开放完全由<b>授权方式</b>决定（不再单独设置「报告开放时间」）<br>' +
          '· <b>单份报告</b>可在「报告管理 → 授权设置」中单独覆盖项目级配置') + '</div>';
      h += '<div class="card"><h3>报告访问记录（保密要求）</h3>' +
        table([{ label: '时间' }, { label: '报告对象' }, { label: '查看人' }, { label: '角色' }, { label: '动作' }, { label: 'IP' }],
          DB.ACCESS_LOGS.map(function (l) {
            return [l.t, esc(A.uname(l.subject)), esc(l.who), tag(l.role, l.role === 'HR（测评管理员）' ? 'info' : 'gray'),
              l.act === '导出PDF' ? tag('导出PDF', 'warn') : l.act, l.ip];
          })) +
        A.alert('info', '访问记录保留 3 年，不可删除。HR（测评管理员）与超级管理员均无法删除该记录。') + '</div>';
      return h;
    }
  });
  A.on('saveSendSetting', function () {
    var pr = projOf(S.projId || 'P2026');
    var a = readAuth('ss', { extra: ssDraft ? ssDraft.extra : [] });
    pr.auth = a;
    /* 「HR 审核」「上级可见内容」「报告开放时间」均已并入授权方式 / 权限口径，此处只做兼容字段推导：
       · 手动授权 = 需 HR 审核并点击授权；自动授权 = 无需 HR 逐份审核
       · 获得授权即完整报告（不再有「摘要」档）；报告开放时间 = 授权方式的时间节点 */
    pr.reportAudit = a.mode === 'manual';
    pr.upFull = true;
    pr.autoSendSelf = a.mode === 'auto' && a.self;
    pr.autoSendUp = a.mode === 'auto' && a.upLv.length > 0;
    pr.reportOpen = a.autoAt ? a.autoAt.slice(0, 10) : (pr.reportOpen || DB.PROJECT.reportOpen);
    if (pr.id === 'P2026') {
      DB.PROJECT.reportAudit = pr.reportAudit;
      DB.PROJECT.upFull = true;
      DB.PROJECT.autoSendSelf = pr.autoSendSelf;
      DB.PROJECT.autoSendUp = pr.autoSendUp;
      DB.PROJECT.reportOpen = pr.reportOpen;
      DB.PROJECT.auth = A.normAuth(a);
    }
    A.logAudit('修改报告授权设置', pr.name + ' · ' + authSummary(a), true);
    A.toast('报告授权设置已保存：' + authSummary(a), 'ok');
    A.render();
  });
  /* 原「报告管理 → 授权设置」已整体移入「项目总览 → 报告授权设置」，旧路由不再保留 */

  /* ---------------- 项目详情 ---------------- */
  A.route('project-detail', {
    render: function (p) {
      var pr = S.projects.filter(function (x) { return x.id === (p.id || 'P2026'); })[0] || S.projects[0];
      var cur = FLOW.indexOf(pr.status);
      var w = pr.scoreRule || DB.PROJECT.scoreRule;
      return A.crumb([['项目总览', 'project'], [pr.name, null]]) +
        A.pageHead(esc(pr.name), '负责人：' + esc(pr.owner) + ' ｜ 创建于 ' + pr.created,
          btn('返回列表', 'go', 'project') + btn('计分规则', 'openScoreRule', pr.id) +
          btn('报告授权设置', 'openSendSetting', pr.id, 'primary')) +
        '<div class="card"><h3>状态流转<span class="more">' +
        (cur >= 0 && cur < FLOW.length - 1 ? btn('推进到「' + FLOW[cur + 1] + '」', 'projAdvance', pr.id, 'sm') : '') + '</span></h3>' +
        A.steps(FLOW, cur) +
        '<div style="font-size:13px;color:#52606d">当前状态：<b>' + esc(pr.status) + '</b>。' + esc(FLOW_HINT[pr.status] || '') + '</div></div>' +
        '<div class="grid g2">' +
        '<div class="card"><h3>基础配置</h3>' + A.kv([
          ['适用对象', esc(pr.scope)],
          ['题本', esc(pr.qbank) + '　→　绑定能力模型 <b>' + esc(A.modelLabel(pr.modelId || DB.PROJECT.modelId)) + '</b>'],
          ['测评周期', pr.start + ' ~ ' + pr.end + '　' + A.cycleTag(pr.id) + '　' + btn('调整测评周期', 'projCycle', pr.id, 'sm')],
          ['被评价者', pr.subjects + ' 人'],
          ['评价人规则', ruleText() + '　' + tag('系统默认', 'ok')],
          ['匿名策略', '匿名呈现，最小样本量 ' + DB.PROJECT.rule.minSample]
        ]) + '</div>' +
        '<div class="card"><h3>计分规则（总分权重）</h3>' +
        '<div style="font-size:13.5px;color:#1f4e79;font-weight:700;margin-bottom:8px">总分 = ' + ruleFormula(w) + '</div>' +
        table([{ label: '评价人组' }, { label: '权重', num: 1 }],
          W_KEYS.map(function (x) { return [esc(x.n), '<b>' + (w[x.k] || 0) + '%</b>']; })) +
        '<div style="margin-top:10px">' + btn('调整权重', 'openScoreRule', pr.id, 'sm') + '</div></div></div>' +
        '<div class="card"><h3>报告与授权</h3>' + A.kv([
          ['报告生成', '计分完成后自动生成（图表 + AI 解读）'],
          ['授权对象', esc(A.authText(A.normAuth(pr.auth || DB.PROJECT.auth)))],
          ['授权方式', esc(authSummary(A.normAuth(pr.auth || DB.PROJECT.auth)).split('　｜　')[1] || '')],
          ['报告开放', esc(A.authOpenText(A.normAuth(pr.auth || DB.PROJECT.auth)))],
          ['权限口径', '<b>获得授权即同时可查看、可下载完整报告</b>（PDF / Word）'],
          ['授权前编辑', 'HR 可手动编辑得分与内容'],
          ['导出水印', esc(global.watermarkText())]
        ]) +
        '<div style="margin-top:10px">' + btn('修改授权设置', 'openSendSetting', pr.id, 'sm') + '</div></div>' +
        '<div class="card"><h3>快捷操作</h3><div class="toolbar" style="margin:0">' +
        btn('评价关系处理', 'projRelHandle', pr.id, 'primary') + btn('异常答卷处理', 'projAnomaly', pr.id, 'primary') +
        btn('调整测评周期', 'projCycle', pr.id) +
        btn('评价关系', 'projGo', 'rel-hr|' + pr.id) + btn('进度看板', 'projGo', 'progress|' + pr.id) +
        btn('批量催办', 'urgeUnfinished') + btn('异常答卷', 'projGo', 'anomaly|' + pr.id) +
        btn('计分结果', 'projGo', 'scoring|' + pr.id) + btn('报告管理', 'projGo', 'report-list|' + pr.id) +
        btn('数据导出', 'go', 'export') + btn('通知记录', 'projGo', 'notify|' + pr.id) + '</div></div>';
    }
  });

  /* 各状态下可执行的操作说明 */
  var FLOW_HINT = {
    '草稿': '仅保存配置，未发布，不会触发指定评价人与邀请作答任务。',
    '已发布': '项目已发布，系统开始向被评价者的直接上级推送「指定评价人」待办。',
    '评价关系指定中': '上级正在为被评价者指定评价人；可执行：<b>评价关系处理</b>、审核豁免申请。全部关系生效后进入「作答中」。',
    '作答中': '可执行：催办、延长截止时间；<b>不可</b>修改题本与默认规则。',
    '已计分': '计分已完成；<b>不可</b>再修改答卷。',
    '报告已生成': '报告已生成，等待授权（手动授权时由 HR 点击授权；自动授权时到时间节点自动授权）。',
    '报告已授权': '授权对象可查看、下载完整报告。',
    '已关闭': '项目已关闭。'
  };
  A.on('projAdvance', function (pid) {
    var pr = projOf(pid), i = FLOW.indexOf(pr.status);
    if (i < 0 || i >= FLOW.length - 1) { A.toast('当前状态无法继续推进', 'warn'); return; }
    var next = FLOW[i + 1];
    A.confirm('推进项目状态', '将项目「' + esc(pr.name) + '」的状态从 <b>' + esc(pr.status) + '</b> 推进到 <b>' + esc(next) + '</b>。', '确认推进', function () {
      var from = pr.status;
      pr.status = next;
      if (pr.id === DB.PROJECT.id) DB.PROJECT.status = next;
      A.logAudit('推进项目状态', pr.name + ' · ' + from + ' → ' + next);
      A.toast('项目状态已更新为「' + next + '」', 'ok');
      A.render();
    });
  });

  /* ---------------- 进度看板 ---------------- */
  var ROLE_TAG = { up: '上级', peer: '平级', down: '下属', self: '自评' };
  A.route('progress', {
    render: function () {
      var tot = DB.PROGRESS.reduce(function (a, p) { return a + p.ans; }, 0);
      var totAll = DB.PROGRESS.reduce(function (a, p) { return a + p.ansTotal; }, 0);
      var relDone = DB.PROGRESS.reduce(function (a, p) { return a + p.relDone; }, 0);
      var relAll = DB.PROGRESS.reduce(function (a, p) { return a + p.relTotal; }, 0);
      var total = A.qTotal();
      var open = S.progOpen || {};

      var pid = S.progPid || DB.PROJECT.id;
      var pr = projOf(pid);
      var head = A.pageHead('进度看板', '按测评项目查看评价关系与作答进度 · 数据截至 2026-12-11 11:00',
        btn('批量催办', 'urgeUnfinished', null, 'primary') + btn('导出未完成名单', 'exportUnfinished')) +
        projPickerHtml('progPid', [
          ['测评周期', pr.start + ' ~ ' + pr.end],
          ['被评价者', pr.subjects + ' 人'],
          ['评价关系完成率', pr.relRate + '%'],
          ['答卷回收率', pr.ansRate + '%']
        ]);
      if (pid !== DB.PROJECT.id) {
        return head + projSampleHint(pid) + '<div class="card"><div class="empty">该项目下暂无进度数据</div></div>';
      }
      var h = head +
        '<div class="grid g4" style="margin-bottom:14px">' +
        A.stat(Math.round(tot / totAll * 100) + '%', '答卷回收率', tot + ' / ' + totAll + ' 份') +
        A.stat(Math.round(relDone / relAll * 100) + '%', '评价关系完成率', relDone + ' / ' + relAll + ' 人') +
        A.stat(9, '距截止天数', '截止 ' + DB.PROJECT.end) +
        A.stat(S.anomalies.filter(function (a) { return a.status === '待处理'; }).length, '异常答卷待处理', '需HR判定有效 / 退回重答 / 删除') + '</div>' +

        '<div class="card"><h3>部门维度进度</h3>' +
        table([{ label: '部门' }, { label: '被评价者', num: 1 }, { label: '关系完成', num: 1 }, { label: '答卷回收', num: 1 }, { label: '回收率', num: 1 }, { label: '进度' }],
          DB.PROGRESS.map(function (p) {
            return [esc(p.org), p.subjects, p.relDone + '/' + p.relTotal, p.ans + '/' + p.ansTotal,
              '<b>' + p.rate + '%</b>',
              '<div style="min-width:120px">' + A.progress(p.rate, p.rate >= 70 ? 'ok' : (p.rate >= 55 ? 'warn' : 'err')) + '</div>'];
          })) + '</div>' +

        '<div class="card"><h3>受测者维度 · 评价人作答进度<span class="more">' +
        '<span style="color:#7b8794">点击"展开"可查看每位评价人是否完成，并单独催办</span></span></h3>' +
        table([{ label: '被评价者' }, { label: '部门' }, { label: '岗位' }, { label: '评价人', num: 1 }, { label: '已完成', num: 1 },
          { label: '进行中', num: 1 }, { label: '未开始', num: 1 }, { label: '完成率' }, { label: '操作', act: 1 }],
          S.relations.map(function (r) {
            var s = A.user(r.subject);
            var list = DB.RATER_PROGRESS[r.subject] || [];
            var dn = list.filter(function (x) { return x.status === '已完成'; }).length;
            var ing = list.filter(function (x) { return x.status === '进行中'; }).length;
            var no = list.filter(function (x) { return x.status === '未开始'; }).length;
            var rate = list.length ? Math.round(dn / list.length * 100) : 0;
            return [esc(s.name), esc(s.org), esc(s.pos), list.length + ' 人', dn, ing, no,
              '<div style="min-width:110px">' + A.progress(rate, rate >= 70 ? 'ok' : (rate >= 40 ? 'warn' : 'err')) + '</div>',
              btn(open[r.subject] ? '收起' : '展开', 'toggleProg', r.subject, 'sm') + ' ' +
              btn('催办未完成', 'urgeSubject', r.subject, 'sm primary')];
          })) +
        S.relations.filter(function (r) { return open[r.subject]; }).map(function (r) {
          var s = A.user(r.subject);
          var list = DB.RATER_PROGRESS[r.subject] || [];
          return '<div style="border:1px solid #c5d8ec;background:#f8fbff;border-radius:6px;padding:12px 14px;margin:10px 0">' +
            '<div style="font-weight:700;margin-bottom:8px">' + esc(s.name) + '（' + esc(s.org) + '·' + esc(s.pos) + '）的评价人进度</div>' +
            table([{ label: '评价人' }, { label: '部门' }, { label: '角色' }, { label: '是否完成' }, { label: '已答', num: 1 }, { label: '最后保存' }, { label: '已催办', num: 1 }, { label: '操作', act: 1 }],
              list.map(function (x) {
                var u = A.user(x.uid);
                var ans = x.status === '已完成' ? total : Math.min(total, x.answered);
                return [esc(u.name) + (x.uid === r.subject ? ' <span class="tag gray">本人</span>' : ''), esc(u.org),
                  tag(ROLE_TAG[x.roleKey], x.roleKey === 'self' ? 'info' : 'gray'),
                  x.status === '已完成' ? tag('已完成', 'ok') : (x.status === '进行中' ? tag('进行中', 'warn') : tag('未开始', 'err')),
                  ans + ' / ' + total, x.lastSave || '-', (x.sent || 0) + ' 次',
                  x.status === '已完成' ? '<span class="tag gray">无需催办</span>' : btn('催办', 'urgeRater', r.subject + '|' + x.uid + '|' + x.roleKey, 'sm')];
              })) + '</div>';
        }).join('') +
        '</div>' +
        A.alert('info', '<b>催办渠道：</b>泛微 OA 待办 / 企业邮件（可多选）。系统记录催办次数，避免对同一人重复轰炸（同一评价人 24 小时内最多催办 1 次）。');
      return h;
    }
  });
  A.on('toggleProg', function (sid) {
    S.progOpen = S.progOpen || {};
    S.progOpen[sid] = !S.progOpen[sid];
    A.render();
  });
  function urgeModal(title, target, onSend) {
    A.modal(title,
      '<div class="form-row"><label>催办对象</label><div class="ctl"><b>' + target + '</b></div></div>' +
      '<div class="form-row"><label>催办渠道</label><div class="ctl">' +
      '<label class="inline" style="margin-right:14px"><input type="checkbox" class="uc" value="OA待办" checked> 泛微OA待办</label>' +
      '<label class="inline"><input type="checkbox" class="uc" value="企业邮件" checked> 企业邮件</label></div></div>' +
      '<div class="form-row"><label>留言（选填）</label><div class="ctl">' +
      '<input type="text" id="urge-note" placeholder="如：临近截止，请尽快完成作答"></div></div>' +
      A.alert('info', '催办将使用项目默认的「作答提醒」模板发送，并记入通知记录与审计日志。'),
      btn('取消', 'closeModal') + btn('发送催办', 'noop', null, 'primary'), 'narrow');
    var els = document.querySelectorAll('.uc');
    var okBtn = document.querySelector('#modal-root .btn.primary');
    okBtn.removeAttribute('data-act');
    okBtn.onclick = function () {
      var ch = [];
      for (var i = 0; i < els.length; i++) if (els[i].checked) ch.push(els[i].value);
      if (!ch.length) { A.toast('请至少选择一个催办渠道', 'err'); return; }
      var note = (document.getElementById('urge-note') || {}).value || '';
      A.closeModal();
      onSend(ch.join(' + '), note);
    };
  }
  A.on('urgeRater', function (arg) {
    var p = arg.split('|'), sid = p[0], uid = p[1], rk = p[2];
    urgeModal('催办评价人', esc(A.uname(uid)) + '（对 ' + esc(A.uname(sid)) + ' 的' + ROLE_TAG[rk] + '评价）', function (ch, note) {
      var list = DB.RATER_PROGRESS[sid] || [];
      list.forEach(function (x) { if (x.uid === uid && x.roleKey === rk) x.sent = (x.sent || 0) + 1; });
      S.notifyLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), type: 'HR手动', tpl: '作答提醒', target: A.uname(uid) + '（对' + A.uname(sid) + '）', channel: ch, ok: 1, fail: 0 });
      A.logAudit('催办评价人', A.uname(uid) + ' → ' + A.uname(sid), false, note);
      A.toast('已通过 ' + ch + ' 发送催办', 'ok');
      A.render();
    });
  });
  A.on('urgeSubject', function (sid) {
    var list = (DB.RATER_PROGRESS[sid] || []).filter(function (x) { return x.status !== '已完成'; });
    if (!list.length) { A.toast('该被评价者的评价人已全部完成', 'ok'); return; }
    urgeModal('催办未完成评价人', esc(A.uname(sid)) + ' 的 ' + list.length + ' 位未完成评价人', function (ch, note) {
      list.forEach(function (x) { x.sent = (x.sent || 0) + 1; });
      S.notifyLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), type: 'HR手动', tpl: '作答提醒', target: A.uname(sid) + ' 的未完成评价人 ' + list.length + ' 人', channel: ch, ok: list.length, fail: 0 });
      A.logAudit('催办未完成评价人', A.uname(sid) + ' · ' + list.length + ' 人', false, note);
      A.toast('已通过 ' + ch + ' 催办 ' + list.length + ' 人', 'ok');
      A.render();
    });
  });
  A.on('urgeOne', function (i) {
    var u = DB.UNFINISHED[i];
    u.sent = (u.sent || 0) + 1;
    S.notifyLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), type: 'HR手动', tpl: '作答提醒', target: A.uname(u.who), channel: 'OA待办 + 邮件', ok: 1, fail: 0 });
    A.logAudit('催办评价人', A.uname(u.who));
    A.toast('已向 ' + A.uname(u.who) + ' 发送催办提醒', 'ok');
    A.render();
  });
  A.on('urgeUnfinished', function () {
    var n = DB.UNFINISHED.length;
    urgeModal('批量催办', '全部未完成作答的评价人（演示样本 ' + n + ' 人）', function (ch, note) {
      DB.UNFINISHED.forEach(function (u) { u.sent = (u.sent || 0) + 1; });
      S.notifyLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), type: 'HR手动', tpl: '作答提醒', target: '未完成评价人 ' + n + ' 人', channel: ch, ok: n, fail: 0 });
      A.logAudit('批量催办', '未完成评价人 ' + n + ' 人', false, note);
      A.toast('催办已发送', 'ok');
      A.render();
    });
  });
  A.on('exportUnfinished', function () {
    var who = global.downloaderText ? global.downloaderText() : A.ident().name;
    A.logAudit('导出未完成名单', DB.PROJECT.name + ' · 下载者 ' + who);
    A.toast('已导出 Excel，下载记录已记入审计日志', 'ok');
  });

  /* ---------------- 通知与提醒 ---------------- */
  A.route('notify', {
    render: function () {
      var tab = S.notifyTab || 'log';
      var npid = S.notifyPid || DB.PROJECT.id;
      var npr = projOf(npid);
      var h = A.pageHead('通知与提醒', '推送渠道：泛微OA待办 / 企业邮件（渠道配置见"系统设置"）',
        btn('批量催办', 'urgeUnfinished') + btn('发送自定义通知', 'customNotify', null, 'primary')) +
        projPickerHtml('notifyPid', [
          ['测评周期', npr.start + ' ~ ' + npr.end],
          ['被评价者', npr.subjects + ' 人'],
          ['通知渠道', '泛微 OA 待办 + 企业邮件']
        ]) +
        '<div class="tabs">' +
        [['log', '发送记录'], ['policy', '自动提醒策略'], ['tpl', '通知模板']].map(function (x) {
          return '<div class="tab' + (tab === x[0] ? ' on' : '') + '" data-act="notifyTab" data-arg="' + x[0] + '">' + x[1] + '</div>';
        }).join('') + '</div>';

      if (tab === 'log') {
        h += '<div class="card">' + table([
          { label: '时间' }, { label: '类型' }, { label: '模板' }, { label: '发送对象' }, { label: '渠道' },
          { label: '成功', num: 1 }, { label: '失败', num: 1 }, { label: '操作', act: 1 }
        ], S.notifyLogs.map(function (n, i) {
          return [n.t, tag(n.type, n.type === 'HR手动' ? 'info' : 'gray'), esc(n.tpl), esc(n.target), esc(n.channel),
            '<b style="color:#2e8b57">' + n.ok + '</b>', n.fail ? '<b style="color:#c0392b">' + n.fail + '</b>' : '0',
            btn('查看详情', 'notifyDetail', i, 'sm')];
        })) + '</div>';
      } else if (tab === 'policy') {
        h += '<div class="card"><h3>自动提醒策略</h3>' +
          table([{ label: '策略' }, { label: '触发条件' }, { label: '渠道' }, { label: '启用' }],
            [
              ['测评启动邀请', '项目发布后立即', 'OA待办 + 邮件', true],
              ['指定评价人提醒', '项目发布后每日 09:00，未完成指定的上级', 'OA待办 + 邮件', true],
              ['规则豁免申请待审核提醒', '上级提交豁免申请后立即推送HR', 'OA待办 + 邮件', true],
              ['作答提醒（中期）', '截止前 7 天，未作答评价人', 'OA待办 + 邮件', true],
              ['作答提醒（临期）', '截止前 2 天，未作答评价人', 'OA待办 + 邮件', true],
              ['逾期提醒', '逾期后每日 09:00', 'OA待办 + 邮件', true],
              ['异常答卷待审核提醒', '系统识别到异常答卷后立即推送HR', 'OA待办 + 邮件', true],
              ['报告授权通知', '报告授权后立即', 'OA待办 + 邮件', true]
            ].map(function (r, i) {
              return [esc(r[0]), esc(r[1]), esc(r[2]),
                '<label class="inline"><input type="checkbox" ' + (r[3] ? 'checked' : '') + ' data-change="togglePolicy" data-arg="' + i + '"> ' + (r[3] ? '已启用' : '已停用') + '</label>'];
            })) +
          A.alert('warn', '防打扰规则：同一接收人 24 小时内最多收到 1 次催办；逾期后每日最多 1 次；发送时间限定 09:00~18:00。') + '</div>' +
          ((S.policies && S.policies.length) ? '<div class="card"><h3>项目级提醒计划<span class="more">项目发布时自动生成</span></h3>' +
            table([{ label: '测评项目' }, { label: '测评周期' }, { label: '渠道' }, { label: '提醒节点' }],
              S.policies.map(function (pl) {
                return ['<b>' + esc(pl.pname) + '</b>', esc(pl.start + ' ~ ' + pl.end), esc(pl.channel),
                  pl.items.map(function (x) { return '<div style="font-size:12.5px">· <b>' + esc(x[0]) + '</b>：' + esc(x[1]) + '</div>'; }).join('')];
              })) + '</div>' : '');
      } else {
        h += '<div class="card"><h3>通知模板<span class="more"><span style="color:#7b8794">系统默认模板，HR 可编辑调整</span></span></h3>' +
          DB.NOTIFY_TPL.map(function (t, i) {
            return '<div style="border:1px solid #e1e7ee;border-radius:6px;padding:12px 14px;margin-bottom:10px">' +
              '<div style="display:flex;align-items:center;gap:8px"><b>' + esc(t.name) + '</b>' + tag(t.code, 'gray') +
              '<span style="margin-left:auto">' + btn('编辑', 'editTpl', i, 'sm') + '</span></div>' +
              '<div style="font-size:13.5px;margin-top:6px"><b>标题：</b>' + esc(t.title) + '</div>' +
              '<pre class="code" style="margin:6px 0 0">' + esc(t.body) + '</pre></div>';
          }).join('') +
          A.alert('info', '可用变量：{{评价人}} {{被评价者}} {{部门}} {{岗位}} {{项目名称}} {{截止日期}} {{作答链接}} {{未答题目数}} {{上级姓名}} {{下属姓名}} {{指定链接}} {{报告链接}}') + '</div>';
      }
      return h;
    }
  });
  A.on('notifyTab', function (t) { S.notifyTab = t; A.render(); });
  A.on('togglePolicy', function (i, el) { A.toast(el.checked ? '策略已启用' : '策略已停用', 'ok'); A.render(); });
  A.on('notifyDetail', function (i) {
    var n = S.notifyLogs[i];
    A.modal('通知详情', A.kv([
      ['发送时间', n.t], ['类型', n.type], ['模板', esc(n.tpl)], ['对象', esc(n.target)],
      ['渠道', esc(n.channel)], ['成功', n.ok + ' 人'], ['失败', n.fail + ' 人']
    ]) + (n.fail ? A.alert('err', '失败原因：手机号为空（1 人）。可在"组织与人员"中核对联系方式。') : ''),
      btn('关闭', 'closeModal', null, 'primary'));
  });
  A.on('customNotify', function () {
    A.modal('发送自定义通知',
      '<div class="form-row"><label>发送对象</label><div class="ctl"><select id="cn-target">' +
      '<option>未完成作答的评价人</option><option>未完成指定的上级</option><option>全部被评价者</option><option>指定人员</option></select></div></div>' +
      '<div class="form-row"><label>渠道</label><div class="ctl">' +
      '<label class="inline" style="margin-right:12px"><input type="checkbox" class="cnc" value="OA待办" checked> OA待办</label>' +
      '<label class="inline"><input type="checkbox" class="cnc" value="邮件" checked> 企业邮件</label></div></div>' +
      '<div class="form-row"><label>标题</label><div class="ctl"><input type="text" id="cn-title" value="【360测评】请尽快完成评价作答"></div></div>' +
      '<div class="form-row"><label>正文</label><div class="ctl"><textarea id="cn-body">您好：\n您有一份360评价尚未完成，请于截止日期前完成。\n感谢您的参与和支持！</textarea></div></div>',
      btn('取消', 'closeModal') + btn('发送', 'doCustomNotify', null, 'primary'));
  });
  A.on('doCustomNotify', function () {
    var t = document.getElementById('cn-target').value;
    var els = document.querySelectorAll('.cnc'), ch = [];
    for (var i = 0; i < els.length; i++) if (els[i].checked) ch.push(els[i].value);
    if (!ch.length) { A.toast('请至少选择一个渠道', 'err'); return; }
    S.notifyLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), type: 'HR手动', tpl: '自定义通知', target: t, channel: ch.join(' + '), ok: 46, fail: 0 });
    A.logAudit('发送自定义通知', t);
    A.closeModal();
    A.toast('通知已发送', 'ok');
    A.render();
  });
  A.on('editTpl', function (i) {
    var t = DB.NOTIFY_TPL[i];
    A.modal('编辑通知模板：' + esc(t.name),
      '<div class="form-row"><label>标题</label><div class="ctl"><input type="text" id="tp-title" value="' + esc(t.title) + '"></div></div>' +
      '<div class="form-row"><label>正文</label><div class="ctl"><textarea id="tp-body" style="min-height:150px">' + esc(t.body) + '</textarea></div></div>' +
      '<div style="font-size:12.5px;color:#7b8794">插入变量：' +
      ['{{评价人}}', '{{被评价者}}', '{{截止日期}}', '{{作答链接}}', '{{报告链接}}'].map(function (v) {
        return '<a data-act="insVar" data-arg="' + v + '">' + v + '</a> ';
      }).join('') + '</div>' +
      '<hr class="sep"><div style="font-size:13px;color:#52606d"><b>OA 卡片预览</b></div>' +
      '<div style="border:1px solid #e1e7ee;border-radius:6px;padding:10px 12px;margin-top:6px;background:#fafbfc">' +
      '<div style="font-weight:700">' + esc(t.title) + '</div>' +
      '<div style="font-size:13px;color:#52606d;white-space:pre-wrap">' + esc(t.body) + '</div>' +
      '<div style="margin-top:8px">' + btn('立即作答', 'noop', null, 'sm primary') + '</div></div>',
      btn('取消', 'closeModal') + btn('保存', 'saveTpl', i, 'primary'), 'wide');
  });
  A.on('insVar', function (v) {
    var el = document.getElementById('tp-body');
    if (el) { el.value += v; el.focus(); }
  });
  A.on('saveTpl', function (i) {
    DB.NOTIFY_TPL[i].title = document.getElementById('tp-title').value;
    DB.NOTIFY_TPL[i].body = document.getElementById('tp-body').value;
    A.logAudit('修改通知模板', DB.NOTIFY_TPL[i].name);
    A.closeModal();
    A.toast('模板已保存', 'ok');
    A.render();
  });

  /* ---------------- 异常答卷（测评项目管理 → 异常答卷） ---------------- */
  A.route('anomaly', {
    render: function () {
      var pid = S.anomPid || DB.PROJECT.id;
      var pr = projOf(pid);
      var ar = anomalyRuleOf(pid);
      var wait = S.anomalies.filter(function (a) { return a.status === '待处理'; }).length;
      var done = S.anomalies.length - wait;
      var h = A.pageHead('异常答卷', '系统按项目判定规则自动识别并推送 HR 审核，审核结论直接影响计分与报告',
        btn('调整判定规则', 'openAnomalyRule', pid) + btn('重新计分', 'runScoring', null, 'primary'));
      h += projPickerHtml('anomPid', [
        ['测评周期', pr.start + ' ~ ' + pr.end],
        ['被评价者', pr.subjects + ' 人'],
        ['异常问卷判定规则', anomalyRuleText(ar)]
      ]);
      if (pid !== DB.PROJECT.id) {
        return h + projSampleHint(pid) + '<div class="card"><div class="empty">该项目下暂无异常答卷</div></div>';
      }
      h += '<div class="grid g4" style="margin-bottom:14px">' +
        A.stat('86', '被评价者', '应计分') + A.stat('602', '答卷总数', '已提交 385') +
        A.stat(wait, '异常答卷待处理', '系统已推送提醒') + A.stat(done, '异常答卷已处理', '判定有效 / 退回重答 / 已删除') +
        A.stat('3', '样本不足项', '不展示分数') + '</div>';
      h += '<div class="card"><h3>异常答卷审核<span class="more"><span style="color:#7b8794">审核后系统基于全部有效答卷自动计分并生成报告</span></span></h3>' +
        table([{ label: '答卷ID' }, { label: '评价人（谁作出的）' }, { label: '被评价者（针对谁）' },
          { label: '异常类型与详情' }, { label: '状态' }, { label: '操作', act: 1 }],
          S.anomalies.map(function (a, i) {
            var ru = A.user(a.rater), su = A.user(a.subject);
            return ['<span class="mono">' + a.id + '</span>',
              '<b>' + esc(ru.name) + '</b> ' + tag(DB.ROLE_NAME[a.roleKey], 'gray') +
                '<div style="font-size:12px;color:#7b8794">' + esc(ru.org) + '·' + esc(ru.pos) + '</div>',
              '<b>' + esc(su.name) + '</b><div style="font-size:12px;color:#7b8794">' + esc(su.org) + '·' + esc(su.pos) + '</div>',
              tag(a.type, 'warn') + '<div style="font-size:12.5px;margin-top:4px;min-width:180px">' + esc(a.desc) + '</div>' +
                '<div style="font-size:12px;color:#7b8794;margin-top:2px">系统建议：' + esc(a.suggest) + '</div>',
              anomalyStateCell(a),
              anomalyOps(i)];
          })) +
        A.alert('info', '<div><b>审核要求：</b><br>' +
          '· HR 必须能看到<b>该答卷是谁作出的</b>（评价人姓名/部门/岗位）以及<b>是针对谁的评价</b>（被评价者）<br>' +
          '· 状态只有<b>待处理 / 已处理</b>两种；点击操作列的<b>判定有效</b>、<b>退回重答</b>、<b>删除</b>三者任意一个，状态列即变为<b>已处理</b><br>' +
          '· <b>退回重答</b>：答卷退回评价人重新作答，系统重新推送作答链接，原答卷不计入统计；<b>删除</b>后该答卷不计入任何统计，且不可恢复<br>' +
          '· 全部异常答卷处置完成后，系统基于所有有效答卷<b>自动计分并输出360评估报告</b><br>' +
          '· 报告中的分数仍按评价人组聚合呈现，被评价者与上级<b>看不到</b>具体是谁的打分</div>') + '</div>';
      h += '<div class="card"><h3>异常问卷判定规则<span class="more">' +
        btn('调整判定规则', 'openAnomalyRule', pid, 'sm') + '</span></h3>' +
        table([{ label: '异常类型' }, { label: '判定条件' }, { label: '启用状态' }, { label: '默认处置' }],
          [
            ['直线作答', ar.straight.on ? '同一分值占比 ≥ <b>' + ar.straight.pct + '%</b>' : '—', !!ar.straight.on, '系统推送HR处理，HR判定有效 / 退回重答 / 删除'],
            ['作答过快', ar.fast.on ? '作答时长 < 题目量 × <b>' + ar.fast.secPerQ + '</b> 秒（当前 ' + qCount() + ' 题 → ' + fastLimitText(ar) + '）' : '—', !!ar.fast.on, '系统推送HR审核，HR判定有效或删除'],
            ['开放题无效', ar.open.on ? '开放题为空白或无意义字符' : '—', !!ar.open.on, '默认保留（开放题不计入均分），HR可删除'],
            ['重复提交', '同一评价人对同一被评价者提交多份', 'fixed', '建议保留最新一份，HR确认']
          ].map(function (r) {
            return [esc(r[0]), r[1], r[2] === 'fixed' ? tag('系统固定规则', 'gray') : (r[2] ? tag('已启用', 'ok') : tag('已关闭', 'gray')), esc(r[3])];
          })) +
        A.alert('warn', '⚠ 异常答卷<b>不会自动剔除</b>：系统识别后<b>推送提醒给HR</b>，由HR逐条处理，可<b>判定有效</b>、<b>退回重答</b>或<b>删除</b>；处理后状态即变为「已处理」。HR 需了解该答卷是谁作出的、针对谁的评价。<br>' +
          '测评管理员可点击右上角<b>「调整判定规则」</b>勾选 / 取消勾选某条规则或修改阈值。') + '</div>';
      return h;
    }
  });
  /* 兼容旧入口：计分与异常答卷已拆分，旧页签直接落到「异常答卷」 */
  A.on('goScoringRun', function () { A.go('anomaly'); });

  /* ---------------- 计分结果（测评结果分析 → 计分结果） ----------------
     计分规则（含总分权重）已移入「项目总览」，在发起项目时自定义，测评管理员可随时调整 */
  A.route('scoring', {
    render: function () {
      var spid = S.scoringPid || DB.PROJECT.id;
      var spr = projOf(spid);
      var w = scoreRuleOf(spid);
      var h = A.pageHead('计分核对', '报告管理 → 计分核对 · 指定的评价人全部作答完成后系统<b>自动计分</b>；HR 可在此逐人核对各评价人组得分与加权总分，并可随时重新计分 · 计分规则与权重在「项目总览 → 计分规则」中配置',
        btn('计分规则与权重', 'openScoreRule', spid) + btn('重新计分', 'runScoring', null, 'primary'));
      h += A.repTabs ? A.repTabs('scoring') : '';
      h += projPickerHtml('scoringPid', [
        ['测评周期', spr.start + ' ~ ' + spr.end],
        ['被评价者', spr.subjects + ' 人'],
        ['计分规则（总分权重）', ruleFormula(w)]
      ]);
      h += A.alert('info', '<div><b>当前项目计分规则：</b>总分 = ' + ruleFormula(w) + '<br>' +
        '· <b>指定的评价人全部作答完成</b>后系统<b>自动计分并输出报告</b>；HR 在「报告管理」手动点「生成报告」时同样自动计分<br>' +
        '· 权重由测评管理员在「项目总览 → 计分规则」中配置，调整后重新计分即生效<br>' +
        '· 各评价人组内取算术平均；<b>他评均分 =（上级均分 + 平级均分 + 下级均分）÷ 3</b>；某组有效答卷不足最小样本量时不展示该组分数，也不参与平均</div>');
      h += A.alert('info', '<b>本页用途：</b>报告<b>授权前</b>逐人核对中间量（各评价人组得分、他评均分、加权总分）。' +
        '报告授权后，完整的得分明细、图表与 AI 解读在<b>个人报告</b>中查看；本页不再作为一级菜单，仅作为「报告管理」的子页签。');
      h += '<div class="card"><h3>计分核对清单<span class="more">点击「查看明细」核对各评价人组得分</span></h3>' +
        table([{ label: '被评价者' }, { label: '部门' }, { label: '岗位' }, { label: '有效答卷', num: 1 },
          { label: '他评总分', num: 1 }, { label: '加权总分', num: 1 }, { label: '最高项' }, { label: '最低项' }, { label: '操作', act: 1 }],
          ['u2', 'u4', 'u5', 'u3', 'u1', 'u26'].map(function (uid) {
            var u = A.user(uid);
            var sc = DB.SCORES[uid] || DB.SCORES.u2;
            var valid = sc.items.filter(function (it) { return it.other != null; });
            var total = (valid.reduce(function (s, it) { return s + it.other; }, 0) / valid.length).toFixed(2);
            var wt = weightedTotal(sc, w);
            var sorted = valid.slice().sort(function (a, b) { return b.other - a.other; });
            return [esc(u.name), esc(u.org), esc(u.pos), sc.groups.valid + '/' + sc.groups.total, '<b>' + total + '</b>',
              wt == null ? '<span class="tag gray">—</span>' : '<b style="color:#1f4e79">' + wt.toFixed(2) + '</b>',
              esc(A.comp(sorted[0].code).name), esc(A.comp(sorted[sorted.length - 1].code).name),
              btn('查看明细', 'viewScore', uid, 'sm')];
          })) + '</div>';
      return h;
    }
  });
  A.on('scoreTab', function () { A.go('anomaly'); });
  A.on('runScoring', function () {
    A.confirm('重新计分', '将按当前项目的计分规则（含总分权重）对全部已提交答卷重新计分，并同步刷新已生成的报告。<br><span style="font-size:13px;color:#7b8794">已授权报告的项目不建议重新计分。</span>',
      '开始计分', function () {
        A.logAudit('重新计分', DB.PROJECT.name);
        A.toast('计分完成：86 人，' + S.anomalies.filter(function (a) { return a.status === '待处理'; }).length + ' 份异常答卷待处理', 'ok');
        A.render();
      });
  });
  A.on('viewSheet', function (i) {
    var a = S.anomalies[i];
    var ru = A.user(a.rater), su = A.user(a.subject);
    A.modal('异常答卷详情 · ' + a.id,
      A.alert('warn', '该答卷被系统标记为<b>' + esc(a.type) + '</b>：' + esc(a.desc)) +
      A.kv([['答卷ID', '<span class="mono">' + a.id + '</span>'],
        ['评价人（谁作出的）', '<b>' + esc(ru.name) + '</b>（' + esc(ru.org) + '·' + esc(ru.pos) + '，工号 ' + ru.no + '）'],
        ['被评价者（针对谁）', '<b>' + esc(su.name) + '</b>（' + esc(su.org) + '·' + esc(su.pos) + '）'],
        ['评价角色', esc(DB.ROLE_NAME[a.roleKey])],
        ['提交时间', a.submittedAt], ['作答时长', a.cost],
        ['当前状态', a.status === '已处理' ? '已处理（' + esc(a.result || '-') + '）' : '待处理'],
        ['处理记录', a.decidedBy ? esc(a.decidedBy) + (a.decidedAt ? ' · ' + esc(a.decidedAt) : '') + (a.note ? ' · ' + esc(a.note) : '') : '—']]) +
      '<div style="margin-top:10px;font-size:13px;color:#52606d">分值分布（共 ' + DB.QBANK.length + ' 道量表题）：</div>' +
      CH.hbar([{ label: '5 分', v: a.dist[0] }, { label: '4 分', v: a.dist[1] }, { label: '3 分', v: a.dist[2] },
        { label: '2 分', v: a.dist[3] }, { label: '1 分', v: a.dist[4] }].map(function (x) {
          return { label: x.label, v: Math.min(5, x.v / DB.QBANK.length * 5), color: '#2e6da4' };
        }), 420) +
      '<div style="font-size:12.5px;color:#7b8794">各分值题数：5分 ' + a.dist[0] + ' ｜ 4分 ' + a.dist[1] + ' ｜ 3分 ' + a.dist[2] + ' ｜ 2分 ' + a.dist[3] + ' ｜ 1分 ' + a.dist[4] + '</div>',
      btn('关闭', 'closeModal') + btn('退回重答', 'returnSheet', i) + btn('删除该答卷', 'dropSheet', i, 'danger') + btn('判定有效', 'keepSheet', i, 'primary'), 'wide');
  });
  /* 统一的处置落库：点击判定有效 / 退回重答 / 删除任一，状态即变为「已处理」 */
  function decideAnomaly(a, result, note) {
    a.status = '已处理';
    a.result = result;
    a.decidedBy = A.ident().name;
    a.decidedAt = '2026-12-11 ' + A.nowTime().slice(0, 5);
    a.note = note || '';
  }
  function afterAnomaly() {
    A.render();
  }
  A.on('dropSheet', function (i) {
    var a = S.anomalies[i];
    if (!anomalyGuard(a)) return;
    A.confirm('删除答卷', '删除后该答卷不计入任何统计，且<b>不可恢复</b>；状态将变为<b>已处理</b>。<br>答卷ID：<b>' + a.id + '</b>（' + esc(A.uname(a.rater)) + ' → ' + esc(A.uname(a.subject)) + '）', '确认删除', function () {
      decideAnomaly(a, '已删除', '');
      A.logAudit('删除异常答卷', a.id + '（' + A.uname(a.rater) + ' → ' + A.uname(a.subject) + '）', true);
      A.toast('已删除，状态变为「已处理」；系统将基于剩余有效答卷自动计分', 'warn');
      afterAnomaly();
    });
  });
  /* 退回重答：答卷退回评价人重新作答，系统重新推送作答链接 */
  A.on('returnSheet', function (i) {
    var a = S.anomalies[i];
    if (!anomalyGuard(a)) return;
    A.modal('退回重答 · ' + a.id,
      A.alert('warn', '退回后该答卷<b>不计入统计</b>，系统将向评价人 <b>' + esc(A.uname(a.rater)) + '</b> 重新推送作答链接；' +
        '本答卷状态将变为<b>已处理</b>（处置：退回重答）。') +
      A.kv([['答卷ID', '<span class="mono">' + a.id + '</span>'],
        ['评价人（谁作出的）', '<b>' + esc(A.uname(a.rater)) + '</b>'],
        ['被评价者（针对谁）', '<b>' + esc(A.uname(a.subject)) + '</b>'],
        ['异常类型', esc(a.type)]]) +
      '<div class="form-row"><label>退回原因</label><div class="ctl">' +
      '<input type="text" id="ret-note" placeholder="必填，如：作答过快，请认真逐题作答后重新提交"></div></div>',
      btn('取消', 'closeModal') + btn('确认退回重答', 'doReturnSheet', i, 'primary'), 'wide');
  });
  A.on('doReturnSheet', function (i) {
    var a = S.anomalies[i];
    var note = (document.getElementById('ret-note').value || '').trim();
    if (!note) { A.toast('请填写退回原因（必填）', 'err'); return; }
    decideAnomaly(a, '退回重答', note);
    S.notifyLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), type: 'HR手动', tpl: '退回重答通知', target: A.uname(a.rater), channel: 'OA待办 + 邮件', ok: 1, fail: 0 });
    A.logAudit('退回异常答卷重答', a.id + '（' + A.uname(a.rater) + ' → ' + A.uname(a.subject) + '）', true, note);
    A.closeModal();
    A.toast('已退回重答，状态变为「已处理」；已向评价人重新推送作答链接', 'ok');
    afterAnomaly();
  });
  A.on('keepSheet', function (i) {
    var a = S.anomalies[i];
    if (!anomalyGuard(a)) return;
    A.closeModal();
    decideAnomaly(a, '判定有效', '');
    A.logAudit('判定异常答卷有效', a.id + '（' + A.uname(a.rater) + ' → ' + A.uname(a.subject) + '）', true);
    A.toast('已判定有效，状态变为「已处理」；该答卷计入统计', 'ok');
    afterAnomaly();
  });
  A.on('viewScore', function (uid) {
    var sc = DB.SCORES[uid] || DB.SCORES.u2;
    var w = scoreRuleOf(S.projId || 'P2026');
    A.modal('计分明细 · ' + esc(A.uname(uid)),
      table([{ label: '能力维度' }, { label: '能力项' }, { label: '自评', num: 1 }, { label: '上级', num: 1 }, { label: '平级', num: 1 }, { label: '下属', num: 1 }, { label: '他评均分', num: 1 }, { label: '加权得分', num: 1 }],
        sc.items.map(function (it) {
          var f = function (v, bold) { return v == null ? '<span class="tag gray">样本不足</span>' : (bold ? '<b>' + v.toFixed(1) + '</b>' : v.toFixed(1)); };
          var wv = weightedItem(it, w);
          return [tag(A.dimOf(it.code), 'gray'), esc(A.comp(it.code).name), f(it.self, true), f(it.up), f(it.peer), f(it.down),
            it.other == null ? '-' : '<b>' + it.other.toFixed(2) + '</b>',
            wv == null ? '-' : '<b style="color:#1f4e79">' + wv.toFixed(2) + '</b>'];
        })) +
      '<div style="font-size:12.5px;color:#7b8794;margin-top:8px">加权得分按项目计分规则计算：' + ruleFormula(w) + '</div>',
      btn('关闭', 'closeModal') + btn('前往报告管理', 'go', 'report-list', 'primary'), 'wide');
  });

  /* ---------------- 数据导出 ----------------
     导出范围可按「测评项目 + 部门/团队（组织架构）」自由组合，再勾选人员批量导出 */
  /* 完整路径（含全部上级），用于展示与匹配 */
  function flattenOrg(nodes, parent, out) {
    nodes.forEach(function (n) {
      var path = parent ? parent + ' / ' + n.name : n.name;
      out.push({ id: n.id, name: n.name, path: path, parent: parent || '' });
      if (n.children && n.children.length) flattenOrg(n.children, path, out);
    });
    return out;
  }
  /* 某组织节点及其全部下级名称：在组织树上递归收集（自身 + 全部后代） */
  function orgWithChildren(name) {
    var res = [];
    (function walk(nodes, hit) {
      nodes.forEach(function (n) {
        var on = hit || n.name === name;
        if (on) res.push(n.name);
        if (n.children && n.children.length) walk(n.children, on);
      });
    })(DB.ORG, false);
    return res;
  }
  function exState() {
    if (!S.ex) S.ex = { pid: 'all', pids: [], orgs: [], orgsOff: [], pick: {}, kind: 'report' };
    /* 测评项目改为可多选：pids 为空数组表示「全部测评项目」 */
    if (!S.ex.pids) S.ex.pids = [];
    /* orgsOff：被单独取消的节点（含其下级），用于「勾选上级 → 下级全选；取消某个下级」的级联语义 */
    if (!S.ex.orgsOff) S.ex.orgsOff = [];
    if (S.ex.mselOpen === undefined) S.ex.mselOpen = '';
    if (!S.ex.mselKw) S.ex.mselKw = {};
    /* 导出内容（可多选）与各自格式：360个人报告默认 PDF，评价关系与作答元数据默认 xlsx */
    if (!S.ex.kinds) S.ex.kinds = { report: true, raw: true };
    if (!S.ex.fmts) S.ex.fmts = { report: 'pdf', raw: 'xlsx' };
    return S.ex;
  }
  /* 组织树级联：有效命中的部门集合 = 已勾选节点及其全部下级 － 被单独取消的节点及其全部下级 */
  function exOrgEff() {
    var st = exState(), on = {}, off = {};
    st.orgs.forEach(function (n) { orgWithChildren(n).forEach(function (x) { on[x] = 1; }); });
    st.orgsOff.forEach(function (n) { orgWithChildren(n).forEach(function (x) { off[x] = 1; }); });
    var eff = {};
    Object.keys(on).forEach(function (k) { if (!off[k]) eff[k] = 1; });
    return eff;
  }
  /* 节点三态：on（全选）/ ind（半选）/ off（未选） */
  function exNodeState(n, eff) {
    var kids = n.children || [];
    var self = !!eff[n.name];
    if (!kids.length) return self ? 'on' : 'off';
    var kOn = 0, kInd = 0;
    kids.forEach(function (c) {
      var s2 = exNodeState(c, eff);
      if (s2 === 'on') kOn++; else if (s2 === 'ind') kInd++;
    });
    if (self && kOn === kids.length) return 'on';
    if (!self && kOn === 0 && kInd === 0) return 'off';
    return 'ind';
  }
  /* 渲染后把半选节点的真实 indeterminate 置上 */
  A.afterRender(function () {
    var els = document.querySelectorAll('#app .tree input[data-ind="1"]');
    for (var i = 0; i < els.length; i++) els[i].indeterminate = true;
  });
  /* 导出页测评项目下拉多选 */
  function exProjItems() {
    return (S.projects || []).map(function (p) { return { v: p.id, t: p.name + '（' + p.status + '）' }; });
  }
  function exProjLabel(v) {
    var hit = (S.projects || []).filter(function (p) { return p.id === v; })[0];
    return hit ? hit.name : v;
  }
  function exMselValText(sel) {
    if (!sel.length) return '全部测评项目';
    return sel.length <= 2 ? sel.map(exProjLabel).join('、') : '已选 ' + sel.length + ' 个测评项目';
  }
  function exMselListHtml(items, sel) {
    var st = exState(), kw = (st.mselKw && st.mselKw.proj) || '';
    var list = items.filter(function (x) { return !kw || x.t.indexOf(kw) >= 0; });
    if (!list.length) return '<div class="msel-empty">无匹配项</div>';
    return list.map(function (x) {
      var on = sel.indexOf(x.v) >= 0;
      return '<label class="msel-opt"><input type="checkbox" ' + (on ? 'checked' : '') +
        ' data-change="exProjChk" data-arg="' + esc(x.v) + '"><span>' + esc(x.t) + '</span></label>';
    }).join('');
  }
  function exProjMselHtml() {
    var st = exState(), sel = st.pids, open = st.mselOpen === 'proj';
    return '<div class="msel' + (open ? ' on' : '') + '" data-kind="proj" style="max-width:340px">' +
      '<div class="msel-trig" data-act="exMsel" data-arg="proj">' +
        '<span class="msel-val' + (sel.length ? '' : ' ph') + '" id="ex-msel-val-proj">' + esc(exMselValText(sel)) + '</span>' +
        '<span class="msel-arrow"></span></div>' +
      (open ? '<div class="msel-panel">' +
        '<input type="text" class="msel-kw" data-input="exMselKw" data-kind="proj" value="' + esc((st.mselKw && st.mselKw.proj) || '') + '" placeholder="搜索测评项目名称">' +
        '<div class="msel-list" id="ex-msel-list-proj">' + exMselListHtml(exProjItems(), sel) + '</div>' +
        '<div class="msel-foot"><a data-act="exMselClear" data-arg="proj">清空已选</a>' +
          '<span class="msel-cnt" id="ex-msel-cnt-proj">' + (sel.length ? '已选 ' + sel.length + ' 项' : '未选 = 全部项目') + '</span>' +
          '<button class="btn sm primary" data-act="exMselDone" data-arg="proj">完成</button></div>' +
      '</div>' : '') +
      '</div>';
  }
  /* 候选清单：所选项目下、命中组织与关键词的报告（按 项目+人员 去重） */
  function exRows() {
    var st = exState();
    var orgSet = st.orgs.length ? exOrgEff() : null;
    var rows = [];
    S.reports.forEach(function (r) {
      var rid = r.pid || DB.PROJECT.id;
      if (st.pids.length && st.pids.indexOf(rid) < 0) return;
      var u = A.user(r.subject);
      if (orgSet && !orgSet[u.org]) return;
      var p = (S.projects || []).filter(function (x) { return x.id === r.pid; })[0];
      var pname = p ? p.name : DB.PROJECT.name;
      rows.push({ key: rid + '|' + r.subject, pid: rid, pname: pname,
        u: u, r: r, status: r.status, send: r.send });
    });
    return rows;
  }
  function exPicked() {
    var st = exState();
    return exRows().filter(function (x) { return st.pick[x.key]; });
  }
  function exTree(nodes, lv) {
    var eff = exOrgEff();
    return nodes.map(function (n) {
      var has = n.children && n.children.length;
      var s2 = exNodeState(n, eff);
      var on = s2 === 'on', ind = s2 === 'ind';
      return '<div class="' + (lv ? 'children' : '') + '">' +
        '<label class="node' + (on || ind ? ' on' : '') + '" style="display:flex;align-items:center;gap:6px;cursor:pointer">' +
        '<input type="checkbox"' + (on ? ' checked' : '') + (ind ? ' data-ind="1"' : '') +
        ' data-change="exOrg" data-arg="' + esc(n.name) + '">' +
        '<span>' + (has ? '▾' : '·') + ' ' + esc(n.name) + '</span>' +
        (ind ? '<span style="font-size:11.5px;color:#7b8794;font-weight:400">部分</span>' : '') +
        '</label>' +
        (has ? exTree(n.children, lv + 1) : '') + '</div>';
    }).join('');
  }

  A.route('export', {
    render: function () {
      var st = exState();
      var wm = global.watermarkText();
      var who = global.downloaderText ? global.downloaderText() : A.ident().name;
      var rows = exRows();
      var picked = exPicked();
      var h = A.pageHead('数据导出', '按测评项目与部门/团队灵活选择范围，批量导出报告与原始数据',
        btn('导出记录', 'go', 'audit'));

      h += A.alert('info', '<div><b>导出规则：</b><br>' +
        '· 导出范围支持<b>按测评项目（可多选）</b>与<b>按部门/团队（结合组织架构，可多选）</b>自由组合，再勾选人员批量导出<br>' +
        '· <b>组织架构级联</b>：勾选上一级部门，其<b>下级部门自动全选</b>；单独取消某个下级时，上级显示为<b>半选</b>，导出范围随之收窄<br>' +
        '· <b>测评项目可多选</b>：同一人参加多个测评项目（如 2025 与 2026）时，可<b>一次性选中多个项目</b>，各项目下的报告一并导出<br>' +
        '· <b>导出内容可灵活多选</b>：<b>360个人报告</b>（默认 PDF 格式）与<b>评价关系与作答元数据</b>（默认 xlsx 格式），可只导其中一项，也可同时导出<br>' +
        '· 系统<b>不生成团队报告</b>：按团队导出时，导出的是<b>该团队所有成员的个人报告</b>；导出按<b>「测评项目 + 人员」</b>逐份生成，同一人参加多个项目时各导出一份<br>' +
        '· 导出行为记入审计日志与导出记录<br>' +
        '· 原始数据导出属敏感操作，仅 HR（测评管理员）可用；导出内容中的评价人身份与答题明细仍按匿名规则分离</div>');

      /* 一、选择导出范围 */
      h += '<div class="card"><h3>一、选择导出范围<span class="more">已选 <b>' + picked.length + '</b> / 候选 ' + rows.length + ' 人</span></h3>' +
        '<div class="grid" style="grid-template-columns:260px 1fr;gap:16px">' +
        '<div><div style="font-size:13px;color:#52606d;margin-bottom:6px"><b>部门 / 团队</b>（可多选；勾选上级自动全选下级）</div>' +
        '<div class="tree" style="border:1px solid #e1e7ee;border-radius:6px;padding:8px;max-height:320px;overflow:auto">' +
        exTree(DB.ORG, 0) + '</div>' +
        '<div style="margin-top:8px;display:flex;align-items:center;gap:8px">' + btn('清空部门', 'exClearOrg', null, 'sm') +
        '<span style="font-size:12px;color:#7b8794">有效命中 ' + Object.keys(exOrgEff()).length + ' 个部门</span></div></div>' +
        '<div>' +
        '<div class="form-row"><label>测评项目</label><div class="ctl">' + exProjMselHtml() +
        ' <div style="font-size:12.5px;color:#7b8794;margin-top:4px">可多选：不勾选任何项目 = 全部测评项目；勾选多个项目时，各项目下的报告一并导出（同一人参评多个项目会各占一行）</div></div></div>' +
        '<div class="toolbar" style="margin:6px 0">' +
        btn('全选当前结果（' + rows.length + '）', 'exSelAll', null, 'sm') +
        btn('取消全选', 'exSelNone', null, 'sm') +
        btn('仅选已生成报告', 'exSelReady', null, 'sm') +
        '<div class="sp"></div>' +
        '<span style="font-size:12.5px;color:#7b8794">当前筛选：' +
        (st.pids.length ? esc(st.pids.map(exProjLabel).join('、')) : '全部项目') +
        ' ｜ 部门 ' + (st.orgs.length ? esc(st.orgs.join('、')) + (st.orgsOff.length ? '（已排除 ' + esc(st.orgsOff.join('、')) + '）' : '') : '全部') +
        '</span></div>' +
        table([{ label: '选择' }, { label: '姓名' }, { label: '工号' }, { label: '部门' }, { label: '岗位' }, { label: '测评项目' }, { label: '报告状态' }, { label: '授权状态' }],
          rows.map(function (x) {
            var on = !!st.pick[x.key];
            return ['<input type="checkbox" ' + (on ? 'checked' : '') + ' data-change="exPick" data-arg="' + esc(x.key) + '">',
              '<b>' + esc(x.u.name) + '</b>', x.u.no, esc(x.u.org), esc(x.u.pos), esc(x.pname),
              tag(x.status, x.status === '已生成' ? 'ok' : 'gray'),
              tag(x.send, x.send === '已授权' ? 'ok' : 'gray')];
          })) +
        A.alert('info', '报告状态为<b>「待生成」</b>的人员不参与 360 个人报告导出；如需导出其评价关系与作答元数据，请在下方「二、导出数据」中勾选对应内容。') +
        '</div></div></div>';

      /* 二、导出数据（导出内容可灵活多选） */
      var exKinds = [
        { k: 'report', name: '360个人报告', scope: '已选 ' + picked.length + ' 人',
          fmts: [['pdf', 'PDF'], ['docx', 'Word'], ['zip', 'ZIP 打包']],
          note: '系统<b>不生成团队报告</b>；按团队导出时，导出的是所选范围内<b>每位成员的个人 360 报告</b>（团队成员报告，含图表、能力项得分明细与发展建议）。' },
        { k: 'raw', name: '评价关系与作答元数据', scope: '当前筛选范围 ' + rows.length + ' 人',
          fmts: [['xlsx', 'Excel (.xlsx)'], ['csv', 'CSV']],
          note: '字段：项目ID / 期次 / 被评价者 / 评价人 / 评价角色 / 题号 / 能力项 / 分值 / 提交时间 / 作答时长 / 答卷状态。评价人身份与答题明细仍按匿名规则分离。' }
      ];
      var selKinds = exKinds.filter(function (x) { return st.kinds[x.k]; });
      h += '<div class="card"><h3>二、导出数据<span class="more">导出内容可多选 · 已选 ' + selKinds.length + ' 项</span></h3>' +
        '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:stretch">' +
        exKinds.map(function (x) {
          var on = !!st.kinds[x.k];
          return '<div class="ex-kind' + (on ? ' on' : '') + '">' +
            '<div style="display:flex;align-items:center;gap:10px">' +
              '<label class="inline" style="margin:0;display:flex;align-items:center;gap:7px"><input type="checkbox" ' + (on ? 'checked' : '') +
                ' data-change="exKind" data-arg="' + x.k + '"> <b style="font-size:14px">' + x.name + '</b></label>' +
              '<div class="sp" style="flex:1"></div>' +
              '<span style="font-size:12.5px;color:#7b8794">格式</span>' +
              '<select data-change="exFmt' + (x.k === 'report' ? 'Report' : 'Raw') + '"' + (on ? '' : ' disabled') + ' style="width:132px">' +
              x.fmts.map(function (f) {
                return '<option value="' + f[0] + '"' + (st.fmts[x.k] === f[0] ? ' selected' : '') + '>' + f[1] + '</option>';
              }).join('') + '</select>' +
            '</div>' +
            '<div style="font-size:12.5px;color:' + (on ? 'var(--brand)' : '#7b8794') + ';margin:7px 0 4px">' +
              (on ? '● 已勾选' : '○ 未勾选') + '　范围：' + x.scope + '</div>' +
            '<div style="font-size:12.5px;color:#7b8794;line-height:1.6">' + x.note + '</div>' +
            '</div>';
        }).join('') +
        '</div>' +
        '<div class="toolbar" style="margin:12px 0 0">' +
        btn('导出所选内容（' + selKinds.length + ' 项）', 'doExportSel', null, 'primary') +
        '<div class="sp"></div>' +
        '<span style="font-size:12.5px;color:#7b8794">导出按「测评项目 + 人员」逐份生成 · 行为记入审计日志与导出记录</span></div></div>';

      /* 三、导出水印设置 */
      h += '<div class="card"><h3>三、导出水印设置</h3>' +
        '<div class="form-row"><label>水印文字</label><div class="ctl"><input type="text" id="wm-text" value="' + esc(wm) + '"></div></div>' +
        '<div class="form-row"><label>水印形式</label><div class="ctl">' +
        '<label class="inline" style="margin-right:14px"><input type="checkbox" checked> 固定文字水印（斜向平铺）</label>' +
        '<label class="inline" style="margin-right:14px"><input type="checkbox" checked disabled> 下载者工号 + 姓名水印（系统强制，不可关闭）</label>' +
        '<label class="inline"><input type="checkbox" checked> 页脚标注"内部机密"</label></div></div>' +
        '<div class="form-row"><label>下载者水印</label><div class="ctl">' +
        '<input type="text" value="' + esc(who) + '" disabled> ' +
        '<span style="font-size:12.5px;color:#7b8794">导出时自动取当前登录账号的工号与姓名，随文件平铺叠加</span></div></div>' +
        A.alert('info', '「导出水印设置」仅作用于<b>导出文件</b>（报告 PDF / Word、原始数据 Excel / CSV）；报告在线预览的水印由报告模板统一控制。') +
        '<div class="toolbar" style="margin:0">' + btn('保存导出水印设置', 'saveWatermark', null, 'primary') + '</div></div>';

      /* 四、导出记录 */
      h += '<div class="card"><h3>四、导出记录</h3>' +
        table([{ label: '时间' }, { label: '操作人' }, { label: '导出内容' }, { label: '格式' }, { label: '范围' }, { label: '水印' }],
          S.exportLogs.map(function (l) {
            return [l.t, esc(l.who), esc(l.kind), tag(l.fmt, 'info'), esc(l.scope), esc(l.wm)];
          })) + '</div>';
      return h;
    }
  });

  /* 测评项目下拉多选 */
  A.on('exMsel', function (kind) {
    var st = exState();
    st.mselOpen = (st.mselOpen === kind) ? '' : kind;
    A.render();
    if (st.mselOpen) {
      var inp = document.querySelector('.msel[data-kind="proj"] .msel-kw');
      if (inp) inp.focus();
    }
  });
  A.on('exMselDone', function () { exState().mselOpen = ''; A.render(); });
  A.on('exMselKw', function (v, el) {
    var st = exState();
    st.mselKw.proj = el.value || '';
    var box = document.getElementById('ex-msel-list-proj');
    if (box) box.innerHTML = exMselListHtml(exProjItems(), st.pids);
  });
  A.on('exMselClear', function () { exState().pids = []; A.render(); });
  A.on('exProjChk', function (pid, el) {
    var st = exState(), i = st.pids.indexOf(pid);
    if (el.checked && i < 0) st.pids.push(pid);
    if (!el.checked && i >= 0) st.pids.splice(i, 1);
    A.render();
  });
  /* 点击下拉面板外部时自动收起 */
  document.addEventListener('click', function (e) {
    var st = S.ex;
    if (!st || !st.mselOpen) return;
    if (e.target.closest && e.target.closest('.msel')) return;
    if (e.target.closest && e.target.closest('[data-act="exMsel"]')) return;
    st.mselOpen = '';
    /* 若点的是表单控件（复选框 / 下拉 / 输入框 / label），浏览器会在 click 之后才派发 change。
       此处若立即整页重绘，会把该控件从 DOM 摘掉，change 冒泡不到 document，事件委托收不到
       —— 表现为「展开项目下拉后，左侧组织架构树勾不动」。故只改状态，等 change 动作自己 render。 */
    /* 仅「点击后会派发 change 的控件」需要跳过：复选框 / 单选 / 下拉 / label（label 会转发 click 给内部复选框）。
       文本输入框点击时不派发 input，可正常收起。 */
    if (e.target.closest && e.target.closest('input[type=checkbox],input[type=radio],select,label')) return;
    A.render();
  });
  /* 组织树级联：勾选上级 → 其全部下级自动全选；取消某节点 → 该节点及其下级全部取消 */
  A.on('exOrg', function (name, el) {
    var st = exState();
    var self = orgWithChildren(name);          /* 自身 + 全部后代 */
    if (el.checked) {
      if (st.orgs.indexOf(name) < 0) st.orgs.push(name);
      /* 重新勾选上级时，其下级此前被单独取消的记录一并清除 */
      st.orgsOff = st.orgsOff.filter(function (x) { return self.indexOf(x) < 0; });
    } else {
      st.orgs = st.orgs.filter(function (x) { return self.indexOf(x) < 0; });
      if (st.orgsOff.indexOf(name) < 0) st.orgsOff.push(name);
    }
    A.render();
  });
  A.on('exClearOrg', function () { var st = exState(); st.orgs = []; st.orgsOff = []; A.render(); });
  A.on('exPick', function (key, el) {
    var st = exState();
    if (el.checked) st.pick[key] = true; else delete st.pick[key];
    A.render();
  });
  A.on('exSelAll', function () { var st = exState(); exRows().forEach(function (x) { st.pick[x.key] = true; }); A.render(); });
  A.on('exSelNone', function () { exState().pick = {}; A.render(); });
  A.on('exSelReady', function () {
    var st = exState();
    st.pick = {};
    exRows().forEach(function (x) { if (x.status === '已生成') st.pick[x.key] = true; });
    A.render();
  });

  /* 勾选 / 取消某项导出内容 */
  A.on('exKind', function (k, el) {
    var st = exState();
    st.kinds[k] = !!el.checked;
    A.render();
  });
  /* 切换某项导出内容的格式 */
  A.on('exFmtReport', function (v) { exState().fmts.report = v; A.render(); });
  A.on('exFmtRaw', function (v) { exState().fmts.raw = v; A.render(); });
  /* 导出所选内容：逐项按各自格式导出 */
  A.on('doExportSel', function () {
    var st = exState();
    var ks = ['report', 'raw'].filter(function (k) { return st.kinds[k]; });
    if (!ks.length) { A.toast('请至少勾选一项导出内容', 'err'); return; }
    var picked = exPicked();
    if (ks.indexOf('report') >= 0 && !picked.length) { A.toast('导出「360个人报告」需先在上方勾选要导出的人员', 'err'); return; }
    if (!exRows().length) { A.toast('当前筛选范围内没有可导出的记录', 'err'); return; }
    ks.forEach(function (k) { A.actions.doExport(k + '|' + st.fmts[k]); });
  });

  A.on('doExport', function (arg) {
    var p = arg.split('|'), kind = p[0], fmt = p[1];
    var st = exState();
    var name = { raw: '评价关系与作答元数据', report: '360个人报告' }[kind] || '报告';
    var picked = exPicked();
    var rows = exRows();
    if (kind === 'report' && !picked.length) { A.toast('请先在上方勾选要导出的人员', 'err'); return; }
    if (!rows.length) { A.toast('当前筛选范围内没有可导出的记录', 'err'); return; }
    var orgTxt = st.orgs.length
      ? st.orgs.join('、') + (st.orgsOff.length ? '（已排除 ' + st.orgsOff.join('、') + '）' : '')
      : '全部部门';
    var projTxt = st.pids.length ? st.pids.map(exProjLabel).join('、') : '全部项目';
    var scope = kind === 'report'
      ? projTxt + ' · ' + orgTxt + ' · ' + picked.length + ' 人（' +
        picked.slice(0, 3).map(function (x) { return x.u.name; }).join('、') + (picked.length > 3 ? ' 等' : '') + '）'
      : projTxt + ' · ' + orgTxt + ' · ' + rows.length + ' 人 · 602 份答卷';
    var who = global.downloaderText ? global.downloaderText() : A.ident().name;
    var wm = global.watermarkText() + ' + 下载者：' + who;
    S.exportLogs.unshift({ t: '12-11 ' + A.nowTime().slice(0, 5), who: A.ident().name, kind: name, fmt: fmt.toUpperCase(), scope: scope, wm: wm });
    A.logAudit('导出' + name, scope + ' · ' + fmt.toUpperCase() + ' · 下载者 ' + who, true);
    A.toast('已导出 ' + name + '（' + fmt.toUpperCase() + '），下载记录已记入审计日志', 'ok');
    A.render();
  });
  A.on('saveWatermark', function () {
    var v = (document.getElementById('wm-text') || {}).value || '';
    if (!v.trim()) { A.toast('水印文字不能为空', 'err'); return; }
    DB.SETTINGS.params.forEach(function (p) { if (p.k === '导出水印') p.v = v.trim(); });
    A.logAudit('修改导出水印设置', v.trim());
    A.toast('导出水印设置已保存', 'ok');
    A.render();
  });
})(window);
