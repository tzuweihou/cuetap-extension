# CueTap — Firefox Add-ons (AMO) 免費上架指南

Firefox 附加元件商店（[addons.mozilla.org](https://addons.mozilla.org/developers/)，簡稱 **AMO**）**完全免費（$0）**，無須綁定信用卡。

---

## 1. 一鍵打包 Firefox 專用安裝包

於專案根目錄執行：

```bash
node scripts/build-packages.mjs
```

腳本會以單一程式碼庫自動同時產出兩份商店上架包（預設輸出至上一層目錄）：
- `cuetap-v<版本>-chrome-edge.zip`（Chrome Web Store 與 Microsoft Edge Add-ons 共用）
- `cuetap-v<版本>-firefox.zip`（Firefox AMO 專用，自動完成以下轉換）：
  - `background.service_worker` → `background.scripts`（ESM `type: "module"`）
  - `side_panel` → `sidebar_action`（相容 Firefox 側欄）
  - 移除 Chrome 專屬權限（`sidePanel`、`tabCapture`、`offscreen`）與 `offscreen/` 資料夾
  - 補齊 AMO 2025/11 起強制要求之 `browser_specific_settings.gecko`：
    - `id`: `cuetap@tzuweihou.github.io`
    - `strict_min_version`: `140.0`
    - `data_collection_permissions`: `{ "required": ["websiteContent"] }`

---

## 2. 本機 Firefox 測試步驟

1. 開啟 Firefox（桌面版 140+），網址列輸入：`about:debugging#/runtime/this-firefox`
2. 將 `cuetap-v<版本>-firefox.zip` 解壓縮到任一資料夾。
3. 點擊 **「載入暫時附加元件（Load Temporary Add-on…）」**，選取解壓後資料夾內的 `manifest.json`。
4. 點擊瀏覽器右上角 CueTap 圖示：
   - 首次安裝 Firefox MV3 時，頂部會顯示 **「Firefox 首次使用需授權網站權限」** 黃色提示列，點 **「一鍵授權」** 即可核准全站字幕顯示。
   - 點 **「開啟學習中心側欄」** 確認 Firefox 左側／右側學習側欄正常彈出。

---

## 3. 免費上架至 Firefox Add-ons (AMO) 流程

1. 前往 [Firefox Add-on Developer Hub](https://addons.mozilla.org/developers/)，使用免費 Mozilla 帳號登入。
2. 點選 **「提交新的附加元件（Submit a New Add-on）」**：
   - 分發方式選擇 **「在此網站上（On this site / Listed）」**（上架公開商店供所有用戶搜尋安裝）。
3. 上傳 **`cuetap-v<版本>-firefox.zip`**，等待自動驗證（應顯示 0 錯誤）。
4. 系統詢問「**是否需要提交原始碼（Do you need to submit source code?）**」：
   - 選擇 **「否（No）」**——CueTap 全程採用未壓縮、未混淆的純原生 JavaScript，AMO 審查人員可直接閱讀原始碼，審查速度更快。
5. 填寫商店刊登資訊（可直接沿用 `CHROMEWEBSTORE.md` 的中英文簡介與 `store-assets/` 的 4 張 `1280×800` 截圖）：
   - **Homepage URL**：`https://tzuweihou.github.io/CueTap/`
   - **Support URL**：`https://github.com/tzuweihou/cuetap-extension/issues`
   - **Privacy Policy**：貼上 `PRIVACY_POLICY.md` 內容（或附上連結 `https://github.com/tzuweihou/cuetap-extension/blob/main/PRIVACY_POLICY.md`）
   - **License**：`MIT License`
6. 若遇到人工審核備註欄（Notes to Reviewer），可直接貼上：
   > CueTap is a pure vanilla JS Manifest V3 extension with zero bundling or obfuscation. It detects video captions on user-visited sites, translates them via Google Translate public endpoints (or user-supplied Gemini/Groq/OpenAI API keys), and stores vocabulary cards locally in `storage.local`. `websiteContent` is declared in `data_collection_permissions` solely because subtitle text is sent to translation/dictionary/AI endpoints chosen by the user; no analytics, ads, or developer backend servers exist.

---

## 4. Chrome 與 Firefox 唯一功能差異說明

- **雙語字幕、點字查詞、句子精講、懸停暫停、每句暫停／單句循環、學習側欄、SRS 記憶卡、生字本備份**：功能 100% 一致。
- **自動對軸（Auto-Sync）**：Firefox 不支援 Chrome 專屬 `tabCapture` API；CueTap 會自動改以 `video.mozCaptureStream()` 擷取音訊，因此在 YouTube 與同源網站仍可直接自動對軸；若遇到受跨網域 CORS 限制的內嵌播放器，會引導改用側欄「對齊此句」或手動 `±0.5s` 微調。
