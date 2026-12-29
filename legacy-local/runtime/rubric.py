"""The original review rubric, now using OpenAI Responses and a strict schema."""
import base64
import html
import json
import re
from urllib.parse import quote, quote_plus

from pathlib import Path

MODEL = "gpt-5.4-mini-2026-03-17"
CFG = {"max_output_tokens": 20000}
ROOT = Path(__file__).resolve().parent
TOPICS = {'T01': 'C4 光合作用演化', 'T02': '植物顺式调控', 'T03': '植物单细胞多组学', 'T04': 'CAM 与肉质叶', 'T05': '黄酮及光保护', 'T06': 'AI 与虚拟细胞', 'T07': 'DNA 序列深度学习', 'T08': '基因组组装与进化'}

class FetchError(Exception):
    pass


PROMPT = (ROOT / "review_prompt.txt").read_text(encoding="utf-8")


def obj(**fields):
    return {"type": "object", "properties": fields, "required": list(fields), "additionalProperties": False}


def array(items):
    return {"type": "array", "items": items}


S = {"type": "string"}
PANEL = obj(label=S, rationale=S, methodology=S, visual_interpretation=S, conclusion=S)
SCHEMA = obj(chinese_title=S, english_title=S, findings=S, topic_relevance=S,
             introduction_section=obj(background_summary=S, key_concepts=array(obj(term=S, explanation=S)), research_gap=S),
             figure_analysis=array(obj(figure_name=S, main_caption=S, sub_figures=array(PANEL))),
             peer_review=obj(novelty=S, methodology_status=S, significance=S, limitations_and_flaws=array(S)))


def request_body(p, doc):
    themes = [t["id"] + " " + t["name"] for t in p.topics]
    meta = {"文章题名": p.title, "期刊或平台": p.journal, "DOI": p.doi, "日期": p.published,
            "预印本": p.preprint, "兴趣方向": themes, "材料范围": doc.kind, "摘要": p.abstract,
            "可能的图号（仅供核对，须以原文为准）": doc.figures,
            "核图规则": "逐图区分看到了图像和只有文字或图注的情况。只有文字或图注时请明示材料范围，不得推测图形样式、视觉趋势、配色、显著性或分面。"} 
    message = json.dumps(meta, ensure_ascii=False)
    if doc.text:
        message += "\n" + doc.text
    content = [{"type": "input_text", "text": message}]
    if doc.pdf:
        content.append({"type": "input_file", "filename": "paper.pdf",
                        "file_data": "data:application/pdf;base64," + base64.b64encode(doc.pdf).decode("ascii")})
    payload = {"model": MODEL, "store": False, "instructions": PROMPT,
            "input": [{"role": "user", "content": content}], "max_output_tokens": CFG["max_output_tokens"],
            "text": {"format": {"type": "json_schema", "name": "paper_review", "strict": True, "schema": SCHEMA}}}


    payload["instructions"] += (
        "\n8. 每幅正文主图的 figure_name 严格用 Figure 1、Figure 2 这样的英文编号，一图一项。"
        "核对文章标题与物种，以文件内容为依据，若为稿件按该版本评述。不要将参考文献、补图或正文对图的引用误作主图。"
        "\n9. 中文题名避免逐词硬译。植物学中 vascular tissue、vascular bundle 分别译为维管组织、维管束，"
        "根和茎中的 vascular cells 用维管细胞。植物基因表达程序的 program 译为调控程序或表达特征。"
        "光合途径的 installation 译作引入或构建。凡涉及原文图号，明确图例和证据边界。CRISPR 等遗传学研究中的 screen 应按语境翻译为筛选实验或筛选数据集，不能翻译成屏幕。leave-study-out cross-validation 为按研究留一交叉验证。"
        "\n10. 解读仅用于学术阅读。涉及生物安全风险时，只概述研究问题、已有证据与局限，"
        "不得提供高风险生物实验的操作步骤、参数、序列、优化或故障排查指导。")
    payload["service_tier"] = "default"
    return payload


def validate(data, schema=SCHEMA):
    kind = schema["type"]
    if kind == "object":
        if not isinstance(data, dict) or set(data) != set(schema["required"]):
            raise FetchError("解读字段不完整")
        for k, v in schema["properties"].items():
            validate(data[k], v)
    elif kind == "array":
        if not isinstance(data, list):
            raise FetchError("解读列表结构错误")
        for x in data:
            validate(x, schema["items"])
    elif not isinstance(data, str) or not data.strip():
        raise FetchError("解读包含空字段")


