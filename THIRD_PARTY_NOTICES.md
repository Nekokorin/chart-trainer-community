# 数据与第三方组件

## 历史训练数据

© Binance Vision · [原始数据](https://data.binance.vision/?prefix=data/futures/um/) · [数据说明](https://github.com/binance/binance-public-data) · [使用条款](https://github.com/binance/binance-public-data/blob/master/TERMS_AND_CONDITIONS.md) · [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)

`public/history/` 下的六个行情包及其衍生的训练图、结构案例和示例截图按 CC BY-NC-SA 4.0 提供，限非商业用途。分享时保留署名、许可与修改说明，衍生作品沿用同一许可。本项目独立开发，数据提供方未参与或背书。

原始数据为 2022 至 2025 年 BTC、ETH、BNB、SOL、XRP、DOGE 对 USDT 的 U 本位永续合约 K 线。程序提取开盘时间、开高低收与成交量，用日包补月包缺口，按时间排序校验后编码为小端 Float64 并 gzip 压缩。训练时归一化价格及成交量，结构练习按 UTC 合并为 4 小时线。可用 `scripts/history.py` 重新构建。

## 软件组件

- Electron 及 Chromium 的许可见 Windows 包根目录的 LICENSE、LICENSES.chromium.html。
- React、React DOM、Scheduler、loose-envify、js-tokens 使用 MIT 许可。
- KLineCharts 和扩展绘图工具使用 Apache License 2.0，保留原始许可头与随附许可。
- Inter 字体使用 SIL Open Font License 1.1。

相关许可文本见 [licenses](licenses/)。在线行情由各数据源提供，受各自条款和区域可用性限制。
