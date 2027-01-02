# Chrome Web Store & Edge Add-ons 上架資料 — CueTap

> Last Updated: 2027-01-01

本文件整理了 **Chrome Web Store** 與 **Microsoft Edge Add-ons** 開發者後台所需填寫的完整欄位，可直接複製貼上送審。

---

## Store Listing（商店刊登資訊）

**Extension Name** [REQUIRED]
<!-- 須與 manifest.json / _locales 中的 extName 完全一致（上限 75 字元） -->
- **繁體中文（預設）**：`CueTap — 雙語字幕與 AI 語境學習`
- **English**：`CueTap — Bilingual Subtitles & AI Language Learning`

**Short Description** [REQUIRED]
<!-- 上限 132 字元，須與 _locales/*/messages.json 一致 -->
- **繁體中文（67 字元）**：
  `在 YouTube 與各式影音網站顯示霧面雙語字幕，支援三段遮罩練習、點字查詞、懸停釋義、日文假名標註、截圖記憶卡與 AI 文法解析。`
- **English (124 chars)**:
  `Frosted bilingual subtitles for YouTube & web video with 3-stage mask practice, hover gloss, Japanese furigana & AI grammar.`

**Detailed Description** [REQUIRED]
<!-- 供商店詳細說明欄直接貼上（以純文字段落呈現，不含 Markdown 語法與底層實作術語） -->

CueTap 讓你把日常觀看的影片變成沉浸式外語課堂。無論在 YouTube 或其他內含字幕的網頁影音播放器，都能即時顯示清爽的霧面玻璃雙語字幕，滑鼠移過即可快查釋義，點一下不懂的單字立刻暫停並看懂它在當下場景的意思。

核心功能：
• 跨站雙語字幕即時顯示 — 自動偵測影片字幕軌並並列顯示原文與譯文（YouTube 更支援依影片實際發音自動配對日語／英語字幕軌），並支援手動匯入 SRT／VTT 字幕檔、主副字幕上下對調、無刷新換片自動清除舊字幕與自動隱藏網站原本字幕。
• 三合一字幕時間軸自動對軸 — 遇到字幕與配音對不上的影片時，可點擊「自動對軸」聆聽 12 秒對話自動校準（支援免費 Groq／Gemini／OpenAI 詞級語音比對、20ms 聲學起音精修與離線本機波形對齊），亦可於側欄逐字稿點擊「對齊」微調並記住每部影片的偏移設定。
• 懸停快查與點擊單字自動暫停 — 滑鼠停留單字即可浮現極簡釋義；點選單字或反白片語立即暫停影片並顯示音標、發音、語境詞義，還可附帶當前影片畫面截圖存成記憶卡，關閉卡片後自動續播。
• 雜誌流互動彩色底線「句子精講」 — 開箱即享免費雙語翻譯與基礎英文詞典；可自由選填個人 Google Gemini、GroqCloud（免費免綁卡）或 OpenAI 相容 API 金鑰，解鎖場景語境解釋、滑過底線即看解析與「透視主幹」、語感連音、換句說、直接用仿說例句及日文專屬逐詞平假名拆解。內建「省額度混合模式」，字幕走免費翻譯、查詞與精講才呼叫 AI。
• 三段遮罩練習與影片快捷鍵 — 支援一般、每句自動暫停、單句循環、只遮譯文、只遮原文、雙語全遮共 6 種模式，搭配日文漢字假名標註、滑鼠移上字幕自動暫停，以及 A（上一句）、S（慢速重播）、D（下一句）、R（重播本句）、E（切換翻譯）快捷鍵。
• 全視窗觀影與智慧網站過濾 — 一鍵將影片放大至鋪滿瀏覽器視窗並保留右側學習側欄；內建預設過濾 Facebook、Instagram、TikTok、X、Threads、Reddit 等社群短影音網站，隨時可於彈窗一鍵停用或啟用任何網站。
• 學習中心側欄與間隔重複記憶卡 — 提供自動跟隨劇情的雙語逐字稿、雙語 SRT／VTT 匯出、生字熟練度分色標示、Anki CSV 匯出、四段間隔重複複習與 JSON 備份還原。
• 外觀高度自訂與 5 國介面語系 — 內建經典、影院、暖夜與完全自訂配色／透明度／模糊度，支援繁中、英文、日文、韓文、簡中介面。

使用方式：
1. 安裝後釘選 CueTap 圖示至瀏覽器工具列。
2. 開啟 YouTube 或任意有字幕的影音網站播放影片（部分網站需先於播放器中開啟原文字幕）。
3. 影片下方將自動顯示雙語字幕；懸停或點選任意單字即可查詞並存入單字卡。
4. 點選工具列圖示可調整外觀、單站停用／啟用或自動對軸，或開啟右側「學習中心」複習記憶卡與設定選用 AI 金鑰。

隱私與資料說明：
您的單字卡、外觀設定、網站過濾名單與選填的個人 AI API 金鑰僅儲存於您的本機瀏覽器中，不會上傳至開發者伺服器，亦不含任何廣告或追蹤分析。僅在您主動點擊「自動對軸」時短暫擷取 12–14 秒分頁播放音訊，絕不於背景錄音或保存音檔。

---

### Detailed Description (English — for English Store Listing)

CueTap turns any subtitled web video into an interactive language-learning workspace. Watch YouTube or HTML5 web videos with clean frosted-glass bilingual subtitles, hover over words for instant glosses, or click any word to pause and understand its exact contextual meaning.

KEY FEATURES
• Instant Bilingual Subtitles — Automatically detects subtitles on YouTube (matching spoken Japanese/English audio tracks automatically) and general web video players, clears stale tracks cleanly across SPA episode switches, supports local SRT/VTT import, line swapping, and hiding overlapping native captions.
• 3-in-1 Automatic Subtitle Sync — Fix out-of-sync subtitles with one click using user-initiated 12-second audio alignment (supports optional Groq, Gemini, or OpenAI speech alignment with acoustic refinement plus offline rhythm matching), or align directly from the live transcript with automatic per-video memory.
• Hover Quick-Gloss & Click-to-Pause Lookup — Hover over a word for a fast single-line meaning, or click any word/phrase to pause playback and view pronunciation, contextual definitions, and one-click flashcard saving with an optional video scene thumbnail.
• Interactive Editorial Sentence Breakdown — Works out of the box with free translation and English dictionary lookup. Optionally connect your own Google Gemini, GroqCloud, or OpenAI-compatible API key for hoverable colored-underline sentence breakdowns, X-Ray core structure highlighting, natural paraphrases, and Japanese furigana word-by-word analysis, with a quota-saving Hybrid Mode.
• 3-Stage Mask Practice & Shortcuts — Switch between Normal, Auto-Pause per line, Single-Line Repeat, Blur Translation, Blur Original, and Blind Listening modes, plus Japanese furigana readings, hover-to-pause subtitles, and keyboard shortcuts (A/S/D/R/E).
• Smart Site Filtering & Full-Window Mode — Automatically skips social short-video feeds (Facebook, Instagram, TikTok, X, Threads, Reddit) by default, with a one-click per-site enable/disable toggle in the popup and full-window viewing alongside the side panel.
• Learning Hub Side Panel — Live auto-scrolling bilingual transcript, bilingual SRT/VTT export, spaced-repetition flashcard review, Anki CSV export, and JSON backup/restore (API keys excluded).

PRIVACY
CueTap is local-first with no ads, no analytics, and no developer servers. Preferences, flashcards, and optional personal API keys stay locally in your browser.

---

**Category** [REQUIRED]
- Chrome Web Store: `Productivity`（生產力工具）或 `Education`（教育／學習）
- Microsoft Edge Add-ons: `Productivity` / `Accessibility`

**Single Purpose** [REQUIRED]
`Displays interactive bilingual subtitles on web videos so users can tap words for contextual definitions, grammar explanations, and flashcard review.`

**Primary Language** [REQUIRED]
`Chinese (Traditional)`（建議同步新增 `English` 語系刊登頁）

---

## Graphics & Assets（商店圖像資產）

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon (Chrome) [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon-128.png` |
| Store Icon (Edge) [REQUIRED] | 300×300 PNG | ✅ Ready | `store-assets/edge-store-icon-300.png` |
| Master Vector Source | Scalable SVG | ✅ Ready | `store-assets/icon.svg` |
| Screenshot 1 [REQUIRED] | 1280×800 PNG (RGB) | ✅ Ready | `store-assets/screenshot-1-bilingual-subtitles.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 PNG (RGB) | ✅ Ready | `store-assets/screenshot-2-word-lookup.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 PNG (RGB) | ✅ Ready | `store-assets/screenshot-3-grammar-card.png` |
| Screenshot 4 [RECOMMENDED] | 1280×800 PNG (RGB) | ✅ Ready | `store-assets/screenshot-4-learning-hub.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG (RGB) | ✅ Ready | `store-assets/promo-small-440x280.png` |
| Marquee / Edge Large Promo [OPTIONAL] | 1400×560 PNG (RGB) | ✅ Ready | `store-assets/promo-marquee-1400x560.png` |

---

## Permissions Justification（權限審核說明 — 直接貼到後台）

| Permission | Type | Justification (English — for CWS/Edge Reviewers) |
|------------|------|--------------------------------------------------|
| `storage` | permissions | Stores user subtitle preferences (language, theme, font size, watch mode, website filter list), per-video timing offsets, saved vocabulary flashcards with spaced-repetition progress, temporary translation cache, and optional user-supplied AI API keys locally in the browser. |
| `tabs` | permissions | Reads the active tab's title and URL to associate saved vocabulary flashcards with their source video, apply the user's per-site filter list (including embedded cross-origin player frames), and synchronize live bilingual transcripts and seek controls with the side panel. |
| `sidePanel` | permissions | Provides the CueTap Learning Hub side panel where users view synchronized bilingual transcripts, align subtitle timing, review spaced-repetition flashcards, export Anki CSV decks, manage filtered websites, and configure optional AI providers. |
| `contextMenus` | permissions | Adds right-click menu actions allowing users to look up highlighted text on any webpage and open the CueTap Learning Hub side panel directly. |
| `tabCapture` | permissions | Only invoked when the user explicitly clicks "Auto-Sync" to briefly capture 10–14 seconds of active tab audio (while keeping playback audible) so CueTap can automatically align out-of-sync subtitles to spoken dialogue. Never records in the background and never stores audio files. |
| `offscreen` | permissions | Hosts a temporary Manifest V3 offscreen document during user-initiated Auto-Sync to extract a 300–3400Hz speech-activity envelope and compress the short clip for optional user-configured AI speech alignment, then closes immediately afterward. |
| `http://*/*`, `https://*/*` | host_permissions | Required so CueTap can detect HTML5 video players and subtitle tracks across YouTube and general subtitle-enabled video websites (including embedded cross-origin video player frames), fetch subtitle files referenced by video players, and send subtitle/word lookup requests to translation, dictionary, or user-configured AI endpoints. |

