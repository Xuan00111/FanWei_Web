/* ============================================================
   九宫格配置（测评管理员 · 数据与配置）
   ------------------------------------------------------------
   · 横轴 / 纵轴维度可自由选择：
       - 360 评估结果（计分口径固定为「总分（加权）」，系统唯一口径）
       - 人才数据源（绩效 / 锐途潜力 / 锐途管理能力 / 导入新增的数据源）
   · 分界线（低/中、中/高）可灵活定义，并支持按职级分别定义
   · 9 个格子的名称均可编辑；显示开关只有「显示 / 不显示」两态，整体控制 9 个格子
     （显示 = 9 个全部显示，不显示 = 全部不显示），默认不显示
   · 列表中九宫格名称右侧的「已启用 / 已停用」按钮单击即可切换
   · 授权只有「已授权 / 未授权」两种状态，可随时点击切换；
     一旦授权，全司管理者均可在「下属测评结果」看到下属各级团队在该九宫格中的分布
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App, DB = global.DB, S = A.S, V = global.Compare;
  var esc = A.esc, btn = A.btn, tag = A.tag, table = A.table;

  var CODES = V.CODES;
  var LEVELS = ['组长', '主管', '经理', '总监', 'VP', '高管'];
  var HIDDEN_UIDS = { u13: 1, u14: 1 };   /* HR / 超级管理员本人不作为盘点对象 */

  function store() { return global.TalentStore ? global.TalentStore.talent() : { sources: [], values: {} }; }
  /* 兼容旧数据：grants 数组 → granted 布尔；showNames 数组 → 布尔（整体开关）；补齐 follow */
  function norm(c) {
    if (c.granted === undefined) c.granted = !!(c.grants && c.grants.length);
    /* 显示开关只有两态：旧数据为 9 元素数组时，只要有一个为真即视为「显示」 */
    if (Array.isArray(c.showNames)) c.showNames = c.showNames.some(Boolean);
    if (typeof c.showNames !== 'boolean') c.showNames = false;
    if (typeof c.on !== 'boolean') c.on = true;
    ['x', 'y'].forEach(function (ax) {
      var d = c[ax];
      if (d && d.src === '360') {
        if (d.follow === undefined) d.follow = false;
        /* 旧配置没有 modelId：按其固定项目所用的模型回填，保证轴始终明确绑定一套模型 */
        if (!d.modelId) d.modelId = cycleModelId(d.pid) || DB.PROJECT.modelId || 'M-LEAD';
      }
    });
    return c;
  }
  function list() {
    var arr = global.TalentStore ? global.TalentStore.nineboxList() : [];
    arr.forEach(norm);
    return arr;
  }
  function saveList(arr) { S.ninebox = arr; }
  function isGranted(c) { return norm(c).granted === true; }

  /* ---------------- 维度取值 ---------------- */
  /* 轴所基于的能力模型：360 轴必须显式绑定模型，取数与能力范围都按它解析 */
  function dimModelId(dim) {
    if (!dim || dim.src !== '360') return null;
    return dim.modelId || DB.PROJECT.modelId || 'M-LEAD';
  }
  /* 某个测评项目（期次）所用的能力模型：历史期次表与项目列表都要能解析 */
  function cycleModelId(pid) {
    if (!pid) return null;
    var H = global.Hist;
    var cy = H ? H.cycle(pid) : null;
    if (cy && cy.modelId) return cy.modelId;
    var pr = (S.projects || []).filter(function (p) { return p.id === pid; })[0];
    if (pr && pr.modelId) return pr.modelId;
    if (pid === DB.PROJECT.id) return DB.PROJECT.modelId || 'M-LEAD';
    return null;
  }
  /* 能力范围 → 能力项编码列表；按该轴绑定的能力模型解析（不再用全局当前模型） */
  function scopeCodes(scope, modelId) {
    var mid = modelId || DB.PROJECT.modelId || 'M-LEAD';
    var m = A.model(mid);
    var dims = m ? m.dims : DB.MODEL;
    var all = dims.reduce(function (a, d) { return a.concat(d.items.map(function (i) { return i.code; })); }, []);
    if (!scope || scope === 'all') return all;
    if (scope.indexOf('dim:') === 0) {
      var dim = scope.slice(4);
      var d = dims.filter(function (x) { return x.dim === dim; })[0];
      return d ? d.items.map(function (i) { return i.code; }) : [];
    }
    if (scope.indexOf('code:') === 0) {
      var c = scope.slice(5);
      return all.indexOf(c) >= 0 ? [c] : [];
    }
    return all;
  }
  /* 360 维度取哪个测评项目：follow=true 时跟随页面所选项目（opt.pid），否则用配置里固定的项目。
     无论哪种方式，都必须校验「该项目的能力模型 === 本轴绑定的模型」，不一致则拒绝取数。 */
  function dimPid(dim, opt) {
    if (!dim || dim.src !== '360') return null;
    if (dim.follow) return (opt && opt.pid) || DB.PROJECT.id;
    return dim.pid || DB.PROJECT.id;
  }
  /* 取数前的模型一致性校验：返回 '' 表示可取数，否则返回原因说明 */
  function dimProblem(dim, opt) {
    if (!dim || dim.src !== '360') return '';
    var mid = dimModelId(dim);
    var pid = dimPid(dim, opt);
    var cmid = cycleModelId(pid);
    if (!cmid) return '测评项目「' + (pid || '未知') + '」未绑定能力模型，无法取数';
    if (cmid !== mid) {
      return '模型不一致：测评项目「' + (pid || '未知') + '」基于「' + A.modelLabel(cmid) +
        '」，而本轴绑定的是「' + A.modelLabel(mid) + '」—— 不同能力模型的结果不可混用';
    }
    return '';
  }
  /* 某人在某维度上的数值；无数据返回 null。
     360 维度一律取「总分（加权）」向量，不提供他评均分 / 自评口径 */
  function dimValue(uid, dim, opt) {
    if (!dim) return null;
    if (dim.src === 'ext') {
      var T = store();
      var v = (T.values[uid] || {})[dim.key];
      return v == null ? null : v;
    }
    if (dim.src === '360') {
      if (dimProblem(dim, opt)) return null;      /* 模型不一致 → 拒绝取数，绝不静默混用 */
      var H = global.Hist;
      var mid = dimModelId(dim);
      var pid = dimPid(dim, opt), vec = null;
      if (!pid || pid === DB.PROJECT.id) vec = V.bothVec(uid);
      else if (H) vec = H.vec(uid, pid, 'both');
      if (!vec) return null;
      var cs = scopeCodes(dim.scope, mid).filter(function (c) { return vec[c] != null; });
      if (!cs.length) return null;
      var s = cs.reduce(function (a, c) { return a + vec[c]; }, 0);
      return Math.round(s / cs.length * 100) / 100;
    }
    return null;
  }
  /* 维度标签：360 轴必须明确写出「基于哪套能力模型」，让阅览者一眼看清口径 */
  function dimLabel(dim, opt) {
    if (!dim) return '未设置';
    if (dim.src === 'ext') {
      var s = store().sources.filter(function (x) { return x.key === dim.key; })[0];
      return (s ? s.name : dim.key) + (s ? '（' + s.min + '~' + s.max + s.unit + '）' : '');
    }
    var H = global.Hist;
    var mid = dimModelId(dim);
    var pid = dimPid(dim, opt);
    var cy = H ? H.cycle(pid) : null;
    var pname = cy ? cy.short + '年 360' : (pid || '当期 360');
    if (dim.follow) pname += '（跟随所选测评项目）';
    var sc = dim.scope === 'all' || !dim.scope ? '全部能力项均分'
      : (dim.scope.indexOf('dim:') === 0 ? dim.scope.slice(4) + '维度均分' : A.compIn(mid, dim.scope.slice(5)).name);
    return pname + ' · 总分（加权）· ' + sc;
  }
  /* 九宫格顶部的模型标注条：每个 360 轴都要明确挂出「基于哪套能力模型」 */
  function dimModelBadge(dim, opt, axisName) {
    if (!dim || dim.src !== '360') return '';
    var mid = dimModelId(dim);
    var bad = dimProblem(dim, opt);
    return '<span class="nb-modelbadge' + (bad ? ' bad' : '') + '">' +
      '<span class="k">' + esc(axisName || '') + '基于能力模型</span>' +
      '<b>' + esc(A.modelLabel(mid)) + '</b>' +
      (bad ? '<span class="warn">' + esc(bad) + '</span>' : '') + '</span>';
  }
  function dimRange(dim) {
    if (dim && dim.src === 'ext') {
      var s = store().sources.filter(function (x) { return x.key === dim.key; })[0];
      return s ? { min: s.min, max: s.max, unit: s.unit } : { min: 0, max: 100, unit: '分' };
    }
    return { min: 1, max: 5, unit: '分' };
  }

  /* ---------------- 分界线与落位 ---------------- */
  function cutsOf(cfg, uid) {
    var lv = A.user(uid).level;
    var by = (cfg.cutsByLevel || {})[lv];
    return by ? { x: by.x || cfg.cuts.x, y: by.y || cfg.cuts.y, level: lv, custom: true }
      : { x: cfg.cuts.x, y: cfg.cuts.y, level: lv, custom: false };
  }
  /* 0 低 / 1 中 / 2 高 */
  function band(v, cut) {
    if (v == null) return null;
    if (v < cut[0]) return 0;
    if (v < cut[1]) return 1;
    return 2;
  }
  /* 由两个维度值 + 一组分界直接计算落位（供「按分界分组渲染多个九宫格」使用） */
  function place(cfg, xv, yv, cuts) {
    var xb = band(xv, cuts.x), yb = band(yv, cuts.y);
    return { x: xv, y: yv, xb: xb, yb: yb, cuts: cuts,
      cell: (xb == null || yb == null) ? null : (cfg.cells[yb * 3 + xb] || '') };
  }
  /* 落位：{ x, y, xb, yb, cell, cuts } */
  function locate(cfg, uid, opt) {
    return place(cfg, dimValue(uid, cfg.x, opt), dimValue(uid, cfg.y, opt), cutsOf(cfg, uid));
  }
  /* 某九宫格对某用户是否可见：HR 全可见；其他人要求该九宫格「已授权」 */
  function visibleTo(cfg, uid) {
    if (!cfg.on) return false;
    /* 测评管理员始终可见全部；判断的是「被查看的那个用户」的角色，而不是当前登录人 */
    if (A.rolesOf(uid).indexOf('hr') >= 0) return true;
    return isGranted(cfg);
  }
  function authedList(uid) {
    return list().filter(function (c) { return visibleTo(c, uid); });
  }

  /* ---------------- 九宫格渲染 ---------------- */
  var BAND_TXT = ['低', '中', '高'];
  var CELL_BG = [
    ['#fdecea', '#fdf4e3', '#eaf6ef'],
    ['#fdf4e3', '#eef3f9', '#eaf6ef'],
    ['#eef3f9', '#eaf6ef', '#d8efdf']
  ];
  /* rows：[{ uid, user, p?, badge? }]
       p 已有落位结果时直接使用（用于「替代数据 / 按分界分组」场景），否则现算
     opts：{ act, showVal, hideNoData } */
  function gridHtml(cfg, rows, opts) {
    opts = opts || {};
    var buckets = {};
    for (var i = 0; i < 9; i++) buckets[i] = [];
    var noData = [];
    rows.forEach(function (r) {
      var p = r.p || locate(cfg, r.uid, opts);
      if (!p || p.cell == null) { noData.push(r); return; }
      buckets[p.yb * 3 + p.xb].push({ r: r, p: p });
    });
    var xr = dimRange(cfg.x), yr = dimRange(cfg.y);
    var h = '<div class="nb-models">' + dimModelBadge(cfg.x, opts, '横轴') + dimModelBadge(cfg.y, opts, '纵轴') + '</div>' +
      '<div class="nb-wrap">' +
      '<div class="nb-ylab"><span>' + esc(dimLabel(cfg.y, opts)) + '</span></div>' +
      '<div class="nb-main">' +
      '<div class="nb-grid">';
    for (var yb = 2; yb >= 0; yb--) {
      for (var xb = 0; xb < 3; xb++) {
        var idx = yb * 3 + xb, items = buckets[idx];
        var showName = cfg.showNames === true;
        h += '<div class="nb-cell" style="background:' + CELL_BG[yb][xb] + '">' +
          '<div class="nb-hd">' + (showName ? '<b>' + esc(cfg.cells[idx] || ('格' + (idx + 1))) + '</b>' : '') +
          '<span class="nb-cnt">' + items.length + ' 人</span></div>' +
          '<div class="nb-list">' +
          items.map(function (it) {
            var u = it.r.user || A.user(it.r.uid);
            return '<span class="nb-chip" data-act="' + (opts.act || 'nbPick') + '" data-arg="' + esc(it.r.uid) + '" ' +
              'data-cfg="' + esc(cfg.id) + '" title="' + esc(u.name + ' · ' + u.org + ' · ' + u.pos) + '">' +
              esc(u.name) + (it.r.badge ? '<em class="nb-alt">' + esc(it.r.badge) + '</em>' : '') +
              (opts.showVal ? '<i>' + it.p.x + ' / ' + it.p.y + '</i>' : '') + '</span>';
          }).join('') +
          (items.length ? '' : '<span class="nb-none">—</span>') +
          '</div></div>';
      }
    }
    h += '</div>' +
      '<div class="nb-xlab">' + esc(dimLabel(cfg.x, opts)) + '</div>' +
      '</div></div>' +
      '<div class="nb-axis">' +
      '<span>纵轴（' + esc(BAND_TXT[0]) + '→' + esc(BAND_TXT[2]) + '）：' + esc(yr.min + '~' + yr.max + yr.unit) + '</span>' +
      '<span>横轴（' + esc(BAND_TXT[0]) + '→' + esc(BAND_TXT[2]) + '）：' + esc(xr.min + '~' + xr.max + xr.unit) + '</span>' +
      '</div>' +
      ((noData.length && !opts.hideNoData)
        ? '<div style="font-size:12.5px;color:#7b8794;margin-top:8px">另有 <b>' + noData.length +
          '</b> 人缺少维度数据，未落位：' + esc(noData.slice(0, 12).map(function (r) { return (r.user || A.user(r.uid)).name; }).join('、')) +
          (noData.length > 12 ? ' 等' : '') + '</div>'
        : '');
    return h;
  }

  /* ---------------- 配置页 ---------------- */
  function editState() {
    if (!S.nbEdit) return null;
    return S.nbEdit;
  }
  function newCfg() {
    return { id: '', name: '', on: true, created: '', owner: A.ident().name,
      x: { src: '360', pid: DB.PROJECT.id, follow: false, modelId: DB.PROJECT.modelId || 'M-LEAD', scope: 'all' },
      y: { src: 'ext', key: 'perfCur' },
      cuts: { x: [3.5, 4.1], y: [70, 85] },
      cutsByLevel: {},
      cells: ['待改进', '合格员工', '专业能手', '潜力待提升', '中坚力量', '高绩效骨干', '待观察', '业务骨干', '明星员工'],
      showNames: false,
      granted: false, isNew: true };
  }
  /* 测评项目下拉：历史期次 + 项目列表合并，只保留「所用能力模型 === 本轴绑定的模型」的项目，
     杜绝跨模型取数 */
  function cycleList(modelId) {
    var H = global.Hist;
    var out = [], seen = {};
    (H ? H.CYCLES : []).forEach(function (c) {
      if (modelId && (c.modelId || DB.PROJECT.modelId || 'M-LEAD') !== modelId) return;
      seen[c.id] = 1;
      out.push({ id: c.id, label: c.short + '年 · ' + c.name });
    });
    (S.projects || []).forEach(function (p) {
      if (seen[p.id]) return;
      if (modelId && (p.modelId || DB.PROJECT.modelId || 'M-LEAD') !== modelId) return;
      seen[p.id] = 1;
      out.push({ id: p.id, label: p.name });
    });
    return out;
  }
  function cycleOpts(sel, follow, modelId) {
    var cys = cycleList(modelId);
    var h = '<option value="follow"' + (follow ? ' selected' : '') + '>跟随页面所选测评项目（仅限本模型下的项目）</option>';
    if (!cys.length) {
      return h + '<option value="">（该能力模型下暂无测评项目）</option>';
    }
    return h + cys.map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (!follow && c.id === sel ? ' selected' : '') + '>' +
        esc(c.label) + '</option>';
    }).join('');
  }
  function dimEditorHtml(axis, dim) {
    var T = store();
    var mid = dimModelId(dim);
    var h = '<div class="nb-dim">' +
      '<div style="font-size:13px;color:#52606d;margin-bottom:6px;font-weight:600">' + (axis === 'x' ? '横轴' : '纵轴') + '维度来源</div>' +
      '<select data-change="nbDimSrc" data-arg="' + axis + '" style="width:100%;margin-bottom:8px">' +
      '<option value="360"' + (dim.src === '360' ? ' selected' : '') + '>360 评估结果（能力维度）</option>' +
      T.sources.map(function (s) {
        return '<option value="ext:' + esc(s.key) + '"' + (dim.src === 'ext' && dim.key === s.key ? ' selected' : '') + '>' +
          esc(s.name) + '（人才数据源）</option>';
      }).join('') + '</select>';
    if (dim.src === '360') {
      h += '<div style="font-size:12px;color:#7b8794;margin-bottom:4px">基于哪套能力模型（必选，锁定后只取该模型的结果）</div>' +
        '<select data-change="nbDimModel" data-arg="' + axis + '" style="width:100%;margin-bottom:8px">' +
        A.models().map(function (m) {
          return '<option value="' + esc(m.id) + '"' + (m.id === mid ? ' selected' : '') + '>' +
            esc(A.modelLabel(m.id)) + '（' + m.dims.length + ' 维度 / ' + A.modelCodes(m.id).length + ' 能力项）</option>';
        }).join('') + '</select>' +
        '<div class="grid g2" style="gap:8px">' +
        '<div><div style="font-size:12px;color:#7b8794;margin-bottom:4px">测评项目（仅该模型下的项目）</div>' +
        '<select data-change="nbDimPid" data-arg="' + axis + '" style="width:100%">' + cycleOpts(dim.pid, dim.follow, mid) + '</select></div>' +
        '<div><div style="font-size:12px;color:#7b8794;margin-bottom:4px">能力范围（该模型的能力项）</div>' +
        '<select data-change="nbDimScope" data-arg="' + axis + '" style="width:100%">' +
        '<option value="all"' + (dim.scope === 'all' ? ' selected' : '') + '>全部能力项均分</option>' +
        (A.model(mid) ? A.model(mid).dims : []).map(function (d) {
          var v = 'dim:' + d.dim;
          return '<option value="' + esc(v) + '"' + (dim.scope === v ? ' selected' : '') + '>' + esc(d.dim) + '维度均分</option>';
        }).join('') +
        A.modelCodes(mid).map(function (c) {
          var v2 = 'code:' + c;
          return '<option value="' + esc(v2) + '"' + (dim.scope === v2 ? ' selected' : '') + '>单项：' + esc(A.compIn(mid, c).name) + '</option>';
        }).join('') + '</select></div>' +
        '</div>' +
        '<div style="font-size:12.5px;color:#7b8794;margin-top:8px">计分口径：<b>总分（加权）</b>——系统唯一口径，按项目计分规则对上级 / 自评 / 平级 / 下属四组均分加权</div>' +
        '<div style="font-size:12.5px;color:#1f4e79;margin-top:6px;background:#f4f8fb;border:1px solid #c3d9ec;border-radius:6px;padding:6px 8px">' +
        '本轴<b>锁定</b>基于「' + esc(A.modelLabel(mid)) + '」：只取该模型下的测评项目结果，' +
        '<b>不会与其他能力模型的结果混在一起比较</b>。' +
        (dim.follow ? '<br>当前为<b>跟随页面所选测评项目</b>：若页面切到了其它能力模型的项目，系统会拒绝取数并提示原因。' : '') +
        '</div>';
    } else {
      var s = T.sources.filter(function (x) { return x.key === dim.key; })[0];
      h += '<div style="font-size:12.5px;color:#7b8794">' + (s ? esc('来源：' + s.from + '　取值范围 ' + s.min + '~' + s.max + s.unit) : '') + '</div>';
    }
    return h + '</div>';
  }

  A.route('ninebox', {
    render: function () {
      if (!A.hasRole('hr')) {
        return A.pageHead('九宫格配置') + A.alert('err', '<b>无访问权限：</b>「九宫格配置」仅测评管理员可用。');
      }
      var h = A.pageHead('九宫格配置', '灵活配置各类人才九宫格：横纵维度自选、分界线可按职级分别定义、格子名称可编辑并统一控制是否显示，授权后全司管理者可见',
        btn('数据导入', 'go', 'import') + btn('新建九宫格', 'nbNew', null, 'primary'));

      var ed = editState();
      if (ed) h += editorHtml(ed);

      h += '<div class="card"><h3>已配置的九宫格<span class="more">共 ' + list().length + ' 个</span></h3>' +
        (list().length ? '<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(420px,1fr))">' +
          list().map(function (c) {
            var lvKeys = Object.keys(c.cutsByLevel || {});
            var shown = c.showNames === true;
            return '<div class="nb-card' + (c.on ? '' : ' off') + '">' +
              '<div class="nb-card-hd"><b>' + esc(c.name) + '</b>' +
              '<button class="nb-onoff' + (c.on ? ' on' : '') + '" data-act="nbToggleOn" data-arg="' + esc(c.id) + '" ' +
              'title="单击切换启用 / 停用">' + (c.on ? '已启用' : '已停用') + '</button>' +
              '<span class="sp" style="flex:1"></span>' +
              btn('预览', 'nbPreview', c.id, 'sm') + btn('编辑', 'nbEdit', c.id, 'sm') +
              btn('删除', 'nbDel', c.id, 'sm danger') + '</div>' +
              '<div class="nb-meta">' +
              '<div><span class="k">横轴</span>' + esc(dimLabel(c.x)) +
                (dimModelId(c.x) ? '　<span class="nb-mtag">基于 ' + esc(A.modelLabel(dimModelId(c.x))) + '</span>' : '') + '</div>' +
              '<div><span class="k">纵轴</span>' + esc(dimLabel(c.y)) +
                (dimModelId(c.y) ? '　<span class="nb-mtag">基于 ' + esc(A.modelLabel(dimModelId(c.y))) + '</span>' : '') + '</div>' +
              '<div><span class="k">默认分界</span>横轴 ' + c.cuts.x.join(' / ') + '　纵轴 ' + c.cuts.y.join(' / ') + '</div>' +
              '<div><span class="k">按职级</span>' + (lvKeys.length ? esc(lvKeys.join('、')) : '未设置（全部使用默认分界）') + '</div>' +
              '<div><span class="k">格子名称</span>' + (shown ? '显示（9 个全部显示）' : '<span style="color:#7b8794">不显示（默认，9 个全部不显示）</span>') + '</div>' +
              '<div><span class="k">授权</span>' +
              '<button class="btn sm ' + (c.granted ? 'primary' : '') + '" data-act="nbGrantToggle" data-arg="' + esc(c.id) + '">' +
              (c.granted ? '已授权（点击切换为未授权）' : '未授权（点击切换为已授权）') + '</button>' +
              '<span style="font-size:12px;color:#7b8794;margin-left:8px">' +
              (c.granted ? '全司管理者均可在「下属测评结果」看到下属各级团队的分布' : '授权前管理者看不到该九宫格') + '</span></div>' +
              '</div>' +
              '<div class="nb-cells-mini">' +
              [6, 7, 8, 3, 4, 5, 0, 1, 2].map(function (i) {
                return '<span class="' + (shown ? 'on' : '') + '" title="' +
                  (shown ? '格子名称会显示在九宫格中' : '格子名称不在九宫格中显示') + '">' +
                  esc(c.cells[i] || '-') + '</span>';
              }).join('') + '</div>' +
              '</div>';
          }).join('') + '</div>'
          : '<div class="empty">尚未配置九宫格，点击右上角「新建九宫格」开始配置</div>') +
        '</div>';

      var pv = S.nbPv;
      if (pv) {
        var cfg = list().filter(function (c) { return c.id === pv; })[0];
        if (cfg) {
          var rows = allRows();
          h += '<div class="card"><h3>落位预览 · ' + esc(cfg.name) +
            '<span class="more">全公司在职人员 ' + rows.length + ' 人</span></h3>' +
            A.alert('info', '预览口径：<b>全公司在职人员</b>，不区分报告授权状态；管理者在「下属测评结果」中看到的是<b>其可见范围内、且该九宫格已授权</b>的落位结果。') +
            gridHtml(cfg, rows, { showVal: true }) +
            '<div style="display:flex;justify-content:flex-end;margin-top:10px">' + btn('关闭预览', 'nbPvClose') + '</div></div>';
        }
      }

      h += A.alert('info', '<b>配置说明：</b><br>' +
        '· <b>能力维度</b>可选「360 评估结果」（计分口径固定为<b>总分（加权）</b>），也可选「锐途 · 管理能力」「锐途 · 潜力评估」等人才数据源；外部数据源由「数据导入」写入或新建。<br>' +
        '· <b>每个 360 轴都必须明确绑定一套能力模型</b>：选定模型后，测评项目下拉<b>只列出该模型下的项目</b>，能力范围也只列该模型的能力项。' +
        '九宫格的横纵轴标题与落位明细都会标注「基于哪套能力模型」，阅览者一眼能看清口径。<br>' +
        '· <b>不同能力模型的结果不会混用</b>：若所选测评项目基于的模型与轴绑定的模型不一致，系统<b>拒绝取数并提示原因</b>，不会静默把两套模型的结果杂糅在一起比较。<br>' +
        '· <b>分界线</b>：每个维度两条分界值（低/中、中/高），可按<b>职级</b>分别定义 —— 例如主管级与经理级使用不同的分界数值；未单独定义的职级使用默认分界。<br>' +
        '· <b>格子名称</b>：九个格子的名称均可编辑；显示开关只有<b>「显示 / 不显示」两态</b>，整体控制 9 个格子 —— ' +
        '显示则 9 个格子名称全部显示，不显示则全部不显示（默认不显示），不支持单独控制某个格子。<br>' +
        '· <b>启用 / 停用</b>：列表中九宫格名称右侧的按钮<b>单击即可切换</b>；停用后该九宫格不会出现在管理者的「下属测评结果」中。<br>' +
        '· <b>授权</b>：只有「已授权 / 未授权」两种状态，可随时点击切换；<b>一旦授权，全司管理者</b>都能在「下属测评结果」看到自己下属各级团队在该九宫格中的分布；测评管理员始终可见全部九宫格。');
      return h;
    }
  });

  function allRows() {
    return DB.USERS.filter(function (u) { return u.status === '在职' && !HIDDEN_UIDS[u.id]; })
      .map(function (u) { return { uid: u.id, user: u }; });
  }

  /* ---------------- 编辑面板 ---------------- */
  function editorHtml(ed) {
    norm(ed);
    var xr = dimRange(ed.x), yr = dimRange(ed.y);
    var h = '<div class="card" style="border-color:var(--brand-2);box-shadow:0 0 0 2px var(--brand-3)">' +
      '<h3>' + (ed.isNew ? '新建九宫格' : '编辑九宫格 · ' + esc(ed.name)) +
      '<span class="more">' + btn('取消', 'nbCancel', null, 'sm') + '</span></h3>' +
      '<div class="form-row"><label>九宫格名称</label><div class="ctl">' +
      '<input type="text" data-input="nbName" value="' + esc(ed.name) + '" placeholder="如：能力 × 绩效九宫格" style="width:340px"></div></div>' +
      '<div class="grid g2" style="margin-bottom:12px">' + dimEditorHtml('x', ed.x) + dimEditorHtml('y', ed.y) + '</div>';

    /* 分界线 */
    h += '<div style="font-size:13px;color:#52606d;margin:6px 0;font-weight:600">默认分界线（低于第一条为「低」，介于两条之间为「中」，不低于第二条为「高」）</div>' +
      '<div class="grid g2" style="margin-bottom:12px">' +
      '<div class="nb-cut"><span class="k">横轴</span>' +
      '<label>低/中 <input type="number" step="0.01" data-input="nbCutX0" data-change="nbCutX0c" value="' + ed.cuts.x[0] + '" style="width:90px"></label>' +
      '<label>中/高 <input type="number" step="0.01" data-input="nbCutX1" data-change="nbCutX1c" value="' + ed.cuts.x[1] + '" style="width:90px"></label>' +
      '<span class="rg">' + xr.min + '~' + xr.max + xr.unit + '</span></div>' +
      '<div class="nb-cut"><span class="k">纵轴</span>' +
      '<label>低/中 <input type="number" step="0.01" data-input="nbCutY0" data-change="nbCutY0c" value="' + ed.cuts.y[0] + '" style="width:90px"></label>' +
      '<label>中/高 <input type="number" step="0.01" data-input="nbCutY1" data-change="nbCutY1c" value="' + ed.cuts.y[1] + '" style="width:90px"></label>' +
      '<span class="rg">' + yr.min + '~' + yr.max + yr.unit + '</span></div>' +
      '</div>';

    /* 按职级分别定义 */
    var lvKeys = Object.keys(ed.cutsByLevel || {});
    h += '<div style="font-size:13px;color:#52606d;margin:6px 0;font-weight:600">按职级分别定义分界线（可选，未列出的职级使用默认分界）</div>' +
      '<div style="margin-bottom:8px">' +
      (lvKeys.length ? table([{ label: '职级' }, { label: '横轴 低/中' }, { label: '横轴 中/高' }, { label: '纵轴 低/中' }, { label: '纵轴 中/高' }, { label: '操作', act: 1 }],
        lvKeys.map(function (lv) {
          var c = ed.cutsByLevel[lv];
          return [tag(lv, 'info'),
            '<input type="number" step="0.01" data-input="nbLvX0" data-change="nbLvX0c" data-arg="' + esc(lv) + '" value="' + c.x[0] + '" style="width:90px">',
            '<input type="number" step="0.01" data-input="nbLvX1" data-change="nbLvX1c" data-arg="' + esc(lv) + '" value="' + c.x[1] + '" style="width:90px">',
            '<input type="number" step="0.01" data-input="nbLvY0" data-change="nbLvY0c" data-arg="' + esc(lv) + '" value="' + c.y[0] + '" style="width:90px">',
            '<input type="number" step="0.01" data-input="nbLvY1" data-change="nbLvY1c" data-arg="' + esc(lv) + '" value="' + c.y[1] + '" style="width:90px">',
            btn('移除', 'nbLvDel', lv, 'sm danger')];
        })) : '<div style="font-size:12.5px;color:#7b8794">暂未按职级单独定义</div>') + '</div>' +
      '<div class="toolbar"><select id="nb-lv-pick" style="width:160px">' +
      LEVELS.map(function (l) { return '<option value="' + esc(l) + '">' + esc(l) + '</option>'; }).join('') +
      '</select>' + btn('+ 添加职级分界', 'nbLvAdd', null, 'sm') + '</div>';

    /* 格子命名（可编辑）+ 整体显示开关（只有显示 / 不显示两态） */
    h += '<div style="display:flex;align-items:center;gap:10px;margin:10px 0 6px;flex-wrap:wrap">' +
      '<div style="font-size:13px;color:#52606d;font-weight:600">九个格子的名称<span style="font-weight:400;color:#7b8794">（名称可编辑；纵轴自上而下为高 / 中 / 低，横轴自左向右为低 / 中 / 高）</span></div>' +
      '<div class="sp" style="flex:1"></div>' +
      '<span style="font-size:12.5px;color:#7b8794">格子名称显示：</span>' +
      '<button class="btn sm ' + (ed.showNames ? 'primary' : '') + '" data-act="nbShowToggle">' +
      (ed.showNames ? '显示（9 个全部显示）· 点击切换为不显示' : '不显示（默认）· 点击切换为显示') + '</button></div>' +
      '<div class="nb-namegrid">' +
      [6, 7, 8, 3, 4, 5, 0, 1, 2].map(function (i) {
        return '<div class="nb-namecell">' +
          '<input type="text" data-input="nbCell" data-change="nbCellc" data-arg="' + i + '" value="' + esc(ed.cells[i] || '') + '" placeholder="格 ' + (i + 1) + '">' +
          '</div>';
      }).join('') + '</div>' +
      '<div style="font-size:12.5px;color:#7b8794;margin-top:6px">显示开关<b>整体控制 9 个格子</b>：' +
      (ed.showNames ? '当前为<b>显示</b>，9 个格子名称全部显示在九宫格中。' : '当前为<b>不显示</b>（默认），9 个格子名称全部不在九宫格中显示。') +
      '不支持单独控制某个格子。</div>';

    /* 授权：只有两种状态 */
    h += '<div style="font-size:13px;color:#52606d;margin:14px 0 6px;font-weight:600">授权给管理者</div>' +
      '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">' +
      '<button class="btn ' + (ed.granted ? 'primary' : '') + '" data-act="nbGrantEd">' +
      (ed.granted ? '已授权（点击切换为未授权）' : '未授权（点击切换为已授权）') + '</button>' +
      '<span style="font-size:12.5px;color:#7b8794">' +
      (ed.granted ? '全司管理者均可在「下属测评结果」看到自己下属各级团队在该九宫格中的分布'
        : '授权前，任何管理者都看不到该九宫格；授权后全司管理者立即可见') + '</span></div>';

    /* 实时预览 */
    var rows = allRows();
    h += '<div style="margin-top:16px;padding-top:14px;border-top:1px dashed var(--line)">' +
      '<div style="font-size:13px;color:#52606d;margin-bottom:8px;font-weight:600">落位预览（全公司在职人员 ' + rows.length + ' 人，随配置实时变化）</div>' +
      gridHtml(ed, rows, { showVal: true, act: 'nbPickEdit' }) + '</div>';

    h += '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px">' +
      btn('取消', 'nbCancel') + btn('保存九宫格', 'nbSave', null, 'primary') + '</div></div>';
    return h;
  }

  /* ---------------- 动作 ---------------- */
  A.on('nbNew', function () { S.nbEdit = newCfg(); A.render(); });
  A.on('nbEdit', function (id) {
    var c = list().filter(function (x) { return x.id === id; })[0];
    if (!c) return;
    S.nbEdit = JSON.parse(JSON.stringify(c));
    S.nbEdit.isNew = false;
    norm(S.nbEdit);
    A.render();
  });
  A.on('nbCancel', function () { S.nbEdit = null; A.render(); });
  A.on('nbPreview', function (id) { S.nbPv = id; A.render(); });
  A.on('nbPvClose', function () { S.nbPv = null; A.render(); });

  function ed() { return S.nbEdit; }
  A.on('nbName', function (v) { if (ed()) ed().name = v; });
  A.on('nbDimSrc', function (arg, el) {
    var e = ed(); if (!e) return;
    var v = el.value;
    if (v === '360') e[arg] = { src: '360', pid: DB.PROJECT.id, follow: false, modelId: DB.PROJECT.modelId || 'M-LEAD', scope: 'all' };
    else e[arg] = { src: 'ext', key: v.slice(4) };
    /* 换维度后把默认分界调到该维度的合理区间 */
    var r = dimRange(e[arg]);
    var lo = r.min + (r.max - r.min) * 0.4, hi = r.min + (r.max - r.min) * 0.7;
    var rd = function (x) { return r.max <= 5 ? Math.round(x * 100) / 100 : Math.round(x); };
    e.cuts[arg] = [rd(lo), rd(hi)];
    Object.keys(e.cutsByLevel || {}).forEach(function (lv) {
      e.cutsByLevel[lv][arg] = [rd(lo), rd(hi)];
    });
    A.render();
  });
  /* 切换轴所基于的能力模型：项目与能力范围都随之重置到该模型下，杜绝跨模型残留 */
  A.on('nbDimModel', function (arg, el) {
    var e = ed(); if (!e) return;
    var mid = el.value;
    if (!A.model(mid)) return;
    e[arg].modelId = mid;
    e[arg].follow = false;
    e[arg].scope = 'all';
    /* 该模型下的第一个项目作为默认；没有项目则置空（取数时会被模型校验拦下） */
    var cys = cycleList(mid);
    e[arg].pid = cys.length ? cys[cys.length - 1].id : '';
    A.render();
  });
  A.on('nbDimPid', function (arg, el) {
    var e = ed(); if (!e) return;
    if (el.value === 'follow') { e[arg].follow = true; }
    else { e[arg].follow = false; e[arg].pid = el.value; }
    A.render();
  });
  A.on('nbDimScope', function (arg, el) { if (ed()) { ed()[arg].scope = el.value; A.render(); } });

  function setCut(key, v) {
    var e = ed(); if (!e) return;
    var n = parseFloat(v);
    if (isNaN(n)) return;
    var parts = key.match(/^([xy])([01])$/);
    if (!parts) return;
    e.cuts[parts[1]][+parts[2]] = n;
  }
  A.on('nbCutX0', function (v) { setCut('x0', v); });
  A.on('nbCutX1', function (v) { setCut('x1', v); });
  A.on('nbCutY0', function (v) { setCut('y0', v); });
  A.on('nbCutY1', function (v) { setCut('y1', v); });
  /* 输入框失焦（change）后重绘，让落位预览与分界同步；input 事件只改状态不重绘，避免丢失焦点 */
  ['nbCutX0', 'nbCutX1', 'nbCutY0', 'nbCutY1', 'nbLvX0', 'nbLvX1', 'nbLvY0', 'nbLvY1', 'nbCell'].forEach(function (name) {
    A.on(name + 'c', function () { A.render(); });
  });

  A.on('nbLvAdd', function () {
    var e = ed(); if (!e) return;
    var sel = document.getElementById('nb-lv-pick');
    var lv = sel ? sel.value : LEVELS[0];
    if (e.cutsByLevel[lv]) { A.toast('该职级已单独定义分界', 'warn'); return; }
    e.cutsByLevel[lv] = { x: e.cuts.x.slice(), y: e.cuts.y.slice() };
    A.render();
  });
  A.on('nbLvDel', function (lv) {
    var e = ed(); if (!e) return;
    delete e.cutsByLevel[lv];
    A.render();
  });
  function setLvCut(axis, i, lv, v) {
    var e = ed(); if (!e || !e.cutsByLevel[lv]) return;
    var n = parseFloat(v);
    if (isNaN(n)) return;
    e.cutsByLevel[lv][axis][i] = n;
  }
  A.on('nbLvX0', function (arg, el) { setLvCut('x', 0, arg, el.value); });
  A.on('nbLvX1', function (arg, el) { setLvCut('x', 1, arg, el.value); });
  A.on('nbLvY0', function (arg, el) { setLvCut('y', 0, arg, el.value); });
  A.on('nbLvY1', function (arg, el) { setLvCut('y', 1, arg, el.value); });
  A.on('nbCell', function (arg, el) { var e = ed(); if (e) e.cells[+arg] = el.value; });
  /* 格子名称显示开关：只有「显示 / 不显示」两态，整体控制 9 个格子 */
  A.on('nbShowToggle', function () {
    var e = ed(); if (!e) return;
    norm(e);
    e.showNames = !e.showNames;
    A.render();
  });
  /* 启用 / 停用：列表中单击名称右侧按钮即可切换（保存即生效） */
  A.on('nbToggleOn', function (id) {
    var c = list().filter(function (x) { return x.id === id; })[0];
    if (!c) return;
    norm(c);
    c.on = !c.on;
    saveList(list());
    A.logAudit('切换九宫格启用状态', c.name + ' · ' + (c.on ? '已启用' : '已停用'), true);
    A.toast(c.name + '：' + (c.on ? '已启用' : '已停用，管理者将不再看到该九宫格'), 'ok');
    A.render();
  });
  /* 授权状态切换（编辑面板内） */
  A.on('nbGrantEd', function () {
    var e = ed(); if (!e) return;
    norm(e);
    e.granted = !e.granted;
    A.render();
  });
  /* 授权状态切换（列表卡片上，保存即生效） */
  A.on('nbGrantToggle', function (id) {
    var c = list().filter(function (x) { return x.id === id; })[0];
    if (!c) return;
    norm(c);
    c.granted = !c.granted;
    A.logAudit('切换九宫格授权', c.name + ' · ' + (c.granted ? '已授权（全司管理者可见）' : '未授权'), true);
    A.toast(c.name + '：' + (c.granted ? '已授权，全司管理者均可见' : '已取消授权'), 'ok');
    A.render();
  });

  function validate(e) {
    if (!e.name.trim()) return '请填写九宫格名称';
    if (e.x.src === e.y.src && e.x.src === 'ext' && e.x.key === e.y.key) return '横轴与纵轴不能是同一个数据源';
    /* 360 轴必须绑定模型，且所选项目必须属于该模型 —— 杜绝跨模型杂糅 */
    var AXES = [['x', '横轴'], ['y', '纵轴']];
    for (var i = 0; i < AXES.length; i++) {
      var k = AXES[i][0], nm = AXES[i][1], d = e[k];
      if (d.src !== '360') continue;
      if (!d.modelId || !A.model(d.modelId)) return nm + '未选择所基于的能力模型';
      if (!d.pid) return nm + '绑定的「' + A.modelLabel(d.modelId) + '」下暂无测评项目，请先创建该模型下的项目或改选模型';
      var bad = dimProblem(d);
      if (bad) return nm + '：' + bad;
      if (!scopeCodes(d.scope, d.modelId).length) return nm + '的能力范围在该模型下没有对应能力项，请重新选择';
    }
    ['x', 'y'].forEach(function (ax) {
      var c = e.cuts[ax];
      if (!(c[0] < c[1])) throw new Error((ax === 'x' ? '横轴' : '纵轴') + '分界线必须满足「低/中 < 中/高」');
    });
    Object.keys(e.cutsByLevel || {}).forEach(function (lv) {
      ['x', 'y'].forEach(function (ax) {
        var c = e.cutsByLevel[lv][ax];
        if (!(c[0] < c[1])) throw new Error(lv + ' 级的' + (ax === 'x' ? '横轴' : '纵轴') + '分界线必须满足「低/中 < 中/高」');
      });
    });
    if (e.cells.some(function (x) { return !String(x || '').trim(); })) return '请为九个格子都命名';
    return '';
  }
  A.on('nbSave', function () {
    var e = ed(); if (!e) return;
    var msg = '';
    try { msg = validate(e); } catch (err) { msg = err.message; }
    if (msg) { A.toast(msg, 'err'); return; }
    norm(e);
    delete e.grants;
    var arr = list();
    if (e.isNew) {
      e.id = 'NB' + (arr.reduce(function (m, c) {
        var n = parseInt(String(c.id).replace(/\D/g, ''), 10) || 0;
        return Math.max(m, n);
      }, 0) + 1);
      e.created = '2026-12-13';
      e.owner = A.ident().name;
      delete e.isNew;
      arr.push(e);
      A.logAudit('新建九宫格', e.name, true);
      A.toast('已新建九宫格：' + e.name, 'ok');
    } else {
      for (var i = 0; i < arr.length; i++) if (arr[i].id === e.id) { arr[i] = e; break; }
      delete e.isNew;
      A.logAudit('修改九宫格配置', e.name, true);
      A.toast('已保存：' + e.name, 'ok');
    }
    saveList(arr);
    S.nbEdit = null;
    A.render();
  });

  A.on('nbDel', function (id) {
    var c = list().filter(function (x) { return x.id === id; })[0];
    if (!c) return;
    A.confirm('删除九宫格', '将删除「' + esc(c.name) + '」，管理者将不再看到该九宫格。', '确认删除', function () {
      saveList(list().filter(function (x) { return x.id !== id; }));
      if (S.nbPv === id) S.nbPv = null;
      A.logAudit('删除九宫格', c.name, true);
      A.toast('已删除九宫格', 'ok');
      A.render();
    });
  });

  /* 点击格子中的人员 */
  A.on('nbPick', function (uid, el) {
    var cfg = list().filter(function (x) { return x.id === el.getAttribute('data-cfg'); })[0];
    if (!cfg) return;
    var p = locate(cfg, uid), u = A.user(uid);
    var rows = [['部门 / 岗位', esc(u.org + ' · ' + u.pos)], ['职级', esc(u.level)]];
    ['x', 'y'].forEach(function (ax) {
      var d = cfg[ax], nm = ax === 'x' ? '横轴' : '纵轴';
      var mid = dimModelId(d);
      rows.push([nm + '维度', esc(dimLabel(d))]);
      if (mid) rows.push([nm + '基于能力模型', '<b>' + esc(A.modelLabel(mid)) + '</b>']);
      rows.push([nm + '数值', p[ax] == null ? '无数据' : p[ax]]);
      var bad = dimProblem(d);
      if (bad) rows.push([nm + '口径问题', '<span style="color:#c0392b">' + esc(bad) + '</span>']);
    });
    rows.push(['适用分界', '横轴 ' + p.cuts.x.join(' / ') + '　纵轴 ' + p.cuts.y.join(' / ') +
      (p.cuts.custom ? '（' + esc(p.cuts.level) + '级专用）' : '（默认）')]);
    rows.push(['落位', p.cell ? tag(p.cell, 'ok') : tag('未落位（缺少维度数据）', 'gray')]);
    A.modal(esc(u.name) + ' · ' + esc(cfg.name), A.kv(rows), btn('关闭', 'closeModal'));
  });
  A.on('nbPickEdit', function (uid, el) {
    var e = ed(); if (!e) return;
    var p = locate(e, uid), u = A.user(uid);
    A.toast(u.name + '：横轴 ' + (p.x == null ? '—' : p.x) + '，纵轴 ' + (p.y == null ? '—' : p.y) +
      '，落位「' + (p.cell || '未落位') + '」', 'ok');
  });

  global.NineBox = {
    list: list, norm: norm, isGranted: isGranted,
    dimValue: dimValue, dimLabel: dimLabel, dimPid: dimPid, dimRange: dimRange,
    dimModelId: dimModelId, cycleModelId: cycleModelId, dimProblem: dimProblem,
    scopeCodes: scopeCodes, dimModelBadge: dimModelBadge,
    locate: locate, place: place, band: band, cutsOf: cutsOf,
    visibleTo: visibleTo, authedList: authedList, gridHtml: gridHtml
  };
})(window);
