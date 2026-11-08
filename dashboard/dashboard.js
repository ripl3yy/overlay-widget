/**
 * dashboard.js
 *
 * Simple / Advanced mode split:
 *   - Simple tab: layout presets, theme, accent color, Magic Colors, Cover
 *     Blur, Hide on Pause, Spin toggle — everything a first-time setup needs.
 *   - Advanced tab: the same layout presets (mirrored) PLUS fine sliders,
 *     individual text colors, font pairing, vinyl speed, transition style,
 *     pulse dot, and raw per-profile CSS injection.
 *   - Presets set the underlying config values silently regardless of mode;
 *     Advanced mode just surfaces what was set so it can be tweaked further.
 *   - A few controls exist in both tabs (accent color, vinyl spin, hide on
 *     pause) — these are "mirrored": editing either one updates both via
 *     data-mirror, so they never drift out of sync.
 *
 * Preview: postMessage sends instant updates to the iframe before Save.
 * Save: POSTs to server → saves to disk → SSE-broadcasts to real OBS widget.
 */

// ── Preset definitions ────────────────────────────────────────────────────────
const PRESETS = [
  {
    id: 'standard', label: 'Standard',
    values: {
      layout: 'standard',
      widgetWidth: 400, artSize: 72, borderRadius: 14, padding: 14,
      artShape: 'circle', artGlow: true, vinylSpin: true, waveformEnabled: true,
    },
    thumb: `<svg viewBox="0 0 80 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="1" y="1" width="78" height="30" rx="3" fill="#16161F" stroke="rgba(255,255,255,.08)"/>
      <circle cx="17" cy="16" r="8" fill="rgba(29,185,84,.15)" stroke="rgba(29,185,84,.35)" stroke-width=".75"/>
      <circle cx="17" cy="16" r="12" stroke="rgba(29,185,84,.10)" stroke-width=".5" fill="none"/>
      <circle cx="17" cy="16" r="2" fill="rgba(255,255,255,.18)"/>
      <rect x="30" y="9" width="32" height="3" rx="1.5" fill="rgba(255,255,255,.28)"/>
      <rect x="30" y="15" width="22" height="2.5" rx="1.25" fill="rgba(255,255,255,.13)"/>
      <rect x="30" y="22" width="42" height="2" rx="1" fill="rgba(255,255,255,.06)"/>
      <rect x="30" y="22" width="18" height="2" rx="1" fill="#1DB954" opacity=".7"/>
    </svg>`,
  },
  {
    id: 'compact', label: 'Compact',
    values: {
      layout: 'compact',
      widgetWidth: 360, artSize: 56, borderRadius: 10, padding: 8,
      artShape: 'circle', artGlow: false, vinylSpin: false, waveformEnabled: true,
    },
    thumb: `<svg viewBox="0 0 80 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="1" y="1" width="78" height="30" rx="3" fill="#16161F" stroke="rgba(255,255,255,.08)"/>
      <rect x="8" y="11.5" width="19" height="3.5" rx="1.75" fill="rgba(255,255,255,.3)"/>
      <circle cx="31" cy="13.25" r="1.25" fill="rgba(255,255,255,.22)"/>
      <rect x="34" y="12" width="12" height="2.5" rx="1.25" fill="rgba(255,255,255,.15)"/>
      <rect x="50" y="9" width="23" height="14" rx="7" fill="rgba(255,255,255,.06)"/>
      <rect x="50" y="9" width="13" height="14" rx="7" fill="#1DB954" opacity=".65"/>
    </svg>`,
  },
  {
    id: 'minimal', label: 'Minimal',
    values: {
      layout: 'minimal',
      widgetWidth: 360, artSize: 60, borderRadius: 8, padding: 12,
      artShape: 'rounded', artGlow: false, vinylSpin: false, waveformEnabled: true,
    },
    thumb: `<svg viewBox="0 0 80 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="5" y="2" width="70" height="28" rx="2" fill="#16161F" stroke="rgba(255,255,255,.08)"/>
      <rect x="11" y="7" width="18" height="18" rx="3.5" fill="rgba(255,255,255,.05)" stroke="rgba(255,255,255,.18)" stroke-width=".5"/>
      <rect x="35" y="9" width="32" height="4" rx="2" fill="rgba(255,255,255,.28)"/>
      <rect x="35" y="16" width="21" height="3" rx="1.5" fill="rgba(255,255,255,.13)"/>
      <rect x="35" y="25" width="35" height="1.5" rx=".75" fill="rgba(255,255,255,.05)"/>
      <rect x="35" y="25" width="14" height="1.5" rx=".75" fill="#1DB954" opacity=".55"/>
    </svg>`,
  },
  {
    id: 'wide', label: 'Wide',
    values: {
      layout: 'wide',
      widgetWidth: 480, artSize: 80, borderRadius: 16, padding: 16,
      artShape: 'circle', artGlow: true, vinylSpin: true, waveformEnabled: true,
    },
    thumb: `<svg viewBox="0 0 80 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="1" y="1" width="78" height="30" rx="4" fill="#16161F" stroke="rgba(255,255,255,.08)"/>
      <circle cx="14" cy="13" r="9" fill="rgba(29,185,84,.15)" stroke="rgba(29,185,84,.35)" stroke-width=".75"/>
      <circle cx="14" cy="13" r="2.5" fill="rgba(255,255,255,.18)"/>
      <rect x="27" y="6.5" width="11" height="2" rx="1" fill="rgba(29,185,84,.45)"/>
      <rect x="27" y="11" width="44" height="3.5" rx="1.75" fill="rgba(255,255,255,.28)"/>
      <rect x="27" y="17" width="28" height="2.5" rx="1.25" fill="rgba(255,255,255,.13)"/>
      <rect x="6" y="26.5" width="68" height="3" rx="1.5" fill="rgba(255,255,255,.05)"/>
      <rect x="6" y="26.5" width="30" height="3" rx="1.5" fill="#1DB954" opacity=".65"/>
    </svg>`,
  },
];

// ── Theme presets ─────────────────────────────────────────────────────────────
const DARK_THEME = {
  bgCard:        'rgba(10, 10, 15, 0.90)',
  textPrimary:   '#ECEDF2',
  textSecondary: '#68687A',
  colorMode:     'dark',
};

