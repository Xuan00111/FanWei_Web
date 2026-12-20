/* ============================================================
   基础配置与系统管理：用户权限 / 组织人员 / 能力模型 / 题本 / 审计日志 / 系统设置
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App, DB = global.DB, S = A.S, V = global.Compare;
  var esc = A.esc, btn = A.btn, link = A.link, tag = A.tag, table = A.table;

  /* ---------------- 用户与权限 ---------------- */
  A.route('users', {
    render: function () {
      var rows = DB.USERS.map(function (u) {
        var roles = [];
        if (u.id === 'u13') roles.push('HR（测评管理员）');
        if (u.id === 'u14') roles.push('超级管理员');
        if (['u1', 'u6', 'u7'].indexOf(u.id) >= 0) roles.push('上级');
        if (['u2', 'u3', 'u4', 'u5', 'u8', 'u9', 'u10', 'u11', 'u12'].indexOf(u.id) >= 0) roles.push('被评价者');
        if (u.id !== 'u13' && u.id !== 'u14') roles.push('评价人');
        return [esc(u.name) + ' <span class="mono" style="color:#7b8794">' + u.no + '</span>', esc(u.org), esc(u.pos), esc(u.level),
          u.status === '在职' ? tag('在职', 'ok') : tag('离职', 'gray'),
          roles.map(function (r) { return tag(r, r === 'HR（测评管理员）' || r === '超级管理员' ? 'info' : 'gray'); }).join(' '),
          btn('角色授权', 'openUser', u.id, 'sm')];
      });
      return A.pageHead('用户与权限', '账号来源于点想数据中台（SSO），系统仅维护角色与数据范围',
        btn('角色与权限配置', 'go', 'roles') + btn('同步组织人员', 'go', 'org-sync')) +
        A.alert('info', '<div><b>权限设计要点：</b><br>' +
          '· 权限<b>默认最小化</b>，"查看原始答卷"等敏感权限单独开关且记入审计日志<br>' +
          '· 上级只能看到<b>直接下属</b>的数据，不能跨部门<br>' +
          '· 评价人端<b>绝对隔离</b>：只能看到分配给自己的任务<br>' +
          '· 360 中一个人同时是上级+被评价者+评价人是常态，<b>角色是多对多</b>，不能按"一人一角色"设计</div>') +
        '<div class="card">' + table([
          { label: '姓名 / 工号' }, { label: '部门' }, { label: '岗位' }, { label: '层级' }, { label: '状态' }, { label: '角色' }, { label: '操作', act: 1 }
        ], rows) + '</div>';
    }
  });
  A.on('openUser', function (uid) { A.go('user-detail', { id: uid }); });

  A.route('user-detail', {
    render: function (p) {
      var u = A.user(p.id || 'u13');
      var perms = [
        ['查看原始答卷', true, '敏感：开启后每次查看记入审计日志'],
        ['导出报告与原始数据', true, '敏感：每次导出记入审计日志'],
        ['审核规则豁免申请', true, '敏感：通过后该被评价者可正常开展360测评'],
        ['编辑报告得分与内容', true, '敏感：授权前编辑，保留修改痕迹'],
        ['查看跨部门数据', false, '默认关闭'],
        ['删除测评数据', false, '默认关闭，仅超级管理员可申请']
      ];
      return A.crumb([['用户与权限', 'users'], [u.name, null]]) +
        A.pageHead(esc(u.name), esc(u.org) + ' · ' + esc(u.pos) + ' ｜ 工号 ' + u.no,
          btn('返回', 'go', 'users') + btn('保存', 'saveUser', u.id, 'primary')) +
        '<div class="grid g2">' +
        '<div class="card"><h3>基本信息（来自数据中台，只读）</h3>' + A.kv([
          ['姓名', esc(u.name)], ['工号', u.no], ['部门', esc(u.org)], ['岗位', esc(u.pos)],
          ['层级', esc(u.level)], ['状态', u.status], ['登录方式', '泛微 OA 单点登录（SSO）']
        ]) + '</div>' +
        '<div class="card"><h3>角色授权</h3>' +
        '<div style="font-size:13.5px;margin-bottom:10px">' +
        ['HR（测评管理员）', 'HR专员', '上级', '被评价者', '评价人', '超级管理员'].map(function (r, i) {
          var on = (u.id === 'u13' && r === 'HR（测评管理员）') || (u.id === 'u14' && r === '超级管理员') ||
            (['u1', 'u6', 'u7'].indexOf(u.id) >= 0 && r === '上级') || (u.id !== 'u13' && u.id !== 'u14' && r === '评价人');
          return '<label class="inline" style="margin-right:14px"><input type="checkbox" ' + (on ? 'checked' : '') + '> ' + r + '</label>';
        }).join('') + '</div>' +
        '<div class="form-row"><label>数据范围</label><div class="ctl"><select>' +
        '<option>全部项目、全部人员</option><option>指定项目</option><option>直接下属</option><option>本人</option></select></div></div>' +
        '<hr class="sep"><div style="font-size:13px;color:#52606d;margin-bottom:6px">敏感权限（单独开关）</div>' +
        perms.map(function (x) {
          return '<label class="inline" style="display:flex;margin-bottom:6px;font-size:13.5px">' +
            '<input type="checkbox" ' + (x[1] ? 'checked' : '') + '> <b>' + esc(x[0]) + '</b>' +
            '<span style="color:#7b8794;margin-left:8px;font-size:12.5px">' + esc(x[2]) + '</span></label>';
        }).join('') + '</div></div>';
    }
  });
  A.on('saveUser', function (uid) {
    A.logAudit('修改用户角色权限', A.uname(uid), true);
    A.toast('权限已保存，操作已记入审计日志', 'ok');
    A.go('users');
  });

  A.route('roles', {
    render: function () {
      return A.crumb([['用户与权限', 'users'], ['角色与权限配置', null]]) +
        A.pageHead('角色与权限配置', '权限矩阵 · 数据范围 · 敏感权限') +
        DB.ROLES.map(function (r) {
          return '<div class="card"><h3>' + esc(r.name) + tag(r.users + ' 人', 'gray') + '</h3>' +
            '<div style="font-size:13px;color:#52606d;margin-bottom:10px">数据范围：' + esc(r.scope) + '</div>' +
            '<div style="display:flex;flex-wrap:wrap;gap:8px">' +
            Object.keys(r.perms).map(function (k) {
              var on = r.perms[k];
              return '<label class="inline" style="border:1px solid ' + (on ? '#c5d8ec' : '#e1e7ee') + ';background:' + (on ? '#eef3f9' : '#fafbfc') +
                ';border-radius:14px;padding:3px 10px;font-size:13px"><input type="checkbox" ' + (on ? 'checked' : '') + '> ' + esc(k) + '</label>';
            }).join('') + '</div></div>';
        }).join('');
    }
  });

  /* ---------------- 组织与人员 ---------------- */
  A.route('org', {
    render: function () {
      var sel = S.orgSel || '一工厂';
      var list = DB.USERS.filter(function (u) { return !S.orgSel || u.org.indexOf(sel) >= 0; });
      return A.pageHead('组织与人员', '数据来源：点想数据中台（每日 02:00 增量同步 + 手动触发）',
        btn('同步差异报告', 'go', 'org-sync') + btn('立即同步', 'syncNow', null, 'primary')) +
        '<div class="grid" style="grid-template-columns:250px 1fr">' +
        '<div class="card"><h3>组织架构</h3><div class="tree">' + treeHtml(DB.ORG, 0) + '</div></div>' +
        '<div class="card"><h3>人员列表（' + list.length + '）' + (S.orgSel ? '<span class="more">' + btn('显示全部', 'clearOrg', null, 'sm') + '</span>' : '') + '</h3>' +
        table([{ label: '工号' }, { label: '姓名' }, { label: '部门' }, { label: '岗位' }, { label: '层级' }, { label: '状态' }],
          list.map(function (u) {
            return [u.no, esc(u.name), esc(u.org), esc(u.pos), esc(u.level),
              u.status === '在职' ? tag('在职', 'ok') : tag('离职', 'gray')];
          })) + '</div></div>';
    }
  });
  function treeHtml(nodes, lv) {
    return nodes.map(function (n) {
      var has = n.children && n.children.length;
      var on = S.orgSel === n.name;
      return '<div class="' + (lv ? 'children' : '') + '">' +
        '<div class="node' + (on ? ' on' : '') + '" data-act="selOrg" data-arg="' + esc(n.name) + '">' +
        (has ? '▾' : '·') + ' ' + esc(n.name) + '</div>' +
        (has ? treeHtml(n.children, lv + 1) : '') + '</div>';
    }).join('');
  }
  A.on('selOrg', function (name) { S.orgSel = S.orgSel === name ? '' : name; A.render(); });
  A.on('clearOrg', function () { S.orgSel = ''; A.render(); });
  A.on('syncNow', function () {
    A.confirm('立即同步', '将从点想数据中台拉取最新组织架构与人员信息。<br><span style="font-size:13px;color:#7b8794">同步不会自动删除已存在的测评数据，离职人员将标记为"离职"。</span>',
      '开始同步', function () {
        A.logAudit('同步组织人员', '点想数据中台 → 系统');
        A.toast('同步完成：新增 3 人，变更 5 人，离职 2 人', 'ok');
        A.go('org-sync');
      });
  });

  A.route('org-sync', {
    render: function () {
      return A.crumb([['组织与人员', 'org'], ['同步差异报告', null]]) +
        A.pageHead('同步差异报告', '本次同步时间：2026-12-11 11:05 ｜ 来源：点想数据中台') +
        '<div class="grid g3" style="margin-bottom:14px">' +
        A.stat(3, '新增人员', '需确认是否纳入测评范围') +
        A.stat(5, '信息变更', '部门/岗位/层级变更') +
        A.stat(2, '离职人员', '自动标记，不参与新测评') + '</div>' +
        '<div class="card"><h3>新增人员</h3>' +
        table([{ label: '工号' }, { label: '姓名' }, { label: '部门' }, { label: '岗位' }, { label: '层级' }, { label: '处理', act: 1 }],
          [['10301', '刘强', '一工厂', '主管', '主管'], ['10305', '何静', '二工厂', '主管', '主管'], ['10312', '郑凯', '三工厂一班', '班组长', '组长']].map(function (r) {
            return [r[0], esc(r[1]), esc(r[2]), esc(r[3]), esc(r[4]), btn('纳入本项目', 'noop', null, 'sm') + ' ' + btn('忽略', 'noop', null, 'sm')];
          })) + '</div>' +
        '<div class="card"><h3>信息变更</h3>' +
        table([{ label: '工号' }, { label: '姓名' }, { label: '变更字段' }, { label: '原值' }, { label: '新值' }, { label: '影响', act: 1 }],
          [['10045', '王建国', '岗位', '副主管', '主管', '层级变更，评价关系需复核'],
            ['10210', '孙伟', '部门', '一工厂二班', '一工厂一班', '上级不变'],
            ['10088', '李敏', '岗位', '主管', '高级主管', '层级变更，评价关系需复核'],
            ['10231', '郑涛', '岗位', '副班组长', '班组长', '无'],
            ['10051', '赵强', '部门', '二工厂', '一工厂', '上级变更，评价关系需重新指定']].map(function (r) {
            return [r[0], esc(r[1]), esc(r[2]), esc(r[3]), esc(r[4]),
              r[5].indexOf('复核') >= 0 || r[5].indexOf('重新') >= 0 ? tag(r[5], 'warn') : esc(r[5])];
          })) +
        A.alert('warn', '⚠ <b>层级或上级变更会影响评价关系</b>（例如原上级已不是直接上级）。系统不会自动修改已生效的评价关系，需 HR 确认后处理。') + '</div>' +
        '<div class="card"><h3>离职人员</h3>' +
        table([{ label: '工号' }, { label: '姓名' }, { label: '部门' }, { label: '岗位' }, { label: '处理方式' }],
          [['10255', '马超', '二工厂一班', '班组长', '自动标记离职；未完成的作答任务标记失效；历史数据保留'],
            ['10277', '周涛', '三工厂一班', '班组长', '自动标记离职；未完成的作答任务标记失效；历史数据保留']].map(function (r) {
            return [r[0], esc(r[1]), esc(r[2]), esc(r[3]), esc(r[4])];
          })) + '</div>';
    }
  });

  /* ---------------- 能力模型（多套） ---------------- */
  /* 当前正在维护的模型；默认取第一套 */
  function curModel() {
    var ms = A.models();
    var m = A.model(S.modelId) || ms[0];
    if (!m) return null;
    S.modelId = m.id;
    return m;
  }
  A.route('model', {
    render: function () {
      var ms = A.models();
      var m = curModel();
      if (!m) return A.pageHead('能力模型管理') + '<div class="empty">尚未配置能力模型</div>';
      var dims = m.dims;
      var sel = S.modelSel && A.compIn(m.id, S.modelSel).code !== S.modelSel ? '' : (S.modelSel || '');
      if (!sel) {
        var first = dims[0] && dims[0].items[0];
        sel = first ? first.code : '';
      }
      var c = A.compIn(m.id, sel);
      var qbs = A.qbanks().filter(function (q) { return q.modelId === m.id; });

      var h = A.pageHead('能力模型管理', '企业可并存<b>多套能力模型</b>（如生产序列 / 职能序列）；每套模型独立维护维度与能力项，可单独启用或停用',
        btn('下载导入模板', 'miTpl') + btn('导入能力模型', 'importModel') + btn('新建能力模型', 'addModel', null, 'primary'));

      /* 模型列表：切换维护对象 + 启用/停用 */
      h += '<div class="card"><h3>已配置的能力模型<span class="more">共 ' + ms.length + ' 套 · 点击名称切换维护对象</span></h3>' +
        '<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">' +
        ms.map(function (x) {
          var nComp = x.dims.reduce(function (a, d) { return a + d.items.length; }, 0);
          var xq = A.qbanks().filter(function (q) { return q.modelId === x.id; });
          return '<div class="node' + (x.id === m.id ? ' on' : '') + '" data-act="selModel" data-arg="' + esc(x.id) + '" ' +
            'style="border:1px solid var(--line);border-radius:8px;padding:10px 12px;cursor:pointer">' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<b>' + esc(x.name) + '</b>' + tag(x.ver, 'info') +
            (x.on ? tag('已启用', 'ok') : tag('已停用', 'gray')) +
            /* 导入题本：放在模型名称右侧，导入时默认绑定该模型 */
            btn('导入题本', 'qbankImport', x.id, 'sm') +
            '<span style="margin-left:auto"></span></div>' +
            '<div style="font-size:12.5px;color:#7b8794;margin-top:4px">' + esc(x.desc || '') + '</div>' +
            '<div style="font-size:12.5px;color:#52606d;margin-top:6px">' +
            dims2(nComp, x.dims.length, xq) + '</div>' +
            '<div style="margin-top:8px;display:flex;gap:6px">' +
            btn(x.on ? '停用' : '启用', 'toggleModel', x.id, 'sm' + (x.on ? '' : ' primary')) +
            btn('编辑信息', 'editModel', x.id, 'sm') + '</div></div>';
        }).join('') + '</div>' +
        A.alert('info', '<b>多套模型并存：</b>每套模型有自己独立的维度、能力项与 BARS；<b>停用</b>后该模型不可再用于新项目（已有项目与历史数据不受影响）。' +
        '不同模型的能力项编码互不通用，因此<b>不同模型的 360 结果不可直接比较</b> —— 九宫格等跨人分析会按模型隔离。') + '</div>';

      h += A.alert('info', '<div><b>当前维护：' + esc(A.modelLabel(m.id)) + '</b>（' + esc(m.seq || '') + '）<br>' +
        '<b>能力大维度：</b>HR 可新增、重命名大维度标签，能力项归属到大维度下。<br>' +
        '<b>已发布题本所引用的能力项</b>不可删除，改名会影响历史报告展示，请谨慎操作。</div>') +
        '<div class="grid" style="grid-template-columns:320px 1fr">' +
        '<div class="card"><h3>能力结构<span class="more">' + btn('新增能力维度', 'addDim', null, 'sm') + '</span></h3>' + dims.map(function (d, di) {
          return '<div style="margin-bottom:12px"><div style="display:flex;align-items:center;gap:6px;margin-bottom:4px">' +
            '<span style="font-size:12.5px;color:#7b8794">' + esc(d.dim) + '</span>' +
            '<span class="tag gray">' + d.items.length + ' 项</span>' +
            '<span style="margin-left:auto">' + A.link('重命名', 'renameDim', di) + ' ' + A.link('新增能力项', 'addComp', d.dim) + '</span></div>' +
            d.items.map(function (it) {
              return '<div class="node' + (it.code === sel ? ' on' : '') + '" data-act="selComp" data-arg="' + it.code + '" style="padding:6px 8px;border-radius:4px;cursor:pointer">' +
                '<span class="mono" style="color:#7b8794">' + it.code + '</span> ' + esc(it.name) + '</div>';
            }).join('') + '</div>';
        }).join('') +
        '<div style="border-top:1px dashed #cfd8e3;padding-top:10px">' + btn('+ 新增能力维度', 'addDim', null, 'sm') + '</div></div>' +
        '<div class="card"><h3>' + esc(c.name) + ' <span class="mono" style="color:#7b8794">' + c.code + '</span>' +
        '<span class="more">' + tag(A.dimIn(m.id, c.code), 'info') + ' ' + btn('编辑', 'editComp', c.code, 'sm') + '</span></h3>' +
        A.kv([['所属能力模型', esc(A.modelLabel(m.id))],
          ['能力描述', esc(c.desc)],
          ['所属大维度', esc(A.dimIn(m.id, c.code))],
          ['关联题目', qbs.reduce(function (a, q) { return a + q.qbank.filter(function (x) { return x.comp === c.code; }).length; }, 0) + ' 道（' + qbs.length + ' 个题本合计）'],
          ['BARS 锚定', '已配置（1/3/5 分行为描述）'],
          ['适用层级', m.seq === '职能序列' ? '职能序列管理者' : '组长 / 主管 / 经理 / 总监']]) +
        '<div style="margin-top:12px;font-size:13px;color:#52606d;margin-bottom:6px"><b>行为锚定（BARS）</b></div>' +
        [5, 3, 1].map(function (lv) {
          return '<div style="font-size:13.5px;margin-bottom:6px"><b style="color:#1f4e79">' + lv + ' 分：</b>' + esc((m.bars[c.code] || {})[lv] || '（待配置）') + '</div>';
        }).join('') +
        '<div style="margin-top:12px;font-size:13px;color:#52606d;margin-bottom:6px"><b>关联题目</b></div>' +
        (qbs.length ? qbs.map(function (q) {
          return '<div style="margin-bottom:10px"><div style="font-size:12.5px;color:#7b8794;margin-bottom:4px">' +
            esc(A.qbankLabel(q.id)) + (q.on ? '' : ' · 已停用') + '</div>' +
            q.qbank.map(function (x, i) { return x.comp === c.code ? { q: x, i: i } : null; }).filter(Boolean).map(function (x) {
              return '<div style="font-size:13.5px;padding:6px 0;border-bottom:1px dashed #e1e7ee">' +
                '<span class="mono" style="color:#7b8794">Q' + (x.i + 1) + '</span>　' + esc(x.q.stem) + '。</div>';
            }).join('') + '</div>';
        }).join('') : '<div class="hint">该模型下暂无题本</div>') + '</div></div>';
      return h;
    }
  });
  function dims2(nComp, nDim, qbs) {
    return nDim + ' 个维度 · ' + nComp + ' 个能力项 · ' + qbs.length + ' 个题本';
  }
  A.on('selModel', function (id, el) {
    /* 点在「启用/停用」「编辑信息」「导入题本」按钮上时不切换维护对象（按钮自身的事件优先） */
    if (el && el.closest && el.closest('[data-act="toggleModel"],[data-act="editModel"],[data-act="qbankImport"]')) return;
    S.modelId = id; S.modelSel = ''; A.render();
  });
  /* 导入题本入口：入口在模型名称右侧，进入后默认绑定该模型（仍可在页面内改选） */
  A.on('qbankImport', function (modelId) {
    S.qbi = { modelId: modelId || (curModel() ? curModel().id : ''), file: null, rows: null, errs: [], ok: false,
      parsed: false, err: '', name: '', ver: 'V1.0', scope: '', sheet: '' };
    A.go('qbank-import');
  });
  A.on('toggleModel', function (id) {
    var m = A.model(id);
    if (!m) return;
    if (m.on) {
      var used = A.qbanks().filter(function (q) { return q.modelId === id && q.on; });
      if (used.length) {
        A.toast('该模型下仍有 ' + used.length + ' 个启用中的题本，请先停用题本', 'err');
        return;
      }
    }
    m.on = !m.on;
    A.logAudit(m.on ? '启用能力模型' : '停用能力模型', A.modelLabel(id));
    A.toast(A.modelLabel(id) + (m.on ? ' 已启用' : ' 已停用，不可再用于新项目'), m.on ? 'ok' : 'warn');
    A.render();
  });
  A.on('addModel', function () {
    A.modal('新建能力模型',
      '<div class="form-row"><label>模型名称</label><div class="ctl"><input type="text" id="am-name" placeholder="如：营销序列能力模型"></div></div>' +
      '<div class="form-row"><label>版本</label><div class="ctl"><input type="text" id="am-ver" value="V1.0"></div></div>' +
      '<div class="form-row"><label>适用序列</label><div class="ctl"><input type="text" id="am-seq" placeholder="如：营销序列"></div></div>' +
      '<div class="form-row"><label>模型说明</label><div class="ctl"><textarea id="am-desc" placeholder="选填"></textarea></div></div>' +
      '<div class="form-row"><label>初始维度</label><div class="ctl"><input type="text" id="am-dim" value="通用能力" placeholder="首个维度名称，可稍后继续添加"></div></div>' +
      A.alert('info', '新建后该模型<b>默认启用</b>，能力项编码在模型内唯一（建议用与其它模型不同的前缀，如 M1、M2，避免跨模型混淆）。'),
      btn('取消', 'closeModal') + btn('创建', 'saveModel', null, 'primary'));
  });
  A.on('saveModel', function () {
    var name = document.getElementById('am-name').value.trim();
    var ver = document.getElementById('am-ver').value.trim() || 'V1.0';
    var dim = document.getElementById('am-dim').value.trim() || '通用能力';
    if (!name) { A.toast('请填写模型名称', 'err'); return; }
    if (A.models().some(function (x) { return x.name === name; })) { A.toast('已存在同名能力模型', 'err'); return; }
    var id = 'M-' + name.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() + '-' + (A.models().length + 1);
    var m = { id: id, name: name, ver: ver, on: true,
      seq: document.getElementById('am-seq').value.trim(),
      owner: A.ident().name, updated: '2026-12-16',
      desc: document.getElementById('am-desc').value.trim(),
      dims: [{ dim: dim, items: [] }], bars: {} };
    DB.MODELS.push(m);
    S.modelId = id; S.modelSel = '';
    A.logAudit('新建能力模型', name + ' ' + ver);
    A.closeModal();
    A.toast('已新建能力模型：' + name + ' ' + ver, 'ok');
    A.render();
  });
  A.on('editModel', function (id) {
    var m = A.model(id);
    if (!m) return;
    A.modal('编辑能力模型信息 · ' + esc(m.name),
      '<div class="form-row"><label>模型名称</label><div class="ctl"><input type="text" id="em-name" value="' + esc(m.name) + '"></div></div>' +
      '<div class="form-row"><label>版本</label><div class="ctl"><input type="text" id="em-ver" value="' + esc(m.ver) + '"></div></div>' +
      '<div class="form-row"><label>适用序列</label><div class="ctl"><input type="text" id="em-seq" value="' + esc(m.seq || '') + '"></div></div>' +
      '<div class="form-row"><label>模型说明</label><div class="ctl"><textarea id="em-desc">' + esc(m.desc || '') + '</textarea></div></div>',
      btn('取消', 'closeModal') + btn('保存', 'saveModelEdit', id, 'primary'));
  });
  A.on('saveModelEdit', function (id) {
    var m = A.model(id);
    if (!m) return;
    var name = document.getElementById('em-name').value.trim();
    if (!name) { A.toast('请填写模型名称', 'err'); return; }
    m.name = name;
    m.ver = document.getElementById('em-ver').value.trim() || m.ver;
    m.seq = document.getElementById('em-seq').value.trim();
    m.desc = document.getElementById('em-desc').value.trim();
    m.updated = '2026-12-16';
    A.logAudit('编辑能力模型', A.modelLabel(id));
    A.closeModal();
    A.toast('模型信息已保存', 'ok');
    A.render();
  });
  A.on('selComp', function (c) { S.modelSel = c; A.render(); });
  A.on('addDim', function () {
    A.modal('新增能力维度（大维度标签）',
      '<div class="form-row"><label>所属模型</label><div class="ctl"><input type="text" value="' + esc(A.modelLabel(curModel().id)) + '" readonly></div></div>' +
      '<div class="form-row"><label>维度名称</label><div class="ctl"><input type="text" id="dm-name" placeholder="如：领导力 / 数字化能力 / 质量意识"></div></div>' +
      '<div class="form-row"><label>维度说明</label><div class="ctl"><textarea id="dm-desc" placeholder="选填，用于说明该维度的范围"></textarea></div></div>' +
      A.alert('info', '维度标签用于能力项归类与报告展示，HR 可随时新增或重命名。'),
      btn('取消', 'closeModal') + btn('保存', 'saveDim', null, 'primary'));
  });
  A.on('saveDim', function () {
    var name = document.getElementById('dm-name').value.trim();
    if (!name) { A.toast('请填写维度名称', 'err'); return; }
    var m = curModel();
    if (m.dims.some(function (d) { return d.dim === name; })) { A.toast('该模型下已存在同名维度', 'err'); return; }
    m.dims.push({ dim: name, items: [] });
    A.logAudit('新增能力维度', A.modelLabel(m.id) + ' · ' + name);
    A.closeModal();
    A.toast('能力维度已添加', 'ok');
    A.render();
  });
  A.on('renameDim', function (i) {
    var m = curModel();
    var d = m.dims[i];
    A.modal('重命名能力维度',
      '<div class="form-row"><label>所属模型</label><div class="ctl"><input type="text" value="' + esc(A.modelLabel(m.id)) + '" readonly></div></div>' +
      '<div class="form-row"><label>原名称</label><div class="ctl"><input type="text" value="' + esc(d.dim) + '" readonly></div></div>' +
      '<div class="form-row"><label>新名称</label><div class="ctl"><input type="text" id="rd-name" value="' + esc(d.dim) + '"></div></div>' +
      A.alert('warn', '⚠ 重命名会影响历史报告中的维度展示，请谨慎操作并记录变更原因。'),
      btn('取消', 'closeModal') + btn('保存', 'saveRenameDim', i, 'primary'));
  });
  A.on('saveRenameDim', function (i) {
    var name = document.getElementById('rd-name').value.trim();
    if (!name) { A.toast('请填写新名称', 'err'); return; }
    var m = curModel();
    var old = m.dims[i].dim;
    m.dims[i].dim = name;
    A.logAudit('重命名能力维度', A.modelLabel(m.id) + ' · ' + old + ' → ' + name);
    A.closeModal();
    A.toast('维度已重命名', 'ok');
    A.render();
  });
  A.on('editComp', function (code) {
    var m = curModel();
    var c = A.compIn(m.id, code);
    A.modal('编辑能力项 · ' + esc(c.name),
      '<div class="form-row"><label>所属模型</label><div class="ctl"><input type="text" value="' + esc(A.modelLabel(m.id)) + '" readonly></div></div>' +
      '<div class="form-row"><label>所属大维度</label><div class="ctl"><select id="ec-dim">' +
      m.dims.map(function (d) { return '<option' + (d.dim === A.dimIn(m.id, code) ? ' selected' : '') + '>' + esc(d.dim) + '</option>'; }).join('') +
      '</select></div></div>' +
      '<div class="form-row"><label>能力项名称</label><div class="ctl"><input type="text" id="ec-name" value="' + esc(c.name) + '"></div></div>' +
      '<div class="form-row"><label>能力描述</label><div class="ctl"><textarea id="ec-desc">' + esc(c.desc) + '</textarea></div></div>',
      btn('取消', 'closeModal') + btn('保存', 'saveCompEdit', code, 'primary'));
  });
  A.on('saveCompEdit', function (code) {
    var name = document.getElementById('ec-name').value.trim();
    if (!name) { A.toast('请填写能力项名称', 'err'); return; }
    var dim = document.getElementById('ec-dim').value;
    var m = curModel();
    var it = null, from = null;
    m.dims.forEach(function (d) {
      d.items.forEach(function (x) { if (x.code === code) { it = x; from = d; } });
    });
    if (!it) return;
    it.name = name;
    it.desc = document.getElementById('ec-desc').value;
    if (from.dim !== dim) {
      from.items = from.items.filter(function (x) { return x.code !== code; });
      m.dims.forEach(function (d) { if (d.dim === dim) d.items.push(it); });
    }
    A.logAudit('编辑能力项', A.modelLabel(m.id) + ' · ' + code + ' ' + name);
    A.closeModal();
    A.toast('能力项已保存', 'ok');
    A.render();
  });
  A.on('addComp', function (dimArg) {
    var m = curModel();
    A.modal('新增能力项',
      '<div class="form-row"><label>所属模型</label><div class="ctl"><input type="text" value="' + esc(A.modelLabel(m.id)) + '" readonly></div></div>' +
      '<div class="form-row"><label>所属维度</label><div class="ctl"><select id="mc-dim">' +
      m.dims.map(function (d) { return '<option' + (d.dim === dimArg ? ' selected' : '') + '>' + esc(d.dim) + '</option>'; }).join('') +
      '</select></div></div>' +
      '<div class="form-row"><label>能力项编码</label><div class="ctl"><input type="text" id="mc-code" placeholder="如 C10 / F7（模型内唯一）"></div></div>' +
      '<div class="form-row"><label>能力项名称</label><div class="ctl"><input type="text" id="mc-name" placeholder="如 变更管理"></div></div>' +
      '<div class="form-row"><label>能力描述</label><div class="ctl"><textarea id="mc-desc"></textarea></div></div>',
      btn('取消', 'closeModal') + btn('保存', 'saveComp', null, 'primary'));
  });
  A.on('saveComp', function () {
    var code = document.getElementById('mc-code').value.trim();
    var name = document.getElementById('mc-name').value.trim();
    if (!code || !name) { A.toast('请填写编码与名称', 'err'); return; }
    var m = curModel();
    if (A.modelCodes(m.id).indexOf(code) >= 0) { A.toast('该模型内已存在能力项编码 ' + code, 'err'); return; }
    var dim = document.getElementById('mc-dim').value;
    var hit = false;
    m.dims.forEach(function (d) { if (d.dim === dim) { d.items.push({ code: code, name: name, desc: document.getElementById('mc-desc').value }); hit = true; } });
    if (!hit) { A.toast('请先选择所属维度', 'err'); return; }
    m.bars[code] = { 1: '（待配置）', 3: '（待配置）', 5: '（待配置）' };
    A.logAudit('新增能力项', A.modelLabel(m.id) + ' · ' + code + ' ' + name);
    A.closeModal();
    A.toast('能力项已添加', 'ok');
    A.render();
  });
  /* ---------------- 题本管理（按模型分版本） ---------------- */
  /* 当前维护的题本；默认取第一个启用中的题本 */
  function curQbank() {
    var qs = A.qbanks();
    var q = A.qbank(S.qbId) || qs.filter(function (x) { return x.on; })[0] || qs[0];
    if (q) S.qbId = q.id;
    return q || null;
  }
  A.route('qbank', {
    render: function () {
      var tab = S.qbTab || 'list';
      var h = A.pageHead('题本管理', '题本<b>内容由咨询顾问交付</b>，系统负责承载、配置、版本与预览；<b>每个题本绑定一套能力模型</b>，同一模型下可并存多个版本。' +
        '<b>导入题本 / 新建题本版本</b>等操作都挂在<b>对应模型名称的右侧</b>，避免混淆导入到哪套模型') +
        '<div class="tabs">' +
        [['list', '题本列表'], ['detail', '题目维护']].map(function (x) {
          return '<div class="tab' + (tab === x[0] ? ' on' : '') + '" data-act="qbTab" data-arg="' + x[0] + '">' + x[1] + '</div>';
        }).join('') + '</div>';

      if (tab === 'list') {
        /* 按模型分组展示，一眼看清"哪个题本属于哪套模型" */
        h += A.alert('info', '<b>题本与能力模型的关系：</b>每个题本<b>绑定且仅绑定一套能力模型</b>；新建测评项目时<b>选择题本即等于绑定其背后的能力模型</b>，' +
          '因此该项目的 360 结果只属于这一套模型，不会与其他模型的结果混在一起。题本可单独<b>启用 / 停用</b>，停用后不可用于新项目。') +
          A.models().map(function (m) {
            var qs = A.qbanks().filter(function (q) { return q.modelId === m.id; });
            return '<div class="card"><h3>' + esc(A.modelLabel(m.id)) +
              /* 导入题本 / 新建版本：挂在模型名称右侧，作用范围明确就是这一套模型 */
              btn('导入题本', 'qbankImport', m.id, 'sm') + ' ' + btn('新建题本版本', 'addQbank', m.id, 'sm') +
              '<span class="more">' + (m.on ? tag('模型已启用', 'ok') : tag('模型已停用', 'gray')) + ' · ' + qs.length + ' 个题本</span></h3>' +
              (qs.length ? table([
                { label: '题本名称' }, { label: '版本' }, { label: '状态' }, { label: '题目数', num: 1 }, { label: '适用对象' },
                { label: '来源' }, { label: '更新时间' }, { label: '操作', act: 1 }
              ], qs.map(function (q) {
                return [esc(q.name), esc(q.ver), q.on ? tag('已启用', 'ok') : tag('已停用', 'gray'),
                  q.qbank.length + ' + ' + q.openQ.length + ' 开放题', esc(q.scope || ''),
                  tag(q.from || '顾问交付', 'info'), esc(q.updated || ''),
                  btn('查看题目', 'qbView', q.id, 'sm') + ' ' +
                  btn('预览', 'qbPreview', q.id, 'sm') + ' ' +
                  btn('复制为新版本', 'copyQbank', q.id, 'sm') + ' ' +
                  btn(q.on ? '停用' : '启用', 'toggleQbank', q.id, 'sm' + (q.on ? ' danger' : ' primary'))];
              })) : '<div class="empty">该模型下暂无题本，可点击该模型名称右侧的「导入题本」或「新建题本版本」</div>') + '</div>';
          }).join('') +
          A.alert('warn', '⚠ <b>已发布的题本不可直接修改</b>（否则已作答数据将无法对应）。如需调整题目，请复制为新版本，新版本仅可用于新项目。') +
          A.alert('info', '<div><b>IT 需实现的承载能力：</b>题目 CRUD / 批量导入与校验 / BARS 锚定维护 / 题目排序与必答设置 / 版本管理 / 作答效果预览。<br>' +
          '<b>题本口径：</b>自评与他评使用<b>完全相同</b>的题本（题干为行为描述，不做人称称谓区分）；<b>全部题目必答，题本中不设"无法评价"项</b>。<br>' +
          '<b>不需要 IT 做的：</b>题目措辞优化、题目质量分析（区分度/难度计算）、题本评审流程——这些由咨询顾问负责。</div>');
      } else {
        var qb = curQbank();
        if (!qb) return h + '<div class="empty">暂无题本</div>';
        var m = A.model(qb.modelId);
        var f = S.qbComp || 'all';
        var qlist = qb.qbank.map(function (q, i) { return { id: 'Q' + (i + 1), no: i + 1, comp: q.comp, stem: q.stem }; });
        var qs = qlist.filter(function (q) { return f === 'all' ? true : q.comp === f; });
        h += '<div class="card" style="background:#fafbfc"><h3>当前题本<span class="more">' +
          '<select data-change="qbSwitch" style="width:300px">' +
          A.qbanks().map(function (x) {
            return '<option value="' + esc(x.id) + '"' + (x.id === qb.id ? ' selected' : '') + '>' +
              esc(A.qbankLabel(x.id)) + ' ← ' + esc(A.modelLabel(x.modelId)) + '</option>';
          }).join('') + '</select></span></h3>' +
          A.alert('info', '当前题本 <b>' + esc(A.qbankLabel(qb.id)) + '</b> 绑定能力模型 <b>' + esc(A.modelLabel(qb.modelId)) + '</b>' +
            '（' + (m ? m.dims.length : 0) + ' 个维度 / ' + A.modelCodes(qb.modelId).length + ' 个能力项）。' +
            '题目能力项只能从该模型中选取，因此该题本产出的 360 结果只属于这套模型。') + '</div>' +
          '<div class="toolbar"><div class="seg">' +
          [['all', '全部']].concat((m ? m.dims : []).reduce(function (a, d) { return a.concat(d.items.map(function (i) { return [i.code, i.name]; })); }, []))
            .map(function (x) {
              return '<button class="' + (f === x[0] ? 'on' : '') + '" data-act="qbComp" data-arg="' + x[0] + '">' + x[1] + '</button>';
            }).join('') + '</div><div class="sp"></div>' +
          btn('导入题本到「' + (m ? esc(m.name) : '') + '」', 'qbankImport', qb.modelId, 'sm') + '</div>' +
          '<div class="card">' + table([
            { label: '题号' }, { label: '能力维度' }, { label: '能力项' }, { label: '题干（行为描述，自评与他评通用）' }, { label: '题型' }, { label: '必答' }, { label: '操作', act: 1 }
          ], qs.map(function (q) {
            return ['<span class="mono">' + q.id + '</span>', tag(A.dimIn(qb.modelId, q.comp), 'gray'), esc(A.compIn(qb.modelId, q.comp).name),
              esc(q.stem) + '。',
              tag('量表题', 'info'), tag('必答', 'err'),
              btn('编辑', 'editQ', q.id, 'sm') + ' ' + btn('BARS', 'viewBars', q.comp, 'sm')];
          })) + '</div>' +
          '<div class="card"><h3>开放题</h3>' + table([
            { label: '编号' }, { label: '题干（自评与他评通用）' }, { label: '字数上限', num: 1 }, { label: '必答' }
          ], qb.openQ.map(function (o) {
            return ['<span class="mono">' + o.id + '</span>', esc(o.text), o.max, o.required ? tag('必答', 'err') : tag('选填', 'gray')];
          })) +
          A.alert('info', '<b>统一题本机制：</b>HR 只维护一份"行为描述"，自评与他评<b>使用完全相同的题本</b>，仅"评价对象"不同（自评时评价对象为本人），不需要维护两套题干，也不需要人称称谓区分。题本中不设"无法评价"项，全部题目必答。') + '</div>';
      }
      return h;
    }
  });
  A.on('qbTab', function (t) { S.qbTab = t; A.render(); });
  A.on('qbComp', function (c) { S.qbComp = c; A.render(); });
  A.on('qbView', function (id) { S.qbId = id; S.qbTab = 'detail'; S.qbComp = 'all'; A.render(); });
  A.on('qbSwitch', function (v, el) { S.qbId = el.value; S.qbComp = 'all'; A.render(); });
  A.on('qbPreview', function (id) { S.qbId = id; A.go('qbank-preview'); });
  A.on('toggleQbank', function (id) {
    var q = A.qbank(id);
    if (!q) return;
    if (q.on) {
      var m = A.model(q.modelId);
      if (m && !m.on) { A.toast('所属能力模型已停用，请先启用模型', 'err'); return; }
    }
    q.on = !q.on;
    A.logAudit(q.on ? '启用题本' : '停用题本', A.qbankLabel(id));
    A.toast(A.qbankLabel(id) + (q.on ? ' 已启用' : ' 已停用，不可用于新项目'), q.on ? 'ok' : 'warn');
    A.render();
  });
  A.on('addQbank', function (modelId) {
    var ms = A.models().filter(function (m) { return m.on; });
    if (!ms.length) { A.toast('没有启用中的能力模型，请先在「能力模型」中启用', 'err'); return; }
    var pre = modelId && ms.some(function (m) { return m.id === modelId; }) ? modelId : ms[0].id;
    A.modal('新建题本版本',
      '<div class="form-row"><label>所属能力模型</label><div class="ctl"><select id="aq-model">' +
      ms.map(function (m) { return '<option value="' + esc(m.id) + '"' + (m.id === pre ? ' selected' : '') + '>' + esc(A.modelLabel(m.id)) + '</option>'; }).join('') +
      '</select></div></div>' +
      '<div class="form-row"><label>题本名称</label><div class="ctl"><input type="text" id="aq-name" placeholder="如：生产序列管理者360题本"></div></div>' +
      '<div class="form-row"><label>版本号</label><div class="ctl"><input type="text" id="aq-ver" value="V2.0"></div></div>' +
      '<div class="form-row"><label>适用对象</label><div class="ctl"><input type="text" id="aq-scope" placeholder="如：生产序列管理者"></div></div>' +
      A.alert('info', '题本<b>必须绑定一套能力模型</b>；同一模型下可并存多个版本。题目能力项只能从所绑定的模型中选取。'),
      btn('取消', 'closeModal') + btn('创建', 'saveQbank', null, 'primary'));
  });
  A.on('saveQbank', function () {
    var name = document.getElementById('aq-name').value.trim();
    if (!name) { A.toast('请填写题本名称', 'err'); return; }
    var mid = document.getElementById('aq-model').value;
    var ver = document.getElementById('aq-ver').value.trim() || 'V1.0';
    var id = 'QB-' + mid.replace(/^M-/, '') + '-' + ver.replace(/[^A-Za-z0-9]/g, '') + '-' + (A.qbanks().length + 1);
    DB.QBANKS.push({ id: id, name: name, ver: ver, modelId: mid, on: true,
      scope: document.getElementById('aq-scope').value.trim() || '',
      from: 'HR 新建', updated: '2026-12-16', qbank: [], openQ: [] });
    S.qbId = id; S.qbTab = 'detail'; S.qbComp = 'all';
    A.logAudit('新建题本版本', name + ' ' + ver + ' ← ' + A.modelLabel(mid));
    A.closeModal();
    A.toast('已新建题本：' + name + ' ' + ver + '（绑定 ' + A.modelLabel(mid) + '）', 'ok');
    A.render();
  });
  A.on('copyQbank', function (id) {
    var q = A.qbank(id);
    if (!q) return;
    var ver = 'V' + (parseFloat(String(q.ver).replace(/[^0-9.]/g, '')) + 0.1).toFixed(1);
    var nid = 'QB-' + q.modelId.replace(/^M-/, '') + '-' + ver.replace(/[^A-Za-z0-9]/g, '') + '-' + (A.qbanks().length + 1);
    DB.QBANKS.push({ id: nid, name: q.name, ver: ver, modelId: q.modelId, on: true,
      scope: q.scope, from: '复制自 ' + q.ver, updated: '2026-12-16',
      qbank: q.qbank.map(function (x) { return { comp: x.comp, stem: x.stem }; }),
      openQ: q.openQ.map(function (x) { return { id: x.id, text: x.text, max: x.max, required: x.required }; }) });
    A.logAudit('复制题本为新版本', A.qbankLabel(nid) + ' ← ' + A.qbankLabel(id));
    A.toast('已复制为新版本：' + q.name + ' ' + ver + '（原版本保持不变）', 'ok');
    A.render();
  });
  A.on('viewBars', function (code) {
    var qb = curQbank();
    var mid = qb ? qb.modelId : null;
    var m = A.model(mid);
    var c = A.compIn(mid, code);
    var bars = (m && m.bars[code]) || {};
    A.modal('BARS 行为锚定 · ' + esc(c.name),
      '<div style="font-size:12.5px;color:#7b8794;margin-bottom:6px">所属能力模型：<b>' + esc(A.modelLabel(mid)) + '</b></div>' +
      '<div style="font-size:13px;color:#52606d;margin-bottom:10px">' + esc(c.desc) + '</div>' +
      [5, 3, 1].map(function (lv) {
        return '<div style="margin-bottom:10px"><b style="color:#1f4e79">' + lv + ' 分</b><div style="font-size:13.5px;margin-top:2px">' + esc(bars[lv] || '（待配置）') + '</div></div>';
      }).join('') +
      A.alert('info', 'BARS 描述在评价人作答时通过"查看评分参考"展开，用于提升评分一致性。'),
      btn('关闭', 'closeModal') + btn('编辑', 'noop', null, 'primary'));
  });
  A.on('editQ', function (qid) {
    var qb = curQbank();
    if (!qb) return;
    var idx = +qid.slice(1) - 1;
    var q = qb.qbank[idx];
    if (!q) return;
    var mid = qb.modelId, m = A.model(mid);
    A.modal('编辑题目 · ' + qid,
      '<div class="form-row"><label>所属题本</label><div class="ctl"><input type="text" value="' + esc(A.qbankLabel(qb.id)) + ' ← ' + esc(A.modelLabel(mid)) + '" readonly></div></div>' +
      '<div class="form-row"><label>能力项</label><div class="ctl"><select id="eq-comp">' +
      (m ? m.dims : []).reduce(function (a, d) { return a.concat(d.items); }, []).map(function (it) {
        return '<option value="' + it.code + '"' + (it.code === q.comp ? ' selected' : '') + '>' + esc(A.dimIn(mid, it.code)) + ' / ' + esc(it.name) + '</option>';
      }).join('') + '</select>' +
      '<div style="font-size:12.5px;color:#7b8794;margin-top:4px">只能从本题本绑定的能力模型 <b>' + esc(A.modelLabel(mid)) + '</b> 中选取</div></div></div>' +
      '<div class="form-row"><label>行为描述</label><div class="ctl"><textarea id="eq-stem">' + esc(q.stem) + '</textarea>' +
      '<div style="font-size:12.5px;color:#7b8794;margin-top:4px">题干为行为描述，<b>自评与他评完全通用</b>，不需要人称称谓</div></div></div>' +
      '<div class="form-row"><label>选项分值</label><div class="ctl"><input type="text" readonly value="5=非常符合 / 4=比较符合 / 3=基本符合 / 2=较少符合 / 1=很不符合（全部必答，不设无法评价）"></div></div>' +
      '<div class="form-row"><label>必答</label><div class="ctl"><label class="inline"><input type="checkbox" checked disabled> 是（题本不设"无法评价"项）</label></div></div>',
      btn('取消', 'closeModal') + btn('保存', 'saveQ', qid, 'primary'), 'wide');
  });
  A.on('saveQ', function (qid) {
    var qb = curQbank();
    if (!qb) return;
    var idx = +qid.slice(1) - 1;
    if (!qb.qbank[idx]) return;
    var stem = document.getElementById('eq-stem').value.trim();
    if (stem) qb.qbank[idx].stem = stem;
    qb.qbank[idx].comp = document.getElementById('eq-comp').value;
    A.logAudit('编辑题目', A.qbankLabel(qb.id) + ' · ' + qid);
    A.closeModal();
    A.toast('题目已保存（已发布题本需复制新版本后生效）', 'warn');
    A.render();
  });

  /* ============================================================
     题本导入（主路径）：先选能力模型 → 上传题本 → 按该模型校验 → 入库
     ------------------------------------------------------------
     · 入口在「能力模型管理」与「题本管理」的<b>模型名称右侧</b>，进入后默认选中该模型；
       也可在页面内改选模型（改选后已上传的文件会按新模型重新校验）。
     · 校验的核心是「能力项编码必须存在于所选模型」——不同模型的能力项编码互不通用，
       因此题本只能导入到它所基于的那套模型下。
     ============================================================ */
  function qbi() {
    if (!S.qbi) S.qbi = { modelId: '', file: null, rows: null, errs: [], ok: false, parsed: false, err: '',
      name: '', ver: 'V1.0', scope: '', sheet: '' };
    return S.qbi;
  }
  /* 模板列名 → 内部字段（容忍常见同义写法） */
  var QBI_COLS = [
    ['no', ['题号', '编号', '序号']],
    ['comp', ['能力项编码', '能力编码', '能力项']],
    ['stem', ['行为描述', '题干', '题目']],
    ['type', ['题型', '类型']],
    ['score', ['选项分值', '分值', '选项']],
    ['req', ['必答', '是否必答']],
    ['bars1', ['bars_1分', 'bars1分', '1分行为描述']],
    ['bars3', ['bars_3分', 'bars3分', '3分行为描述']],
    ['bars5', ['bars_5分', 'bars5分', '5分行为描述']],
    ['max', ['字数上限', '字数', '上限']]
  ];
  function qbiHeaderMap(header) {
    var map = {}, used = {};
    (header || []).forEach(function (h, i) {
      var t = String(h || '').trim().toLowerCase();
      QBI_COLS.forEach(function (c) {
        if (map[c[0]] != null) return;
        for (var k = 0; k < c[1].length; k++) {
          if (t === c[1][k].toLowerCase()) { map[c[0]] = i; used[i] = 1; return; }
        }
      });
    });
    return map;
  }
  /* 模板自带的「填写指引」行 / 「示例」行 / 「↓ 提示」行：导入时自动跳过（只看前两列） */
  var TPL_MARK_RE = /^(填写指引|示例|↓|说明|注意)/;
  function tplMark(r) {
    for (var i = 0; i < Math.min(2, r.length); i++) {
      var t = String(r[i] == null ? '' : r[i]).trim();
      if (TPL_MARK_RE.test(t)) return t;
    }
    return '';
  }
  function isTplSkipRow(r) { return !!tplMark(r); }
  function isBlankRow(r) {
    for (var i = 0; i < r.length; i++) if (String(r[i] == null ? '' : r[i]).trim() !== '') return false;
    return true;
  }
  /* 多工作表时自动挑出"像数据表"的那一个（含能力项编码 / 行为描述等表头） */
  function pickDataSheet(sheets, keys) {
    for (var i = 0; i < sheets.length; i++) {
      var hd = (sheets[i].rows[0] || []).map(function (x) { return String(x || '').trim(); });
      if (hd.some(function (h) { return keys.some(function (k) { return h.indexOf(k) >= 0; }); })) return i;
    }
    return 0;
  }

  /* 按所选模型校验已解析的行 */
  function qbiValidate(st) {
    var mid = st.modelId, m = A.model(mid);
    var errs = [], items = [], openQ = [], seen = {}, seenNo = {};
    st.stats = { total: 0, scale: 0, open: 0, comps: 0, bars: 0 };
    st.skip = { guide: 0, demo: 0, blank: 0 };
    if (!m) { st.errs = [{ row: '-', field: '能力模型', msg: '请先选择要导入到的能力模型', adv: '在第一步选择模型' }]; st.ok = false; return; }
    if (!st.rows || !st.rows.length) {
      st.errs = [{ row: '-', field: '文件', msg: '未读取到任何数据行', adv: '请确认第一行是表头，且至少有一行题目' }];
      st.ok = false; return;
    }
    var map = st.map || {};
    if (map.comp == null || map.stem == null) {
      st.errs = [{ row: '表头', field: '列名', msg: '缺少必需列：' + (map.comp == null ? '能力项编码' : '') + (map.stem == null ? ' 行为描述' : ''),
        adv: '请下载导入模板，按模板列名填写' }];
      st.ok = false; return;
    }
    var codes = A.modelCodes(mid), covered = {}, barsN = 0;
    st.rows.forEach(function (r, i) {
      var no = map.no != null ? String(r[map.no] || '').trim() : ('Q' + (i + 1));
      var comp = String(r[map.comp] || '').trim();
      var stem = String(r[map.stem] || '').trim();
      var type = map.type != null ? String(r[map.type] || '').trim() : '量表题';
      var score = map.score != null ? String(r[map.score] || '').trim() : '';
      var req = map.req != null ? String(r[map.req] || '').trim() : '是';
      var max = map.max != null ? String(r[map.max] || '').trim() : '';
      var rowNo = i + 2;   /* Excel 行号：表头占第 1 行 */
      /* 模板自带的「填写指引」行、「示例」行与空行不参与校验，导入时自动跳过 */
      if (isBlankRow(r)) { st.skip.blank++; return; }
      if (isTplSkipRow(r)) { if (/^填写指引/.test(tplMark(r))) st.skip.guide++; else st.skip.demo++; return; }
      st.stats.total++;
      function bad(field, msg, adv) { errs.push({ row: rowNo, field: field, msg: msg, adv: adv }); }
      if (!no) bad('题号', '题号为空', '填写唯一题号，如 Q1');
      else if (seenNo[no]) bad('题号', '题号重复（与第 ' + seenNo[no] + ' 行相同）', '题号在题本内必须唯一');
      else seenNo[no] = rowNo;
      if (!stem) bad('行为描述', '题干为空', '题干为行为描述，自评与他评通用，不含主语');
      else if (seen[stem]) bad('行为描述', '题干重复（与第 ' + seen[stem] + ' 行相同）', '同一题本内题干不可重复');
      else seen[stem] = rowNo;
      if (/无法评价|无法评估|不适用/.test(stem)) bad('行为描述', '题干出现「无法评价」类表述', '题本不设"无法评价"项，全部题目必答');
      if (req && req !== '是') bad('必答', '必答标记为「' + req + '」', '题本全部题目必答，填写「是」');
      var isOpen = type === '开放题';
      if (type && ['量表题', '开放题'].indexOf(type) < 0) bad('题型', '未知题型「' + type + '」', '只能填「量表题」或「开放题」');
      if (isOpen) {
        st.stats.open++;
        var mx = max === '' ? 500 : +max;
        if (!(mx >= 100 && mx <= 1000)) bad('字数上限', '开放题字数上限 ' + (max || '空') + ' 超出 100~1000', '修正为 100~1000');
        openQ.push({ id: no || ('O' + (openQ.length + 1)), text: stem, max: isNaN(mx) ? 500 : mx, required: true });
        return;
      }
      st.stats.scale++;
      if (comp) {
        if (codes.indexOf(comp) < 0) {
          var owner = A.models().filter(function (x) { return A.modelCodes(x.id).indexOf(comp) >= 0; })[0];
          bad('能力项编码', comp + '（能力模型「' + A.modelLabel(mid) + '」中不存在' +
            (owner ? '，该编码属于「' + A.modelLabel(owner.id) + '」' : '') + '）',
            '改为本模型已有的能力项编码（' + codes.join(' / ') + '），或先在「能力模型管理」中新增该能力项');
        } else covered[comp] = 1;
      } else bad('能力项编码', '能力项编码为空', '填写本模型中的能力项编码');
      if (score !== '') {
        var sv = score.split(/[\/、,，\s~～-]+/).filter(Boolean).map(Number);
        if (!sv.length || sv.some(function (x) { return isNaN(x) || x < 1 || x > 5; })) {
          bad('选项分值', '分值 ' + score + ' 超出 1~5 范围', '修正为 1~5（5=非常符合 … 1=很不符合）');
        }
      }
      [map.bars1, map.bars3, map.bars5].forEach(function (bi) {
        if (bi != null && String(r[bi] || '').trim()) barsN++;
      });
      items.push({ comp: comp, stem: stem });
    });
    st.stats.comps = Object.keys(covered).length;
    st.stats.bars = barsN;
    st.items = items; st.openQ = openQ;
    st.errs = errs;
    if (!errs.length && !items.length && !openQ.length) {
      errs.push({ row: '-', field: '文件', msg: '未读取到正式题目（只有填写指引 / 示例行或空行）',
        adv: '请在「题本」工作表中填写正式题目后再上传' });
    }
    st.ok = errs.length === 0 && items.length + openQ.length > 0;
    /* 覆盖度提示（不阻断导入） */
    st.missing = codes.filter(function (c) { return !covered[c]; });
  }
  /* 构造示例题本行（bad=含 2 处典型错误；good=全部通过） */
  function qbiSampleRows(mid, bad) {
    var m = A.model(mid);
    if (!m) return { header: [], rows: [] };
    var header = ['题号', '能力项编码', '行为描述', '题型', '选项分值', '必答', 'BARS_1分', 'BARS_3分', 'BARS_5分', '字数上限'];
    var rows = [], n = 0;
    m.dims.forEach(function (d) {
      d.items.forEach(function (it) {
        var b = m.bars[it.code] || {};
        for (var k = 0; k < 2; k++) {
          n++;
          rows.push(['Q' + n, it.code,
            '在「' + it.name + '」方面表现出稳定的行为（示例题干 ' + n + '）',
            '量表题', '5/4/3/2/1', '是', b[1] || '', b[3] || '', b[5] || '', '']);
        }
      });
    });
    rows.push(['O1', '', '您认为被评价者最值得肯定的三点是什么？', '开放题', '', '是', '', '', '', '500']);
    rows.push(['O2', '', '如果只能改进一件事，您建议被评价者改进什么？', '开放题', '', '是', '', '', '', '500']);
    if (bad) {
      /* ① 能力项编码不属于本模型（用另一套模型的编码） */
      var other = A.models().filter(function (x) { return x.id !== mid; })[0];
      var oc = other ? A.modelCodes(other.id)[0] : 'X9';
      rows.splice(3, 0, ['Q' + (n + 1), oc, '这一行的能力项编码不属于所选模型（示例错误）', '量表题', '5/4/3/2/1', '是', '', '', '', '']);
      /* ② 选项分值越界 */
      rows.splice(7, 0, ['Q' + (n + 2), A.modelCodes(mid)[0], '这一行的选项分值超出 1~5（示例错误）', '量表题', '6', '是', '', '', '', '']);
    }
    return { header: header, rows: rows };
  }
  function qbiLoadRows(st, header, rows, sheetName) {
    st.rows = rows; st.header = header; st.sheet = sheetName || '';
    st.map = qbiHeaderMap(header);
    st.parsed = true; st.err = '';
    qbiValidate(st);
  }
  function qbiModel() { return A.model(qbi().modelId); }

  /* ---------- 题本导入模板（真实 .xlsx：题本 / 填写说明 / 能力项编码对照） ---------- */
  var QBI_HEAD = ['题号', '能力项编码', '行为描述', '题型', '选项分值', '必答', 'BARS_1分', 'BARS_3分', 'BARS_5分', '字数上限'];
  function qbiGuideRow(m) {
    var c1 = m ? A.modelCodes(m.id)[0] : 'L1';
    return ['填写指引',
      '量表题必填。只能填「能力项编码对照」表中的编码（如 ' + c1 + '）；填其它模型的能力项编码会被拦截。',
      '必填。一句话描述一个可观察的行为，不含主语（自评与他评共用同一题干）；同一题本内不可重复；不得出现"无法评价 / 不适用"。',
      '必填。填「量表题」或「开放题」。',
      '量表题必填。1~5 分（5=非常符合 … 1=很不符合），多个分值用 / 分隔，如 5/4/3/2/1。',
      '必填。题本全部题目必答，统一填「是」。',
      '选填（强烈建议填写）。1 分对应的行为锚定描述，作答时展示给评价人。',
      '选填（强烈建议填写）。3 分对应的行为锚定描述。',
      '选填（强烈建议填写）。5 分对应的行为锚定描述。',
      '开放题必填。100~1000 的整数。'];
  }
  function qbiDemoRows(m) {
    var codes = m ? A.modelCodes(m.id) : [];
    var c1 = codes[0] || 'L1', c2 = codes[1] || c1;
    var n1 = m ? A.compIn(m.id, c1).name : '能力项一', n2 = m ? A.compIn(m.id, c2).name : '能力项二';
    var b1 = (m && m.bars[c1]) || {}, b2 = (m && m.bars[c2]) || {};
    return [
      ['示例1', c1, '（示例）在「' + n1 + '」上表现出稳定、可观察的行为', '量表题', '5/4/3/2/1', '是', b1[1] || '', b1[3] || '', b1[5] || '', ''],
      ['示例2', c2, '（示例）在「' + n2 + '」上能结合实际情况做出判断', '量表题', '5/4/3/2/1', '是', b2[1] || '', b2[3] || '', b2[5] || '', ''],
      ['示例3', '', '（示例）您认为被评价者最值得肯定的三点是什么？', '开放题', '', '是', '', '', '', '500']
    ];
  }
  function qbiTplSheets(mid) {
    var X = global.XlsxWriter;
    if (!X) return null;
    var S = X.S;
    var m = A.model(mid) || A.model(DB.PROJECT.modelId);
    var label = m ? A.modelLabel(m.id) : '（未选择模型）';
    var note = '↓ 请从这一行开始填写正式题目（上方「填写指引」行与「示例」行在导入时会自动跳过，可保留也可删除）';
    var blank = ['', '', '', '', '', '', '', '', '', ''];

    var L = function (t) { return { v: t, s: S.LABEL }; };
    var D = function (t) { return { v: t, s: S.DATA }; };
    var say = function (k, t, h) { return { c: [L(k), D(''), D(t)], h: h || 34 }; };

    var guide = [
      ['导入前准备', '先在系统里确认要导入到哪一套能力模型；本模板的能力项编码对照表是按「' + label + '」生成的。'],
      ['导入流程', '① 进入「题本管理 → 导入题本」并选择能力模型 → ② 下载本模板 → ③ 在「题本」工作表填写 → ④ 上传并查看校验结果 → ⑤ 校验通过后确认题本名称与版本号并入库。'],
      ['在哪里填写', '正式题目填在「题本」工作表：第 1 行是表头（请勿改动列名），第 2 行是逐列填写指引，第 3~5 行是示例。请从第 6 行开始填写。'],
      ['会被自动跳过的行', '「填写指引」行、「示例」行、空行在导入时自动跳过，不会变成题目；可以保留，也可以删除。'],
      ['能力项编码怎么填', '只能填「能力项编码对照」工作表中列出的编码；填了其它模型的能力项编码会被拦截并提示它属于哪套模型。'],
      ['题干怎么写', '一句话描述一个可观察的行为，不含主语（自评与他评共用同一份题干，不做人称称谓区分）；同一题本内不可重复；不得出现"无法评价 / 不适用"（题本全部必答）。'],
      ['会被拦截的错误', '题号为空或重复、题干为空或重复、能力项编码不属于所选模型、题型非法、必答标记不是「是」、量表题分值超出 1~5、开放题字数上限不在 100~1000、缺少必需列。'],
      ['不阻断导入的提示', '个别能力项没有题目覆盖（提示未覆盖项）；BARS 未填写（建议补齐，作答时展示给评价人）。'],
      ['题本命名', '题本名称 + 版本号在系统页面内填写（导入前即可命名），同一模型下「名称 + 版本号」不可重复；入库后不可修改，如需调整请复制为新版本。']
    ];

    var sheets = [
      { name: '题本', widths: [11, 14, 56, 10, 14, 8, 32, 32, 32, 11], freeze: 2, rows: [
        { c: QBI_HEAD, s: S.HEAD, h: 30 },
        { c: qbiGuideRow(m), s: S.GUIDE, h: 96 },
        { c: qbiDemoRows(m)[0], s: S.DEMO, h: 34 },
        { c: qbiDemoRows(m)[1], s: S.DEMO, h: 34 },
        { c: qbiDemoRows(m)[2], s: S.DEMO, h: 34 },
        { c: [note].concat(blank.slice(1)), s: S.NOTE, h: 22 }
      ] },
      { name: '填写说明', widths: [16, 10, 92], rows: [
        { c: ['题本导入模板 · 填写说明'], s: S.TITLE, h: 28 },
        { c: [L('适用模型'), D(''), D('本模板按「' + label + '」生成；上传时请在系统里选择同一套模型。')], s: S.DATA, h: 34 }
      ].concat(guide.map(function (g) { return say(g[0], g[1], 40); }))
        .concat([
          { c: ['', '', ''], s: S.DATA, h: 12 },
          { c: ['字段', '必填', '填写要求'], s: S.HEAD, h: 26 },
          { c: [L('题号'), D('是'), D('题本内唯一；量表题建议 Q1、Q2…，开放题建议 O1、O2…')], s: S.DATA, h: 26 },
          { c: [L('能力项编码'), D('量表题必填'), D('只能取「能力项编码对照」表中的编码；跨模型编码会被拦截')], s: S.DATA, h: 26 },
          { c: [L('行为描述'), D('是'), D('不含主语的行为描述；同一题本内不可重复；不得出现"无法评价 / 不适用"')], s: S.DATA, h: 26 },
          { c: [L('题型'), D('是'), D('量表题 / 开放题')], s: S.DATA, h: 26 },
          { c: [L('选项分值'), D('量表题必填'), D('1~5，多个分值用 / 分隔，如 5/4/3/2/1；不设"无法评价"项')], s: S.DATA, h: 26 },
          { c: [L('必答'), D('是'), D('统一填「是」（题本全部题目必答）')], s: S.DATA, h: 26 },
          { c: [L('BARS_1分 / 3分 / 5分'), D('选填'), D('行为锚定描述，作答时展示给评价人；强烈建议填写')], s: S.DATA, h: 26 },
          { c: [L('字数上限'), D('开放题必填'), D('100~1000 的整数')], s: S.DATA, h: 26 }
        ]) }
    ];

    /* 能力项编码对照表：填编码时照着抄，避免填错模型 */
    var rows = [{ c: ['能力项编码', '能力项名称', '所属维度', '能力描述', 'BARS_1分', 'BARS_3分', 'BARS_5分'], s: S.HEAD, h: 28 }];
    if (m) {
      m.dims.forEach(function (d) {
        d.items.forEach(function (it) {
          var b = m.bars[it.code] || {};
          rows.push({ c: [it.code, it.name, d.dim, it.desc || '', b[1] || '', b[3] || '', b[5] || ''], s: S.DATA, h: 34 });
        });
      });
    }
    sheets.push({ name: '能力项编码对照', widths: [14, 18, 18, 44, 32, 32, 32], freeze: 1, rows: rows });
    return sheets;
  }

  A.route('qbank-import', {
    render: function () {
      var st = qbi();
      if (!st.modelId || !A.model(st.modelId)) {
        var cur = A.model(S.modelId) || A.model(DB.PROJECT.modelId) || A.models()[0];
        st.modelId = cur ? cur.id : '';
      }
      var m = qbiModel();
      var X = global.XlsxWriter;
      var label = m ? A.modelLabel(m.id) : '';
      var ver = String(st.ver || 'V1.0').trim() || 'V1.0';
      var dup = !!(m && String(st.name || '').trim() && A.qbanks().some(function (q) {
        return q.modelId === m.id && q.name === String(st.name).trim() && q.ver === ver;
      }));
      var h = A.crumb([['题本管理', 'qbank'], ['导入题本', null]]) +
        A.pageHead('导入题本', '题本由咨询顾问以 Excel 交付；<b>先选择要导入到的能力模型</b> → <b>给题本命名</b> → 上传题本并<b>按该模型校验</b>能力项编码 → 校验通过后入库',
          (X ? btn('下载导入模板（.xlsx）', 'qbiTpl', null, 'primary') : '') + btn('下载 CSV 版', 'qbiTplCsv') + btn('返回题本管理', 'go', 'qbank'));

      /* 一、选择能力模型 */
      h += '<div class="card"><h3>第一步：选择要导入到的能力模型<span class="more">' +
        (m ? (m.on ? tag('模型已启用', 'ok') : tag('模型已停用', 'gray')) : '') + '</span></h3>' +
        '<div class="form-row"><label>能力模型</label><div class="ctl"><select data-change="qbiModel" style="width:420px">' +
        A.models().map(function (x) {
          return '<option value="' + esc(x.id) + '"' + (x.id === st.modelId ? ' selected' : '') + '>' +
            esc(A.modelLabel(x.id)) + '（' + x.dims.length + ' 维度 / ' + A.modelCodes(x.id).length + ' 能力项）</option>';
        }).join('') + '</select></div></div>' +
        (m ? A.alert('info', '<b>本题本将绑定「' + esc(label) + '」：</b>题目的能力项编码只能取该模型中的能力项；' +
          '校验时凡出现<b>不属于该模型</b>的编码都会报错并指出它属于哪套模型。<br>' +
          '<b>该模型的能力项编码：</b>' + A.modelCodes(m.id).map(function (c) {
            return '<span class="mono">' + esc(c) + '</span> ' + esc(A.compIn(m.id, c).name);
          }).join('　｜　') +
          (m.on ? '' : '<br><b style="color:#c0392b">该模型已停用：</b>停用的模型不可用于新项目，请先在「能力模型管理」中启用。')) : '') +
        '</div>';

      /* 二、给题本命名（导入前即可命名，不依赖是否已上传文件） */
      h += '<div class="card"><h3>第二步：给题本命名<span class="more">' +
        (String(st.name || '').trim() ? '当前：' + esc(String(st.name).trim() + ' ' + ver) : '导入前即可命名') + '</span></h3>' +
        '<div class="form-row"><label>题本名称 <span style="color:#c0392b">*</span></label><div class="ctl">' +
        '<input type="text" data-input="qbiName" value="' + esc(st.name) + '" placeholder="如：通用领导力360题本" style="width:340px">' +
        '<span style="font-size:12.5px;color:#7b8794;margin-left:10px">入库后名称不可修改；如需调整请复制为新版本</span></div></div>' +
        '<div class="form-row"><label>版本号 <span style="color:#c0392b">*</span></label><div class="ctl">' +
        '<input type="text" data-input="qbiVer" value="' + esc(st.ver) + '" style="width:160px">' +
        '<span style="font-size:12.5px;color:#7b8794;margin-left:10px">同一模型下「题本名称 + 版本号」不可重复</span></div></div>' +
        '<div class="form-row"><label>适用对象</label><div class="ctl">' +
        '<input type="text" data-input="qbiScope" value="' + esc(st.scope) + '" placeholder="如：全序列管理者（选填）" style="width:340px"></div></div>' +
        (dup ? A.alert('warn', '⚠ 该模型下已存在「' + esc(String(st.name).trim() + ' ' + ver) + '」，请调整题本名称或版本号。') : '') +
        '</div>';

      /* 三、上传文件 */
      h += '<div class="card"><h3>第三步：上传题本文件<span class="more">' +
        (X ? '模板含「题本 / 填写说明 / 能力项编码对照」三个工作表' : '') + '</span></h3>' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:#f5f8fb;border:1px solid #dbe5ef;border-radius:8px;padding:10px 12px;margin-bottom:12px">' +
        '<span style="font-size:13px;color:#52606d"><b>① 先下载模板：</b></span>' +
        (X ? btn('下载导入模板（.xlsx）', 'qbiTpl', null, 'sm primary') : '') + btn('下载 CSV 版', 'qbiTplCsv', null, 'sm') +
        '<span style="font-size:12.5px;color:#7b8794">模板按当前所选模型生成，含<b>逐列填写指引</b>、<b>示例行</b>与<b>能力项编码对照表</b>；' +
        '指引行与示例行在导入时会自动跳过。</span></div>' +
        '<div style="border:2px dashed #cfd8e3;border-radius:8px;padding:22px;text-align:center;background:#fafbfc">' +
        (st.file
          ? '<div style="font-size:15px;margin-bottom:6px">📄 ' + esc(st.file.name) + '</div>' +
            '<div style="font-size:12.5px;color:#7b8794;margin-bottom:12px">已读取 · ' + esc(st.file.size) + ' · ' +
            (st.sheet ? '工作表「' + esc(st.sheet) + '」 · ' : '') + (st.rows ? st.rows.length + ' 行数据' : '') + '</div>' +
            btn('重新选择文件', 'qbiReset', null, 'sm')
          : '<div style="font-size:14px;margin-bottom:8px">支持 .xlsx / .xls / .csv，单文件不超过 20MB</div>' +
            '<div style="font-size:12.5px;color:#7b8794;margin-bottom:12px">第一行为表头；列名参照导入模板（题号 / 能力项编码 / 行为描述 / 题型 / 选项分值 / 必答 / BARS / 字数上限）</div>') +
        '<div style="margin-top:10px"><input type="file" id="qbi-file" data-change="qbiFile" accept=".xlsx,.xls,.csv" style="font-size:13px"></div>' +
        '</div>' +
        (st.sheets && st.sheets.length > 1
          ? '<div class="form-row" style="margin-top:10px"><label>工作表</label><div class="ctl"><select data-change="qbiSheet" style="width:320px">' +
            st.sheets.map(function (sh, i) {
              return '<option value="' + i + '"' + (i === st.sheetIdx ? ' selected' : '') + '>' + esc(sh.name) + '（' + sh.rows.length + ' 行）</option>';
            }).join('') + '</select>' +
            '<span style="font-size:12.5px;color:#7b8794;margin-left:10px">已自动识别含「能力项编码 / 行为描述」表头的工作表，可手动切换</span></div></div>'
          : '') +
        '<div style="font-size:12.5px;color:#9aa5b1;margin-top:10px">没有现成文件？可直接用示例文件体验完整校验流程：' +
        btn('示例：含 2 处错误的题本', 'qbiSample', 'bad', 'sm') + ' ' +
        btn('示例：校验通过的题本', 'qbiSample', 'good', 'sm') + '</div>' +
        (st.err ? A.alert('err', '<b>读取失败：</b>' + esc(st.err)) : '') + '</div>';

      /* 四、校验结果与入库 */
      if (st.parsed) {
        var s = st.stats || {}, sk = st.skip || {};
        h += '<div class="card"><h3>第四步：校验结果与入库<span class="more">校验依据：' + esc(label) + '</span></h3>' +
          '<div class="grid g4" style="margin-bottom:12px">' +
          A.stat(s.total || 0, '题目总数', (s.scale || 0) + ' 量表题 + ' + (s.open || 0) + ' 开放题') +
          A.stat(s.comps || 0, '覆盖能力项', '共 ' + A.modelCodes(st.modelId).length + ' 项') +
          A.stat(s.bars || 0, 'BARS 描述', '1 / 3 / 5 分行为锚定') +
          A.stat(st.errs.length, '校验错误', st.errs.length ? '需修正后导入' : '无错误') + '</div>';
        if (sk.guide || sk.demo || sk.blank) {
          h += '<div class="hint" style="margin-bottom:10px">已自动跳过：填写指引 ' + (sk.guide || 0) + ' 行、示例 ' + (sk.demo || 0) +
            ' 行、空行 ' + (sk.blank || 0) + ' 行（模板自带的指引与示例不会变成题目）。</div>';
        }
        if (st.errs.length) {
          h += A.alert('err', '<b>发现 ' + st.errs.length + ' 处错误，无法导入：</b>') +
            table([{ label: '行号' }, { label: '字段' }, { label: '错误内容' }, { label: '建议' }],
              st.errs.map(function (e) { return [esc(e.row), tag(e.field, 'err'), esc(e.msg), esc(e.adv || '')]; }));
        }
        if (st.missing && st.missing.length) {
          h += A.alert('warn', '提示：本次题本未覆盖该模型下的 ' + st.missing.length + ' 个能力项（' +
            st.missing.map(function (c) { return esc(c + ' ' + A.compIn(st.modelId, c).name); }).join('、') +
            '）。不阻断导入，但建议补充题目以保证每个能力项都有数据。');
        }
        if (!st.errs.length) {
          h += A.alert('ok', '✔ 校验通过：能力项编码全部属于「' + esc(label) + '」，' +
            '题干非空且无重复、题号唯一、必答标记合法、未出现"无法评价"选项、量表题分值在 1~5 之间、开放题字数上限在 100~1000 之间。');
        }
        h += A.alert('info', '将导入为：<b>' + esc(String(st.name || '').trim() || '（未命名）') + ' ' + esc(ver) + '</b>　→　' +
          '绑定能力模型：<b>' + esc(label) + '</b>' + (st.scope ? '　适用对象：' + esc(st.scope) : '') +
          (String(st.name || '').trim() ? '' : '<br><b style="color:#c0392b">请先在第二步填写题本名称。</b>') +
          (dup ? '<br><b style="color:#c0392b">该模型下已存在同名同版本的题本，请调整名称或版本号。</b>' : '')) +
          '<div style="display:flex;gap:8px;justify-content:flex-end">' +
          btn('下载错误清单', 'qbiErrCsv') + btn('重新上传', 'qbiReset') +
          (st.ok && m && m.on && String(st.name || '').trim() && !dup
            ? btn('导入到「' + label.replace(/"/g, '') + '」', 'qbiImport', null, 'primary')
            : '<button class="btn primary disabled">' +
              (m && !m.on ? '模型已停用，不可导入' : (dup ? '题本名称与版本号重复' : (!String(st.name || '').trim() ? '请先填写题本名称' : '导入（存在错误）'))) + '</button>') +
          '</div></div>';
      }

      /* 模板字段说明 */
      h += '<div class="card"><h3>导入模板字段说明<span class="more">' +
        (X ? '模板内含逐列指引与示例' : '') + '</span></h3>' +
        table([{ label: '字段' }, { label: '必填' }, { label: '说明' }],
          [['题号', '是', '唯一标识，如 Q1'],
            ['能力项编码', '量表题必填', '<b>必须存在于所选能力模型中</b>；跨模型编码会被判错并提示它属于哪套模型'],
            ['行为描述', '是', '不含主语；自评与他评使用同一份题干，不做人称称谓区分'],
            ['题型', '是', '量表题 / 开放题'],
            ['选项分值', '量表题必填', '1~5；全部必答，不设"无法评价"'],
            ['必答', '是', '是 / 否（题本全部题目必答，填「是」）'],
            ['BARS_1分 / BARS_3分 / BARS_5分', '否', '行为锚定描述，作答时展示'],
            ['字数上限', '开放题必填', '100~1000']]) + '</div>';
      return h;
    }
  });

  A.on('qbiModel', function (v, el) {
    var st = qbi();
    st.modelId = el.value;
    if (st.parsed) qbiValidate(st);      /* 换了模型 → 按新模型重新校验 */
    A.render();
  });
  A.on('qbiReset', function () {
    var st = qbi();
    st.file = null; st.rows = null; st.sheets = null; st.sheetIdx = 0;
    st.parsed = false; st.err = ''; st.errs = [];
    A.render();
  });
  A.on('qbiFile', function (v, el) {
    var f = el && el.files && el.files[0];
    if (!f) return;
    var st = qbi();
    st.file = { name: f.name, size: fmtSize(f.size) };
    if (!st.name) st.name = f.name.replace(/\.[^.]+$/, '');
    var IV = global.ImportView;
    if (!IV || !IV.readSheets) { st.err = '当前环境不支持在线解析文件，请改用示例文件'; A.render(); return; }
    IV.readSheets(f).then(function (sheets) {
      if (!sheets || !sheets.length) { st.err = '文件中没有工作表'; st.parsed = false; A.render(); return; }
      st.sheets = sheets;
      st.sheetIdx = pickDataSheet(sheets, ['能力项编码', '行为描述', '题干', '题号']);
      var sh = sheets[st.sheetIdx];
      if (!sh || !sh.rows.length) { st.err = '文件中没有数据行'; st.parsed = false; A.render(); return; }
      qbiLoadRows(st, sh.rows[0], sh.rows.slice(1), sh.name);
      A.render();
    }).catch(function (e) { st.err = e && e.message ? e.message : String(e); st.parsed = false; A.render(); });
  });
  A.on('qbiSheet', function (v) {
    var st = qbi();
    if (!st.sheets) return;
    st.sheetIdx = +v || 0;
    var sh = st.sheets[st.sheetIdx];
    if (!sh || !sh.rows.length) { st.err = '该工作表没有数据行'; st.parsed = false; A.render(); return; }
    qbiLoadRows(st, sh.rows[0], sh.rows.slice(1), sh.name);
    A.render();
  });
  A.on('qbiSample', function (arg) {
    var st = qbi();
    var smp = qbiSampleRows(st.modelId, arg === 'bad');
    st.file = { name: (arg === 'bad' ? '示例题本_含错误_' : '示例题本_通过_') + (A.model(st.modelId) || {}).id + '.xlsx', size: '96 KB' };
    st.sheets = null; st.sheetIdx = 0;
    if (!st.name) st.name = (A.model(st.modelId) || {}).name + '360题本';
    qbiLoadRows(st, smp.header, smp.rows, 'Sheet1');
    A.render();
  });
  A.on('qbiName', function (v) { qbi().name = v; });
  A.on('qbiVer', function (v) { qbi().ver = v; });
  A.on('qbiScope', function (v) { qbi().scope = v; });
  A.on('qbiTpl', function () {
    var X = global.XlsxWriter, st = qbi(), m = A.model(st.modelId);
    if (!X) { A.toast('当前环境不支持生成 .xlsx，请下载 CSV 版', 'err'); return; }
    X.download('题本导入模板_' + (m ? m.name : '未选模型') + '.xlsx', qbiTplSheets(st.modelId));
    A.toast('已下载导入模板（含填写说明与能力项编码对照，按当前所选模型生成）', 'ok');
  });
  A.on('qbiTplCsv', function () {
    var st = qbi(), m = A.model(st.modelId);
    downloadCsv('题本导入模板_' + (m ? m.name : '未选模型') + '.csv',
      [QBI_HEAD, qbiGuideRow(m)].concat(qbiDemoRows(m)));
    A.toast('已下载 CSV 版模板（含逐列填写指引与示例行）', 'ok');
  });
  A.on('qbiErrCsv', function () {
    var st = qbi();
    if (!st.errs.length) { A.toast('当前没有错误', 'ok'); return; }
    downloadCsv('题本导入问题清单.csv', [['行号', '字段', '错误内容', '建议']].concat(st.errs.map(function (e) { return [e.row, e.field, e.msg, e.adv || '']; })));
    A.toast('已下载问题清单', 'ok');
  });
  A.on('qbiImport', function () {
    var st = qbi(), m = A.model(st.modelId);
    if (!m || !m.on) { A.toast('所选能力模型已停用，不可导入', 'err'); return; }
    if (!st.ok) { A.toast('存在校验错误，无法导入', 'err'); return; }
    var name = String(st.name || '').trim(), ver = String(st.ver || '').trim() || 'V1.0';
    if (!name) { A.toast('请先在第二步填写题本名称', 'err'); return; }
    if (A.qbanks().some(function (q) { return q.modelId === m.id && q.name === name && q.ver === ver; })) {
      A.toast('该模型下已存在「' + name + ' ' + ver + '」，请调整版本号', 'err'); return;
    }
    var id = 'QB-' + m.id.replace(/^M-/, '') + '-' + ver.replace(/[^A-Za-z0-9]/g, '') + '-' + (A.qbanks().length + 1);
    DB.QBANKS.push({ id: id, name: name, ver: ver, modelId: m.id, on: true,
      scope: String(st.scope || '').trim(), from: '顾问交付（Excel导入）', updated: '2026-12-16',
      qbank: st.items.map(function (x) { return { comp: x.comp, stem: x.stem }; }),
      openQ: st.openQ.map(function (x) { return { id: x.id, text: x.text, max: x.max, required: x.required }; }) });
    A.logAudit('导入题本', name + ' ' + ver + ' ← ' + A.modelLabel(m.id) + '（' + st.items.length + ' 量表题 + ' + st.openQ.length + ' 开放题）');
    S.qbId = id; S.qbTab = 'detail'; S.qbComp = 'all';
    S.qbi = null;
    A.toast('已导入题本：' + name + ' ' + ver + '（绑定 ' + A.modelLabel(m.id) + '）', 'ok');
    A.go('qbank');
  });

  /* ============================================================
     能力模型导入：下载模板 → 命名 / 选择目标模型 → 上传 → 校验 → 入库
     ------------------------------------------------------------
     · 「新建一套模型」：按文件中的维度与能力项创建新模型（编码不得与其它模型重复）
     · 「更新现有模型」：同编码更新名称 / 描述 / BARS，新编码追加到对应维度；文件中没有的能力项保持不变
     ============================================================ */
  function mi() {
    if (!S.mi) S.mi = { mode: 'new', targetId: '', name: '', ver: 'V1.0', seq: '', desc: '',
      file: null, sheets: null, sheetIdx: 0, rows: null, header: null, map: null, sheet: '',
      parsed: false, err: '', errs: [], warns: [], ok: false, items: [], skip: null, stats: null };
    return S.mi;
  }
  var MI_COLS = [
    ['dim', ['能力维度', '维度', '大维度']],
    ['code', ['能力项编码', '能力编码', '编码']],
    ['name', ['能力项名称', '名称', '能力项']],
    ['desc', ['能力描述', '描述', '说明']],
    ['bars1', ['bars_1分', 'bars1分', '1分行为描述']],
    ['bars3', ['bars_3分', 'bars3分', '3分行为描述']],
    ['bars5', ['bars_5分', 'bars5分', '5分行为描述']]
  ];
  function miHeaderMap(header) {
    var map = {};
    (header || []).forEach(function (h, i) {
      var t = String(h || '').trim().toLowerCase();
      MI_COLS.forEach(function (c) {
        if (map[c[0]] != null) return;
        for (var k = 0; k < c[1].length; k++) if (t === c[1][k].toLowerCase()) { map[c[0]] = i; return; }
      });
    });
    return map;
  }
  var MI_HEAD = ['能力维度', '能力项编码', '能力项名称', '能力描述', 'BARS_1分', 'BARS_3分', 'BARS_5分'];
  function miGuideRow() {
    return ['填写指引',
      '必填。模型内唯一。建议用与其它模型不同的前缀（如 M1、S1），避免跨模型编码混淆。',
      '必填。能力项名称，如「系统化思考」。',
      '选填。一句话说明该能力项考察什么。',
      '建议填写。1 分对应的行为锚定描述；缺失时导入后标记为「待配置」。',
      '建议填写。3 分对应的行为锚定描述；缺失时导入后标记为「待配置」。',
      '建议填写。5 分对应的行为锚定描述；缺失时导入后标记为「待配置」。'];
  }
  function miDemoRows() {
    return [
      ['示例1', '示例1', '（示例）系统化思考', '（示例）能把复杂问题拆解为关键要素并识别根因', '（示例）只看眼前现象就下结论', '（示例）能拆解问题但结论偶有偏差', '（示例）能系统拆解问题并给出可执行结论'],
      ['示例2', '示例2', '（示例）推动执行', '（示例）把目标转化为可落地的行动计划并跟进', '（示例）计划停留在口头，缺少跟进', '（示例）有计划但节点把控不够', '（示例）计划清晰、节点可控、结果可验证']
    ];
  }
  function miTplSheets() {
    var X = global.XlsxWriter;
    if (!X) return null;
    var S = X.S;
    var L = function (t) { return { v: t, s: S.LABEL }; };
    var D = function (t) { return { v: t, s: S.DATA }; };
    var blank = ['', '', '', '', '', '', ''];
    var note = '↓ 请从这一行开始填写正式内容（上方「填写指引」行与「示例」行在导入时会自动跳过，可保留也可删除）';
    var guide = [
      ['导入流程', '① 进入「能力模型管理 → 导入能力模型」 → ② 下载本模板 → ③ 在「能力模型」工作表填写 → ④ 选择"新建一套模型"或"更新现有模型"并填写模型名称 / 版本 → ⑤ 上传并查看校验结果 → ⑥ 校验通过后入库。'],
      ['在哪里填写', '正式内容填在「能力模型」工作表：第 1 行是表头（请勿改动列名），第 2 行是逐列填写指引，第 3~4 行是示例。请从第 5 行开始填写。'],
      ['会被自动跳过的行', '「填写指引」行、「示例」行、空行在导入时自动跳过，不会变成能力项；可以保留，也可以删除。'],
      ['一行一个能力项', '同一维度下的多个能力项，维度名称重复填写即可；系统会按维度名称自动归并。'],
      ['能力项编码', '模型内唯一；不同模型的能力项编码不可重复（系统会拦截并指出被哪套模型占用），建议用与其它模型不同的前缀。'],
      ['BARS 行为锚定', '1 / 3 / 5 分各写一句可观察的行为描述，作答时展示给评价人；缺失的能力项导入后标记为「待配置」，不阻断导入。'],
      ['新建 vs 更新', '新建：按文件创建一套新模型，需填写模型名称（不可与已有模型重名）。更新：同编码更新名称 / 描述 / BARS，新编码追加到对应维度；文件中没有的能力项保持不变（不会删除）。'],
      ['会被拦截的错误', '缺少必需列、能力维度为空、能力项编码为空或重复、能力项名称为空、编码与其它模型重复、模型名称重复。']
    ];
    return [
      { name: '能力模型', widths: [18, 16, 22, 44, 34, 34, 34], freeze: 2, rows: [
        { c: MI_HEAD, s: S.HEAD, h: 30 },
        { c: miGuideRow(), s: S.GUIDE, h: 92 },
        { c: miDemoRows()[0], s: S.DEMO, h: 40 },
        { c: miDemoRows()[1], s: S.DEMO, h: 40 },
        { c: [note].concat(blank.slice(1)), s: S.NOTE, h: 22 }
      ] },
      { name: '填写说明', widths: [16, 10, 96], rows: [
        { c: ['能力模型导入模板 · 填写说明'], s: S.TITLE, h: 28 }
      ].concat(guide.map(function (g) {
        return { c: [L(g[0]), D(''), D(g[1])], h: 42 };
      })).concat([
        { c: ['', '', ''], s: S.DATA, h: 12 },
        { c: ['字段', '必填', '填写要求'], s: S.HEAD, h: 26 },
        { c: [L('能力维度'), D('是'), D('能力大维度标签，如「十大核心能力」；同一维度下多个能力项重复填写即可')], s: S.DATA, h: 26 },
        { c: [L('能力项编码'), D('是'), D('模型内唯一，且不得与其它模型重复；建议用不同前缀')], s: S.DATA, h: 26 },
        { c: [L('能力项名称'), D('是'), D('如「系统化思考」')], s: S.DATA, h: 26 },
        { c: [L('能力描述'), D('选填'), D('一句话说明该能力项考察什么')], s: S.DATA, h: 26 },
        { c: [L('BARS_1分 / 3分 / 5分'), D('建议填写'), D('行为锚定描述，作答时展示给评价人；缺失时标记为「待配置」')], s: S.DATA, h: 26 }
      ]) }
    ];
  }
  function miValidate(st) {
    var errs = [], warns = [], items = [], seen = {}, seenName = {};
    st.stats = { total: 0, dims: 0, bars: 0 };
    st.skip = { guide: 0, demo: 0, blank: 0 };
    var target = st.mode === 'update' ? A.model(st.targetId) : null;
    if (st.mode === 'update' && !target) {
      st.errs = [{ row: '-', field: '目标模型', msg: '请选择要更新到的能力模型', adv: '在第一步选择目标模型' }]; st.ok = false; return;
    }
    if (!st.rows || !st.rows.length) {
      st.errs = [{ row: '-', field: '文件', msg: '未读取到任何数据行', adv: '请确认第一行是表头，且至少有一行能力项' }]; st.ok = false; return;
    }
    var map = st.map || {};
    if (map.code == null || map.name == null || map.dim == null) {
      st.errs = [{ row: '表头', field: '列名',
        msg: '缺少必需列：' + [map.dim == null ? '能力维度' : '', map.code == null ? ' 能力项编码' : '', map.name == null ? ' 能力项名称' : ''].join(''),
        adv: '请下载导入模板，按模板列名填写' }];
      st.ok = false; return;
    }
    var used = {};
    A.models().forEach(function (m) {
      if (target && m.id === target.id) return;
      A.modelCodes(m.id).forEach(function (c) { used[c] = m.id; });
    });
    var dims = {}, barsN = 0, tCodes = target ? A.modelCodes(target.id) : [];
    st.rows.forEach(function (r, i) {
      var rowNo = i + 2;
      if (isBlankRow(r)) { st.skip.blank++; return; }
      if (isTplSkipRow(r)) { if (/^填写指引/.test(tplMark(r))) st.skip.guide++; else st.skip.demo++; return; }
      st.stats.total++;
      function bad(field, msg, adv) { errs.push({ row: rowNo, field: field, msg: msg, adv: adv }); }
      function cell(k) { return map[k] != null ? String(r[map[k]] == null ? '' : r[map[k]]).trim() : ''; }
      var dim = cell('dim'), code = cell('code'), name = cell('name'), desc = cell('desc');
      var b1 = cell('bars1'), b3 = cell('bars3'), b5 = cell('bars5');
      if (!dim) bad('能力维度', '能力维度为空', '填写该能力项所属的大维度名称');
      if (!code) bad('能力项编码', '能力项编码为空', '填写模型内唯一的能力项编码');
      else if (seen[code]) bad('能力项编码', '编码重复（与第 ' + seen[code] + ' 行相同）', '同一模型内能力项编码必须唯一');
      else seen[code] = rowNo;
      if (!name) bad('能力项名称', '能力项名称为空', '填写能力项名称');
      else if (seenName[name]) bad('能力项名称', '名称重复（与第 ' + seenName[name] + ' 行相同）', '同一模型内能力项名称建议唯一');
      else seenName[name] = rowNo;
      if (code && used[code]) {
        bad('能力项编码', code + ' 已被「' + A.modelLabel(used[code]) + '」使用',
          '不同模型的能力项编码不可重复，请换用其它前缀（如 M1、S1），避免跨模型混淆');
      }
      if (dim) dims[dim] = 1;
      [b1, b3, b5].forEach(function (b) { if (b) barsN++; });
      if (!b1 || !b3 || !b5) {
        warns.push({ row: rowNo, code: code, name: name,
          msg: '缺少 BARS 行为锚定描述（' + [!b1 ? '1分' : '', !b3 ? '3分' : '', !b5 ? '5分' : ''].filter(Boolean).join(' / ') + '）',
          adv: '导入后该项标记为「待配置」，可稍后在模型中补齐' });
      }
      items.push({ dim: dim, code: code, name: name, desc: desc,
        bars: { 1: b1 || '（待配置）', 3: b3 || '（待配置）', 5: b5 || '（待配置）' } });
    });
    st.stats.dims = Object.keys(dims).length;
    st.stats.bars = barsN;
    st.items = items; st.errs = errs; st.warns = warns;
    if (!errs.length && !items.length) {
      errs.push({ row: '-', field: '文件', msg: '未读取到正式能力项（只有填写指引 / 示例行或空行）',
        adv: '请在「能力模型」工作表中填写正式内容后再上传' });
      st.errs = errs;
    }
    if (target) {
      st.added = items.filter(function (x) { return tCodes.indexOf(x.code) < 0; });
      st.changed = items.filter(function (x) { return tCodes.indexOf(x.code) >= 0; });
      st.kept = tCodes.filter(function (c) { return !items.some(function (x) { return x.code === c; }); });
    }
    st.ok = errs.length === 0 && items.length > 0;
  }
  function miSampleRows(bad) {
    var rows = [
      ['战略与经营', 'S1', '系统化思考', '能把复杂问题拆解为关键要素并识别根因', '只看眼前现象就下结论', '能拆解问题但结论偶有偏差', '能系统拆解问题并给出可执行结论'],
      ['战略与经营', 'S2', '决策判断', '在信息不完整时仍能做出稳妥决策', '决策反复、依赖他人拍板', '能决策但缺少对风险的说明', '决策及时且能说明取舍与风险'],
      ['团队与协作', 'S3', '培育他人', '主动指导下属并关注其成长', '只分配任务不给予指导', '有指导但不够系统', '能结合下属特点给出针对性指导与反馈']
    ];
    if (bad) {
      rows.splice(1, 0, ['战略与经营', 'S1', '编码重复（示例错误）', '与上一行编码相同', '', '', '']);
      rows.push(['', 'L1', '编码与其它模型重复（示例错误）', 'L1 已被通用领导力模型使用', '', '', '']);
      rows.push(['团队与协作', 'S4', '', '能力项名称为空（示例错误）', '', '', '']);
    }
    return { header: MI_HEAD, rows: rows };
  }
  function miLoadRows(st, header, rows, sheetName) {
    st.rows = rows; st.header = header; st.sheet = sheetName || '';
    st.map = miHeaderMap(header);
    st.parsed = true; st.err = '';
    miValidate(st);
  }

  A.route('model-import', {
    render: function () {
      var st = mi();
      var X = global.XlsxWriter;
      var ms = A.models();
      if (st.mode === 'update' && !A.model(st.targetId)) st.targetId = ms[0] ? ms[0].id : '';
      var target = st.mode === 'update' ? A.model(st.targetId) : null;
      var dupName = st.mode === 'new' && String(st.name || '').trim() &&
        ms.some(function (x) { return x.name === String(st.name).trim(); });
      var h = A.crumb([['能力模型管理', 'model'], ['导入能力模型', null]]) +
        A.pageHead('导入能力模型', '能力模型由咨询顾问以 Excel 交付；<b>先下载模板</b> → 选择<b>新建一套模型</b>或<b>更新现有模型</b>并命名 → 上传并校验 → 校验通过后入库',
          (X ? btn('下载导入模板（.xlsx）', 'miTpl', null, 'primary') : '') + btn('下载 CSV 版', 'miTplCsv') + btn('返回能力模型管理', 'go', 'model'));

      /* 一、导入方式与命名 */
      h += '<div class="card"><h3>第一步：选择导入方式并命名</h3>' +
        '<div class="form-row"><label>导入方式</label><div class="ctl" style="display:flex;gap:16px;align-items:center">' +
        '<label style="display:flex;align-items:center;gap:6px;font-weight:normal"><input type="radio" name="mi-mode" value="new" data-change="miMode"' +
        (st.mode === 'new' ? ' checked' : '') + '> 新建一套能力模型</label>' +
        '<label style="display:flex;align-items:center;gap:6px;font-weight:normal"><input type="radio" name="mi-mode" value="update" data-change="miMode"' +
        (st.mode === 'update' ? ' checked' : '') + '> 更新现有能力模型</label>' +
        '</div></div>';
      if (st.mode === 'new') {
        h += '<div class="form-row"><label>模型名称 <span style="color:#c0392b">*</span></label><div class="ctl">' +
          '<input type="text" data-input="miName" value="' + esc(st.name) + '" placeholder="如：营销序列能力模型" style="width:340px">' +
          '<span style="font-size:12.5px;color:#7b8794;margin-left:10px">不可与已有模型重名</span></div></div>' +
          '<div class="form-row"><label>版本号 <span style="color:#c0392b">*</span></label><div class="ctl">' +
          '<input type="text" data-input="miVer" value="' + esc(st.ver) + '" style="width:160px"></div></div>' +
          '<div class="form-row"><label>适用序列</label><div class="ctl">' +
          '<input type="text" data-input="miSeq" value="' + esc(st.seq) + '" placeholder="如：营销序列（选填）" style="width:340px"></div></div>' +
          '<div class="form-row"><label>模型说明</label><div class="ctl">' +
          '<textarea data-input="miDesc" placeholder="选填" style="width:420px;height:56px">' + esc(st.desc) + '</textarea></div></div>' +
          (dupName ? A.alert('warn', '⚠ 已存在同名能力模型「' + esc(String(st.name).trim()) + '」，请更换名称，或改用"更新现有能力模型"。') : '');
      } else {
        h += '<div class="form-row"><label>目标模型 <span style="color:#c0392b">*</span></label><div class="ctl"><select data-change="miTarget" style="width:420px">' +
          ms.map(function (x) {
            return '<option value="' + esc(x.id) + '"' + (x.id === st.targetId ? ' selected' : '') + '>' +
              esc(A.modelLabel(x.id)) + '（' + A.modelCodes(x.id).length + ' 能力项）</option>';
          }).join('') + '</select></div></div>' +
          (target ? A.alert('info', '<b>更新规则：</b>文件中与「' + esc(A.modelLabel(target.id)) + '」<b>同编码</b>的能力项会更新名称 / 描述 / BARS；' +
            '<b>新编码</b>追加到对应维度；文件中没有的能力项<b>保持不变</b>（不会删除）。<br>' +
            '<b>现有能力项编码：</b>' + A.modelCodes(target.id).map(function (c) {
              return '<span class="mono">' + esc(c) + '</span> ' + esc(A.compIn(target.id, c).name);
            }).join('　｜　')) : '');
      }
      h += '</div>';

      /* 二、下载模板 + 上传 */
      h += '<div class="card"><h3>第二步：下载模板并上传能力模型文件<span class="more">' +
        (X ? '模板含「能力模型 / 填写说明」两个工作表' : '') + '</span></h3>' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:#f5f8fb;border:1px solid #dbe5ef;border-radius:8px;padding:10px 12px;margin-bottom:12px">' +
        '<span style="font-size:13px;color:#52606d"><b>① 导入前先下载模板：</b></span>' +
        (X ? btn('下载导入模板（.xlsx）', 'miTpl', null, 'sm primary') : '') + btn('下载 CSV 版', 'miTplCsv', null, 'sm') +
        '<span style="font-size:12.5px;color:#7b8794">模板含<b>逐列填写指引</b>与<b>示例行</b>；指引行与示例行在导入时会自动跳过。</span></div>' +
        '<div style="border:2px dashed #cfd8e3;border-radius:8px;padding:22px;text-align:center;background:#fafbfc">' +
        (st.file
          ? '<div style="font-size:15px;margin-bottom:6px">📄 ' + esc(st.file.name) + '</div>' +
            '<div style="font-size:12.5px;color:#7b8794;margin-bottom:12px">已读取 · ' + esc(st.file.size) + ' · ' +
            (st.sheet ? '工作表「' + esc(st.sheet) + '」 · ' : '') + (st.rows ? st.rows.length + ' 行数据' : '') + '</div>' +
            btn('重新选择文件', 'miReset', null, 'sm')
          : '<div style="font-size:14px;margin-bottom:8px">支持 .xlsx / .xls / .csv，单文件不超过 20MB</div>' +
            '<div style="font-size:12.5px;color:#7b8794;margin-bottom:12px">第一行为表头；列名参照导入模板（能力维度 / 能力项编码 / 能力项名称 / 能力描述 / BARS_1分 / BARS_3分 / BARS_5分）</div>') +
        '<div style="margin-top:10px"><input type="file" id="mi-file" data-change="miFile" accept=".xlsx,.xls,.csv" style="font-size:13px"></div>' +
        '</div>' +
        (st.sheets && st.sheets.length > 1
          ? '<div class="form-row" style="margin-top:10px"><label>工作表</label><div class="ctl"><select data-change="miSheet" style="width:320px">' +
            st.sheets.map(function (sh, i) {
              return '<option value="' + i + '"' + (i === st.sheetIdx ? ' selected' : '') + '>' + esc(sh.name) + '（' + sh.rows.length + ' 行）</option>';
            }).join('') + '</select></div></div>'
          : '') +
        '<div style="font-size:12.5px;color:#9aa5b1;margin-top:10px">没有现成文件？可直接用示例体验完整校验流程：' +
        btn('示例：含 3 处错误的模型', 'miSample', 'bad', 'sm') + ' ' +
        btn('示例：校验通过的模型', 'miSample', 'good', 'sm') + '</div>' +
        (st.err ? A.alert('err', '<b>读取失败：</b>' + esc(st.err)) : '') + '</div>';

      /* 三、校验结果与入库 */
      if (st.parsed) {
        var s = st.stats || {}, sk = st.skip || {};
        h += '<div class="card"><h3>第三步：校验结果与入库<span class="more">' +
          (st.mode === 'new' ? '新建模型' : '更新：' + esc(target ? A.modelLabel(target.id) : '')) + '</span></h3>' +
          '<div class="grid g4" style="margin-bottom:12px">' +
          A.stat(s.total || 0, '能力项总数', (s.dims || 0) + ' 个维度') +
          A.stat(s.bars || 0, 'BARS 描述', '1 / 3 / 5 分行为锚定') +
          A.stat(st.warns.length, '待补齐 BARS', st.warns.length ? '不阻断导入' : '无') +
          A.stat(st.errs.length, '校验错误', st.errs.length ? '需修正后导入' : '无错误') + '</div>';
        if (sk.guide || sk.demo || sk.blank) {
          h += '<div class="hint" style="margin-bottom:10px">已自动跳过：填写指引 ' + (sk.guide || 0) + ' 行、示例 ' + (sk.demo || 0) +
            ' 行、空行 ' + (sk.blank || 0) + ' 行。</div>';
        }
        if (st.errs.length) {
          h += A.alert('err', '<b>发现 ' + st.errs.length + ' 处错误，无法导入：</b>') +
            table([{ label: '行号' }, { label: '字段' }, { label: '错误内容' }, { label: '建议' }],
              st.errs.map(function (e) { return [esc(e.row), tag(e.field, 'err'), esc(e.msg), esc(e.adv || '')]; }));
        }
        if (st.warns.length) {
          h += A.alert('warn', '<b>提示：' + st.warns.length + ' 个能力项缺少 BARS 行为锚定描述（不阻断导入）：</b>') +
            table([{ label: '行号' }, { label: '能力项' }, { label: '提示' }, { label: '建议' }],
              st.warns.map(function (w) { return [esc(w.row), esc(w.code + ' ' + w.name), esc(w.msg), esc(w.adv)]; }));
        }
        if (target) {
          h += A.alert('info', '<b>更新影响：</b>新增能力项 <b>' + st.added.length + '</b> 个（' +
            (st.added.length ? esc(st.added.map(function (x) { return x.code + ' ' + x.name; }).join('、')) : '无') +
            '）；更新已有能力项 <b>' + st.changed.length + '</b> 个；目标模型中未被文件覆盖的能力项 <b>' + st.kept.length + '</b> 个将保持不变。');
        }
        if (!st.errs.length) {
          h += A.alert('ok', '✔ 校验通过：能力维度、能力项编码与名称完整，编码在模型内唯一且未与其它模型重复。');
        }
        var named = st.mode === 'new' ? String(st.name || '').trim() : (target ? target.name : '');
        h += A.alert('info', (st.mode === 'new'
          ? '将新建能力模型：<b>' + esc(named || '（未命名）') + ' ' + esc(st.ver || 'V1.0') + '</b>'
          : '将更新能力模型：<b>' + esc(named) + '</b>') +
          (st.mode === 'new' && !named ? '<br><b style="color:#c0392b">请先在第一步填写模型名称。</b>' : '') +
          (dupName ? '<br><b style="color:#c0392b">已存在同名能力模型，请更换名称或改用"更新现有能力模型"。</b>' : '')) +
          '<div style="display:flex;gap:8px;justify-content:flex-end">' +
          btn('下载错误清单', 'miErrCsv') + btn('重新上传', 'miReset') +
          (st.ok && named && !dupName
            ? btn(st.mode === 'new' ? '创建能力模型' : '更新能力模型', 'miImport', null, 'primary')
            : '<button class="btn primary disabled">' +
              (dupName ? '模型名称重复' : (!named ? '请先填写模型名称' : '导入（存在错误）')) + '</button>') +
          '</div></div>';
      }

      /* 模板字段说明 */
      h += '<div class="card"><h3>导入模板字段说明<span class="more">' + (X ? '模板内含逐列指引与示例' : '') + '</span></h3>' +
        table([{ label: '字段' }, { label: '必填' }, { label: '说明' }],
          [['能力维度', '是', '能力大维度标签，HR 可自定义；同一维度下多个能力项重复填写即可'],
            ['能力项编码', '是', '<b>模型内唯一，且不得与其它模型重复</b>（跨模型编码会被拦截并指出被哪套模型占用）'],
            ['能力项名称', '是', '如「系统化思考」'],
            ['能力描述', '否', '一句话说明该能力项考察什么'],
            ['BARS_1分 / BARS_3分 / BARS_5分', '建议填写', '行为锚定描述，作答时展示给评价人；缺失时导入后标记为「待配置」']]) + '</div>';
      return h;
    }
  });

  A.on('importModel', function () { S.mi = null; A.go('model-import'); });
  A.on('miMode', function (v, el) {
    var st = mi();
    st.mode = el && el.value ? el.value : v;
    if (st.parsed) miValidate(st);
    A.render();
  });
  A.on('miTarget', function (v, el) {
    var st = mi();
    st.targetId = el.value;
    if (st.parsed) miValidate(st);
    A.render();
  });
  A.on('miName', function (v) { mi().name = v; });
  A.on('miVer', function (v) { mi().ver = v; });
  A.on('miSeq', function (v) { mi().seq = v; });
  A.on('miDesc', function (v) { mi().desc = v; });
  A.on('miReset', function () {
    var st = mi();
    st.file = null; st.rows = null; st.sheets = null; st.sheetIdx = 0;
    st.parsed = false; st.err = ''; st.errs = []; st.warns = [];
    A.render();
  });
  A.on('miFile', function (v, el) {
    var f = el && el.files && el.files[0];
    if (!f) return;
    var st = mi();
    st.file = { name: f.name, size: fmtSize(f.size) };
    var IV = global.ImportView;
    if (!IV || !IV.readSheets) { st.err = '当前环境不支持在线解析文件，请改用示例文件'; A.render(); return; }
    IV.readSheets(f).then(function (sheets) {
      if (!sheets || !sheets.length) { st.err = '文件中没有工作表'; st.parsed = false; A.render(); return; }
      st.sheets = sheets;
      st.sheetIdx = pickDataSheet(sheets, ['能力项编码', '能力维度', '能力项名称']);
      var sh = sheets[st.sheetIdx];
      if (!sh || !sh.rows.length) { st.err = '文件中没有数据行'; st.parsed = false; A.render(); return; }
      miLoadRows(st, sh.rows[0], sh.rows.slice(1), sh.name);
      A.render();
    }).catch(function (e) { st.err = e && e.message ? e.message : String(e); st.parsed = false; A.render(); });
  });
  A.on('miSheet', function (v) {
    var st = mi();
    if (!st.sheets) return;
    st.sheetIdx = +v || 0;
    var sh = st.sheets[st.sheetIdx];
    if (!sh || !sh.rows.length) { st.err = '该工作表没有数据行'; st.parsed = false; A.render(); return; }
    miLoadRows(st, sh.rows[0], sh.rows.slice(1), sh.name);
    A.render();
  });
  A.on('miSample', function (arg) {
    var st = mi();
    var smp = miSampleRows(arg === 'bad');
    st.file = { name: (arg === 'bad' ? '示例能力模型_含错误.xlsx' : '示例能力模型_通过.xlsx'), size: '64 KB' };
    st.sheets = null; st.sheetIdx = 0;
    if (st.mode === 'new' && !st.name) st.name = '营销序列能力模型';
    miLoadRows(st, smp.header, smp.rows, '能力模型');
    A.render();
  });
  A.on('miTpl', function () {
    var X = global.XlsxWriter;
    if (!X) { A.toast('当前环境不支持生成 .xlsx，请下载 CSV 版', 'err'); return; }
    X.download('能力模型导入模板.xlsx', miTplSheets());
    A.toast('已下载能力模型导入模板（含逐列填写指引与示例）', 'ok');
  });
  A.on('miTplCsv', function () {
    downloadCsv('能力模型导入模板.csv', [MI_HEAD, miGuideRow()].concat(miDemoRows()));
    A.toast('已下载 CSV 版模板（含逐列填写指引与示例行）', 'ok');
  });
  A.on('miErrCsv', function () {
    var st = mi();
    if (!st.errs.length) { A.toast('当前没有错误', 'ok'); return; }
    downloadCsv('能力模型导入问题清单.csv', [['行号', '字段', '错误内容', '建议']].concat(st.errs.map(function (e) { return [e.row, e.field, e.msg, e.adv || '']; })));
    A.toast('已下载问题清单', 'ok');
  });
  A.on('miImport', function () {
    var st = mi(), m;
    if (!st.ok) { A.toast('存在校验错误，无法导入', 'err'); return; }
    if (st.mode === 'new') {
      var name = String(st.name || '').trim(), ver = String(st.ver || '').trim() || 'V1.0';
      if (!name) { A.toast('请先在第一步填写模型名称', 'err'); return; }
      if (A.models().some(function (x) { return x.name === name; })) { A.toast('已存在同名能力模型', 'err'); return; }
      var ascii = name.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || 'MODEL';
      var id = 'M-' + ascii + '-' + (A.models().length + 1);
      while (A.model(id)) id = 'M-' + ascii + '-' + (A.models().length + 1) + '-' + Math.floor(Math.random() * 900 + 100);
      var dims = [], bars = {};
      st.items.forEach(function (it) {
        var d = dims.filter(function (x) { return x.dim === it.dim; })[0];
        if (!d) { d = { dim: it.dim, items: [] }; dims.push(d); }
        d.items.push({ code: it.code, name: it.name, desc: it.desc });
        bars[it.code] = it.bars;
      });
      m = { id: id, name: name, ver: ver, on: true, seq: String(st.seq || '').trim(),
        owner: A.ident().name, updated: '2026-12-16', desc: String(st.desc || '').trim(),
        dims: dims, bars: bars };
      DB.MODELS.push(m);
      A.logAudit('导入能力模型', name + ' ' + ver + '（' + dims.length + ' 维度 / ' + st.items.length + ' 能力项）');
      S.mi = null; S.modelId = id; S.modelSel = '';
      A.toast('已新建能力模型：' + name + ' ' + ver, 'ok');
      A.go('model');
      return;
    }
    m = A.model(st.targetId);
    if (!m) { A.toast('请选择要更新到的能力模型', 'err'); return; }
    var added = 0, changed = 0;
    st.items.forEach(function (it) {
      var hit = null, from = null;
      m.dims.forEach(function (d) {
        d.items.forEach(function (x) { if (x.code === it.code) { hit = x; from = d; } });
      });
      if (hit) {
        hit.name = it.name; hit.desc = it.desc;
        m.bars[it.code] = it.bars;
        if (from.dim !== it.dim) {
          from.items = from.items.filter(function (x) { return x.code !== it.code; });
          var nd = m.dims.filter(function (d) { return d.dim === it.dim; })[0];
          if (!nd) { nd = { dim: it.dim, items: [] }; m.dims.push(nd); }
          nd.items.push(hit);
        }
        changed++;
      } else {
        var d2 = m.dims.filter(function (x) { return x.dim === it.dim; })[0];
        if (!d2) { d2 = { dim: it.dim, items: [] }; m.dims.push(d2); }
        d2.items.push({ code: it.code, name: it.name, desc: it.desc });
        m.bars[it.code] = it.bars;
        added++;
      }
    });
    m.updated = '2026-12-16';
    A.logAudit('导入更新能力模型', A.modelLabel(m.id) + '（新增 ' + added + ' / 更新 ' + changed + '）');
    S.mi = null; S.modelId = m.id; S.modelSel = '';
    A.toast('已更新「' + A.modelLabel(m.id) + '」：新增 ' + added + ' 项、更新 ' + changed + ' 项', 'ok');
    A.go('model');
  });

  /* 简单 CSV 下载（带 UTF-8 BOM，Excel 可直接打开） */
  function downloadCsv(filename, rows) {
    var csv = rows.map(function (r) {
      return r.map(function (c) {
        var s = String(c == null ? '' : c);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(',');
    }).join('\r\n');
    var blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }
  function fmtSize(n) {
    if (n == null) return '-';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  /* 题目预览（评价人视角） */
  A.route('qbank-preview', {
    render: function () {
      var qb = curQbank();
      if (!qb) return A.crumb([['题本管理', 'qbank'], ['题目预览', null]]) + '<div class="empty">暂无题本</div>';
      var qs = qb.qbank.slice(0, 6).map(function (q, i) { return { no: i + 1, stem: q.stem }; });
      return A.crumb([['题本管理', 'qbank'], ['题目预览', null]]) +
        A.pageHead('题目预览（作答视角）', '所见即所得：预览评价人实际看到的作答界面（自评与他评为同一题本）',
          btn('返回', 'go', 'qbank')) +
        A.alert('info', '预览题本：<b>' + esc(A.qbankLabel(qb.id)) + '</b>　绑定能力模型：<b>' + esc(A.modelLabel(qb.modelId)) + '</b>' +
          (qb.on ? '' : '　' + tag('已停用', 'gray'))) +
        '<div class="card">' +
        '<div class="anon-bar"><span>🔒</span><div>匿名承诺：你的评价将以匿名方式呈现。被评价者只会看到本组的汇总结果。</div></div>' +
        qs.map(function (q) {
          return '<div class="q-item"><div class="qt"><span class="no">' + q.no + '.</span>' +
            esc(q.stem) + '。<span class="req">*</span></div>' +
            '<div class="opts">' +
            ['5 非常符合', '4 比较符合', '3 基本符合', '2 较少符合', '1 很不符合'].map(function (t) {
              return '<span class="opt">' + t + '</span>';
            }).join('') + '</div></div>';
        }).join('') +
        '<div style="text-align:center;color:#7b8794;font-size:13px;padding:10px">…… 共 ' + qb.qbank.length + ' 道量表题 + ' + qb.openQ.length + ' 道开放题，全部必答 ……</div>' +
        '</div>';
    }
  });
  A.on('pvRole', function (r) { S.pvRole = r; A.render(); });


  /* ============================================================
     计分调整（仅超级管理员）
     ------------------------------------------------------------
     · 对某个人的某项评价原始数值直接覆盖修改
     · 调整后全系统数据与报告一律以调整后的数值为准，原始数据被覆盖
     · 本操作不写入审计日志、不产生访问记录与通知
     ============================================================ */
  function isAdmin() { return A.hasRole('admin'); }

  var ADJ_KEYS = [['self', '自评'], ['up', '上级'], ['peer', '平级'], ['down', '下属']];

  /* 读取页面上的输入，只返回"与当前原始数值不同"的项：{ code: { self, up, peer, down } } */
  function readAdjInputs() {
    var sc = DB.SCORES[S.adjUid];
    var els = document.querySelectorAll('.adj-in'), out = {};
    for (var i = 0; i < els.length; i++) {
      var code = els[i].getAttribute('data-code'), key = els[i].getAttribute('data-key');
      var raw = els[i].value.trim();
      var nv = raw === '' ? null : Math.min(5, Math.max(1, Math.round(+raw * 100) / 100));
      var cur = sc ? (sc.items.filter(function (x) { return x.code === code; })[0] || {})[key] : null;
      if (cur === nv) continue;                 /* 未改动的不纳入 */
      if (cur == null && nv == null) continue;
      if (!out[code]) out[code] = {};
      out[code][key] = nv;
    }
    return out;
  }
  /* 按输入值试算（不落库），用于实时预览 */
  function calcRow(sc, vals) {
    var g = sc.groups, w = 0, v = 0;
    if (vals.up != null && g.up) { w += vals.up * g.up; v += g.up; }
    if (vals.peer != null && g.peer) { w += vals.peer * g.peer; v += g.peer; }
    if (vals.down != null && g.down) { w += vals.down * g.down; v += g.down; }
    var other = v ? Math.round(w / v * 100) / 100 : null;
    var diff = (other == null || vals.self == null) ? null : Math.round((vals.self - other) * 100) / 100;
    var flag = other == null ? '样本不足' : (diff >= 0.5 ? '盲区' : (diff <= -0.5 ? '被低估' : ''));
    return { other: other, diff: diff, flag: flag };
  }

  A.route('score-adjust', {
    render: function () {
      if (!isAdmin()) {
        return A.pageHead('计分调整') +
          A.alert('err', '<b>无访问权限：</b>「计分调整」仅超级管理员可用。');
      }
      var subjects = V.allSubjects();
      var kw = S.adjKw || '';
      var list = subjects.filter(function (u) {
        return !kw || (u.name + u.no + u.org + u.pos).indexOf(kw) >= 0;
      });
      if (!list.length) list = subjects;
      var uid = S.adjUid || 'u2';
      if (!DB.SCORES[uid]) uid = subjects[0].id;
      S.adjUid = uid;
      var u = A.user(uid), sc = DB.SCORES[uid];
      var g = sc.groups;

      var h = A.pageHead('计分调整', '超级管理员专用 · 直接覆盖评价原始数值，全系统数据与报告即时以调整后结果为准');

      h += A.alert('warn', '<div><b>操作说明：</b><br>' +
        '· 对某个人的某项评价<b>原始数值</b>（自评 / 上级 / 平级 / 下属各组得分）直接修改并<b>覆盖原始数据</b><br>' +
        '· 保存后，<b>个人报告、团队结果、对比分析、历史对比、导出数据</b>全部立即以调整后的数值为准；他人界面同步更新<br>' +
        '· 他评均分、差异、标记、报告解读文字由系统按调整后的数值自动重算<br>' +
        '· 覆盖后<b>不保留修改前的数值，不可恢复</b><br>' +
        '· 本操作<b>不写入审计日志</b>，不产生访问记录与通知</div>');

      h += '<div class="grid adj-grid" style="grid-template-columns:196px minmax(0,1fr)">' +
        /* 左：选择被评价者 */
        '<div class="card"><h3>选择被评价者<span class="more">' + list.length + ' 人</span></h3>' +
        '<input type="text" placeholder="搜索姓名 / 工号 / 部门" value="' + esc(kw) + '" data-input="adjKw" style="width:100%;margin-bottom:8px">' +
        '<div class="scroll-y" style="max-height:520px">' +
        list.map(function (x) {
          var on = x.id === uid;
          return '<div class="adj-item' + (on ? ' on' : '') + '" data-act="adjPick" data-arg="' + x.id + '">' +
            '<div><b>' + esc(x.name) + '</b> <span class="mono" style="color:#7b8794">' + x.no + '</span></div>' +
            '<div style="font-size:12px;color:#7b8794">' + esc(x.org) + ' · ' + esc(x.pos) + '</div></div>';
        }).join('') + '</div></div>' +

        /* 右：原始数值编辑 */
        '<div>' +
        '<div class="card"><h3>' + esc(u.name) + ' · 评价原始数值' +
        '<span class="more">' + tag(esc(u.org), 'gray') + ' ' + tag(esc(u.pos), 'gray') + '</span></h3>' +
        A.kv([
          ['评价人构成', '上级 ' + g.up + ' 人 ｜ 平级 ' + g.peer + ' 人 ｜ 下属 ' + g.down + ' 人 ｜ 自评 ' + g.self + ' 人'],
          ['有效答卷', g.valid + ' / ' + g.total + ' 份'],
          ['计分口径', '他评均分 =（上级均分 + 平级均分 + 下级均分）÷ 3；留空表示该组无数值、不参与平均'],
          ['取值范围', '1 ~ 5 分（5 分制行为符合度量表）']
        ]) +
        '<div class="tbl-wrap" style="margin-top:10px"><table class="tbl adj-tbl"><thead><tr>' +
        '<th>能力项</th>' +
        ADJ_KEYS.map(function (k) { return '<th class="num">' + k[1] + '</th>'; }).join('') +
        '<th class="num">他评均分</th><th class="num">差异</th><th>标记</th></tr></thead><tbody>' +
        sc.items.map(function (it, i) {
          var inp = function (k) {
            return '<input type="number" step="0.1" min="1" max="5" class="sc-in adj-in" data-code="' + it.code + '" data-key="' + k + '" value="' +
              (it[k] == null ? '' : it[k]) + '" data-input="adjPreview">';
          };
          return '<tr><td class="nw"><b>' + esc(A.comp(it.code).name) + '</b>' +
            '<div style="font-size:12px;color:#7b8794">' + esc(A.dimOf(it.code)) + '</div></td>' +
            ADJ_KEYS.map(function (k) { return '<td class="num">' + inp(k[0]) + '</td>'; }).join('') +
            '<td class="num" id="adj-o-' + i + '">' + (it.other == null ? '-' : '<b>' + it.other.toFixed(2) + '</b>') + '</td>' +
            '<td class="num" id="adj-d-' + i + '">' + (it.diff == null ? '-' : (it.diff > 0 ? '+' : '') + it.diff.toFixed(2)) + '</td>' +
            '<td class="nw" id="adj-f-' + i + '">' + (it.flag ? tag(it.flag, it.flag === '盲区' ? 'warn' : (it.flag === '被低估' ? 'info' : 'gray')) : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">' +
        btn('覆盖保存并立即生效', 'adjSave', null, 'primary') + '</div></div>' +

        /* 单项调整 */
        '<div class="card"><h3>单项调整</h3>' +
        '<div class="form-row"><label>能力项</label><div class="ctl"><select id="adj-one-code">' +
        sc.items.map(function (it) { return '<option value="' + it.code + '">' + esc(A.comp(it.code).name) + '</option>'; }).join('') +
        '</select></div></div>' +
        '<div class="form-row"><label>评价人组</label><div class="ctl"><select id="adj-one-key">' +
        ADJ_KEYS.map(function (k) { return '<option value="' + k[0] + '">' + k[1] + '</option>'; }).join('') +
        '</select></div></div>' +
        '<div class="form-row"><label>调整后的数值</label><div class="ctl">' +
        '<input type="number" step="0.1" min="1" max="5" id="adj-one-val" placeholder="1 ~ 5，留空表示该组无数值" style="width:220px"></div></div>' +
        '<div style="display:flex;gap:8px;justify-content:flex-end">' +
        btn('覆盖该项数值', 'adjOne', null, 'primary') + '</div></div>' +
        '</div></div>';

      return h;
    }
  });

  A.on('adjKw', function (v) { S.adjKw = v; A.render(); });
  A.on('adjPick', function (uid) { S.adjUid = uid; A.render(); });

  /* 输入时实时试算预览（不落库） */
  A.on('adjPreview', function () {
    var uid = S.adjUid, sc = DB.SCORES[uid];
    if (!sc) return;
    var vals = readAdjInputs();
    sc.items.forEach(function (it, i) {
      var v = vals[it.code];
      if (!v) return;                            /* 未改动的能力项不重算、不改动显示 */
      var merged = { self: it.self, up: it.up, peer: it.peer, down: it.down };
      Object.keys(v).forEach(function (k) { merged[k] = v[k]; });
      var r = calcRow(sc, merged);
      var o = document.getElementById('adj-o-' + i), d = document.getElementById('adj-d-' + i), f = document.getElementById('adj-f-' + i);
      if (o) o.innerHTML = r.other == null ? '-' : '<b>' + r.other.toFixed(2) + '</b>';
      if (d) d.textContent = r.diff == null ? '-' : (r.diff > 0 ? '+' : '') + r.diff.toFixed(2);
      if (f) f.innerHTML = r.flag ? '<span class="tag ' + (r.flag === '盲区' ? 'warn' : (r.flag === '被低估' ? 'info' : 'gray')) + '">' + r.flag + '</span>' : '';
    });
  });

  /* 覆盖保存：直接改写原始数据，不写审计日志、不产生任何记录 */
  A.on('adjSave', function () {
    if (!isAdmin()) { A.toast('无权限：仅超级管理员可执行计分调整', 'err'); return; }
    var uid = S.adjUid;
    if (!DB.SCORES[uid]) return;
    var edits = readAdjInputs();
    if (!Object.keys(edits).length) { A.toast('没有需要调整的数值', 'warn'); return; }
    V.applyAdjust(uid, edits);
    A.toast('已覆盖，全系统数据与报告已同步更新', 'ok');
    A.render();
  });

  A.on('adjOne', function () {
    if (!isAdmin()) { A.toast('无权限：仅超级管理员可执行计分调整', 'err'); return; }
    var uid = S.adjUid;
    if (!DB.SCORES[uid]) return;
    var code = (document.getElementById('adj-one-code') || {}).value;
    var key = (document.getElementById('adj-one-key') || {}).value;
    var raw = ((document.getElementById('adj-one-val') || {}).value || '').trim();
    if (!code || !key) return;
    var nv = raw === '' ? null : Math.min(5, Math.max(1, Math.round(+raw * 100) / 100));
    var cur = DB.SCORES[uid].items.filter(function (x) { return x.code === code; })[0][key];
    if (cur === nv) { A.toast('该数值与当前一致，无需调整', 'warn'); return; }
    var e = {};
    e[code] = {};
    e[code][key] = nv;
    V.applyAdjust(uid, e);
    A.toast('已覆盖，全系统数据与报告已同步更新', 'ok');
    A.render();
  });

  /* ---------------- 审计日志 ---------------- */
  A.route('audit', {
    render: function () {
      var f = S.auditFilter || 'all';
      var list = S.audit.filter(function (a) {
        if (f === 'sensitive') return a.sensitive;
        if (f === 'fail') return a.result && a.result.indexOf('失败') >= 0;
        return true;
      });
      return A.pageHead('审计日志', '操作留痕 · 敏感数据访问记录 · 保留 3 年不可删除',
        btn('导出日志', 'exportAudit')) +
        '<div class="toolbar"><div class="seg">' +
        [['all', '全部'], ['sensitive', '敏感操作'], ['fail', '失败记录']].map(function (x) {
          return '<button class="' + (f === x[0] ? 'on' : '') + '" data-act="auditFilter" data-arg="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div><div class="sp"></div>' +
        '<input type="text" placeholder="搜索操作人 / 对象" style="width:200px" data-input="auditKw"></div>' +
        '<div class="card">' + table([
          { label: '时间' }, { label: '操作人' }, { label: '角色' }, { label: '操作' }, { label: '对象' }, { label: '备注' }, { label: 'IP' }, { label: '敏感' }
        ], list.filter(function (a) {
          return !S.auditKw || (a.who + a.obj + a.act).indexOf(S.auditKw) >= 0;
        }).map(function (a) {
          return [a.t, esc(a.who), esc(a.role), esc(a.act), esc(a.obj), esc(a.note || '-'), a.ip,
            a.sensitive ? tag('敏感', 'err') : ''];
        })) + '</div>' +
        A.alert('info', '<div><b>必须留痕的操作：</b>登录/登出、角色权限变更、查看原始答卷、导出报告与原始数据、规则豁免审核、替换评价人、异常答卷判定与删除、报告得分/内容编辑、报告授权、查看报告（访问记录）。<br>' +
        '日志<b>只增不改</b>，超级管理员亦不可删除。</div>');
    }
  });
  A.on('auditFilter', function (f) { S.auditFilter = f; A.render(); });
  A.on('auditKw', function (v) { S.auditKw = v; A.render(); });
  A.on('exportAudit', function () { A.logAudit('导出审计日志', '全部'); A.toast('已导出 Excel', 'ok'); A.render(); });

  /* ---------------- 系统设置 ---------------- */
  A.route('settings', {
    render: function () {
      var tab = S.setTab || 'brand';
      var h = A.pageHead('系统设置', '企业标识 / 字典 / 参数 / 通知渠道 / 接口配置') +
        '<div class="tabs">' +
        [['brand', '企业标识'], ['dict', '数据字典'], ['param', '系统参数'], ['channel', '通知渠道'], ['api', '接口配置']].map(function (x) {
          return '<div class="tab' + (tab === x[0] ? ' on' : '') + '" data-act="setTab" data-arg="' + x[0] + '">' + x[1] + '</div>';
        }).join('') + '</div>';
      if (tab === 'brand') {
        var B = global.BRAND || {};
        var cur = B.logo || '';
        var pend = S.brandPending;
        var show = pend != null ? pend : cur;
        var _keep = B.logo;
        if (pend != null) B.logo = pend;   /* 预览用：临时替换，保存前不影响其他页面 */
        h += '<div class="card"><h3>企业标识（Logo）<span class="more">' + tag('仅超级管理员可修改', 'info') + '</span></h3>' +
          '<div class="form-row"><label>企业名称</label><div class="ctl">' +
          '<input type="text" id="brand-name" value="' + esc(B.name || '') + '" style="width:260px"> ' +
          '<span style="font-size:12.5px;color:#7b8794">用于报告页眉、导出文件与系统标题</span></div></div>' +
          '<div class="form-row"><label>当前 Logo</label><div class="ctl">' +
          '<div class="brand-preview">' +
          '<div class="pv"><em>浅色背景（登录页 / 报告 / 导出文件）</em><div>' +
          (show ? global.logoHtml(B.logoH || 30, false) : '<span class="tag gray">未设置</span>') + '</div></div>' +
          '<div class="pv"><em>深色背景（系统顶栏 / 报告窗口工具条）</em><div class="dark">' +
          (show ? global.logoHtml(B.logoH || 30, true) : '<span style="color:#fff;font-size:12.5px">未设置</span>') + '</div></div>' +
          '</div>' +
          (pend != null ? A.alert('warn', '已选择新 Logo，<b>点击「保存企业标识」后生效</b>；保存前不会影响任何页面。') : '') +
          '</div></div>' +
          '<div class="form-row"><label>上传 Logo</label><div class="ctl">' +
          '<input type="file" id="brand-file" accept="image/png,image/jpeg,image/svg+xml,image/webp" data-change="brandFile"> ' +
          '<span style="font-size:12.5px;color:#7b8794">支持 PNG / JPG / SVG / WebP，建议使用透明底 PNG，宽度 ≥ 200px</span></div></div>' +
          '<div class="form-row"><label>显示高度</label><div class="ctl">' +
          '<input type="number" id="brand-h" min="16" max="60" value="' + (B.logoH || 30) + '" style="width:90px"> px　' +
          '<span style="font-size:12.5px;color:#7b8794">系统按高度等比缩放，不改变原图比例</span></div></div>' +
          '<div style="display:flex;gap:8px;justify-content:flex-end">' +
          btn('恢复默认 Logo', 'brandReset') + btn('保存企业标识', 'brandSave', null, 'primary') + '</div></div>' +
          A.alert('info', '<div><b>Logo 展示范围（全站生效）：</b><br>' +
          '· 系统顶栏（所有角色：HR / 超级管理员 / 上级 / 被评价者 / 评价人）<br>' +
          '· 登录页（PC 端与移动端）<br>' +
          '· 个人 360 报告页面与报告独立窗口<br>' +
          '· 报告导出文件（PDF / Word）与数据导出文件页眉<br>' +
          '· 移动端原型外壳<br>' +
          '修改后全站即时生效，并记入审计日志。</div>');
        B.logo = _keep;
      } else
      if (tab === 'dict') {
        h += '<div class="card">' + table([{ label: '字典类型' }, { label: '字典项' }, { label: '操作', act: 1 }],
          DB.SETTINGS.dict.map(function (d) { return [esc(d.type), esc(d.items), btn('编辑', 'noop', null, 'sm')]; })) + '</div>';
      } else if (tab === 'param') {
        h += '<div class="card">' + table([{ label: '参数' }, { label: '值' }, { label: '说明' }, { label: '操作', act: 1 }],
          DB.SETTINGS.params.map(function (p) { return [esc(p.k), '<b>' + esc(p.v) + '</b>', esc(p.note), btn('修改', 'noop', null, 'sm')]; })) + '</div>' +
          A.alert('warn', '修改"最小有效样本量"会影响已生成报告的展示规则，请谨慎操作并记录变更原因。');
      } else if (tab === 'channel') {
        h += '<div class="card">' + table([{ label: '渠道' }, { label: '状态' }, { label: '说明' }, { label: '操作', act: 1 }],
          DB.SETTINGS.channels.map(function (c) {
            return [esc(c.name), c.on ? tag('已启用', 'ok') : tag('未接入', 'gray'), esc(c.note), btn('测试', 'noop', null, 'sm')];
          })) + '</div>';
      } else {
        h += '<div class="card"><h3>点想数据中台（组织与人员）</h3>' + A.kv([
          ['接口类型', 'REST API（HTTPS + AppKey 签名）'],
          ['同步方式', '每日 02:00 增量同步 + 手动触发'],
          ['同步内容', '组织架构、人员基本信息、岗位层级、在职状态'],
          ['失败处理', '重试 3 次，仍失败则告警至运维邮箱，不影响已有数据'],
          ['待确认', '是否提供离职标识字段、是否支持按岗位层级筛选']
        ]) + '</div>' +
        '<div class="card"><h3>泛微 OA（SSO + 待办）</h3>' + A.kv([
          ['登录方式', 'OAuth2 / CAS 单点登录（待确认 OA 版本）'],
          ['待办推送', '创建待办 → 用户点击跳转本系统（携带一次性 token）'],
          ['待办撤回', '作答完成或任务失效时自动撤回待办'],
          ['消息通知', 'OA 消息卡片（含标题、摘要、跳转按钮）'],
          ['待确认', 'OA 版本与可用接口清单、待办接口的调用频次限制']
        ]) + '</div>' +
        '<div class="card"><h3>AI 大模型（报告解读）</h3>' + A.kv([
          ['模型', 'qwen-plus（可切换）'],
          ['调用方式', 'HTTPS API，超时 30s，失败重试 2 次'],
          ['数据脱敏', '输入不含姓名、工号、手机号等个人标识'],
          ['合规', '需确认是否允许数据出网；如不允许则使用本地部署模型'],
          ['降级', '调用失败时使用模板文案兜底，HR 手工编辑']
        ]) + '</div>';
      }
      return h;
    }
  });
  A.on('setTab', function (t) { S.setTab = t; A.render(); });
  /* ---------------- 企业标识（Logo）设置 ---------------- */
  A.on('brandFile', function (v, el) {
    var f = el && el.files && el.files[0];
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { A.toast('Logo 文件不能超过 2MB', 'err'); return; }
    var rd = new FileReader();
    rd.onload = function () {
      S.brandPending = rd.result;
      A.toast('已读取「' + f.name + '」，请点击保存企业标识', 'ok');
      A.render();
    };
    rd.readAsDataURL(f);
  });
  A.on('brandSave', function () {
    var B = global.BRAND || (global.BRAND = {});
    var nameEl = document.getElementById('brand-name');
    var hEl = document.getElementById('brand-h');
    if (S.brandPending != null) { B.logo = S.brandPending; S.brandPending = null; }
    if (nameEl && nameEl.value.trim()) B.name = nameEl.value.trim();
    var hh = hEl ? parseInt(hEl.value, 10) : 30;
    B.logoH = (hh >= 16 && hh <= 60) ? hh : 30;
    if (DB.SETTINGS.brand) { DB.SETTINGS.brand.name = B.name; DB.SETTINGS.brand.logo = B.logo; DB.SETTINGS.brand.logoH = B.logoH; }
    A.logAudit('修改企业标识', '企业名称「' + B.name + '」· Logo 高度 ' + B.logoH + 'px', true);
    A.toast('企业标识已保存，全站即时生效', 'ok');
    A.render();
  });
  A.on('brandReset', function () {
    A.confirm('恢复默认 Logo', '将恢复为系统内置的企业 Logo，企业名称与显示高度一并恢复默认。', '确认恢复', function () {
      var B = global.BRAND || {};
      if (B.defaultLogo) B.logo = B.defaultLogo;
      B.name = B.defaultName || B.name;
      B.logoH = B.defaultLogoH || 30;
      S.brandPending = null;
      if (DB.SETTINGS.brand) { DB.SETTINGS.brand.name = B.name; DB.SETTINGS.brand.logo = B.logo; DB.SETTINGS.brand.logoH = B.logoH; }
      A.logAudit('恢复默认企业标识', B.name, true);
      A.toast('已恢复默认企业标识', 'ok');
      A.render();
    });
  });
  /* 供核验脚本与其它模块复用：导入模板的构造器 */
  global.AdminTpl = {
    qbiTplSheets: qbiTplSheets, miTplSheets: miTplSheets,
    qbiGuideRow: qbiGuideRow, qbiDemoRows: qbiDemoRows,
    miGuideRow: miGuideRow, miDemoRows: miDemoRows,
    QBI_HEAD: QBI_HEAD, MI_HEAD: MI_HEAD,
    isTplSkipRow: isTplSkipRow, isBlankRow: isBlankRow
  };
})(window);