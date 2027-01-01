#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireDesktop = createRequire(path.join(root, 'desktop', 'package.json'));
const buildDir = path.join(root, 'desktop', 'build', 'promo-capture');
const sourceDir = path.join(root, 'docs', 'assets', 'promo', 'sources');
const mediaDir = path.join(root, 'desktop', 'build', 'promo-brand', 'media');
const frameDir = path.join(root, 'desktop', 'build', 'promo-brand', 'data', 'summary-work', 'promo-demo', 'frames');
const courseId = 'demo-tree-01';

const result = {
  title: '数据结构 · 树与图',
  overview: '用访问顺序理解树的遍历，再把原句、课件帧和个人笔记组织成可以回跳的复习路径。',
  keyPoints: ['先序遍历先访问根节点', '中序遍历遵循左、根、右', '用画面与原句核对算法步骤'],
  keyPointItems: [
    { text: '先序遍历先访问根节点', evidence: ['T001'] },
    { text: '中序遍历遵循左、根、右', evidence: ['T002'] },
    { text: '用画面与原句核对算法步骤', evidence: ['F001', 'T003'] },
  ],
  sections: [
    { title: '先序遍历：从根节点开始', summary: '先访问根节点，再访问左子树与右子树，用访问顺序理解递归过程。', start: '0:00', end: '0:04', startMs: 0, endMs: 4000, evidence: ['F001', 'T001'], verified: true },
    { title: '中序遍历：左、根、右', summary: '先访问左子树，再访问根节点，最后访问右子树，并将讲解与课件顺序对应。', start: '0:04', end: '0:08', startMs: 4000, endMs: 8000, evidence: ['F002', 'T002'], verified: true },
    { title: '用对照加深记忆', summary: '把节点顺序与课件中的图示一一对照，形成可回跳的复习路径。', start: '0:08', end: '0:12', startMs: 8000, endMs: 12000, evidence: ['T003'], verified: true },
  ],
  terms: [{ term: '树的高度', explanation: '从根节点到最远叶子节点的边数。' }],
  questions: ['先序遍历首先访问哪个节点？', '中序遍历的访问顺序是什么？'],
  questionItems: [
    { question: '先序遍历首先访问哪个节点？', answer: '首先访问根节点，然后依次访问左子树和右子树。', evidence: ['T001'] },
    { question: '中序遍历的访问顺序是什么？', answer: '左子树 → 根节点 → 右子树。', evidence: ['F002', 'T002'] },
  ],
  transcript: {
    engine: 'synthetic-demo', timePrecision: 'segment',
    segments: [
      { id: 'T001', startMs: 0, endMs: 4000, start: 0, end: 4, text: '先序遍历先访问根节点，再依次访问左子树和右子树。' },
      { id: 'T002', startMs: 4000, endMs: 8000, start: 4, end: 8, text: '中序遍历先访问左子树，再访问根节点，最后访问右子树。' },
      { id: 'T003', startMs: 8000, endMs: 12000, start: 8, end: 12, text: '把遍历过程与课件中的节点顺序对照，更容易发现理解偏差。' },
    ],
  },
  evidence: [
    { id: 'F001', kind: 'frame', time: 0, end: 4, label: '先序遍历示意图' },
    { id: 'F002', kind: 'frame', time: 4, end: 8, label: '中序遍历示意图' },
    { id: 'T001', kind: 'transcript', time: 0, end: 4, startMs: 0, endMs: 4000 },
    { id: 'T002', kind: 'transcript', time: 4, end: 8, startMs: 4000, endMs: 8000 },
    { id: 'T003', kind: 'transcript', time: 8, end: 12, startMs: 8000, endMs: 12000 },
  ],
  limitations: '本页面使用明确标注的合成学习内容，仅用于界面演示。',
  meta: { model: '合成复习示例', frameCount: 2, transcriptUsed: true, createdAt: '2026-09-21T08:00:00.000Z' },
};
result.mindmap = {
  title: '树的遍历',
  children: [
    { title: '先序遍历', startMs: 0, evidence: ['T001'], children: [{ title: '根节点' }, { title: '左子树' }, { title: '右子树' }] },
    { title: '中序遍历', startMs: 4000, evidence: ['T002'], children: [{ title: '左子树' }, { title: '根节点' }, { title: '右子树' }] },
    { title: '复习路径', startMs: 8000, evidence: ['T003'], children: [{ title: '课件关键帧' }, { title: '原句回跳' }, { title: '自测与导出' }] },
  ],
};

const semesters = [
  {
    schoolYearName: '2026-2027',
    semesterName: '第 1 学期',
    startDate: '2026-09-07',
    stopDate: '2027-01-17',
    inferred: false,
  },
];

