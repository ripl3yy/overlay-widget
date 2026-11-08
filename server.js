require('dotenv').config();
const express     = require('express');
const axios       = require('axios');
const querystring = require('querystring');
const path        = require('path');
const fs          = require('fs');

// Optional ws package — Songify integration won't work without it but won't crash
let WS = null;
try { WS = require('ws'); } catch {
  console.warn('[Songify] "ws" package not installed — run: npm install ws');
}

// Optional multer — sound file uploads won't work without it
let multer = null;
try { multer = require('multer'); } catch { /* silent — sounds upload disabled */ }

const app  = express();
const PORT = process.env.PORT || 3000;

const CLIENT_ID     = process.env.SPOTIFY_CLIENT_ID;
const CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
const REDIRECT_URI  = `http://127.0.0.1:${PORT}/callback`;
const TOKEN_FILE    = path.join(__dirname, '.spotify-token');
const CONFIG_FILE   = path.join(__dirname, '.widget-config');
const SETTINGS_FILE = path.join(__dirname, '.widget-settings');

// ── Twitch constants ───────────────────────────────────────────────────────────
const TWITCH_CLIENT_ID     = process.env.TWITCH_CLIENT_ID;
const TWITCH_CLIENT_SECRET = process.env.TWITCH_CLIENT_SECRET;
const TWITCH_REDIRECT_URI  = `http://localhost:${PORT}/twitch/callback`;
const TWITCH_TOKEN_FILE    = path.join(__dirname, '.twitch-token');
const ALERTS_CONFIG_FILE   = path.join(__dirname, '.alerts-config');
const SOUNDS_DIR           = path.join(__dirname, 'sounds');
if (!fs.existsSync(SOUNDS_DIR)) fs.mkdirSync(SOUNDS_DIR, { recursive: true });

// ── Token state ───────────────────────────────────────────────────────────────
let accessToken  = null;
let refreshToken = null;
let tokenExpiry  = 0;

if (fs.existsSync(TOKEN_FILE)) {
  try {
    const saved = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
    refreshToken = saved.refreshToken ?? null;
    if (refreshToken) console.log('[Auth] Saved token found — will refresh on first request.');
  } catch { console.warn('[Auth] Could not read saved token file, starting fresh.'); }
}

// ── Twitch token state ─────────────────────────────────────────────────────────
let twitchAccessToken  = null;
let twitchRefreshToken = null;
let twitchTokenExpiry  = 0;
let twitchUserId       = null;
let twitchUserName     = null;

if (fs.existsSync(TWITCH_TOKEN_FILE)) {
  try {
    const saved = JSON.parse(fs.readFileSync(TWITCH_TOKEN_FILE, 'utf8'));
    twitchAccessToken  = saved.accessToken  ?? null;
    twitchRefreshToken = saved.refreshToken ?? null;
    twitchTokenExpiry  = saved.expiry       ?? 0;
    twitchUserId       = saved.userId       ?? null;
    twitchUserName     = saved.userName     ?? null;
    if (twitchRefreshToken) console.log(`[Twitch] Saved token found for @${twitchUserName}`);
  } catch { console.warn('[Twitch] Could not read saved token file.'); }
}

function saveTwitchToken() {
  fs.writeFileSync(TWITCH_TOKEN_FILE, JSON.stringify({
    accessToken: twitchAccessToken, refreshToken: twitchRefreshToken,
    expiry: twitchTokenExpiry, userId: twitchUserId, userName: twitchUserName,
  }), 'utf8');
}

// ── Alerts config ──────────────────────────────────────────────────────────────
const DEFAULT_ALERTS_CONFIG = {
  follow:  { enabled: true, color: '#4b9cff', sound: 'chime',   customSound: null, volume: 0.8, duration: 5000, message: '{username} just followed! 🎉' },
  sub:     { enabled: true, color: '#a855f7', sound: 'fanfare', customSound: null, volume: 0.8, duration: 6000, message: '{username} just subscribed! ⭐' },
  giftsub: { enabled: true, color: '#ec4899', sound: 'gift',    customSound: null, volume: 0.8, duration: 6000, message: '{username} gifted {count} sub(s)! 🎁' },
  bits:    { enabled: true, color: '#f59e0b', sound: 'coins',   customSound: null, volume: 0.8, duration: 5000, message: '{username} cheered {amount} bits! 💎' },
  raid:    { enabled: true, color: '#ef4444', sound: 'raid',    customSound: null, volume: 0.8, duration: 8000, message: '{username} is raiding with {viewers} viewers! 🚀' },
};

let alertsConfig = JSON.parse(JSON.stringify(DEFAULT_ALERTS_CONFIG));

if (fs.existsSync(ALERTS_CONFIG_FILE)) {
  try {
    const saved = JSON.parse(fs.readFileSync(ALERTS_CONFIG_FILE, 'utf8'));
    for (const key of Object.keys(DEFAULT_ALERTS_CONFIG)) {
      if (saved[key]) alertsConfig[key] = { ...DEFAULT_ALERTS_CONFIG[key], ...saved[key] };
    }
    console.log('[Alerts] Config loaded.');
  } catch { console.warn('[Alerts] Could not read alerts config.'); }
}

function saveAlertsConfig() {
  fs.writeFileSync(ALERTS_CONFIG_FILE, JSON.stringify(alertsConfig, null, 2), 'utf8');
}

