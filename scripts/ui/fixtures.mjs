import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { harness } = require("../../tests/helpers.cjs");
const longTitle = "高级 Java / Python 后端工程师（分布式架构与高并发系统方向）";
const interview = {
  id: "ui-interview",
  job_title: longTitle,
  job_profile_id: "ui-job",
  status: "IN_PROGRESS",
  statusLabel: "面试中",
  mode: "VOICE",
  modeLabel: "语音面试",
  dateLabel: "12月6日 10:30",
  config: { duration_minutes: 15, question_count: 8 },
  overall_score: 78,
  scoreLabel: 78,
  reportable: true,
};
const user = {
  uid: "10000001",
  nickname: "认真准备每一次机会的求职者昵称比较长",
  membership: { active: true },
  remaining_interviews: 128,
  universal_interviews: 20,
};
const question = {
  id: "ui-turn",
  main_index: 1,
  turn_no: 1,
  turn_type: "FOLLOW_UP",
  status: "WAITING_ANSWER",
  question:
    "请介绍一个你负责的高并发项目，说明项目背景、你负责的模块、遇到的问题，以及你如何衡量优化效果。",
  question_audio: { download_url: "https://example.invalid/question.mp3" },
};
const review = {
  turn_id: "ui-turn",
  no: 1,
  summary:
    "回答提到了项目背景和优化方法，可以进一步补充你的个人贡献和具体衡量方式。",
  turn: {
    question: question.question,
    transcript:
      "我负责服务接口与缓存设计。先定位耗时与数据库查询，再调整缓存策略，最后通过相同条件的压测比较结果。",
    answer_media: { id: "ui-media" },
  },
  evidence: ["先定位耗时与数据库查询"],
  strengths: ["能够描述分析问题的过程"],
  weaknesses: ["缺少可核实的数据口径"],
  suggestions: ["说明优化前后的测量方法和观察周期"],
  reference_approach:
    "可以按背景、任务、个人行动、验证结果组织回答，保留你实际提供的经历。",
};
const report = {
  scoreLabel: "78",
  overall_score: 78,
  is_mock: false,
  disclaimer: "评分仅为训练参考，不代表招聘方评价或录用概率。",
  job_match_feedback:
    "本次回答体现了岗位基础能力，建议围绕个人职责、技术取舍和结果证据继续练习。",
  dimensions: [
    "岗位相关性",
    "结构逻辑",
    "专业深度",
    "案例证据",
    "问题解决",
    "表达清晰度",
  ].map((name, i) => ({
    name,
    scoreLabel: 72 + i,
    width: 72 + i,
    feedback: "能够回答主要问题，建议补充具体过程与可以验证的结果。",
    evidence: ["先定位耗时与数据库查询"],
  })),
  strengths: ["能够围绕问题说明思路"],
  gaps: ["项目结果需要更清晰的证据"],
  recommendations: [
    "围绕同一项目练习两分钟介绍，说明背景、职责、行动和结果。",
    "选择一个技术取舍，讲清方案对比与验证方法。",
  ],
  practice_questions: [
    "你如何判断系统的主要瓶颈？",
    "遇到缓存与数据库不一致时，会如何排查和处理？",
  ],
};
function base(name) {
  return structuredClone(harness().load("pages/" + name + "/index.js").data);
}
function scenario(name, page, patch = {}, tab = -1) {
  return { name, page, data: { ...base(page), ...patch }, tab };
}
const readyResume = {
  id: "resume",
  filename:
    "个人简历_高级后端工程师_" +
    "PythonJavaDistributedSystems".repeat(4) +
    ".pdf",
  sizeLabel: "352 KB",
  dateLabel: "12月6日 10:30",
  parse_status: "READY",
  statusLabel: "可用于面试",
  available: true,
};
const products = [
  {
    code: "VOICE",
    name: "语音面试五次训练计划",
    price: "19.90",
    benefits: ["语音面试 5 次", "VIP 30 天"],
    validity_days: 30,
  },
  {
    code: "VIDEO",
    name: "视频面试进阶训练计划（含逐题复盘）",
    price: "199.00",
    benefits: ["视频面试 20 次", "语音面试 10 次", "VIP 90 天"],
    validity_days: 90,
  },
];
const policyHarness = harness({ wx: { setNavigationBarTitle() {} } });
const policyDefinition = policyHarness.load("pages/policy/index.js");
const policyPage = {
  data: {},
  setData(data) {
    Object.assign(this.data, data);
  },
};
policyDefinition.onLoad.call(policyPage, { type: "privacy" });
const diagnostic = (settingsTarget, scope, message, detail, actionLabel) => ({
  settingsTarget,
  scope,
  message,
  detail,
  actionLabel,
});
function setupPickerFixture(state) {
  const h = harness();
  const definition = h.load("pages/setup/index.js");
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(data, callback) {
      Object.assign(this.data, data);
      if (callback) callback();
    },
  };
  page.onLoad({});
  page.openJobPicker();
  if (state === "search") {
    page._savedJobs = [
      {
        id: "ui-saved-python",
        job_title: "Python",
        seniority: "SENIOR",
        jd_text:
          "合成 UI 样例：负责 Python 服务开发、数据库事务和缓存设计，参与性能排查与团队协作。",
      },
    ];
    page.setData({ pickerSearch: "Python" });
    page.refreshPickerRows();
  } else if (state === "empty") {
    page.setData({ pickerSearch: "自定义的全新目标岗位" });
    page.refreshPickerRows();
  } else if (state === "selected" || state === "generated") {
    for (const name of ["Python", "前端开发", "AI产品经理"]) {
      page.setData({ pickerSearch: name });
      page.refreshPickerRows();
      const role = page.data.pickerRows.find((item) => item.name === name);
      page.toggleFunction({ currentTarget: { dataset: { code: role.code } } });
    }
    if (state === "generated") page.confirmFunctions();
    else {
      page.setData({ pickerSearch: "" });
      page.refreshPickerRows();
    }
  }
  return structuredClone(page.data);
}
export const scenarios = [
  scenario("home-guest", "home", {}, 0),
  scenario(
    "home-history",
    "home",
    {
      loggedIn: true,
      total: 123,
      completed: 88,
      credits: 128,
      recent: [interview],
    },
    0,
  ),
  scenario("history-empty", "history", { loggedIn: true }, 1),
  scenario(
    "history-pagination",
    "history",
    { loggedIn: true, hasMore: true, items: [interview], total: 24 },
    1,
  ),
  scenario(
    "history-long-title",
    "history",
    {
      loggedIn: true,
      total: 12345,
      items: [
        interview,
        {
          ...interview,
          id: "i2",
          status: "PAUSED",
          statusLabel: "已暂停",
          overall_score: null,
          reportable: false,
          resumable: true,
        },
      ],
    },
    1,
  ),
  scenario("profile-guest", "profile", {}, 2),
  scenario(
    "profile-long-nickname",
    "profile",
    {
      loggedIn: true,
      user,
      initial: "认",
      expiry: "12月31日 23:59",
      balances: [
        { name: "文字面试", icon: "message", value: 12 },
        { name: "语音面试", icon: "mic", value: 36 },
        { name: "视频面试", icon: "video", value: 60 },
      ],
    },
    2,
  ),
  scenario("setup-job", "setup", {
    title: longTitle,
    jd: "负责后端服务设计、事务与缓存优化，参与团队协作及性能排查。",
  }),
  scenario("setup-options", "setup", {
    step: 2,
    job: {
      job_title: longTitle,
      structure: {
        summary: "提取了后端开发、数据库、缓存和问题排查等岗位能力。",
        skills: [
          "Python",
          "Java",
          "MySQL",
          "Redis",
          "DistributedSystemsAndArchitecture",
        ],
      },
    },
    resumeNames: ["不关联简历", readyResume.filename],
    resumeIndex: 1,
  }),
  scenario("setup-job-details", "setup", {
    step: 2,
    jobDetailsOpen: true,
    job: {
      job_title: longTitle,
      structure: {
        summary: "负责后端开发、数据库与缓存优化。",
        skills: ["Python", "MySQL", "Redis"],
      },
    },
  }),
  scenario("setup-system-permission", "setup", {
    step: 2,
    mode: "VOICE",
    permissionIssue: diagnostic(
      "system",
      "scope.record",
      "手机系统已关闭微信的麦克风权限，请在手机系统设置中允许微信使用麦克风。",
      "authorize · start:fail system permission denied",
      "打开手机系统权限设置",
    ),
  }),
  ...["all", "search", "selected", "empty", "generated"].map((state) =>
    scenario("setup-picker-" + state, "setup", setupPickerFixture(state)),
  ),
  scenario("login-phone", "login", {
    step: "phone",
    phone: "13800138000",
    code: "",
    phoneValid: true,
    accepted: true,
    seconds: 60,
    notice: "验证码已提交发送",
  }),
  scenario("login-phone-error", "login", {
    step: "phone",
    phone: "13800138000",
    code: "123456",
    phoneValid: true,
    accepted: true,
    error: "验证码错误，请重试",
  }),
  scenario("login-phone-existing", "login", {
    step: "phone",
    phone: "13800138000",
    code: "123456",
    phoneValid: true,
    accepted: true,
    existingPhone: true,
  }),
  scenario("login-error", "login", {
    error:
      "连接失败，无法访问 http://192.168.0.190:8000。请确认手机与电脑网络互通。",
  }),
  scenario("login-wechat-unconfigured", "login", {
    wechatUnavailable: true,
    error:
      "当前后端尚未配置微信登录。开发调试请使用下方的“开发体验登录”，即可继续体验面试、简历和报告。",
  }),
  scenario("resumes-long-file", "resumes", {
    loading: false,
    total: 2,
    items: [
      readyResume,
      {
        ...readyResume,
        id: "failed",
        parse_status: "FAILED",
        statusLabel: "解析失败",
        available: false,
        task_id: "task",
        error_message:
          "文件无法提取文字，请重新导出为可复制文字的 PDF 后再上传。",
      },
    ],
  }),
  scenario("resumes-privacy-declaration", "resumes", {
    loading: false,
    permissionIssue: diagnostic(
      "contract",
      "",
      "小程序的微信隐私保护指引尚未声明聊天文件选择功能。请在微信公众平台补充对应隐私接口，更新后重新编译。",
      "chooseMessageFile · chooseMessageFile:fail api scope is not declared in the privacy agreement · errno=112",
      "查看微信隐私指引",
    ),
  }),
  scenario("resumes-selecting", "resumes", { loading: false, selecting: true }),
  scenario("membership", "membership", {
    loading: false,
    items: products,
    selected: "VOICE",
    mockEnabled: true,
    development: true,
    balance: 128,
  }),
  scenario("orders", "orders", {
    loading: false,
    development: true,
    mockEnabled: true,
    items: [
      {
        id: "4e947d16-a778-44d5-b5fc-9989c2c85488",
        name: "语音面试五次训练计划（完整报告与专项建议）",
        price: "19.90",
        label: "已支付",
        status: "PAID",
        dateLabel: "12月6日 10:30",
      },
    ],
  }),
  scenario("settings", "settings", {
    loggedIn: true,
    development: true,
    baseUrl: "http://192.168.0.190:8000",
    version: "1.0",
    consents: [
      { id: "1", consent_type: "PRIVACY" },
      { id: "2", consent_type: "AI_PROCESSING" },
      { id: "3", consent_type: "MICROPHONE" },
    ],
  }),
  scenario("policy", "policy", policyPage.data),
  scenario("session-ready", "session", {
    loading: false,
    interview: { ...interview, status: "READY", statusLabel: "待开始" },
    question,
    remaining: "15:00",
    elapsed: "00:00",
  }),
  scenario("session-text", "session", {
    loading: false,
    interview,
    question,
    remaining: "12:30",
    elapsed: "02:30",
    inputMode: "TEXT",
    text: review.turn.transcript,
  }),
  scenario("session-recording", "session", {
    loading: false,
    interview,
    question,
    inputMode: "VOICE",
    recording: true,
    recordingTime: "00:12",
    remaining: "12:30",
    elapsed: "02:30",
  }),
  scenario("session-record", "session", {
    loading: false,
    interview,
    question,
    remaining: "12:30",
    elapsed: "02:30",
    inputMode: "VOICE",
  }),
  scenario("session-preview", "session", {
    loading: false,
    interview,
    question,
    remaining: "12:30",
    elapsed: "02:30",
    inputMode: "VOICE",
    media: { type: "AUDIO", label: "02:18" },
  }),
  scenario("session-video", "session", {
    loading: false,
    interview: { ...interview, mode: "VIDEO", modeLabel: "视频面试" },
    question,
    remaining: "12:30",
    elapsed: "02:30",
    inputMode: "VIDEO",
  }),
  scenario("session-camera-permission", "session", {
    loading: false,
    interview: { ...interview, mode: "VIDEO", modeLabel: "视频面试" },
    question,
    inputMode: "VIDEO",
    permissionIssue: diagnostic(
      "mini",
      "scope.camera",
      "小程序的摄像头权限已被关闭，请在小程序权限设置中重新允许。",
      "authorize · authorize:fail auth deny · errno=103",
      "打开小程序权限设置",
    ),
  }),
  scenario("session-paused", "session", {
    loading: false,
    interview: { ...interview, status: "PAUSED", statusLabel: "已暂停" },
    question,
    elapsed: "02:30",
  }),
  scenario("report-pending", "report", { loading: false, pending: true }),
  scenario("report-feedback", "report", {
    loading: false, interview: { ...interview, answered: 8, durationLabel: "12:34", status: "COMPLETED" }, report, tab: "overview", evidenceOpen: false,
    experienceFeedback: { open: true, busy: false, error: "", comment: "", stars: [1, 2, 3, 4, 5], rows: ["题目质量", "追问体验", "节奏安排", "交互流畅度", "整体满意度"].map((label, index) => ({ code: `rating-${index}`, label, score: index + 1 })) },
  }),
  scenario("report-evidence", "report", {
    loading: false,
    interview: { ...interview, answered: 8, durationLabel: "12:34" },
    report,
    tab: "overview",
    evidenceOpen: true,
  }),
  ...["overview", "questions", "plan"].map((tab) =>
    scenario("report-" + tab, "report", {
      loading: false,
      interview: { ...interview, answered: 8, durationLabel: "12:34" },
      report,
      reviews: [review],
      expanded: "ui-turn",
      tab,
      trend: [66, 72, 78].map((score, i) => ({
        id: i,
        score,
        height: score * 2,
        date: "12月" + (i + 1) + "日",
      })),
    }),
  ),
];

