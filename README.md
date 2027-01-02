<p align="center">
  <img src="icons/icon-128.png" alt="CueTap Logo" width="96" height="96">
</p>

<h1 align="center">CueTap — 雙語字幕與 AI 語境學習擴充功能</h1>

<p align="center">
  在 YouTube 與各式標準 HTML5 影音網站上顯示高質感霧面雙語字幕，點擊單字自動暫停查語境詞義、AI 文法解析、SRS 間隔重複記憶卡與全視窗模式。
</p>

<p align="center">
  <a href="https://tzuweihou.github.io/CueTap/"><img src="https://img.shields.io/badge/CueTap-官方網站-4285F4?style=for-the-badge&logo=googlechrome&logoColor=fff" alt="CueTap Website"></a>
  <a href="https://portaly.cc/cuetap/support"><img src="https://img.shields.io/badge/Portaly-請開發者喝杯咖啡-D97706?style=for-the-badge&logo=heart&logoColor=fff" alt="Portaly Sponsor"></a>
  <img src="https://img.shields.io/badge/Manifest-V3-34A853?style=for-the-badge" alt="Manifest V3">
  <img src="https://img.shields.io/badge/Chrome%20%7C%20Edge%20%7C%20Firefox-Ready-0EA5E9?style=for-the-badge" alt="Chrome, Edge & Firefox">
  <img src="https://img.shields.io/badge/License-MIT-blue?style=for-the-badge" alt="MIT License">
</p>

---

## 核心特色

- **跨站雙語字幕引擎**：支援 YouTube（自動依影片原音配對日語／英語字幕軌）、串流媒體 TTML/分段字幕及各式 HTML5 影音播放器（Video.js、JWPlayer、ArtPlayer、Plyr、Shaka、Fluid Player、Vimeo 及客製化 Shadow DOM 播放器），並支援手動匯入 `.srt` / `.vtt` 字幕檔、無刷新換片自動清除舊字幕與自動隱藏原生字幕。
- **三合一字幕自動矯正（Auto-Sync）**：針對時間軸對不上聲音或越看越歪的低品質字幕，提供：
  1. **AI 詞級多句對軸（±0.1s）**：採 16kHz 單聲道 PCM WAV 直錄與雙時鐘夾擊法，優先以 Groq 免費 `whisper-large-v3-turbo` 聆聽 12 秒對話並以多句句首 RANSAC 共識鎖定偏移；僅設定 Gemini 時自動加乘 20ms 聲學起音精修。
  2. **本機免費 VAD 波形對軸**：無 API Key 時自動離線以 300–3400Hz 人聲頻帶做互相關比對。
  3. **側欄逐字稿一鍵「對齊此句」＋ 雙點 FPS 漂移校正**：相隔 1 分鐘以上點兩次自動計算線性速率斜率（修正 23.976 ↔ 25fps 越看越歪），匯出 SRT/VTT 同步套用修正後時間軸。
- **極簡雜誌流 × 互動彩色底線「句子精講」**：原句以彩色底線標示核心主幹、道地片語與語境修飾，滑鼠滑過即切換下方霧底焦點解說，支援一鍵「✦ 透視主幹」、語感連音、換句話說、直接用仿說例句與日文專屬逐詞平假名拆解。
- **三段遮罩聽讀練習**：支援「一般／每句暫停／單句循環／遮譯文／遮原文／雙語全遮」6 種模式，滑鼠移上字幕即時顯示對照並穩定自動暫停。
- **懸停極簡釋義 ＋ 點擊單字深度學習**：滑鼠停在字幕單字 0.36 秒即浮現 1 行霧面釋義（0 AI 額度）；點擊單字立刻暫停並顯示音標、詞性、場景語境釋義、發音與「影片畫面截圖記憶卡」收藏。
- **日文漢字假名標註（Furigana）與 SRS 熟練度分色**：日文字幕自動為漢字加上 `<ruby>` 平假名讀音；已收藏單字於字幕中自動依熟練度顯示分色底線（金：新學 / 藍：複習中 / 綠：已熟練）。
- **省額度 AI 混合模式**：開箱即用免費雙語翻譯；支援 **Google Gemini**、**GroqCloud（免費免綁卡）**、OpenAI 相容 API 或 Chrome 內建 AI，字幕批次翻譯走免費引擎，只有查詞與文法解析才呼叫 AI。
- **商業級霧面玻璃 UI ＋ 5 國語系**：內建 4 種主題（經典、影院、暖夜、自訂配色與模糊度）、主副字幕上下對調、兩行字距微調、多層 iframe 全視窗模式，並提供繁中／英／日／韓／簡中 5 國語系介面。
- **學習中心側欄（Side Panel）**：
  - **即時雙語逐字稿**：智慧自動跟隨播放進度，每句皆可一鍵跳轉或「對齊」，並支援雙語 SRT/VTT 匯出。
  - **SRS 間隔重複記憶卡**：內建場景截圖、進度條、例句單字高亮標示、`Space` 翻面與 `1`–`4` 鍵盤快速評分。
  - **生字本、Anki 匯出與 JSON 備份還原**：支援熟練度徽章、一鍵匯出 `cuetap-anki-cards.csv`，以及跨裝置 JSON 備份與智慧合併還原（絕不含 API Key）。