---

## Privacy & Data Use（隱私與資料揭露表）

### Data Collection

**Does the extension collect user data?** Yes（僅於觸發翻譯／查詞或使用者主動按自動對軸時傳送字幕文字、選取單字或短音訊至對應服務；不收集個人身分或追蹤資料）

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | — | No |
| Health info | No | No | — | No |
| Financial info | No | No | — | No |
| Authentication info | No | Only user's own optional AI API key sent directly to the AI provider they chose | Authenticate user-configured Gemini/Groq/OpenAI requests | Sent only to user's chosen AI provider |
| Personal communications | No | No | — | No |
| Location | No | No | — | No |
| Web history | No | No | — | No |
| User activity | No | No | — | No |
| Website content | Yes (video subtitles / user-selected text / user-initiated 10s sync audio only) | Yes (to translation/dictionary/user-configured AI API) | Translate subtitles, explain clicked words or grammar, and sync subtitle timing | Sent only to translation/dictionary/AI APIs to fulfill user request; never stored by developer |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
`https://github.com/tzuweihou/cuetap-extension/blob/main/PRIVACY_POLICY.md`

---

## Distribution & Developer Info

- **Visibility**: Public
- **Regions**: All regions
- **Publisher Name**: `tzuweihou`（可於商店後台修改顯示名稱）
- **Homepage URL**: `https://tzuweihou.github.io/CueTap/`
- **Contact Email**: *(於商店開發者後台填入你會收信的聯絡信箱)*
- **Support URL**: `https://github.com/tzuweihou/cuetap-extension/issues`