scenarios.push(
  ...[
    "ready",
    "questioning",
    "listening",
    "speaking",
    "processing",
    "paused",
    "closing",
  ].map((phase) =>
    scenario("continuous-voice-" + phase, "conversation", {
      loading: false,
      phase,
      phaseLabel: "正在聆听您的回答",
      interview,
      question,
      remaining: "12:30",
      caption: phase === "speaking" ? review.turn.transcript : "",
      closing: "感谢您参加本次面试，我们将根据本次作答形成完整复盘。",
    }),
  ),
  scenario("continuous-video", "conversation", {
    loading: false,
    phase: "speaking",
    phaseLabel: "正在聆听您的回答",
    interview: { ...interview, mode: "VIDEO" },
    question,
    remaining: "12:30",
    cameraEnabled: true,
    cameraReady: true,
    caption: review.turn.transcript,
  }),
  scenario("share-report-preview", "share-create", {
    scene: "REPORT",
    snapshot: {
      scene: "REPORT",
      title: "注册送3次通用面试权益｜我的AI面试复盘来了，你也来练一场？",
      description: "哪些回答讲清楚了，哪些还值得展开？我刚完成了一场AI模拟面试，也邀请你来练练自己的表达。",
      nickname: user.nickname,
      score: 88,
      dimensions: [{ name: "技术准确性", score: 88 }],
      disclaimer: report.disclaimer,
    },
  }),
  scenario("share-help-public", "share", {
    loading: false,
    snapshot: {
      scene: "HELP",
      title: "注册送3次通用面试权益｜这道面试题，帮我看看怎么答更清楚？",
      description: "同一道题，也许你有不同的思路。来看看题目，给我一点建议，也可以自己试着答一遍。",
      question: question.question,
      generalized: true,
      disclaimer: report.disclaimer,
    },
  }),
  scenario("share-challenge", "challenge", {
    loading: false,
    session: {
      status: "IN_PROGRESS",
      max_rounds: 3,
      rounds: [{ round_no: 1, question: question.question, answer: null }],
    },
    current: { round_no: 1 },
    text: review.turn.transcript,
  }),
  scenario("share-growth", "growth", {
    growth: {
      interviews: 18,
      answers: 126,
      streak: 14,
      first_score: 65,
      latest_score: 89,
    },
  }),
  scenario("share-library", "library", {
    positions: [
      { code: "backend", name: "后端开发" },
      { code: "test", name: "测试工程师" },
      { code: "ai", name: "人工智能算法" },
    ],
    position: "test",
    company: { id: "company", name: "大厂面试题" },
    companies: [{ id: "company", name: "大厂面试题", question_count: 500 }],
    questions: [
      { id: "question", question_text: question.question, masked: false },
    ],
    total: 100,
  }),
);

