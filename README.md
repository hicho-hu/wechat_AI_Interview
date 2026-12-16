# AI 面试官 · 微信小程序

根据《AI模拟面试小程序_产品方案与商业分析》实现的原生微信小程序，接入已有 FastAPI 后端。采用 WXML、WXSS 和 JavaScript，运行代码无第三方依赖，不需要构建 npm 包。

## 本机打开

1. 在微信开发者工具中导入本目录，项目配置已指向 `miniprogram/`。[project.config.json](project.config.json) 已保留你配置的真实 AppID。
2. 当前开发地址为 `http://192.168.0.190:8000`，电脑本机也可访问 <http://localhost:8000/docs>。当前后端已应用本项目需要的直传接口，并监听 `0.0.0.0:8000` 供局域网调试。
3. 编译后进入「我的 → 登录」，勾选阅读授权。新微信身份需要先微信授权，再用短信验证码完成手机号注册；已有Web手机号账号关联原UID，面试与权益互通。开发版仍提供独立的开发体验入口。当前微信凭证已保存到后端本地环境配置并重启加载；微信登录需由小程序获取新的有效 `wx.login` code。开发体验账号独立保存，设备标识保存在本机。
4. 在首页选择练习 → 输入岗位和 JD → 设置模式、时长与简历 → 准备面试 → 点击开始 → 作答并提交 → 查看复盘。准备阶段取消会释放预占次数，正式开始时使用次数。

本机服务的启动方式：

```bash
cd /Users/huichao/PycharmProjects/AI_Interview
.venv/bin/python -m scripts.start_local
```

## 已实现

| 页面 / 能力 | 行为 |
| --- | --- |
| 练习首页 | 最近练习、真实权益次数、文字/语音/视频入口 |
| 岗位准备 | 三级职能选择、岗位搜索、最多 3 岗位合选、JD 自动聚合与编辑、我的岗位复用、JD 异步解析及面试偏好 |
| 简历库 | 从微信会话选择 PDF/DOCX、私有直传、解析、预览、去重、重试和删除 |
| 文字面试 | 逐轮提问、动态追问、回答草稿、幂等提交 |
| 语音面试 | TTS 问题播报、麦克风授权、录音、试听、上传、ASR 与后续追问 |
| 视频面试 | 前置摄像头预览、分题录像、预览、上传、转写；支持切换文字作答 |
| 中断恢复 | 暂停/继续、后台状态轮询、任务重试、草稿恢复、离开页面尝试暂停 |
| 面试复盘 | 六维能力、逐题证据、回答回放、优缺点、参考思路、训练建议与练习题 |
| 训练趋势 | 相同已保存岗位、配置、模型和评分标准的最近训练分数；排除模拟评分 |
| 练习记录 | 分页、状态筛选、恢复练习、查看报告、删除面试及媒体 |
| 权益与订单 | 服务端商品和余额、开发模拟购买/支付/退款、真实订单记录 |
| 设置与隐私 | 昵称、权限入口、授权撤销、反馈、个人数据索引、异步删除申请、退出登录 |

主界面采用浅色鼠尾草绿与暖灰配色，包含本地图标、自定义底栏及加载、空态和失败重试状态。

## 服务地址与真机

公开服务地址配置在 [miniprogram/config/server.js](miniprogram/config/server.js)。开发版也可在登录页「开发连接设置」修改，切换后清理本地会话与回答草稿。

手机中的 `localhost` 指向手机，不能访问电脑后端。当前电脑的 Wi-Fi 地址为 `192.168.0.190`，已写入开发配置，后端已监听所有本机网卡。手机和电脑连接同一 Wi-Fi 后，可先在手机浏览器打开 `http://192.168.0.190:8000/health/ready`，应返回 `{"status":"ready"}`。如果电脑换了网络或 IP，请同步修改开发地址。

如果手机中曾手动保存过 `localhost`，请在登录页「开发连接设置」改为上述局域网地址；手动保存的地址优先于文件默认值。真机请求 loopback 地址时会给出明确提示。

开发 HTTP 地址用于开发者工具和真机调试，需使用相应开发调试的域名校验设置。若出现 `url not in domain list`，检查开发者工具本地设置中的合法域名校验选项；体验版和正式版仍需 HTTPS 合法域名。

通过后端默认启动脚本重新创建 API 后，如它恢复为仅本机监听，可在本项目目录运行以下命令切换为局域网监听（先确认后端已启动）：

```bash
python3 scripts/reload-backend.py --host 0.0.0.0
```