---

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.9.12 | 2027-01-02 | 跨瀏覽器支援 **Firefox（Manifest V3）** ＋整合官方網站：1. **單碼雙包架構（`scripts/build-packages.mjs`）**：同一套程式碼一鍵同時產出 Chrome/Edge 與 Firefox AMO 上架包（自動轉換 `background.scripts`、`sidebar_action`、`browser_specific_settings.gecko` 與 `data_collection_permissions` 並移除 Chrome 專屬權限）；2. **Firefox 完整相容層**：支援 `browser.sidebarAction.open()` 同步手勢開啟學習側欄、Popup 新增 Firefox MV3 首次網站權限一鍵授權橫幅、並補齊無 `tabCapture` 時的友善提示；3. **全面整合官方網站（`https://tzuweihou.github.io/CueTap/`）**：更新 `manifest.json` `homepage_url`、側欄設定底部官網連結、`README.md` 與商店文件，並新增 `FIREFOX_AMO.md` 免費上架指南 | Ready for Store |
| 1.9.11 | 2027-01-01 | 實測關鍵體驗三項升級：1. **徹底修復「每句暫停」與「單句循環」過衝漏停 Bug**：僅於這兩種模式播放中啟用高頻 `requestAnimationFrame` 精準監看（一般模式零耗電）、計算相鄰重疊字幕的有效邊界（`getEffectiveCueEnd`）並依倍速提前煞車，遇卡頓過衝時溫柔定格回該句時間內（不觸發 `seeked` 清空狀態），確保 100% 穩穩停在該句字幕上、按空白鍵無縫續播下一句不吞開頭；2. **側欄即時字幕字級升級＋`A- / A+` 三段記憶切換**：預設從偏小的 `13px / 12px` 升級為護眼閱讀字級 `15.5px / 14px`（同步放大行高與留白），並於狀態列右側新增 `A- / A+` 支援精巧（`14/12.5`）、標準（`15.5/14`）、大字（`17/15.5`）三段切換與記憶；3. **生字本刪除暗色霧面確認彈窗**：點垃圾桶改為跳出統一暗色確認框（顯示單字名稱與複習紀錄警示，預設焦點於「取消」並支援 `Esc`／點擊遮罩關閉），徹底防誤刪 | Draft |
| 1.9.10 | 2027-01-01 | 工具列與文法彈窗體驗精修：1. **自動對軸移至頂部工具列（縮放與設定之間）**：以純波形圖示鈕呈現（3 學習膠囊 ＋ 3 工具圖示視覺對稱），收音與計算時帶動態藍光脈動提示，同時移除齒輪選單內重複的「聽聲自動對軸」列讓選單更精簡；2. **點「文法」立即自動暫停＋再點一次關閉並續播**：點擊工具列「文法」按鈕於按下瞬間即強制暫停影片並高亮按鈕（不受查詞暫停開關影響），再次點擊「文法」即可一鍵收起文法彈窗並自動繼續播放（若原本就由使用者手動暫停則尊重暫停狀態不誤播） | Draft |
| 1.9.9 | 2027-01-01 | 徹底消除按鈕功能重疊與衝突，拆分「播放節奏」與「字幕顯示」兩條正交控制線：1. **播放模式精簡為純 3 段循環（`一般`→`每句暫停`→`單句循環`）**：專注控制影片播放節奏，點 3 下即一輪，並可與任意字幕顯示自由混搭（如「每句暫停＋遮譯文」同時啟用）；2. **字幕顯示升級為 5 段循環（`雙`→`霧`→`原`→`譯`→`隱`，快捷鍵 `E`）**：新增獨立 `霧`（遮譯文・滑鼠移入即清晰偷看）狀態，並移除與顯示模式重疊的舊版遮原文／全遮；3. **彈窗同步重整＋舊版設定無痛遷移**：彈窗首頁改為「播放節奏（3 顆）」與「字幕顯示 `E`（5 顆）」並列並移除多餘的顯示翻譯開關，舊版曾選遮罩模式的使用者自動無痛升級至 `霧` 模式 | Draft |
| 1.9.8 | 2027-01-01 | 上架前二輪資安複檢加固：1. **嚴格鎖定 YouTube 字幕來源**：`YOUTUBE_TRACKS` 與 `fetchAndRegisterYouTubeTrack` 僅在 YouTube 網域且目標為 `https://*.youtube.com/api/timedtext` 時放行；2. **防惡意網頁燒毀 AI 額度**：對查詞、文法精講、懸停快查、假名與批次翻譯全面加上單筆字元長度上限；3. **Offscreen 收音發送者驗證**：`offscreen/audio-sync.js` 拒絕來自網頁分頁的訊息；4. **相容獨立分頁開啟側欄頁面**：放寬 `isExtensionUiSender` 依擴充專屬來源驗證（無 `web_accessible_resources` 零外洩風險） | Draft |
| 1.9.7 | 2027-01-01 | 上架前最終資安稽核與穩定性精修：1. **API 金鑰與個資零外洩隔離**：`GET_SETTINGS` 與 `SETTINGS_CHANGED` 廣播改為僅傳送去敏設定至網頁分頁（金鑰嚴格鎖在背景與設定側欄），網頁啟動載入生字標記僅讀取詞彙清單與熟練度、不傳遞影片網址與截圖；2. **全面訊息權限分離與防 SSRF 強化**：驗證 `sender.id` 並將匯出／匯入備份、刪除／複習單字、測試 AI 連線與設定修改嚴格分權；`FETCH_SUBTITLE_URL` 封鎖私網／本機位址、跨來源強制不帶 Cookie（`credentials: 'omit'`）、限制 4 MB 上限並驗證字幕格式；自訂 OpenAI Base URL 強制 HTTPS（僅本機 localhost 例外）；3. **防惡意 iframe 全視窗劫持**：跨網域 iframe 全視窗改採背景簽發單次授權 Token 驗證，杜絕廣告 iframe 偽造 `postMessage` 撐滿畫面；4. **關鍵功能 Bug 與效能修復**：合併 `subtitle-parser.js` 重複宣告的 `normalizeCues` 恢復重疊字幕自動截斷、修復 `decodeEntities` 畸形數字實體崩潰與 `formatSrtTime` 進位誤差、修復文法精講「存卡」漏存例句譯文與時間點、加入查詞／文法彈窗非同步競態序號鎖、全域鎖定單一 Offscreen 自動對軸避免雙分頁衝突、所有 AI／詞典請求補齊超時防卡死、Popup 滑桿去抖動與 Anki CSV 防試算表公式注入 | Draft |
| 1.9.6 | 2026-12-31 | 上架前最終 UI/UX 精修：1. **側欄贊助區收斂**：完全移除未開通的 Buy Me a Coffee 連結避免誤點空頁，將 Portaly 贊助按鈕改為暖金咖啡配色並強化 `.hidden` 權重；2. **彈窗免捲動雙分頁重構＋溫和單站開關**：將彈窗拆分為「播放與模式／外觀與偏好」雙分頁大幅縮減高度，並把原本大紅色「此網站停用」按鈕改為與頂部一致的柔和「此網站啟用」撥動開關；3. **工具列字幕顯示四段循環（`雙`→`原`→`譯`→`隱`）**：點擊按鈕或按 `E` 鍵即可在雙語、僅原文、僅譯文與暫時隱藏字幕間一鍵切換，暫時隱藏時仍保留頂部工具列可隨時叫回 | Draft |
| 1.9.5 | 2026-12-31 | 啟用正式上線的 Portaly 贊助連結（`https://portaly.cc/cuetap/support`），同步最佳化單按鈕滿版排版與 README 贊助徽章，保留未開通平台隱藏保護（全 42 組測試通過） | Draft |
| 1.9.4 | 2026-12-31 | 商店正式上架前收尾：1. **自動隱藏尚未開通的贊助佔位連結**：清空 `SUPPORT_LINKS` 預設佔位網址並於側欄與 README 同步隱藏未開通按鈕，避免審查點擊出現 404；2. **補齊全套商店圖像資產（`store-assets/`）**：產出 4 張 `1280×800` 24-bit RGB 功能截圖與 `440×280`、`1400×560` 宣傳橫幅；3. **同步更新 `CHROMEWEBSTORE.md` 與 `README.md` 上架文案** | Draft |
| 1.9.3 | 2026-12-31 | 自動對軸細節稽核補強：1. **修復日／中／韓文字幕跳過高精度詞級引擎**：`alignWordStreamToCueOnsets` 新增 CJK／假名／韓文字元實詞判定，讓日劇、動畫、韓劇同樣享有 ±0.1 秒級的多句句首 RANSAC 精準對齊；2. **相容巢狀 Whisper `segments[].words` 回傳格式**：支援將詞級時間戳置於各段內的 OpenAI 相容端點；3. **空音訊防呆**：若分頁收音取得 0 樣本立刻提示錯誤，避免靜默退回無效流程 | Draft |
| 1.9.2 | 2026-12-31 | 徹底修復「滑鼠移到字幕上自動暫停」偶發失效（如 WMOVIES／VidSrc 等內嵌播放器）：1. **三層懸停偵測**：除 `pointerenter` 外新增 `pointermove`、`pointerover` 及**捕獲階段 `document` 座標盒碰撞偵測（`isPointInSubBox`）**，即使網站播放器透明遮罩或控制列蓋住字幕區塊依然穩定觸發暫停；2. **修補字幕從空白切換顯示漏接事件**：當新台詞剛在滑鼠游標下方出現（`display: none`→`flex`）時由 `checkHoverPauseAfterRender` 立即補觸發暫停；3. **350ms 防自動續播護盾（`hoverPauseGuardUntil`）**：攔截 HLS／VidSrc 播放器在暫停瞬間自動呼叫 `.play()` 搶回播放，同時保留使用者手動按空白鍵續播的優先權並提升覆蓋層 `z-index` 至 `2147483646` | Draft |
| 1.9.1 | 2026-12-31 | 新增「全站通用無刷新換片自動清除舊字幕」機制：1. **非 YouTube SPA 單頁網站網址偵測**：在 `page-bridge.js` 攔截 `history.pushState`／`replaceState`、`popstate`、`hashchange` 並搭配背景檢查（自動排除 `?t=` 播放時間參數與非路由錨點），無論在 Netflix、Disney+、Bilibili 或各式影劇站點「下一集」／切換影片皆立即清空舊字幕、舊時間軸偏移與側欄逐字稿，完全免按 F5；2. **同頁播放器換片源偵測**：於 `overlay.js` 監聽 `<video>` 的 `emptied`、`loadstart`、`loadedmetadata` 與 DOM 替換，自動偵測片源切換並同步通知 `page-bridge.js` 清除快取（`__cuetap_reset__`），同時智慧辨識 720p→1080p 畫質切換與 CDN Token 刷新，絕不誤清正在看的字幕 | Draft |
| 1.9.0 | 2026-12-31 | **自動對軸（Auto-Sync）精準度底層大重構**（從根源消除 0.5–2.5 秒系統性偏移，誤差壓低至 ±0.1–0.2 秒內）：1. **捨棄 `MediaRecorder` WebM/Opus 改為 16kHz 單聲道 PCM WAV 直錄**：直接從 `AudioContext` 採樣並即時封裝 WAV，徹底消除 Opus 編碼與 WebM 容器 0.2–0.9 秒啟動前導誤差，同時內建靜音段預檢避免 Whisper 誤吐幻覺台詞；2. **雙時鐘夾擊法（`resolveCaptureStartVideoTime`）**：同時以「收音前時鐘」與「收音後時鐘回推精確 PCM 樣本長度」雙向校準樣本 0 的真實影片時間，徹底免疫片源啟動緩衝延遲；3. **全新「詞流直對句首」RANSAC 引擎（`alignWordStreamToCueOnsets`）**：移除舊版造成嚴重偏移的句中線性內插 `wordProbes`，自動剝除 HI/SDH 說話者標籤（如 `ELIZABETH:`）、保留 `I`/`a` 與縮寫展開（`I'm`↔`I am`）、支援首字聽錯容錯恢復，以「每句一票＋±0.35 秒多句共識＋加權中位數」鎖定真實句首並過濾 `Thank you.` 靜音幻覺；4. **Gemini 音訊 20ms 聲學起音精修（`refineOffsetWithAcousticOnset`）**：對無詞級時間戳的 Gemini Audio 粗偏移，以同源 20ms 語音頻帶能量包絡在 ±1.8 秒極窄窗內吸附真實開口邊緣；5. **拉長收音至 12 秒並強化雙點自動漂移保護**：確保每段錄音穩定涵蓋 2–4 句完整句首，且僅允許高信心詞級錨點觸發 FPS 漂移倍率 | Draft |
| 1.8.4 | 2026-12-31 | 徹底修復 Gemini 音訊自動對軸與句子精講 JSON 解析報錯（`Unexpected non-whitespace character after JSON`／`Expected ':' after property name in JSON`）並大幅提升自動對軸成功率：1. **重寫 `extractJsonObject` 為字元級括號平衡解析＋自動修補器**：支援頂層陣列、多段相連 JSON 截斷雜訊、尾隨逗號與字串內換行修補；2. **強化 `transcribeWithGeminiAudio`**：加上嚴格 `responseSchema`、過濾思考模型 `thought` 區塊、擴充輸出上限至 `1400` 並相容陣列格式；3. **自動對軸改採「Whisper 優先＋多引擎自動備援鏈（`resolveSttProviderChain`）」**：只要有填入 Groq Key 即優先以詞級精準的 `whisper-large-v3-turbo` 對軸（獨立音訊額度不吃聊天 TPM），失敗時自動無縫切換至 OpenAI Whisper／Gemini Audio；4. **解除 Gemini 思考模型輸出過緊上限（提升至 `2048`）並於句子精講遇 JSON 語法異常時自動安全重試一次** | Draft |
| 1.8.3 | 2026-12-31 | 徹底優化 Groq 免費額度（HTTP 429 TPM 每分鐘上限）穩定性：1. **精簡句子精講 Prompt 與輸出上限（`max_completion_tokens: 900`／日文 `1150`）**，單次請求預約 Token 量大幅降低近 60%；2. **Groq 429 自動雙模型切換與備援**：當 `openai/gpt-oss-20b` 達每分鐘 TPM 上限時，自動無縫切換至獨立額度池的 `openai/gpt-oss-120b`（反之亦然），若另填有 Gemini Key 亦自動備援，遇 3.5 秒內短限流自動等待重試；3. **友善中文錯誤提示＋一鍵「↻ 重新解析」**：不再噴出截斷的英文原始 JSON 錯誤，直接提示剩餘等待秒數並提供一鍵重試 | Draft |
| 1.8.2 | 2026-12-31 | 新增「YouTube 依影片原音自動選擇對應字幕軌」功能：當「來源語言」設為自動偵測時，透過 YouTube 官方音訊軌語種（`audioTrack`）、`defaultAudioLanguage`、原生語音辨識（`asr`）語言與標題文字系統，自動辨識影片實際發音語言——說日語的影片自動優先切換日語字幕（人工日字 ＞ 自動產生日字，不再被中文／英文／阿拉伯文翻譯軌搶走，並同步自動啟用假名標註與日文逐詞精講），說英語的影片自動切換英語字幕（人工英字 ＞ 自動產生英字）；切換至下一部不同語言影片時即時自動重配，同時保留手動切換 CC 字幕軌的優先權 | Draft |
| 1.8.1 | 2026-12-31 | 三項關鍵實測修復：1. **修復「句子精講」偶發僅顯示原句與譯文、缺少精講內容**：全面啟用嚴格結構化 JSON Schema（Groq `json_schema`＋`reasoning_effort: "low"`、OpenAI `json_schema`、Gemini `responseSchema` 與思考模型非 thought 擷取）、`normalizeGrammarPayload` 容錯解包與自動重試、以及 `schemaVersion: 2` 舊版背景程式偵測與一鍵「↻ 重新解析」；2. **徹底過濾縮圖雪碧圖 VTT 假字幕（如 `p_0.jpg#xywh=1350,756,150,84`）**：於 `page-bridge.js`、`subtitle-parser.js` 與 `<track kind>` 三層同步攔截並丟棄進度條縮圖／章節／JSON metadata 軌；3. **徹底排除播放器字幕設定選單被誤抓成字幕（如 Press4TV `SubtitlesCustomizeOffUpload subtitle file...`）**：DOM 備援偵測排除含按鈕／選單控制項、隱藏面板、選單 class 名稱與多語系選單文字的節點 | Draft |
| 1.8.0 | 2026-12-31 | 全新「極簡雜誌流 × 互動彩色底線」句子精講卡片（淘汰枯燥文法公式與多層卡片框線）：1. **原句彩色底線＋滑過即解（90ms 防誤觸）**：完整原句搭配實線藍（核心主幹）／實線琥珀（道地片語）／虛線紫（語境修飾）底線，滑鼠滑過或點擊即無跳動切換下方柔和霧底焦點區（含前置彩色角色名、片語點擊發音微喇叭、`+ 存卡` 與 `‹ 1/N ›` 巡覽鍵，並支援鍵盤 `←`/`→` 切換與單片段自動隱藏）；2. **一鍵「✦ 透視主幹」**：淡化修飾語、一眼看穿長難句核心骨架；3. **行尾整句朗讀喇叭**：移除頂部冗餘發音／0.75x 按鈕，將整句朗讀置於原句後方；4. **雜誌左欄彩色韻律流**：以極細分隔線與前置彩色標籤呈現 **語感（天藍）**（含口語縮讀／連音點撥）、**換句說（淡紫）**（更隨性 vs 較禮貌）、**直接用（暖琥珀金）**（生活仿說例句），日文字幕同步保留 **逐詞（翠綠）** 平假名讀音詞素列 | Draft |
| 1.7.1 | 2026-12-31 | 句子文法解析為日文字幕專屬保留「日文逐詞拆解（`wordByWord`）」模組：自動偵測日文句（假名或 `ja` 來源語），於寬幅雙欄霧面解析卡下方額外呈現可點擊發音的日文詞素卡片（標示漢字平假名讀音、助詞／詞性分色標籤與精簡詞義），英文與其他空格分隔語言則維持清爽無逐字雜訊 | Draft |
| 1.7.0 | 2026-12-31 | 全面重設計「句子文法解析」內容與寬幅雙欄霧面玻璃 UI：移除冗餘的逐字拆解（`wordByWord`），升級為三大實用學習模組：1. **彩色意群切分（Chunks）**：將長難句切分為 2–4 個分色意群卡片（核心主幹藍／子句紫／片語琥珀／修飾翠綠），附語法角色標籤與意群翻譯，點任意區塊即時發音；2. **必學道地片語與搭配（Key Expressions）**：過濾基礎字，精選 0–3 個慣用語與動詞片語，支援點擊發音與一鍵「＋存卡」（自動附帶原句與場景截圖存入 SRS 記憶卡）；3. **核心文法公式（Core Grammar）**：提煉 1–2 個可套用句型公式＋白話解說＋CEFR/JLPT/TOPIK 難度分級徽章；頂部新增原速（`🔊`）與慢速（`0.75x`）整句朗讀，並內建 60 句記憶體快取（同句重開秒出不重複消耗額度） | Draft |
| 1.6.9 | 2026-12-31 | 修復 YouTube 點擊「全視窗模式」變成黑屏的問題：YouTube 內層 `.html5-video-container` 預設高度為 0，原規則把 `<video>` 改為 `height: 100%` 時導致影片塌縮成 `0px` 黑屏；現改為強制展開 `.html5-video-container`（與任何零高度外層容器）至 `100% × 100%`、將 `<video>` 以 `position: absolute; inset: 0; object-fit: contain` 鋪滿視窗，並同步撐寬 YouTube 底部進度條（`.ytp-chrome-bottom`）且於縮回時完整還原 | Draft |
| 1.6.8 | 2026-12-31 | 徹底修復 YouTube 切換影片（點擊下一部、返回上一部、播放清單連播、Shorts 滑動）不會自動換字幕的 4 項競態與快取 Bug：1. 修正新影片 `/api/timedtext` 早於 `yt-navigate-finish` 抵達時被誤清空的問題；2. 切換影片時清除 `seenUrls`／`capturedTimedTextVideos`／`autoActivatedYtVideos` 並建立每部影片的字幕快取（按返回上一部秒出字幕）；3. 以 `videoId` 嚴格比對新舊字幕軌並強制啟用新影片字幕、丟棄過期舊片回應；4. 整合監聽 `yt-navigate-start`／`yt-navigate-finish`／`yt-page-data-updated`／`popstate` 與 URL 變動輪詢，切換瞬間立即清空側欄舊逐字稿 | Draft |
| 1.6.7 | 2026-12-31 | 修復電影與影片台詞空檔字幕不消失、一直停留在畫面上的問題：移除 `getCurrentOriginalText` 內 5 秒殘留緩衝（原邏輯會導致 `idx` 維持 `-1` 時整段無對話場景都卡著上一句台詞），改為嚴格依照原始字幕 `[start, end]` 時間軸精準斷句與清空；並同步修正單句 `textTracks` 備援於 `activeCues` 清空時立即隱藏字幕框 | Draft |
| 1.6.6 | 2026-12-31 | 徹底修復 YouTube 2026 新版字幕驗證機制（`&exp=xpe` PO-Token 導致直接抓取 `captionTracks.baseUrl` 回傳空白 200 OK 的問題）：1. 透過 YouTube 播放器原生字幕模組自動載入並觸發官方簽章 `/api/timedtext` 請求；2. 擴充 `page-bridge.js` XHR 攔截支援 `arraybuffer`／`json`／`blob` 與含前綴／大標頭 `wireMagic` `json3` 字幕；3. `PerformanceObserver` 改於頁面內帶同源憑證抓取已簽章 `timedtext`；4. 修復 YouTube 首頁跳轉影片（SPA 導航）與 YouTube Shorts（`#shorts-player`）重新掛載及 `.ytp-caption-segment` 即時備援偵測 | Draft |
| 1.6.5 | 2026-12-31 | 上架前最終審查與收尾優化：於 `manifest.json` 宣告 `minimum_chrome_version: "116"` 與 `homepage_url`；移除 `PRIVACY_POLICY.md` 未填寫的範本信箱佔位符並補齊網站過濾與對軸記憶揭露；同步更新 `CHROMEWEBSTORE.md` 中英文刊登文案與權限審查說明；補齊受限系統分頁（`chrome://`、`edge://`）與過濾網站按自動對軸／開啟側欄的防呆保護；自動清除右鍵查詞備援徽章；空白贊助連結自動隱藏按鈕 | Draft |
| 1.6.4 | 2026-12-31 | 預設過濾社群短影音與非學習網站（Facebook / FB Watch / Instagram / Threads / TikTok / X / Twitter / Reddit / Pinterest / LinkedIn / LINE / Dcard / PTT / Shopee），不再於滑 FB Reels 等社群動態時突兀跳出字幕；Popup 新增「目前網站一鍵停用／啟用」開關、側欄設定新增「網站過濾名單」管理介面（即時生效免重整），並同步收緊 DOM 字幕偵測範圍以排除影片框外標題與圖片說明 | Draft |
| 1.6.3 | 2026-12-30 | 修復兩項實測關鍵體驗問題：1. 偵測並友善處理 `Extension context invalidated`（更新或重載擴充後未按 F5 的舊分頁不再白跑「翻譯中…」或顯示英文錯誤，直接於字幕列與查詞卡提示「請按 F5 重新整理頁面」）；2. 根治「原本已同步的字幕按自動對軸反而大偏移（如 -58.6s）」：本機波形對齊新增「最少 2 段人聲檢查 (`countDistinctSpeechBursts`)」、「次高峰唯一性差距門檻 (`peakMargin`)」、「已同步零點保護（禁止邊緣噪點把正確字幕拉偏）」並將盲搜縮至 ±30s；AI 語音比對新增重複台詞就近優先權重；AI 失敗時直接回報真實 API 錯誤訊息，不再靜默退回本機波形亂跳 | Draft |
| 1.6.2 | 2026-12-30 | 根治「拖曳進度條後卡在翻譯中…」並強化自動對軸與診斷回饋：1. 新增單句即時翻譯快車道（`translateUrgentLine`）＋自動重試計時器，拉進度立即優先翻譯當前畫面台詞並清空過期預翻佇列＋320ms 防抖＋單飛併發鎖；2. 批次免費翻譯改以 `clients5.google.com` 原生多 `q=` 陣列為主力（零分隔符污染、不受 `gtx` 429 影響）、將分隔符換成純符號 `\n‖‖‖\n` 並於 429 自動冷卻 5 分鐘；3. 修正 `c1+c2` 跨靜音合併句時間錨定誤差、於本地視窗弱相關時自動啟動全片回退搜尋、Whisper HTTP 400 自動降級重試，並在 Popup／側欄直接顯示實際對軸引擎（Groq／Gemini／OpenAI／本機）與聽到的片段 | Draft |
| 1.6.1 | 2026-12-30 | 修復兩項實測關鍵問題：1. 修復純符號／音符字幕（如 `♪ ♪`、`...`、`?!`）及重試耗盡時卡在「翻譯中…」的問題（無文字字幕直接略過翻譯並隱藏空白譯文行，修正 `isUntranslatedEcho` 誤判純符號）；2. 修復跨網域 iframe 影片站（WMOVIES / VidSrc / 1TapTV 等）在 Popup 顯示「尚未偵測到影片播放器」與按自動對軸找不到播放器的問題（新增 `REGISTER_VIDEO_FRAME`、`storage.session` 記憶與 `PING_VIDEO_FRAME` 主動跨層探測） | Draft |
| 1.6.0 | 2026-12-30 | 自動對軸精準度全面大升級（修復 7 項系統性偏差與誤判）：1. 精準補償 Offscreen / `getUserMedia` 啟動延遲（消除固定 1.0–2.5 秒偏移）與背景計時器抖動；2. Groq／OpenAI Whisper 啟用詞級時間戳（`timestamp_granularities[]=word`）消除開頭靜音偏差與句中起錄錯位；3. 新增跨語言 AI 語音節奏對軸（`ai-vad`，英文配音＋中文字幕也能忽略配樂爆炸精準對軸）；4. 本機 VAD 升級為 FFT 語音頻帶純度加權＋起始邊緣雙重互相關＋z-score 峰度驗證並擴充搜尋至 ±60 秒，杜絕背景噪音亂跳；5. 防止連按自動對軸誤觸假 FPS 漂移；6. 自動善用已填入的任一 AI 金鑰並直接回報靜音或 API 錯誤 | Draft |
| 1.5.7 | 2026-12-30 | 修復 VidSrc（`vidy.st`／WMOVIES 等現代分層播放器）顯示異常：重構 `findPlayerContainer` 跳脫內層 `z-index: 0` 影片圖層陷阱，正確掛載至外層完整播放器容器（如 `.vidy-container`／`#vidy-player-wrapper`）並防呆禁止掛載進 `<video>` 本身；新增 `.vidy-captions`／`.vidy-cue` 原生字幕辨識與隱藏、保護播放器按鈕與選單不被誤藏、擴充 OpenSubtitles／Wyzie 字幕攔截，並將字幕安全底距調至 `max(78px, 11%)` | Draft |
| 1.5.6 | 2026-12-30 | 徹底修復部分台詞出現「譯文行重複顯示英文原文、沒有翻譯」問題：新增未翻譯回傳偵測（`isUntranslatedEcho`）與自動單句重試、加入 `clients5.google.com` 雙端點備援、自動修正來源語言設定與台詞文字系統不符（如殘留日文設定觀看英文電影）、縮減單批翻譯字數避免 URL 截斷、禁止將未翻譯原文寫入快取，並將字幕底部安全留白微調至 `max(72px, 10%)` | Draft |
| 1.5.5 | 2026-12-30 | 工具列移至影片頂部中央懸浮停靠（`.lg-top-dock`），徹底避免任何情況下擋到播放器進度條與控制列；工具列隱藏時停用 `pointer-events` 消除隱形點擊死區；字幕底部加上 `max(64px, 10%)` 安全留白與獨立拖曳手把，滑鼠移至進度條區域時立即自動收起工具列 | Draft |
| 1.5.4 | 2026-12-30 | 全面體檢並修復所有影片與側欄快捷鍵：修復於台詞空檔按 R（重播）／S（慢速）／A（上句）／D（下句）會誤跳回影片開頭第 1 句的重大 Bug；修復按 A/D/R 覆蓋使用者倍速設定（1.25x/1.5x）；支援注音／中文輸入法開啟時免切英文直接觸發快捷鍵；以 Capture 階段攔截防止與原播放器快捷鍵衝突；強化 Shadow DOM 輸入框偵測與連續快按 A/D 步進體驗 | Draft |
| 1.5.3 | 2026-12-30 | 每部影片自動記憶對軸偏移與雙點漂移斜率（重新整理 F5 或下次重開免重對，跨網域 iframe 依頂層頁面記憶，最多保留 200 部）；修復倍速播放（1.25x/1.5x/2.0x）自動對軸偏移、第 3 次以上自動對軸雙點漂移精修、語音／字幕網路逾時防護，以及最佳化原生字幕隱藏的 DOM 掃描效能 | Draft |
| 1.5.2 | 2026-12-30 | 全專案程式碼體檢與 9 項穩定性／記憶體優化：修復 YouTube SPA 切換影片時殘留上一支影片字幕軌與偏移、實作並匯出分段字幕排序去重 `normalizeCues`、修復 Offscreen / 備援 `AudioContext` 休眠靜音、以 `WeakSet` 防止重複綁定 `<video>` 監聽、新增分頁關閉自動釋放記憶體、限制長時快取上限，以及補齊側欄逐字稿鍵盤無障礙操作 | Draft |
| 1.5.1 | 2026-12-30 | 修復側欄即時逐字稿於快進、拖曳進度條或開啟側欄後停止跟隨劇情的 4 項原因（移除長距離平滑捲動誤關自動跟隨、大跳轉改採即時定位＋二次版面校正、支援跳至對話空檔時定位最近台詞、開啟側欄與切換分頁時即時同步目前播放句） | Draft |
| 1.5.0 | 2026-12-30 | 全新「三合一字幕自動矯正」引擎：1. AI 語音文字比對自動對軸（支援免費 Groq Whisper `whisper-large-v3-turbo` / Gemini 音訊 / OpenAI Whisper，±0.1s 精準度）2. 免費離線本機 VAD 人聲波形互相關自動對軸（300–3400Hz 語音頻帶濾波＋MV3 Offscreen 靜默收音不靜音）3. 側欄即時逐字稿每句一鍵「對齊」＋雙點自動計算 FPS 漂移斜率校正（並同步套用於 SRT/VTT 匯出） | Draft |
| 1.4.0 | 2026-12-30 | 旗艦功能大升級：三段遮罩練習（遮譯文／遮原文／雙語全遮）、場景截圖單字卡、主副字幕上下對調與兩行字距微調、JSON 一鍵備份還原（不含 API Key）、SRS 熟練度分色底線與徽章、5 國語系 i18n（繁中／英／日／韓／簡中）、日文漢字假名標註與滑鼠懸停極簡釋義；並強化 Netflix / Disney+ / Max / Prime Video TTML 與分段字幕相容性，以及修復 press4tv.st 等客製播放器原生字幕隱藏 | Draft |
| 1.3.6 | 2026-12-29 | 全面精修 CueTap 圖示為款式 B（無縫湛藍漸層氣泡＋金綠分節彩條），並針對瀏覽器工具列 16/32px 精調 88% 視覺比例與鄰近擴充圖示完美齊平 | Draft |
| 1.3.5 | 2026-12-29 | 新增「滑鼠移到字幕上自動暫停（移開自動續播，Popup 可自由開關）」與「句子文法解析原句旁整句發音喇叭按鈕」 | Draft |
| 1.3.4 | 2026-12-29 | Edge 自動隱藏不支援的 Chrome 內建 AI 選項（Chrome 保留並顯示即時狀態提示）、全專案 7 項防卡頓與低 CPU 優化（MutationObserver 節流過濾、字幕事件委派與 DocumentFragment、側欄逐字稿原地增量更新與 content-visibility、XHR 標頭預濾、背景快取批次寫入） | Draft |
| 1.3.3 | 2026-12-29 | 側欄 AI 設定新增 GroqCloud 免費免綁卡一鍵預設選項（直達金鑰連結與推薦模型）、OpenAI 相容端點自動降級 JSON 容錯、以及清楚的 Chrome 內建 AI 未啟用錯誤提示 | Draft |
| 1.3.2 | 2026-12-28 | 修正工具列點擊後被 focus-within 鎖死不隱藏、新增滑鼠靜止 2.2 秒與跨 iframe 移出自動淡出、支援 Esc 鍵關閉抽屜與詞典彈窗 | Draft |
| 1.3.1 | 2026-12-28 | 強化原生字幕自動隱藏（取消勾選即時還原 textTracks、監聽 track change、補齊 WebKit 容器與主流播放器選擇器、自動隱藏第三方 DOM 字幕）並加入 Buy Me a Coffee / Portaly 贊助入口 | Draft |
| 1.3.0 | 2026-12-28 | 商業級 UI/UX 全面升級：CueTap 品牌色系與 SVG 圖示統一、精簡浮動工具列與「更多」抽屜、Micro HUD 回饋、彈出視窗即時預覽與開關、側欄智慧跟隨逐字稿、SRS 記憶卡進度條／例句標示／鍵盤捷徑、AI Studio 金鑰直達與即時連線測試 | Draft |
| 1.2.0 | 2026-12-28 | 更名為 CueTap、換上 Google 扁平湛藍彩條向量圖示、補齊 16/32/48/128/300 圖示與商店上架資料 | Draft |
| 1.1.2 | 2026-12-27 | 修正 Windows 繁體中文全形句號重疊、強化多層 iframe 全視窗縮放、修正點擊單字自動暫停 | Internal |
| 1.1.0 | 2026-12-27 | 霧面玻璃統一 UI、省額度混合模式、暖夜與自訂主題、還原預設設定、全視窗按鈕 | Internal |
| 1.0.0 | 2026-12-27 | 初版完成（YouTube 與通用影音網站雙語字幕、AI 語境查詞、文法解析、記憶卡側欄） | Internal |