scenarios.push(
  scenario("continuous-preparing", "conversation", {
    loading: false,
    phase: "preparing",
    interview: { ...interview, status: "PREPARING" },
    question: null,
  }),
);
for (const fixture of scenarios.filter(
  (value) => value.page === "conversation",
)) {
  fixture.data.loadingMask = fixture.data.phase === "preparing";
  fixture.data.loadingText =
    fixture.data.phase === "preparing"
      ? "正在生成面试官首问"
      : "正在分析回答，生成下一问";
}
scenarios.push(
  scenario("continuous-thinking", "conversation", {
    loading: false,
    phase: "thinking",
    phaseLabel: "正在聆听，您可以继续思考",
    interview,
    question,
    caption: "我们当时有三个主要方案，首先是",
    canCompleteAnswer: true,
    idleNotice: "我在聆听，你可以慢慢思考后继续回答。",
    idleActions: true,
  }),
);
scenarios.push(
  scenario("continuous-video-thinking", "conversation", {
    loading: false,
    phase: "thinking",
    phaseLabel: "正在聆听，您可以继续思考",
    interview: { ...interview, mode: "VIDEO" },
    question,
    cameraEnabled: true,
    canCompleteAnswer: true,
    videoWarning: "网络波动，正在优先保障语音交流。",
  }),
);