const LIGHT_THEME = {
  bgCard:        'rgba(245, 246, 250, 0.95)',
  textPrimary:   '#18182a',
  textSecondary: '#5a5a6e',
  colorMode:     'light',
};

// ── State ─────────────────────────────────────────────────────────────────────
let profiles        = [];
let activeProfileId = '';
let savedConfig     = {};
let pendingConfig   = {};
let isDirty         = false;
let currentMode     = 'simple';   // 'simple' | 'advanced'
let fontPairings    = [];         // [{ id, label }] from /font-pairings

// Server-level settings (Songify integration etc.) — not per-profile
let serverSettings  = { songifyEnabled: false, songifyPort: 65530 };
let songifyStatusInterval = null;

// ── DOM refs ──────────────────────────────────────────────────────────────────
const profileTabsEl   = document.getElementById('profile-tabs');
const btnNewProfile    = document.getElementById('btn-new-profile');
const profileUrlEl     = document.getElementById('profile-url');
const btnCopyUrl       = document.getElementById('btn-copy-url');
const presetGridEl     = document.getElementById('preset-grid');
const presetGridAdvEl  = document.getElementById('preset-grid-adv');
const previewFrameEl   = document.getElementById('preview-frame');
const previewIframe    = document.getElementById('preview-iframe');
const btnSave          = document.getElementById('btn-save');
const btnReset         = document.getElementById('btn-reset');
const toastEl          = document.getElementById('toast');
const modePanelSimple  = document.getElementById('mode-panel-simple');
const modePanelAdvanced= document.getElementById('mode-panel-advanced');
const fontSelectEl     = document.getElementById('font-pairing-select');
const customCssEl      = document.getElementById('custom-css-input');

// Modal
const modalOverlay = document.getElementById('modal-overlay');
const modalNameEl  = document.getElementById('new-profile-name');
const modalBaseEl  = document.getElementById('new-profile-base');
const modalConfirm = document.getElementById('modal-confirm');
const modalCancel  = document.getElementById('modal-cancel');
const modalClose   = document.getElementById('modal-close');

// ── Utility ───────────────────────────────────────────────────────────────────
function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function showToast(msg, isError = false) {
  toastEl.textContent = msg;
  toastEl.className   = 'toast visible' + (isError ? ' error' : '');
  clearTimeout(toastEl._tid);
  toastEl._tid = setTimeout(() => toastEl.classList.remove('visible'), 2000);
}

function markDirty() {
  isDirty = true;
  btnSave.disabled = false;
}

// ── Color helpers ─────────────────────────────────────────────────────────────
function toHex(color) {
  const rgba = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (rgba) return '#' + [1,2,3].map(i => parseInt(rgba[i]).toString(16).padStart(2,'0')).join('');
  if (/^#[0-9a-f]{3}$/i.test(color)) { const [,r,g,b]=color; return `#${r}${r}${g}${g}${b}${b}`; }
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  return '#000000';
}

// ── Preview ───────────────────────────────────────────────────────────────────
function pushPreview() {
  try {
    previewIframe.contentWindow?.postMessage({
      type: 'widget-config-preview', profile: activeProfileId, config: pendingConfig,
    }, '*');
  } catch { /* ignore */ }
}

function scalePreview() {
  const fw = previewFrameEl.clientWidth  - 32;
  const fh = previewFrameEl.clientHeight - 32;
  const s  = Math.min(fw / 520, fh / 220, 1);
  previewIframe.style.transform = `scale(${s.toFixed(4)})`;
}

// ── Profile URL ───────────────────────────────────────────────────────────────
function updateProfileUrl() {
  const p = profiles.find(p => p.id === activeProfileId);
  profileUrlEl.textContent = p?.url ?? '';
}

// ── Mode switching (Simple / Advanced) ─────────────────────────────────────────
function setMode(mode, persist = true) {
  currentMode = mode;
  modePanelSimple.style.display   = mode === 'simple'   ? 'flex' : 'none';
  modePanelAdvanced.style.display = mode === 'advanced' ? 'flex' : 'none';

  document.getElementById('mode-tab-simple').classList.toggle('active', mode === 'simple');
  document.getElementById('mode-tab-advanced').classList.toggle('active', mode === 'advanced');

  if (persist) {
    try { localStorage.setItem('widgetDashboard.mode', mode); } catch { /* ignore */ }
  }
}

function loadPersistedMode() {
  let saved = 'simple';
  try { saved = localStorage.getItem('widgetDashboard.mode') || 'simple'; } catch { /* ignore */ }
  setMode(saved === 'advanced' ? 'advanced' : 'simple', false);
}

// ── Populate all controls from a config object ─────────────────────────────────
function populateControls(cfg) {
  // Accent — mirrored between Simple and Advanced
  setColorControl('accent-input',     'accent-swatch',     'accent-display',     cfg.accentColor);
  setColorControl('accent-input-adv', 'accent-swatch-adv', 'accent-display-adv', cfg.accentColor);

  setColorControl('bg-input',    'bg-swatch',    'bg-display',    cfg.bgCard);
  setColorControl('text1-input', 'text1-swatch', 'text1-display', cfg.textPrimary);
  setColorControl('text2-input', 'text2-swatch', 'text2-display', cfg.textSecondary);

  setRange('range-width',   'val-width',   cfg.widgetWidth,  v => `${v}px`);
  setRange('range-art',     'val-art',     cfg.artSize,      v => `${v}px`);
  setRange('range-radius',  'val-radius',  cfg.borderRadius, v => `${v}px`);
  setRange('range-padding', 'val-padding', cfg.padding,      v => `${v}px`);
  setRange('range-vinyl',   'val-vinyl',   cfg.vinylSpeed,   v => `${v}s`);
  updateVinylRpm(cfg.vinylSpeed);

  setSegmented('art-shape-seg',  cfg.artShape);
  setSegmented('transition-seg', cfg.transitionStyle);

  setToggle('toggle-glow',         cfg.artGlow);
  setToggle('toggle-pulse',        cfg.pulseEnabled);
  setToggle('toggle-waveform',     cfg.waveformEnabled);
  setToggle('toggle-magic-colors', cfg.magicColors);
  setToggle('toggle-cover-blur',   cfg.coverBlur);

  // Mirrored toggles — Simple + Advanced versions both reflect the same value
  setToggle('toggle-hide-pause',     cfg.hideOnPause);
  setToggle('toggle-hide-pause-adv', cfg.hideOnPause);
  setToggle('toggle-vinyl-spin',     cfg.vinylSpin);
  setToggle('toggle-vinyl-spin-adv', cfg.vinylSpin);

  updateThemeCards(cfg.colorMode);

  // Font pairing + custom CSS (advanced-only fields)
  if (fontSelectEl) fontSelectEl.value = cfg.fontPairing || 'grotesk-mono';
  if (customCssEl)  customCssEl.value  = cfg.customCss || '';

  // Highlight the active layout preset in both grids
  renderPresetCards();
}

function setColorControl(inputId, swatchId, displayId, value) {
  const inputEl = document.getElementById(inputId);
  if (!inputEl) return;
  const hex = toHex(value);
  inputEl.value = hex;
  const swatchEl = document.getElementById(swatchId);
  const displayEl = document.getElementById(displayId);
  if (swatchEl)  swatchEl.style.background = value;
  if (displayEl) displayEl.textContent     = hex.toUpperCase();
}

function setRange(inputId, valId, value, fmt) {
  const el = document.getElementById(inputId);
  if (el) { el.value = value; const v = document.getElementById(valId); if (v) v.textContent = fmt(value); }
}

function setSegmented(segId, value) {
  document.querySelectorAll(`#${segId} .segmented-btn`).forEach(btn => {
    btn.classList.toggle('active', btn.dataset.val === value);
  });
}

function setToggle(id, value) {
  const el = document.getElementById(id);
  if (el) el.checked = !!value;
}

function updateVinylRpm(speed) {
  const el = document.getElementById('vinyl-rpm');
  if (el) el.textContent = `${(60 / speed).toFixed(2)} rpm`;
}

function updateThemeCards(colorMode) {
  const dm = document.getElementById('theme-dark');
  const lm = document.getElementById('theme-light');
  if (dm) dm.classList.toggle('active', colorMode !== 'light');
  if (lm) lm.classList.toggle('active', colorMode === 'light');
}

function applyTheme(theme) {
  Object.assign(pendingConfig, theme);
  setColorControl('bg-input',    'bg-swatch',    'bg-display',    theme.bgCard);
  setColorControl('text1-input', 'text1-swatch', 'text1-display', theme.textPrimary);
  setColorControl('text2-input', 'text2-swatch', 'text2-display', theme.textSecondary);
  updateThemeCards(theme.colorMode);
  markDirty(); pushPreview();
}

// ── Font pairings ──────────────────────────────────────────────────────────────
async function loadFontPairings() {
  try {
    const res = await fetch('/font-pairings');
    fontPairings = await res.json();
  } catch { fontPairings = [{ id: 'grotesk-mono', label: 'Space Grotesk + Space Mono' }]; }

  if (fontSelectEl) {
    fontSelectEl.innerHTML = '';
    fontPairings.forEach(f => {
      const opt = document.createElement('option');
      opt.value = f.id; opt.textContent = f.label;
      fontSelectEl.appendChild(opt);
    });
  }
}

// ── Songify integration settings ──────────────────────────────────────────────
async function loadServerSettings() {
  try {
    const res = await fetch('/settings');
    serverSettings = await res.json();
    applyServerSettingsToUI();
  } catch { /* server offline */ }
}

async function saveServerSettings(patch) {
  try {
    const res = await fetch('/settings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...serverSettings, ...patch }),
    });
    const data = await res.json();
    if (data.settings) serverSettings = data.settings;
    applyServerSettingsToUI();
  } catch { showToast('Could not save integration settings', true); }
}

