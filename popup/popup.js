import {
  DEFAULT_DISABLED_SITES,
  DEFAULT_SETTINGS,
  SOURCE_LANGUAGES,
  SUBTITLE_DISPLAY_MODES,
  TARGET_LANGUAGES,
  THEMES,
  WATCH_MODES,
  isSiteDisabled,
  normalizeSiteDomain
} from '../shared/constants.js';
import { isDue } from '../shared/srs.js';
import { applyI18n, t } from '../shared/i18n.js';

let currentSettings = { ...DEFAULT_SETTINGS };
let activeSiteHost = '';

const elEnabled = document.getElementById('toggle-enabled');
const elSourceLang = document.getElementById('source-lang');
const elTargetLang = document.getElementById('target-lang');
const elPreviewBox = document.getElementById('preview-box');
const elPreviewOrig = document.getElementById('preview-orig');
const elPreviewTrans = document.getElementById('preview-trans');
const elThemeGroup = document.getElementById('theme-group');
const elCustomPanel = document.getElementById('custom-theme-panel');
const elCustomOrigColor = document.getElementById('custom-orig-color');
const elCustomTransColor = document.getElementById('custom-trans-color');
const elCustomBgColor = document.getElementById('custom-bg-color');
const elCustomBgOpacity = document.getElementById('custom-bg-opacity');
const elCustomBgOpacityVal = document.getElementById('custom-bg-opacity-val');
const elCustomBlur = document.getElementById('custom-blur');
const elCustomBlurVal = document.getElementById('custom-blur-val');
const elModeGroup = document.getElementById('mode-group');
const elDisplayModeGroup = document.getElementById('display-mode-group');
const elFontSize = document.getElementById('font-size');
const elFontSizeVal = document.getElementById('font-size-val');
const elLineGap = document.getElementById('line-gap');
const elLineGapVal = document.getElementById('line-gap-val');
const elSwapOrder = document.getElementById('swap-order');
const elHideNative = document.getElementById('hide-native');
const elAutoPauseHover = document.getElementById('auto-pause-hover');
const elAutoPause = document.getElementById('auto-pause-click');
const elHoverGloss = document.getElementById('hover-gloss');
const elShowFurigana = document.getElementById('show-furigana');
const elStatusDot = document.getElementById('status-dot');
const elStatusText = document.getElementById('status-text');
const elSiteToggleRow = document.getElementById('site-toggle-row');
const elSiteHostLabel = document.getElementById('site-host-label');
const elSiteStateLabel = document.getElementById('site-state-label');
const elSiteToggleBtn = document.getElementById('btn-site-toggle');
const elTabControlsBtn = document.getElementById('tab-btn-controls');
const elTabAppearanceBtn = document.getElementById('tab-btn-appearance');
const elPanelControls = document.getElementById('panel-controls');
const elPanelAppearance = document.getElementById('panel-appearance');
const elVocabStats = document.getElementById('vocab-stats');
const elVocabStatsBtn = document.getElementById('vocab-stats-btn');
const elOpenSidepanel = document.getElementById('open-sidepanel');

function resolveDisplayMode(s) {
  const valid = new Set(SUBTITLE_DISPLAY_MODES.map((m) => m.id));
  if (valid.has(s?.subtitleDisplayMode)) return s.subtitleDisplayMode;
  return s?.showTranslation === false ? 'orig-only' : 'bilingual';
}

function hexToRgb(hex) {
  const clean = String(hex || '#0f172a').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return { r: 15, g: 23, b: 42 };
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function populateSelect(selectEl, items) {
  for (const item of items) {
    const opt = document.createElement('option');
    opt.value = item.code;
    opt.textContent = item.label;
    selectEl.appendChild(opt);
  }
}

function renderPills(container, items, activeId, onPick) {
  if (!container) return;
  while (container.firstChild) container.removeChild(container.firstChild);
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = item.id === activeId ? 'pill active' : 'pill';
    btn.textContent = item.label;
    if (item.desc) btn.title = item.desc;
    btn.addEventListener('click', () => onPick(item.id));
    container.appendChild(btn);
  }
}

async function savePatch(patch) {
  currentSettings = { ...currentSettings, ...patch };
  await chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', payload: patch });
  syncUI();
}

