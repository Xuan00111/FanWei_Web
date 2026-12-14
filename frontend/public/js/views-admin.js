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
      var sel = S.orgSel || '船体车间';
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
          [['10301', '刘强', '船体车间', '主管', '主管'], ['10305', '何静', '涂装车间', '主管', '主管'], ['10312', '郑凯', '机电车间一班', '班组长', '组长']].map(function (r) {
            return [r[0], esc(r[1]), esc(r[2]), esc(r[3]), esc(r[4]), btn('纳入本项目', 'noop', null, 'sm') + ' ' + btn('忽略', 'noop', null, 'sm')];
          })) + '</div>' +
        '<div class="card"><h3>信息变更</h3>' +
        table([{ label: '工号' }, { label: '姓名' }, { label: '变更字段' }, { label: '原值' }, { label: '新值' }, { label: '影响', act: 1 }],
          [['10045', '王建国', '岗位', '副主管', '主管', '层级变更，评价关系需复核'],
            ['10210', '孙伟', '部门', '船体车间二班', '船体车间一班', '上级不变'],
            ['10088', '李敏', '岗位', '主管', '高级主管', '层级变更，评价关系需复核'],
            ['10231', '郑涛', '岗位', '副班组长', '班组长', '无'],
            ['10051', '赵强', '部门', '涂装车间', '船体车间', '上级变更，评价关系需重新指定']].map(function (r) {
            return [r[0], esc(r[1]), esc(r[2]), esc(r[3]), esc(r[4]),
              r[5].indexOf('复核') >= 0 || r[5].indexOf('重新') >= 0 ? tag(r[5], 'warn') : esc(r[5])];
          })) +
        A.alert('warn', '⚠ <b>层级或上级变更会影响评价关系</b>（例如原上级已不是直接上级）。系统不会自动修改已生效的评价关系，需 HR 确认后处理。') + '</div>' +
        '<div class="card"><h3>离职人员</h3>' +
        table([{ label: '工号' }, { label: '姓名' }, { label: '部门' }, { label: '岗位' }, { label: '处理方式' }],
          [['10255', '马超', '涂装车间一班', '班组长', '自动标记离职；未完成的作答任务标记失效；历史数据保留'],
            ['10277', '周涛', '机电车间一班', '班组长', '自动标记离职；未完成的作答任务标记失效；历史数据保留']].map(function (r) {
            return [r[0], esc(r[1]), esc(r[2]), esc(r[3]), esc(r[4])];
          })) + '</div>';
    }
  });

  /* ---------------- 能力模型 ---------------- */
  A.route('model', {
    render: function () {
      var sel = S.modelSel || 'C1';
      var c = A.comp(sel);
      return A.pageHead('能力模型管理', '企业已有能力模型，系统提供维护与导入能力；<b>大维度标签可由 HR 自定义</b>；题本题目需绑定到能力项',
        btn('导入能力模型', 'importModel') + btn('新增能力维度', 'addDim') + btn('新增能力项', 'addComp', null, 'primary')) +
        A.alert('info', '<div><b>能力大维度：</b>默认包含<b>管理能力 / 专业能力 / 通用能力</b>三类；HR 可新增、重命名或停用大维度标签，能力项归属到大维度下。<br>' +
        '<b>已发布题本所引用的能力项</b>不可删除，改名会影响历史报告展示，请谨慎操作。</div>') +
        '<div class="grid" style="grid-template-columns:320px 1fr">' +
        '<div class="card"><h3>能力结构</h3>' + DB.MODEL.map(function (d, di) {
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
        '<span class="more">' + tag(A.dimOf(c.code), 'info') + ' ' + btn('编辑', 'editComp', c.code, 'sm') + '</span></h3>' +
        A.kv([['能力描述', esc(c.desc)],
          ['所属大维度', esc(A.dimOf(c.code))],
          ['关联题目', DB.QBANK.filter(function (q) { return q.comp === c.code; }).length + ' 道'],
          ['BARS 锚定', '已配置（1/3/5 分行为描述）'],
          ['适用层级', '组长 / 主管 / 经理 / 总监']]) +
        '<div style="margin-top:12px;font-size:13px;color:#52606d;margin-bottom:6px"><b>行为锚定（BARS）</b></div>' +
        [5, 3, 1].map(function (lv) {
          return '<div style="font-size:13.5px;margin-bottom:6px"><b style="color:#1f4e79">' + lv + ' 分：</b>' + esc((DB.BARS[c.code] || {})[lv] || '（待配置）') + '</div>';
        }).join('') +
        '<div style="margin-top:12px;font-size:13px;color:#52606d;margin-bottom:6px"><b>关联题目</b></div>' +
        DB.QBANK.map(function (q, i) { return q.comp === c.code ? { q: q, i: i } : null; }).filter(Boolean).map(function (x) {
          return '<div style="font-size:13.5px;padding:6px 0;border-bottom:1px dashed #e1e7ee">' +
            '<span class="mono" style="color:#7b8794">Q' + (x.i + 1) + '</span>　' + esc(x.q.stem) + '。</div>';
        }).join('') + '</div></div>';
    }
  });
  A.on('selComp', function (c) { S.modelSel = c; A.render(); });
  A.on('addDim', function () {
    A.modal('新增能力维度（大维度标签）',
      '<div class="form-row"><label>维度名称</label><div class="ctl"><input type="text" id="dm-name" placeholder="如：领导力 / 数字化能力 / 质量意识"></div></div>' +
      '<div class="form-row"><label>维度说明</label><div class="ctl"><textarea id="dm-desc" placeholder="选填，用于说明该维度的范围"></textarea></div></div>' +
      A.alert('info', '维度标签用于能力项归类与报告展示，HR 可随时新增或重命名。'),
      btn('取消', 'closeModal') + btn('保存', 'saveDim', null, 'primary'));
  });
  A.on('saveDim', function () {
    var name = document.getElementById('dm-name').value.trim();
    if (!name) { A.toast('请填写维度名称', 'err'); return; }
    if (DB.MODEL.some(function (d) { return d.dim === name; })) { A.toast('该维度已存在', 'err'); return; }
    DB.MODEL.push({ dim: name, items: [] });
    A.logAudit('新增能力维度', name);
    A.closeModal();
    A.toast('能力维度已添加', 'ok');
    A.render();
  });
  A.on('renameDim', function (i) {
    var d = DB.MODEL[i];
    A.modal('重命名能力维度',
      '<div class="form-row"><label>原名称</label><div class="ctl"><input type="text" value="' + esc(d.dim) + '" readonly></div></div>' +
      '<div class="form-row"><label>新名称</label><div class="ctl"><input type="text" id="rd-name" value="' + esc(d.dim) + '"></div></div>' +
      A.alert('warn', '⚠ 重命名会影响历史报告中的维度展示，请谨慎操作并记录变更原因。'),
      btn('取消', 'closeModal') + btn('保存', 'saveRenameDim', i, 'primary'));
  });
  A.on('saveRenameDim', function (i) {
    var name = document.getElementById('rd-name').value.trim();
    if (!name) { A.toast('请填写新名称', 'err'); return; }
    var old = DB.MODEL[i].dim;
    DB.MODEL[i].dim = name;
    A.logAudit('重命名能力维度', old + ' → ' + name);
    A.closeModal();
    A.toast('维度已重命名', 'ok');
    A.render();
  });
  A.on('editComp', function (code) {
    var c = A.comp(code);
    A.modal('编辑能力项 · ' + esc(c.name),
      '<div class="form-row"><label>所属大维度</label><div class="ctl"><select id="ec-dim">' +
      DB.MODEL.map(function (d) { return '<option' + (d.dim === A.dimOf(code) ? ' selected' : '') + '>' + esc(d.dim) + '</option>'; }).join('') +
      '</select></div></div>' +
      '<div class="form-row"><label>能力项名称</label><div class="ctl"><input type="text" id="ec-name" value="' + esc(c.name) + '"></div></div>' +
      '<div class="form-row"><label>能力描述</label><div class="ctl"><textarea id="ec-desc">' + esc(c.desc) + '</textarea></div></div>',
      btn('取消', 'closeModal') + btn('保存', 'saveCompEdit', code, 'primary'));
  });
  A.on('saveCompEdit', function (code) {
    var name = document.getElementById('ec-name').value.trim();
    if (!name) { A.toast('请填写能力项名称', 'err'); return; }
    var dim = document.getElementById('ec-dim').value;
    var it = null, from = null;
    DB.MODEL.forEach(function (d) {
      d.items.forEach(function (x) { if (x.code === code) { it = x; from = d; } });
    });
    if (!it) return;
    it.name = name;
    it.desc = document.getElementById('ec-desc').value;
    if (from.dim !== dim) {
      from.items = from.items.filter(function (x) { return x.code !== code; });
      DB.MODEL.forEach(function (d) { if (d.dim === dim) d.items.push(it); });
    }
    A.logAudit('编辑能力项', code + ' ' + name);
    A.closeModal();
    A.toast('能力项已保存', 'ok');
    A.render();
  });
  A.on('addComp', function (dimArg) {
    A.modal('新增能力项',
      '<div class="form-row"><label>所属维度</label><div class="ctl"><select id="mc-dim">' +
      DB.MODEL.map(function (d) { return '<option' + (d.dim === dimArg ? ' selected' : '') + '>' + esc(d.dim) + '</option>'; }).join('') +
      '</select></div></div>' +
      '<div class="form-row"><label>能力项编码</label><div class="ctl"><input type="text" id="mc-code" placeholder="如 C10"></div></div>' +
      '<div class="form-row"><label>能力项名称</label><div class="ctl"><input type="text" id="mc-name" placeholder="如 变更管理"></div></div>' +
      '<div class="form-row"><label>能力描述</label><div class="ctl"><textarea id="mc-desc"></textarea></div></div>',
      btn('取消', 'closeModal') + btn('保存', 'saveComp', null, 'primary'));
  });
  A.on('saveComp', function () {
    var code = document.getElementById('mc-code').value.trim();
    var name = document.getElementById('mc-name').value.trim();
    if (!code || !name) { A.toast('请填写编码与名称', 'err'); return; }
    var dim = document.getElementById('mc-dim').value;
    var hit = false;
    DB.MODEL.forEach(function (d) { if (d.dim === dim) { d.items.push({ code: code, name: name, desc: document.getElementById('mc-desc').value }); hit = true; } });
    if (!hit) { A.toast('请先选择所属维度', 'err'); return; }
    DB.BARS[code] = { 1: '（待配置）', 3: '（待配置）', 5: '（待配置）' };
    A.logAudit('新增能力项', code + ' ' + name);
    A.closeModal();
    A.toast('能力项已添加', 'ok');
    A.render();
  });
  A.on('importModel', function () {
    A.modal('导入能力模型',
      A.alert('info', '按模板上传 Excel（能力维度 / 能力项编码 / 能力项名称 / 能力描述 / BARS 1分/3分/5分）。维度列可填任意自定义标签。') +
      '<div class="form-row"><label>选择文件</label><div class="ctl"><input type="text" value="能力模型_生产序列管理者_V2.xlsx" readonly></div></div>' +
      A.alert('ok', '校验通过：共 ' + DB.MODEL.length + ' 个维度、' + A.allComps().length + ' 个能力项，' + (A.allComps().length * 3) + ' 条 BARS 描述，无编码重复。'),
      btn('取消', 'closeModal') + btn('确认导入', 'noop', null, 'primary'), 'wide');
  });

  /* ---------------- 题本管理 ---------------- */
  A.route('qbank', {
    render: function () {
      var tab = S.qbTab || 'list';
      var h = A.pageHead('题本管理', '题本<b>内容由咨询顾问交付</b>，系统负责承载、配置、版本与预览',
        btn('导入题本', 'go', 'qbank-import', 'primary') + btn('题目预览', 'go', 'qbank-preview')) +
        '<div class="tabs">' +
        [['list', '题本列表'], ['detail', '题目维护']].map(function (x) {
          return '<div class="tab' + (tab === x[0] ? ' on' : '') + '" data-act="qbTab" data-arg="' + x[0] + '">' + x[1] + '</div>';
        }).join('') + '</div>';

      if (tab === 'list') {
        h += '<div class="card">' + table([
          { label: '题本名称' }, { label: '版本' }, { label: '状态' }, { label: '题目数', num: 1 }, { label: '适用对象' },
          { label: '来源' }, { label: '更新时间' }, { label: '操作', act: 1 }
        ], [
          ['生产序列管理者360题本', 'V1.0', tag('已发布', 'ok'), DB.QBANK.length + ' + ' + DB.OPEN_Q.length + ' 开放题', '生产序列管理者', tag('顾问交付（Excel导入）', 'info'), '2026-11-28',
            btn('查看题目', 'qbTab', 'detail', 'sm') + ' ' + btn('预览', 'go', 'qbank-preview', 'sm') + ' ' + btn('复制为新版本', 'noop', null, 'sm')],
          ['生产序列管理者360题本', 'V0.9', tag('已归档', 'gray'), '38 + 3 开放题', '生产序列管理者', tag('顾问交付（Excel导入）', 'info'), '2026-11-05',
            btn('查看题目', 'qbTab', 'detail', 'sm')]
        ]) + '</div>' +
        A.alert('warn', '⚠ <b>已发布的题本不可直接修改</b>（否则已作答数据将无法对应）。如需调整题目，请复制为新版本，新版本仅可用于新项目。') +
        A.alert('info', '<div><b>IT 需实现的承载能力：</b>题目 CRUD / 批量导入与校验 / BARS 锚定维护 / 题目排序与必答设置 / 版本管理 / 作答效果预览。<br>' +
        '<b>题本口径：</b>自评与他评使用<b>完全相同</b>的题本（题干为行为描述，不做人称称谓区分）；<b>全部题目必答，题本中不设"无法评价"项</b>。<br>' +
        '<b>不需要 IT 做的：</b>题目措辞优化、题目质量分析（区分度/难度计算）、题本评审流程——这些由咨询顾问负责。</div>');
      } else {
        var f = S.qbComp || 'all';
        var qs = A.questions().filter(function (q) { return f === 'all' ? true : q.comp === f; });
        h += '<div class="toolbar"><div class="seg">' +
          [['all', '全部']].concat(DB.MODEL.reduce(function (a, d) { return a.concat(d.items.map(function (i) { return [i.code, i.name]; })); }, []))
            .map(function (x) {
              return '<button class="' + (f === x[0] ? 'on' : '') + '" data-act="qbComp" data-arg="' + x[0] + '">' + x[1] + '</button>';
            }).join('') + '</div><div class="sp"></div>' +
          btn('批量导入', 'go', 'qbank-import', 'sm') + '</div>' +
          '<div class="card">' + table([
            { label: '题号' }, { label: '能力维度' }, { label: '能力项' }, { label: '题干（行为描述，自评与他评通用）' }, { label: '题型' }, { label: '必答' }, { label: '操作', act: 1 }
          ], qs.map(function (q) {
            return ['<span class="mono">' + q.id + '</span>', tag(A.dimOf(q.comp), 'gray'), esc(A.comp(q.comp).name),
              esc(q.stem) + '。',
              tag('量表题', 'info'), tag('必答', 'err'),
              btn('编辑', 'editQ', q.id, 'sm') + ' ' + btn('BARS', 'viewBars', q.comp, 'sm')];
          })) + '</div>' +
          '<div class="card"><h3>开放题</h3>' + table([
            { label: '编号' }, { label: '题干（自评与他评通用）' }, { label: '字数上限', num: 1 }, { label: '必答' }
          ], DB.OPEN_Q.map(function (o) {
            return ['<span class="mono">' + o.id + '</span>', esc(o.text), o.max, o.required ? tag('必答', 'err') : tag('选填', 'gray')];
          })) +
          A.alert('info', '<b>统一题本机制：</b>HR 只维护一份"行为描述"，自评与他评<b>使用完全相同的题本</b>，仅"评价对象"不同（自评时评价对象为本人），不需要维护两套题干，也不需要人称称谓区分。题本中不设"无法评价"项，全部题目必答。') + '</div>';
      }
      return h;
    }
  });
  A.on('qbTab', function (t) { S.qbTab = t; A.render(); });
  A.on('qbComp', function (c) { S.qbComp = c; A.render(); });
  A.on('viewBars', function (code) {
    var c = A.comp(code);
    A.modal('BARS 行为锚定 · ' + esc(c.name),
      '<div style="font-size:13px;color:#52606d;margin-bottom:10px">' + esc(c.desc) + '</div>' +
      [5, 3, 1].map(function (lv) {
        return '<div style="margin-bottom:10px"><b style="color:#1f4e79">' + lv + ' 分</b><div style="font-size:13.5px;margin-top:2px">' + esc(DB.BARS[code][lv]) + '</div></div>';
      }).join('') +
      A.alert('info', 'BARS 描述在评价人作答时通过"查看评分参考"展开，用于提升评分一致性。'),
      btn('关闭', 'closeModal') + btn('编辑', 'noop', null, 'primary'));
  });
  A.on('editQ', function (qid) {
    var q = A.questions().filter(function (x) { return x.id === qid; })[0];
    A.modal('编辑题目 · ' + qid,
      '<div class="form-row"><label>能力项</label><div class="ctl"><select id="eq-comp">' +
      A.allComps().map(function (it) {
        return '<option value="' + it.code + '"' + (it.code === q.comp ? ' selected' : '') + '>' + esc(A.dimOf(it.code)) + ' / ' + esc(it.name) + '</option>';
      }).join('') + '</select></div></div>' +
      '<div class="form-row"><label>行为描述</label><div class="ctl"><textarea id="eq-stem">' + esc(q.stem) + '</textarea>' +
      '<div style="font-size:12.5px;color:#7b8794;margin-top:4px">题干为行为描述，<b>自评与他评完全通用</b>，不需要人称称谓</div></div></div>' +
      '<div class="form-row"><label>选项分值</label><div class="ctl"><input type="text" readonly value="5=非常符合 / 4=比较符合 / 3=基本符合 / 2=较少符合 / 1=很不符合（全部必答，不设无法评价）"></div></div>' +
      '<div class="form-row"><label>必答</label><div class="ctl"><label class="inline"><input type="checkbox" checked disabled> 是（题本不设"无法评价"项）</label></div></div>',
      btn('取消', 'closeModal') + btn('保存', 'saveQ', qid, 'primary'), 'wide');
  });
  A.on('saveQ', function (qid) {
    var idx = +qid.slice(1) - 1;
    var stem = document.getElementById('eq-stem').value.trim();
    if (stem) DB.QBANK[idx].stem = stem;
    DB.QBANK[idx].comp = document.getElementById('eq-comp').value;
    A.logAudit('编辑题目', qid);
    A.closeModal();
    A.toast('题目已保存（已发布题本需复制新版本后生效）', 'warn');
    A.render();
  });

  /* 题本导入（主路径） */
  A.route('qbank-import', {
    render: function () {
      return A.crumb([['题本管理', 'qbank'], ['导入', null]]) +
        A.pageHead('题本导入', '题本由咨询顾问以 Excel 交付，系统负责格式校验与入库',
          btn('下载导入模板', 'noop') + btn('返回', 'go', 'qbank')) +
        '<div class="card"><h3>第一步：上传文件</h3>' +
        '<div style="border:2px dashed #cfd8e3;border-radius:8px;padding:28px;text-align:center;background:#fafbfc">' +
        '<div style="font-size:15px;margin-bottom:6px">📄 生产序列管理者360题本_V1.0.xlsx</div>' +
        '<div style="font-size:12.5px;color:#7b8794;margin-bottom:12px">已上传 · 1.2 MB · 2026-11-28 14:20</div>' +
        btn('重新选择文件', 'noop', null, 'sm') + '</div></div>' +
        '<div class="card"><h3>第二步：校验结果</h3>' +
        '<div class="grid g4" style="margin-bottom:12px">' +
        A.stat(A.qTotal(), '题目总数', DB.QBANK.length + ' 量表题 + ' + DB.OPEN_Q.length + ' 开放题') + A.stat(A.allComps().length, '覆盖能力项', '全部已绑定') +
        A.stat(1, '题干版本', '自评与他评共用同一题本') + A.stat(2, '校验错误', '需修正后导入') + '</div>' +
        A.alert('err', '<b>发现 2 处错误，无法导入：</b>') +
        table([{ label: '行号' }, { label: '字段' }, { label: '错误内容' }, { label: '建议' }],
          [['12', '能力项编码', 'C9（能力模型中不存在）', '改为已存在的能力项编码，或先在"能力模型"中新增 C9'],
            ['38', '选项分值', '分值 6 超出 1~5 范围', '修正为 1~5']]) +
        A.alert('ok', '✔ 其他校验通过：题干非空、无重复题干、必答标记合法、未出现"无法评价"选项、开放题字数上限在 100~1000 之间、BARS 描述完整。') +
        '<div style="display:flex;gap:8px;justify-content:flex-end">' +
        btn('下载错误清单', 'noop') + btn('重新上传', 'noop') + '<button class="btn primary disabled">导入（存在错误）</button></div></div>' +
        '<div class="card"><h3>导入模板字段说明</h3>' +
        table([{ label: '字段' }, { label: '必填' }, { label: '说明' }],
          [['题号', '是', '唯一标识，如 Q1'],
            ['能力项编码', '是', '必须存在于能力模型中'],
            ['行为描述', '是', '不含主语；自评与他评使用同一份题干，不做人称称谓区分'],
            ['题型', '是', '量表题 / 开放题'],
            ['选项分值', '量表题必填', '1~5；全部必答，不设"无法评价"'],
            ['必答', '是', '是 / 否'],
            ['BARS_1分 / BARS_3分 / BARS_5分', '否', '行为锚定描述，作答时展示'],
            ['字数上限', '开放题必填', '100~1000']]) + '</div>';
    }
  });

  /* 题目预览（评价人视角） */
  A.route('qbank-preview', {
    render: function () {
      var qs = A.questions().slice(0, 6);
      return A.crumb([['题本管理', 'qbank'], ['题目预览', null]]) +
        A.pageHead('题目预览（作答视角）', '所见即所得：预览评价人实际看到的作答界面（自评与他评为同一题本）',
          btn('返回', 'go', 'qbank')) +
        '<div class="card">' +
        '<div class="anon-bar"><span>🔒</span><div>匿名承诺：你的评价将以匿名方式呈现。被评价者只会看到本组的汇总结果。</div></div>' +
        qs.map(function (q) {
          return '<div class="q-item"><div class="qt"><span class="no">' + q.no + '.</span>' +
            esc(A.questionText(q)) + '<span class="req">*</span></div>' +
            '<div class="opts">' +
            ['5 非常符合', '4 比较符合', '3 基本符合', '2 较少符合', '1 很不符合'].map(function (t) {
              return '<span class="opt">' + t + '</span>';
            }).join('') + '</div></div>';
        }).join('') +
        '<div style="text-align:center;color:#7b8794;font-size:13px;padding:10px">…… 共 ' + DB.QBANK.length + ' 道量表题 + ' + DB.OPEN_Q.length + ' 道开放题，全部必答 ……</div>' +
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
        '· 保存后，<b>个人报告、团队结果、对比分析、群体报告、历史对比、导出数据</b>全部立即以调整后的数值为准；他人界面同步更新<br>' +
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
})(window);