function applyServerSettingsToUI() {
  const toggle  = document.getElementById('toggle-songify');
  const portEl  = document.getElementById('songify-port');
  const portRow = document.getElementById('songify-port-row');
  if (toggle)  toggle.checked  = serverSettings.songifyEnabled;
  if (portEl)  portEl.value    = serverSettings.songifyPort;
  if (portRow) portRow.style.display = serverSettings.songifyEnabled ? 'flex' : 'none';
}

function updateSongifyStatusUI(connected, connecting = false) {
  const dot  = document.getElementById('songify-dot');
  const text = document.getElementById('songify-status-text');
  if (dot)  dot.className = 'songify-dot' + (connected ? ' connected' : connecting ? ' connecting' : '');
  if (text) text.textContent = connected ? 'Connected' : connecting ? 'Connecting…' : 'Not connected';
}

async function pollSongifyStatus() {
  try {
    const res  = await fetch('/songify-status');
    const { connected } = await res.json();
    updateSongifyStatusUI(connected);
  } catch { updateSongifyStatusUI(false); }
}

function startSongifyStatusPolling() {
  pollSongifyStatus();
  if (!songifyStatusInterval) songifyStatusInterval = setInterval(pollSongifyStatus, 3000);
}

// ── Control event wiring ──────────────────────────────────────────────────────
function setupControls() {
  // Color pickers (includes mirrored accent in advanced via data-mirror)
  document.querySelectorAll('input[type="color"][data-key]').forEach(inputEl => {
    const key       = inputEl.dataset.key;
    const mirrorId  = inputEl.dataset.mirror;
    const idBase    = inputEl.id;
    const swatchId  = `${idBase.replace('-input', '')}-swatch`;
    const displayId = `${idBase.replace('-input', '')}-display`;
    const proxyEl   = document.querySelector(`[data-target="${idBase}"]`);

    if (proxyEl) proxyEl.addEventListener('click', () => inputEl.click());

    inputEl.addEventListener('input', () => {
      const hex = inputEl.value;
      const swatchEl  = document.getElementById(swatchId);
      const displayEl = document.getElementById(displayId);
      if (swatchEl)  swatchEl.style.background = hex;
      if (displayEl) displayEl.textContent     = hex.toUpperCase();
      pendingConfig[key] = hex;

      // Keep mirrored control in sync
      if (mirrorId) {
        const mirrorEl = document.getElementById(mirrorId);
        if (mirrorEl) {
          mirrorEl.value = hex;
          const mSwatch  = document.getElementById(`${mirrorId.replace('-input','')}-swatch`);
          const mDisplay = document.getElementById(`${mirrorId.replace('-input','')}-display`);
          if (mSwatch)  mSwatch.style.background = hex;
          if (mDisplay) mDisplay.textContent     = hex.toUpperCase();
        }
      }
      markDirty(); pushPreview();
    });
  });

  // Range sliders
  document.querySelectorAll('input[type="range"][data-key]').forEach(el => {
    const key   = el.dataset.key;
    const valId = `val-${el.id.replace('range-', '')}`;
    const valEl = document.getElementById(valId);
    el.addEventListener('input', () => {
      const v   = Number(el.value);
      const fmt = key === 'vinylSpeed' ? `${v}s` : `${v}px`;
      if (valEl) valEl.textContent = fmt;
      if (key === 'vinylSpeed') updateVinylRpm(v);
      pendingConfig[key] = v;
      markDirty(); pushPreview();
    });
  });

  // Segmented: art shape
  document.querySelectorAll('#art-shape-seg .segmented-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      setSegmented('art-shape-seg', btn.dataset.val);
      pendingConfig.artShape = btn.dataset.val;
      markDirty(); pushPreview();
    });
  });

  // Segmented: transition style
  document.querySelectorAll('#transition-seg .segmented-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      setSegmented('transition-seg', btn.dataset.val);
      pendingConfig.transitionStyle = btn.dataset.val;
      markDirty(); pushPreview();
    });
  });

  // All toggles, including mirrored ones (data-mirror keeps both in sync)
  document.querySelectorAll('input[type="checkbox"][data-key]').forEach(el => {
    const key      = el.dataset.key;
    const mirrorId = el.dataset.mirror;
    el.addEventListener('change', () => {
      pendingConfig[key] = el.checked;
      if (mirrorId) {
        const mirrorEl = document.getElementById(mirrorId);
        if (mirrorEl) mirrorEl.checked = el.checked;
      }
      markDirty(); pushPreview();
    });
  });

  // Font pairing select
  if (fontSelectEl) {
    fontSelectEl.addEventListener('change', () => {
      pendingConfig.fontPairing = fontSelectEl.value;
      markDirty(); pushPreview();
    });
  }

  // Custom CSS textarea
  if (customCssEl) {
    let cssDebounce;
    customCssEl.addEventListener('input', () => {
      clearTimeout(cssDebounce);
      cssDebounce = setTimeout(() => {
        pendingConfig.customCss = customCssEl.value;
        markDirty(); pushPreview();
      }, 300);  // debounce so we're not pushing preview on every keystroke
    });
  }

  // Section collapse/expand — scoped to #screen-widget so it doesn't touch
  // the alerts screen's section headers (those have their own handlers in
  // initAlerts() that protect against accidental toggling via child elements).
  document.querySelectorAll('#screen-widget .section-header').forEach(header => {
    header.addEventListener('click', () => header.closest('.section').classList.toggle('open'));
  });

  // Theme cards
  const themeDarkBtn  = document.getElementById('theme-dark');
  const themeLightBtn = document.getElementById('theme-light');
  if (themeDarkBtn)  themeDarkBtn.addEventListener('click',  () => applyTheme(DARK_THEME));
  if (themeLightBtn) themeLightBtn.addEventListener('click', () => applyTheme(LIGHT_THEME));

  // Mode tabs
  document.getElementById('mode-tab-simple').addEventListener('click',   () => setMode('simple'));
  document.getElementById('mode-tab-advanced').addEventListener('click', () => setMode('advanced'));

  // Songify integration controls
  const songifyToggle = document.getElementById('toggle-songify');
  const songifyPortEl = document.getElementById('songify-port');
  const reconnectBtn  = document.getElementById('btn-songify-reconnect');
  const testToastBtn  = document.getElementById('btn-test-toast');
  const portRow       = document.getElementById('songify-port-row');

  if (songifyToggle) {
    songifyToggle.addEventListener('change', () => {
      const enabled = songifyToggle.checked;
      if (portRow) portRow.style.display = enabled ? 'flex' : 'none';
      if (enabled) updateSongifyStatusUI(false, true);
      saveServerSettings({ songifyEnabled: enabled });
      if (enabled) startSongifyStatusPolling();
    });
  }

  if (songifyPortEl) {
    songifyPortEl.addEventListener('change', () => {
      const port = parseInt(songifyPortEl.value, 10);
      if (port > 1024 && port < 65536) saveServerSettings({ songifyPort: port });
    });
  }

  if (reconnectBtn) {
    reconnectBtn.addEventListener('click', () => {
      const port = parseInt(songifyPortEl?.value ?? serverSettings.songifyPort, 10);
      updateSongifyStatusUI(false, true);
      fetch('/settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...serverSettings, songifyPort: port, forceReconnect: true }),
      }).then(() => setTimeout(pollSongifyStatus, 2000));
    });
  }

  if (testToastBtn) {
    testToastBtn.addEventListener('click', () => fetch('/test-request', { method: 'POST' }));
  }
}

