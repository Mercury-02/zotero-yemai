# 版本记录

## [2.9.7](https://github.com/Mercury-02/zotero-yemai/releases/tag/v2.9.7) · 单文件安装

- Windows x64 用户在 Zotero 10.0.x 安装一个 XPI 即可。随包提供解读与翻译运行环境，移除对外部 Python、固定盘符和密钥初始化脚本的依赖。
- 新安装按当前 Windows 账户选择工作目录，支持中文和带空格的路径。识别已有配置和可用的旧归档，保留原文链接。文库与备份页列出工作目录和组件位置。
- 增加 **PDF 与 SOP 翻译** 设置。可在界面里保存、替换和移除专用密钥，也可沿用已有的 OpenAI 凭据。翻译单独计费。付费解读的开关和月预算继续独立管理。
- 增加内置运行环境、路径回退和密钥选择测试。更新[图文教程](docs/使用教程.md)、[离线教程](https://github.com/Mercury-02/zotero-yemai/releases/download/v2.9.7/Zotero-YeMai-2.9.7-Guide.html)和[构建指南](docs/从源码构建.md)。

## [2.9.6](https://github.com/Mercury-02/zotero-yemai/releases/tag/v2.9.6) · 首个公开发行版

适用于 Windows x64 和 Zotero 10.0.x。在 Zotero 10.0.11 中完成隔离测试。

### 公开版的变化

- 新图库的两个外部资料目录默认留空。移除开发环境特定的文件指纹、图源勘误、目录联接特例和旧桌面程序路径。用户可在图库中指定自己的资料目录。
- 用通用的图库设置与文库入口替换固定昵称。重新构建叶脉和拾页两个本地组件，随包提供 PDFium 的许可文件。
- 插件更新清单指向本仓库的 GitHub Release，清单中包含 XPI 的 SHA-256。可在发布页手动下载安装。
- 增加[首次配置翻译的可选脚本](https://github.com/Mercury-02/zotero-yemai/blob/v2.9.6/scripts/Initialize-TranslationKey.ps1)、[使用教程](docs/使用教程.md)和[构建指南](docs/从源码构建.md)。

### 核心功能

- 图版检索、图集与图版对照。支持跳回 Zotero 阅读器核对原文。
- 文献雷达和每日选读共用可配置的来源与研究主题。入库队列支持等待全文、图页提取及按预算解读。
- 原生阅读器内显示译文、PDF 和图解笔记。拾页通过本机索引关联原文并按已安装的 CSL 样式导出 Word。

### 安装与升级

全新安装默认开启定时选读、新入库处理、每周提醒及拾页索引，付费 API 解读默认关闭。升级会沿用原设置。已有外部目录的用户请检查图库设置，尤其是曾经通过目录联接读取文献的目录。公开版不会自动搬迁附件。

使用模型或翻译前请核对[当时的运行环境](https://github.com/Mercury-02/zotero-yemai/blob/v2.9.6/docs/使用教程.md#检查电脑)。测试使用隔离文库和模拟服务，未调用真实付费接口。