// Week 3 (2026-09-21 Mon – 2026-09-25 Fri) synthetic lectures for Data Structures
const treeTimes = [
  ['2026-09-21 09:50', '2026-09-21 10:35'],
  ['2026-09-21 10:40', '2026-09-21 11:25'],
  ['2026-09-21 11:30', '2026-09-21 12:15'],
  ['2026-09-25 09:50', '2026-09-25 10:35'],
  ['2026-09-25 10:40', '2026-09-25 11:25'],
  ['2026-09-25 11:30', '2026-09-25 12:15'],
];
const treeLectures = treeTimes.map(([start, stop], index) => ({
  NewID: index === 0 ? courseId : `demo-tree-${String(index + 1).padStart(2, '0')}`,
  Title: ['树的遍历 · 先序', '树的遍历 · 中序', '树的遍历 · 后序与层序', '二叉树的性质', '树与森林转换', '哈夫曼树与编码'][index],
  CourseName: '数据结构', Teachers: '示例课程组', StartTime: start, StopTime: stop,
  Duration: 2700, TeachingBuildingName: '示例楼', ClassRoomName: 'A-204',
  tags: index < 3 ? ['重点', '待复习'] : ['算法'],
  media: index < 3
    ? {
        local: index === 0,
        cached: true,
        duration: index === 0 ? 12 : 2700,
        position: index === 0 ? 2 : 2700,
        completed: index > 0,
        lastPlayedAt: '2026-09-21T13:10:00.000Z',
      }
    : {},
})).reverse();

function makeCourseGroup(key, name, prefix, room, slots, progress = 0) {
  const lectures = slots.map(([start, stop, title], idx) => ({
    NewID: `${prefix}-${idx + 1}`,
    Title: title,
    CourseName: name,
    Teachers: '示例课程组',
    StartTime: start,
    StopTime: stop,
    Duration: 2700,
    TeachingBuildingName: '示例楼',
    ClassRoomName: room,
    tags: ['示例'],
    media: progress > 0 ? {
      cached: progress >= 0.5,
      duration: 2700,
      position: Math.round(2700 * progress),
      completed: progress >= 1,
      lastPlayedAt: `${start.slice(0, 10)}T18:00:00.000Z`,
    } : {},
  }));
  return { key, name, teacher: '示例课程组', lectures: lectures.slice().reverse() };
}

const probGroup = makeCourseGroup('demo-probability', '概率论与数理统计', 'demo-probability', 'D-110', [
  ['2026-09-21 13:30', '2026-09-21 14:15', '条件概率与乘法公式'],
  ['2026-09-21 14:20', '2026-09-21 15:05', '全概率公式与划分'],
  ['2026-09-21 15:20', '2026-09-21 16:05', '贝叶斯公式与后验更新'],
  ['2026-09-25 13:30', '2026-09-25 14:15', '随机变量与分布函数'],
  ['2026-09-25 14:20', '2026-09-25 15:05', '离散型随机变量分布律'],
], 0.65);

const laGroup = makeCourseGroup('demo-linear-algebra', '线性代数', 'demo-la', 'C-108', [
  ['2026-09-23 08:00', '2026-09-23 08:45', '矩阵初等变换与等价'],
  ['2026-09-23 08:50', '2026-09-23 09:35', '行阶梯形与矩阵的秩'],
  ['2026-09-23 09:50', '2026-09-23 10:35', '线性方程组有解判定'],
], 0.8);

const physicsGroup = makeCourseGroup('demo-physics', '大学物理', 'demo-physics', 'B-302', [
  ['2026-09-22 08:00', '2026-09-22 08:45', '刚体定轴转动定律'],
  ['2026-09-22 08:50', '2026-09-22 09:35', '转动惯量与平行轴定理'],
  ['2026-09-24 13:30', '2026-09-24 14:15', '角动量守恒定律'],
  ['2026-09-24 14:20', '2026-09-24 15:05', '简谐振动动力学方程'],
  ['2026-09-24 15:20', '2026-09-24 16:05', '旋转矢量法与能量守恒'],
], 0.55);

const osGroup = makeCourseGroup('demo-os', '操作系统', 'demo-os', 'A-204', [
  ['2026-09-22 18:30', '2026-09-22 19:15', '进程控制块与状态转换'],
  ['2026-09-22 19:20', '2026-09-22 20:05', '用户态线程与内核线程'],
  ['2026-09-22 20:10', '2026-09-22 20:55', 'CPU 调度算法与时间片轮转'],
], 0.35);

const allLecturesById = new Map(
  [...treeLectures, ...probGroup.lectures, ...laGroup.lectures, ...physicsGroup.lectures, ...osGroup.lectures]
    .map((l) => [l.NewID, l]),
);

function makeMeeting({
  key, courseKey, courseName, room, date, weekday, timeBand, block,
  periodRange, startTime, stopTime, lectureIds, progress,
}) {
  const lectures = lectureIds.map((id) => allLecturesById.get(id)).filter(Boolean);
  return {
    key,
    courseKey,
    courseName,
    teacher: '示例课程组',
    room,
    date,
    weekday,
    teachingWeek: 3,
    weekKey: '2026-09-21',
    timeBand,
    block,
    periodRange,
    startTime,
    stopTime,
    lectureIds,
    lectures,
    lectureCount: lectureIds.length,
    totalDuration: lectureIds.length * 2700,
    progress,
  };
}

