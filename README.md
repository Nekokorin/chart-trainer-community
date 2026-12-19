# 交易助手社区版

在不知道后续走势的情况下看 K 线、做模拟交易，结束后回看自己的判断和执行。支持中文界面，盘感训练与威科夫体系训练都可以离线使用。

**[下载 Windows x64 免安装版](https://github.com/Nekokorin/chart-trainer-community/releases/download/v1.0.0/ChartTrainer-Community-1.0.0-win-x64.zip)**　·　[版本说明与校验文件](https://github.com/Nekokorin/chart-trainer-community/releases/latest)　·　[数据与组件许可](THIRD_PARTY_NOTICES.md)

![盘感训练。主图、日线、周线和模拟交易面板共享同一个回放时刻](docs/room.png)

## 第一次练习

1. 下载上方 ZIP，解压整个文件夹，双击 `交易助手社区版.exe`。保留同目录所有文件。程序未签名，可在 [Releases](https://github.com/Nekokorin/chart-trainer-community/releases) 对照 SHA-256。
2. 打开左侧「训练」，选「开始盘感训练」。先看日线和周线，再切回 4 小时。开局价格归一为 100，品种和时间暂时隐藏。
3. 点击「前进」逐步观察，也可以模拟开仓、调整止损或选择「本局观望」。保存本局复盘后，到「复盘 → 逐局记录」看原始行情和操作记录。
4. 想练习先判断后执行，可以选「威科夫体系训练」。先写下结构、触发条件和失效条件，锁定计划后再推进。

![训练入口和两种练习方式](docs/training.png)

## 结构分析

在 BTC、ETH、SOL、BNB、XRP、DOGE 六个品种之间切换，观察急跌、反弹与二次测试。可隐藏结构标记、拖动缩放图表、逐根推进，或点「判定口径」核对筛选方式。内置行情按当前规则共筛出 77 个案例。筛选后的样本用于练习，无法据此估计实盘胜率。

![BTC 永续历史案例，右侧比较两次测试的成交量和振幅](docs/structures.png)

## 还可以做什么

| 入口 | 功能 |
| --- | --- |
| 今日概览、看盘 | 在线行情、指标、画线、历史 K 线回放与多市场盲测 |
| 研究笔记、交易计划 | 整理文字和截图、比较不同来源、生成计划草稿、保留修改历史 |
| 复盘 | 训练统计、逐局回看、离场分析、导出档案、手动导入成交文件核对计划 |
| 工具 | EMA 示例策略回测、参数扫描、模拟运行、期权情景计算、盈亏比和仓位管理 |

## 本地数据与联网范围

- **只做模拟交易**。首次启动不带个人记录，不读取其他版本的数据，不接入交易账户。手动导入的成交记录与模拟训练分开统计。
- 正式版使用 `%APPDATA%\chart-trainer-community\workspace`。训练档案可在「复盘 → 数据管理」导出。若要备份笔记、图片和计划，退出程序后复制整个数据目录。备份可能含个人内容和本机加密的配置，请勿上传或分享。分享软件时请使用原始发行包。
- 在线看盘需要访问对应的公开行情服务，网络或地区限制可能影响可用性。首页使用现货行情，离线训练使用历史永续合约数据。交易模拟简化了成交、滑点与强平，未完整计入资金费和盘口深度。
- AI 功能默认没有配置。启用后，使用 AI 功能会向自己选择的服务商发送相应图表、笔记或复盘材料，可能产生费用。不配置也可训练、写笔记和生成本地复盘总结。

## 从源码运行

在 Windows x64 上使用 Node.js 22.12 或更高版本，已用 Node.js 24 验证。首次安装需联网获取 npm 依赖和 Electron 运行时。

```powershell
npm ci
npm run runtime
npm test
npm run build
npm start
```

开发时用 `npm run dev`，仅监听本机回环地址。开发环境使用独立的 `development` 目录。运行 `npm run pack` 可构建 Windows 桌面版，输出在 `release/build-*/ChartTrainer-Community-1.0.0-win-x64/`。

## 数据说明

离线数据来自 [Binance Vision](https://github.com/binance/binance-public-data)，覆盖 2022–2025 年共 841,536 根 15 分钟 K 线。数据包、衍生案例与训练图按 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 提供，限非商业学习与研究。时间范围、处理方式、署名和第三方组件许可见[数据说明](THIRD_PARTY_NOTICES.md)。

本工具用于学习和模拟，历史表现不代表未来结果。