const { membershipView } = require("../../miniprogram/utils/membership.js");
const vipUser = {
  ...user,
  membership: {
    level: "VIP",
    active: true,
    expires_at: "2027-03-25T12:00:00Z",
  },
};
const freeUser = {
  ...user,
  membership: { level: "FREE", active: false, expires_at: null },
};
for (const fixture of scenarios) {
  if (fixture.page === "profile" && fixture.data.user)
    Object.assign(fixture.data, membershipView(fixture.data.user));
}
for (const [label, member] of [
  ["vip", vipUser],
  ["free", freeUser],
]) {
  scenarios.push(
    scenario("home-member-" + label, "home", {
      loggedIn: true,
      nickname: member.nickname,
      initial: "认",
      avatarUrl: "/assets/brand/tiantian-ai-interview.png",
      ...membershipView(member),
      recent: [],
      loading: false,
    }),
  );
  scenarios.push(
    scenario("profile-member-" + label, "profile", {
      loggedIn: true,
      user: member,
      initial: "认",
      avatarUrl: "/assets/brand/tiantian-ai-interview.png",
      ...membershipView(member),
      balances: [],
    }),
  );
  scenarios.push(
    scenario("conversation-member-" + label, "conversation", {
      loading: false,
      phase: "speaking",
      phaseLabel: "正在聆听您的回答",
      interview,
      question,
      caption: "我负责这个项目的接口设计与性能优化。",
      initial: "认",
      avatarUrl: "/assets/brand/tiantian-ai-interview.png",
      ...membershipView(member),
    }),
  );
}