const timetableMeetings = [
  makeMeeting({
    key: 'demo-data-structures::2026-09-21::morning',
    courseKey: 'demo-data-structures',
    courseName: '数据结构',
    room: '示例楼 A-204',
    date: '2026-09-21',
    weekday: '星期一',
    timeBand: 'morning',
    block: '上午',
    periodRange: '3-5',
    startTime: '09:50',
    stopTime: '12:15',
    lectureIds: ['demo-tree-01', 'demo-tree-02', 'demo-tree-03'],
    progress: 1,
  }),
  makeMeeting({
    key: 'demo-probability::2026-09-21::afternoon',
    courseKey: 'demo-probability',
    courseName: '概率论与数理统计',
    room: '示例楼 D-110',
    date: '2026-09-21',
    weekday: '星期一',
    timeBand: 'afternoon',
    block: '下午',
    periodRange: '6-8',
    startTime: '13:30',
    stopTime: '16:05',
    lectureIds: ['demo-probability-1', 'demo-probability-2', 'demo-probability-3'],
    progress: 0.65,
  }),
  makeMeeting({
    key: 'demo-physics::2026-09-22::morning',
    courseKey: 'demo-physics',
    courseName: '大学物理',
    room: '示例楼 B-302',
    date: '2026-09-22',
    weekday: '星期二',
    timeBand: 'morning',
    block: '上午',
    periodRange: '1-2',
    startTime: '08:00',
    stopTime: '09:35',
    lectureIds: ['demo-physics-1', 'demo-physics-2'],
    progress: 1,
  }),
  makeMeeting({
    key: 'demo-os::2026-09-22::evening',
    courseKey: 'demo-os',
    courseName: '操作系统',
    room: '示例楼 A-204',
    date: '2026-09-22',
    weekday: '星期二',
    timeBand: 'evening',
    block: '晚上',
    periodRange: '10-12',
    startTime: '18:30',
    stopTime: '20:55',
    lectureIds: ['demo-os-1', 'demo-os-2', 'demo-os-3'],
    progress: 0.35,
  }),
  makeMeeting({
    key: 'demo-linear-algebra::2026-09-23::morning',
    courseKey: 'demo-linear-algebra',
    courseName: '线性代数',
    room: '示例楼 C-108',
    date: '2026-09-23',
    weekday: '星期三',
    timeBand: 'morning',
    block: '上午',
    periodRange: '1-3',
    startTime: '08:00',
    stopTime: '10:35',
    lectureIds: ['demo-la-1', 'demo-la-2', 'demo-la-3'],
    progress: 0.8,
  }),
  makeMeeting({
    key: 'demo-physics::2026-09-24::afternoon',
    courseKey: 'demo-physics',
    courseName: '大学物理',
    room: '示例楼 B-302',
    date: '2026-09-24',
    weekday: '星期四',
    timeBand: 'afternoon',
    block: '下午',
    periodRange: '6-8',
    startTime: '13:30',
    stopTime: '16:05',
    lectureIds: ['demo-physics-3', 'demo-physics-4', 'demo-physics-5'],
    progress: 0.35,
  }),
  makeMeeting({
    key: 'demo-data-structures::2026-09-25::morning',
    courseKey: 'demo-data-structures',
    courseName: '数据结构',
    room: '示例楼 A-204',
    date: '2026-09-25',
    weekday: '星期五',
    timeBand: 'morning',
    block: '上午',
    periodRange: '3-5',
    startTime: '09:50',
    stopTime: '12:15',
    lectureIds: ['demo-tree-04', 'demo-tree-05', 'demo-tree-06'],
    progress: 0,
  }),
  makeMeeting({
    key: 'demo-probability::2026-09-25::afternoon',
    courseKey: 'demo-probability',
    courseName: '概率论与数理统计',
    room: '示例楼 D-110',
    date: '2026-09-25',
    weekday: '星期五',
    timeBand: 'afternoon',
    block: '下午',
    periodRange: '6-7',
    startTime: '13:30',
    stopTime: '15:05',
    lectureIds: ['demo-probability-4', 'demo-probability-5'],
    progress: 0,
  }),
];

