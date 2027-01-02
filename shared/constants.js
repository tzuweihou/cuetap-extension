export const STORAGE_KEYS = {
  SETTINGS: 'cuetap_settings',
  VOCAB: 'cuetap_vocab',
  TRANSCRIPT_SESSION: 'cuetap_active_transcript',
  VIDEO_SYNCS: 'cuetap_video_syncs_v1'
};

export const LEGACY_STORAGE_KEYS = {
  SETTINGS: 'lingoglass_settings',
  VOCAB: 'lingoglass_vocab'
};

export const DEFAULT_DISABLED_SITES = [
  'facebook.com',
  'fb.watch',
  'instagram.com',
  'threads.net',
  'threads.com',
  'tiktok.com',
  'x.com',
  'twitter.com',
  'reddit.com',
  'pinterest.com',
  'linkedin.com',
  'line.me',
  'dcard.tw',
  'ptt.cc',
  'shopee.tw'
];

export function normalizeSiteDomain(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s.includes('://')) {
    try {
      s = new URL(s).hostname.toLowerCase();
    } catch {
      return '';
    }
  } else {
    s = s.split('/')[0].split(':')[0].trim();
  }
  s = s.replace(/^\.+|\.+$/g, '').replace(/^www\./, '');
  if (!s || !/^[a-z0-9.-]+$/.test(s) || !s.includes('.')) return '';
  return s;
}

export function isSiteDisabled(hostOrUrl, disabledSites) {
  const list = Array.isArray(disabledSites) ? disabledSites : DEFAULT_DISABLED_SITES;
  if (!list.length) return false;
  const host = normalizeSiteDomain(hostOrUrl);
  if (!host) return false;
  for (const rawEntry of list) {
    const entry = normalizeSiteDomain(rawEntry);
    if (!entry) continue;
    if (host === entry || host.endsWith(`.${entry}`)) return true;
  }
  return false;
}

export const DEFAULT_SETTINGS = {
  enabled: true,
  disabledSites: [...DEFAULT_DISABLED_SITES],
  sourceLang: 'auto',
  targetLang: 'zh-TW',
  showTranslation: true,
  subtitleDisplayMode: 'bilingual', // bilingual | orig-only | trans-only | hidden
  hideNativeSubtitles: true,
  theme: 'classic', // 'classic' | 'cinema' | 'amber' | 'custom'
  customOrigColor: '#ffffff',
  customTransColor: '#bae6fd',
  customBgColor: '#0f172a',
  customBgOpacity: 52,
  customBlur: 20,
  watchMode: 'normal', // 'normal' | 'auto-pause' | 'repeat' | 'blur-trans' | 'blur-orig' | 'listening'
  fontSize: 22,
  translationScale: 0.82,
  swapSubtitleOrder: false,
  subtitleLineGap: 4,
  autoPauseOnWordClick: true,
  autoPauseOnSubtitleHover: true,
  hoverQuickGloss: true,
  showFurigana: true,
  shortcutsEnabled: true,
  slowPlaybackRate: 0.72,
  aiProvider: 'free', // 'free' | 'gemini' | 'groq' | 'openai' | 'chrome-ai'
  subtitleUseFreeEngine: true,
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  groqApiKey: '',
  groqModel: 'openai/gpt-oss-20b',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'gpt-4o-mini'
};

export const TARGET_LANGUAGES = [
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'zh-CN', label: '简体中文' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'th', label: 'ไทย' }
];

export const SOURCE_LANGUAGES = [
  { code: 'auto', label: '自動偵測' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'zh', label: '中文' },
  { code: 'it', label: 'Italiano' },
  { code: 'pt', label: 'Português' },
  { code: 'ru', label: 'Русский' }
];

export const THEMES = [
  { id: 'classic', label: '經典' },
  { id: 'cinema', label: '影院' },
  { id: 'amber', label: '暖夜' },
  { id: 'custom', label: '自訂' }
];

export const WATCH_MODES = [
  { id: 'normal', label: '一般', desc: '正常連續播放影片' },
  { id: 'auto-pause', label: '每句暫停', desc: '每句台詞結束自動暫停，方便跟讀' },
  { id: 'repeat', label: '單句循環', desc: '反覆播放目前這一句台詞' }
];

export const SUBTITLE_DISPLAY_MODES = [
  { id: 'bilingual', short: '雙', label: '雙語', desc: '同時顯示外語原文與中文譯文' },
  { id: 'blur-trans', short: '霧', label: '遮譯文', desc: '譯文毛玻璃模糊防劇透，滑鼠移入即顯示答案' },
  { id: 'orig-only', short: '原', label: '僅原文', desc: '僅顯示外語原文，無譯文干擾' },
  { id: 'trans-only', short: '譯', label: '僅譯文', desc: '僅顯示中文譯文' },
  { id: 'hidden', short: '隱', label: '隱藏', desc: '暫時隱藏字幕框（滑鼠移至頂部可隨時開啟）' }
];

// Live sponsor links; empty strings auto-hide the corresponding button
export const SUPPORT_LINKS = {
  buyMeACoffee: '',
  portaly: 'https://portaly.cc/cuetap/support',
  website: 'https://tzuweihou.github.io/CueTap/',
  github: 'https://github.com/tzuweihou/cuetap-extension'
};