// ── Layout preset cards (rendered into both Simple and Advanced grids) ────────
function detectActivePreset() {
  // A preset is "active" only if every one of its values matches the current
  // pendingConfig exactly. Otherwise nothing is highlighted (custom tweak).
  return PRESETS.find(p => Object.entries(p.values).every(([k, v]) => pendingConfig[k] === v))?.id ?? null;
}

function renderPresetGrid(gridEl) {
  if (!gridEl) return;
  const activeId = detectActivePreset();
  gridEl.innerHTML = '';
  PRESETS.forEach(preset => {
    const card = document.createElement('button');
    card.className  = `preset-card${activeId === preset.id ? ' active' : ''}`;
    card.dataset.id = preset.id;
    card.innerHTML  = `
      <div class="preset-thumb">${preset.thumb}</div>
      <span class="preset-card-label">${esc(preset.label)}</span>
    `;
    card.addEventListener('click', () => applyPreset(preset));
    gridEl.appendChild(card);
  });
}

function renderPresetCards() {
  renderPresetGrid(presetGridEl);
  renderPresetGrid(presetGridAdvEl);
}

function applyPreset(preset) {
  // Merge preset values into pendingConfig — silently sets the advanced
  // fields too, so opening Advanced mode shows exactly what this preset did.
  Object.assign(pendingConfig, preset.values);

  // Update every control these values touch, across both modes
  setRange('range-width',   'val-width',   preset.values.widgetWidth,  v => `${v}px`);
  setRange('range-art',     'val-art',     preset.values.artSize,      v => `${v}px`);
  setRange('range-radius',  'val-radius',  preset.values.borderRadius, v => `${v}px`);
  setRange('range-padding', 'val-padding', preset.values.padding,      v => `${v}px`);
  setSegmented('art-shape-seg', preset.values.artShape);
  setToggle('toggle-glow', preset.values.artGlow);
  setToggle('toggle-vinyl-spin',     preset.values.vinylSpin);
  setToggle('toggle-vinyl-spin-adv', preset.values.vinylSpin);
  setToggle('toggle-waveform',       preset.values.waveformEnabled);

  markDirty(); pushPreview(); renderPresetCards();

  // Brief "applied" flash on whichever card was clicked (both grids if mirrored)
  [presetGridEl, presetGridAdvEl].forEach(grid => {
    const card = grid?.querySelector(`[data-id="${preset.id}"]`);
    if (card) {
      card.classList.add('just-applied');
      setTimeout(() => card.classList.remove('just-applied'), 800);
    }
  });
}

