# 批阅台 · Grading Workbench

[打开工作台](https://framist.github.io/grading-workbench/)　·　[五页合成样卷](https://framist.github.io/grading-workbench/demo/practice.pdf)　·　[示例批阅结果](https://framist.github.io/grading-workbench/demo/graded-example.pdf)　·　[示例红色套印层](https://framist.github.io/grading-workbench/demo/red-example.pdf)

用浏览器批阅扫描试卷，复核后在原纸坐标上落红笔。首个题型是英语作文，一页对应一份答卷；目前不自动判断同一学生的跨页作答。React、Vite、PDF.js 与 pdf-lib，静态部署在 GitHub Pages，无账号、后端代理、遥测或站方共享密钥。

也可查看[早期两张脱敏实卷](https://framist.github.io/grading-workbench/demo/early-cases.html)：一张原稿与历史 Sol 批注对照，另一张是已批样式参考。实卷仅作案例展示，不混入可套印的五页合成批次。

### 不用 Key，先看批改是什么样

首页从五页虚构的英语读后续写答卷开始。样卷模拟阅读材料、两段续写、学生手写增删与拍扫阴影；不复用真实卷面的像素、笔迹或文字。可直接打开上面的原稿、批阅件和透明红笔 PDF 对照，也可在浏览器里试一遍：

1. 打开「任务与模板」确认演示题干、细则和答题框。
2. 在「验页与方向」检查未完成的页；离线助手返回几何/像素提示，以及演示稿特有的预置转写、分项分数和原位批注。更换评分标准后，不会沿用预制分数。
3. 「查看建议」逐项选择或修改，再点「采用所选项」。老师也可以退回建议或保留人工批阅。检查正向与页序，确认本页。建议、采用、确认是三个不同动作。
4. 逐页复核后导出两种 PDF。页面上的「示例 PDF」菜单不要求完成上述步骤。

示例是假想答案与人工编写的固定结果，用于演示交互，不是真实学生资料，也不是 Sol 实测或评分准确性验证。导入自己的 PDF 后，**离线模式只检查图像和纸面，不会声称识别了正文或给出模型分数**。

### 用自己的 Key 调用 Sol（个人实验模式）

点击「连接 Sol」，使用**自己的、可撤回的限权项目 Key**。输入本身不发送请求。可先在「任务与模板」粘贴题干，用一次明确授权的纯文本请求起草评分细则；建议须由老师采纳。浏览器规则可提议纸面答题框，核对或自行调整位置后才确认。

进入「助手建议 → 使用 Sol 批阅」或「验页与方向」的批量入口，先选一页或全部待批页、查看实际裁剪预览，核对各页不含身份信息，再明确同意此次数据发送和费用。浏览器逐页调用 [OpenAI Responses API](https://developers.openai.com/api/docs/guides/structured-outputs)，固定模型 [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol)，Standard、medium、结构化输出。仅传教师题目、细则与答题框的 JPEG 像素；不发送整份 PDF、文件名、页号、已有批注或其他页。答题框内的匿名化仍需要人工确认。

模型建议包括分行转写、逐项依据与分数、引用原句和修改理由、带候选落点的红线及改词。对照原稿从预览中核对红笔；定位不唯一、证据不足或框坐标异常时，只提示人工定位。看不清时应请求人工复核而不是默认零分。教师可以修改分数，拒绝建议，或者使用纸面工具自行标记。模型估计坐标并非 OCR 级物理定位，预览不能代替实体校准；正式评分应由了解学生和评分标准的教师决定。

单批可导入 1–120 页、至多 140 MB 的未加密 PDF。默认先试当前一页；选择整批会明确显示页数，顺序调用，无自动重试。重复执行当前页可能再次计费。可停止新请求；已发送的请求即使取消也可能计费。成功响应显示实际输入/输出 token，不凭估算承诺收费金额。

### 隐私与安全

- 站点不保存或接收 Key。它只存在发起请求的标签页内存，不写入 Local Storage、Session Storage、IndexedDB、构建或日志，刷新/关闭即清除。仅固定 HTTPS 官方端点，禁止重定向。**同源代码、扩展、恶意脚本和设备仍可能接触 Key**；客户端不是密钥库。不要共享 Key，不要放在任何 VITE_ 环境变量里。
- [OpenAI 建议不要在浏览器部署 API Key](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety)。BYOK 适合自行审阅代码后在可信本机实验，不是学校公用的密钥分发方式。多人生产环境应改用受控后端、认证、额度与数据治理。
- 请求显式设置 `store:false`，不等同于零数据保留；实际适用 [OpenAI 数据控制](https://platform.openai.com/docs/guides/your-data) 与组织设置。确认学生资料的使用和传输权限；没有权限时请保持离线。
- PDF、审阅记录、已生成的模型建议和采用记录保存在本机同源 IndexedDB；清浏览器数据会丢失，公共设备请在「本地批次」中删除。已下载的 PDF 不随之删除。不同来源或设备不共享。
- 批次绑定 PDF SHA-256、页索引、几何、任务和纸面修订版。相同 PDF 可恢复进度；不同标签页的写入冲突不会静默覆盖。来自旧版本或旧任务的响应不能自动改写已编辑或已确认页。

### 输出与套印

带批注版将可见扫描内容以 192 dpi 扁平化，失去搜索文本、表单、链接及原 PDF 元数据。红笔版不嵌入扫描内容，页序、显示方向和尺寸与批注版一致。教师备注与整页评语留在工作台；需要打印的字请用纸面文字工具或编辑下划线的附字。存在非标准纸面、裁剪、混合规格、未核对的页或缺少落分位置时，套印会被阻止。先下载当前纸型校准页，在废纸上按「实际大小」试印，核实方向、尺寸和原纸身份后再打印。应用无法识别实体纸序、实际打印完成、硬件可打印边界或送纸偏差。

### 开发与验证

使用 Node 22.13+（CI: 24）。`npm ci && npm run dev` 启动本地开发，`npm test && npm run build` 生成静态 `dist/`，再用 `npm run preview` 检查。GitHub Pages 来源设为 GitHub Actions，推送 main 自动部署。不需要也不应把测试 Key 编到网页。

`npx playwright install chromium --only-shell` 后执行 `npm run test:browser`；可设置 `CHROME_PATH` 指向本机可用 Chromium。`node --test` 覆盖页序身份、旋转、绑定、分项校验、错位保护、100 页模拟队列、API 输入边界与错误处理。浏览器测试拦截并模拟 OpenAI，不走真实 API，不计费。不声称已用真实 Key 验证模型质量、真实学生答卷、100 页吞吐或实体打印机。演示原稿由 `scripts/demo.py` 生成（Pillow、ReportLab、NumPy、URW Base35 和 Noto CJK 字体）。