- **完整隱私保護**：無廣告、無追蹤碼、無開發者伺服器；API Key 與單字卡僅儲存在本機瀏覽器。詳見 [PRIVACY_POLICY.md](PRIVACY_POLICY.md)。

---

## 安裝方式

### Chrome / Microsoft Edge
1. 下載最新 Release 的 `cuetap-v*-chrome-edge.zip` 並解壓縮。
2. 開啟擴充管理頁：`chrome://extensions` 或 `edge://extensions`。
3. 開啟**開發人員模式（Developer mode）**，點選**載入未封裝項目（Load unpacked）**並選擇解壓後的資料夾即可。

### Firefox（桌面版 140+）
1. 執行 `node scripts/build-packages.mjs`（或下載 `cuetap-v*-firefox.zip`），詳見 [FIREFOX_AMO.md](FIREFOX_AMO.md)。
2. 臨時測試可至 `about:debugging#/runtime/this-firefox` → **載入暫時附加元件**，選擇 Firefox 建置包內的 `manifest.json`。
3. 正式發布請將 `cuetap-v*-firefox.zip` 免費上傳至 [Firefox Add-ons (AMO)](https://addons.mozilla.org/developers/) 簽章上架。

---

## 本地開發、測試與雙平台打包

本專案使用純原生 JavaScript（Manifest V3，無須建置工具）：

```bash
# 執行全套自動化測試
node tests/run-tests.mjs

# 一鍵同時產出 Chrome/Edge 與 Firefox 兩份商店上架 ZIP
node scripts/build-packages.mjs
```

### 專案結構

```text
cuetap-extension/
├── manifest.json             # Manifest V3 設定檔（支援 5 國語系 i18n）
├── _locales/                 # zh_TW / en / ja / ko / zh_CN 多語系字典
├── background/
│   └── service-worker.js     # 翻譯快取、AI 查詢、假名、自動對軸調度與備份還原
├── offscreen/                # MV3 臨時 16kHz PCM WAV 音訊擷取與人聲頻帶 VAD 分析
├── content/
│   ├── page-bridge.js        # MAIN world 字幕請求、Web Worker 與全站 SPA 換片偵測
│   ├── subtitle-parser.js    # WebVTT / SRT / JSON3 / ASS / XML / TTML 解析與漂移匯出
│   └── overlay.js            # 霧面雙語字幕、三段遮罩、懸停釋義、假名與全視窗
├── popup/                    # 擴充圖示彈出設定視窗（含即時預覽與自動對軸）
├── sidepanel/                # 側欄學習中心（逐字稿對齊、截圖記憶卡、生字本、AI 與備份）
├── shared/                   # 共用常數、SRS 排程、i18n 與自動對軸演算法引擎
├── icons/                    # 16 / 32 / 48 / 128px 向量匯出 PNG 圖示
├── store-assets/             # 商店截圖 (1280×800)、宣傳圖 (440×280 / 1400×560) 與 Edge 圖示
├── tests/                    # 單元測試與安全靜態檢查
├── CHROMEWEBSTORE.md         # Chrome Web Store / Edge Add-ons 上架文案與審查資料
└── PRIVACY_POLICY.md         # 中英雙語隱私權政策
```

---

## 支持開發 / Sponsor

CueTap 完全免費開源、無廣告。如果你喜歡這個擴充功能，歡迎透過 Portaly 請開發者喝杯咖啡，支持後續功能更新與維護：

<p>
  <a href="https://portaly.cc/cuetap/support"><img src="https://img.shields.io/badge/Portaly-請開發者喝杯咖啡-D97706?style=for-the-badge&logo=heart&logoColor=fff" alt="在 Portaly 支持 CueTap"></a>
</p>

- **Portaly 贊助頁（支援台灣／國際信用卡 Visa / Mastercard / JCB、PayPal）**：https://portaly.cc/cuetap/support
- **Portaly 創作者主頁**：https://portaly.cc/cuetap

---

## License

[MIT License](LICENSE)