// ── Profile tabs ──────────────────────────────────────────────────────────────
function renderProfileTabs() {
  profileTabsEl.innerHTML = '';
  profiles.forEach(p => {
    const tab = document.createElement('button');
    tab.className  = `profile-tab${p.id === activeProfileId ? ' active' : ''}`;
    tab.dataset.id = p.id;

    const nameSpan  = document.createElement('span');
    nameSpan.className   = 'profile-tab-name';
    nameSpan.textContent = p.name;

    const actions  = document.createElement('div');
    actions.className = 'profile-tab-actions';

    const renameBtn = document.createElement('button');
    renameBtn.className = 'tab-btn tab-btn-rename';
    renameBtn.title     = 'Rename';
    renameBtn.innerHTML = `<svg width="10" height="10" viewBox="0 0 10 10" fill="none">
      <path d="M1 9h2L8.5 2.5a1.414 1.414 0 0 0-2-2L1 7v2z" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>
    </svg>`;
    renameBtn.addEventListener('click', (e) => { e.stopPropagation(); startRename(p.id, nameSpan); });
    actions.appendChild(renameBtn);

    if (profiles.length > 1) {
      const delBtn = document.createElement('button');
      delBtn.className   = 'tab-btn tab-btn-delete';
      delBtn.title       = 'Delete profile';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', (e) => { e.stopPropagation(); deleteProfile(p.id); });
      actions.appendChild(delBtn);
    }

    tab.appendChild(nameSpan);
    tab.appendChild(actions);
    tab.addEventListener('click', (e) => { if (!e.target.closest('.tab-btn')) switchProfile(p.id); });
    profileTabsEl.appendChild(tab);
  });
}

function startRename(profileId, nameSpan) {
  const original = profiles.find(p => p.id === profileId)?.name ?? '';
  const input = document.createElement('input');
  input.type      = 'text';
  input.value     = original;
  input.className = 'tab-rename-input';
  input.maxLength = 32;
  nameSpan.replaceWith(input);
  input.focus(); input.select();

  async function commit() {
    const newName = input.value.trim();
    if (newName && newName !== original) {
      try {
        await fetch(`/profiles/${profileId}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: newName }),
        });
        const p = profiles.find(p => p.id === profileId);
        if (p) p.name = newName;
      } catch { /* ignore */ }
    }
    renderProfileTabs();
  }

  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter')  { e.preventDefault(); input.blur(); }
    if (e.key === 'Escape') { input.value = original; input.blur(); }
  });
}

// ── Profile CRUD ──────────────────────────────────────────────────────────────
async function loadProfiles() {
  const res = await fetch('/profiles');
  profiles  = await res.json();
}

async function loadProfile(profileId) {
  const res     = await fetch(`/config?profile=${profileId}`);
  savedConfig   = await res.json();
  pendingConfig = { ...savedConfig };
  isDirty       = false;
  btnSave.disabled = true;

  activeProfileId = profileId;
  updateProfileUrl();
  populateControls(pendingConfig);

  const iframeSrc = profileId === 'main' ? '/widget' : `/widget?profile=${profileId}`;
  if (previewIframe.getAttribute('src') !== iframeSrc) {
    previewIframe.src = iframeSrc;
  } else {
    pushPreview();
  }
}

async function switchProfile(newId) {
  if (newId === activeProfileId) return;
  if (isDirty) await saveConfig(true);
  activeProfileId = newId;
  renderProfileTabs();
  await loadProfile(newId);
}

async function createProfile(name, baseId) {
  const res = await fetch('/profiles', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, baseProfileId: baseId }),
  });
  if (!res.ok) { showToast('Could not create profile', true); return; }
  const newProfile = await res.json();
  profiles.push(newProfile);
  renderProfileTabs();
  await switchProfile(newProfile.id);
  showToast(`✓ Profile "${name}" created`);
}

async function deleteProfile(id) {
  if (!confirm(`Delete profile "${profiles.find(p => p.id === id)?.name}"?\n\nThis cannot be undone.`)) return;
  const res = await fetch(`/profiles/${id}`, { method: 'DELETE' });
  if (!res.ok) { showToast((await res.json()).error || 'Cannot delete', true); return; }
  profiles = profiles.filter(p => p.id !== id);
  renderProfileTabs();
  const nextId = profiles[0]?.id ?? '';
  if (nextId) await loadProfile(nextId);
  showToast('Profile deleted');
}

// ── Save / Reset ──────────────────────────────────────────────────────────────
async function saveConfig(silent = false) {
  try {
    await fetch(`/config?profile=${activeProfileId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pendingConfig),
    });
    savedConfig = { ...pendingConfig };
    isDirty     = false;
    btnSave.disabled = true;
    if (!silent) showToast('✓ Saved — OBS widget updated');
  } catch {
    if (!silent) showToast('Save failed', true);
  }
}

async function resetConfig() {
  if (!confirm('Reset this profile to defaults?')) return;
  try {
    const res  = await fetch(`/config/reset?profile=${activeProfileId}`, { method: 'POST' });
    const data = await res.json();
    savedConfig   = { ...data.config };
    pendingConfig = { ...data.config };
    isDirty       = false;
    btnSave.disabled = true;
    populateControls(pendingConfig);
    pushPreview();
    showToast('✓ Reset to defaults');
  } catch { showToast('Reset failed', true); }
}

// ── Copy URL button ───────────────────────────────────────────────────────────
function setupCopyUrl() {
  btnCopyUrl.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(profileUrlEl.textContent);
      btnCopyUrl.textContent = 'Copied!';
      btnCopyUrl.classList.add('copied');
      setTimeout(() => { btnCopyUrl.textContent = 'Copy'; btnCopyUrl.classList.remove('copied'); }, 1800);
    } catch { showToast('Copy failed — try manually', true); }
  });
}

