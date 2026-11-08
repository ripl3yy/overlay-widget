/**
 * alerts.js — Twitch alert overlay
 *
 * Connects to the server's SSE stream and listens for 'twitch-alert' events.
 * Alerts are queued and shown one at a time so they never overlap.
 * Sounds are synthesised with the Web Audio API — no external files needed
 * for built-in sounds; custom uploads are served from /sounds/*.
 */
(function () {
  'use strict';

  const stageEl      = document.getElementById('alert-stage');
  const particlePool = document.getElementById('particle-pool');

  // ── Queue ─────────────────────────────────────────────────────────────────
  const queue   = [];
  let   showing = false;

  function enqueue(data) {
    queue.push(data);
    if (!showing) dequeue();
  }

  function dequeue() {
    if (!queue.length) { showing = false; return; }
    showing = true;
    showAlert(queue.shift());
  }

  // ── SSE connection ────────────────────────────────────────────────────────
  const es = new EventSource('/config-stream');
  es.addEventListener('twitch-alert', (e) => {
    try { enqueue(JSON.parse(e.data)); } catch { /* ignore */ }
  });

  // ── Alert type metadata ───────────────────────────────────────────────────
  const TYPES = {
    follow:  { label: 'New Follower',     icon: '🩷', sound: 'chime'   },
    sub:     { label: 'New Subscriber',   icon: '⭐', sound: 'fanfare' },
    giftsub: { label: 'Gift Sub',         icon: '🎁', sound: 'gift'    },
    bits:    { label: 'Cheer',            icon: '💎', sound: 'coins'   },
    raid:    { label: 'Incoming Raid!',   icon: '🚀', sound: 'raid'    },
  };

  // ── Message template renderer ─────────────────────────────────────────────
  function renderMessage(template, data) {
    return (template || '')
      .replace('{username}', `<span class="highlight">${esc(data.username)}</span>`)
      .replace('{count}',    `<span class="highlight">${data.count || 1}</span>`)
      .replace('{amount}',   `<span class="highlight">${(data.amount || 0).toLocaleString()}</span>`)
      .replace('{viewers}',  `<span class="highlight">${(data.viewers || 0).toLocaleString()}</span>`);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  // ── Hex → rgba ────────────────────────────────────────────────────────────
  function hexToRgba(hex, alpha) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    if (!m) return `rgba(29,185,84,${alpha})`;
    return `rgba(${parseInt(m[1],16)},${parseInt(m[2],16)},${parseInt(m[3],16)},${alpha})`;
  }

  // ── Particle burst ────────────────────────────────────────────────────────
  function burstParticles(color, originRect) {
    const count = 18;
    for (let i = 0; i < count; i++) {
      const p = document.createElement('div');
      p.className = 'particle';
      const size  = Math.random() * 10 + 5;
      const angle = (Math.PI * 2 / count) * i + Math.random() * 0.4;
      const dist  = Math.random() * 120 + 60;
      const tx    = Math.cos(angle) * dist;
      const ty    = Math.sin(angle) * dist - 30;  // bias upward
      const dur   = (Math.random() * 0.4 + 0.6).toFixed(2);
      const delay = (Math.random() * 0.15).toFixed(2);

      p.style.cssText = `
        width:${size}px; height:${size}px;
        background:${color};
        left:${originRect.left + originRect.width / 2}px;
        top:${originRect.top + originRect.height / 2}px;
        --tx:${tx.toFixed(1)}px; --ty:${ty.toFixed(1)}px; --dur:${dur}s;
        animation-delay:${delay}s;
        box-shadow: 0 0 6px ${color};
      `;
      particlePool.appendChild(p);
      // Clean up after animation completes
      setTimeout(() => p.remove(), (parseFloat(dur) + parseFloat(delay)) * 1000 + 50);
    }
  }

  // ── Render alert card ─────────────────────────────────────────────────────
  function showAlert(data) {
    const meta     = TYPES[data.type] || TYPES.follow;
    const config   = data.config || {};
    const color    = config.color  || '#4b9cff';
    const duration = config.duration || 5000;
    const volume   = config.volume ?? 0.8;
    const msgTpl   = config.message || '{username}';

    // Build card
    const card = document.createElement('div');
    card.className = 'alert-card entering';
    card.style.setProperty('--alert-color', color);
    card.style.setProperty('--alert-glow',  hexToRgba(color, 0.18));
    card.style.borderColor  = hexToRgba(color, 0.55);

    card.innerHTML = `
      <div class="alert-body">
        <div class="alert-icon">${meta.icon}</div>
        <div class="alert-text">
          <div class="alert-type-label">${esc(meta.label)}</div>
          <div class="alert-username">${esc(data.username)}</div>
          <div class="alert-message">${renderMessage(msgTpl, data)}</div>
        </div>
      </div>
      <div class="alert-countdown"></div>
    `;

    stageEl.appendChild(card);

    // Play sound
    const soundId = config.customSound ? null : (config.sound || meta.sound);
    const customSoundUrl = config.customSound ? `/sounds/${config.customSound}` : null;
    playSound(soundId, customSoundUrl, volume);

    // Particle burst once card is in the DOM and has a rect
    requestAnimationFrame(() => {
      const rect = card.getBoundingClientRect();
      burstParticles(color, rect);
    });

    // Countdown bar (rAF-driven)
    const countdownEl = card.querySelector('.alert-countdown');
    const startTime   = performance.now();
    let   rafId       = null;
    function tickCountdown(now) {
      const pct = Math.max(0, 1 - (now - startTime) / duration);
      if (countdownEl) countdownEl.style.width = `${pct * 100}%`;
      if (pct > 0) rafId = requestAnimationFrame(tickCountdown);
    }
    rafId = requestAnimationFrame(tickCountdown);

    // Auto-dismiss
    setTimeout(() => {
      cancelAnimationFrame(rafId);
      card.classList.remove('entering');
      card.classList.add('exiting');
      card.addEventListener('animationend', () => {
        card.remove();
        // Small gap between alerts
        setTimeout(dequeue, 300);
      }, { once: true });
      // Safety fallback
      setTimeout(() => { card.remove(); dequeue(); }, 800);
    }, duration);
  }

  // ── Web Audio synthesised sounds ──────────────────────────────────────────
  // Each sound is synthesised purely with the Web Audio API — no files needed.
  // custom sounds are loaded from /sounds/ and played via <audio>.

  let audioCtx = null;

  function getAudioCtx() {
    if (!audioCtx || audioCtx.state === 'closed') {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    return audioCtx;
  }

  function playSound(id, customUrl, volume) {
    // Resume AudioContext on first interaction (browser autoplay policy)
    try {
      if (customUrl) {
        const audio = new Audio(customUrl);
        audio.volume = volume;
        audio.play().catch(() => {});
        return;
      }

      const ctx = getAudioCtx();
      if (ctx.state === 'suspended') ctx.resume();

      switch (id) {
        case 'chime':   playChime(ctx, volume);   break;
        case 'fanfare': playFanfare(ctx, volume);  break;
        case 'gift':    playGift(ctx, volume);     break;
        case 'coins':   playCoins(ctx, volume);    break;
        case 'raid':    playRaid(ctx, volume);     break;
      }
    } catch { /* audio context may be unavailable */ }
  }

  // Plays a single tone helper
  function tone(ctx, freq, startTime, duration, vol, type = 'sine') {
    const osc  = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(vol, startTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.05);
  }

  // Chime — ascending C-E-G (follow)
  function playChime(ctx, vol) {
    const t = ctx.currentTime;
    [[523.25, 0], [659.25, 0.14], [783.99, 0.28]].forEach(([f, d]) =>
      tone(ctx, f, t + d, 0.5, vol * 0.35)
    );
  }

  // Fanfare — triumphant rising arpeggio (sub)
  function playFanfare(ctx, vol) {
    const t = ctx.currentTime;
    [[523.25, 0], [659.25, 0.1], [783.99, 0.2], [1046.5, 0.32]].forEach(([f, d]) =>
      tone(ctx, f, t + d, 0.55, vol * 0.32, 'triangle')
    );
    // Underlying warm pad
    tone(ctx, 130.81, t, 0.9, vol * 0.12, 'sine');
  }

  // Gift — sparkly rapid ascending notes (gift sub)
  function playGift(ctx, vol) {
    const t = ctx.currentTime;
    [523, 659, 784, 1047, 1319].forEach((f, i) =>
      tone(ctx, f, t + i * 0.08, 0.4, vol * 0.28)
    );
  }

  // Coins — rapid coin-like chimes (bits)
  function playCoins(ctx, vol) {
    const t = ctx.currentTime;
    [1047, 1319, 1047, 1568, 1319, 1047].forEach((f, i) =>
      tone(ctx, f, t + i * 0.07, 0.22, vol * 0.3, 'triangle')
    );
  }

  // Raid — dramatic rising sweep (raid)
  function playRaid(ctx, vol) {
    const t = ctx.currentTime;
    // Sweep oscillator
    const osc  = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(100, t);
    osc.frequency.exponentialRampToValueAtTime(800, t + 0.8);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(vol * 0.25, t + 0.05);
    gain.gain.setValueAtTime(vol * 0.25, t + 0.65);
    gain.gain.linearRampToValueAtTime(0, t + 0.9);
    osc.start(t);
    osc.stop(t + 1);
    // Accent hits
    [[220, 0.4], [440, 0.6], [880, 0.75]].forEach(([f, d]) =>
      tone(ctx, f, t + d, 0.25, vol * 0.2, 'triangle')
    );
  }

})();
