/**
 * widget.js — Spotify Now Playing overlay
 *
 * Reads ?profile= from the URL so different OBS scenes can load different
 * configs. Config is fetched on boot and kept live via SSE. The dashboard
 * sends instant preview updates via postMessage without touching the server.
 */
(function () {
  'use strict';

  // ── Profile ───────────────────────────────────────────────────────────────
  const myProfile = new URLSearchParams(window.location.search).get('profile') || 'main';

  // ── DOM refs ──────────────────────────────────────────────────────────────
  const widget        = document.getElementById('widget');
  const idleEl        = document.getElementById('idle-state');
  const playingEl     = document.getElementById('playing-state');
  const albumArtEl    = document.getElementById('album-art');
  const artContainer  = document.getElementById('album-art-container');
  const artWrapper    = artContainer.parentElement;
  const idleArtWrap   = document.querySelector('.idle-art-wrapper');
  const trackNameEl   = document.getElementById('track-name-text');
  const artistNameEl  = document.getElementById('artist-name');
  const timeCurrentEl = document.getElementById('time-current');
  const timeTotalEl   = document.getElementById('time-total');
  const progressFill  = document.getElementById('progress-fill');
  const pulseDot      = document.getElementById('pulse-dot');
  const requesterLine = document.getElementById('requester-line');
  const requesterName = document.getElementById('requester-name');
  const waveformLabel = document.getElementById('waveform');
  const waveformInline = document.getElementById('waveform-inline');

  // Request toast
  const toastEl        = document.getElementById('request-toast');
  const toastTrackEl   = document.getElementById('toast-track');
  const toastArtistEl  = document.getElementById('toast-artist');
  const toastReqEl     = document.getElementById('toast-requester');
  const toastSepEl     = document.getElementById('toast-sep');
  const toastArtInner  = document.getElementById('toast-art-inner');
  const toastMusicIcon = toastEl?.querySelector('.toast-music-icon');
  const toastCountdown = document.getElementById('toast-countdown');

  // ── Playback state ────────────────────────────────────────────────────────
  let currentTrackId    = null;
  let currentView       = null;   // 'idle' | 'playing' | null
  let currentAlbumArtUrl = null;  // kept so cover blur / magic colors can re-apply on config change
  let progressMs        = 0;
  let durationMs        = 0;
  let fetchedAt         = 0;
  let isPlaying         = false;
  let rafId             = null;
  let isTransitioning   = false;

  const widgetBgEl     = document.getElementById('widget-bg');
  const widgetBgPrevEl = document.getElementById('widget-bg-prev');

  // ── Config state ──────────────────────────────────────────────────────────
  let cfg = {};

  function hexToRgba(hex, alpha) {
    const c = (hex || '').replace('#', '');
    if (c.length !== 6) return `rgba(29,185,84,${alpha})`;
    return `rgba(${parseInt(c.slice(0,2),16)}, ${parseInt(c.slice(2,4),16)}, ${parseInt(c.slice(4,6),16)}, ${alpha})`;
  }

  function applyConfig(config) {
    cfg = config;
    const r = document.documentElement.style;

    // Colors — set immediately; magic colors may override --accent asynchronously
    r.setProperty('--accent',          config.accentColor);
    r.setProperty('--accent-glow',     hexToRgba(config.accentColor, 0.30));
    r.setProperty('--accent-ring',     hexToRgba(config.accentColor, 0.14));
    r.setProperty('--bg-card',         config.bgCard);
    r.setProperty('--text-primary',    config.textPrimary);
    r.setProperty('--text-secondary',  config.textSecondary);

    // Layout
    r.setProperty('--art-size',  `${config.artSize}px`);
    r.setProperty('--radius',    `${config.borderRadius}px`);
    widget.style.width = `${config.widgetWidth}px`;
    const panels = document.querySelectorAll('.playing-state, .idle-state');
    panels.forEach(p => {
      p.style.padding = `${config.padding}px ${config.padding + 4}px ${config.padding}px ${config.padding}px`;
    });

    // Art shape
    const rounded = config.artShape === 'rounded';
    artContainer.classList.toggle('art-rounded', rounded);
    artWrapper.classList.toggle('art-rounded',   rounded);
    if (idleArtWrap) idleArtWrap.classList.toggle('art-rounded', rounded);

    // Art glow
    artContainer.classList.toggle('no-glow', !config.artGlow);

    // Vinyl speed
    artContainer.style.animationDuration = `${config.vinylSpeed}s`;

    // Pulse dot — disabled = static at full brightness, not faded
    if (config.pulseEnabled) {
      pulseDot.style.removeProperty('animation-name');
      pulseDot.style.removeProperty('opacity');
    } else {
      pulseDot.style.animationName = 'none';  // remove anim so it's not frozen mid-blink
      pulseDot.style.opacity = '1';           // fully lit
    }

    // Waveform — toggle visibility on both instances (CSS shows only the
    // correct one per layout); re-sync play/pause state after
    [waveformLabel, waveformInline].forEach(el => {
      if (el) el.classList.toggle('enabled', !!config.waveformEnabled);
    });

    // Layout structure
    document.documentElement.dataset.layout = config.layout || 'standard';

    // Color mode (dark / light)
    document.documentElement.dataset.theme = config.colorMode || 'dark';

    // Transition style
    document.documentElement.dataset.transition = config.transitionStyle;

    // Cover blur — re-apply with whatever art is current
    updateCoverBlur(currentAlbumArtUrl);

    // Magic colors — extract or restore manual accent
    if (config.magicColors && currentAlbumArtUrl) {
      extractMagicColors(currentAlbumArtUrl);
    } else {
      // Restore accent from config (in case magic colors was just toggled off)
      r.setProperty('--accent',      config.accentColor);
      r.setProperty('--accent-glow', hexToRgba(config.accentColor, 0.30));
      r.setProperty('--accent-ring', hexToRgba(config.accentColor, 0.14));
    }

    // Re-sync spin state to reflect any vinylSpin change
    setSpinning(isPlaying);

    // Re-anchor toast to updated widget position (layout or width may have changed)
    positionToast();

    // Font pairing — loads the Google Fonts stylesheet on demand, then applies
    applyFontPairing(config.fontPairing || 'grotesk-mono');

    // Custom CSS injection — per-profile raw CSS override
    applyCustomCss(config.customCss || '');
  }

  // ── Font pairing ──────────────────────────────────────────────────────────
  let loadedFontPairingId = null;
  let fontLinkEl = null;

  async function applyFontPairing(pairingId) {
    if (pairingId === loadedFontPairingId) return;  // already applied
    try {
      const res = await fetch(`/font-pairings/${pairingId}`);
      const f   = await res.json();

      // Load the Google Fonts stylesheet for this pairing (swap the <link>)
      const newLink = document.createElement('link');
      newLink.rel  = 'stylesheet';
      newLink.href = `https://fonts.googleapis.com/css2?${f.googleFontsUrl}&display=swap`;
      document.head.appendChild(newLink);
      if (fontLinkEl) fontLinkEl.remove();
      fontLinkEl = newLink;

      // Apply the font family CSS variables once the stylesheet is ready
      const r = document.documentElement.style;
      r.setProperty('--font-heading', f.heading);
      r.setProperty('--font-mono-ui', f.mono);

      loadedFontPairingId = pairingId;
    } catch { /* keep previous fonts on failure */ }
  }

  // ── Custom CSS injection ──────────────────────────────────────────────────
  let customCssEl = null;

  function applyCustomCss(css) {
    if (!customCssEl) {
      customCssEl = document.createElement('style');
      customCssEl.id = 'custom-css-injection';
      document.head.appendChild(customCssEl);
    }
    customCssEl.textContent = css;
  }

  // ── Config init: fetch + SSE + postMessage preview ────────────────────────
  async function initConfig() {
    try {
      const res = await fetch(`/config?profile=${myProfile}`);
      applyConfig(await res.json());
    } catch { /* CSS defaults stand */ }

    // SSE for saved changes from the dashboard
    const es = new EventSource('/config-stream');
    es.onmessage = (e) => {
      try {
        const { profile, config } = JSON.parse(e.data);
        if (profile === myProfile) applyConfig(config);
      } catch { /* ignore */ }
    };

    // Song request notifications from Songify integration
    es.addEventListener('song-request', (e) => {
      try { showRequestToast(JSON.parse(e.data)); } catch { /* ignore */ }
    });

    // postMessage for instant dashboard preview (before Save)
    window.addEventListener('message', (e) => {
      try {
        if (e.data?.type === 'widget-config-preview' && e.data?.profile === myProfile) {
          applyConfig(e.data.config);
        }
      } catch { /* ignore */ }
    });
  }

  // ── Utilities ─────────────────────────────────────────────────────────────
  function formatTime(ms) {
    const total = Math.floor(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  function clamp(val, min, max) { return Math.min(Math.max(val, min), max); }

  // ── rAF ticker ────────────────────────────────────────────────────────────
  function tick() {
    if (durationMs <= 0) return;
    const elapsed = isPlaying ? Date.now() - fetchedAt : 0;
    const current = clamp(progressMs + elapsed, 0, durationMs);
    progressFill.style.width  = `${(current / durationMs) * 100}%`;
    timeCurrentEl.textContent = formatTime(current);
    timeTotalEl.textContent   = formatTime(durationMs);
    rafId = requestAnimationFrame(tick);
  }

  function startTicker() { stopTicker(); rafId = requestAnimationFrame(tick); }
  function stopTicker()  { if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; } }

  // ── Animated swap ─────────────────────────────────────────────────────────
  //
  // Previous bugs and their fixes:
  //
  // 1. isTransitioning permanent lock — animationend silently fails in OBS's
  //    browser source renderer. Fixed by using a safety setTimeout (2× the
  //    animation duration) that force-completes if animationend never fires.
  //    A done-boolean ensures only the first of {animationend, safety timer}
  //    actually runs the callback so they can't double-fire.
  //
  // 2. Timer race between setTimeout(280) and the CSS exit animation — CSS
  //    animations start on the next paint frame (~16ms after the class is
  //    added), so a 280ms timer fired before the 0.28s animation finished.
  //    Fixed by sequencing exit→enter via animationend, not setTimeout.
  //
  // 3. Browser batching class changes in the same frame skips the initial
  //    animation state. Fixed by void el.offsetWidth between class removals
  //    and additions to force a synchronous layout/paint commit (reflow).

  function animatedSwap(exitEl, enterEl, onSwap) {
    if (isTransitioning) return;
    isTransitioning = true;

    // Phase 2: start the enter animation once the exit is done.
    function startEnter() {
      if (onSwap) onSwap();

      // New album art src is now set (onSwap called applyTrackData).
      // Start the blur-in so the new cover unblurs as it enters, making the
      // art reveal feel tied to the slide/fade of the surrounding content.
      artContainer.classList.remove('art-blurring-out');
      void artContainer.offsetWidth;  // force reflow so animation restarts cleanly
      artContainer.classList.add('art-blurring-in');
      // Remove the class after the animation completes so it doesn't interfere
      setTimeout(() => artContainer.classList.remove('art-blurring-in'), 520);

      if (!enterEl) { isTransitioning = false; return; }

      enterEl.classList.add('visible');
      widget.classList.remove('hidden');

      // Force reflow so the browser commits the 'visible' (but pre-animation)
      // state before we add 'is-entering'. Without this, the browser may batch
      // both class additions in the same frame and skip the from{} keyframe.
      void enterEl.offsetWidth;

      enterEl.classList.add('is-entering');

      let enterDone = false;
      const onEnterEnd = (e) => {
        // Ignore animationend events that bubbled up from child elements
        // (pulse-dot, waveform bars, vinyl spin all have their own animations).
        if (e.target !== enterEl) return;
        if (enterDone) return;
        enterDone = true;
        enterEl.removeEventListener('animationend', onEnterEnd);
        enterEl.classList.remove('is-entering');
        isTransitioning = false;
      };
      enterEl.addEventListener('animationend', onEnterEnd);
      // Safety: force-clear if animationend never fires (OBS timing quirk).
      // 2 × 0.36s enter duration = 720ms.
      setTimeout(() => {
        if (enterDone) return;
        enterDone = true;
        enterEl.removeEventListener('animationend', onEnterEnd);
        enterEl.classList.remove('is-entering');
        isTransitioning = false;
      }, 720);
    }

    // Phase 1: exit the current element.
    if (exitEl) {
      // Force reflow before adding 'is-exiting' so the animation always
      // starts from the fully-rendered current state, not a batched one.
      void exitEl.offsetWidth;
      exitEl.classList.add('is-exiting');

      // Blur the album art outward as the content exits — adds depth to the
      // transition so it feels like the song is "moving away" not just sliding.
      artContainer.classList.remove('art-blurring-in');
      void artContainer.offsetWidth;  // reset any in-progress blur-in
      artContainer.classList.add('art-blurring-out');

      let exitDone = false;
      const onExitEnd = (e) => {
        // Ignore animationend events bubbled from child elements.
        if (e.target !== exitEl) return;
        if (exitDone) return;
        exitDone = true;
        exitEl.removeEventListener('animationend', onExitEnd);
        exitEl.classList.remove('visible');
        exitEl.classList.remove('is-exiting');
        artContainer.classList.remove('art-blurring-out');
        startEnter();
      };
      exitEl.addEventListener('animationend', onExitEnd);
      // Safety: 2 × 0.28s exit duration = 560ms.
      setTimeout(() => {
        if (exitDone) return;
        exitDone = true;
        exitEl.removeEventListener('animationend', onExitEnd);
        exitEl.classList.remove('visible');
        exitEl.classList.remove('is-exiting');
        artContainer.classList.remove('art-blurring-out');
        startEnter();
      }, 560);
    } else {
      startEnter();
    }
  }

  // ── State transitions ─────────────────────────────────────────────────────
  function transitionToIdle() {
    if (isTransitioning || currentView === 'idle') return;
    const exitEl = currentView === 'playing' ? playingEl : null;
    animatedSwap(exitEl, idleEl, null);
    currentView = 'idle';
  }

  function transitionToHidden() {
    if (isTransitioning) return;
    if (currentView === null) { widget.classList.add('hidden'); return; }
    isTransitioning = true;
    const exitEl = currentView === 'playing' ? playingEl : idleEl;
    currentView = null;

    // Animate the WIDGET as a whole unit rather than animating the inner
    // content element separately. This ensures the card background slides
    // out with the text instead of the text disappearing and then the
    // background snapping to invisible 280ms later.
    void widget.offsetWidth;
    widget.classList.add('is-hiding');

    let done = false;
    let onWidgetHideEnd;

    const finish = () => {
      if (done) return;
      done = true;
      widget.removeEventListener('animationend', onWidgetHideEnd);
      exitEl.classList.remove('visible');
      widget.classList.remove('is-hiding');
      widget.classList.add('hidden');
      isTransitioning = false;
    };

    // Filter by e.target === widget so child elements' animationend events
    // (pulse-dot, waveform bars, vinyl spin) don't trigger this prematurely.
    onWidgetHideEnd = (e) => {
      if (e.target !== widget) return;
      finish();
    };

    widget.addEventListener('animationend', onWidgetHideEnd);
    setTimeout(finish, 560);  // safety: 2 × 0.28s
  }

  function transitionToPlaying(data) {
    if (isTransitioning) { applyTrackData(data); return; }
    const exitEl = currentView === 'idle' ? idleEl : (currentView === 'playing' ? playingEl : null);
    animatedSwap(exitEl, playingEl, () => applyTrackData(data));
    currentView = 'playing';
  }

  // ── Request toast ─────────────────────────────────────────────────────────
  // Notifications for song requests queue. Multiple requests are queued and
  // shown one at a time so they don't pile up.
  //
  // The toast is anchored just below the widget card via positionToast().
  // Hidden state pulls it behind the widget's bottom edge (z-index trick),
  // then it slides down to reveal itself.

  const TOAST_DURATION_MS = 5000;
  let toastQueue    = [];
  let toastActive   = false;
  let toastHideTimer = null;
  let toastRafId    = null;

  // Position the toast flush against the bottom of the widget card.
  // Called whenever the widget size/layout might have changed.
  function positionToast() {
    if (!toastEl || !widget) return;
    requestAnimationFrame(() => {
      const rect = widget.getBoundingClientRect();
      toastEl.style.top   = `${rect.bottom}px`;
      toastEl.style.left  = `${rect.left}px`;
      toastEl.style.width = `${rect.width}px`;
    });
  }

  // Re-position on resize (layout might have changed)
  window.addEventListener('resize', positionToast);

  function showRequestToast(notification) {
    toastQueue.push(notification);
    if (!toastActive) drainToastQueue();
  }

  function drainToastQueue() {
    if (!toastEl || !toastQueue.length) { toastActive = false; return; }
    toastActive = true;
    const { track, requester } = toastQueue.shift();

    // Fill content
    if (toastTrackEl)  toastTrackEl.textContent  = track.name   || '–';
    if (toastArtistEl) toastArtistEl.textContent = track.artist || '';

    const hasReq    = !!requester;
    const hasArtist = !!track.artist;

    if (toastReqEl)  toastReqEl.textContent   = hasReq ? `@${requester}` : '';
    if (toastSepEl)  toastSepEl.style.display  = (hasArtist && hasReq) ? '' : 'none';

    // Hide "by" text and requester when we don't have that info
    const toastByEl = toastEl?.querySelector('.toast-by');
    if (toastByEl)   toastByEl.style.display   = hasReq ? '' : 'none';
    if (toastReqEl)  toastReqEl.style.display   = hasReq ? '' : 'none';

    // Anchor toast flush against the widget bottom before revealing
    positionToast();

    // Album art
    if (track.albumArt && toastArtInner) {
      toastArtInner.style.backgroundImage = `url(${track.albumArt})`;
      if (toastMusicIcon) toastMusicIcon.style.display = 'none';
    } else if (toastArtInner) {
      toastArtInner.style.backgroundImage = '';
      if (toastMusicIcon) toastMusicIcon.style.display = '';
    }

    // Countdown bar animation (rAF-driven so it resets cleanly)
    cancelAnimationFrame(toastRafId);
    if (toastCountdown) {
      toastCountdown.style.transform = 'scaleX(1)';
      const start = performance.now();
      function tickCountdown(now) {
        const pct = Math.max(0, 1 - (now - start) / TOAST_DURATION_MS);
        if (toastCountdown) toastCountdown.style.transform = `scaleX(${pct})`;
        if (pct > 0) toastRafId = requestAnimationFrame(tickCountdown);
      }
      toastRafId = requestAnimationFrame(tickCountdown);
    }

    // Show
    toastEl.classList.add('visible');
    widget.classList.add('toast-open');   // flattens widget's bottom corners

    // Auto-dismiss after TOAST_DURATION_MS
    clearTimeout(toastHideTimer);
    toastHideTimer = setTimeout(() => {
      toastEl.classList.remove('visible');
      widget.classList.remove('toast-open');  // restore widget's bottom corners
      cancelAnimationFrame(toastRafId);
      // After slide-out animation, show next (if any)
      setTimeout(drainToastQueue, 500);
    }, TOAST_DURATION_MS);
  }

  // ── Cover blur ────────────────────────────────────────────────────────────
  // ── Cover blur crossfade ──────────────────────────────────────────────────
  // Two stacked layers: --prev holds the outgoing cover at full opacity while
  // the main layer fades the new one in on top. Once the transition ends, the
  // prev layer gets cleared silently and the main layer resets for next time.
  let coverBlurFadeTimer = null;

  function updateCoverBlur(url) {
    if (!widgetBgEl) return;

    if (!cfg.coverBlur || !url) {
      // Turning off or no art — just hide both layers cleanly
      widgetBgEl.classList.remove('active');
      widgetBgPrevEl?.classList.remove('active');
      return;
    }

    const currentSrc = widgetBgEl.style.backgroundImage;
    const newSrc     = `url(${url})`;

    if (currentSrc === newSrc) return;  // same cover, nothing to do

    // Step 1: promote current cover to the "prev" layer (shows instantly
    //         beneath at full opacity — no transition on this element)
    if (widgetBgPrevEl && currentSrc) {
      widgetBgPrevEl.style.backgroundImage = currentSrc;
      widgetBgPrevEl.classList.add('active');
    }

    // Step 2: load the new cover on the main layer and trigger fade-in
    //         (opacity: 0 → 0.35 over 1.6s via CSS transition)
    widgetBgEl.style.backgroundImage = newSrc;
    widgetBgEl.classList.add('active');

    // Step 3: once the crossfade is complete, clear the prev layer so it's
    //         ready for the next transition — timing matches the 1.6s CSS transition
    clearTimeout(coverBlurFadeTimer);
    coverBlurFadeTimer = setTimeout(() => {
      if (widgetBgPrevEl) {
        widgetBgPrevEl.classList.remove('active');
        widgetBgPrevEl.style.backgroundImage = '';
      }
    }, 1700);  // slightly past the 1.6s transition so the fade is fully complete
  }

  // ── Magic colors ──────────────────────────────────────────────────────────
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0, l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
        case g: h = ((b - r) / d + 2) / 6; break;
        case b: h = ((r - g) / d + 4) / 6; break;
      }
    }
    return [h, s, l];
  }

  function findVibrantColor(pixels) {
    let best = null, bestScore = -1;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i+1], b = pixels[i+2], a = pixels[i+3];
      if (a < 200) continue;
      const [, s, l] = rgbToHsl(r, g, b);
      if (s < 0.25 || l < 0.18 || l > 0.88) continue;  // skip grays and extremes
      const score = s * (1 - Math.abs(l - 0.48));        // prefer vibrant mid-tones
      if (score > bestScore) { bestScore = score; best = { r, g, b }; }
    }
    return best;
  }

  function extractMagicColors(url) {
    if (!url) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 24;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 24, 24);
        const color = findVibrantColor(ctx.getImageData(0, 0, 24, 24).data);
        if (color) {
          const hex = '#' + [color.r, color.g, color.b].map(v => v.toString(16).padStart(2,'0')).join('');
          const rs  = document.documentElement.style;
          rs.setProperty('--accent',      hex);
          rs.setProperty('--accent-glow', `rgba(${color.r},${color.g},${color.b},0.30)`);
          rs.setProperty('--accent-ring', `rgba(${color.r},${color.g},${color.b},0.14)`);
        }
      } catch { /* canvas taint — keep current accent */ }
    };
    img.src = `/proxy-art?url=${encodeURIComponent(url)}`;
  }

  function setSpinning(playing) {
    const shouldSpin = playing && cfg.vinylSpin !== false;
    if (shouldSpin) {
      // Restore CSS animation (clears any inline override) then start spinning
      artContainer.style.removeProperty('animation-name');
      artContainer.classList.add('spinning');
    } else {
      artContainer.classList.remove('spinning');
      if (cfg.vinylSpin === false) {
        // Spin explicitly disabled: remove animation so art snaps back to 0°
        artContainer.style.animationName = 'none';
      } else {
        // Music just paused: let animation freeze at current rotation
        artContainer.style.removeProperty('animation-name');
      }
    }
    pulseDot.classList.toggle('paused', !playing);
    [waveformLabel, waveformInline].forEach(el => {
      if (el) el.classList.toggle('paused', !playing);
    });
  }

  function updateRequesterDisplay(requester) {
    if (!requesterLine || !requesterName) return;
    if (requester) {
      requesterName.textContent = `@${requester}`;
      requesterLine.classList.add('visible');
    } else {
      requesterLine.classList.remove('visible');
      requesterName.textContent = '';
    }
  }

  function applyTrackData(data) {
    const { track, isPlaying: playing, requester } = data;
    albumArtEl.src           = track.albumArt ?? '';
    trackNameEl.textContent  = track.name;
    artistNameEl.textContent = track.artists;
    progressMs = track.progressMs;
    durationMs = track.durationMs;
    fetchedAt  = Date.now();
    isPlaying  = playing;
    setSpinning(playing);
    updateRequesterDisplay(requester || '');

    // Update cover blur and magic colors whenever a new track loads
    const artUrl = track.albumArt ?? null;
    if (artUrl !== currentAlbumArtUrl) {
      currentAlbumArtUrl = artUrl;
      updateCoverBlur(artUrl);
      if (cfg.magicColors) extractMagicColors(artUrl);
    }
  }

  // ── Poll ──────────────────────────────────────────────────────────────────
  async function poll() {
    let data;
    try {
      const res = await fetch('/now-playing');
      data = await res.json();
    } catch { return; }

    if (data.status === 'unauthenticated') {
      widget.classList.add('hidden');
      stopTicker();
      currentTrackId = null;
      currentView    = null;
      return;
    }

    if (data.status === 'idle' || !data.isPlaying) {
      cfg.hideOnPause ? transitionToHidden() : transitionToIdle();
      stopTicker();
      currentTrackId = null;
      return;
    }

    const newId = data.track.id;
    if (currentView === 'playing' && newId === currentTrackId) {
      progressMs = data.track.progressMs;
      fetchedAt  = Date.now();
      isPlaying  = true;
      setSpinning(true);
      // Refresh requester in case it became available since last poll
      updateRequesterDisplay(data.requester || '');
    } else {
      currentTrackId = newId;
      transitionToPlaying(data);
    }

    startTicker();
  }

  // ── Boot ──────────────────────────────────────────────────────────────────
  initConfig();
  positionToast();  // initial anchor (refines once widget renders)
  poll();
  setInterval(poll, 5000);

})();