// ── Config defaults ────────────────────────────────────────────────────────────
const CONFIG_DEFAULTS = {
  accentColor:     '#1DB954',
  bgCard:          'rgba(10, 10, 15, 0.90)',
  textPrimary:     '#ECEDF2',
  textSecondary:   '#68687A',
  widgetWidth:     400,
  artSize:         72,
  borderRadius:    14,
  padding:         14,
  artShape:        'circle',
  artGlow:         true,
  vinylSpeed:      22,
  vinylSpin:       true,
  transitionStyle: 'slide',
  pulseEnabled:    true,
  hideOnPause:     false,
  layout:          'standard',
  coverBlur:       false,
  magicColors:     false,
  colorMode:       'dark',
  fontPairing:     'grotesk-mono',  // see FONT_PAIRINGS below for options
  customCss:       '',
  waveformEnabled: true,
};

// ── Curated font pairings ──────────────────────────────────────────────────────
// id → { label, heading (track name/labels), mono (timestamps), googleFontsUrl }
const FONT_PAIRINGS = {
  'grotesk-mono': {
    label: 'Space Grotesk + Space Mono',
    heading: "'Space Grotesk', system-ui, sans-serif",
    mono:    "'Space Mono', 'Courier New', monospace",
    googleFontsUrl: 'family=Space+Grotesk:wght@400;500;600&family=Space+Mono',
  },
  'inter-jetbrains': {
    label: 'Inter + JetBrains Mono',
    heading: "'Inter', system-ui, sans-serif",
    mono:    "'JetBrains Mono', 'Courier New', monospace",
    googleFontsUrl: 'family=Inter:wght@400;500;600&family=JetBrains+Mono',
  },
  'poppins-roboto-mono': {
    label: 'Poppins + Roboto Mono',
    heading: "'Poppins', system-ui, sans-serif",
    mono:    "'Roboto Mono', 'Courier New', monospace",
    googleFontsUrl: 'family=Poppins:wght@400;500;600&family=Roboto+Mono',
  },
  'manrope-ibm-mono': {
    label: 'Manrope + IBM Plex Mono',
    heading: "'Manrope', system-ui, sans-serif",
    mono:    "'IBM Plex Mono', 'Courier New', monospace",
    googleFontsUrl: 'family=Manrope:wght@400;500;600&family=IBM+Plex+Mono',
  },
  'outfit-space-mono': {
    label: 'Outfit + Space Mono',
    heading: "'Outfit', system-ui, sans-serif",
    mono:    "'Space Mono', 'Courier New', monospace",
    googleFontsUrl: 'family=Outfit:wght@400;500;600&family=Space+Mono',
  },
};

// ── Server-level settings (not per-profile) ────────────────────────────────────
let serverSettings = { songifyEnabled: false, songifyPort: 65530 };

if (fs.existsSync(SETTINGS_FILE)) {
  try {
    serverSettings = { ...serverSettings, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) };
    console.log('[Settings] Loaded. Songify:', serverSettings.songifyEnabled ? `enabled on port ${serverSettings.songifyPort}` : 'disabled');
  } catch { console.warn('[Settings] Could not read settings file, using defaults.'); }
}

function saveSettings() {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(serverSettings, null, 2), 'utf8');
}

// ── Profile storage ────────────────────────────────────────────────────────────
let widgetProfiles = {
  main: { name: 'Main', config: { ...CONFIG_DEFAULTS } },
  game: { name: 'In Game', config: {
    ...CONFIG_DEFAULTS, widgetWidth: 300, artSize: 48,
    borderRadius: 10, padding: 8, artGlow: false, layout: 'compact',
  }},
};

function saveProfiles() {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify({ profiles: widgetProfiles }, null, 2), 'utf8');
}

if (fs.existsSync(CONFIG_FILE)) {
  try {
    const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    if (saved.profiles) {
      widgetProfiles = saved.profiles;
      for (const id of Object.keys(widgetProfiles)) {
        widgetProfiles[id].config = { ...CONFIG_DEFAULTS, ...widgetProfiles[id].config };
      }
      console.log('[Config] Profiles loaded:', Object.keys(widgetProfiles).join(', '));
    } else {
      widgetProfiles = { main: { name: 'Main', config: { ...CONFIG_DEFAULTS, ...saved } } };
      saveProfiles();
      console.log('[Config] Migrated legacy config to profile format.');
    }
  } catch { console.warn('[Config] Could not read config file, using defaults.'); }
}

// ── SSE subscribers ────────────────────────────────────────────────────────────
const configSubscribers = new Set();

function broadcastConfig(profileId, config) {
  const payload = `data: ${JSON.stringify({ profile: profileId, config })}\n\n`;
  for (const res of configSubscribers) {
    try { res.write(payload); } catch { configSubscribers.delete(res); }
  }
}

function broadcastEvent(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of configSubscribers) {
    try { res.write(payload); } catch { configSubscribers.delete(res); }
  }
}

// ── Songify / Song-request detection ──────────────────────────────────────────
//
// Songify's WebSocket server is COMMAND-only — it receives instructions (skip,
// queue_add, etc.) but does NOT push state back to connected clients.  Widgets
// on songify.rocks poll Songify's HTTP endpoint instead.
//
// Our approach:
//   1. Stay connected to Songify's WebSocket (useful for sending commands later,
//      and in case a future version does push events).
//   2. Poll Spotify's own /v1/me/player/queue every 4 s to detect new songs.
//      When a track ID appears that wasn't there before → a viewer just requested
//      it via Songify.
//   3. Also probe Songify's HTTP endpoint and log its response so we can figure
//      out whether it exposes requester info.
// ─────────────────────────────────────────────────────────────────────────────

let songifyWs           = null;
let songifyReconnTimer  = null;