function updateLivePreview(resolvedTheme) {
  if (!elPreviewBox) return;
  const displayMode = resolveDisplayMode(currentSettings);
  elPreviewBox.dataset.theme = resolvedTheme;
  elPreviewBox.dataset.display = displayMode;
  elPreviewBox.classList.toggle('swap-order', Boolean(currentSettings.swapSubtitleOrder));
  const scaledSize = Math.max(10.5, Math.min(16, (currentSettings.fontSize || 22) * 0.59));
  const scaledGap = Math.max(0, Math.min(12, Number(currentSettings.subtitleLineGap ?? 4) * 0.65));
  elPreviewBox.style.setProperty('--pv-size', `${scaledSize.toFixed(1)}px`);
  elPreviewBox.style.setProperty('--pv-gap', `${scaledGap.toFixed(1)}px`);
  elPreviewOrig?.classList.toggle('hidden', displayMode === 'trans-only');
  elPreviewTrans?.classList.toggle('hidden', displayMode === 'orig-only');

  const rgb = hexToRgb(currentSettings.customBgColor || '#0f172a');
  const alpha = Math.max(0, Math.min(90, Number(currentSettings.customBgOpacity ?? 52))) / 100;
  const blur = alpha === 0 ? 0 : Math.min(24, Number(currentSettings.customBlur ?? 20) * 0.7);
  elPreviewBox.style.setProperty('--pv-bg', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha.toFixed(2)})`);
  elPreviewBox.style.setProperty('--pv-border', alpha === 0 ? 'transparent' : 'rgba(255, 255, 255, 0.16)');
  elPreviewBox.style.setProperty('--pv-blur', `${blur.toFixed(0)}px`);
  elPreviewBox.style.setProperty('--pv-orig', currentSettings.customOrigColor || '#ffffff');
  elPreviewBox.style.setProperty('--pv-trans', currentSettings.customTransColor || '#bae6fd');
}

function syncUI() {
  elEnabled.checked = Boolean(currentSettings.enabled);
  elSourceLang.value = currentSettings.sourceLang || 'auto';
  elTargetLang.value = currentSettings.targetLang || 'zh-TW';
  elFontSize.value = String(currentSettings.fontSize || 22);
  elFontSizeVal.textContent = `${currentSettings.fontSize || 22}px`;
  const gapVal = Number(currentSettings.subtitleLineGap ?? 4);
  if (elLineGap) {
    elLineGap.value = String(gapVal);
    elLineGapVal.textContent = `${gapVal}px`;
  }
  if (elSwapOrder) elSwapOrder.checked = Boolean(currentSettings.swapSubtitleOrder);
  elHideNative.checked = Boolean(currentSettings.hideNativeSubtitles);
  if (elAutoPauseHover) elAutoPauseHover.checked = Boolean(currentSettings.autoPauseOnSubtitleHover);
  elAutoPause.checked = Boolean(currentSettings.autoPauseOnWordClick);
  if (elHoverGloss) elHoverGloss.checked = Boolean(currentSettings.hoverQuickGloss);
  if (elShowFurigana) elShowFurigana.checked = Boolean(currentSettings.showFurigana);

  const resolvedTheme =
    currentSettings.theme === 'comic' || currentSettings.theme === 'high-contrast'
      ? 'amber'
      : currentSettings.theme || 'classic';
  const activeWatchMode =
    currentSettings.watchMode === 'auto-pause' || currentSettings.watchMode === 'repeat'
      ? currentSettings.watchMode
      : 'normal';
  const activeDisplayMode = resolveDisplayMode(currentSettings);

  renderPills(elThemeGroup, THEMES, resolvedTheme, (theme) => savePatch({ theme }));
  renderPills(elModeGroup, WATCH_MODES, activeWatchMode, (watchMode) =>
    savePatch({ watchMode })
  );
  renderPills(elDisplayModeGroup, SUBTITLE_DISPLAY_MODES, activeDisplayMode, (subtitleDisplayMode) =>
    savePatch({
      subtitleDisplayMode,
      showTranslation:
        subtitleDisplayMode === 'bilingual' ||
        subtitleDisplayMode === 'blur-trans' ||
        subtitleDisplayMode === 'trans-only'
    })
  );

  if (elCustomPanel) {
    elCustomPanel.classList.toggle('hidden', resolvedTheme !== 'custom');
    elCustomOrigColor.value = currentSettings.customOrigColor || '#ffffff';
    elCustomTransColor.value = currentSettings.customTransColor || '#bae6fd';
    elCustomBgColor.value = currentSettings.customBgColor || '#0f172a';
    const op = currentSettings.customBgOpacity ?? 52;
    const bl = currentSettings.customBlur ?? 20;
    elCustomBgOpacity.value = String(op);
    elCustomBgOpacityVal.textContent = `${op}%`;
    elCustomBlur.value = String(bl);
    elCustomBlurVal.textContent = `${bl}px`;
  }

  updateLivePreview(resolvedTheme);
}

const elHostPermBanner = document.getElementById('host-perm-banner');
const elGrantHostPermBtn = document.getElementById('btn-grant-host-perm');
const HOST_ORIGINS = ['http://*/*', 'https://*/*'];

async function checkHostPermissions() {
  if (!elHostPermBanner || !chrome.permissions?.contains) return true;
  try {
    const granted = await chrome.permissions.contains({ origins: HOST_ORIGINS });
    elHostPermBanner.classList.toggle('hidden', Boolean(granted));
    return Boolean(granted);
  } catch {
    elHostPermBanner.classList.add('hidden');
    return true;
  }
}

elGrantHostPermBtn?.addEventListener('click', () => {
  if (!chrome.permissions?.request) return;
  // Must invoke permissions.request synchronously inside click user gesture (Firefox MV3 requirement)
  Promise.resolve(chrome.permissions.request({ origins: HOST_ORIGINS }))
    .then(async (granted) => {
      if (granted) {
        elHostPermBanner?.classList.add('hidden');
        await checkActiveTabStatus();
      }
    })
    .catch(() => {});
});

function openSidePanel(targetTab = '') {
  try {
    const fxSidebar = globalThis.browser?.sidebarAction;
    if (fxSidebar && typeof fxSidebar.open === 'function') {
      // Firefox requires sidebarAction.open() to run synchronously inside the click user gesture
      if (targetTab) {
        chrome.runtime.sendMessage({ type: 'SET_SIDEPANEL_TAB', tab: targetTab }).catch(() => {});
      }
      Promise.resolve(fxSidebar.open())
        .then(() => window.close())
        .catch(() => {});
      return;
    }
    (async () => {
      if (targetTab) {
        await chrome.runtime.sendMessage({ type: 'SET_SIDEPANEL_TAB', tab: targetTab });
      }
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.windowId != null && chrome.sidePanel && typeof chrome.sidePanel.open === 'function') {
        await chrome.sidePanel.open({ windowId: tab.windowId });
        window.close();
      }
    })().catch(() => {});
  } catch {
    // Ignore if browser restricts sidePanel/sidebarAction on current special page
  }
}

function updateSiteToggleUI() {
  if (!elSiteToggleRow || !elSiteHostLabel || !elSiteToggleBtn) return;
  if (!activeSiteHost) {
    elSiteToggleRow.classList.add('hidden');
    return;
  }
  const disabled = isSiteDisabled(activeSiteHost, currentSettings.disabledSites);
  elSiteToggleRow.classList.remove('hidden');
  elSiteToggleRow.classList.toggle('is-disabled', disabled);
  elSiteHostLabel.textContent = activeSiteHost;
  elSiteToggleBtn.checked = !disabled;
  if (elSiteStateLabel) {
    elSiteStateLabel.textContent = disabled ? '已略過此站' : '此網站啟用';
  }
}

function setActivePopupTab(tab) {
  const showAppearance = tab === 'appearance';
  elTabControlsBtn?.classList.toggle('active', !showAppearance);
  elTabAppearanceBtn?.classList.toggle('active', showAppearance);
  elTabControlsBtn?.setAttribute('aria-selected', String(!showAppearance));
  elTabAppearanceBtn?.setAttribute('aria-selected', String(showAppearance));
  elPanelControls?.classList.toggle('hidden', showAppearance);
  elPanelAppearance?.classList.toggle('hidden', !showAppearance);
}

async function checkActiveTabStatus() {
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeSiteHost = normalizeSiteDomain(activeTab?.url || '');
    updateSiteToggleUI();

    if (activeSiteHost && isSiteDisabled(activeSiteHost, currentSettings.disabledSites)) {
      elStatusDot.classList.remove('active');
      elStatusDot.classList.add('filtered');
      elStatusText.textContent = `已略過 ${activeSiteHost}（不顯示字幕）`;
      return;
    }
    elStatusDot.classList.remove('filtered');

    const resp = await chrome.runtime.sendMessage({ type: 'GET_ACTIVE_TRANSCRIPT' });
    if (resp?.ok && resp.transcript && resp.transcript.tabId === activeTab?.id && resp.transcript.cues?.length) {
      elStatusDot.classList.add('active');
      elStatusText.textContent = `已連線 · ${resp.transcript.trackLabel || '字幕軌'}（${resp.transcript.cues.length} 句）`;
      return;
    }

    if (activeTab?.id != null) {
      const frameResp = await chrome.runtime
        .sendMessage({ type: 'GET_ACTIVE_FRAME_STATUS', tabId: activeTab.id })
        .catch(() => null);
      if (frameResp?.hasVideo) {
        elStatusDot.classList.add('active');
        elStatusText.textContent = `已偵測影片 · ${frameResp.activeTrackLabel}`;
        return;
      }
    }

    elStatusDot.classList.remove('active');
    elStatusText.textContent = t('statusIdle', '播放 YouTube 或任一有字幕影片即可啟用');
  } catch {
    elStatusText.textContent = t('statusError', '請於影音分頁播放影片以偵測字幕');
  }
}

async function loadVocabStats() {
  const resp = await chrome.runtime.sendMessage({ type: 'GET_VOCAB' });
  if (resp?.ok && Array.isArray(resp.vocab)) {
    const total = resp.vocab.length;
    const due = resp.vocab.filter((c) => isDue(c)).length;
    elVocabStats.textContent =
      due > 0 ? `${due} 張待複習 · 共 ${total} 字` : `已存 ${total} 個單字`;
  }
}

async function init() {
  applyI18n(document);
  populateSelect(elSourceLang, SOURCE_LANGUAGES);
  populateSelect(elTargetLang, TARGET_LANGUAGES);

  elTabControlsBtn?.addEventListener('click', () => setActivePopupTab('controls'));
  elTabAppearanceBtn?.addEventListener('click', () => setActivePopupTab('appearance'));

  const resp = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
  if (resp?.ok && resp.settings) {
    currentSettings = { ...DEFAULT_SETTINGS, ...resp.settings };
  }
  syncUI();

  let pendingSliderPatch = {};
  let sliderSaveTimer = null;

  function flushPendingSliderPatch() {
    if (sliderSaveTimer) {
      clearTimeout(sliderSaveTimer);
      sliderSaveTimer = null;
    }
    const keys = Object.keys(pendingSliderPatch);
    if (!keys.length) return;
    const batch = pendingSliderPatch;
    pendingSliderPatch = {};
    chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', payload: batch }).catch(() => {});
  }

  function savePatchDebounced(patch) {
    currentSettings = { ...currentSettings, ...patch };
    Object.assign(pendingSliderPatch, patch);
    const resolvedTheme =
      currentSettings.theme === 'comic' || currentSettings.theme === 'high-contrast'
        ? 'amber'
        : currentSettings.theme || 'classic';
    updateLivePreview(resolvedTheme);
    if (sliderSaveTimer) clearTimeout(sliderSaveTimer);
    sliderSaveTimer = setTimeout(flushPendingSliderPatch, 120);
  }

  window.addEventListener('pagehide', flushPendingSliderPatch);

  elEnabled.addEventListener('change', () => savePatch({ enabled: elEnabled.checked }));
  elSourceLang.addEventListener('change', () => savePatch({ sourceLang: elSourceLang.value }));
  elTargetLang.addEventListener('change', () => savePatch({ targetLang: elTargetLang.value }));
  elFontSize.addEventListener('input', () => {
    const val = Number(elFontSize.value);
    elFontSizeVal.textContent = `${val}px`;
    savePatchDebounced({ fontSize: val });
  });
  elFontSize.addEventListener('change', flushPendingSliderPatch);
  elLineGap?.addEventListener('input', () => {
    const val = Number(elLineGap.value);
    elLineGapVal.textContent = `${val}px`;
    savePatchDebounced({ subtitleLineGap: val });
  });
  elLineGap?.addEventListener('change', flushPendingSliderPatch);
  elSwapOrder?.addEventListener('change', () =>
    savePatch({ swapSubtitleOrder: elSwapOrder.checked })
  );
  elHideNative.addEventListener('change', () => savePatch({ hideNativeSubtitles: elHideNative.checked }));
  elAutoPauseHover?.addEventListener('change', () =>
    savePatch({ autoPauseOnSubtitleHover: elAutoPauseHover.checked })
  );
  elAutoPause.addEventListener('change', () =>
    savePatch({ autoPauseOnWordClick: elAutoPause.checked })
  );
  elHoverGloss?.addEventListener('change', () =>
    savePatch({ hoverQuickGloss: elHoverGloss.checked })
  );
  elShowFurigana?.addEventListener('change', () =>
    savePatch({ showFurigana: elShowFurigana.checked })
  );

  if (elCustomOrigColor) {
    elCustomOrigColor.addEventListener('input', () =>
      savePatchDebounced({ customOrigColor: elCustomOrigColor.value })
    );
    elCustomOrigColor.addEventListener('change', flushPendingSliderPatch);
    elCustomTransColor.addEventListener('input', () =>
      savePatchDebounced({ customTransColor: elCustomTransColor.value })
    );
    elCustomTransColor.addEventListener('change', flushPendingSliderPatch);
    elCustomBgColor.addEventListener('input', () =>
      savePatchDebounced({ customBgColor: elCustomBgColor.value })
    );
    elCustomBgColor.addEventListener('change', flushPendingSliderPatch);
    elCustomBgOpacity.addEventListener('input', () => {
      const val = Number(elCustomBgOpacity.value);
      elCustomBgOpacityVal.textContent = `${val}%`;
      savePatchDebounced({ customBgOpacity: val });
    });
    elCustomBgOpacity.addEventListener('change', flushPendingSliderPatch);
    elCustomBlur.addEventListener('input', () => {
      const val = Number(elCustomBlur.value);
      elCustomBlurVal.textContent = `${val}px`;
      savePatchDebounced({ customBlur: val });
    });
    elCustomBlur.addEventListener('change', flushPendingSliderPatch);
  }

  elOpenSidepanel.addEventListener('click', () => openSidePanel());
  elVocabStatsBtn?.addEventListener('click', () => openSidePanel('review'));
  document.getElementById('btn-support-dev')?.addEventListener('click', () => openSidePanel('settings'));

  const elAutoSyncBtn = document.getElementById('btn-auto-sync');
  const elAutoSyncLabel = document.getElementById('auto-sync-label');
  const elSyncFeedback = document.getElementById('sync-feedback');

  const showSyncFeedback = (text, variant = '') => {
    if (!elSyncFeedback) return;
    if (!text) {
      elSyncFeedback.className = 'sync-feedback hidden';
      elSyncFeedback.textContent = '';
      return;
    }
    elSyncFeedback.textContent = text;
    elSyncFeedback.className = `sync-feedback${variant ? ' ' + variant : ''}`;
  };

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'AUTO_SYNC_STATUS') return;
    if (msg.state === 'capturing') {
      if (elAutoSyncBtn) elAutoSyncBtn.disabled = true;
      if (elAutoSyncLabel) elAutoSyncLabel.textContent = `收音中(${msg.durationSec || 12}s)`;
      showSyncFeedback('正在靜默聆聽影片對話，請保持影片正常播放…');
    } else if (msg.state === 'analyzing') {
      if (elAutoSyncLabel) elAutoSyncLabel.textContent = '比對中…';
      showSyncFeedback('正在比對語音與字幕時間軸…');
    }
  });

  elAutoSyncBtn?.addEventListener('click', async () => {
    elAutoSyncBtn.disabled = true;
    if (elAutoSyncLabel) elAutoSyncLabel.textContent = '收音中…';
    showSyncFeedback('正在背景靜默收音 12 秒，可繼續正常播放…');
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const resp = await chrome.runtime.sendMessage({
        type: 'RUN_AUTO_SYNC',
        tabId: tab?.id
      });
      if (resp?.ok) {
        const sign = resp.offsetSec >= 0 ? '+' : '';
        const providerName =
          resp.provider === 'groq'
            ? 'Groq'
            : resp.provider === 'gemini'
            ? 'Gemini'
            : resp.provider === 'openai'
            ? 'OpenAI'
            : '本機';
        const cueNote = resp.lockedCueCount >= 2 ? `·${resp.lockedCueCount}句` : '';
        const modeTag =
          resp.method === 'ai-stt'
            ? `${providerName}${resp.wordAnchored ? `詞級${cueNote}` : resp.acousticRefined ? '語音+聲學' : '語音'}`
            : resp.method === 'ai-vad'
            ? `${providerName}節奏`
            : '本機波形';
        const sample = resp.matchedText ? ` · "${resp.matchedText.slice(0, 18)}…"` : '';
        if (resp.alreadySynced) {
          showSyncFeedback(`目前字幕已同步（偏差 ${sign}${resp.offsetSec.toFixed(1)}s · ${modeTag}${sample}）✓`, 'ok');
        } else {
          showSyncFeedback(`已矯正 ${sign}${resp.offsetSec.toFixed(1)}s（${modeTag}${sample}）✓`, 'ok');
        }
      } else {
        showSyncFeedback(resp?.error || '自動對軸失敗，請改用側欄「對齊此句」', 'err');
      }
    } catch (err) {
      showSyncFeedback(`自動對軸失敗：${err?.message || String(err)}`, 'err');
    } finally {
      elAutoSyncBtn.disabled = false;
      if (elAutoSyncLabel) elAutoSyncLabel.textContent = t('autoSyncBtn', '自動對軸');
    }
  });

  const elResetBtn = document.getElementById('btn-reset-defaults');
  let resetConfirmTimer = null;
  let resetArmed = false;

  if (elResetBtn) {
    elResetBtn.addEventListener('click', async () => {
      if (!resetArmed) {
        resetArmed = true;
        elResetBtn.classList.add('confirming');
        elResetBtn.classList.remove('done');
        elResetBtn.textContent = t('resetConfirm', '確認還原？');
        clearTimeout(resetConfirmTimer);
        resetConfirmTimer = setTimeout(() => {
          resetArmed = false;
          elResetBtn.classList.remove('confirming');
          elResetBtn.textContent = t('resetDefaultsBtn', '還原預設');
        }, 3500);
        return;
      }

      clearTimeout(resetConfirmTimer);
      resetArmed = false;
      elResetBtn.classList.remove('confirming');

      const resetPatch = {
        enabled: DEFAULT_SETTINGS.enabled,
        disabledSites: [...DEFAULT_DISABLED_SITES],
        sourceLang: DEFAULT_SETTINGS.sourceLang,
        targetLang: DEFAULT_SETTINGS.targetLang,
        showTranslation: DEFAULT_SETTINGS.showTranslation,
        subtitleDisplayMode: DEFAULT_SETTINGS.subtitleDisplayMode,
        hideNativeSubtitles: DEFAULT_SETTINGS.hideNativeSubtitles,
        theme: DEFAULT_SETTINGS.theme,
        customOrigColor: DEFAULT_SETTINGS.customOrigColor,
        customTransColor: DEFAULT_SETTINGS.customTransColor,
        customBgColor: DEFAULT_SETTINGS.customBgColor,
        customBgOpacity: DEFAULT_SETTINGS.customBgOpacity,
        customBlur: DEFAULT_SETTINGS.customBlur,
        watchMode: DEFAULT_SETTINGS.watchMode,
        fontSize: DEFAULT_SETTINGS.fontSize,
        translationScale: DEFAULT_SETTINGS.translationScale,
        swapSubtitleOrder: DEFAULT_SETTINGS.swapSubtitleOrder,
        subtitleLineGap: DEFAULT_SETTINGS.subtitleLineGap,
        autoPauseOnWordClick: DEFAULT_SETTINGS.autoPauseOnWordClick,
        autoPauseOnSubtitleHover: DEFAULT_SETTINGS.autoPauseOnSubtitleHover,
        hoverQuickGloss: DEFAULT_SETTINGS.hoverQuickGloss,
        showFurigana: DEFAULT_SETTINGS.showFurigana,
        shortcutsEnabled: DEFAULT_SETTINGS.shortcutsEnabled,
        slowPlaybackRate: DEFAULT_SETTINGS.slowPlaybackRate,
        subtitleUseFreeEngine: DEFAULT_SETTINGS.subtitleUseFreeEngine
      };

      await savePatch(resetPatch);
      await checkActiveTabStatus();
      elResetBtn.classList.add('done');
      elResetBtn.textContent = t('resetDone', '已還原 ✓');
      setTimeout(() => {
        elResetBtn.classList.remove('done');
        elResetBtn.textContent = t('resetDefaultsBtn', '還原預設');
      }, 2000);
    });
  }

  elSiteToggleBtn?.addEventListener('change', async () => {
    if (!activeSiteHost) return;
    const list = Array.isArray(currentSettings.disabledSites)
      ? [...currentSettings.disabledSites]
      : [...DEFAULT_DISABLED_SITES];
    const shouldEnable = elSiteToggleBtn.checked;
    let nextList;
    if (shouldEnable) {
      nextList = list.filter((entry) => {
        const norm = normalizeSiteDomain(entry);
        return norm && activeSiteHost !== norm && !activeSiteHost.endsWith(`.${norm}`);
      });
    } else {
      nextList = [...new Set([...list, activeSiteHost])];
    }
    await savePatch({ disabledSites: nextList });
    await checkActiveTabStatus();
  });

  await Promise.all([checkHostPermissions(), checkActiveTabStatus(), loadVocabStats()]);
}

init();
