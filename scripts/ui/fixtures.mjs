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
  summary: "回答提到了项目背景和优化方法，可以进一步补充你的个人贡献和具体衡量方式。",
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
    "个人简历_高级后端工程师_" + "PythonJavaDistributedSystems".repeat(4) + ".pdf",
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
  scenario("history-pagination", "history", { loggedIn: true, hasMore: true, items: [interview], total: 24 }, 1),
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
    error: "连接失败，无法访问 http://192.168.0.190:8000。请确认手机与电脑网络互通。",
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
        error_message: "文件无法提取文字，请重新导出为可复制文字的 PDF 后再上传。",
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
  scenario("resume-import-error", "resume-import", { src: "https://ai-ms.me/resume-upload?expected_uid=10000001", error: "上传页面暂时无法打开，请重试或复制链接到浏览器中上传。" }),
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
    loading: false, interview, question, inputMode: "VOICE", recording: true,
    recordingTime: "00:12", remaining: "12:30", elapsed: "02:30",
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
  ...["ready","questioning","listening","speaking","processing","paused","closing"].map(phase => scenario("continuous-voice-"+phase,"conversation",{loading:false,phase,phaseLabel:"正在聆听您的回答",interview,question,remaining:"12:30",caption:phase==="speaking"?review.turn.transcript:"",closing:"感谢您参加本次面试，我们将根据本次作答形成完整复盘。"})),
  scenario("continuous-video","conversation",{loading:false,phase:"speaking",phaseLabel:"正在聆听您的回答",interview:{...interview,mode:"VIDEO"},question,remaining:"12:30",cameraEnabled:true,cameraReady:true,caption:review.turn.transcript}),
  scenario("share-report-preview","share-create",{scene:"REPORT",snapshot:{title:"我的 AI 面试成绩出炉了，来试试你能拿多少分",nickname:user.nickname,score:88,dimensions:[{name:"技术准确性",score:88}],disclaimer:report.disclaimer}}),
  scenario("share-help-public","share",{loading:false,snapshot:{scene:"HELP",title:"这道面试题，你会怎么回答？",question:question.question,generalized:true,disclaimer:report.disclaimer}}),
  scenario("share-challenge","challenge",{loading:false,session:{status:"IN_PROGRESS",max_rounds:3,rounds:[{round_no:1,question:question.question,answer:null}]},current:{round_no:1},text:review.turn.transcript}),
  scenario("share-growth","growth",{growth:{interviews:18,answers:126,streak:14,first_score:65,latest_score:89}}),
  scenario("share-library","library",{positions:[{code:"backend",name:"后端开发"},{code:"test",name:"测试工程师"},{code:"ai",name:"人工智能算法"}],position:"test",company:{id:"company",name:"大厂面试题"},companies:[{id:"company",name:"大厂面试题",question_count:500}],questions:[{id:"question",question_text:question.question,masked:false}],total:100})
);

scenarios.push(scenario("continuous-preparing", "conversation", { loading: false, phase: "preparing", interview: { ...interview, status: "PREPARING" }, question: null }));
for (const fixture of scenarios.filter(value => value.page === "conversation")) {
  fixture.data.loadingMask = fixture.data.phase === "preparing";
  fixture.data.loadingText = fixture.data.phase === "preparing" ? "正在生成面试官首问" : "正在分析回答，生成下一问";
}
scenarios.push(scenario("continuous-thinking", "conversation", {loading: false, phase: "thinking", phaseLabel: "正在聆听，您可以继续思考", interview, question, caption: "我们当时有三个主要方案，首先是", canCompleteAnswer: true, idleNotice: "我在聆听，你可以慢慢思考后继续回答。", idleActions: true}));
scenarios.push(scenario("continuous-video-thinking", "conversation", {loading: false, phase: "thinking", phaseLabel: "正在聆听，您可以继续思考", interview: {...interview, mode: "VIDEO"}, question, cameraEnabled: true, canCompleteAnswer: true, videoWarning: "网络波动，正在优先保障语音交流。"}));

const {membershipView}=require("../../miniprogram/utils/membership.js");
const vipUser={...user,membership:{level:"VIP",active:true,expires_at:"2027-03-25T12:00:00Z"}};
const freeUser={...user,membership:{level:"FREE",active:false,expires_at:null}};
for(const fixture of scenarios){if(fixture.page==="profile" && fixture.data.user)Object.assign(fixture.data,membershipView(fixture.data.user));}
for(const [label,member] of [["vip",vipUser],["free",freeUser]]){
 scenarios.push(scenario("home-member-"+label,"home",{loggedIn:true,nickname:member.nickname,initial:"认",avatarUrl:"/assets/brand/tiantian-ai-interview.png",...membershipView(member),recent:[],loading:false}));
 scenarios.push(scenario("profile-member-"+label,"profile",{loggedIn:true,user:member,initial:"认",avatarUrl:"/assets/brand/tiantian-ai-interview.png",...membershipView(member),balances:[]}));
 scenarios.push(scenario("conversation-member-"+label,"conversation",{loading:false,phase:"speaking",phaseLabel:"正在聆听您的回答",interview,question,caption:"我负责这个项目的接口设计与性能优化。",initial:"认",avatarUrl:"/assets/brand/tiantian-ai-interview.png",...membershipView(member)}));
}