const knowledgeDocs = [
  {
    id: 'kb-ds-w3-mon',
    scopeType: 'meeting',
    scopeKey: 'demo-data-structures::2026-09-21::morning',
    courseKey: 'demo-data-structures',
    courseName: '数据结构',
    title: '数据结构 · 第 3 周 周一 3–5 节（树与二叉树遍历 · 3 课时）',
    dateRange: { start: '2026-09-21', end: '2026-09-21' },
    lectureIds: ['demo-tree-01', 'demo-tree-02', 'demo-tree-03'],
    engine: 'pi-agent',
    doc: {
      overview: '覆盖第 3 周周一 3–5 节共 3 课时（先序、中序、后序与层序遍历），融合课件关键帧、板书推导、语音逐字稿与课堂笔记，每条结论均附可点击回跳的课堂证据锚点。',
      sections: [
        {
          title: '1. 深度优先遍历：先序 / 中序 / 后序的访问骨架',
          body: '三种 DFS 遍历共享相同的递归访问路径，仅在“何时输出当前节点”上不同：先序在首次入栈时访问根，中序在左子树返回后访问根，后序在左右子树均结束后访问根。时间复杂度均为 O(n)，辅助栈空间为 O(h)。',
          evidence: ['L1:P01', 'L1:T004', 'L2:P02'],
        },
        {
          title: '2. 显式栈迭代与线索化优化',
          body: '将系统调用栈改写为显式工作栈可避免深树递归溢出；利用 n+1 个空链域构造中序线索二叉树，能在 O(1) 额外空间下直接定位任意节点的前驱与后继。',
          evidence: ['L2:T012', 'L3:N01'],
        },
      ],
      derivations: [
        {
          title: '由先序 + 中序序列唯一重构二叉树',
          steps: [
            '1) 取先序首元素作为当前子树的根节点 R；',
            '2) 在中序序列中定位 R，将其划分为左子树中序（长 k）与右子树中序；',
            '3) 按长度 k 切分先序剩余区间，分别递归构造左右子树，总复杂度 O(n)（配合哈希表索引）。',
          ],
          evidence: ['L2:B01', 'L2:T012'],
        },
      ],
      conceptGraph: [
        { from: '先序遍历 (NLR)', to: '中序序列划分', relation: '先序提供根节点位置，中序提供左右子树边界，两者联立即可唯一还原树形结构。', evidence: ['L1:P01', 'L2:B01'] },
        { from: '中序遍历 (LNR)', to: '二叉搜索树有序输出', relation: '对 BST 执行中序遍历得到严格单调递增序列，是后续查找与平衡旋转验证的核心工具。', evidence: ['L2:P02', 'L3:N01'] },
      ],
      glossary: [
        { term: '树的高度 (h)', definition: '从根节点到最远叶子节点的最长路径边数，决定递归调用栈深度上界。', evidence: ['L1:T004'] },
        { term: '线索二叉树', definition: '利用叶子与单分支节点的空指针域指向遍历前驱或后继节点的链式结构。', evidence: ['L3:N01'] },
      ],
      quiz: [
        { question: '仅凭先序遍历与后序遍历能否唯一确定一棵普通二叉树？', answer: '不能。当某节点仅有一棵子树时，先序与后序无法区分其为左子树还是右子树，需借助中序遍历。', evidence: ['L2:B01'] },
        { question: 'n 个节点的二叉链表共有多少个空链域？', answer: '共有 n + 1 个空链域（2n 个指针域减去 n - 1 条树边）。', evidence: ['L3:N01'] },
      ],
      evidence: [
        { id: 'L1:P01', lectureId: 'demo-tree-01', startMs: 0, source: 'ppt', caption: '课件关键帧 · 先序遍历示意图 A → B → C' },
        { id: 'L1:T004', lectureId: 'demo-tree-01', startMs: 2400, source: 'transcript', text: '先序遍历先访问根节点，再依次递归访问左子树与右子树。' },
        { id: 'L2:P02', lectureId: 'demo-tree-02', startMs: 4000, source: 'ppt', caption: '课件关键帧 · 中序遍历三阶段（左 → 根 → 右）' },
        { id: 'L2:B01', lectureId: 'demo-tree-02', startMs: 6200, source: 'blackboard', caption: '板书推导 · 先序首元素切分中序左右区间' },
        { id: 'L2:T012', lectureId: 'demo-tree-02', startMs: 7500, source: 'transcript', text: '用哈希表缓存中序下标后，重构二叉树的时间复杂度可从 O(n²) 降为 O(n)。' },
        { id: 'L3:N01', lectureId: 'demo-tree-03', startMs: 9200, source: 'note', text: '个人笔记：对比递归栈与显式栈的入栈顺序，注意右孩子先压栈。' },
      ],
    },
  },
  {
    id: 'kb-prob-w3-mon',
    scopeType: 'meeting',
    scopeKey: 'demo-probability::2026-09-21::afternoon',
    courseKey: 'demo-probability',
    courseName: '概率论与数理统计',
    title: '概率论与数理统计 · 第 3 周 周一 6–8 节（条件概率与贝叶斯公式）',
    dateRange: { start: '2026-09-21', end: '2026-09-21' },
    lectureIds: ['demo-probability-1', 'demo-probability-2', 'demo-probability-3'],
    engine: 'pi-agent',
    doc: {
      overview: '系统梳理条件概率缩减样本空间的直觉、全概率公式的完备事件组分解与贝叶斯后验推断例题。',
      sections: [
        { title: '1. 条件概率与乘法公式', body: '在事件 B 发生的条件下重新归一化样本空间：P(A|B) = P(AB) / P(B)。', evidence: ['L1:P01'] },
      ],
      derivations: [],
      conceptGraph: [],
      glossary: [],
      quiz: [],
      evidence: [
        { id: 'L1:P01', lectureId: 'demo-probability-1', startMs: 0, source: 'ppt', caption: '条件概率样本空间示意图' },
      ],
    },
  },
  {
    id: 'kb-la-w3-wed',
    scopeType: 'meeting',
    scopeKey: 'demo-linear-algebra::2026-09-23::morning',
    courseKey: 'demo-linear-algebra',
    courseName: '线性代数',
    title: '线性代数 · 第 3 周 周三 1–3 节（矩阵秩与初等变换）',
    dateRange: { start: '2026-09-23', end: '2026-09-23' },
    lectureIds: ['demo-la-1', 'demo-la-2', 'demo-la-3'],
    engine: 'pi-agent',
    doc: {
      overview: '整合初等行变换不改变矩阵秩的证明、行最简形化简步骤与线性方程组相容性定理。',
      sections: [
        { title: '1. 初等变换与矩阵等价标准形', body: '任何非零矩阵均可经有限次初等变换化为分块单位阵，非零行数即为秩 r(A)。', evidence: ['L1:P01'] },
      ],
      derivations: [],
      conceptGraph: [],
      glossary: [],
      quiz: [],
      evidence: [
        { id: 'L1:P01', lectureId: 'demo-la-1', startMs: 0, source: 'ppt', caption: '行阶梯形与主元位置' },
      ],
    },
  },
];