// ── New profile modal ─────────────────────────────────────────────────────────
function openModal() {
  modalNameEl.value = '';
  modalBaseEl.innerHTML = '';
  profiles.forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.id; opt.textContent = p.name;
    if (p.id === activeProfileId) opt.selected = true;
    modalBaseEl.appendChild(opt);
  });
  modalOverlay.classList.add('visible');
  setTimeout(() => modalNameEl.focus(), 200);
}

function closeModal() { modalOverlay.classList.remove('visible'); }

// ── iframe events ─────────────────────────────────────────────────────────────
function setupIframe() {
  previewIframe.addEventListener('load', () => {
    scalePreview();
    setTimeout(pushPreview, 120);
  });
}

// ── Header buttons ────────────────────────────────────────────────────────────
function setupHeader() {
  btnSave.addEventListener('click',  () => saveConfig());
  btnReset.addEventListener('click', () => resetConfig());
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); if (isDirty) saveConfig(); }
  });
}

// ── Boot ──────────────────────────────────────────────────────────────────────
// ── App-level screen navigation ────────────────────────────────────────────────
let currentScreen = 'hub';

function switchScreen(name) {
  document.querySelectorAll('.app-screen').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.app-tab').forEach(el => el.classList.remove('active'));
  const screen = document.getElementById(`screen-${name}`);
  const tab    = document.getElementById(`tab-${name}`);
  if (screen) screen.classList.add('active');
  if (tab)    tab.classList.add('active');
  currentScreen = name;
  try { localStorage.setItem('overlayDashboard.screen', name); } catch {}
}

function setupAppNav() {
  document.querySelectorAll('.app-tab').forEach(btn => {
    btn.addEventListener('click', () => switchScreen(btn.dataset.screen));
  });
  document.querySelectorAll('.hub-card[data-go]').forEach(card => {
    card.addEventListener('click', () => switchScreen(card.dataset.go));
  });
  // Restore last screen
  let saved = 'hub';
  try { saved = localStorage.getItem('overlayDashboard.screen') || 'hub'; } catch {}
  switchScreen(saved);
}

// ── Alerts section ─────────────────────────────────────────────────────────────
const BUILT_IN_SOUNDS = ['chime', 'fanfare', 'gift', 'coins', 'raid'];
const ALERT_TYPES     = ['follow', 'sub', 'giftsub', 'bits', 'raid'];

let alertsConfig      = {};
let alertsPending     = {};
let alertsDirty       = false;
let customSounds      = [];  // filenames from /sounds/list
let twitchConnected   = false;

const btnAlertsSave     = document.getElementById('btn-alerts-save');
const alertsObsUrlEl    = document.getElementById('alerts-obs-url');
const btnCopyAlertsUrl  = document.getElementById('btn-copy-alerts-url');
const alertsPreviewIframe = document.getElementById('alerts-preview-iframe');
const alertsPreviewFrame  = document.getElementById('alerts-preview-frame');

// ── Load / save alerts config ──────────────────────────────────────────────────
async function loadAlertsConfig() {
  try {
    const res = await fetch('/alerts/config');
    alertsConfig  = await res.json();
    alertsPending = JSON.parse(JSON.stringify(alertsConfig));
    alertsDirty   = false;
    if (btnAlertsSave) btnAlertsSave.disabled = true;
    renderAlertSections();
  } catch { /* ignore */ }
}

async function saveAlertsConfig() {
  try {
    await fetch('/alerts/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(alertsPending),
    });
    alertsConfig = JSON.parse(JSON.stringify(alertsPending));
    alertsDirty  = false;
    if (btnAlertsSave) btnAlertsSave.disabled = true;
    showToast('✓ Alert settings saved');
  } catch { showToast('Could not save alert settings', true); }
}

function markAlertsDirty() {
  alertsDirty = true;
  if (btnAlertsSave) btnAlertsSave.disabled = false;
}