// Stores Spotify track ID → requester name for songs added via Songify.
// Checked when now-playing updates so the widget can show who requested it.
const requestedSongsMap = new Map();

// Songify HTTP probe (first-hit diagnostics)
let songifyHttpLogged = false;

function connectToSongify(port) {
  if (!WS) return;
  clearTimeout(songifyReconnTimer);
  if (songifyWs) { songifyWs.removeAllListeners(); songifyWs.terminate(); songifyWs = null; }

  console.log(`[Songify] Connecting to ws://localhost:${port}…`);
  try {
    songifyWs = new WS(`ws://localhost:${port}`);

    songifyWs.on('open', () => {
      console.log('[Songify] ✓ Connected (WebSocket is command-only; queue detection via Spotify API)');
      broadcastEvent('songify-status', { connected: true });
      // Send discovery pings — undocumented, Songify may or may not respond
      const pings = ['get_song', 'get_queue', 'song_info'];
      for (const action of pings) {
        try { songifyWs.send(JSON.stringify({ action })); } catch { }
      }
    });

    songifyWs.on('message', (raw) => {
      // Songify rarely (maybe never) pushes data, but log the first message
      // we do receive so the user can inspect the format.
      try {
        const msg = JSON.parse(raw.toString());
        console.log('[Songify] Received WS message. Keys:', Object.keys(msg).join(', '));
        console.log('[Songify] Raw:', JSON.stringify(msg).slice(0, 400));
      } catch (e) {
        console.log('[Songify] Non-JSON WS message:', raw.toString().slice(0, 200));
      }
    });

    songifyWs.on('close', () => {
      console.log('[Songify] Disconnected. Retrying in 15s…');
      songifyWs = null;
      broadcastEvent('songify-status', { connected: false });
      if (serverSettings.songifyEnabled) {
        songifyReconnTimer = setTimeout(() => connectToSongify(port), 15000);
      }
    });

    songifyWs.on('error', () => { /* close event will handle logging */ });
  } catch (err) {
    console.warn('[Songify] Connection error:', err.message);
  }
}

function disconnectFromSongify() {
  clearTimeout(songifyReconnTimer);
  if (songifyWs) { songifyWs.removeAllListeners(); songifyWs.terminate(); songifyWs = null; }
  broadcastEvent('songify-status', { connected: false });
  console.log('[Songify] Disconnected.');
}

// ── Songify HTTP queue polling ─────────────────────────────────────────────────
// Songify's HTTP endpoint (http://localhost:PORT/) returns:
//   { UserInfo, SongifyInfo, Track, Queue }
//
// The Queue array contains ONLY viewer requests — NOT shuffle songs — so we
// avoid false positives entirely. It also includes who requested each song.
//
// We replaced Spotify's /v1/me/player/queue polling with this because Spotify's
// queue includes every upcoming track (shuffle, radio, etc.), making it
// impossible to distinguish requests from what Spotify auto-queued.

let sqMap   = new Map();  // unique-key → parsed item
let sqReady = false;
let sqTimer = null;
const SQ_MS = 4000;

function parseQueueItem(item) {
  // Field names confirmed from Songify's Queue.Requests response:
  //   queueid, trackid, title, artist, albumcover, requester, FullRequester
  const d = item.Data || item;
  return {
    id:        item.queueid    || item.trackid   || d.SongID    || d.songId   || null,
    spotifyId: item.trackid    || d.SongID       || d.songId    || null,   // Spotify track ID for map lookup
    name:      item.title      || d.Title        || d.title     || 'Unknown',
    artist:    item.artist     || d.Artists      || d.artists   || '',
    albumArt:  item.albumcover || item.albumCover || d.CoverUrl  || d.Thumbnail || null,
    // Prefer FullRequester.DisplayName (proper Twitch display name casing)
    // over the flat requester string
    requester: item.FullRequester?.DisplayName
            || item.requester  || item.RequestedBy
            || d.Requester     || '',
  };
}

