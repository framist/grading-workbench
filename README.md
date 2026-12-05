# 批阅台 · Grading Workbench

在英语作文原卷上标出要改的词。AI 给出转写、改词和可选评分，教师决定哪些落在纸上。复核后可带走两份 PDF，一份是带批注的扫描件，一份是能套印回原纸的透明红笔层。

[打开批阅台](https://framist.github.io/grading-workbench/)　·　[看带批注的样卷](public/demo/graded-example.pdf)　·　[看同一份卷的红笔层](public/demo/red-example.pdf)

[![合成演示卷第 2 页。左侧选择页码，卷面显示红笔修订，右侧可复核分数、转写和批注。](docs/images/workbench-review.webp)](docs/images/workbench-review.webp)

*图中第 2 页的 17 分和红笔来自固定演示结果。用自己的模型重新批阅，会生成独立的一轮建议。*

## 把一份卷批完

1. **选卷。** 第一次可以打开「合成演示批次」，五页续写练习都可免 Key 体验。自己的卷用「上传新批次」打开，支持 1–120 页、最大 140 MB 的未加密 PDF。桌面左侧选批次与页码，手机用底部导航切换卷面和复核。
2. **定任务。** 在「任务与模板」核对题干、批阅重点与评分细则，同批各页共用这份模板。内置样卷有固定草案，也可用已预览的整页或教师提供的资料让 AI 起草。只想批改文字，可在这里关闭评分。
3. **按页批阅。** 先试演示卷的预设建议。要重新生成，在「网站设置」连接自己的 OpenAI 项目 Key，点选或拖选页码，逐页看过待发送的整页预览。需要时在本机遮挡姓名、编号，再点「批阅 N 页」。
4. **核对并导出。** 在「AI 助手」对照原词、转写、批注和分项得分，取消不合适的建议，再点「采用所选项」，也可选择保留人工批阅。在教师复核栏可改分、编辑批注或指定落分位置。每页点「确认本页」，全批完成后从「导出批次」下载。

<details>
<summary>看懂卷面的红笔，或把红笔印回纸上</summary>

下划线标替换，插入号标缺词，删除号划去多余文字，虚线是可选润色。改词默认由前端找空位排版。在「网站设置 → 改词排版」切到 AI 后，模型为每个改词指定纸上的位置和字号，下轮批阅起直接按坐标绘制。字框小、已有笔迹或另有红字都不会触发挪位；教师可在预览中判断是否采用。原词无法定位或位置触及隐私遮挡时，可在复核栏查看建议。分数只有选定纸面落点才会出现在 PDF 上。

带批注扫描件按显示方向以 192 dpi 合成。透明红笔层保留可见页尺寸和原页序。实体套印选「实际大小（100%）」。可下载校准页，先用同纸型废纸核对缩放、偏移与进纸方向。照片、裁过边的卷面和混合纸型尤其需要对照原件。

</details>

## 模型设置与费用

「网站设置」可切换中文或 English，并保存模型、推理强度、服务速度和默认并行页数。题干、学生原文和已有模型意见保留原文。

- **模型。** 默认使用 GPT-6.2 Sol（`gpt-6.2-sol`），也可填写自己的 OpenAI 模型 ID。「测试连接」只查询模型是否可见。Sol 提供五档推理强度 `low`、`medium`、`high`、`xhigh`、`max`，以及标准（Standard）、快速（Fast）、超快（Ultrafast）三档服务速度。默认是 `medium` 和标准。模板起草和在线批阅共用这些设置，服务层可用性取决于项目权限。
- **队列。** 默认一次处理 1 页，最多同时 8 页，可在运行中调整。调低并行数后，已发送的页继续完成。输入计数以 API 提供的数据为准。接收时显示的输出量与速率按已到达的可见文本估算，最终以回执为准。
- **费用。** 在「模型批阅记录」或「模板起草记录」打开一轮，可看返回的模型、服务层和 token 用量。工作台按回执中的实际服务层和适用费率，估算 GPT-6.2 Sol 的美元费用。缺少用量或已知费率会显示「未能估算」，停止队列后已发送的页仍可能计费。[OpenAI 费率](https://developers.openai.com/api/docs/pricing)

<details>
<summary>本机数据、API 发送范围与示例来源</summary>

原始文件、教师决定和模型记录保存在此浏览器、此站点的 IndexedDB 中。刷新可继续工作，同一份上传文件可按内容恢复。重置内置批次或删除自建批次会清除对应的本机工作副本。清除站点数据会清除全部本机记录。API Key 只在当前标签页内存中使用，刷新或断开即清除。

预览、选页和刷新都在本机进行。主动起草或批阅时，浏览器直连 OpenAI，发送所选材料，使用 `store: false`，不自动重试。整页遮挡只作用于发送副本。模型回包和教师采用的内容分开记录。[OpenAI 数据控制](https://platform.openai.com/docs/guides/your-data)

五页合成演示由项目脚本生成，题文、作答和笔迹均为虚构。另有一张此前公开、已遮盖身份的早期原稿照片，保留 3∶4 比例，原纸尺寸、原始满分与细则待核。历史 AI 红批图只供对照，不加入模型输入。[合成样卷生成脚本](scripts/demo.py) · [打开早期案例](https://framist.github.io/grading-workbench/?batch=early)

</details>

## 本地开发

使用 Node.js 22.18 或以上版本，CI 使用 Node 24。前端采用 React、严格 TypeScript、Vite、PDF.js 和 pdf-lib。开发与回归测试均可免 Key 运行。

```sh
npm ci
npm run dev
```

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