如果整个页面白屏，先查看 Console 中的 JavaScript 启动错误，不能直接归因于网络。小程序模块引用使用明确文件路径，例如 `require("./config/index.js")`；不会像 Node.js 那样自动把目录解析到 `index.js`。项目检查已加入此规则。

正式体验版和发布版必须分别填写 `trial`、`release` 的 HTTPS 地址。客户端在这两种环境禁用开发登录、模拟购买和 HTTP 后端地址；本地调试地址不会覆盖正式地址。后端密钥只保留在后端，禁止写入小程序代码。

微信后台还需填写 request/downloadFile 对应的 API 和对象存储域名、隐私保护指引及麦克风/摄像头用途。签名 PUT 使用 `wx.request` 发送原始二进制，不使用会添加 multipart 边界的 `wx.uploadFile`。正式域名和权限配置以 [微信官方示例与文档入口](https://github.com/wechat-miniprogram/miniprogram-demo) 为准。

## 简历选择与录制权限排查

先将 PDF 或 DOCX 简历发送到微信聊天（例如文件传输助手），再在简历库点击上传。`wx.chooseMessageFile` 从聊天文件中选择，不会直接打开电脑目录；单份简历最大 10MB。取消选择不会报错，打开选择器及上传期间会拦截重复点击。

开发版会在页面错误卡片与 Console 的 `[微信能力调用失败]` 中保留失败 API、`errMsg`、`errno` / `errCode`，列表刷新不会覆盖这类错误。文件选择发生在上传请求之前，所以这一阶段的失败应先根据微信返回信息排查。

| 页面提示 / 微信原始错误 | 处理方式 |
| --- | --- |
| `api scope is not declared in the privacy agreement` | 在微信公众平台的小程序设置中更新「用户隐私保护指引」，按实际功能声明聊天文件选择、麦克风录音、摄像头录像及对应用途。更新生效后重新编译、重新进入真机调试。查看指引本身不会补齐开发者声明。 |
| `privacy permission is not authorized` | 点击「重新授权微信隐私」，同意微信提供的隐私指引后再选择文件或录制。 |
| 小程序的麦克风 / 摄像头权限已被关闭 | 点击「打开小程序权限设置」，开启对应权限，返回后重新点击开始或录制。语音只申请麦克风，视频申请麦克风和摄像头。 |
| 手机系统已关闭微信权限 | 点击「打开手机系统权限设置」，允许微信使用对应设备。系统权限和小程序权限分别检查。 |
| 当前微信环境暂不支持 | 使用手机微信或更新微信后重试；开发者工具的文件、录音、摄像头能力需结合真机验证。 |

微信平台的隐私声明不由后端 AppSecret 配置代替，也不应通过关闭隐私检查来绕过。`app.json` 不添加无效的 `permission.scope.record` / `permission.scope.camera` 或把文件、录音 API 填入 `requiredPrivateInfos`。授权实现位于 [miniprogram/utils/permissions.js](miniprogram/utils/permissions.js)，遵循 [微信 API 官方类型与说明](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.api.d.ts) 中的隐私、授权状态与设置入口约定。

## 后端改动

后端目录：`/Users/huichao/PycharmProjects/AI_Interview`。

新增 `POST /api/v1/media/{asset_id}/direct-upload-url`，返回绑定文件路径和 Content-Type 的短时 PUT 签名。接口检查登录、归属、授权、待上传状态及过期时间，返回 `private, no-store`。OSS 上传完成后沿用原来的内容校验与 `incoming → accepted` 机制；已有 Web STS 上传协议不变。没有新增数据库字段或迁移。

改动涉及 `app/api/media.py`、`app/modules/media/service.py`、`app/infrastructure/storage/oss_storage.py` 和 `tests/test_miniprogram_upload.py`。可审阅补丁保存在 [backend/miniprogram-upload.patch](backend/miniprogram-upload.patch)，本机已应用，无需重复执行。

## 验证

使用 Node.js 22 或更新版本：

```bash
npm run check
npm test
npm run test:integration
```

`check` 检查页面文件、微信模块引用路径、组件引用、事件处理器、JSON 与 JavaScript 语法，并在本机使用微信开发者工具自带 WCC/WCSC 编译所有模板和样式。测试使用仅解析文件的模块加载方式，验证 App、所有页面和底栏注册，以及后端离线时的首屏初始化。其他系统可通过 `WECHAT_COMPILER_DIR` 指定对应编译器目录。

`test:integration` 使用合成账号、简历、JD 和回答访问当前后端，验证解析、面试、报告、模拟支付与退款，结束后申请清理测试数据。如果后端使用真实 AI/OSS，此脚本会调用这些已配置的服务。通过 `API_BASE_URL` 切换测试服务。

开发者工具开启「设置 → 安全设置 → 服务端口」后，可运行：

```bash
npm run test:devtools
```

该命令使用本机微信开发者工具的自动化协议截图和检查首页、记录、个人、登录与说明页。验收记录见 [docs/verification.md](docs/verification.md)。

整体 UI 还提供辅助浏览器布局检查：

```bash
npm run test:ui
```

该检查使用本机已有的 Playwright；换机时可用 `PLAYWRIGHT_MODULE` 指定其 `index.mjs` 路径。它根据 WXML、WXSS、组件隔离和微信 `style:v2` 默认控件样式生成合成页面，覆盖 320/375/430 像素宽度与底部安全区，共 108 个布局场景。检查按钮宽度、输入框文字区域、长文本溢出、固定操作栏留白、岗位选择面板和首页装饰遮挡，并保存辅助截图到 `artifacts/ui-after/`。它不连接真实账号，不替代微信原生模拟器或真机验收。

## 页面文案

两端页面以任务为主：标题说明当前页面，按钮直接说明操作；去掉重复口号和默认操作教学。岗位要点、评分依据及使用技巧按需展开，保留完整点评、授权用途、付款条件和删除后果。

## 职位选择与自动 JD

“准备一场面试 → 从工作职能选择岗位”与 Web 端 `src/pages/NewInterview.tsx` 的行为对齐：

- 采用同一份工作职能快照，包含 26 个一级分类、130 个二级分类及 1058 个去重岗位。支持名称、职能分类搜索和最多 3 岗位多选；首次只渲染 40 条，再按需加载。
- 确认选择后，自动填写组合岗位名称和通用 JD；多岗位职责分别保留，共性要求去重。通用模板是编辑起点，用户可继续粘贴真实招聘内容。
- 优先使用用户已保存的岗位 JD。点击“我的岗位”会直接恢复 JD 和目标级别，未修改时复用已有岗位 ID；修改后再创建和解析新的岗位。
- 更换所选岗位时，用 Web 端相同的合并规则保留手动补充、改写和删除的模板条目。草稿保留所选岗位与生成基线，重新进入后仍能继续编辑。
- 关闭选择面板不修改表单；无匹配结果时可使用自定义岗位。我的岗位请求失败时，本地职能目录和通用 JD 仍可用。

目录位于 `miniprogram/data/job-functions.js`，生成/合并规则位于 `miniprogram/features/jobs/description.js`。从 Web 源文件更新快照和规则：

```bash
npm run sync:jobs
```

同步脚本读取 `/Users/huichao/WebProjects/web_AI_interview`，可通过 `WEB_PROJECT_ROOT` 指定其他目录。TypeScript 仅用于维护时生成 JS，小程序运行不依赖它。

验证真实后端的岗位准备流程：

```bash
npm run test:setup:live
```

该脚本用合成账号运行小程序实际页面控制器，检查多岗位 JD、手动编辑、后端解析和已保存岗位复用。结束后清理合成岗位并申请删除测试账号数据，不消耗面试次数。

## 当前交付范围

核心训练闭环及上述管理功能已接入真实后端。正式支付尚未由后端提供，因此发布版显示「正式购买暂未开放」，开发版仅在服务端允许时提供明确标注的模拟购买。

招聘截图 OCR、报告 PDF 导出、完整双向实时语音打断和数字人未纳入本次实现。视频按题录制，未拼接为整场视频；当前点评主要依据转写内容。微信实际录音、录像、权限拒绝和弱网表现仍需结合真实 AppID 完成真机验收。

## 微信手机号统一账号（2026-12-15）

后端需要升级到 `q6fa829ce15`，新增微信身份、短期登录请求及验证码场景隔离。新微信身份验证手机号前不会创建用户、发注册权益或保存可用会话；已有手机号关联原账号，新手机号完成注册后仅发一次注册权益。Web端可用同手机号验证码登录，密码可在Web端通过验证码设置。

小程序、后端需发布匹配版本。沿用后端 `WECHAT_APP_ID / WECHAT_APP_SECRET` 及现有 `SMS_*` 配置，前端不存储AppSecret；协议、隐私政策、AI说明和版权统一注明杭州超创慧果智能科技有限公司，正文不显示版本号或更新时间。法律入口在登录页、首页、个人中心和设置中提供；隐私反馈可以免登录提交。

具体接口和主网迁移步骤见后端仓库 `docs/wechat-phone-accounts.md`、`docs/releases/20261215/README.md`，新增SQL为 `docs/sql/update_20261215_wechat_accounts_mysql.sql`。正式发布前填写本项目 `server.js` 中的HTTPS API地址并配置微信平台域名与隐私指引。