async function pollSongifyQueue() {
  try {
    const res = await axios.get(
      `http://localhost:${serverSettings.songifyPort}/`,
      { timeout: 3000, validateStatus: s => s < 500 }
    );

    if (res.status !== 200 || !res.data) {
      if (!sqReady) console.log(`[Queue] Songify HTTP returned ${res?.status ?? 'no response'} — will retry…`);
      return;
    }

    // Log the endpoint structure once — including the Queue object contents
    // so we can see exactly what Songify sends and parse it correctly
    if (!songifyHttpLogged) {
      songifyHttpLogged = true;
      console.log(`[Queue] Songify HTTP keys: ${Object.keys(res.data).join(', ')}`);
      const qt = res.data.Queue === null ? 'null' : Array.isArray(res.data.Queue) ? `array[${res.data.Queue.length}]` : typeof res.data.Queue;
      console.log(`[Queue] Queue field type: ${qt}`);
      if (res.data.Queue && typeof res.data.Queue === 'object' && !Array.isArray(res.data.Queue)) {
        console.log(`[Queue] Queue object keys: ${Object.keys(res.data.Queue).join(', ')}`);
        console.log(`[Queue] Queue sample: ${JSON.stringify(res.data.Queue).slice(0, 600)}`);
      }
    }

    // Songify can return Queue as: an array, null (empty), or a plain object.
    // From the logged structure we know it's an object with a Requests array.
    let rawQueue = [];
    if (Array.isArray(res.data.Queue)) {
      rawQueue = res.data.Queue;
    } else if (res.data.Queue && typeof res.data.Queue === 'object') {
      const q = res.data.Queue;
      // Confirmed field name from Songify's response
      if      (Array.isArray(q.Requests))    rawQueue = q.Requests;
      else if (Array.isArray(q.songRequests)) rawQueue = q.songRequests;
      else if (Array.isArray(q.Songs))        rawQueue = q.Songs;
      else if (Array.isArray(q.Items))        rawQueue = q.Items;
      else if (Array.isArray(q.Data))         rawQueue = q.Data;
      else {
        rawQueue = Object.values(q).filter(v => v && typeof v === 'object' && !Array.isArray(v));
      }
    }
    // null → rawQueue stays []

    // Sanity-check: if there's no Track or UserInfo either, we're probably
    // hitting the wrong endpoint — warn the user rather than silently polling
    if (!res.data.Track && !res.data.UserInfo) {
      console.log('[Queue] Unexpected response format. Double-check the Songify port in the dashboard.');
      return;
    }

    const newMap = new Map();
    for (const item of rawQueue) {
      const f   = parseQueueItem(item);
      const key = f.id || `${f.name}::${f.artist}`;
      newMap.set(key, f);
    }

    if (!sqReady) {
      sqMap   = newMap;
      sqReady = true;
      console.log(`[Queue] Baseline: ${newMap.size} viewer request${newMap.size !== 1 ? 's' : ''} in queue.`);
      return;
    }

    // Notify for every item that appeared since the last poll
    for (const [key, f] of newMap) {
      if (sqMap.has(key)) continue;
      console.log(`[Queue] ♪ "${f.name}" by ${f.artist}${f.requester ? ` — @${f.requester}` : ''}`);

      // Store for now-playing matching so the widget shows who requested it
      if (f.spotifyId && f.requester) {
        requestedSongsMap.set(f.spotifyId, f.requester);
      }

      broadcastEvent('song-request', {
        track: { name: f.name, artist: f.artist, albumArt: f.albumArt },
        requester: f.requester,
      });
    }

    sqMap = newMap;
  } catch (err) {
    if (!sqReady) console.log(`[Queue] Cannot reach Songify HTTP (${err.message}) — is Songify running?`);
  }
}

function startQueuePolling() {
  clearInterval(sqTimer);
  sqReady = false;
  sqMap   = new Map();
  pollSongifyQueue();
  sqTimer = setInterval(pollSongifyQueue, SQ_MS);
  console.log('[Queue] Polling Songify request queue…');
}

function stopQueuePolling() {
  clearInterval(sqTimer);
  sqTimer = null;
  console.log('[Queue] Polling stopped.');
}

// Auto-connect on startup if enabled
if (serverSettings.songifyEnabled) {
  connectToSongify(serverSettings.songifyPort);
  startQueuePolling();
}

// ── Twitch EventSub ────────────────────────────────────────────────────────────
let twitchWs          = null;
let twitchSessionId   = null;
let twitchReconnTimer = null;