const practiceSession = {
  id: "practice",
  status: "IN_PROGRESS",
  max_rounds: 3,
  voice_enabled: true,
  rounds: [
    {
      round_no: 1,
      question: question.question,
      answer: review.turn.transcript,
    },
    { round_no: 2, question: "如何验证这个方案的故障恢复效果？", answer: null },
  ],
};
scenarios.push(
  scenario("account-onboarding", "account", {
    loading: false,
    onboarding: true,
    user,
    nickname: user.nickname,
    avatarUrl: "/assets/brand/tiantian-ai-interview.png",
    initial: "认",
  }),
  scenario("account-edit-phone", "account", {
    loading: false,
    onboarding: false,
    user: { ...user, phone_verified: true, login_phone: "13800138000" },
    nickname: user.nickname,
    initial: "认",
    phoneLabel: "138****8000",
    hasPhone: true,
    phoneAction: "CHANGE_PHONE",
    phone: "13900139000",
    code: "123456",
    oldCode: "234567",
  }),
  scenario(
    "practice-library-list",
    "library",
    {
      loggedIn: true,
      tab: "companies",
      position: "BACKEND",
      positionName: "后端开发",
      positions: [
        { code: "BACKEND", name: "后端开发工程师" },
        { code: "TESTING", name: "软件测试工程师" },
      ],
      companies: [
        { id: "a", name: "阿里巴巴", question_count: 128, initial: "阿" },
        { id: "b", name: "腾讯", question_count: 150, initial: "腾" },
      ],
      company: { id: "a", name: "阿里巴巴" },
      questions: [
        {
          id: "one",
          question_text: question.question,
          question_type: "架构设计",
          masked: false,
        },
        {
          id: "two",
          question_text: "VIP专享面试题，开通后查看完整题目",
          masked: true,
        },
      ],
      total: 128,
      quota: {
        unlimited: false,
        remaining_unlocks: 3,
        rules: { interview_reward: 1 },
      },
    },
    1,
  ),
  scenario(
    "practice-library-vip",
    "library",
    {
      loggedIn: true,
      tab: "companies",
      showVip: true,
      vipProducts: [
        {
          code: "vip1",
          name: "新手体验包：文字、语音与视频面试 + VIP 1天",
          vip_days: 1,
          price: "9.90",
          can_purchase: true,
        },
        {
          code: "vip30",
          name: "30天求职冲刺包",
          vip_days: 30,
          price: "59.90",
          can_purchase: true,
        },
      ],
    },
    1,
  ),
  scenario("practice-answer-voice", "challenge", {
    loading: false,
    isBank: true,
    session: practiceSession,
    current: { round_no: 2 },
    text: review.turn.transcript,
    avatarUrl: "/assets/brand/tiantian-ai-interview.png",
    initial: "认",
  }),
  scenario("practice-recorder", "challenge", {
    loading: false,
    isBank: true,
    session: practiceSession,
    current: { round_no: 2 },
    text: review.turn.transcript,
    showRecorder: true,
    voiceCaption: "我负责接口设计和性能优化，通过索引调整与缓存策略降低了延迟，并使用压测验证结果。".repeat(8),
    voiceNotice: "",
    recording: true,
    recordSeconds: 15,
  }),
  ...["overview", "dimensions", "answers", "explanation"].map((tab) =>
    scenario("practice-report-" + tab, "challenge", {
      loading: false,
      isBank: true,
      session: {
        ...practiceSession,
        status: "COMPLETED",
        report: {
          overall_score: 88,
          strengths: ["方案说明清晰，给出了性能指标和验证步骤。"],
          weaknesses: ["可以进一步说明异常场景。"],
          suggestions: ["练习用对比数据展示优化效果。"],
          dimensions: [
            {
              name: "技术准确性",
              score: 88,
              feedback: "方案表达与回答证据匹配。",
              evidence: [review.turn.transcript],
            },
          ],
        },
      },
      tab,
      explanation:
        tab === "explanation"
          ? {
              overview: "原题与追问的参考作答",
              items: [
                {
                  round_no: 1,
                  answer: "先明确约束，说明可选方案、关键取舍与验证步骤。",
                  key_points: ["明确边界条件"],
                  common_mistakes: ["忽视异常路径"],
                },
              ],
            }
          : null,
    }),
  ),
);
for (const fixture of scenarios) {
  if (fixture.page === "profile") fixture.tab = 3;
  if (fixture.page === "history") fixture.tab = 2;
  if (fixture.page === "library") fixture.tab = 1;
}
scenarios.push(
  scenario("web-entry-fallback", "web", {
    failed: true,
    url: "https://ai-ms.me/",
    error: "暂时无法打开Web页面。你可以重试，或复制网址后在浏览器中访问。",
    copyHint: "暂时无法自动复制，请长按下方网址复制。",
  }),
);

