# 批阅台 · Grading Workbench

在英语作文原卷上标出要改的词。AI 给出转写、改词和可选评分，教师决定哪些落在纸上。复核后可带走两份 PDF，一份是带批注的扫描件，一份是能套印回原纸的透明红笔层。

[打开批阅台](https://grading.framist.top/)

## 新手视频

两支短片使用同一份已脱敏实卷，演示从导入到下载带批注 PDF 的流程。

- [手机版 · 1 分 17 秒](https://framist-bucket-openread.oss-cn-shanghai.aliyuncs.com/grading-workbench/tutorials/real-paper-v1/mobile.mp4) · 从拍照、裁边开始。
- [电脑版 · 1 分 02 秒](https://framist-bucket-openread.oss-cn-shanghai.aliyuncs.com/grading-workbench/tutorials/real-paper-v1/desktop.mp4) · 从导入扫描 PDF 开始。

在批阅台打开「网站设置」，可在简介中点「新手视频」切换版本。手机上从底部「批次」打开网站设置。

[![早期实卷案例的手写续写原稿上标有红笔改词，右侧列出已采用的批注及修改理由。](docs/images/workbench-review.webp)](docs/images/workbench-review.webp)

*图中已将手写的 gril 改为 girl，并用叉号标出多余的 choose。教师可在右侧逐条核对。*

## 把一份卷批完

1. **选卷。** 第一次可以打开「合成演示批次」，五页续写练习都可免 Key 体验。「上传新批次」支持选择未加密 PDF，也可选「拍照扫描」连续拍卷或从相册选图。拍摄或选图后，由 Scanic 的 DocCornerNet 模型在本机定位纸张四角，可拖动微调后预览。默认自动校正光照，每页都能切回原色。收下页面后可点缩略图旋转、删除或调整页序，再导入本机。每批支持 1–120 页，最大 140 MB。桌面左侧选批次与页码。拖动两侧栏朝向卷面的边缘可调宽，双击恢复默认，也可聚焦分隔线后用方向键调宽、Enter 恢复。手机用底部导航切换卷面和复核。
2. **定任务。** 在「任务与模板」核对题干、批阅重点与评分细则，同批各页共用这份模板。内置样卷有固定草案，也可用已预览的整页或教师提供的资料让 AI 起草。只想批改文字，可在这里关闭评分。
3. **按页批阅。** 演示卷可在「处理本页」中点「载入样例建议」。要重新生成，在「网站设置」连接自己的 OpenAI 项目 Key，点「开始 AI 批阅」，点选或拖选页码，再点「批阅 N 页」。发送前建议预览所选页面，核对页序和方向，并按需遮挡姓名、编号。已设置的遮挡会应用到发送图。
4. **核对并导出。** 点「查看本页建议」，对照原词、转写、批注和分项得分，取消不合适的建议，再点「采用所选项」。页边阴影或字迹过浅等提示可在同页展开「扫描质量」查看。「采用所有页建议」会沿用各页的勾选和编辑，跳过已有教师决定的页。在教师复核栏可改分、编辑批注。默认「选择」工具支持按住鼠标左键拖动卷面，按住批注或分数可单独移动它。每页点「确认本页」，全批完成后从「导出批次」下载。

<details>
<summary>看懂卷面的红笔，或把红笔印回纸上</summary>

下划线标替换，插入号标缺词，叉号标记应删除的文字，虚线是可选润色，波浪线标出学生写得好的词句。AI 会给出推荐理由，教师可逐条采用，也可直接在卷面上画波浪线。在卷面上按 Ctrl+Z（macOS 为 ⌘Z）可逐步撤销当前页的批注编辑。卷上的英文改词和分数使用随应用提供的手写字体，两种 PDF 也用同一套字形。中文手批按需载入随应用提供的楷体，超出字库的字用设备可用的中文字体显示。

在「网站设置」可调整全局改词字号，默认 8–18 磅。新批阅和后续的整页复核共用启动时的设置，已保存的批注保留原字号。改词默认使用 AI 排版，由模型提议原词所在行的就近位置、上方、下方或同一行页边，同时给出字号。页面按提案的字框中心绘制，即使那里已有笔迹。在「网站设置 → 改词排版」可切换为前端排版，下轮批阅将优先就近寻找留白，行内可轻微覆盖笔迹，密到难读时再用页边。原词无法定位或位置触及隐私遮挡时，可在复核栏查看建议。分数选定落点后才会出现在 PDF 上。

用「总评」在卷面点选位置或拖出文字框，可写一段整页评语。AI 批阅也会在合适的留白处建议总评，可单独采用、编辑或移动。总评随批注一起导出。

采用建议后，按「选择」再拖动红色改词，原词上的符号会留在原处。也可单独拖动下划线、虚线、插入号、删除号，或移动手工批注和卷面分数。用键盘时，按 Tab 聚焦目标，方向键微调，按住 Shift 可加大步幅。模型批阅记录保留最初的提案，教师放置的位置随本页保存，并用于导出。

带批注扫描件按显示方向以 192 dpi 合成。透明红笔层保留可见页尺寸和原页序。实体套印选「实际大小（100%）」。可下载校准页，先用同纸型废纸核对缩放、偏移与进纸方向。照片、裁过边的卷面和混合纸型尤其需要对照原件。

</details>

## 模型设置与费用

「网站设置」可切换中文或 English，并保存模型、推理强度、服务速度和默认并行页数。题干、学生原文和已有模型意见保留原文。

- **站点额度。** 在接有批阅服务的站点，第一次用 AI 时可输入管理员发放的卡密。网站设置显示美元可用余额和正在处理的预留金额。起草、初评和每轮复核分别预留并按回执结算。无法核实用量时退回预留，该笔可能产生的费用由站点承担。教师也可切换到个人 Key，由自己的 OpenAI 项目计费。手工批阅、离线演示和导出均可直接使用。
- **整页批注复核。** 「AI 批注复核轮数」默认 1，可选 0–3。在线批阅生成批注后，每轮把当前批注画回整页，再盖上本页的隐私遮挡并发给模型。模型可对齐符号、调整 AI 排版的改词位置或字号、移除重复建议。无修改时提前结束；设为 0 或本页没有批注时跳过复核。每次复核单独计费，可在模型批阅记录中查看回执。复核中途出错时保留最近一次有效建议供教师决定。
- **模型。** 默认使用 GPT-6.2 Sol（`gpt-6.2-sol`），也可填写自己的 OpenAI 模型 ID。「测试连接」只查询模型是否可见。Sol 提供五档推理强度 `low`、`medium`、`high`、`xhigh`、`max`，以及标准（Standard）、快速（Fast）、超快（Ultrafast）三档服务速度。默认是 `medium` 和标准。模板起草和在线批阅共用这些设置，服务层可用性取决于项目权限。
- **队列。** 默认一次处理 1 页，最多同时 8 页，可在运行中调整。调低并行数后，已发送的页继续完成。输入计数以 API 提供的数据为准。接收时显示的输出量与速率按已到达的可见文本估算，最终以回执为准。
- **费用。** 在「模型批阅记录」或「模板起草记录」打开一轮，可看返回的模型、服务层和 token 用量。工作台按回执中的实际服务层和适用费率，估算 GPT-6.2 Sol 的美元费用。缺少用量或已知费率会显示「未能估算」，停止队列后已发送的页仍可能计费。[OpenAI 费率](https://developers.openai.com/api/docs/pricing)

<details>
<summary>本机数据、API 发送范围与示例来源</summary>

原始文件、教师决定和模型记录保存在此浏览器、此站点的 IndexedDB 中。刷新可继续工作，同一份上传文件可按内容恢复。重置内置批次或删除自建批次会清除对应的本机工作副本。清除站点数据会清除全部本机记录。个人项目 Key 默认保存在当前浏览器。取消「在此浏览器记住 Key」并保存后，只在当前标签页使用；「断开并清除 Key」会移除本机保存的 Key。

预览、选页和刷新都在本机进行。教师主动发送后，个人 Key 模式由浏览器直连 OpenAI，站点额度模式由同源服务将材料转交 OpenAI 计数并起草或批阅。生成请求使用 `store: false`，两种模式均不会自动重试。整页遮挡作用于发送副本，包括复核时发出的批注图。站点服务只保留核账用的编号、用量和金额。模型回包和教师采用的内容分开记录。[OpenAI 数据控制](https://platform.openai.com/docs/guides/your-data)

五页合成演示由项目脚本生成，题文、作答和笔迹均为虚构。另有一张此前公开、已遮盖身份的早期原稿照片，保留 3∶4 比例，原纸尺寸、原始满分与细则待核。[合成样卷生成脚本](scripts/demo.py) · [打开早期案例](https://framist.github.io/grading-workbench/?batch=early)

</details>

## 本地开发

使用 Node.js 22.18 或以上版本，CI 使用 Node 24。前端采用 React、严格 TypeScript、Vite、PDF.js 和 pdf-lib。开发与回归测试均可免 Key 运行。

```sh
npm ci
npm run dev
```

「新手视频」默认使用已发布的 OSS 地址。构建时可用 `VITE_GRADING_TUTORIAL_BASE_URL` 指定另一个公开 HTTPS 目录，目录下提供 `mobile.mp4` 和 `desktop.mp4`。播放器按屏幕宽度默认选中对应版本。

### 站点额度服务

使用 Rust 1.92 或以上版本及对应平台的 C 编译器。服务只监听环回地址，默认使用 `.grading-data/credits.sqlite3`。管理员可以从同一可执行文件发卡、查看余额和流水、停用卡密。发卡命令的第二列是只显示一次的卡密。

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