async function ensureTwitchToken() {
  if (twitchAccessToken && Date.now() < twitchTokenExpiry - 60_000) return twitchAccessToken;
  if (!twitchRefreshToken) return null;
  try {
    const { data } = await axios.post('https://id.twitch.tv/oauth2/token',
      querystring.stringify({
        grant_type:    'refresh_token',
        refresh_token: twitchRefreshToken,
        client_id:     TWITCH_CLIENT_ID,
        client_secret: TWITCH_CLIENT_SECRET,
      }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );
    twitchAccessToken  = data.access_token;
    twitchRefreshToken = data.refresh_token || twitchRefreshToken;
    twitchTokenExpiry  = Date.now() + data.expires_in * 1000;
    saveTwitchToken();
    console.log('[Twitch] Token refreshed.');
    return twitchAccessToken;
  } catch (err) {
    console.error('[Twitch] Token refresh failed:', err.response?.data ?? err.message);
    twitchAccessToken = null;
    return null;
  }
}

async function subscribeToTwitchEvents() {
  if (!twitchSessionId || !twitchUserId) return;
  const token = await ensureTwitchToken();
  if (!token) return;

  const headers = {
    'Authorization':  `Bearer ${token}`,
    'Client-Id':      TWITCH_CLIENT_ID,
    'Content-Type':   'application/json',
  };
  const subs = [
    { type: 'channel.follow',            version: '2', condition: { broadcaster_user_id: twitchUserId, moderator_user_id: twitchUserId } },
    { type: 'channel.subscribe',         version: '1', condition: { broadcaster_user_id: twitchUserId } },
    { type: 'channel.subscription.gift', version: '1', condition: { broadcaster_user_id: twitchUserId } },
    { type: 'channel.cheer',             version: '1', condition: { broadcaster_user_id: twitchUserId } },
    { type: 'channel.raid',              version: '1', condition: { to_broadcaster_user_id: twitchUserId } },
  ];
  for (const sub of subs) {
    try {
      await axios.post('https://api.twitch.tv/helix/eventsub/subscriptions',
        { ...sub, transport: { method: 'websocket', session_id: twitchSessionId } },
        { headers, validateStatus: s => s < 500 }
      );
      console.log(`[Twitch] Subscribed to ${sub.type}`);
    } catch (err) {
      console.error(`[Twitch] Could not subscribe to ${sub.type}:`, err.message);
    }
  }
}

function handleTwitchNotification(payload) {
  const type  = payload.subscription?.type;
  const event = payload.event;
  if (!type || !event) return;

  let alert = null;
  if (type === 'channel.follow' && alertsConfig.follow.enabled) {
    alert = { type: 'follow', username: event.user_name, config: alertsConfig.follow };
  } else if (type === 'channel.subscribe' && !event.is_gift && alertsConfig.sub.enabled) {
    alert = { type: 'sub', username: event.user_name, tier: event.tier, config: alertsConfig.sub };
  } else if (type === 'channel.subscription.gift' && alertsConfig.giftsub.enabled) {
    alert = {
      type: 'giftsub',
      username: event.is_anonymous ? 'An Anonymous Gifter' : event.user_name,
      count: event.total, tier: event.tier,
      config: alertsConfig.giftsub,
    };
  } else if (type === 'channel.cheer' && alertsConfig.bits.enabled) {
    alert = {
      type: 'bits',
      username: event.is_anonymous ? 'Anonymous' : event.user_name,
      amount: event.bits, message: event.message,
      config: alertsConfig.bits,
    };
  } else if (type === 'channel.raid' && alertsConfig.raid.enabled) {
    alert = {
      type: 'raid',
      username: event.from_broadcaster_user_name,
      viewers: event.viewers,
      config: alertsConfig.raid,
    };
  }

  if (alert) {
    broadcastEvent('twitch-alert', alert);
    console.log(`[Twitch] ⚡ ${alert.type} from @${alert.username}`);
  }
}

function connectTwitchEventSub() {
  if (!WS || !twitchRefreshToken) return;
  clearTimeout(twitchReconnTimer);
  if (twitchWs) { twitchWs.removeAllListeners(); twitchWs.terminate(); twitchWs = null; }

  console.log('[Twitch] Connecting to EventSub WebSocket…');
  twitchWs = new WS('wss://eventsub.wss.twitch.tv/ws');

  twitchWs.on('open', () => console.log('[Twitch] EventSub connected.'));

  twitchWs.on('message', async (raw) => {
    try {
      const msg     = JSON.parse(raw.toString());
      const msgType = msg.metadata?.message_type;

      if (msgType === 'session_welcome') {
        twitchSessionId = msg.payload.session.id;
        console.log('[Twitch] Session ready. Subscribing to events…');
        await subscribeToTwitchEvents();
        broadcastEvent('twitch-status', { connected: true, userName: twitchUserName });
      } else if (msgType === 'notification') {
        handleTwitchNotification(msg.payload);
      } else if (msgType === 'session_reconnect') {
        // Twitch requested a reconnect — connect to the new URL first,
        // then close the old socket once the new one is ready.
        const newUrl = msg.payload.session.reconnect_url;
        const newWs  = new WS(newUrl);
        newWs.on('open', () => {
          if (twitchWs) { twitchWs.removeAllListeners(); twitchWs.terminate(); }
          twitchWs = newWs;
        });
      }
    } catch { /* ignore malformed */ }
  });

  twitchWs.on('close', () => {
    console.log('[Twitch] EventSub disconnected. Retrying in 15s…');
    twitchWs = null;
    twitchSessionId = null;
    broadcastEvent('twitch-status', { connected: false });
    if (twitchRefreshToken) {
      twitchReconnTimer = setTimeout(connectTwitchEventSub, 15000);
    }
  });

  twitchWs.on('error', () => {});
}

// Auto-connect EventSub if token is saved
if (twitchRefreshToken) {
  ensureTwitchToken().then(token => { if (token) connectTwitchEventSub(); });
}


app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/dashboard', express.static(path.join(__dirname, 'dashboard')));

// ── Root ───────────────────────────────────────────────────────────────────────
app.get('/', (_req, res) => res.redirect(accessToken ? '/widget' : '/login'));

// ── Login ──────────────────────────────────────────────────────────────────────
app.get('/login', (_req, res) => {
  if (!CLIENT_ID || !CLIENT_SECRET) {
    return res.status(500).send(`<html><body style="font-family:system-ui;background:#111;color:#f55;padding:40px;">
      <h2>Missing credentials</h2>
      <p>Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in .env, then restart.</p>
    </body></html>`);
  }
  const params = querystring.stringify({
    response_type: 'code', client_id: CLIENT_ID,
    scope: 'user-read-currently-playing user-read-playback-state',
    redirect_uri: REDIRECT_URI,
  });
  res.redirect(`https://accounts.spotify.com/authorize?${params}`);
});

// ── Callback ───────────────────────────────────────────────────────────────────
app.get('/callback', async (req, res) => {
  const { code, error } = req.query;
  if (error || !code) {
    return res.status(400).send(`<html><body style="font-family:system-ui;background:#111;color:#f55;padding:40px;">
      <h2>Auth error</h2><p>${error ?? 'No code received from Spotify.'}</p>
    </body></html>`);
  }
  try {
    const { data } = await axios.post(
      'https://accounts.spotify.com/api/token',
      querystring.stringify({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}` } },
    );
    accessToken = data.access_token; refreshToken = data.refresh_token;
    tokenExpiry = Date.now() + data.expires_in * 1000;
    fs.writeFileSync(TOKEN_FILE, JSON.stringify({ refreshToken }), 'utf8');
    console.log('[Auth] Tokens received.');
    res.send(`<html><body style="font-family:system-ui;background:#0d0d10;color:#eee;
      display:flex;flex-direction:column;align-items:center;justify-content:center;
      height:100vh;margin:0;gap:16px;text-align:center;">
      <div style="font-size:48px">✓</div>
      <h2 style="color:#1DB954;margin:0">Authenticated!</h2>
      <p>Dashboard: <a href="/dashboard" style="color:#1DB954">http://localhost:${PORT}/dashboard</a></p>
    </body></html>`);
  } catch (err) {
    console.error('[Auth] Token exchange failed:', err.response?.data ?? err.message);
    res.status(500).send(`<html><body style="font-family:system-ui;background:#111;color:#f55;padding:40px;">
      <h2>Token exchange failed</h2><pre>${JSON.stringify(err.response?.data, null, 2)}</pre>
    </body></html>`);
  }
});

// ── Token refresh ──────────────────────────────────────────────────────────────
async function ensureToken() {
  if (accessToken && Date.now() < tokenExpiry - 60_000) return accessToken;
  if (!refreshToken) return null;
  try {
    const { data } = await axios.post(
      'https://accounts.spotify.com/api/token',
      querystring.stringify({ grant_type: 'refresh_token', refresh_token: refreshToken }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}` } },
    );
    accessToken = data.access_token; tokenExpiry = Date.now() + data.expires_in * 1000;
    if (data.refresh_token) refreshToken = data.refresh_token;
    console.log('[Auth] Token refreshed.');
    return accessToken;
  } catch (err) {
    console.error('[Auth] Refresh failed:', err.response?.data ?? err.message);
    accessToken = null; return null;
  }
}

// ── Server settings ────────────────────────────────────────────────────────────
app.get('/settings', (_req, res) => res.json(serverSettings));

app.post('/settings', (req, res) => {
  const { songifyEnabled, songifyPort } = req.body;
  let changed = false;

  if (typeof songifyEnabled === 'boolean' && songifyEnabled !== serverSettings.songifyEnabled) {
    serverSettings.songifyEnabled = songifyEnabled; changed = true;
  }
  if (typeof songifyPort === 'number' && songifyPort > 1024 && songifyPort < 65536 && songifyPort !== serverSettings.songifyPort) {
    serverSettings.songifyPort = songifyPort; changed = true;
  }

  saveSettings();

  if (serverSettings.songifyEnabled) {
    if (changed || req.body.forceReconnect) connectToSongify(serverSettings.songifyPort);
    startQueuePolling();
  } else {
    disconnectFromSongify();
    stopQueuePolling();
  }

  res.json({ ok: true, settings: serverSettings });
});

app.get('/songify-status', (_req, res) => {
  res.json({ connected: songifyWs?.readyState === (WS?.OPEN ?? 1) });
});

// Send a test notification to the widget (without needing Songify connected)
app.post('/test-request', (_req, res) => {
  broadcastEvent('song-request', {
    track: { name: 'Bohemian Rhapsody', artist: 'Queen', albumArt: null },
    requester: 'TestViewer123',
  });
  res.json({ ok: true });
});

// ── Font pairings (for dashboard selector + widget Google Fonts loading) ──────
app.get('/font-pairings', (_req, res) => {
  res.json(Object.entries(FONT_PAIRINGS).map(([id, f]) => ({ id, label: f.label })));
});

// Full detail (family strings + Google Fonts URL) — used by the widget to load fonts
app.get('/font-pairings/:id', (req, res) => {
  const f = FONT_PAIRINGS[req.params.id] || FONT_PAIRINGS['grotesk-mono'];
  res.json(f);
});

// ── Profiles — list ────────────────────────────────────────────────────────────
app.get('/profiles', (_req, res) => {
  res.json(Object.entries(widgetProfiles).map(([id, p]) => ({
    id, name: p.name,
    url: `http://localhost:${PORT}/widget${id === 'main' ? '' : `?profile=${id}`}`,
  })));
});

app.post('/profiles', (req, res) => {
  const { name, baseProfileId } = req.body;
  if (!name || typeof name !== 'string') return res.status(400).json({ error: 'name is required' });
  let id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `p-${Date.now()}`;
  if (widgetProfiles[id]) id = `${id}-${Date.now()}`;
  const baseConfig = (baseProfileId && widgetProfiles[baseProfileId])
    ? { ...widgetProfiles[baseProfileId].config } : { ...CONFIG_DEFAULTS };
  widgetProfiles[id] = { name: name.trim(), config: baseConfig };
  saveProfiles();
  res.json({ id, name: name.trim(), url: `http://localhost:${PORT}/widget?profile=${id}` });
});

app.patch('/profiles/:id', (req, res) => {
  const { id } = req.params; const { name } = req.body;
  if (!widgetProfiles[id]) return res.status(404).json({ error: 'Profile not found' });
  if (!name) return res.status(400).json({ error: 'name is required' });
  widgetProfiles[id].name = name.trim(); saveProfiles();
  res.json({ ok: true });
});

app.delete('/profiles/:id', (req, res) => {
  const { id } = req.params;
  if (!widgetProfiles[id]) return res.status(404).json({ error: 'Profile not found' });
  if (Object.keys(widgetProfiles).length <= 1) return res.status(400).json({ error: 'Cannot delete the last profile' });
  delete widgetProfiles[id]; saveProfiles();
  res.json({ ok: true });
});

// ── Config — GET ───────────────────────────────────────────────────────────────
app.get('/config', (req, res) => {
  const profileId = req.query.profile || 'main';
  const profile   = widgetProfiles[profileId] ?? widgetProfiles[Object.keys(widgetProfiles)[0]];
  res.json(profile.config);
});

// ── Config — POST ──────────────────────────────────────────────────────────────
app.post('/config', (req, res) => {
  const profileId = req.query.profile || 'main';
  if (!widgetProfiles[profileId]) return res.status(404).json({ error: 'Profile not found' });
  const incoming = req.body;
  const updated  = { ...widgetProfiles[profileId].config };
  for (const k of ['accentColor', 'bgCard', 'textPrimary', 'textSecondary']) {
    if (typeof incoming[k] === 'string') updated[k] = incoming[k];
  }
  const nums = { widgetWidth:[200,800], artSize:[40,120], borderRadius:[0,40], padding:[4,40], vinylSpeed:[5,120] };
  for (const [k, [min, max]] of Object.entries(nums)) {
    if (incoming[k] !== undefined) { const v = Number(incoming[k]); if (!isNaN(v)) updated[k] = Math.min(Math.max(v, min), max); }
  }
  for (const k of ['pulseEnabled', 'artGlow', 'hideOnPause', 'vinylSpin', 'coverBlur', 'magicColors', 'waveformEnabled']) {
    if (typeof incoming[k] === 'boolean') updated[k] = incoming[k];
  }
  if (['slide','fade'].includes(incoming.transitionStyle))               updated.transitionStyle = incoming.transitionStyle;
  if (['circle','rounded'].includes(incoming.artShape))                  updated.artShape        = incoming.artShape;
  if (['standard','compact','minimal','wide'].includes(incoming.layout)) updated.layout          = incoming.layout;
  if (['dark','light'].includes(incoming.colorMode))                     updated.colorMode       = incoming.colorMode;
  if (Object.keys(FONT_PAIRINGS).includes(incoming.fontPairing))         updated.fontPairing     = incoming.fontPairing;
  if (typeof incoming.customCss === 'string')                            updated.customCss       = incoming.customCss.slice(0, 20000); // sane upper bound
  widgetProfiles[profileId].config = updated;
  saveProfiles(); broadcastConfig(profileId, updated);
  res.json({ ok: true, config: updated });
});

// ── Config — reset ─────────────────────────────────────────────────────────────
app.post('/config/reset', (req, res) => {
  const profileId = req.query.profile || 'main';
  if (!widgetProfiles[profileId]) return res.status(404).json({ error: 'Profile not found' });
  widgetProfiles[profileId].config = { ...CONFIG_DEFAULTS };
  saveProfiles(); broadcastConfig(profileId, widgetProfiles[profileId].config);
  res.json({ ok: true, config: widgetProfiles[profileId].config });
});

// ── Config stream — SSE ────────────────────────────────────────────────────────
app.get('/config-stream', (req, res) => {
  res.setHeader('Content-Type',  'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection',    'keep-alive');
  res.flushHeaders();
  res.write(': connected\n\n');

  // Send current Songify connection status immediately
  const isConnected = songifyWs?.readyState === (WS?.OPEN ?? 1);
  res.write(`event: songify-status\ndata: ${JSON.stringify({ connected: isConnected })}\n\n`);

  configSubscribers.add(res);
  req.on('close', () => configSubscribers.delete(res));
});

// ── Album art proxy (for magic colors CORS) ────────────────────────────────────
app.get('/proxy-art', async (req, res) => {
  const { url } = req.query;
  if (!url || !/^https:\/\//.test(url)) return res.status(400).end();
  try {
    const img = await axios.get(url, { responseType: 'arraybuffer', timeout: 8000 });
    res.setHeader('Content-Type',  img.headers['content-type'] || 'image/jpeg');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(Buffer.from(img.data));
  } catch { res.status(404).end(); }
});

// ── Now playing ────────────────────────────────────────────────────────────────
app.get('/now-playing', async (_req, res) => {
  const token = await ensureToken();
  if (!token) return res.json({ status: 'unauthenticated' });
  try {
    const response = await axios.get('https://api.spotify.com/v1/me/player/currently-playing', {
      headers: { Authorization: `Bearer ${token}` }, validateStatus: (s) => s < 500,
    });
    if (response.status === 204 || !response.data?.item) return res.json({ status: 'idle' });
    const { item: track, is_playing, progress_ms } = response.data;

    // Check if this track was requested by a viewer via Songify
    const requester = requestedSongsMap.get(track.id) || '';

    res.json({ status: 'playing', isPlaying: is_playing, requester, track: {
      id: track.id, name: track.name, artists: track.artists.map((a) => a.name).join(', '),
      album: track.album.name, albumArt: track.album.images[0]?.url ?? null,
      durationMs: track.duration_ms, progressMs: progress_ms,
    }});
  } catch (err) {
    console.error('[API] Now-playing error:', err.response?.data ?? err.message);
    res.status(500).json({ status: 'error', message: err.message });
  }
});

// ── Twitch OAuth ───────────────────────────────────────────────────────────────
app.get('/twitch/login', (_req, res) => {
  if (!TWITCH_CLIENT_ID || !TWITCH_CLIENT_SECRET)
    return res.status(500).send('Add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET to your .env file.');
  const params = querystring.stringify({
    response_type: 'code',
    client_id:     TWITCH_CLIENT_ID,
    redirect_uri:  TWITCH_REDIRECT_URI,
    scope:         'moderator:read:followers channel:read:subscriptions bits:read',
    force_verify:  'true',
  });
  res.redirect(`https://id.twitch.tv/oauth2/authorize?${params}`);
});

app.get('/twitch/callback', async (req, res) => {
  const { code, error } = req.query;
  if (error || !code) return res.redirect('/dashboard?twitch_error=1');
  try {
    const { data } = await axios.post('https://id.twitch.tv/oauth2/token',
      querystring.stringify({
        grant_type:   'authorization_code',
        code,
        redirect_uri: TWITCH_REDIRECT_URI,
        client_id:    TWITCH_CLIENT_ID,
        client_secret: TWITCH_CLIENT_SECRET,
      }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );
    twitchAccessToken  = data.access_token;
    twitchRefreshToken = data.refresh_token;
    twitchTokenExpiry  = Date.now() + data.expires_in * 1000;

    // Fetch broadcaster's Twitch user ID
    const userRes = await axios.get('https://api.twitch.tv/helix/users', {
      headers: { 'Authorization': `Bearer ${twitchAccessToken}`, 'Client-Id': TWITCH_CLIENT_ID },
    });
    twitchUserId   = userRes.data.data[0]?.id;
    twitchUserName = userRes.data.data[0]?.display_name;
    saveTwitchToken();
    console.log(`[Twitch] ✓ Authenticated as @${twitchUserName} (${twitchUserId})`);
    connectTwitchEventSub();
    res.redirect('/dashboard?twitch_connected=1');
  } catch (err) {
    console.error('[Twitch] Auth error:', err.response?.data ?? err.message);
    res.redirect('/dashboard?twitch_error=1');
  }
});

app.post('/twitch/logout', (_req, res) => {
  clearTimeout(twitchReconnTimer);
  if (twitchWs) { twitchWs.removeAllListeners(); twitchWs.terminate(); twitchWs = null; }
  twitchAccessToken = twitchRefreshToken = twitchUserId = twitchUserName = null;
  twitchTokenExpiry = 0; twitchSessionId = null;
  if (fs.existsSync(TWITCH_TOKEN_FILE)) fs.unlinkSync(TWITCH_TOKEN_FILE);
  broadcastEvent('twitch-status', { connected: false });
  res.json({ ok: true });
});

app.get('/twitch/status', (_req, res) => {
  res.json({
    authenticated: !!twitchRefreshToken,
    connected:     !!(twitchWs?.readyState === (WS?.OPEN ?? 1) && twitchSessionId),
    userName:      twitchUserName ?? null,
  });
});

// ── Alerts config ──────────────────────────────────────────────────────────────
app.get('/alerts/config', (_req, res) => res.json(alertsConfig));

app.post('/alerts/config', (req, res) => {
  for (const key of Object.keys(DEFAULT_ALERTS_CONFIG)) {
    if (req.body[key] && typeof req.body[key] === 'object') {
      alertsConfig[key] = { ...DEFAULT_ALERTS_CONFIG[key], ...alertsConfig[key], ...req.body[key] };
    }
  }
  saveAlertsConfig();
  res.json({ ok: true, config: alertsConfig });
});

// Fire a test alert to the overlay for previewing
app.post('/alerts/test', (req, res) => {
  const type = req.body.type || 'follow';
  const cfg  = alertsConfig[type] || alertsConfig.follow;
  const TEST_DATA = {
    follow:  { type: 'follow',  username: 'TestViewer',  config: cfg },
    sub:     { type: 'sub',     username: 'TestViewer',  tier: '1000', config: cfg },
    giftsub: { type: 'giftsub', username: 'TestViewer',  count: 5, config: cfg },
    bits:    { type: 'bits',    username: 'TestViewer',  amount: 1000, config: cfg },
    raid:    { type: 'raid',    username: 'TestRaider',  viewers: 50, config: cfg },
  };
  broadcastEvent('twitch-alert', TEST_DATA[type] || TEST_DATA.follow);
  res.json({ ok: true });
});

// ── Sounds ─────────────────────────────────────────────────────────────────────
const soundUpload = multer ? multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, SOUNDS_DIR),
    filename:    (_req, file, cb) => cb(null, file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')),
  }),
  limits:     { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, /\.(mp3|wav|ogg|m4a|aac)$/i.test(file.originalname)),
}) : null;