def parse_review(result, doc):
    if result.get("status") != "completed":
        raise FetchError("OpenAI 未完成输出，未计为成功")
    answer = "".join(part["text"] for o in result.get("output", []) if o.get("type") == "message"
                     for part in o.get("content", []) if part.get("type") == "output_text")
    try:
        out = json.loads(answer)
    except ValueError:
        raise FetchError("OpenAI 没有返回完整的解读 JSON") from None
    validate(out)
    if not out["peer_review"]["limitations_and_flaws"] or not out["introduction_section"]["key_concepts"]:
        raise FetchError("解读缺少局限或术语部分")
    if doc.kind == "仅摘要" or (doc.kind.startswith("XML") and not doc.figures):
        out["figure_analysis"] = []
    if any(not f["sub_figures"] for f in out["figure_analysis"]):
        raise FetchError("主图缺少子图解读")
    return out, {"model": result.get("model", MODEL), "usage": result.get("usage", {}), "response_id": result.get("id")}


def md(s):
    return re.sub(r"([\\\[\]*\x60_])", r"\\\1", html.escape(" ".join(s.split()), quote=False))


def url(s):
    return quote(s, safe="/:%.?#=&+;~-_")


def scholar_link(query):
    return "https://scholar.google.com/scholar?q=" + quote_plus(query)


def markdown(p, doc, out, day, model):
    intro, critique = out["introduction_section"], out["peer_review"]
    title = p.title if p.source != "本地 PDF" else out["english_title"]
    topics = "、".join(f"{t['id']} {t['name']}" for t in p.topics)
    header = [f"# {md(out['chinese_title'])}", f"**原标题**　{md(title)}"]
    if p.authors:
        header.append(f"**作者**　{md(p.authors)}")
    if p.url:
        header.append(" · ".join(x for x in [md(p.journal), p.published,
                      "预印本，尚待同行评审" if p.preprint else "", f"[{md(p.doi or '原文')}]({url(p.url)})",
                      f"[Google Scholar 检索]({scholar_link(title)})"] if x))
    if topics:
        header.append(f"**兴趣主题**　{topics}")
    header.append(f"**检索来源**　{md(p.source)}　｜　**解读日期**　{day}　｜　**模型**　{md(model)}")
    limitation = {"仅摘要": "无法核实图表、具体方法和完整统计结果，以下为摘要级评议。",
                  "PDF 全文": "图表解读基于论文页面，关键数值请对照原文。"}
    note = limitation.get(doc.kind, "依据正文和可用图注解读，未读取图像，不能独立核实图形细节。")
    header.append(f"> **材料范围　{doc.kind}**　{note}")
    lines = header + ["## 核心发现", md(out["findings"]), "**与你研究方向的联系**　" + md(out["topic_relevance"]),
                     "## 1. 研究背景与基础", md(intro["background_summary"]), "### 关键概念",
                     "\n".join(f"- **{md(c['term'])}**　{md(c['explanation'])}" for c in intro["key_concepts"]),
                     "### 研究空白", md(intro["research_gap"]), "## 2. 图表深度解析"]
    if doc.kind == "仅摘要":
        lines.append("未取得主图或图注，不作逐图推断。")
    elif not out["figure_analysis"]:
        lines.append("当前材料中没有可核实的主图解读，请查阅原文。")
    else:
        for fig in out["figure_analysis"]:
            lines += ["### " + md(fig["figure_name"]), md(fig["main_caption"])]
            for sub in fig["sub_figures"]:
                lines += ["#### " + md(sub["label"]), "\n".join(
                    f"- **{label}**　{md(sub[key])}" for key, label in
                    [("rationale", "为什么做"), ("methodology", "怎么做"),
                     ("visual_interpretation", "结果解读"), ("conclusion", "结论")])]
    lines += ["## 3. 深度同行点评", "**创新性**　" + md(critique["novelty"]),
              "**方法前沿度**　" + md(critique["methodology_status"]), "**研究意义**　" + md(critique["significance"]),
              "### 不足、局限与改进建议", "\n".join("- " + md(s) for s in critique["limitations_and_flaws"])]
    if doc.figures and doc.kind != "仅摘要":
        def ids(s):
            return set(re.findall(r"(?i)(?:fig(?:ure)?\.?\s*|图\s*)(\d{1,2})\b", s))
        covered = ids("、".join(f["figure_name"] for f in out["figure_analysis"]))
        missing = ids(doc.figures) - covered
        if missing:
            lines.insert(lines.index("## 2. 图表深度解析") + 1,
                         "> **覆盖提醒**　自动识别到但未单独解读的可能图号为 " +
                         "、".join(sorted(missing, key=int)) + "，请对照原文核查。")
    return "\n\n".join(lines) + "\n"