const snapshot = {
  groups: [
    { key: 'demo-data-structures', name: '数据结构', teacher: '示例课程组', lectures: treeLectures },
    probGroup,
    laGroup,
    physicsGroup,
    osGroup,
  ],
  meetings: timetableMeetings,
  notes: [{ id: 'note-demo-01', lectureId: courseId, positionMs: 4000, body: '先序遍历先访问根节点；把访问顺序与课件帧一起复习。' }],
  favorites: ['demo-data-structures', 'demo-linear-algebra'],
  storage: {
    cache: { bytes: 1879048192, files: 6, chunkCount: 248, ephemeralCount: 2, pinnedCount: 3, exportedCount: 1 },
    downloadDir: 'C:/Courses/Demo', releaseChunksAfterExport: true,
  },
};

const pipelineJobs = [
  {
    id: 'demo-pipeline-ai',
    name: '数据结构 · 第 3 周 12 课时批量队列（纯音频免缓存 · 仅拉取 2.4% 流量）',
    status: 'running',
    scope: 'course',
    steps: ['transcribe', 'summarize'],
    options: { streamNoCache: true },
    summary: { progress: 0.67, total: 12, completed: 8, running: 1, failed: 0 },
    items: [
      { id: 'demo-ai-0', lectureId: 'demo-tree-01', title: '树的遍历 · 先序（纯音频 11.4 MB）', date: '2026-09-21', currentStep: 'summarize', status: 'completed' },
      { id: 'demo-ai-1', lectureId: 'demo-tree-02', title: '树的遍历 · 中序（纯音频 10.8 MB）', date: '2026-09-21', currentStep: 'transcribe', status: 'running' },
      { id: 'demo-ai-2', lectureId: 'demo-tree-03', title: '树的遍历 · 后序与层序', date: '2026-09-21', currentStep: 'transcribe', status: 'queued' },
      { id: 'demo-ai-3', lectureId: 'demo-tree-04', title: '二叉树的性质', date: '2026-09-25', currentStep: 'transcribe', status: 'queued' },
    ],
  },
  {
    id: 'demo-pipeline-download',
    name: '概率论与数理统计 · 2026.09.21（下载与导出）',
    status: 'completed',
    scope: 'session',
    steps: ['cache', 'download', 'export'],
    options: {},
    summary: { progress: 1, total: 3, completed: 3, running: 0, failed: 0 },
    items: [],
  },
];

const downloads = [
  { id: 'demo-download-01', title: '树的遍历 · 先序', state: 'completed', trackLabel: '课件录屏', progress: { overall: 1, downloaded: 734003200, total: 734003200, speed: 0 } },
  { id: 'demo-download-02', title: '二叉树的性质', state: 'paused', trackLabel: '主画面', progress: { overall: 0.48, downloaded: 402653184, total: 838860800, speed: 0 } },
];

const cacheTasks = [
  { id: 'demo-cache-01', title: '树的遍历 · 中序', state: 'downloading', trackLabel: '课件录屏', progress: { overall: 0.72, downloaded: 605286400, total: 838860800, speed: 8388608 } },
];