// All four native login modes, including the WeChat-first default.
for (const fixture of scenarios.filter(value => value.page === "login")) fixture.data.loginMode = "WECHAT";
for (const loginMode of ["REGISTER", "PASSWORD", "SMS"]) scenarios.push(scenario("login-method-" + loginMode, "login", {
  loginMode, step: "wechat", accepted: true, phone: "13800138000", phoneValid: true, code: "", password: "", seconds: 0,
  loading: false, sending: false, development: false, error: "", notice: "",
}));

scenarios.push(scenario("login-wechat-collapsed", "login", {loginMode:"WECHAT",step:"wechat",otherMethodsOpen:false,accepted:false,development:false}));
scenarios.push(scenario("login-other-expanded", "login", {loginMode:"WECHAT",step:"wechat",otherMethodsOpen:true,accepted:false,development:false}));
scenarios.push(scenario("login-other-development", "login", {loginMode:"WECHAT",step:"wechat",otherMethodsOpen:true,accepted:true,development:true}));

const invitationFixture={code:"ABCDEFGH23",valid_invites:12,current_rule_invites:2,reward_count:4,next_reward_in:1,rules:{enabled:true,threshold:3,inviter_rewards:{TEXT:4,VOICE:2,VIDEO:1},invitee_rewards:{TEXT:0,VOICE:1,VIDEO:0}}};
scenarios.push(scenario("invitation-rewards", "invitations", {loading:false,invitation:invitationFixture,enabled:true,hasInviteeReward:true,inviterReward:"文字面试 4 次 + 语音面试 2 次 + 视频面试 1 次",inviteeReward:"语音面试 1 次",snapshot:{token:"public-invitation-token"},rewardRows:[{id:"r",label:"邀请好友奖励",amount:"文字面试 4 次 + 语音面试 2 次",date:"2026/12/27"}],recentRows:[{id:"friend",nickname:"认真准备每一次机会的求职者昵称比较长",date:"2026/12/27",initial:"认"}]}));
scenarios.push(scenario("invitation-disabled", "invitations", {loading:false,invitation:{...invitationFixture,rules:{...invitationFixture.rules,enabled:false}},enabled:false,snapshot:{token:"public-invitation-token"},rewardRows:[],recentRows:[]}));
scenarios.push(scenario("invitation-empty", "invitations", {loading:false,invitation:{...invitationFixture,valid_invites:0,reward_count:0},enabled:true,hasInviteeReward:false,inviterReward:"文字面试 1 次",inviteeReward:"暂无额外奖励",snapshot:{token:"public-invitation-token"},rewardRows:[],recentRows:[]}));