// ── Render per-type alert config body ──────────────────────────────────────────
function renderAlertSections() {
  ALERT_TYPES.forEach(type => {
    const bodyEl = document.querySelector(`.alert-section-body[data-type="${type}"]`);
    const enableToggle = document.querySelector(`.alert-enabled-toggle[data-type="${type}"]`);
    const cfg    = alertsPending[type] || {};
    if (!bodyEl) return;

    if (enableToggle) {
      enableToggle.checked = !!cfg.enabled;
      enableToggle.onchange = () => {
        alertsPending[type] = { ...alertsPending[type], enabled: enableToggle.checked };
        markAlertsDirty();
      };
    }

    // Sound options: built-in + custom uploads
    const soundOptions = BUILT_IN_SOUNDS.map(s =>
      `<button class="sound-btn${cfg.sound === s && !cfg.customSound ? ' active' : ''}" data-sound="${s}">${s}</button>`
    ).join('');
    const customOptions = customSounds.map(f =>
      `<button class="sound-btn${cfg.customSound === f ? ' active' : ''}" data-custom="${f}">📁 ${f}</button>`
    ).join('');

    bodyEl.innerHTML = `
      <div class="alert-config-row">
        <div class="control">
          <span class="control-label">Accent color</span>
          <div class="color-control" data-target="alert-color-${type}">
            <div class="color-swatch" id="alert-swatch-${type}" style="background:${cfg.color || '#4b9cff'}"></div>
            <span class="color-value" id="alert-color-display-${type}">${(cfg.color || '#4b9cff').toUpperCase()}</span>
          </div>
          <input type="color" id="alert-color-${type}" value="${cfg.color || '#4b9cff'}" />
        </div>
        <div class="control">
          <span class="control-label">Duration</span>
          <div class="range-row">
            <input type="range" id="alert-duration-${type}" min="2000" max="15000" step="500" value="${cfg.duration || 5000}"/>
            <span class="range-value" id="alert-duration-val-${type}">${((cfg.duration || 5000) / 1000).toFixed(1)}s</span>
          </div>
        </div>
      </div>
      <div class="control full">
        <span class="control-label">Volume</span>
        <div class="range-row">
          <input type="range" id="alert-volume-${type}" min="0" max="1" step="0.05" value="${cfg.volume ?? 0.8}"/>
          <span class="range-value" id="alert-volume-val-${type}">${Math.round((cfg.volume ?? 0.8) * 100)}%</span>
        </div>
      </div>
      <div class="control full">
        <span class="control-label">Alert sound</span>
        <div class="sound-selector" id="sound-selector-${type}">
          ${soundOptions}${customOptions}
        </div>
      </div>
      <div class="control full">
        <span class="control-label">Message template</span>
        <input type="text" class="modal-input" id="alert-msg-${type}" value="${esc(cfg.message || '')}" maxlength="120" />
        <span class="control-hint">Available: {username}${type === 'giftsub' ? ', {count}' : type === 'bits' ? ', {amount}' : type === 'raid' ? ', {viewers}' : ''}</span>
      </div>
      <div class="integration-actions">
        <button class="btn btn-ghost btn-sm" id="btn-preview-${type}">
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none"><path d="M2 6.5l4-4 4 4M2 6.5l4 4 4-4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          Preview alert
        </button>
      </div>
    `;

    // Wire up color picker
    const colorInput  = bodyEl.querySelector(`#alert-color-${type}`);
    const colorSwatch = bodyEl.querySelector(`#alert-swatch-${type}`);
    const colorDisp   = bodyEl.querySelector(`#alert-color-display-${type}`);
    const colorProxy  = bodyEl.querySelector(`[data-target="alert-color-${type}"]`);
    colorProxy?.addEventListener('click', () => colorInput.click());
    colorInput?.addEventListener('input', () => {
      const v = colorInput.value;
      colorSwatch.style.background = v;
      colorDisp.textContent = v.toUpperCase();
      alertsPending[type] = { ...alertsPending[type], color: v };
      markAlertsDirty();
    });

    // Duration slider
    const durInput = bodyEl.querySelector(`#alert-duration-${type}`);
    const durVal   = bodyEl.querySelector(`#alert-duration-val-${type}`);
    durInput?.addEventListener('input', () => {
      durVal.textContent = (parseInt(durInput.value)/1000).toFixed(1) + 's';
      alertsPending[type] = { ...alertsPending[type], duration: parseInt(durInput.value) };
      markAlertsDirty();
    });

    // Volume slider
    const volInput = bodyEl.querySelector(`#alert-volume-${type}`);
    const volVal   = bodyEl.querySelector(`#alert-volume-val-${type}`);
    volInput?.addEventListener('input', () => {
      volVal.textContent = Math.round(parseFloat(volInput.value)*100) + '%';
      alertsPending[type] = { ...alertsPending[type], volume: parseFloat(volInput.value) };
      markAlertsDirty();
    });

    // Sound buttons
    bodyEl.querySelectorAll('.sound-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        bodyEl.querySelectorAll('.sound-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        if (btn.dataset.custom) {
          alertsPending[type] = { ...alertsPending[type], sound: null, customSound: btn.dataset.custom };
        } else {
          alertsPending[type] = { ...alertsPending[type], sound: btn.dataset.sound, customSound: null };
        }
        markAlertsDirty();
      });
    });

    // Message input
    const msgInput = bodyEl.querySelector(`#alert-msg-${type}`);
    msgInput?.addEventListener('input', () => {
      alertsPending[type] = { ...alertsPending[type], message: msgInput.value };
      markAlertsDirty();
    });

    // Preview button
    bodyEl.querySelector(`#btn-preview-${type}`)?.addEventListener('click', () => {
      fetch('/alerts/test', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ type }) });
    });
  });
}

// ── Sounds library ─────────────────────────────────────────────────────────────
async function loadSoundsList() {
  try {
    const res = await fetch('/sounds/list');
    customSounds = await res.json();
    renderSoundsList();
  } catch { customSounds = []; }
}

function renderSoundsList() {
  const listEl = document.getElementById('sound-file-list');
  if (!listEl) return;
  if (!customSounds.length) {
    listEl.innerHTML = '<p class="control-hint" style="text-align:center;padding:8px 0">No custom sounds uploaded yet.</p>';
    return;
  }
  listEl.innerHTML = customSounds.map(f => `
    <div class="sound-file-item">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3 6v4l2 2h2l3-3V4L7 2H5L3 6z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>
      <span>${esc(f)}</span>
      <button class="sound-file-play" data-file="${esc(f)}" title="Play">
        <svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M2.5 1.5l7 4-7 4V1.5z" fill="currentColor"/></svg>
      </button>
      <button class="sound-file-delete" data-file="${esc(f)}" title="Delete">
        <svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M2 2l7 7M9 2L2 9" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
      </button>
    </div>
  `).join('');

  listEl.querySelectorAll('.sound-file-play').forEach(btn => {
    btn.addEventListener('click', () => new Audio(`/sounds/${btn.dataset.file}`).play().catch(()=>{}));
  });
  listEl.querySelectorAll('.sound-file-delete').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm(`Delete ${btn.dataset.file}?`)) return;
      await fetch(`/sounds/${btn.dataset.file}`, { method: 'DELETE' });
      await loadSoundsList();
      renderAlertSections();
    });
  });
}

function setupSoundUpload() {
  const area  = document.getElementById('sound-upload-area');
  const input = document.getElementById('sound-file-input');
  if (!area || !input) return;

  area.addEventListener('click', () => input.click());
  area.addEventListener('dragover',  e => { e.preventDefault(); area.classList.add('drag-over'); });
  area.addEventListener('dragleave', () => area.classList.remove('drag-over'));
  area.addEventListener('drop', async (e) => {
    e.preventDefault(); area.classList.remove('drag-over');
    const file = e.dataTransfer?.files[0];
    if (file) await uploadSound(file);
  });
  input.addEventListener('change', async () => {
    if (input.files[0]) { await uploadSound(input.files[0]); input.value = ''; }
  });
}

async function uploadSound(file) {
  const form = new FormData();
  form.append('sound', file);
  try {
    const res = await fetch('/sounds/upload', { method: 'POST', body: form });
    const data = await res.json();
    if (data.ok) { showToast(`✓ ${data.filename} uploaded`); await loadSoundsList(); renderAlertSections(); }
    else showToast(data.error || 'Upload failed', true);
  } catch { showToast('Upload failed', true); }
}