if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const { spawn } = await import('node:child_process');
  const code = await new Promise((resolve, reject) => {
    const child = spawn(requireDesktop('electron'), [fileURLToPath(import.meta.url), '--no-sandbox'], {
      cwd: root, env, stdio: 'inherit', windowsHide: true,
    });
    child.once('error', reject);
    child.once('exit', (status) => resolve(status ?? 1));
  });
  if (code !== 0) process.exitCode = code;
} else {
  const { app, BrowserWindow } = requireDesktop('electron');
  app.disableHardwareAcceleration();
  app.on('window-all-closed', () => {});
  app.setPath('userData', path.join(buildDir, 'profile'));
  const fail = (error) => {
    console.error(error?.stack || error);
    app.exit(1);
  };
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);

  async function main() {
    await fs.mkdir(sourceDir, { recursive: true });
    await fs.mkdir(buildDir, { recursive: true });
    await fs.writeFile(path.join(sourceDir, 'summary.json'), JSON.stringify(result, null, 2), 'utf8');

    const server = http.createServer((request, response) => {
      const serve = async () => {
        const name = new URL(request.url, 'http://127.0.0.1').pathname.slice(1);
        if (!['F001.mp4', 'F002.mp4', 'teacher.mp4'].includes(name)) {
          response.writeHead(404).end();
          return;
        }
        const file = path.join(mediaDir, name);
        const stat = await fs.stat(file);
        const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
        const start = range ? Number(range[1]) : 0;
        const end = range ? Math.min(Number(range[2] || stat.size - 1), stat.size - 1) : stat.size - 1;
        if (start > end || start >= stat.size) {
          response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end();
          return;
        }
        response.writeHead(range ? 206 : 200, {
          'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          ...(range ? { 'Content-Range': `bytes ${start}-${end}/${stat.size}` } : {}),
        });
        const { createReadStream } = await import('node:fs');
        createReadStream(file, { start, end }).pipe(response);
      };
      serve().catch((error) => response.writeHead(500).end(error.message));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const preload = path.join(buildDir, 'synthetic-preload.cjs');
    const preloadSource = `const { contextBridge } = require('electron');
const fs = require('node:fs');
const data = ${JSON.stringify({
  snapshot, result, pipelineJobs, downloads, cacheTasks, semesters, timetableMeetings, knowledgeDocs, courseId, baseUrl, frameDir,
})};
const image = (id) => 'data:image/png;base64,' + fs.readFileSync(data.frameDir + '/' + id + '.png').toString('base64');
const source = (raw) => ({
  local: true,
  playback: {
    mode: 'local', duration: 12, assetKey: 'synthetic-' + raw.NewID,
    tracks: [
      { id: 'VGA', name: 'VGA', label: '课件录屏', kind: 'slides', duration: 12, parts: [{ url: data.baseUrl + (raw.NewID.endsWith('02') ? '/F002.mp4' : '/F001.mp4'), duration: 12, trackName: 'VGA' }] },
      { id: 'Video1', name: 'Video1', label: '教师画面', kind: 'teacher', duration: 12, parts: [{ url: data.baseUrl + '/teacher.mp4', duration: 12, trackName: 'Video1' }] },
    ],
  },
});
const later = (value) => Promise.resolve(typeof value === 'function' ? value() : value);
const noop = () => () => {};
contextBridge.exposeInMainWorld('smartclass', {
  bootstrap: () => later({ user: { Name: '演示模式' }, startupError: null }),
  listCourses: () => later([]),
  getCourseLibrary: () => later(data.snapshot),
  getSettings: () => later({ uiTheme: 'light', downloadDir: 'C:/Courses/Demo' }),
  updateSettings: (patch) => later(patch),
  getStorageSummary: () => later(data.snapshot.storage),
  listPipelineJobs: () => later(data.pipelineJobs),
  enqueuePipelineJob: () => later({ id: 'demo-pipeline-queued' }),
  pausePipelineJob: () => later({}),
  resumePipelineJob: () => later({}),
  cancelPipelineJob: () => later({}),
  retryPipelineJob: () => later({}),
  removePipelineJob: () => later({}),
  listDownloads: () => later(data.downloads),
  listCache: () => later(data.cacheTasks),
  listFavorites: () => later([]),
  listSemesters: () => later(data.semesters),
  getTimetable: () => later(data.timetableMeetings),
  listKnowledge: () => later(data.knowledgeDocs),
  getKnowledge: (id) => later(data.knowledgeDocs.find((d) => d.id === id) || data.knowledgeDocs[0]),
  searchKnowledge: (q) => later(data.knowledgeDocs.filter((d) => JSON.stringify(d).toLowerCase().includes(String(q || '').toLowerCase()))),
  deleteKnowledge: () => later(true),
  openVault: () => later(true),
  synthesizeKnowledge: () => later(data.knowledgeDocs[0]),
  searchGlobal: () => later([]),
  getMcpConfig: () => later({
    cliCommand: 'buct-sc',
    dataDir: '<BUCT_APP_DATA_DIR>',
    vaultDir: '<BUCT_APP_DATA_DIR>/vault',
    mcpJson: {
      mcpServers: {
        'buct-smartclass': {
          command: 'buct-sc',
          args: ['mcp'],
          env: { BUCT_APP_DATA_DIR: '<BUCT_APP_DATA_DIR>' },
        },
      },
    },
  }),
  webvpnStatus: () => later({ enabled: false, hasTicket: false, state: 'offline' }),
  campusRelayStatus: () => later({
    mode: 'client', localIp: '100.100.0.10', peerIp: '100.100.0.20', port: 47653,
    savedRole: 'client', shared: true, user: { Name: '演示模式' },
  }),
  probeCampusRelay: () => later({ route: 'direct' }),
  startProgressive: (raw) => later(source(raw)),
  getPlaybackSource: () => { throw new Error('synthetic source fallback'); },
  refreshProgressive: () => { throw new Error('synthetic source refresh unavailable'); },
  updatePlayback: (patch) => later(patch),
  getSummary: () => later(data.result),
  readEvidenceImage: (_id, evidenceId) => later(image(evidenceId)),
  listScreenshots: () => later([{ id: 'shot-demo-01', positionMs: 4000, trackId: 'VGA' }]),
  readScreenshot: () => later(image('F002')),
  captureScreenshot: () => later({ id: 'shot-demo-01', positionMs: 4000, trackId: 'VGA' }),
  getReviewStatus: () => later(null),
  setReviewStatus: (_id, _index, status) => later({ data: { status } }),
  addTag: (_id, tag) => later({ tags: ['重点', '待复习', tag] }),
  removeTag: () => later({ tags: ['重点'] }),
  getPlaybackPreview: () => later(image('F001').split(',')[1]),
  createNote: () => later({ id: 'note-demo-new' }),
  updateNote: () => later({}),
  onDownloadsUpdate: noop,
  onCacheUpdate: (callback) => { queueMicrotask(() => callback(data.cacheTasks)); return () => {}; },
  onPipelineUpdate: noop,
  onKnowledgeUpdate: noop,
  onRuntimeCapabilities: noop,
  onRouteChanged: noop,
  onMediaUpdate: noop, onSummaryUpdate: noop,
  onAuthRequired: noop, onWebVpnRequired: noop, onSessionValidated: noop,
  onSenseVoiceModelUpdate: noop, onTinyAsrModelUpdate: noop,
});`;
    await fs.writeFile(preload, preloadSource, 'utf8');

    const window = new BrowserWindow({
      width: 1600, height: 1100, useContentSize: true, enableLargerThanScreen: true,
      show: false, backgroundColor: '#FFFFFF',
      webPreferences: {
        preload, sandbox: false, contextIsolation: true, nodeIntegration: false,
        backgroundThrottling: false, paintWhenInitiallyHidden: true,
      },
    });
    const captures = [];
    let currentWidth = 1600;
    let currentHeight = 1100;
    try {
      await window.loadFile(path.join(root, 'desktop', 'renderer', 'course-library', 'index.html'));
      const cdp = window.webContents.debugger;
      cdp.attach('1.3');
      await cdp.sendCommand('Page.enable');
      const evaluate = (expression) => window.webContents.executeJavaScript(expression);
      const setViewport = async (width, height) => {
        currentWidth = width;
        currentHeight = height;
        window.setContentSize(width, height);
        await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await evaluate('new Promise((resolve)=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        await new Promise((resolve) => setTimeout(resolve, 180));
      };
      await setViewport(1600, 1100);

      const waitFor = async (expression, label) => {
        const start = Date.now();
        while (Date.now() - start < 20000) {
          if (await evaluate(`Boolean(${expression})`)) return;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
        throw new Error(`等待超时：${label}`);
      };
      const capturePageSafe = async (clip) => {
        let lastError;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          try {
            window.webContents.invalidate();
            await new Promise((resolve) => setTimeout(resolve, 80 + attempt * 150));
            return await window.webContents.capturePage(clip);
          } catch (error) {
            lastError = error;
            await new Promise((resolve) => setTimeout(resolve, 300));
          }
        }
        throw lastError;
      };
      const capture = async (name, selector = null, maxHeight = 0) => {
        console.log(`capture:start ${name} (${currentWidth}x${currentHeight})`);
        await evaluate('document.fonts.ready');
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (selector) {
          await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw new Error('找不到截图区域');const r=e.getBoundingClientRect();window.scrollTo(0,Math.max(0,r.top+scrollY-24));})()`);
          await new Promise((resolve) => setTimeout(resolve, 120));
        } else {
          await evaluate('window.scrollTo(0,0)');
        }
        const clip = selector
          ? await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});const r=e.getBoundingClientRect();return {x:Math.max(0,Math.round(r.x)),y:Math.max(0,Math.round(r.y)),width:Math.round(r.width),height:Math.round(${maxHeight} ? Math.min(r.height,${maxHeight}) : r.height)};})()`)
          : { x: 0, y: 0, width: currentWidth, height: currentHeight };
        await evaluate('new Promise((resolve)=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        const image = await capturePageSafe(clip);
        const size = image.getSize();
        const file = path.join(sourceDir, `${name}.png`);
        await fs.writeFile(file, image.toPNG());
        captures.push({ file: path.relative(root, file), width: size.width, height: size.height });
        console.log(`capture:done ${name} ${size.width}x${size.height}`);
      };
      const clickTab = async (label) => {
        console.log(`capture:tab ${label}`);
        await evaluate(`(()=>{const b=[...document.querySelectorAll('.wbTabs [role=tab]')].find(x=>x.textContent.includes(${JSON.stringify(label)}));if(!b)throw new Error('找不到工作台页签');b.click();return true;})()`);
        await waitFor(`[...document.querySelectorAll('.wbTabs [role=tab]')].some(x=>x.textContent.includes(${JSON.stringify(label)})&&x.getAttribute('aria-selected')==='true')`, `选中页签 ${label}`);
        const ready = {
          'AI 导读': "document.querySelectorAll('.wbGuide .evThumb img').length >= 2",
          '笔记与截图': "document.querySelector('.wbNotes .shotImgBtn img')?.naturalWidth > 0",
          '逐字稿': "document.querySelectorAll('.wbTranscript .trRow').length >= 3",
          '思维导图': "document.querySelectorAll('.mmCanvas .mmCard').length >= 4",
          '自测与问答': "document.querySelectorAll('.flashList .flashCard').length >= 2",
        }[label];
        await waitFor(ready, `渲染页签 ${label}`);
      };

      // 1. Existing 1600x1100 captures
      await waitFor("document.querySelector('.library') && document.querySelectorAll('.courseRow').length >= 3", '纸墨课程库');
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await capture('courses');

      await evaluate("location.hash='/watch/0/0'");
      await waitFor("document.querySelector('.classroom') && document.querySelector('.workbench')", '课程播放器');
      await waitFor("document.querySelector('video')?.readyState >= 2", '合成课件视频就绪');
      await evaluate("(() => { const v = document.querySelector('video'); v.pause(); v.currentTime = 2; v.dispatchEvent(new Event('timeupdate')); })()");
      await new Promise((resolve) => setTimeout(resolve, 600));
      await waitFor("document.querySelector('video')?.readyState >= 2 && !document.querySelector('video')?.seeking && !document.querySelector('.screenOverlay') && document.querySelectorAll('.evThumb img').length >= 2", '播放画面与证据关键帧');
      await evaluate("document.querySelector('.bigplay')?.setAttribute('style','display:none!important')");
      await capture('player');

      await evaluate("const wb=document.querySelector('.workbench');wb.style.position='fixed';wb.style.left='0';wb.style.top='0';wb.style.width='1280px';wb.style.margin='0';wb.style.zIndex='9999';wb.style.borderRadius='0';window.scrollTo(0,0)");
      await new Promise((resolve) => setTimeout(resolve, 250));
      await clickTab('笔记与截图');
      await waitFor("document.querySelector('.shotImgBtn img')", '课堂截图');
      await capture('notes', '.workbench', 900);
      await clickTab('逐字稿');
      await capture('transcript', '.workbench', 720);
      await clickTab('思维导图');
      await capture('mindmap', '.workbench', 780);
      await clickTab('自测与问答');
      await evaluate("document.querySelector('.flashActions button')?.click()");
      await waitFor("document.querySelector('.flashList .flashAns')", '显示自测答案');
      await capture('review', '.workbench', 850);
      await clickTab('AI 导读');
      await waitFor("document.querySelectorAll('.evThumb img').length >= 2", 'AI 导读证据');
      await capture('study', '.workbench', 980);
      await fs.copyFile(path.join(frameDir, 'F001.png'), path.join(sourceDir, 'evidence.png'));
      captures.push({ file: path.join('docs', 'assets', 'promo', 'sources', 'evidence.png'), width: 1280, height: 720 });

      await evaluate("location.hash='/tasks'");
      await waitFor("document.querySelector('.tasksPage') && document.querySelectorAll('.pipelineCard').length >= 2", '统一任务与缓存');
      await evaluate("document.querySelector('.jobTitleBtn')?.click()");
      await waitFor("document.querySelectorAll('.pipeItem').length >= 3", '展开纯音频批量队列');
      await capture('tasks');

      // 2. Product views at 1440x960
      await setViewport(1440, 960);

      // 2a. Timetable (#/timetable, Week 3)
      await evaluate("location.hash='/timetable'");
      await waitFor("document.querySelector('select[aria-label=\"教学周\"]')", '课程表页');
      await evaluate(`(() => {
        const sel = document.querySelector('select[aria-label="教学周"]');
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, '3');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitFor("document.querySelectorAll('.meetingCard').length >= 6 && document.querySelector('select[aria-label=\"教学周\"]')?.value === '3'", '第 3 周课程表卡片');
      await new Promise((resolve) => setTimeout(resolve, 350));
      await capture('timetable');

      // 2b. Knowledge Vault (#/vault)
      await evaluate("location.hash='/vault'");
      await waitFor("document.querySelectorAll('.vaultDocuments button').length >= 3", '本地知识库');
      await evaluate("document.querySelector('.vaultDocuments button').click()");
      await waitFor("document.querySelectorAll('.inkReader .citation').length >= 2", 'PI 讲义');
      await new Promise((resolve) => setTimeout(resolve, 350));
      await capture('vault');

      // 2c. Dual-View Side-by-Side Compare (#/watch/0/0)
      await evaluate("location.hash='/watch/0/0'");
      await waitFor("document.querySelector('.classroom') && document.querySelector('.viewModes')", '双画面播放器');
      await evaluate(`(() => {
        const focusBtn = document.querySelector('button[aria-label="专注模式"]');
        if (focusBtn) focusBtn.click();
        const compareBtn = [...document.querySelectorAll('.viewModes button')].find((b) => b.textContent.includes('并排对照'));
        if (!compareBtn) throw new Error('找不到并排对照按钮');
        compareBtn.click();
      })()`);
      await waitFor("document.querySelector('.screenStage.views-compare') && document.querySelectorAll('.screenStage.views-compare video').length === 2", '并排对照双视频节点');
      await waitFor("(() => { const vs = [...document.querySelectorAll('.screenStage.views-compare video')]; return vs.length === 2 && vs.every((v) => v.readyState >= 2 && v.videoWidth > 0 && !v.seeking) && !document.querySelector('.screenOverlay'); })()", '双视频帧解码就绪');
      await evaluate(`(() => {
        for (const v of document.querySelectorAll('.screenStage.views-compare video')) {
          v.pause();
          if (Math.abs(v.currentTime - 2) > 0.25) v.currentTime = 2;
        }
        const screen = document.querySelector('.screen');
        if (screen) screen.classList.remove('clean');
        document.querySelector('.bigplay')?.setAttribute('style', 'display:none!important');
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 450));
      await waitFor("(() => { const vs = [...document.querySelectorAll('.screenStage.views-compare video')]; return vs.length === 2 && vs.every((v) => v.readyState >= 2 && v.videoWidth > 0 && !v.seeking) && !document.querySelector('.screenOverlay'); })()", '双视频定格校验');
      await capture('dualview');

      await evaluate("location.hash='/library'");
      await waitFor("document.querySelector('.library')", '返回课程库');
      await evaluate(`document.querySelector('.sidebar button[aria-label="偏好与设置"]').click()`);
      await waitFor("document.querySelector('.settingsModal [role=tablist]')", '偏好与设置');
      await evaluate("[...document.querySelectorAll('.settingsModal [role=tab]')].find(tab => tab.textContent.includes('双机绑定')).click()");
      await waitFor("document.querySelector('.settingsModal')?.textContent.includes('共享会话已登录')", '合成共享会话');
      await evaluate("[...document.querySelectorAll('.settingsModal button')].find(button => button.textContent === '探测连接路径').click()");
      await waitFor("document.querySelector('.settingsModal')?.textContent.includes('P2P 直连')", '合成直连状态');
      await capture('pairing');

      console.log(JSON.stringify({ ok: true, synthetic: true, captures }, null, 2));
    } finally {
      window.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
    app.quit();
  }

  app.whenReady().then(main).catch(fail);
}
