# Privacy Policy for CueTap（CueTap 隱私權政策）

Last updated: 2026-12-31

---

## 繁體中文說明

CueTap 重視您的隱私權。本擴充功能採用**本機優先（Local-First）**設計，沒有開發者自建後端伺服器，也不包含任何廣告、追蹤碼或使用行為分析。

### 1. 本機儲存的資料
以下資料僅儲存在您瀏覽器本機的擴充功能儲存空間（`chrome.storage.local` / `chrome.storage.session`）內，不會上傳至開發者：
- 您的外觀與播放偏好設定（語言、主題配色、字體大小、觀看模式、快捷鍵設定與網站過濾名單）。
- 您手動儲存的單字卡、例句、選用場景縮圖、來源影片標題／連結與記憶卡複習進度。
- 您選填的第三方 AI API 金鑰（例如 Google Gemini、GroqCloud 或 OpenAI 相容 API Key）。
- 每部影片的字幕時間軸偏移記憶，以及暫存的字幕翻譯快取與目前播放分頁的雙語逐字稿（工作階段資料於關閉瀏覽器後自動清除）。

### 2. 傳送至外部服務的資料
為了提供雙語翻譯、單字釋義與文法解析功能，當您觀看影片字幕或主動點擊查詢單字／文法時，擴充功能會將**該句字幕文字或您選取的單字**直接由您的瀏覽器傳送至以下對應服務：
- **免費翻譯模式**：Google Translate 公開翻譯端點（[Google 隱私權政策](https://policies.google.com/privacy)）及 Free Dictionary API（[dictionaryapi.dev](https://dictionaryapi.dev/)）。
- **您自行設定的 AI 服務（選用）**：若您在設定中選擇並填入自己的金鑰，文字與您的金鑰僅會直接傳送至您指定的供應商（Google Gemini API、GroqCloud API 或您填寫的 OpenAI 相容端點）。
- **瀏覽器內建 AI（選用）**：完全在您本機裝置上運作，不傳送至外部網路。
- **字幕自動對軸收音（僅在使用者主動點擊時觸發）**：當您主動按下「自動對軸」時，擴充功能僅會暫時擷取目前分頁正在播放的 **10–14 秒影片音訊**，完畢後立即釋放且**絕不於背景錄音或儲存音檔**。免費模式全程於本機離線進行語音波形（VAD）比對，不傳送音訊；僅當您自行設定 Groq / Gemini / OpenAI 金鑰時，才會將該短音訊直接送至您選擇的 AI 供應商進行語音轉文字對軸。

### 3. 資料分享與販售
CueTap **絕不販售、出租或與任何第三方分享**您的資料，也不會將資料用於與雙語字幕及語言學習無關的任何用途。

### 4. 資料保存與刪除
您可以隨時在側欄「生字本」刪除單筆單字、在彈窗點擊「還原預設」、或直接於瀏覽器移除 CueTap 擴充功能，即可立即永久清除所有本機資料。

### 5. 政策更新與聯絡方式
若未來功能調整涉及隱私權政策變更，本頁將同步更新日期。如有任何隱私相關問題或請求，請透過專案支援頁面聯絡開發者：[GitHub Issues](https://github.com/tzuweihou/cuetap-extension/issues)。

---

## English Version

CueTap is built with a **local-first** architecture. We operate no developer-owned backend servers and include no ads, analytics, or user tracking.

### 1. Data Stored Locally
All preferences and study data are stored strictly inside your browser's local extension storage (`chrome.storage.local` and `chrome.storage.session`):
- Subtitle display and playback preferences (languages, themes, font size, watch mode, shortcuts, and your website filter list).
- Flashcards you explicitly save (words, meanings, example sentences, optional scene thumbnail, source video title/URL, and spaced-repetition intervals).
- Optional third-party AI API keys (such as Google Gemini, GroqCloud, or OpenAI-compatible API keys) that you choose to enter.
- Per-video subtitle timing offset memory, plus ephemeral translation cache and active tab transcript (session data cleared when the browser closes).

### 2. Data Transmitted to External Services
To deliver subtitle translation, word definitions, and grammar analysis, CueTap sends only the **subtitle lines, clicked words, or user-highlighted text** directly from your browser to:
- **Free Mode**: Google Translate public endpoint ([Google Privacy Policy](https://policies.google.com/privacy)) and Free Dictionary API ([dictionaryapi.dev](https://dictionaryapi.dev/)).
- **Optional User-Configured AI Providers**: If you opt in and enter your own API key, lookup/grammar prompts are sent directly to the provider you chose (Google Gemini API, GroqCloud API, or your configured OpenAI-compatible endpoint).
- **Built-in Browser AI (Optional)**: Runs entirely on-device without network transmission.
- **Auto-Sync Tab Audio (Strictly User-Initiated)**: Only when you explicitly click "Auto-Sync", CueTap captures a temporary **10–14 second clip** of the active tab's audio and stops immediately afterward (never recorded in the background and never stored). In Free Mode, speech-activity alignment runs 100% locally offline without sending audio anywhere; only if you configured a Groq, Gemini, or OpenAI key is the short clip sent directly to your chosen provider for speech-to-text alignment.

### 3. No Data Sale or Unrelated Use
CueTap does **not** sell, rent, or transfer user data to third parties, and never uses data for advertising, profiling, or purposes unrelated to bilingual subtitle language learning.

### 4. Retention and User Control
You may delete individual flashcards at any time in the Learning Hub, reset preferences from the popup, or uninstall CueTap from your browser to permanently erase all locally stored data.

### 5. Contact
For privacy questions or requests, please open an issue or contact the developer via the official support page: [https://github.com/tzuweihou/cuetap-extension/issues](https://github.com/tzuweihou/cuetap-extension/issues).
