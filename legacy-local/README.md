# 每日选读的本机解读程序

本机解析 PDF，构建解读请求，校验返回内容，生成带原图的报告并记账。模型生成和模型权限查询会连接所选服务。文章检索与接收结果由 Zotero 工作台负责。

## 插件中的运行环境

Windows x64 发行包内含 `YeMaiReview.exe`，其中包含解释器、所需标准库、TLS 支持、解读模板和 PDFium。用户只需安装 XPI。首次调用时由插件在本机解包并校验。程序在加载 PDFium 前还会核对 DLL 的 SHA-256。XPI 另附 `pdfium-licenses` 中的许可文件。

新安装的默认数据目录为 `%LOCALAPPDATA%\JunResearch`。升级时如检测到已有归档，按 Zotero 插件选择的旧目录继续使用，避免破坏文献链接。可在 **科研工具 → 设置与备份 → 文库与备份** 查看实际位置。以下相对路径均以当前数据目录为准。

## 任务与凭据

每个工作目录中放一篇已核实的公开论文 `reading.pdf` 和一份 `request.json`。网络自动下载候选限 18 MiB、65 页。已核验的本机原文须小于 50,000,000 字节，最多 180 页。程序从前两页复核题名或 DOI。

```json
{
  "mode": "check",
  "day": "2026-12-28",
  "paper": {
    "title": "Full title of the paper",
    "authors": ["Author, A.", "Author, B."],
    "date": "2026-12-20",
    "source": "Europe PMC",
    "journal": "Journal name",
    "topic": "T01",
    "preprint": false,
    "abstract": "",
    "doi": ""
  }
}
```

`check` 仅对模型接口执行 GET，不上传文献。`review` 依据原程序的完整提示词和结构化格式执行一次付费请求。沿用原配置时，模型为 `gpt-5.4-mini-2026-03-17`，请求指定 `store=false`，发送当前论文全文 PDF、题名、公开元数据、主题和摘要。其他资料和本地笔记不参与请求。

在 **科研工具 → 设置与备份 → 解读模型** 选择 OpenAI、DeepSeek、通义千问或自定义服务。自定义地址要求可信的公网 HTTPS。解读密钥保存在 `Private\review-providers`，按厂商和接口地址区分，使用当前 Windows 账户的 DPAPI 加密。测试连接只查模型信息，不提交论文。普通任务的 `profile` 只含厂商、地址、模型、单价和预留，执行时读取相应凭据。OpenAI 使用 Responses 的 PDF 输入，其他服务使用 Chat Completions 的文字和图注输入，需支持 JSON 输出。

在同页的 **PDF 与 SOP 翻译** 卡片可另存翻译专用 OpenAI 密钥。翻译每次按以下顺序查找有效配置。

1. 当前目录的 `Private\translation.dpapi`，仅供 OpenAI 翻译。
2. 旧配置的 `Private\openai.dpapi`，只读。
3. 设置页另存的 OpenAI 解读密钥。

移除翻译专用密钥不会删除原有 OpenAI 密钥。遇到密文损坏或 Windows 账户不匹配时停止请求，避免静默切换账户。翻译不会使用其他厂商或自定义接口的密钥。密钥通过本机标准输入传给组件，勿将密钥写入命令行、任务文件、日志或问题报告。

## 结果与重复保护

- 子进程结束后读取 `result.json`。如在 `review` 模式中返回 `ok=true`，`reading.ai.md` 为报告，`figures` 记录每幅图的编号、页号、相对文件名及是否整页。图片定位不确定时会保留原页或跳过。原有 `reading.md` 由工作台确认后更新。
- `ReviewCache`（已有旧版 `review-v1` 目录且无 `ReviewCache` 时继续用原目录） 以原文哈希保存记录，通过 DOI 检查其他版本。保留缓存可以避免重复请求。成功复用结果时 `day` 和 `micro` 保留原解读的日期和费用，`jobDay` 为本次请求日期，`chargedMicro` 为零。遇到同 DOI 的其他版本时返回 `duplicate=true`。
- `micro` 单位是微美元。原配置每次预留 390,000 微美元，另存的模型按输入 400,000 tokens 加输出 20,000 tokens 的单价预留，返回可信用量后按 `usage` 估算结算额。实际费用以服务商账单为准。只有提交前的连接故障和 HTTP 429 返回 `retryable=true`。若 `uncertain=true` 或子进程异常退出且无法确认用量，请保留预扣、暂停计费并核对账单。
- 回执缺失时，可用 `YeMaiReview.exe --root <数据目录> --review <工作目录> --restore` 从同日期、同原文哈希的可信缓存重建原始回执、Markdown 和图版。该命令只查缓存，未命中时返回非零退出码，不提交模型请求。

## 开发者接口

打包入口为 `portable.py`。运行时由宿主调用 `YeMaiReview.exe --root <数据目录> <操作>`，目录必须为本机绝对路径。安装插件的用户无需手动执行这些命令。

| 操作 | 输入与结果 |
| --- | --- |
| `--self-test` | 离线生成单页 PDF，验证内容匹配、图注定位、PNG 渲染、解读模板、模拟译文解析和 TLS 证书校验设置。结果为 JSON，不读密钥或访问模型。 |
| `--realpaths` | 标准输入为本机绝对路径组成的 JSON 数组，标准输出为解析目录联接后的 JSON 数组。 |
| `--provider` | 标准输入为包含 `op`、`profile` 和可选 `key` 的 JSON。解读操作支持 `status`、`verify`、`save`、`clear`。翻译操作使用 `translation-status`、`translation-save`、`translation-clear`，此时 `profile` 必须为 `null`。标准输出只包含状态或错误。 |
| `--review <工作目录>` | 读取已核验的任务和原文，按所选模式处理并生成回执。可附加 `--restore` 只恢复已有缓存。 |
| `--translate <任务文件>` | 在宿主确认外发后翻译选段或多个段落，结果在同目录的 `.result` 文件中。 |

## 离线测试

在仓库根目录执行。源码测试依赖开发者电脑上的 Windows x64 和 Python 3.12，使用临时目录、合成 PDF、模拟服务和临时 DPAPI 凭据。

```powershell
foreach ($suite in 'test_local', 'test_stream', 'test_providers', 'test_portable') {
    python -I -S -B -X utf8 ".\legacy-local\$suite.py" -v
    if ($LASTEXITCODE -ne 0) { throw $suite }
}
```

按[构建指南](../docs/从源码构建.md)构建后可再运行以下测试。设置 `YEMAI_REVIEW_EXE` 后，命令行测试会在只保留 Windows 系统程序路径的环境下启动指定的发行组件，并故意提供不存在的 Python 路径。测试入口仍由开发机上的 Python 启动。

```powershell
$env:YEMAI_REVIEW_EXE = (Resolve-Path -LiteralPath '.\engines\YeMaiReview.exe').Path
try {
    python -I -S -B -X utf8 .\legacy-local\test_portable.py -v
    if ($LASTEXITCODE -ne 0) { throw 'YeMaiReview tests failed' }
} finally {
    Remove-Item -LiteralPath Env:YEMAI_REVIEW_EXE -ErrorAction SilentlyContinue
}
```
