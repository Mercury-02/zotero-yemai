# 每日选读的本机解读程序

本机解析 PDF，构建解读请求，校验返回内容，生成带原图的报告并记账。模型生成和模型权限查询会连接所选服务。文章检索与接收结果由 Zotero 工作台负责。

## 运行环境

使用 Windows x64、Python 3.12 标准库和 `runtime` 目录。打包时保留入口文件 `review.py`、整个 `runtime` 目录和 `pdfium-licenses` 版权声明。无需安装额外 Python 包。PDFium 来自随叶脉使用的本地构建，版本 161.0.8216.0。调用前会核对 DLL 的 SHA-256。

```powershell
python.exe -I -S -B review.py <工作目录>
```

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

在「科研工具 → 设置与备份 → 解读模型」可另存 OpenAI、DeepSeek、通义千问或兼容服务。通过 `review.py --provider` 接收标准输入 JSON，处理本机状态、验证、保存和移除。自定义地址要求可信的公网 HTTPS。独立密钥位于 `Private\review-providers`，使用 Windows DPAPI 并按厂商和接口地址区分。检测只查模型信息，不提交论文。普通任务的 `profile` 只含厂商、地址、模型与单价和预留，执行时读取相应凭据。OpenAI 走 Responses PDF 输入，其他服务走 Chat Completions 文字与图注输入，需支持 JSON 输出。切换解读服务不改变翻译凭据。

原配置下，程序用当前 Windows 用户的 DPAPI 解密 `D:\ZoteroResearch\Private\openai.dpapi`。保存格式为不带额外熵的 DPAPI 二进制，解密后为 UTF-8 编码的 API 密钥。请求文件、结果、命令行和测试包均无需包含密钥。

## 结果与重复保护

- 子进程结束后读取 `result.json`。如在 `review` 模式中返回 `ok=true`，`reading.ai.md` 为报告，`figures` 记录每幅图的编号、页号、相对文件名及是否整页。图片定位不确定时会保留原页或跳过。原有 `reading.md` 由工作台确认后更新。
- `D:\ZoteroResearch\ReviewCache` 以原文哈希保存记录，通过 DOI 检查其他版本。保留缓存可以避免重复请求。成功复用结果时 `day` 和 `micro` 保留原解读的日期和费用，`jobDay` 为本次请求日期，`chargedMicro` 为零。遇到同 DOI 的其他版本时返回 `duplicate=true`。
- `micro` 单位是微美元。原配置每次预留 390,000 微美元，另存的模型按输入 400,000 tokens 加输出 20,000 tokens 的单价预留，返回可信用量后按 `usage` 估算结算额。实际费用以服务商账单为准。只有提交前的连接故障和 HTTP 429 返回 `retryable=true`。若 `uncertain=true` 或子进程异常退出且无法确认用量，请保留预扣、暂停计费并核对账单。
- 回执缺失时，可用 `python.exe -I -S -B review.py <工作目录> --restore` 从同日期、同原文哈希的可信缓存重建原始回执、Markdown 和图版。该命令只查缓存，未命中时返回非零退出码，不提交模型请求。

## 离线测试

```powershell
python.exe -I -S -B test_local.py -v
```

可另运行 `python -I -S -B -X utf8 test_providers.py -v` 验证厂商切换、密钥隔离和回执处理。

测试生成合成 PDF 和临时 DPAPI 数据，模拟模型响应。测试不会联网或读取实际服务凭据。覆盖图版提取、报告生成、跨进程锁、同 DOI 版本去重、异常停用、缓存复用与恢复、重试策略、写盘故障和解读格式。
