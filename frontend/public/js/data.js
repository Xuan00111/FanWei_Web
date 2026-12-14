/* ============================================================
   360人才测评系统 · 交互原型 —— 演示数据
   所有数据为模拟数据，仅用于演示界面与交互逻辑
   ============================================================ */
(function (global) {
  'use strict';

  /* ---------- 组织架构 ---------- */
  var ORG = [
    { id: 'o1', name: '实达', children: [
      { id: 'o2', name: '生产中心', children: [
        { id: 'o7', name: '生产中心本部' },
        { id: 'o3', name: '船体车间', children: [
          { id: 'o31', name: '船体车间一班' }, { id: 'o32', name: '船体车间二班' }, { id: 'o33', name: '船体车间三班' }
        ]},
        { id: 'o4', name: '涂装车间', children: [ { id: 'o41', name: '涂装车间一班' } ] },
        { id: 'o5', name: '机电车间', children: [ { id: 'o51', name: '机电车间一班' } ] }
      ]},
      { id: 'o6', name: '职能中心', children: [
        { id: 'o61', name: '人力资源部' }, { id: 'o62', name: '信息技术部' }
      ]}
    ]}
  ];

  /* ---------- 人员 ---------- */
  var USERS = [
    { id: 'u1',  name: '张三',   no: '10012', org: '船体车间',     pos: '车间主任',   level: '经理', status: '在职' },
    { id: 'u2',  name: '王建国', no: '10045', org: '船体车间',     pos: '主管',       level: '主管', status: '在职' },
    { id: 'u3',  name: '赵强',   no: '10051', org: '船体车间',     pos: '主管',       level: '主管', status: '在职' },
    { id: 'u4',  name: '李敏',   no: '10088', org: '涂装车间',     pos: '主管',       level: '主管', status: '在职' },
    { id: 'u5',  name: '陈静',   no: '10103', org: '机电车间',     pos: '主管',       level: '主管', status: '在职' },
    { id: 'u6',  name: '刘洋',   no: '10020', org: '涂装车间',     pos: '车间主任',   level: '经理', status: '在职' },
    { id: 'u7',  name: '陈建',   no: '10027', org: '机电车间',     pos: '车间主任',   level: '经理', status: '在职' },
    { id: 'u8',  name: '孙伟',   no: '10210', org: '船体车间一班', pos: '班组长',     level: '组长', status: '在职' },
    { id: 'u9',  name: '周杰',   no: '10216', org: '船体车间二班', pos: '班组长',     level: '组长', status: '在职' },
    { id: 'u10', name: '吴磊',   no: '10223', org: '船体车间三班', pos: '班组长',     level: '组长', status: '在职' },
    { id: 'u11', name: '郑涛',   no: '10231', org: '船体车间三班', pos: '班组长',     level: '组长', status: '在职' },
    { id: 'u12', name: '何磊',   no: '10240', org: '机电车间一班', pos: '班组长',     level: '组长', status: '在职' },
    { id: 'u13', name: '郑HR',   no: '20011', org: '人力资源部',   pos: 'HR（测评管理员）',   level: '职能', status: '在职' },
    { id: 'u14', name: '李超级', no: '30002', org: '人力资源部',   pos: '超级管理员', level: '职能', status: '在职' },
    { id: 'u15', name: '马超',   no: '10255', org: '涂装车间一班', pos: '班组长',     level: '组长', status: '离职' },
    { id: 'u26', name: '周明',   no: '10003', org: '生产中心本部', pos: '生产总监',   level: '总监', status: '在职' },
    { id: 'u27', name: '高远',   no: '10002', org: '生产中心本部', pos: '生产副总裁', level: 'VP',   status: '在职' },
    { id: 'u28', name: '林总',   no: '10001', org: '实达',     pos: '总经理',     level: '高管', status: '在职' }
  ];

  /* ---------- 能力模型（企业已有，HR维护；大维度标签可自定义） ---------- */
  var MODEL = [
    { dim: '管理能力', items: [
      { code: 'C1', name: '团队领导',     desc: '合理分配任务、指导下属、营造团队氛围并关注成员成长' },
      { code: 'C2', name: '沟通协作',     desc: '清晰表达、倾听反馈、跨部门协同与冲突处理' },
      { code: 'C3', name: '决策与问题解决', desc: '识别问题、分析根因、果断决策并推动闭环' },
      { code: 'C4', name: '目标与计划管理', desc: '目标分解、计划制定、进度跟踪与偏差纠正' }
    ]},
    { dim: '专业能力', items: [
      { code: 'C5', name: '生产现场管理', desc: '作业组织、现场秩序、工艺纪律与设备点检' },
      { code: 'C6', name: '质量与安全',   desc: '质量标准执行、隐患识别、风险预防与合规' },
      { code: 'C7', name: '成本与效率',   desc: '物料损耗控制、工时效率、瓶颈改善与资源利用' }
    ]},
    { dim: '通用能力', items: [
      { code: 'C8', name: '责任心与执行力', desc: '主动跟进、兑现承诺、不推诿、无人监督时仍按标准执行' },
      { code: 'C9', name: '学习与适应',   desc: '主动学习新方法、接受反馈、适应变化并沉淀经验' }
    ]}
  ];

  /* ---------- 题本（咨询顾问交付，IT仅承载） ----------
     题干为"行为描述"，不含主语；自评与他评使用完全相同的题本，不做人称区分 */
  var QBANK = [
    { comp: 'C1', stem: '合理分配任务，并明确说明交付标准与时间要求' },
    { comp: 'C1', stem: '当下属工作遇到困难时，提供具体指导而非直接代替完成' },
    { comp: 'C1', stem: '公正对待每一位下属，不因个人好恶影响工作安排' },
    { comp: 'C1', stem: '在团队中营造互相支持、愿意开口求助的氛围' },
    { comp: 'C1', stem: '关注下属的成长需求，并提供相应的学习与实践机会' },
    { comp: 'C1', stem: '在任务紧张时合理调配人力，保证关键节点不受影响' },

    { comp: 'C2', stem: '清晰表达工作意图，让下属能够准确理解要求' },
    { comp: 'C2', stem: '认真倾听不同意见，即使与自己的判断不一致' },
    { comp: 'C2', stem: '在跨班组协作出现分歧时，主动澄清目标并达成一致' },
    { comp: 'C2', stem: '及时向上级反馈现场问题，不隐瞒、不拖延' },
    { comp: 'C2', stem: '对下属的诉求给予明确回应，不了了之' },
    { comp: 'C2', stem: '在跨部门沟通中维护团队立场，同时不激化矛盾' },

    { comp: 'C3', stem: '面对生产异常时能够快速判断并采取处置措施' },
    { comp: 'C3', stem: '分析问题时追根溯源，而不是只处理表面现象' },
    { comp: 'C3', stem: '在信息不充分的情况下也能做出合理决策并说明依据' },
    { comp: 'C3', stem: '对已发现的问题持续跟踪直到真正闭环' },
    { comp: 'C3', stem: '鼓励下属提出改进建议，并对可行建议予以采纳' },
    { comp: 'C3', stem: '在决策失误后能够主动复盘并承担相应责任' },

    { comp: 'C4', stem: '将上级目标分解为班组可执行的具体任务' },
    { comp: 'C4', stem: '制定计划时考虑人员、设备与物料等资源约束' },
    { comp: 'C4', stem: '按节点跟踪计划执行情况，并及时提醒滞后项' },
    { comp: 'C4', stem: '在计划受阻时主动调整方案而不是被动等待' },
    { comp: 'C4', stem: '对关键指标保持关注，能够说出当前偏差与原因' },
    { comp: 'C4', stem: '在多任务并行时能够区分优先级并合理排序' },

    { comp: 'C5', stem: '按工艺要求组织生产，不随意简化作业流程' },
    { comp: 'C5', stem: '保持现场作业秩序，物料与工器具摆放符合要求' },
    { comp: 'C5', stem: '组织班前会并明确当班重点与注意事项' },
    { comp: 'C5', stem: '对设备异常能够及时发现并按规定报修' },
    { comp: 'C5', stem: '在交接班时做到事项清楚、责任明确' },
    { comp: 'C5', stem: '对现场改善活动积极参与并推动落实' },

    { comp: 'C6', stem: '严格执行安全操作规程，不带头违章' },
    { comp: 'C6', stem: '发现安全隐患时立即处置或上报，不视而不见' },
    { comp: 'C6', stem: '对质量标准执行严格，不因进度压力降低要求' },
    { comp: 'C6', stem: '组织或参与安全教育，并对下属掌握情况予以确认' },
    { comp: 'C6', stem: '对发生的问题按规定如实记录，不瞒报、不改写' },
    { comp: 'C6', stem: '在质量与进度冲突时能够坚持质量底线' },

    { comp: 'C7', stem: '关注物料损耗，并采取具体措施减少浪费' },
    { comp: 'C7', stem: '合理安排工时，避免无效等待与重复作业' },
    { comp: 'C7', stem: '能够识别影响效率的瓶颈环节并推动改善' },
    { comp: 'C7', stem: '在安排生产时兼顾成本与交付要求' },
    { comp: 'C7', stem: '对班组物料与工具的使用情况做到心中有数' },
    { comp: 'C7', stem: '提出过有实际效果的降本或提效改进措施' },

    { comp: 'C8', stem: '对分配到的任务主动跟进，不等上级催促' },
    { comp: 'C8', stem: '答应的事项按时兑现，确无法完成时提前说明' },
    { comp: 'C8', stem: '工作中遇到问题不推诿，主动承担解决责任' },
    { comp: 'C8', stem: '在无人监督时仍然按标准与流程执行' },
    { comp: 'C8', stem: '对反复出现的问题主动提出改进并落实到位' },
    { comp: 'C8', stem: '交接工作时把未完成事项与风险讲清楚' },

    { comp: 'C9', stem: '主动学习新的工艺、标准或工具，并应用到实际工作' },
    { comp: 'C9', stem: '接受他人的批评建议，并落实到具体行动' },
    { comp: 'C9', stem: '在环境或要求发生变化时能较快调整工作方式' },
    { comp: 'C9', stem: '总结经验教训并与团队分享' },
    { comp: 'C9', stem: '遇到不懂的问题主动请教或查证，不凭猜测处理' },
    { comp: 'C9', stem: '关注同行或兄弟单位的好做法并尝试引入' }
  ];

  /* BARS 行为锚定（按能力项配置，作答时作为评分参考展示） */
  var BARS = {
    C1: { 1: '很少明确任务要求与标准，下属常需反复确认；对下属困难较少回应。', 3: '能分配任务并说明基本要求；下属遇到困难时会给予一定指导。', 5: '任务分配与标准清晰且因人而异；主动指导下属并关注其成长，团队氛围积极。' },
    C2: { 1: '表达含糊或以指令代替沟通；较少倾听不同意见，反馈常无回应。', 3: '能清楚表达要求并听取意见；跨班组分歧多数能协调解决。', 5: '表达清晰、善于倾听；主动化解冲突并达成一致，上下沟通渠道顺畅。' },
    C3: { 1: '遇问题多依赖上级指示；处理停留在表面，闭环跟踪不足。', 3: '能独立处理常见问题；分析有一定深度，多数问题能跟踪闭环。', 5: '快速判断并追根溯源；决策有依据、敢于担责，推动问题彻底闭环。' },
    C4: { 1: '目标分解不清，计划性弱；进度滞后时较少主动调整。', 3: '能分解目标并制定计划；按节点跟踪，偏差能及时提醒。', 5: '目标分解可执行、资源匹配合理；持续跟踪并主动纠偏，优先级清晰。' },
    C5: { 1: '工艺纪律执行不严；现场秩序较乱，交接事项不清。', 3: '基本按工艺组织生产；现场秩序可维持，交接基本清楚。', 5: '严格按工艺组织生产；现场规范有序，主动推动改善并落实。' },
    C6: { 1: '安全规程执行不严；隐患发现后处置不及时，问题记录不完整。', 3: '能执行安全与质量要求；发现隐患会处置或上报，记录较完整。', 5: '严格执行标准并带动他人；主动识别风险并预防，问题如实记录闭环。' },
    C7: { 1: '对损耗与效率关注较少；很少提出改进措施。', 3: '有成本意识并采取基本措施；能识别部分效率瓶颈。', 5: '系统控制损耗与工时；主动识别瓶颈并推动有实效的降本提效措施。' },
    C8: { 1: '任务需反复催促；遇问题易推诿，无人监督时标准明显放松。', 3: '能按要求完成任务并兑现承诺；偶有滞后但会说明。', 5: '主动跟进并提前预警；不推诿、无人监督仍按标准执行，并推动问题根治。' },
    C9: { 1: '对新技术新方法抵触；对他人的建议很少采纳。', 3: '愿意学习并接受建议；要求变化时能调整做法。', 5: '主动学习并落地应用；开放接受反馈、沉淀经验并分享，带动团队改进。' }
  };

  /* 开放题（与量表题一致：自评与他评使用同一份题干，不做人称区分） */
  var OPEN_Q = [
    { id: 'O1', text: '您认为被评价者最值得肯定的三点是什么？', max: 500, required: true },
    { id: 'O2', text: '如果只能改进一件事，您建议被评价者改进什么？', max: 500, required: true },
    { id: 'O3', text: '您还有其他想反馈的吗？', max: 500, required: false }
  ];

  /* ---------- 测评项目 ---------- */
  var PROJECT = {
    id: 'P2026',
    name: '2026年生产序列管理者360测评',
    purpose: '本次测评用于管理者发展诊断，不与绩效考核、薪酬晋升直接挂钩',
    scope: '生产序列管理者（一线组长 / 主管 / 经理 / 总监）',
    qbank: '生产序列管理者360题本 V1.0',
    start: '2026-12-01', end: '2026-12-20',
    reportOpen: '2026-12-25',
    status: '作答中',
    /* 系统默认360评价规则（新建项目时无需重新设定） */
    rule: { up: 1, peer: 3, down: 3, self: 1, max: 12, minSample: 1 },
    /* 计分规则（项目级，可在发起测评项目时自定义；测评管理员可调整权重分配）
       总分 = 上级均分×up% + 自评×self% + 平级评价×peer% + 下属均分×down%，四项权重合计 100% */
    scoreRule: { up: 30, self: 25, peer: 20, down: 25 },
    /* 异常问卷判定规则（项目级，新建项目时可配置；测评管理员可勾选启停并调整阈值）
       straight 直线作答：同一分值占比 ≥ pct%；fast 作答过快：作答时长 < 题目量 × secPerQ 秒；open 开放题无效 */
    anomalyRule: { straight: { on: true, pct: 95 }, fast: { on: true, secPerQ: 3 }, open: { on: true } },
    anon: true,
    openToSelf: true, openToUp: true, upSeeFull: true,
    /* 报告生成后默认需 HR 审核并点击授权，受测者与上级才能看到测评信息 / 报告；默认不自动授权 */
    reportAudit: true,
    autoSendSelf: false, autoSendUp: false,
    subjects: 86
  };

  /* ---------- 评价关系（核心数据） ----------
     status: draft 待上级指定 / exempt 规则豁免待HR审核 / approved 已生效 / rejected HR退回
     达标（上级1 + 自评1 + 平级≥3 + 下属≥3）由上级提交后立即生效，无需HR审核；
     人数确实不足时，上级提交规则豁免申请 → 推送HR审核 → 通过后仍可正常开展360测评。 */
  var RELATIONS = [
    /* 周明（生产总监）作为上级：为三位车间主任指定评价人 */
    { subject: 'u1', up: ['u26'], peer: ['u6', 'u7'], down: ['u2', 'u3', 'u8', 'u9'], status: 'draft', by: 'u26', submittedAt: '', audit: [] },
    { subject: 'u6', up: ['u26'], peer: ['u1', 'u7'], down: ['u4', 'u11', 'u21'], status: 'exempt', by: 'u26', submittedAt: '2026-12-08 16:20',
      exemptReason: '生产中心仅设3个车间，涂装车间主任的平级（其他车间主任）仅2人，无法满足"平级评价人≥3"，申请豁免该条规则。',
      audit: [{ t: '2026-12-08 16:20', who: '周明', act: '提交规则豁免申请' }] },
    { subject: 'u7', up: ['u26'], peer: ['u1', 'u6'], down: ['u5', 'u12', 'u24'], status: 'approved', by: 'u26', submittedAt: '2026-12-05 10:12',
      exemptReason: '生产中心仅设3个车间，机电车间主任的平级（其他车间主任）仅2人，已由HR核准豁免"平级评价人≥3"。',
      audit: [{ t: '2026-12-05 10:12', who: '周明', act: '提交规则豁免申请' }, { t: '2026-12-06 09:30', who: '郑HR', act: '豁免审核通过' }] },
    /* 张三（车间主任）作为上级 */
    { subject: 'u2', up: ['u1'], peer: [], down: [], status: 'draft', by: 'u1', submittedAt: '', audit: [] },
    { subject: 'u3', up: ['u1'], peer: ['u2', 'u4'], down: ['u8', 'u9', 'u10'], status: 'draft', by: 'u1', submittedAt: '', audit: [] },
    /* 王建国（主管）作为上级：班组长无下属，规则无法满足 → 申请豁免 */
    { subject: 'u8', up: ['u2'], peer: ['u9', 'u10', 'u11'], down: [], status: 'exempt', by: 'u2', submittedAt: '2026-12-10 11:20',
      exemptReason: '被评价者为班组长，层级上无直接下属，无法满足"下属评价人≥3"，申请豁免该条规则。',
      audit: [{ t: '2026-12-10 11:20', who: '王建国', act: '提交规则豁免申请' }] },
    { subject: 'u4', up: ['u6'], peer: ['u2', 'u3', 'u5'], down: ['u11', 'u21', 'u22'], status: 'approved', by: 'u6', submittedAt: '2026-12-09 09:40',
      audit: [{ t: '2026-12-09 09:40', who: '刘洋', act: '提交评价关系（规则校验通过，自动生效）' }] },
    { subject: 'u5', up: ['u7'], peer: ['u2', 'u3', 'u4'], down: ['u12', 'u24', 'u25'], status: 'approved', by: 'u7', submittedAt: '2026-12-05 10:12',
      audit: [{ t: '2026-12-05 10:12', who: '陈建', act: '提交评价关系（规则校验通过，自动生效）' }] },
    /* 周明（生产总监）本人受测：由生产VP高远指定 */
    { subject: 'u26', up: ['u27'], peer: ['u1', 'u6', 'u7'], down: ['u3', 'u4', 'u5'], status: 'approved', by: 'u27', submittedAt: '2026-12-04 15:30',
      audit: [{ t: '2026-12-04 15:30', who: '高远', act: '提交评价关系（规则校验通过，自动生效）' }] },
    /* 生产VP高远受测：由总经理指定，周明作为其下属参与评价 */
    { subject: 'u27', up: ['u28'], peer: [], down: ['u26', 'u6', 'u7'], status: 'approved', by: 'u28', submittedAt: '2026-12-03 10:00',
      exemptReason: '公司高管层平级人数不足3人，已由HR核准豁免"平级评价人≥3"。',
      audit: [{ t: '2026-12-03 10:00', who: '林总', act: '提交规则豁免申请' }, { t: '2026-12-04 09:20', who: '郑HR', act: '豁免审核通过' }] }
  ];

  /* ---------- 评价人作答任务 ----------
     rater = 评价人（作答人）；subject = 被评价者；自评任务由系统自动生成 */
  var ROLE_NAME = { up: '上级评价', peer: '平级评价', down: '下属评价', self: '自评' };
  var TASKS = [
    { id: 'T1', rater: 'u8',  subject: 'u2',  roleKey: 'down', status: '进行中', answered: 12, lastSave: '2026-12-11 10:42' },
    { id: 'T2', rater: 'u8',  subject: 'u1',  roleKey: 'down', status: '未开始', answered: 0,  lastSave: '' },
    { id: 'T3', rater: 'u2',  subject: 'u4',  roleKey: 'peer', status: '未开始', answered: 0,  lastSave: '' },
    { id: 'T4', rater: 'u1',  subject: 'u2',  roleKey: 'up',   status: '已提交', answered: 0,  lastSave: '2026-12-06 15:08' },
    { id: 'T5', rater: 'u1',  subject: 'u3',  roleKey: 'up',   status: '未开始', answered: 0,  lastSave: '' },
    { id: 'T6', rater: 'u26', subject: 'u1',  roleKey: 'up',   status: '未开始', answered: 0,  lastSave: '' },
    { id: 'T7', rater: 'u26', subject: 'u27', roleKey: 'down', status: '进行中', answered: 6,  lastSave: '2026-12-11 09:15' },
    { id: 'T8', rater: 'u26', subject: 'u6',  roleKey: 'up',   status: '未开始', answered: 0,  lastSave: '' },
    /* 周明（生产总监）本人的上级评价：由生产VP高远作答并已提交，保证周明报告的上级评价完整 */
    { id: 'T9', rater: 'u27', subject: 'u26', roleKey: 'up',   status: '已提交', answered: 0,  lastSave: '2026-12-06 13:20' }
  ];
  /* 自评任务自动生成：每个被评价者 1 条 */
  var SELF_SEQ = 0;
  RELATIONS.forEach(function (r) {
    if (r.subject === 'u27') return;      // 高管层本演示不展示自评
    SELF_SEQ++;
    TASKS.push({ id: 'S' + SELF_SEQ, rater: r.subject, subject: r.subject, roleKey: 'self',
      status: SELF_SEQ % 3 === 0 ? '待提交' : (SELF_SEQ % 3 === 1 ? '未开始' : '进行中'),
      answered: SELF_SEQ % 3 === 0 ? 999 : (SELF_SEQ % 3 === 2 ? 18 : 0),
      lastSave: SELF_SEQ % 3 === 0 ? '2026-12-10 19:20' : (SELF_SEQ % 3 === 2 ? '2026-12-11 08:30' : '') });
  });
  TASKS.forEach(function (t) { t.role = ROLE_NAME[t.roleKey]; t.deadline = PROJECT.end; });

  /* 已作答内容（T1 预填12题，便于演示"继续作答"） */
  var ANSWERS = {
    T1: { Q1: 4, Q2: 5, Q3: 4, Q4: 3, Q5: 4, Q6: 4,
          Q7: 4, Q8: 3, Q9: 4, Q10: 5, Q11: 3, Q12: 4,
          O1: '', O2: '', O3: '' },
    T7: { Q1: 4, Q2: 4, Q3: 3, Q4: 4, Q5: 3, Q6: 4, O1: '', O2: '', O3: '' }
  };
  /* 一份"待提交"的自评答卷（S3）预填完整内容 */
  (function fillSelf() {
    var t = TASKS.filter(function (x) { return x.roleKey === 'self' && x.status === '待提交'; })[0];
    if (!t) return;
    var a = ANSWERS[t.id] = {}, seq = [4, 4, 3, 5, 4, 3];
    QBANK.forEach(function (q, idx) { a['Q' + (idx + 1)] = seq[idx % seq.length]; });
    a.O1 = '1. 现场组织有条理，任务安排清楚；2. 愿意听取班组意见；3. 跨班组配合主动。';
    a.O2 = '希望在对下属的技术指导上更系统一些，目前多是临时解答。';
    a.O3 = '';
  })();

  /* ---------- 计分结果（报告数据源） ---------- */
  var SCORES = {
    u2: {
      groups: { up: 1, peer: 3, down: 3, self: 1, valid: 8, total: 8 },
      items: [
        { code: 'C1', self: 4.2, up: 3.5, peer: 3.3, down: 3.1, other: 3.30, diff: 0.9, flag: '盲区' },
        { code: 'C2', self: 3.6, up: 4.2, peer: 4.4, down: 4.1, other: 4.23, diff: -0.63, flag: '被低估' },
        { code: 'C3', self: 4, up: 3.8, peer: 3.9, down: 3.8, other: 3.83, diff: 0.17, flag: '' },
        { code: 'C4', self: 3.8, up: 3.6, peer: 3.5, down: 3.4, other: 3.50, diff: 0.3, flag: '' },
        { code: 'C5', self: 4.5, up: 4.3, peer: 4.1, down: 4.2, other: 4.20, diff: 0.3, flag: '' },
        { code: 'C6', self: 4.4, up: 4.5, peer: 4.2, down: 4.3, other: 4.33, diff: 0.07, flag: '' },
        { code: 'C7', self: 3.2, up: 3, peer: 3.1, down: 2.9, other: 3.00, diff: 0.2, flag: '' },
        { code: 'C8', self: 4.1, up: 4, peer: 3.9, down: 3.8, other: 3.90, diff: 0.2, flag: '' },
        { code: 'C9', self: 3.4, up: 3.6, peer: 3.5, down: 3.4, other: 3.50, diff: -0.1, flag: '' }
      ],
      open: [
        { grp: '下属组（3条）', items: [
          '在生产任务紧张时能够合理调配人员，保证节点。',
          '希望能在技术方案上给予更多指导。（2条相似意见已合并）',
          '班前会讲得清楚，但有时任务标准说明不够具体。' ] },
        { grp: '平级组（3条）', items: [
          '跨班组配合时态度积极，愿意协调资源。',
          '会议发言偏少，建议在跨部门场合更主动表达。' ] },
        { grp: '上级组（1条）', items: [
          '执行力和责任心强；成本控制意识需加强，材料损耗偏高。' ] }
      ],
      ai: {
        strength: '王建国在"沟通协作"（他评均分 4.23）与"质量与安全"（4.33）两项上获得各评价人组的一致认可。下属与平级评价人普遍反映其在跨班组协调、任务调配和标准执行方面表现稳定，是其当前最可靠的能力优势。',
        improve: '"团队领导"（3.30）与"成本与效率"（3.00）是他评得分相对较低的两项。其中"团队领导"自评 4.2 与他评 3.30 存在 +0.90 的显著差异，提示本人对自身指导与激励行为的评价高于他人的实际感受；"成本与效率"则是自评与他评一致偏低，属于真实待发展项。',
        actions: [
          { t: '每月与 3 名下属进行 1 次 20 分钟的发展对话，记录其困难与需求，并明确可提供的支持（关联能力项：团队领导）', owner: '本人', due: '2027-03-31' },
          { t: '针对班组物料损耗建立周度台账，识别前 3 项高损耗物料并制定控制措施（关联能力项：成本与效率）', owner: '本人', due: '2027-02-28' },
          { t: '参加公司《生产管理者成本意识》专题培训并输出 1 份班组降本方案（关联能力项：成本与效率）', owner: '本人', due: '2027-04-30' },
          { t: '在跨部门会议中主动承担 1 次议题汇报，锻炼表达与影响力（关联能力项：沟通协作）', owner: '本人', due: '2027-01-31' }
        ]
      }
    }
  };

  /* ---------- 报告管理 ----------
     报告生成后默认需 HR 审核并点击授权，受测者本人与其上级才能在自己的界面查看、下载报告；
     是否自动授权由项目配置决定（默认不自动授权），HR 可在授权前手动编辑得分与内容 */
  var REPORTS = [
    /* pid：报告所属测评项目；autoOff：HR 对该人取消自动授权（取消后系统不自动授权给本人及其上级）
       status 只有「已生成 / 待生成」两种；send 只有「已授权 / 待授权」两种，二者互不混用 */
    { pid: 'P2026', subject: 'u2',  status: '已生成', send: '待授权', autoOff: false, updated: '2026-12-11 10:15' },
    { pid: 'P2026', subject: 'u4',  status: '待生成', send: '待授权', autoOff: false, updated: '-' },
    { pid: 'P2026', subject: 'u5',  status: '已生成', send: '已授权', autoOff: false, updated: '2026-12-10 17:40' },
    { pid: 'P2026', subject: 'u3',  status: '待生成', send: '待授权', autoOff: false, updated: '-' },
    { pid: 'P2026', subject: 'u1',  status: '待生成', send: '待授权', autoOff: false, updated: '-' },
    { pid: 'P2026', subject: 'u26', status: '待生成', send: '待授权', autoOff: false, updated: '-' },
    { pid: 'P2026', subject: 'u8',  status: '待生成', send: '待授权', autoOff: false, updated: '2026-12-11 09:05', err: '大模型接口超时（30s），已自动重试 2 次仍失败' },
    { pid: 'P2026', subject: 'u9',  status: '已生成', send: '待授权', autoOff: true,  updated: '2026-12-11 10:32' },
    { pid: 'P2026', subject: 'u10', status: '已生成', send: '待授权', autoOff: false, updated: '2026-12-11 10:35' },
    { pid: 'P2026', subject: 'u12', status: '已生成', send: '待授权', autoOff: false, updated: '2026-12-11 10:38' },
    { pid: 'P2026', subject: 'u6',  status: '已生成', send: '已授权', autoOff: false, updated: '2026-12-10 18:02' },
    { pid: 'P2026', subject: 'u7',  status: '已生成', send: '待授权', autoOff: false, updated: '2026-12-11 10:41' },
    /* 2025 年项目（已归档）：报告均已授权 */
    { pid: 'P2025', subject: 'u1',  status: '已生成', send: '已授权', autoOff: false, updated: '2025-12-18 16:20' },
    { pid: 'P2025', subject: 'u2',  status: '已生成', send: '已授权', autoOff: false, updated: '2025-12-18 16:20' },
    { pid: 'P2025', subject: 'u3',  status: '已生成', send: '已授权', autoOff: false, updated: '2025-12-18 16:22' },
    { pid: 'P2025', subject: 'u4',  status: '已生成', send: '已授权', autoOff: false, updated: '2025-12-18 16:25' },
    { pid: 'P2025', subject: 'u5',  status: '已生成', send: '已授权', autoOff: false, updated: '2025-12-18 16:25' },
    { pid: 'P2025', subject: 'u6',  status: '已生成', send: '已授权', autoOff: false, updated: '2025-12-18 16:31' },
    { pid: 'P2025', subject: 'u7',  status: '已生成', send: '已授权', autoOff: false, updated: '2025-12-18 16:31' },
    { pid: 'P2025', subject: 'u8',  status: '已生成', send: '已授权', autoOff: false, updated: '2025-12-18 16:40' },
    { pid: 'P2025', subject: 'u26', status: '已生成', send: '已授权', autoOff: false, updated: '2025-12-18 16:44' }
  ];

  /* 往期报告授权记录：往期报告默认关闭，需 HR 授权后本人 / 上级才可见。
     演示数据中 2025 及更早项目的报告当年已授权，初始化为已授权记录。 */
  var GRANTS = [];

  /* AI 调用日志 */
  var AI_LOGS = [
    { t: '12-11 10:15', model: 'qwen-plus', cost: '8.2s', tin: 1842, tout: 1205, ok: true,
      input: '{"被评价者":"（已脱敏）","层级":"主管","部门类型":"生产车间","能力项得分":[{"能力项":"团队领导","自评":4.2,"他评均分":3.30,"差异":0.90},{"能力项":"沟通协作","自评":3.6,"他评均分":4.23,"差异":-0.63}],"开放题":"（已脱敏，共6条）"}',
      output: '{"优势解读":"……","待改进项":"……","建议行动项":[{"行动":"……","关联能力项":"团队领导"}]}' },
    { t: '12-11 09:05', model: 'qwen-plus', cost: '30.0s', tin: 1790, tout: 0, ok: false,
      input: '{"被评价者":"（已脱敏）", …}', output: 'ERROR: upstream timeout after 30000ms' }
  ];

  /* 报告访问记录 */
  var ACCESS_LOGS = [
    { t: '12-10 09:03', subject: 'u5', who: '陈静', role: '本人', act: '查看', ip: '10.8.2.31' },
    { t: '12-10 09:20', subject: 'u5', who: '陈建', role: '上级', act: '查看', ip: '10.8.1.23' },
    { t: '12-10 10:05', subject: 'u5', who: '陈静', role: '本人', act: '导出PDF', ip: '10.8.2.31' },
    { t: '12-11 14:30', subject: 'u5', who: '郑HR', role: 'HR（测评管理员）', act: '查看', ip: '10.8.5.12' }
  ];

  /* ---------- 异常答卷（系统自动识别并推送HR审核） ----------
     HR 需了解"谁作出的、针对谁的评价"，审核后判定有效 / 退回重答 / 删除
     status 只有「待处理 / 已处理」两态；处置结论记在 result（判定有效 / 退回重答 / 已删除） */
  var ANOMALIES = [
    { id: 'AS-2026-1001', rater: 'u10', subject: 'u2', roleKey: 'down', type: '直线作答',
      desc: '54 道量表题中 52 题选择同一分值（占比 96.3%，阈值 ≥95%），作答耗时 2 分 10 秒', suggest: '建议删除',
      status: '待处理', result: '', pushedAt: '2026-12-10 21:14', submittedAt: '2026-12-10 21:14', cost: '2 分 10 秒',
      dist: [52, 1, 1, 0, 0] },
    { id: 'AS-2026-1002', rater: 'u11', subject: 'u4', roleKey: 'peer', type: '作答过快',
      desc: '作答时长 1 分 52 秒（57 题 × 3 秒 = 2 分 51 秒，低于该阈值）', suggest: '建议删除',
      status: '待处理', result: '', pushedAt: '2026-12-09 20:02', submittedAt: '2026-12-09 20:02', cost: '1 分 52 秒',
      dist: [12, 20, 15, 5, 2] },
    { id: 'AS-2026-1003', rater: 'u9', subject: 'u3', roleKey: 'down', type: '开放题无效',
      desc: '3 道开放题均为空白或无意义字符', suggest: '建议保留（开放题不计入均分）',
      status: '已处理', result: '判定有效', decidedBy: '郑HR', decidedAt: '2026-12-09 10:20', note: '', pushedAt: '2026-12-08 18:30', submittedAt: '2026-12-08 18:30', cost: '9 分 40 秒',
      dist: [8, 18, 20, 6, 2] },
    { id: 'AS-2026-1004', rater: 'u12', subject: 'u5', roleKey: 'down', type: '重复提交',
      desc: '同一评价人对同一被评价者提交了 2 份答卷', suggest: '建议保留最新一份、删除旧份',
      status: '待处理', result: '', pushedAt: '2026-12-11 08:12', submittedAt: '2026-12-11 08:12', cost: '11 分 05 秒',
      dist: [15, 20, 12, 5, 2] }
  ];

  /* ---------- 通知 ---------- */
  var NOTIFY_LOGS = [
    { t: '12-11 09:00', type: '系统自动', tpl: '作答提醒（截止前9天）', target: '未作答评价人 46 人', channel: 'OA待办 + 邮件', ok: 45, fail: 1 },
    { t: '12-10 21:15', type: '系统自动', tpl: '异常答卷待处理提醒', target: '郑HR', channel: 'OA待办 + 邮件', ok: 1, fail: 0 },
    { t: '12-10 11:21', type: '系统自动', tpl: '规则豁免申请待审核提醒', target: '郑HR', channel: 'OA待办', ok: 1, fail: 0 },
    { t: '12-09 09:00', type: '系统自动', tpl: '作答提醒（截止前11天）', target: '未作答评价人 62 人', channel: 'OA待办 + 邮件', ok: 62, fail: 0 },
    { t: '12-01 09:00', type: '系统自动', tpl: '测评启动邀请通知', target: '全部评价人 602 人', channel: 'OA待办 + 邮件', ok: 600, fail: 2 }
  ];

  /* 系统默认通知模板（新建项目时自动带出，HR可编辑调整） */
  var NOTIFY_TPL = [
    { code: 'T_START', name: '测评启动邀请', title: '【360测评】诚邀您参与对{{被评价者}}的评价',
      body: '{{评价人}}您好：\n公司正在开展{{项目名称}}，诚邀您参与对 {{被评价者}}（{{部门}}·{{岗位}}）的360度评价。\n请您在 {{截止日期}} 前完成作答，您的评价将以匿名方式呈现。\n点击进入作答：{{作答链接}}\n\n感谢您的参与和支持！' },
    { code: 'T_REMIND', name: '作答提醒', title: '【360测评】您有 {{未答题目数}} 道题待完成',
      body: '{{评价人}}您好：\n您对 {{被评价者}} 的评价尚有 {{未答题目数}} 道题未完成，截止时间 {{截止日期}}。\n点击继续作答：{{作答链接}}\n\n感谢您的参与和支持！' },
    { code: 'T_ASSIGN', name: '指定评价人提醒', title: '【360测评】请为下属指定评价人',
      body: '{{上级姓名}}您好：\n请在 {{截止日期}} 前为 {{下属姓名}} 指定360评价人（系统默认规则：上级1、平级≥3、下属≥3，另含本人自评）。\n如因人员结构无法满足默认规则，可在系统内提交豁免申请，由HR审核。\n点击进入：{{指定链接}}\n\n感谢您的支持！' },
    { code: 'T_REPORT', name: '报告授权通知', title: '【360测评】您的360评估报告已开放',
      body: '{{被评价者}}您好：\n您的360评估报告已生成，请登录系统查看。\n点击查看：{{报告链接}}\n\n感谢您的参与和支持！' }
  ];

  /* ---------- 进度看板（部门维度） ---------- */
  var PROGRESS = [
    { org: '船体车间', subjects: 32, relDone: 30, relTotal: 32, ans: 168, ansTotal: 224, rate: 75 },
    { org: '涂装车间', subjects: 28, relDone: 22, relTotal: 28, ans: 121, ansTotal: 196, rate: 62 },
    { org: '机电车间', subjects: 26, relDone: 19, relTotal: 26, ans: 96,  ansTotal: 182, rate: 53 }
  ];

  /* ---------- 受测者维度的评价人作答进度（演示，按关系确定性生成） ---------- */
  var RATER_PROGRESS = {};
  (function buildRaterProgress() {
    function h(s) { var x = 0; for (var i = 0; i < s.length; i++) x = (x * 131 + s.charCodeAt(i)) % 1000003; return x; }
    RELATIONS.forEach(function (r) {
      var list = [];
      ['up', 'peer', 'down'].forEach(function (g) {
        r[g].forEach(function (uid) {
          var k = h(uid + r.subject + g) % 10;
          var st = k < 5 ? '已完成' : (k < 7 ? '进行中' : '未开始');
          var ans = st === '已完成' ? 999 : (st === '进行中' ? 6 + (k * 5) % 30 : 0);
          list.push({ uid: uid, roleKey: g, status: st, answered: ans, lastSave: st === '已完成' ? '2026-12-0' + (3 + k % 6) + ' 1' + (k % 9) + ':20' : (st === '进行中' ? '2026-12-11 0' + (8 + k % 2) + ':30' : '') });
        });
      });
      if (r.subject !== 'u27') {
        var k2 = h(r.subject + 'self') % 10;
        list.push({ uid: r.subject, roleKey: 'self', status: k2 < 4 ? '已完成' : (k2 < 7 ? '进行中' : '未开始'),
          answered: k2 < 4 ? 999 : (k2 < 7 ? 20 : 0), lastSave: k2 < 4 ? '2026-12-08 19:20' : (k2 < 7 ? '2026-12-11 08:30' : '') });
      }
      RATER_PROGRESS[r.subject] = list;
    });
  })();

  /* 未完成名单（演示样本） */
  var UNFINISHED = [
    { who: 'u10', subject: 'u2', role: '下属评价', answered: 0,  days: 9 },
    { who: 'u9',  subject: 'u3', role: '下属评价', answered: 12, days: 9 },
    { who: 'u11', subject: 'u4', role: '平级评价', answered: 0,  days: 9 },
    { who: 'u12', subject: 'u5', role: '下属评价', answered: 30, days: 9 },
    { who: 'u8',  subject: 'u1', role: '下属评价', answered: 0,  days: 9 }
  ];

  /* ---------- 审计日志 ---------- */
  var AUDIT = [
    { t: '2026-12-11 10:42:18', who: '孙伟',   role: '评价人',   act: '保存答卷草稿', obj: '王建国·下属评价', ip: '10.8.3.41', sensitive: false },
    { t: '2026-12-11 09:00:02', who: '系统',   role: '系统',     act: '自动发送提醒', obj: '未作答评价人46人', ip: '-', sensitive: false },
    { t: '2026-12-10 21:15:00', who: '系统',   role: '系统',     act: '推送异常答卷待审核', obj: 'AS-2026-1001（吴磊 → 王建国）', ip: '-', sensitive: false },
    { t: '2026-12-10 15:02:10', who: '郑HR',   role: 'HR（测评管理员）', act: '查看异常答卷', obj: 'AS-2026-1003（周杰 → 赵强）', ip: '10.8.5.12', sensitive: true },
    { t: '2026-12-10 11:20:35', who: '王建国', role: '上级',     act: '提交规则豁免申请', obj: '孙伟', ip: '10.8.2.31', sensitive: false, note: '班组长无直接下属' },
    { t: '2026-12-09 09:40:12', who: '刘洋',   role: '上级',     act: '提交评价关系（自动生效）', obj: '李敏', ip: '10.8.1.31', sensitive: false },
    { t: '2026-12-08 16:20:05', who: '周明',   role: '上级',     act: '提交规则豁免申请', obj: '刘洋', ip: '10.8.1.12', sensitive: false, note: '平级仅2人' },
    { t: '2026-12-06 09:30:12', who: '郑HR',   role: 'HR（测评管理员）', act: '通过规则豁免申请', obj: '陈建', ip: '10.8.5.12', sensitive: true },
    { t: '2026-12-01 08:55:00', who: '李超级', role: '超级管理员', act: '同步组织人员', obj: '点想数据中台→系统', ip: '10.8.9.2', sensitive: false }
  ];

  /* ---------- 系统设置 ---------- */
  var SETTINGS = {
    dict: [
      { type: '岗位层级', items: '高管 / VP / 总监 / 经理 / 主管 / 组长' },
      { type: '评价人角色', items: '上级 / 平级 / 下属 / 自评' },
      { type: '作答量表', items: '5分行为符合度量表（全部必答，不设"无法评价"）' },
      { type: '报告状态', items: '待生成 / 已生成' },
      { type: '授权状态', items: '待授权 / 已授权' },
      { type: '能力大维度标签', items: '管理能力 / 专业能力 / 通用能力（HR可自定义）' }
    ],
    params: [
      { k: '默认评价规则', v: '上级 1 + 自评 1 + 平级 ≥3 + 下属 ≥3', note: '上级默认为 1 人，HR 可在新建项目时调整' },
      { k: '最小有效样本量', v: '3', note: '某评价人组有效答卷少于该值时不展示分数' },
      { k: '评价人总数上限', v: '12', note: '单个被评价者的评价人上限' },
      { k: '答卷自动保存间隔', v: '30 秒', note: '作答页自动保存周期' },
      { k: 'AI 调用超时', v: '30 秒', note: '超时自动重试 2 次' },
      { k: '导出水印', v: '实达内部机密', note: '导出文件默认水印，HR可修改' }
    ],
    channels: [
      { name: '泛微OA待办', on: true, note: '推送至OA待办中心，点击跳转本系统' },
      { name: '企业邮件', on: true, note: '报告授权通知、测评启动邀请' }
    ],
    /* 企业标识（超级管理员可在「系统设置 → 企业标识」中更换） */
    brand: { name: '实达', logo: '', logoH: 26 }
  };

  /* ---------- 群体报告 ---------- */
  var GROUP = {
    orgs: [
      { org: '船体车间', n: 32, avg: 3.86, top: '质量与安全', weak: '成本与效率' },
      { org: '涂装车间', n: 28, avg: 3.71, top: '生产现场管理', weak: '团队领导' },
      { org: '机电车间', n: 26, avg: 3.64, top: '决策与问题解决', weak: '沟通协作' }
    ],
    items: [
      { code: 'C6', name: '质量与安全', avg: 4.12 },
      { code: 'C5', name: '生产现场管理', avg: 4.02 },
      { code: 'C8', name: '责任心与执行力', avg: 3.94 },
      { code: 'C2', name: '沟通协作', avg: 3.88 },
      { code: 'C3', name: '决策与问题解决', avg: 3.76 },
      { code: 'C4', name: '目标与计划管理', avg: 3.69 },
      { code: 'C1', name: '团队领导', avg: 3.52 },
      { code: 'C9', name: '学习与适应', avg: 3.47 },
      { code: 'C7', name: '成本与效率', avg: 3.41 }
    ],
    levels: [
      { level: '经理', n: 12, avg: 4.01 },
      { level: '主管', n: 41, avg: 3.74 },
      { level: '组长', n: 33, avg: 3.58 }
    ]
  };

  /* ---------- 历史对比（旧版数据，views-history.js 使用 Hist） ---------- */
  var HISTORY = { u2: [] };

  /* ---------- 反馈与 IDP ---------- */
  /* plans：历次 IDP 计划（原则上每次 360 之后制订一次，也可以不制订）
     · made=false 表示该期未制订 IDP（需记录原因）
     · files：IDP 个人发展计划附件（Word / Excel / PDF）
     feedback：历次反馈记录（报告反馈 / IDP 执行反馈等），每条均可挂附件（反馈凭证、沟通纪要等） */
  var IDP = {
    u2: {
      plans: [
        { cid: 'P2023', made: false, reason: '本期为首次参评，本人岗位尚在适应期，与上级确认后本期不制订 IDP。' },
        { cid: 'P2024', made: true, madeAt: '2024-06-12', owner: '张三（上级）', status: '已完成', progress: 100,
          summary: '聚焦「团队领导」与「沟通协作」两项，全部行动项已落实并通过上级验收。',
          goals: [
            { g: '建立班组周例会与问题跟踪机制', comp: '团队领导', due: '2024-12-31', status: '已完成', progress: 100,
              actions: [ { t: '每周固定召开班组周例会并留存纪要', done: true }, { t: '建立问题跟踪台账并月度复盘', done: true } ] }
          ],
          files: [
            { name: '王建国-2024年度IDP个人发展计划.docx', size: '186 KB', t: '2024-06-12 16:20', who: '张三（上级）' }
          ] },
        { cid: 'P2025', made: true, madeAt: '2025-06-18', owner: '张三（上级）', status: '已完成', progress: 80,
          summary: '聚焦「成本与效率」，2 项行动项完成 1 项，剩余 1 项因产线改造顺延至本期继续跟踪。',
          goals: [
            { g: '降低班组物料损耗', comp: '成本与效率', due: '2026-03-31', status: '进行中', progress: 80,
              actions: [ { t: '建立高损耗物料周度台账', done: true }, { t: '输出1份班组降本方案', done: false } ] }
          ],
          files: [
            { name: '王建国-2025年度IDP个人发展计划.xlsx', size: '92 KB', t: '2025-06-18 10:05', who: '张三（上级）' },
            { name: '2025年度IDP中期回顾纪要.pdf', size: '240 KB', t: '2025-11-20 14:30', who: '张三（上级）' }
          ] },
        { cid: 'P2026', made: true, madeAt: '2026-12-27', owner: '张三（上级）', status: '进行中', progress: 25,
          summary: '本期 360 之后新制订的 IDP，正在执行中。',
          goals: [
            { g: '提升团队指导能力：建立下属发展对话机制', comp: '团队领导', due: '2027-03-31', status: '进行中', progress: 25,
              actions: [ { t: '每月与3名下属进行20分钟发展对话并记录', done: false }, { t: '完成《教练式辅导》线上课程', done: false } ] },
            { g: '降低班组物料损耗', comp: '成本与效率', due: '2027-02-28', status: '未开始', progress: 0,
              actions: [ { t: '建立高损耗物料周度台账', done: false }, { t: '输出1份班组降本方案', done: false } ] }
          ],
          files: [
            { name: '王建国-2026年度IDP个人发展计划.docx', size: '204 KB', t: '2026-12-27 11:10', who: '张三（上级）' }
          ] }
      ],
      feedback: [
        { t: '2026-12-27 10:20', who: '郑HR', type: '报告反馈', cid: 'P2026',
          note: '已就 2026 年报告结果进行 1 小时解读，认可「团队领导」为优先发展项。',
          files: [ { name: '2026报告解读面谈纪要.pdf', size: '158 KB', t: '2026-12-27 11:02', who: '郑HR' } ] },
        { t: '2026-12-26 15:00', who: '张三（上级）', type: 'IDP执行反馈', cid: 'P2026',
          note: '本期 IDP 已制订并上传附件；首次发展对话已完成，学员接受度高。',
          files: [ { name: '首次发展对话记录.docx', size: '64 KB', t: '2026-12-26 15:40', who: '张三（上级）' } ] },
        { t: '2025-11-20 14:30', who: '张三（上级）', type: 'IDP执行反馈', cid: 'P2025',
          note: '2025 年度 IDP 中期回顾：台账机制已落地并见效，降本方案因产线改造顺延。',
          files: [ { name: '2025年度IDP中期回顾纪要.pdf', size: '240 KB', t: '2025-11-20 14:52', who: '张三（上级）' } ] },
        { t: '2025-06-20 09:30', who: '郑HR', type: '报告反馈', cid: 'P2025',
          note: '2025 年报告解读：本人对「成本与效率」短板认知清晰，同意纳入当年 IDP。',
          files: [] },
        { t: '2024-06-15 10:00', who: '张三（上级）', type: '报告反馈', cid: 'P2024',
          note: '2024 年报告解读面谈，确认优先发展「团队领导」，并于当周完成 IDP 制订。',
          files: [ { name: '2024报告解读沟通纪要.docx', size: '71 KB', t: '2024-06-15 11:20', who: '张三（上级）' } ] }
      ]
    }
  };

  /* ---------- 角色与权限 ---------- */
  var ROLES = [
    { id: 'hr', name: 'HR（测评管理员）', users: 2, scope: '全部项目、全部人员、全部报告',
      perms: { '项目管理': 1, '评价关系审核': 1, '查看进度与催办': 1, '异常答卷审核': 1, '计分与结果': 1, '报告编辑（得分/内容）': 1, '报告授权设置': 1, '数据导出': 1, '查看原始答卷': 1, '组织人员同步': 1, '系统设置': 0, '审计日志': 1 } },
    { id: 'hrsp', name: 'HR专员', users: 3, scope: '指定项目',
      perms: { '项目管理': 0, '评价关系审核': 1, '查看进度与催办': 1, '异常答卷审核': 1, '计分与结果': 0, '报告编辑（得分/内容）': 1, '报告授权设置': 0, '数据导出': 0, '查看原始答卷': 0, '组织人员同步': 0, '系统设置': 0, '审计日志': 0 } },
    { id: 'up', name: '上级', users: 12, scope: '直接下属',
      perms: { '指定评价人': 1, '提交规则豁免申请': 1, '查看下属测评结果': 1, '在线查看下属报告': 1, '下载下属报告PDF': 1, '查看下属原始答卷': 0, '查看进度': 0 } },
    { id: 'subject', name: '被评价者', users: 86, scope: '本人',
      perms: { '自评作答': 1, '查看本人报告': 1, '查看评价人名单': 0 } },
    { id: 'rater', name: '评价人', users: 602, scope: '分配给本人的任务',
      perms: { '作答': 1, '查看他人任务': 0 } },
    { id: 'admin', name: '超级管理员', users: 2, scope: '系统参数、账号、审计日志（默认不查看业务数据）',
      perms: { '用户与角色管理': 1, '系统设置': 1, '审计日志': 1, '计分调整': 1, '查看测评业务数据': 0, '查看报告': 0 } }
  ];

  /* ---------- 演示登录账号 ----------
     登录页不选择身份：账号来自 OA 单点登录，进入系统后由"消息提醒"告知需要做什么。
     一个人的角色由其在项目中的实际身份决定，可以同时是上级 + 被评价者 + 评价人。 */
  var ACCOUNTS = [
    { key: 'u26', user: 'u26', note: '生产总监：为3位车间主任指定评价人；本人受测需自评；同时作为下属评价生产VP' },
    { key: 'u1',  user: 'u1',  note: '车间主任：为2位主管指定评价人；本人受测；评价2位下属' },
    { key: 'u2',  user: 'u2',  note: '主管：本人受测并自评；为班组长指定评价人（含豁免申请）；评价平级' },
    { key: 'u8',  user: 'u8',  note: '班组长：本人受测并自评；作为下属评价2位上级' },
    { key: 'u13', user: 'u13', note: 'HR（测评管理员）：项目、评价关系审核、催办、异常答卷、报告与导出' },
    { key: 'u14', user: 'u14', note: '超级管理员：账号权限、参数、审计日志' }
  ];

  /* ---------- 直接上级映射（组织架构推导；发布项目时用于推送「指定评价人」待办与上级评价任务） ----------
     值为 null 表示该员工无直接上级（如总经理），需 HR 人工指定 */
  var MGR = {
    u1: 'u26', u6: 'u26', u7: 'u26',            /* 车间主任 → 生产总监 */
    u2: 'u1', u3: 'u1',                          /* 船体车间主管 → 车间主任 */
    u4: 'u6', u5: 'u7',                          /* 涂装 / 机电主管 → 本车间主任 */
    u8: 'u2', u9: 'u2', u10: 'u2', u11: 'u2',    /* 船体各班组长 → 船体主管 */
    u12: 'u5',                                   /* 机电一班班组长 → 机电主管 */
    u26: 'u27', u27: 'u28',                      /* 生产总监 → 生产VP → 总经理 */
    u13: 'u28', u14: 'u28',                      /* 职能人员 → 总经理 */
    u28: null
  };

  /* ---------- 导出记录 ---------- */
  var EXPORT_LOGS = [
    { t: '2026-12-10 16:20', who: '郑HR', kind: '评价原始数据', fmt: 'Excel', scope: '全项目 602 份答卷', wm: '实达内部机密' },
    { t: '2026-12-10 16:32', who: '郑HR', kind: '个人报告', fmt: 'PDF', scope: '陈静 等 3 人', wm: '实达内部机密' }
  ];

  global.DB = {
    ORG: ORG, USERS: USERS, MODEL: MODEL, QBANK: QBANK, BARS: BARS, OPEN_Q: OPEN_Q,
    PROJECT: PROJECT, RELATIONS: RELATIONS, TASKS: TASKS, ANSWERS: ANSWERS, ROLE_NAME: ROLE_NAME,
    SCORES: SCORES, REPORTS: REPORTS, AI_LOGS: AI_LOGS, ACCESS_LOGS: ACCESS_LOGS,
    ANOMALIES: ANOMALIES, RATER_PROGRESS: RATER_PROGRESS,
    NOTIFY_LOGS: NOTIFY_LOGS, NOTIFY_TPL: NOTIFY_TPL, PROGRESS: PROGRESS, UNFINISHED: UNFINISHED,
    AUDIT: AUDIT, SETTINGS: SETTINGS, GROUP: GROUP, HISTORY: HISTORY, IDP: IDP,
    ROLES: ROLES, ACCOUNTS: ACCOUNTS, EXPORT_LOGS: EXPORT_LOGS, MGR: MGR
  };
})(window);