if (soundUpload) {
  app.post('/sounds/upload', soundUpload.single('sound'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No valid audio file' });
    res.json({ ok: true, filename: req.file.filename });
  });
}

app.get('/sounds/list', (_req, res) => {
  try { res.json(fs.readdirSync(SOUNDS_DIR).filter(f => /\.(mp3|wav|ogg|m4a|aac)$/i.test(f))); }
  catch { res.json([]); }
});

app.delete('/sounds/:filename', (req, res) => {
  const fp = path.join(SOUNDS_DIR, path.basename(req.params.filename));
  if (fs.existsSync(fp)) { fs.unlinkSync(fp); return res.json({ ok: true }); }
  res.status(404).json({ error: 'File not found' });
});

// ── Pages ──────────────────────────────────────────────────────────────────────
app.get('/widget',    (_req, res) => res.sendFile(path.join(__dirname, 'public',    'widget.html')));
app.get('/dashboard', (_req, res) => res.sendFile(path.join(__dirname, 'dashboard', 'index.html')));
app.get('/docs',      (_req, res) => res.sendFile(path.join(__dirname, 'docs',      'index.html')));
app.use('/docs', express.static(path.join(__dirname, 'docs')));
app.get('/alerts',    (_req, res) => res.sendFile(path.join(__dirname, 'alerts',    'index.html')));
app.use('/alerts', express.static(path.join(__dirname, 'alerts')));
app.use('/sounds', express.static(SOUNDS_DIR));

// ── Start ──────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log('\n🎵  Overlay Suite');
  console.log('══════════════════════════════════════');
  console.log(`  Server    →  http://localhost:${PORT}`);
  console.log(`  Dashboard →  http://localhost:${PORT}/dashboard`);
  console.log(`  Alerts    →  http://localhost:${PORT}/alerts  (OBS browser source)`);
  console.log('\n  OBS Browser Source sizes:');
  console.log('    Now Playing widget: 420×220px');
  console.log('    Twitch Alerts:      1920×1080px  (fullscreen overlay layer)');
  console.log('══════════════════════════════════════\n');
});
