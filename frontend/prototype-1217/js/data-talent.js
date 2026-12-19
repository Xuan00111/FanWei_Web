/* ============================================================
   人才盘点数据（九宫格维度数据源）与九宫格配置 / 导入记录
   ------------------------------------------------------------
   · TALENT.sources：外部人才数据源（综合绩效 / 锐途潜力 / 锐途管理能力 …），可由「数据导入」写入或新增
     综合绩效固定保留两类：上一年度综合绩效、当年度综合绩效，并在名称中标注年份
   · TALENT.values ：{ uid: { <sourceKey>: 数值 } }
   · NINEBOX       ：九宫格配置（横纵维度 + 分界线 + 格子命名 + 显示开关 + 启用状态 + 授权状态）
   · IMPORT_LOGS   ：历史导入记录（演示数据）
   ============================================================ */
(function (global) {
  'use strict';
  var DB = global.DB;

  /* ---------- 演示用确定性随机（与 data-history.js 同一套算法，保证可复现） ---------- */
  function h(s) {
    var x = 0;
    for (var i = 0; i < s.length; i++) x = (x * 131 + s.charCodeAt(i)) % 1000003;
    return x;
  }
  function rnd(s) { return (h(s) % 1000) / 1000; }
  function r1(x) { return Math.round(x * 10) / 10; }
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }

  /* ---------- 绩效年度 ----------
     当年度取当前测评项目所在年份；系统仅保留「上一年度综合绩效」与「当年度综合绩效」两类 */
  var YEAR = parseInt(String((DB.PROJECT && DB.PROJECT.start) || '2026').slice(0, 4), 10) || 2026;
  var PREV_YEAR = YEAR - 1;

  /* ---------- 外部人才数据源 ----------
     unit / min / max：分界线的取值范围；HR 在配置九宫格时据此填写分界数值 */
  var SOURCES = [
    { key: 'perfCur', name: YEAR + ' 年度综合绩效（当年度）', year: YEAR, kind: 'cur',
      unit: '分', min: 0, max: 100, from: '绩效管理系统',
      desc: YEAR + ' 年度综合绩效得分（百分制），由 HR 每年导入一次；系统仅保留「上一年度」与「当年度」两类综合绩效' },
    { key: 'perfPrev', name: PREV_YEAR + ' 年度综合绩效（上一年度）', year: PREV_YEAR, kind: 'prev',
      unit: '分', min: 0, max: 100, from: '绩效管理系统',
      desc: PREV_YEAR + ' 年度综合绩效得分（百分制），用于与当年度绩效做对照；系统仅保留「上一年度」与「当年度」两类综合绩效' },
    { key: 'pot', name: '锐途 · 潜力评估', unit: '分', min: 0, max: 100, from: '锐途测评系统',
      desc: '锐途测评中的「潜力评估」维度得分（百分制），用于识别可培养对象' },
    { key: 'ruitu', name: '锐途 · 管理能力', unit: '分', min: 0, max: 100, from: '锐途测评系统',
      desc: '锐途测评中的「管理能力」维度得分（百分制），可作为能力维度参与九宫格' }
  ];

  var values = {};
  DB.USERS.forEach(function (u) {
    if (u.status !== '在职') return;
    var cur = 62 + rnd(u.id + 'perfCur') * 34;
    /* 上一年度绩效与当年度相关：围绕当年度上下浮动 ±6 分 */
    var prev = clamp(cur + (rnd(u.id + 'perfPrev') - 0.5) * 12, 40, 100);
    values[u.id] = {
      perfCur: r1(cur),
      perfPrev: r1(prev),
      pot: r1(55 + rnd(u.id + 'pot') * 40),
      ruitu: r1(58 + rnd(u.id + 'ruitu') * 38)
    };
  });

  var TALENT = { sources: SOURCES, values: values };

  /* ---------- 九宫格配置 ----------
     x / y：维度定义
       { src:'360', pid:'P2026', modelId:'M-LEAD', follow:false, scope:'all'|'dim:十大核心能力'|'code:L1' }
         · modelId：本轴所基于的能力模型（必填）。只取该模型下的测评项目结果，
           项目与模型不一致时拒绝取数 —— 不同能力模型的 360 结果不可混用
         · 360 维度的计分口径固定为「总分（加权）」，系统唯一口径，不可选
       { src:'ext', key:'perfCur' | 'perfPrev' | 'pot' | 'ruitu' | 导入新增的 key }
     cuts：默认分界线 [低/中分界, 中/高分界]
     cutsByLevel：按职级覆盖 { '主管': { x:[..], y:[..] } }，未列出的职级用 cuts
     cells：9 个格子名称（可编辑），下标 = yb * 3 + xb（yb / xb 取 0 低 / 1 中 / 2 高）
     showNames：格子名称是否在九宫格中显示（布尔，整体开关：true = 9 个全部显示，false = 全部不显示；默认不显示）
     on：启用状态（true 已启用 / false 已停用），在列表中单击即可切换
     granted：授权状态（true 已授权 / false 未授权）；一旦授权，全司管理者均可看到
              下属各级团队在该九宫格中的分布；测评管理员始终可见全部 */
  var NINEBOX = [
    {
      id: 'NB1', name: '能力 × 绩效九宫格', on: true, created: '2026-12-02', owner: '郑HR',
      x: { src: '360', pid: 'P2026', modelId: 'M-LEAD', follow: true, scope: 'all' },
      y: { src: 'ext', key: 'perfCur' },
      cuts: { x: [3.50, 4.10], y: [70, 85] },
      cutsByLevel: {
        '主管': { x: [3.40, 4.00], y: [72, 86] },
        '经理': { x: [3.60, 4.20], y: [75, 88] }
      },
      cells: ['待改进', '合格员工', '专业能手',
              '潜力待提升', '中坚力量', '高绩效骨干',
              '待观察', '业务骨干', '明星员工'],
      showNames: false,
      granted: true
    },
    {
      id: 'NB2', name: '锐途潜力 × 绩效九宫格', on: true, created: '2026-12-05', owner: '郑HR',
      x: { src: 'ext', key: 'pot' },
      y: { src: 'ext', key: 'perfCur' },
      cuts: { x: [68, 82], y: [70, 85] },
      cutsByLevel: {},
      cells: ['待改进', '稳定贡献', '高绩效专家',
              '潜力待观察', '中坚力量', '核心骨干',
              '高潜待用', '高潜骨干', '未来领袖'],
      showNames: false,
      granted: true
    },
    {
      id: 'NB3', name: '锐途管理能力 × 锐途潜力九宫格', on: false, created: '2026-12-09', owner: '郑HR',
      x: { src: 'ext', key: 'ruitu' },
      y: { src: 'ext', key: 'pot' },
      cuts: { x: [70, 85], y: [68, 82] },
      cutsByLevel: {},
      cells: ['待发展', '稳定贡献', '管理能手',
              '潜力待观察', '中坚力量', '管理骨干',
              '高潜待用', '高潜骨干', '管理梯队'],
      showNames: false,
      granted: false
    }
  ];

  /* ---------- 导入记录（演示数据） ---------- */
  var IMPORT_LOGS = [
    { id: 'IMP-20261128-01', t: '2026-11-28 14:20', who: '郑HR', kind: '数据结果',
      file: YEAR + '年度综合绩效结果_生产序列.xlsx', size: 186432, rows: 86, ok: 86, fail: 0,
      project: YEAR + '年度综合绩效', target: YEAR + ' 年度综合绩效（当年度）（perfCur）', note: '全部匹配成功' },
    { id: 'IMP-20251130-01', t: '2025-11-30 10:05', who: '郑HR', kind: '数据结果',
      file: PREV_YEAR + '年度综合绩效结果_生产序列.xlsx', size: 179204, rows: 83, ok: 83, fail: 0,
      project: PREV_YEAR + '年度综合绩效', target: PREV_YEAR + ' 年度综合绩效（上一年度）（perfPrev）', note: '全部匹配成功' },
    { id: 'IMP-20261120-02', t: '2026-11-20 09:40', who: '郑HR', kind: '测评报告',
      file: '锐途管理能力测评_王建国.pdf', size: 842137, rows: 1, ok: 1, fail: 0,
      project: '2026年锐途管理能力测评', target: '王建国（10045）', note: '外部测评报告，已归档至个人报告' }
  ];

  DB.TALENT = TALENT;
  DB.NINEBOX = NINEBOX;
  DB.IMPORT_LOGS = IMPORT_LOGS;
})(window);