// ── Twitch auth panel ──────────────────────────────────────────────────────────
async function loadTwitchStatus() {
  try {
    const res  = await fetch('/twitch/status');
    const data = await res.json();
    renderTwitchAuthPanel(data);
    twitchConnected = data.connected;
  } catch { renderTwitchAuthPanel({ authenticated: false, connected: false }); }
}

function renderTwitchAuthPanel(status) {
  const panel = document.getElementById('twitch-auth-panel');
  if (!panel) return;

  if (status.authenticated) {
    panel.innerHTML = `
      <div class="twitch-connected-panel">
        <div class="twitch-status-row">
          <div class="twitch-avatar-placeholder">🟣</div>
          <div class="twitch-user-info">
            <div class="twitch-user-name">@${esc(status.userName || 'Connected')}</div>
            <div class="twitch-eventsub-status ${status.connected ? 'connected' : ''}">
              ${status.connected ? '⚡ EventSub connected — receiving alerts' : '⏳ Connecting to EventSub…'}
            </div>
          </div>
          <button class="btn btn-ghost btn-sm" id="btn-twitch-logout">Disconnect</button>
        </div>
      </div>
    `;
    document.getElementById('btn-twitch-logout')?.addEventListener('click', async () => {
      if (!confirm('Disconnect Twitch? Alerts will stop firing until you reconnect.')) return;
      await fetch('/twitch/logout', { method: 'POST' });
      loadTwitchStatus();
    });
  } else {
    panel.innerHTML = `
      <div class="twitch-disconnected-panel">
        <p>Connect your Twitch account to start receiving follow, sub, bits, and raid alerts.</p>
        <a href="/twitch/login" class="btn-twitch">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3 2h10v9l-5 3-5-3V2z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M6 6v3M10 6v3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
          Connect Twitch
        </a>
      </div>
    `;
  }
}

// ── Alerts preview iframe scaling ──────────────────────────────────────────────
function scaleAlertsPreview() {
  if (!alertsPreviewIframe || !alertsPreviewFrame) return;
  // 32px = 16px padding on each side within the preview frame
  const fw = alertsPreviewFrame.clientWidth  - 32;
  const fh = alertsPreviewFrame.clientHeight - 32;
  const s  = Math.min(fw / 1920, fh / 1080, 1);
  // transform-origin is top left (set in CSS), so scale anchors at top-left corner.
  // The iframe is absolutely positioned at (16px, 16px) inside the frame, so
  // no additional translation is needed — it scales cleanly within the frame.
  alertsPreviewIframe.style.transform = `scale(${s.toFixed(4)})`;
}

// ── Alerts copy URL button ─────────────────────────────────────────────────────
function setupAlertsCopyUrl() {
  // Set the URL dynamically using the actual host (handles non-3000 ports)
  if (alertsObsUrlEl) {
    alertsObsUrlEl.textContent = `http://${window.location.host}/alerts`;
  }
  btnCopyAlertsUrl?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(alertsObsUrlEl?.textContent || '');
      btnCopyAlertsUrl.textContent = 'Copied!';
      btnCopyAlertsUrl.classList.add('copied');
      setTimeout(() => { btnCopyAlertsUrl.textContent = 'Copy'; btnCopyAlertsUrl.classList.remove('copied'); }, 1800);
    } catch { showToast('Copy failed', true); }
  });
}

// Handle Twitch connection/error redirects from the callback
function checkTwitchRedirectParams() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('twitch_connected')) {
    showToast('✓ Twitch connected!');
    switchScreen('alerts');
    window.history.replaceState({}, '', '/dashboard');
  } else if (params.get('twitch_error')) {
    showToast('Twitch connection failed — check server logs', true);
    window.history.replaceState({}, '', '/dashboard');
  }
}

// Poll Twitch status every 5s to reflect EventSub connection once it establishes
setInterval(loadTwitchStatus, 5000);

async function initAlerts() {
  await loadAlertsConfig();
  await loadSoundsList();
  await loadTwitchStatus();
  setupSoundUpload();
  setupAlertsCopyUrl();
  if (btnAlertsSave) btnAlertsSave.addEventListener('click', saveAlertsConfig);
  scaleAlertsPreview();
  window.addEventListener('resize', scaleAlertsPreview);

  // Section collapse for ALL sections in the alerts screen.
  // We handle all of them here (not in setupControls) so we can protect
  // against child-element click events (enable toggles, buttons, inputs)
  // accidentally collapsing the section.
  document.querySelectorAll('#screen-alerts .section-header').forEach(h => {
    h.addEventListener('click', (e) => {
      // Ignore clicks that originated from interactive children
      if (e.target.closest('.toggle-inline')) return;
      if (e.target.closest('input, button, select, a')) return;
      h.closest('.section').classList.toggle('open');
    });
  });
}

async function init() {
  loadPersistedMode();
  setupAppNav();
  checkTwitchRedirectParams();

  await loadProfiles();
  await loadServerSettings();
  await loadFontPairings();

  if (!profiles.length) {
    document.body.innerHTML = '<p style="color:#f55;padding:40px;font-family:monospace">No profiles found. Check server logs.</p>';
    return;
  }

  activeProfileId = profiles[0].id;
  renderProfileTabs();
  setupControls();
  setupCopyUrl();
  setupIframe();
  setupHeader();

  await loadProfile(activeProfileId);
  scalePreview();
  window.addEventListener('resize', scalePreview);

  if (serverSettings.songifyEnabled) startSongifyStatusPolling();

  // Alerts section
  await initAlerts();

  // Modal wiring
  btnNewProfile.addEventListener('click',   openModal);
  modalCancel.addEventListener('click',     closeModal);
  modalClose.addEventListener('click',      closeModal);
  modalOverlay.addEventListener('click',    (e) => { if (e.target === modalOverlay) closeModal(); });
  modalConfirm.addEventListener('click',    async () => {
    const name   = modalNameEl.value.trim();
    const baseId = modalBaseEl.value;
    if (!name) { modalNameEl.focus(); return; }
    closeModal();
    await createProfile(name, baseId);
  });
  modalNameEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') modalConfirm.click();
    if (e.key === 'Escape') closeModal();
  });
}

init();

