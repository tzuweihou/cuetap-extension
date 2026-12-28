<p align="center">
  <img src="icons/icon-128.png" alt="CueTap Logo" width="96" height="96">
</p>

<h1 align="center">CueTap — 雙語字幕與 AI 語境學習擴充功能</h1>

<p align="center">
  在 YouTube 與各式標準 HTML5 影音網站上顯示高質感霧面雙語字幕，點擊單字自動暫停查語境詞義、AI 文法解析、SRS 間隔重複記憶卡與全視窗模式。
</p>

<p align="center">
  <a href="https://buymeacoffee.com/cuetap"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-請我喝杯咖啡-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000" alt="Buy Me a Coffee"></a>
  <a href="https://portaly.cc/cuetap"><img src="https://img.shields.io/badge/Portaly-台灣小額贊助-4285F4?style=for-the-badge&logo=heart&logoColor=fff" alt="Portaly Sponsor"></a>
  <img src="https://img.shields.io/badge/Manifest-V3-34A853?style=for-the-badge" alt="Manifest V3">
  <img src="https://img.shields.io/badge/License-MIT-blue?style=for-the-badge" alt="MIT License">
</p>

---

## 核心特色

- **跨站雙語字幕引擎**：支援 YouTube 與各式 HTML5 影音播放器（Video.js、JWPlayer、ArtPlayer、Plyr、Shaka、Fluid Player、Vimeo 等），並支援手動匯入 `.srt` / `.vtt` 字幕檔與時間軸微調（`-0.5s` / `+0.5s`）。
- **點擊單字即學（自動暫停）**：點擊字幕中任意字詞立刻自動暫停影片，顯示音標、詞性、場景語境釋義與發音，一鍵加入生字卡。
- **省額度 AI 混合模式**：開箱即用免費雙語翻譯；填入自己的 **Google Gemini API Key**（支援 `gemini-3.5-flash-lite` / `gemini-3.8-flash`）、OpenAI 相容 API 或 Chrome 內建 AI 後，字幕批次翻譯繼續用免費引擎，只有「點單字」與「整句文法拆解」才呼叫 AI。
- **商業級霧面玻璃 UI**：內建 4 種主題（經典、影院、暖夜、自訂背景與霧面強度）、Popup 即時預覽、可拖曳字幕位置、多層 iframe 全視窗模式與鍵盤快捷鍵（`A` 上句 / `S` 慢速 / `D` 下句 / `R` 重播 / `E` 切換翻譯）。
- **學習中心側欄（Side Panel）**：
  - **即時雙語逐字稿**：智慧自動跟隨播放進度，手動翻閱時浮現「回到目前台詞」按鈕，點擊任意台詞跳轉，支援雙語 SRT/VTT 匯出。
  - **SRS 間隔重複記憶卡**：內建進度條、例句單字高亮標示、`Space` 翻面與 `1`–`4` 鍵盤快速評分。
  - **生字本與 Anki 匯出**：支援搜尋與一鍵匯出 `cuetap-anki-cards.csv`。
- **完整隱私保護**：無廣告、無追蹤碼、無開發者伺服器；API Key 與單字卡僅儲存在本機瀏覽器。詳見 [PRIVACY_POLICY.md](PRIVACY_POLICY.md)。

---

## 安裝方式（Chrome / Microsoft Edge）

1. 下載本專案或最新 Release 的 `cuetap-v*-store.zip` 並解壓縮。
2. 開啟瀏覽器擴充管理頁：
   - Chrome：`chrome://extensions`
   - Edge：`edge://extensions`
3. 開啟右上角（或左側）**開發人員模式（Developer mode）**。
4. 點選 **載入未封裝項目（Load unpacked）**，選擇包含 `manifest.json` 的資料夾即可完成安裝。

---

## 本地開發與測試

本專案使用純原生 JavaScript（Manifest V3，無須建置工具）：

```bash
node tests/run-tests.mjs
```

### 專案結構

```text
cuetap-extension/
├── manifest.json             # Manifest V3 設定檔
├── background/
│   └── service-worker.js     # 翻譯快取、AI 查詢、連線測試與資料管理
├── content/
│   ├── page-bridge.js        # MAIN world 字幕請求與播放器偵測
│   ├── subtitle-parser.js    # WebVTT / SRT / JSON3 / ASS / XML 解析與匯出
│   └── overlay.js            # 霧面玻璃字幕疊加層、查詞彈窗、全視窗與 HUD
├── popup/                    # 擴充圖示彈出設定視窗（含即時預覽）
├── sidepanel/                # 側欄學習中心（逐字稿、SRS 記憶卡、生字本、AI 設定）
├── shared/                   # 共用常數（含贊助連結設定）與 SRS 排程演算法
├── icons/                    # 16 / 32 / 48 / 128px 向量匯出 PNG 圖示
├── store-assets/             # Edge 300px 圖示與原始 SVG
├── tests/                    # 單元測試與安全靜態檢查
├── CHROMEWEBSTORE.md         # Chrome Web Store / Edge Add-ons 上架文案與審查資料
└── PRIVACY_POLICY.md         # 中英雙語隱私權政策
```

---

## 支持開發 / Sponsor

CueTap 完全免費開源、無廣告。如果你喜歡這個擴充功能，歡迎透過以下方式請開發者喝杯咖啡，支持後續功能更新與維護：

- **Buy Me a Coffee（國際信用卡 / Apple Pay）**：https://buymeacoffee.com/cuetap
- **Portaly 傳送門（台灣信用卡 / 超商 / LINE Pay）**：https://portaly.cc/cuetap

> 開發者自訂贊助連結：修改 [`shared/constants.js`](shared/constants.js) 中的 `SUPPORT_LINKS` 與本頁連結即可同步更新全插件。

---

## License

[MIT License](LICENSE)