// Empty/guest/error states must never look like generated output. Keep positive
// checks for actual content and active generation so compliance is not weakened.
for (const [name,page,data,aiNotice] of [
 ['ai-history-guest','history',{loggedIn:false,items:[]},false],
 ['ai-history-empty','history',{loggedIn:true,items:[],total:0},false],
 ['ai-history-filter-empty','history',{loggedIn:true,items:[],total:12,filter:'PAUSED'},false],
 ['ai-history-error','history',{loggedIn:true,items:[],error:'读取失败'},false],
 ['ai-history-reading','history',{loggedIn:true,items:[],loading:true},false],
 ['ai-history-data','history',{loggedIn:true,items:[interview],total:1},true],
 ['ai-home-empty','home',{loggedIn:true,recent:[]},false],
 ['ai-report-reading','report',{loading:true,pending:false,report:null},false],
 ['ai-report-failed','report',{loading:false,pending:false,report:null,error:'报告生成失败'},false],
 ['ai-report-generating','report',{loading:false,pending:true,report:null},true],
 ['ai-report-data','report',{loading:false,pending:false,report,interview,reviews:[],turns:[]},true],
 ['ai-share-missing','share',{loading:false,snapshot:null,error:'链接不存在'},false],
 ['ai-share-reading','share',{loading:true,snapshot:null},false],
 ['ai-share-invite','share',{loading:false,snapshot:{scene:'INVITE',title:'邀请好友',disclaimer:'注册权益按活动发放'}},false],
 ['ai-share-report','share',{loading:false,snapshot:{scene:'REPORT',title:'面试复盘',score:80,disclaimer:'训练参考'}},true],
 ['ai-setup-empty','setup',{job:null,busy:false},false],
 ['ai-setup-generating','setup',{job:null,busy:true,progress:'正在分析岗位'},true],
 ['ai-resumes-empty','resumes',{items:[],hasAiResumes:false,loading:false},false],
 ['ai-conversation-missing','conversation',{interview:null,question:null,loadingMask:true,loading:true,error:'连接失败'},false],
 ['ai-conversation-generating','conversation',{interview,question:null,loadingMask:true,loadingText:'正在生成问题',loading:false,phase:'preparing'},true],
]) scenarios.push({...scenario(name,page,data),aiNotice});
