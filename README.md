# 批阅台 · Grading Workbench

在原卷上批阅英语作文，也可以试批一页一题的多学科作业。AI 给出转写、批注和可选评分，教师决定哪些落在纸上。复核后可带走两份 PDF，一份是带批注的扫描件，一份是能套印回原纸的透明红笔层。

[打开批阅台](https://grading.framist.top/) · [产品介绍](https://grading.framist.top/intro/) · [上手指南](https://grading.framist.top/guide/)

从[欢迎页](https://grading.framist.top/welcome/)向下滚动，可以在同一段手写作文上切换「原卷」「带批注」和「仅红笔」，看看哪些内容会印回学生的作业纸。点右上角「新手帮助」可直接查看四步上手指南。

[![欢迎页，可导入 PDF、拍照或免费试批手写作文](docs/images/workbench-start.webp)](docs/images/workbench-start.webp)

## 手机和电脑都能批阅

两支短片用脱敏实卷演示批阅流程。AI 批阅结果为模拟示例，视频配有音乐和笔触音效，无人声旁白。

- [手机版 · 45 秒](https://framist-bucket-openread.oss-cn-shanghai.aliyuncs.com/grading-workbench/tutorials/real-paper-v2/mobile.mp4?v=3) · 拍下作业，核对纸张四角和光照校正效果，写下卷面总评和私人备注。
- [电脑版 · 1 分 20 秒](https://framist-bucket-openread.oss-cn-shanghai.aliyuncs.com/grading-workbench/tutorials/real-paper-v2/desktop.mp4?v=3) · 导入 PDF，对照原句核对建议和评分，调整红笔位置后导出。

在[上手指南](https://grading.framist.top/guide/)的四个步骤下方可以看到两支演示。工作台里也可以从「设置 → 帮助与关于 → 操作演示」打开。手机上先点底部「作业」进入设置。

## 第一次试批

在欢迎页点「免费试批」查看[两页手写作文](https://grading.framist.top/try/)。下方的[试批样卷](https://grading.framist.top/sample/)打开[高中五科综合练习](public/demo/mixed.pdf)，依次是椭圆与直线、小说阅读、滑块与组合轨道、晚清新式教育、城镇化与流域水文。核对题目和评分标准后，点「确认批阅要求」和「载入样例建议」。两种体验都无需登录或付费，载入时不会把卷面发给模型。

五科练习每页一道大题，三问各 4 分。展开得分依据可以查看每问的步骤和扣分理由。可先看数学第（3）问的系数错误，再看地理第（3）问为什么不能直接相加两个洪峰。样例建议已按卷面校准，分数仅供练习。已保存在本机的旧版「河岸调查」和英语续写仍可继续批阅。

在工作台左上角点「批阅台」下的「欢迎页」即可返回。手机上先点底部「作业」。回到欢迎页后点「继续批阅」，就能接着批上次那一页。要选择其他本机作业，展开欢迎页下方的「我的作业」。

手写作文的建议由 OpenAI 提前生成，已对照原稿校准批注位置。原卷没有附评分细则，示例采用练习用的 25 分制。你可以查看转写和分项理由，选择采用、修改或退回建议。

[![左侧查看进度，中间对照手写作文和红笔预览，右侧选择要采用的建议](docs/images/workbench-review.webp)](docs/images/workbench-review.webp)

## 批完全班作业

1. **导入。** 选「导入作业」打开未加密的 PDF，或用「拍照批阅」连续拍摄、从相册选图。每份作业限 1–120 页，最大 140 MB。打开过的作业会从上次的页码继续，左侧「我的作业」可以切换或收起。
2. **确认要求。** 在「题目与批阅要求」填写题目、批阅重点和评分标准。只写批注就关闭评分。需要起草时，点「让 AI 帮我填写」，选择参考页或补充教师资料，检查发送内容后再起草。核对草案后确认，同一份作业的各页共用这些要求。
3. **选批阅方式。** 选「我自己批」可直接动笔。选「请 AI 先批」可点选页码，也可用鼠标拖选。先查看将发送的页面，按需遮挡姓名和编号，核对费用来源与范围，再点「批阅 N 页」。仅选页和预览不会发图。
4. **对照原卷。** 点一条建议定位到原文，用旁边的勾选框决定是否采用。评分依据、学生作答文字和扫描质量可展开核对。「采用所选建议」后可以改分、移动红笔、改字或补写总评。也可以退回建议。「批量采用所选建议」沿用各页的勾选和编辑，跳过已处理的页。
5. **逐页确认。** 点「确认并批下一页」，保存后会跳过已确认页，到末尾时回到前面遗漏的页。要留在原页可选「仅确认本页」。采用建议后仍需确认，改动已确认的内容也需要重新确认。
6. **导出作业。** 点「保存带批注的试卷」下的「下载 PDF」保存原卷和红笔。要把红笔印回原卷，选「仅导出红笔」。有遗漏时，按导出窗口里的页码返回核对。

### 同一份作业里有不同科目

自行导入多页作业后，在「题目原文」为空时点「按每页题目批阅」，再补充允许的题目范围和批阅重点。需要评分时可以填入每页满分，点「使用跨学科细则」后调整各分项。只选评分细则不会改变题目范围。全班做同一道题时，照常填写统一题干即可。

目前每页独立批阅，每页的题干、图表和作答要完整可见。各页满分或评分规则不同，建议分批导入。一页多题还不能逐题确认，跨页作答也不会自动合并。

### 在手机上批阅

底部「作业、页码、卷面、批阅」用来切换视图。拍照后在本机识别纸张四角，拖动角点可调整裁边。光照校正默认开启，可逐页切回原色。用「收下并拍下一页」连续拍摄。点缩略图可旋转、删除或调整顺序，再一起导入。核对时可展开底部建议栏，点建议即可回到对应卷面。

[查看手机端核对建议的截图](docs/images/workbench-mobile.webp)

### 在电脑上批阅

卷面下方一行列出所有可用的批注工具。红色图标和右侧建议、已采用批注中的符号一一对应。空间较窄时只显示图标，鼠标悬停或用 Tab 键选中即可查看工具名称。

原卷和两侧栏可以分别滚动。拖动两侧分隔线调宽，双击恢复默认。键盘聚焦分隔线后用方向键调整，Enter 恢复。聚焦卷面时，左右方向键翻页，方括号键缩放，Esc 回到「选择」。按住空白处拖动卷面，按住红笔可移动单条批注。

<details>
<summary>看懂卷面的红笔，或把红笔印回纸上</summary>

下划线标替换，插入号标缺词，叉号标记应删除的文字，虚线是可选润色，波浪线标出学生写得好的词句。AI 会给出推荐理由，教师可逐条采用，也可直接在卷面上画波浪线。在卷面上按 Ctrl+Z（macOS 为 ⌘Z）可逐步撤销当前页的批注编辑。卷上的英文改词和分数使用随应用提供的手写字体，两种 PDF 也用同一套字形。中文手批按需载入随应用提供的楷体，超出字库的字用设备可用的中文字体显示。

在「设置 → 常用设置」可调整改词字号，默认 8–18 磅。两条滑轨均为 6–36 磅，每格 1 磅。最小字号与最大字号可以相同，不能交叉。新批阅和后续的整页复核共用启动时的设置，已保存的批注保留原字号。改词默认使用 AI 排版，由模型提议原词所在行的就近位置、上方、下方或同一行页边，同时给出字号。页面按提案的字框中心绘制，即使那里已有笔迹。在「设置 → 改词排版」可切换为前端排版，下轮批阅将优先就近寻找留白，行内可轻微覆盖笔迹，密到难读时再用页边。原词无法定位或位置触及隐私遮挡时，可在批阅栏查看建议。要在 PDF 上显示得分，请用「标分」在卷面点选位置，或采用建议的标分位置。

用「总评」在卷面点选位置或拖出文字框，可写一段整页评语。AI 批阅也会在合适的留白处建议总评，可单独采用、编辑或移动。总评随批注一起导出。

采用建议后，按「选择」再拖动红色改词，原词上的符号会留在原处。也可单独拖动下划线、虚线、插入号、删除号，或移动手工批注和卷面分数。用键盘时，按 Tab 聚焦目标，方向键微调，按住 Shift 可加大步幅。模型批阅记录保留最初的提案，教师放置的位置随本页保存，并用于导出。

带批注扫描件按显示方向以 192 dpi 合成。透明红笔层保留可见页尺寸和原页序。实体套印选「实际大小（100%）」。可下载校准页，先用同纸型废纸核对缩放、偏移与进纸方向。照片、裁过边的卷面和混合纸型尤其需要对照原件。

</details>

## 设置与费用

在「设置 → 常用设置 → 页面配色」里点选色样，桌面和侧栏会立即换色。默认是松烟青，也可以选月白蓝、麦穗金、海棠粉或藤萝紫。浏览器会在本机记住选择。切换配色不影响学生原卷、红笔颜色和导出的 PDF。

![五种页面配色，当前选中松烟青](docs/images/workbench-themes.png)

「常用设置」里还可切换中文或 English，调整同时批阅的页数、改词排版、字号和复核轮数。「AI 与费用」里可选择费用来源，展开「高级设置」可调整模型、推理强度和服务速度。题干、学生原文和已有模型意见保留原文。

- **站点额度。** 可直接打开管理员发来的卡密链接，或用手机相机扫发卡二维码打开网页。也可以在「设置 → AI 与费用 → 站点额度」输入卡密、粘贴链接、点「扫码」或选择二维码图片。图片只在本机识别，识别成功后自动登录。已有卡密会话或正在用个人 Api Key 时，打开链接会先询问是否切换。导入成功后显示美元可用余额和全屏礼花，系统开启「减少动态效果」时只显示余额提示。刷新页面恢复会话，不会重复庆祝。
- **费用结算。** 设置显示可用余额和正在处理的预留金额。起草、初评和每轮复核分别预留并按回执结算。无法核实用量时退回预留，该笔可能产生的费用由站点承担。教师也可切换到 Api Key，由自己的 OpenAI 项目计费。手工批阅、离线演示和导出均可直接使用。
- **整页批注复核。** 「AI 批注复核轮数」默认 1，可选 0–3。在线批阅生成批注后，每轮把当前批注画回整页，再盖上本页的隐私遮挡并发给模型。模型可对齐符号、调整 AI 排版的改词位置或字号、移除重复建议。无修改时提前结束；设为 0 或本页没有批注时跳过复核。每次复核单独计费，可在模型批阅记录中查看回执。复核中途出错时保留最近一次有效建议供教师决定。
- **模型。** 默认使用 GPT-6.2 Sol（`gpt-6.2-sol`），也可填写自己的 OpenAI 模型 ID。「测试连接」只查询模型是否可见。Sol 提供五档推理强度 `low`、`medium`、`high`、`xhigh`、`max`，以及标准（Standard）、快速（Fast）、超快（Ultrafast）三档服务速度。默认是 `medium` 和标准。模板起草和在线批阅共用这些设置，服务层可用性取决于项目权限。
- **队列。** 默认一次处理 1 页，最多同时 8 页，可在运行中调整。调低并行数后，已发送的页继续完成。输入计数以 API 提供的数据为准。展开「用量明细」看到的输出量与速率按已到达的可见文本估算，最终以回执为准。
- **费用。** 在「模型批阅记录」或「模板起草记录」打开一轮，可看返回的模型、服务层和 token 用量。工作台按回执中的实际服务层和适用费率，估算 GPT-6.2 Sol 的美元费用。缺少用量或已知费率会显示「未能估算」，停止队列后已发送的页仍可能计费。[OpenAI 费率](https://developers.openai.com/api/docs/pricing)

<details>
<summary>本机数据、API 发送范围与示例来源</summary>

原始文件、教师决定和模型记录保存在此浏览器、此站点的 IndexedDB 中。刷新可继续工作，同一份上传文件可按内容恢复。重置样卷或删除导入的作业会清除对应的本机工作副本。清除站点数据会清除全部本机记录。Api Key 默认保存在当前浏览器。取消「在此浏览器记住 Api Key」并保存后，只在当前标签页使用；「断开并清除 Api Key」会移除本机保存的 Api Key。

预览、选页和刷新都在本机进行。教师主动发送后，Api Key 模式由浏览器直连 OpenAI，站点额度模式由同源服务将材料转交 OpenAI 计数并起草或批阅。生成请求使用 `store: false`，两种模式均不会自动重试。整页遮挡作用于发送副本，包括复核时发出的批注图。站点服务只保留核账用的编号、用量和金额。模型回包和教师采用的内容分开记录。[OpenAI 数据控制](https://platform.openai.com/docs/guides/your-data)

五科样卷为原创模拟题，历史材料注明了出处，地理数据和学生作答均为模拟。两页手写作文已校正透视和光照，原纸尺寸未知。在「拍照批阅」中可选「样例 1 · 阴影」或「样例 2 · 斜拍」体验校正。通过拍照流程导入的页面会另存为自己的作业。 [五科样卷生成脚本](scripts/mixed.py) · [试批手写作文](https://framist.github.io/grading-workbench/?batch=early)

</details>

## 本地开发

使用 Node.js 22.18 或以上版本，CI 使用 Node 24。前端采用 React、严格 TypeScript、Vite、PDF.js 和 pdf-lib。本地开发和回归测试无需填写 Api Key。

```sh
npm ci
npm run dev
```

本地开发时可直接打开 `/welcome/`、`/intro/`、`/guide/`、`/try/` 和 `/sample/`。根地址 `/` 保持自动恢复。各入口共用 React 应用，构建时生成对应目录的 `index.html`，可部署在域名根目录或 GitHub Pages 项目目录。更新手写样卷或批注排版后，运行 `node scripts/render-paper-showcase.mjs` 重新生成介绍区的原稿和透明红笔素材，核对图注和改词落点。

操作演示默认使用 OSS 上的成片和封面。播放器进入视口时加载封面，点播放才加载视频。播放另一支或滚出视口时自动暂停。设置里的播放器按屏幕宽度预选版本。构建时可用 `VITE_GRADING_TUTORIAL_BASE_URL` 指定另一个公开 HTTPS 目录，只需提供 `mobile.mp4` 和 `desktop.mp4`。自定义目录不使用默认封面。

### 站点额度服务

使用 Rust 1.92 或以上版本及对应平台的 C 编译器。服务只监听环回地址，默认使用 `.grading-data/credits.sqlite3`。管理员通过同一可执行文件发卡、命名、调额、查账和停卡。发卡命令的第二列是只显示一次的卡密。

```sh
cargo build --locked --manifest-path server/Cargo.toml
cargo run --locked --manifest-path server/Cargo.toml -- cards issue --count 1 --usd 1
cargo run --locked --manifest-path server/Cargo.toml -- cards show <卡号>
cargo run --locked --manifest-path server/Cargo.toml -- cards history <卡号>
cargo run --locked --manifest-path server/Cargo.toml -- cards disable <卡号>
```

本地接入时设置 `GRADING_API_TARGET=http://127.0.0.1:8787`，Vite 将同源 `/api` 转发给 Rust 服务。服务的 `--origin` 应与浏览器使用的完整来源一致，默认是 `http://127.0.0.1:5173`。使用模拟上游时给 `serve` 传入 `--mock-upstream http://127.0.0.1:<端口>`。真实上游使用服务进程环境内的 `OPENAI_API_KEY`。

自动验收会各自启动临时数据库、Rust 服务和模拟上游。构建 Rust 和前端后，将 `GRADING_SERVER_BIN` 设为已构建的可执行文件路径，再运行以下命令。

```sh
cargo test --locked --manifest-path server/Cargo.toml
npm run build
node scripts/managed-api-check.mjs
node scripts/managed-browser.mjs
```

### 生产站点与卡密管理

正式站点在 HTTPS 虚拟主机中包含 [Nginx 同源接口配置](server/deploy/nginx-api.conf)，将 `/api/` 转发到本机 `127.0.0.1:8787`，并逐段转发批阅事件。使用 [systemd 服务配置](server/deploy/grading-workbench.service)，以系统用户 `grading-workbench` 运行 `/opt/grading-workbench/current/grading-server`。服务进程从仅 root 可读的 `/etc/grading-workbench/api.env` 读取 `OPENAI_API_KEY`。卡密、会话和余额存放于 `/var/lib/grading-workbench/credits.sqlite3`，应用发布通过更新二进制和网页的版本链接完成。

SSH 登录 ECS 后，运行以下命令可生成 10 张面值各 5 美元的卡密。每行第一列是卡号，第二列是只输出一次的卡密。将第二列交给教师，第一列用于查账或停卡。

```sh
sudo -u grading-workbench -- /opt/grading-workbench/current/grading-server \
  --db /var/lib/grading-workbench/credits.sqlite3 cards issue --count 10 --usd 5
```

用同样的命令前缀运行 `cards show 卡号` 查询余额，`cards history 卡号` 查询流水，或 `cards disable 卡号` 停用卡密。

#### 具名发卡与二维码

以下命令为一位教师发放 10 美元，输出卡号、卡密和登录链接，在指定的私有目录中生成以卡号命名的 PNG。可单独使用 `--link` 或 `--qr-dir`。省略这两项时仍输出原来的两列。批量签发时 `--name` 为整批共用的管理名称，之后可按卡号逐一改名。

```sh
sudo -u grading-workbench -- /opt/grading-workbench/current/grading-server \
  --db /var/lib/grading-workbench/credits.sqlite3 cards issue \
  --name "张老师" --usd 10 --link --qr-dir /var/lib/grading-workbench/private-qr
```

**链接和二维码与卡密具有相同权限。** 只私发给持卡人，不要上传到公共目录或第三方制码网站。卡名和调额原因只供管理员使用，请勿在其中写入卡密。数据库仅保存卡密哈希。二维码写入失败时先保留终端已输出的卡密并核对列表，重复发卡会额外创建额度。

发卡链接默认使用 `https://grading.framist.top/#card=GW-…`，已有卡密也可填入这一格式。本地测试发卡加 `--origin http://127.0.0.1:5173`。页面读取后立即从地址栏移除卡密，通过同源 `POST /api/session` 登录。兼容网页 GET 参数 `/?card=GW-…`，但首次请求可能被代理或服务器日志记录。分发时请用默认的 `#card=` 格式，卡密不会随页面 GET 请求发出。静态 GitHub Pages 不提供站点额度服务。

已有原始卡密时，可用 `cards share` 为原卡生成链接和二维码。它从标准输入读取一张有效卡密，不创建新卡或会话，也不会覆盖同名 PNG。以下示例在 Bash 里隐藏输入，避免卡密出现在命令行参数或历史记录中。

```bash
read -rs -p '请输入原卡密并回车 ' code
printf '%s\n' "$code" | sudo -u grading-workbench -- /opt/grading-workbench/current/grading-server \
  --db /var/lib/grading-workbench/credits.sqlite3 cards share \
  --qr-dir /var/lib/grading-workbench/reissued-qr
unset code
```

#### 管理已有卡密

下表省略相同的可执行文件和 `--db` 前缀。请使用卡号操作，名称可以重复。

| 命令 | 用途 |
| --- | --- |
| `cards list` | 列出卡号、名称、总额度、已消费、预留、可用余额和状态。加 `--json` 可读取结构化结果 |
| `cards rename 卡号 "张老师 · 高三"` | 新增或修改管理名称 |
| `cards topup 卡号 --usd 5 --reason "续费"` | 在现有总额度上追加 5 美元，每次执行都会追加 |
| `cards set-limit 卡号 --usd 20 --reason "学期预算"` | 将累计总额度设为 20 美元，保留已有消费和预留 |
| `cards adjustments 卡号` | 按最新在前列出调额时间、类型、前后总额度和原因，与模型消费流水分开 |

旧库首次打开时自动增加管理表，原卡密和会话继续有效。可用余额等于总额度减去已消费和预留。总额度必须为正且不超过 100 万美元，不得低于已消费与预留之和。已停用的卡不能调额。省略 `--reason` 时记录操作类型。JSON 金额为十亿分之一美元，时间为 Unix 秒。

<details>
<summary>构建、浏览器回归与 PDF 几何验证</summary>

```sh
npm run typecheck
npm test
npm run build
npx playwright install chromium --only-shell
npm run test:browser
npm run test:geometry
```

浏览器回归从生产构建的 Pages 子路径加载工作台，以本地模拟响应检查模板、批阅、并行队列、教师复核与导出。几何测试检查旋转、偏移 CropBox、遮挡和 PDF 落点。可通过 `CHROME_PATH` 指定 Chromium，通过 `QA_DIR` 指定浏览器测试的截图、PDF 与验收记录目录。

</details>

开发分支用于审阅，`main` 通过 GitHub Actions 发布到 Pages。[项目仓库](https://github.com/framist/grading-workbench) · [开发与验收记录](DEVELOPMENT.md)
