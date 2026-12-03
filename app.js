import { ref, set, push, onValue, remove, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, firebaseConfig, ADMIN_PASSWORD, DEFAULT_VISIBILITY_MODE } from "./firebase-config.js";

// ================= STAŁE I KONFIGURACJA =================
const HOTSPOT_PALETTE = [
  "#10b981", "#3b82f6", "#f59e0b", "#ec4899",
  "#8b5cf6", "#06b6d4", "#f97316", "#84cc16"
];

const TEAM_COLOR_PALETTE = [
  "#3b82f6", "#ef4444", "#10b981", "#f59e0b",
  "#a855f7", "#06b6d4", "#ec4899", "#84cc16",
  "#f97316", "#6366f1", "#14b8a6", "#e11d48"
];

const DEFAULT_AVATARS = [
  {
    name: "Kompas",
    src: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><circle cx='32' cy='32' r='32' fill='%23065f46'/><polygon points='32,12 42,46 32,39 22,46' fill='%236ee7b7'/></svg>"
  },
  {
    name: "Celownik",
    src: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><circle cx='32' cy='32' r='32' fill='%231e3a8a'/><circle cx='32' cy='32' r='13' fill='none' stroke='%2393c5fd' stroke-width='4'/><circle cx='32' cy='32' r='4' fill='%23ffffff'/></svg>"
  },
  {
    name: "Szczyt",
    src: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><circle cx='32' cy='32' r='32' fill='%2378350f'/><polygon points='32,14 48,46 16,46' fill='%23fcd34d'/></svg>"
  },
  {
    name: "Baza",
    src: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><circle cx='32' cy='32' r='32' fill='%23831843'/><rect x='20' y='20' width='24' height='24' rx='6' fill='%23f9a8d4'/></svg>"
  }
];

const SESSION_STORAGE_KEY = 'azymut9_team_session_v5';
const CTF_CAPTURE_DURATION_MS = 5000;
const CTF_ANNOUNCEMENT_DELAY_MS = 10000;

// ================= STAN APLIKACJI =================
let map, userMarker, userAccuracyCircle;
let isAdmin = false;

let playerId = localStorage.getItem('podchody_player_id')
  || localStorage.getItem('azymut_player_id')
  || 'gracz_' + Math.random().toString(36).substr(2, 9);
localStorage.setItem('podchody_player_id', playerId);
localStorage.setItem('azymut_player_id', playerId);

let currentSquadId = localStorage.getItem('azymut9_squad_id') || '';
let currentSquadName = localStorage.getItem('azymut9_squad_name') || localStorage.getItem('azymut_team_name') || '';
let currentSquadCode = localStorage.getItem('azymut9_squad_code') || localStorage.getItem('azymut_team_code') || '';
let currentSquadColor = localStorage.getItem('azymut9_squad_color') || '#3b82f6';

let playerName = '';
let playerEnteredAt = 0;
let teamAvatar = DEFAULT_AVATARS[0].src;
let selectedAvatarLabel = DEFAULT_AVATARS[0].name;
let isCustomUploadedAvatar = false;
let isDockCollapsed = localStorage.getItem('azymut_dock_collapsed') === '1';

let geoGranted = false;

let hotspots = [];
let playerHotspotCircles = {};
let playerHotspotLabels = {};
let selectedHotspotIdsForDelete = new Set();
let claimedSpotIds = JSON.parse(localStorage.getItem('azymut_claimed') || '[]');

let currentLat = null, currentLng = null, currentAccuracy = null;
let gpsWatchId = null;
let backgroundKeepAliveTimer = null;
let wakeLockSentinel = null;
let kothTickTimer = null;
let ctfTickTimer = null;
let lastKothTickAt = Date.now();
let gpsStatusText = 'Oczekiwanie na lokalizację';
let gpsStatusType = 'normal';

let activeCtfCapture = null;
let flashToastTimeout = null;
const pendingCtfAnnouncementTimers = new Map();

let visibilityMode = DEFAULT_VISIBILITY_MODE;
let adminHotspotLayers = {};
let adminPlayerMarkers = {};
let playerPeerMarkers = {};
let latestPlayersSnapshot = {};
let latestVisibleSnapshot = {};
let latestTeamsDirectory = {};
let latestScoresSnapshot = {};
let editingHotspotId = null;
let tempHotspotMediaDataUrl = '';
let awaitingHotspotMapClick = false;
let draggedPlayerId = null;

let insideHotspotIds = new Set();
let currentInsideHotspot = null;

let lastSeenAnnouncementId = '';
let currentAnnouncement = null;

// ================= NARZĘDZIA POMOCNICZE =================
function byId(...ids) {
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) return el;
  }
  return null;
}

function setElementVisible(el, visible, displayMode = 'block') {
  if (!el) return;
  if (visible) {
    el.classList.remove('hidden');
    el.style.display = displayMode;
  } else {
    el.classList.add('hidden');
    el.style.display = 'none';
  }
}

function setJoinError(msg = '') {
  const errEl = byId('joinErrorMsg');
  if (!errEl) return;
  if (msg) {
    errEl.textContent = msg;
    errEl.classList.remove('hidden');
  } else {
    errEl.textContent = '';
    errEl.classList.add('hidden');
  }
}

function setAdminLoginError(msg = '') {
  const errEl = byId('adminLoginErrorMsg');
  if (!errEl) return;
  if (msg) {
    errEl.textContent = msg;
    errEl.classList.remove('hidden');
  } else {
    errEl.textContent = '';
    errEl.classList.add('hidden');
  }
}

function randomCode(length = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < length; i++) result += chars.charAt(Math.floor(Math.random() * chars.length));
  return result;
}

function randomTeamColor() {
  return TEAM_COLOR_PALETTE[Math.floor(Math.random() * TEAM_COLOR_PALETTE.length)];
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function roundPts(val) {
  return Math.max(0, Math.round(Number(val) || 0));
}

function formatPointsNumber(num) {
  return roundPts(num)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function formatPts(val) {
  return `${formatPointsNumber(val)} pkt`;
}

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16)
    };
  }
  if (clean.length === 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16)
    };
  }
  return { r: 255, g: 255, b: 255 };
}

function interpolateHexColor(fromHex, toHex, t) {
  const clamped = Math.max(0, Math.min(1, t));
  const a = hexToRgb(fromHex);
  const b = hexToRgb(toHex);
  const r = Math.round(a.r + (b.r - a.r) * clamped);
  const g = Math.round(a.g + (b.g - a.g) * clamped);
  const bl = Math.round(a.b + (b.b - a.b) * clamped);
  return `rgb(${r}, ${g}, ${bl})`;
}

function showStatusFlashToast(message, durationMs = 3000) {
  const el = byId('status-flash-toast');
  if (el) {
    el.textContent = message;
    el.style.display = 'block';
    if (flashToastTimeout) clearTimeout(flashToastTimeout);
    flashToastTimeout = setTimeout(() => {
      el.style.display = 'none';
    }, durationMs);
  }

  const pill = byId('globalNoticePill');
  const pillText = byId('globalNoticeText');
  if (pill && pillText) {
    pillText.textContent = message;
    pill.classList.remove('hidden');
    pill.style.display = 'flex';
    if (flashToastTimeout) clearTimeout(flashToastTimeout);
    flashToastTimeout = setTimeout(() => {
      pill.classList.add('hidden');
      pill.style.display = 'none';
    }, durationMs);
  }
}

function getEffectiveHotspotColor(hs, captureProgress = 0, captureTargetColor = '') {
  if (!hs) return '#10b981';
  if (hs.ctfEnabled) {
    const ownerColor = (hs.ctfOwnerType === 'team' && hs.ctfOwnerId && latestTeamsDirectory[hs.ctfOwnerId]?.color)
      ? latestTeamsDirectory[hs.ctfOwnerId].color
      : (hs.ctfOwnerColor || '');

    if (captureProgress > 0 && captureTargetColor) {
      const startColor = ownerColor || '#ffffff';
      return interpolateHexColor(startColor, captureTargetColor, captureProgress);
    }

    return ownerColor || '#ffffff';
  }
  if (claimedSpotIds.includes(hs.id) && !hs.color) return '#2fd4a1';
  return hs.color || '#10b981';
}

function createCenteredHotspotLabelIcon(hs, clickable = false, visualColor = '') {
  const color = visualColor || getEffectiveHotspotColor(hs);
  const baseName = hs.name || `Punkt #${hs.order}`;
  let suffix = '';
  if (hs.kothEnabled) suffix += ' 👑';
  if (hs.ctfEnabled) {
    suffix += hs.ctfOwnerName ? ` 🚩 ${hs.ctfOwnerName}` : ' 🚩';
  }
  const isLightBg = color === '#ffffff' || color === 'rgb(255, 255, 255)';
  const textColor = isLightBg ? '#0f172a' : '#ffffff';
  const borderCol = isLightBg ? '#0f172a' : '#ffffff';

  return L.divIcon({
    className: '',
    html: `<div class="hotspot-center-label-wrap"><div class="hotspot-name-label" style="background:${escapeHtml(color)}; color:${textColor}; border-color:${borderCol}; cursor:${clickable ? 'pointer' : 'default'};">${escapeHtml(baseName + suffix)}</div></div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });
}

// ================= SESJA I LOCALSTORAGE =================
function saveTeamSession() {
  localStorage.setItem('azymut_player_name', playerName);
  localStorage.setItem('azymut_team_name', currentSquadName);
  localStorage.setItem('azymut_team_code', currentSquadCode);
  localStorage.setItem('azymut_claimed', JSON.stringify(claimedSpotIds));

  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
    playerId,
    currentSquadId,
    currentSquadName,
    currentSquadCode,
    currentSquadColor,
    playerName,
    playerEnteredAt,
    teamAvatar,
    selectedAvatarLabel,
    isCustomUploadedAvatar,
    loggedIn: Boolean(playerName)
  }));
}

function clearTeamSession() {
  localStorage.removeItem(SESSION_STORAGE_KEY);
}

// ================= DOCK GRACZA =================
function applyDockState(collapsed) {
  isDockCollapsed = Boolean(collapsed);
  localStorage.setItem('azymut_dock_collapsed', isDockCollapsed ? '1' : '0');

  const playerDock = byId('playerDock');
  const toggleDockBtn = byId('toggleDockBtn');
  if (playerDock) playerDock.classList.toggle('is-collapsed', isDockCollapsed);
  if (toggleDockBtn) toggleDockBtn.setAttribute('aria-expanded', String(!isDockCollapsed));

  if (map) {
    map.invalidateSize();
    setTimeout(() => map && map.invalidateSize(), 300);
  }
}

// ================= WAKE LOCK I BACKGROUND KEEP-ALIVE =================
async function requestScreenWakeLock() {
  if (!('wakeLock' in navigator) || wakeLockSentinel) return;
  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
    });
  } catch (_) {}
}

function startBackgroundKeepAlive() {
  requestScreenWakeLock();
  if (backgroundKeepAliveTimer) clearInterval(backgroundKeepAliveTimer);
  backgroundKeepAliveTimer = setInterval(() => {
    if (isAdmin || !playerName) return;
    if (currentLat !== null && currentLng !== null) {
      syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
    }
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          currentLat = pos.coords.latitude;
          currentLng = pos.coords.longitude;
          currentAccuracy = pos.coords.accuracy;
          updateUserMapMarker(currentLat, currentLng, currentAccuracy);
          syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
          evaluateHotspotZones();
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 8000 }
      );
    }
  }, 15000);
}

function stopBackgroundKeepAlive() {
  if (backgroundKeepAliveTimer) {
    clearInterval(backgroundKeepAliveTimer);
    backgroundKeepAliveTimer = null;
  }
  if (wakeLockSentinel) {
    wakeLockSentinel.release().catch(() => {});
    wakeLockSentinel = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !isAdmin && playerName) {
    requestScreenWakeLock();
    lastKothTickAt = Date.now();
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          currentLat = pos.coords.latitude;
          currentLng = pos.coords.longitude;
          currentAccuracy = pos.coords.accuracy;
          updateUserMapMarker(currentLat, currentLng, currentAccuracy);
          syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
          updatePlayerHUD();
          evaluateHotspotZones();
        },
        () => {},
        { enableHighAccuracy: true, timeout: 8000 }
      );
    }
  }
});

// ================= UPRAWNIENIA GPS I DŹWIĘK =================
function updatePermissionsUI() {
  const geoPill = byId('perm-geo-status');
  if (geoPill) {
    geoPill.textContent = geoGranted ? 'Lokalizacja GPS: zezwolono' : 'Lokalizacja GPS: wymagana';
    geoPill.className = 'perm-pill ' + (geoGranted ? 'granted' : 'pending');
  }
}

window.requestLocationPermission = function() {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      geoGranted = true;
      currentLat = pos.coords.latitude;
      currentLng = pos.coords.longitude;
      currentAccuracy = pos.coords.accuracy;
      setGpsStatus('Lokalizacja pobrana', 'ok');
      updatePermissionsUI();
    },
    () => {
      geoGranted = false;
      updatePermissionsUI();
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
};

function playAlertTone(freq = 880) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(0.09, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.22);
  } catch (_) {}
}

function triggerHotspotEntryAlert() {
  if (navigator.vibrate) {
    try { navigator.vibrate([180, 80, 180]); } catch (_) {}
  }
  playAlertTone(880);
}

// ================= AWATARY I MULTIMEDIA =================
function applyAvatarSelection(nextSrc, nextLabel, isCustom) {
  teamAvatar = nextSrc;
  selectedAvatarLabel = nextLabel;
  isCustomUploadedAvatar = Boolean(isCustom);
  saveTeamSession();
  renderAvatarPicker();

  const hudAvatar = byId('hud-team-avatar', 'hudPlayerAvatar');
  if (hudAvatar && hudAvatar.tagName === 'IMG') hudAvatar.src = teamAvatar;
  if (currentLat !== null && currentLng !== null) {
    updateUserMapMarker(currentLat, currentLng, currentAccuracy);
    if (playerName) syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
  }
}

function renderAvatarPicker() {
  const loginPresets = byId('login-avatar-presets');
  const loginPreview = byId('login-avatar-preview');
  const loginCaption = byId('selected-avatar-caption');
  const loginUploadBtn = document.querySelector('#start-screen .avatar-upload-label, #joinScreen .avatar-upload-label');

  const accPresets = byId('account-avatar-presets');
  const accPreview = byId('account-avatar-preview');
  const accCaption = byId('account-avatar-caption');
  const accUploadBtn = document.querySelector('#team-account-modal .avatar-upload-label, #accountModal .avatar-upload-label');

  if (loginPreview) loginPreview.src = teamAvatar;
  if (loginCaption) loginCaption.textContent = selectedAvatarLabel;
  if (loginUploadBtn) loginUploadBtn.classList.toggle('custom-active', isCustomUploadedAvatar);

  if (accPreview) accPreview.src = teamAvatar;
  if (accCaption) accCaption.textContent = selectedAvatarLabel;
  if (accUploadBtn) accUploadBtn.classList.toggle('custom-active', isCustomUploadedAvatar);

  [loginPresets, accPresets].forEach(container => {
    if (!container) return;
    container.innerHTML = '';
    DEFAULT_AVATARS.forEach((item) => {
      const isActive = !isCustomUploadedAvatar && teamAvatar === item.src;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'avatar-preset-btn' + (isActive ? ' active' : '');
      btn.title = item.name;
      btn.innerHTML = `<img src="${item.src}" alt="${escapeHtml(item.name)}" />`;
      btn.onclick = () => applyAvatarSelection(item.src, item.name, false);
      container.appendChild(btn);
    });
  });
}

function compressImageToDataUrl(file, maxWidth = 800, quality = 0.76) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

window.handleTeamAvatarUpload = async function(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    const compressed = await compressImageToDataUrl(file, 220, 0.8);
    applyAvatarSelection(compressed, "Własny obraz", true);
  } catch (_) {}
};

window.handleAccountAvatarUpload = async function(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    const compressed = await compressImageToDataUrl(file, 220, 0.8);
    applyAvatarSelection(compressed, "Własny obraz", true);
  } catch (_) {}
};

function createTeamIcon(avatarSrc, name, borderColor = '#ffffff') {
  const safeSrc = avatarSrc || DEFAULT_AVATARS[0].src;
  return L.divIcon({
    className: '',
    html: `<div class="team-map-avatar-pin" style="border-color:${escapeHtml(borderColor)};" title="${escapeHtml(name || 'Gracz')}"><img src="${safeSrc}" alt="Gracz" /></div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20]
  });
}

function updateUserMapMarker(lat, lng, accuracy) {
  if (!map || typeof lat !== 'number' || typeof lng !== 'number') return;
  const ringColor = currentSquadId ? currentSquadColor : '#2fd4a1';
  const icon = createTeamIcon(teamAvatar, playerName, ringColor);

  if (!userMarker) {
    userMarker = L.marker([lat, lng], { icon, zIndexOffset: 900 })
      .addTo(map)
      .bindTooltip(playerName || 'Twoja pozycja', { direction: 'top', offset: [0, -18] });
  } else {
    userMarker.setLatLng([lat, lng]).setIcon(icon);
  }

  if (typeof accuracy === 'number' && accuracy > 0 && accuracy < 5000) {
    if (!userAccuracyCircle) {
      userAccuracyCircle = L.circle([lat, lng], {
        radius: Math.min(accuracy, 120),
        color: '#2fd4a1',
        weight: 1.5,
        fillColor: '#2fd4a1',
        fillOpacity: 0.12
      }).addTo(map);
    } else {
      userAccuracyCircle.setLatLng([lat, lng]).setRadius(Math.min(accuracy, 120));
    }
  }
}

function centerMapOnceOnCurrentLocation() {
  if (!map) initMap();
  if (currentLat !== null && currentLng !== null) {
    updateUserMapMarker(currentLat, currentLng, currentAccuracy);
    map.flyTo([currentLat, currentLng], 17, { duration: 0.6 });
    if (playerName) syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
    return;
  }
  if (!navigator.geolocation) {
    setGpsStatus('Brak GPS', 'error');
    showStatusFlashToast('Przeglądarka nie obsługuje GPS — mapa pozostaje aktywna.');
    return;
  }
  setGpsStatus('Pobieranie lokalizacji', 'normal');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      geoGranted = true;
      currentLat = pos.coords.latitude;
      currentLng = pos.coords.longitude;
      currentAccuracy = pos.coords.accuracy;
      setGpsStatus('Lokalizacja pobrana', 'ok');
      updateUserMapMarker(currentLat, currentLng, currentAccuracy);
      map.flyTo([currentLat, currentLng], 17, { duration: 0.6 });
      if (playerName) syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
      updatePlayerHUD();
      evaluateHotspotZones();
    },
    () => {
      setGpsStatus('Brak dostępu do GPS', 'error');
      showStatusFlashToast('Nie udało się pobrać GPS. Zezwól na lokalizację lub używaj mapy ręcznie.');
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

window.handleLocateButtonClick = function() {
  centerMapOnceOnCurrentLocation();
};

function setGpsStatus(text, type = 'normal') {
  gpsStatusText = text;
  gpsStatusType = type;

  const el = byId('gps-status');
  if (el) {
    el.innerText = `Status GPS: ${text}`;
    el.className = 'gps-status-bar' + (type === 'error' ? ' error' : type === 'ok' ? ' ok' : '');
  }

  const hudGpsState = byId('hudGpsState');
  const gpsDot = byId('gpsDot');
  if (hudGpsState) hudGpsState.textContent = text;
  if (gpsDot) {
    gpsDot.className = 'status-dot' + (type === 'error' ? ' error' : type === 'ok' ? ' ok' : ' syncing');
  }
}

function hasValidFirebaseConfig() {
  return Boolean(firebaseConfig && firebaseConfig.databaseURL && !firebaseConfig.databaseURL.includes('TWOJ_PROJEKT'));
}

// ================= INICJALIZACJA MAPY =================
function initMap() {
  if (typeof L === 'undefined') {
    showStatusFlashToast('Nie udało się załadować biblioteki mapy Leaflet.');
    return;
  }

  if (map) {
    if (window.AzymutItems) window.AzymutItems.renderOnMap(map);
    map.invalidateSize({ pan: false });
    return;
  }

  const mapContainer = byId('map');
  if (!mapContainer) return;

  map = L.map('map', {
    zoomControl: false,
    attributionControl: false
  }).setView([50.0683, 19.9856], 15);

  L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 19
  }).addTo(map);

  const mapWrapper = document.querySelector('.map-wrapper');
  if (mapWrapper && typeof ResizeObserver !== 'undefined') {
    const resizeObserver = new ResizeObserver(() => {
      if (map) map.invalidateSize({ pan: false });
    });
    resizeObserver.observe(mapWrapper);
  }

  if (window.AzymutItems) {
    window.AzymutItems.renderOnMap(map);
  }

  setTimeout(() => {
    if (map) map.invalidateSize({ pan: false });
  }, 150);

  cancelAwaitingHotspotMapClick();
}

// ================= FIREBASE: HOT SPOTY I PUNKTY =================
onValue(ref(db, 'hotspots'), (snapshot) => {
  const data = snapshot.val();
  hotspots = [];
  if (data) {
    Object.keys(data).forEach((key, idx) => {
      const raw = data[key];
      hotspots.push({
        id: key,
        order: raw.order || idx + 1,
        name: raw.name || `Punkt #${raw.order || idx + 1}`,
        visibility: raw.visibility === 'all' ? 'all' : 'inside_only',
        kothEnabled: Boolean(raw.kothEnabled),
        kothPointsPerSec: Math.max(1, roundPts(raw.kothPointsPerSec || 1)),
        kothTeamBonusPerMember: Math.max(0, roundPts(raw.kothTeamBonusPerMember ?? 1)),
        ctfEnabled: Boolean(raw.ctfEnabled),
        ctfCapturePoints: Math.max(0, roundPts(raw.ctfCapturePoints ?? 50)),
        ctfOwnerType: raw.ctfOwnerType || '',
        ctfOwnerId: raw.ctfOwnerId || '',
        ctfOwnerName: raw.ctfOwnerName || '',
        ctfOwnerColor: raw.ctfOwnerColor || '',
        points: Math.max(0, roundPts(raw.points ?? 0)),
        description: raw.description || "",
        imageUrl: raw.imageUrl || "",
        color: raw.color || HOTSPOT_PALETTE[idx % HOTSPOT_PALETTE.length],
        radius: Number(raw.radius) || 30,
        code: raw.code || "",
        lat: Number(raw.lat),
        lng: Number(raw.lng)
      });
    });
    hotspots.sort((a, b) => a.order - b.order);
  }

  const hsCountEl = byId('hs-count');
  if (hsCountEl) hsCountEl.innerText = hotspots.length;

  const activeIds = new Set(hotspots.map(h => h.id));
  Array.from(selectedHotspotIdsForDelete).forEach(id => {
    if (!activeIds.has(id)) selectedHotspotIdsForDelete.delete(id);
  });
  renderBulkDeleteHotspotsList();
  renderHotspotsListContainer();

  if (isAdmin) {
    renderAdminHotspots();
  } else if (playerName) {
    updatePlayerHUD();
    evaluateHotspotZones();
  }
}, () => {});

onValue(ref(db, 'scores'), (snapshot) => {
  latestScoresSnapshot = snapshot.val() || {};
  refreshMyScoreBadge();
  refreshTeamMembershipUI();
  renderLeaderboards();
}, () => {});

function getMyPointsValue() {
  const rec = latestScoresSnapshot[playerId];
  return rec ? roundPts(rec.points) : 0;
}

function refreshMyScoreBadge() {
  const pts = getMyPointsValue();
  const formatted = formatPts(pts);

  const badge = byId('hud-points-badge');
  if (badge) badge.textContent = formatted;

  const hudPointsValue = byId('hudPointsValue');
  if (hudPointsValue) hudPointsValue.textContent = formatPointsNumber(pts);

  const accPill = byId('my-account-points-pill');
  if (accPill) {
    if (pts > 0) {
      accPill.style.display = 'inline-block';
      accPill.textContent = `Twoje punkty: ${formatted}`;
    } else {
      accPill.style.display = 'none';
    }
  }
}

function awardPointsToPlayer(deltaPoints, zoneName = '') {
  const wholeDelta = roundPts(deltaPoints);
  if (wholeDelta <= 0 || !playerName) return;
  const nextPoints = roundPts(getMyPointsValue() + wholeDelta);
  set(ref(db, 'scores/' + playerId), {
    playerId,
    name: playerName,
    squadId: currentSquadId || '',
    squadName: currentSquadName || 'Solo',
    squadColor: currentSquadId ? currentSquadColor : '#94a3b8',
    points: nextPoints,
    lastZone: zoneName,
    updatedAt: Date.now()
  }).catch(() => {});
}

// ================= TRYB KOTH =================
function startKothScoringLoop() {
  if (kothTickTimer) clearInterval(kothTickTimer);
  lastKothTickAt = Date.now();
  kothTickTimer = setInterval(() => {
    const now = Date.now();
    const elapsedSec = Math.min(10, Math.max(0, (now - lastKothTickAt) / 1000));
    lastKothTickAt = now;

    if (isAdmin || !playerName || currentLat === null || currentLng === null || elapsedSec <= 0) return;

    let earnedThisTick = 0;
    let activeKothName = '';

    hotspots.forEach(hs => {
      if (!hs.kothEnabled || Number.isNaN(hs.lat) || Number.isNaN(hs.lng)) return;
      const dist = getDistanceMeters(currentLat, currentLng, hs.lat, hs.lng);
      if (dist > hs.radius) return;

      activeKothName = hs.name;

      let multiplier = 1;
      if (currentSquadId) {
        let teammatesInZone = 1;
        Object.keys(latestPlayersSnapshot || {}).forEach(pId => {
          if (pId === playerId) return;
          const p = latestPlayersSnapshot[pId];
          if (!isValidTeamRecord(p)) return;
          if (p.squadId === currentSquadId) {
            const pDist = getDistanceMeters(p.lat, p.lng, hs.lat, hs.lng);
            if (pDist <= hs.radius) teammatesInZone += 1;
          }
        });
        const extraTeammates = Math.max(0, teammatesInZone - 1);
        multiplier = 1 + extraTeammates * roundPts(hs.kothTeamBonusPerMember);
      }

      earnedThisTick += Math.round(elapsedSec * roundPts(hs.kothPointsPerSec) * multiplier);
    });

    if (earnedThisTick > 0) {
      awardPointsToPlayer(roundPts(earnedThisTick), activeKothName);
    }
  }, 1000);
}

// ================= TRYB CTF =================
function getPlayersInsideHotspot(hs) {
  const list = [];
  if (!hs || Number.isNaN(hs.lat) || Number.isNaN(hs.lng)) return list;

  if (!isAdmin && playerName && currentLat !== null && currentLng !== null) {
    if (getDistanceMeters(currentLat, currentLng, hs.lat, hs.lng) <= hs.radius) {
      list.push({
        id: playerId,
        name: playerName,
        squadId: currentSquadId || '',
        squadName: currentSquadName || '',
        squadColor: currentSquadId ? currentSquadColor : '#38bdf8'
      });
    }
  }

  Object.keys(latestPlayersSnapshot || {}).forEach(pId => {
    if (pId === playerId) return;
    const p = latestPlayersSnapshot[pId];
    if (!isValidTeamRecord(p)) return;
    if (getDistanceMeters(p.lat, p.lng, hs.lat, hs.lng) <= hs.radius) {
      list.push({
        id: pId,
        name: p.name || 'Gracz',
        squadId: p.squadId || '',
        squadName: p.squadName || '',
        squadColor: (p.squadId && latestTeamsDirectory[p.squadId]?.color) || p.squadColor || '#38bdf8'
      });
    }
  });

  return list;
}

function canPlayerCaptureCtfHotspot(hs) {
  if (!hs || !hs.ctfEnabled || isAdmin || !playerName) return { allowed: false, reason: '' };

  const myOwnerType = currentSquadId ? 'team' : 'solo';
  const myOwnerId = currentSquadId || playerId;

  if (hs.ctfOwnerType === myOwnerType && hs.ctfOwnerId === myOwnerId) {
    return { allowed: false, reason: 'Ten punkt należy już do Ciebie / Twojej drużyny.' };
  }

  if (!hs.ctfOwnerId) {
    return { allowed: true, reason: 'Punkt neutralny — przejmowanie (5 s)...' };
  }

  const playersInZone = getPlayersInsideHotspot(hs);
  const defendersCount = playersInZone.filter(p => {
    if (hs.ctfOwnerType === 'team') return p.squadId === hs.ctfOwnerId;
    return p.id === hs.ctfOwnerId;
  }).length;

  if (defendersCount === 0) {
    return { allowed: true, reason: 'Strefa niebroniona — przejmowanie punktu (5 s)...' };
  }

  const attackersCount = playersInZone.filter(p => {
    if (myOwnerType === 'team') return p.squadId === myOwnerId;
    return p.id === myOwnerId;
  }).length;

  if (attackersCount > defendersCount) {
    return {
      allowed: true,
      reason: `Przewaga liczebna (${attackersCount} vs ${defendersCount}) — przejmowanie (5 s)...`
    };
  }

  return {
    allowed: false,
    reason: `Obrońcy są w strefie (${defendersCount} vs ${attackersCount}) — potrzebujesz większej liczby osób!`
  };
}

function hideCtfCaptureBar() {
  const box = byId('ctf-capture-bar-box');
  if (box) box.style.display = 'none';
}

function applyVisualColorToPlayerHotspot(hs, colorOverride) {
  if (!map || !hs) return;
  const col = colorOverride || getEffectiveHotspotColor(hs);
  if (playerHotspotCircles[hs.id]) {
    playerHotspotCircles[hs.id].setStyle({ color: col, fillColor: col });
  }
  if (playerHotspotLabels[hs.id]) {
    playerHotspotLabels[hs.id].setIcon(createCenteredHotspotLabelIcon(hs, false, col));
  }
}

function startCtfCaptureLoop() {
  if (ctfTickTimer) clearInterval(ctfTickTimer);
  ctfTickTimer = setInterval(() => {
    if (isAdmin || !playerName || currentLat === null || currentLng === null) {
      activeCtfCapture = null;
      hideCtfCaptureBar();
      return;
    }

    const insideCtf = hotspots.find(hs =>
      hs.ctfEnabled &&
      !Number.isNaN(hs.lat) &&
      !Number.isNaN(hs.lng) &&
      getDistanceMeters(currentLat, currentLng, hs.lat, hs.lng) <= hs.radius
    );

    if (!insideCtf) {
      if (activeCtfCapture) {
        const prevHs = hotspots.find(h => h.id === activeCtfCapture.hotspotId);
        activeCtfCapture = null;
        if (prevHs) applyVisualColorToPlayerHotspot(prevHs);
      }
      hideCtfCaptureBar();
      return;
    }

    const check = canPlayerCaptureCtfHotspot(insideCtf);
    const box = byId('ctf-capture-bar-box');
    const titleEl = byId('ctf-capture-title');
    const timerEl = byId('ctf-capture-timer');
    const fillEl = byId('ctf-progress-fill');
    const subEl = byId('ctf-capture-sub');

    if (!check.allowed) {
      if (activeCtfCapture) {
        activeCtfCapture = null;
        applyVisualColorToPlayerHotspot(insideCtf);
      }
      const myOwnerType = currentSquadId ? 'team' : 'solo';
      const myOwnerId = currentSquadId || playerId;
      const alreadyMine = insideCtf.ctfOwnerType === myOwnerType && insideCtf.ctfOwnerId === myOwnerId;

      if (alreadyMine) {
        hideCtfCaptureBar();
      } else if (box && titleEl && timerEl && fillEl && subEl) {
        box.style.display = 'block';
        titleEl.textContent = `CTF: ${insideCtf.name} (blokada)`;
        timerEl.textContent = 'BLOKADA';
        fillEl.style.width = '0%';
        subEl.textContent = check.reason;
      }
      return;
    }

    const now = Date.now();
    const targetOwnerType = currentSquadId ? 'team' : 'solo';
    const targetOwnerId = currentSquadId || playerId;
    const targetOwnerName = currentSquadId ? (currentSquadName || 'Drużyna') : playerName;
    const targetColor = currentSquadId ? currentSquadColor : '#38bdf8';

    if (!activeCtfCapture || activeCtfCapture.hotspotId !== insideCtf.id || activeCtfCapture.targetOwnerId !== targetOwnerId) {
      activeCtfCapture = {
        hotspotId: insideCtf.id,
        startedAt: now,
        targetOwnerType,
        targetOwnerId,
        targetOwnerName,
        targetColor
      };
    }

    const elapsed = now - activeCtfCapture.startedAt;
    const progress = Math.min(1, elapsed / CTF_CAPTURE_DURATION_MS);
    const pct = progress * 100;
    const remainingSec = Math.max(0, (CTF_CAPTURE_DURATION_MS - elapsed) / 1000);

    const animatedColor = getEffectiveHotspotColor(insideCtf, progress, targetColor);
    if (insideCtf.visibility === 'all' || insideHotspotIds.has(insideCtf.id)) {
      ensurePlayerCircleVisible(insideCtf, animatedColor);
    }

    if (box && titleEl && timerEl && fillEl && subEl) {
      box.style.display = 'block';
      titleEl.textContent = `Przejmowanie CTF: ${insideCtf.name}`;
      timerEl.textContent = `${remainingSec.toFixed(1)} s`;
      fillEl.style.width = `${pct}%`;
      fillEl.style.background = targetColor;
      subEl.textContent = check.reason;
    }

    if (elapsed >= CTF_CAPTURE_DURATION_MS) {
      const doneCapture = { ...activeCtfCapture };
      activeCtfCapture = null;
      hideCtfCaptureBar();
      completeCtfCapture(insideCtf, doneCapture);
    }
  }, 100);
}

function scheduleGlobalCtfAnnouncement(hotspotName, capturerName, hotspotId) {
  if (pendingCtfAnnouncementTimers.has(hotspotId)) {
    clearTimeout(pendingCtfAnnouncementTimers.get(hotspotId));
  }
  const timerId = setTimeout(() => {
    pendingCtfAnnouncementTimers.delete(hotspotId);
    const id = 'ctf_ann_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    set(ref(db, 'announcement'), {
      id,
      text: `Punkt „${hotspotName}” został przejęty przez: ${capturerName}!`,
      sentAt: Date.now()
    }).catch(() => {});
  }, CTF_ANNOUNCEMENT_DELAY_MS);
  pendingCtfAnnouncementTimers.set(hotspotId, timerId);
}

function completeCtfCapture(hs, captureMeta) {
  if (!hs || !playerName) return;
  const ownerType = captureMeta.targetOwnerType;
  const ownerId = captureMeta.targetOwnerId;
  const ownerName = captureMeta.targetOwnerName;
  const ownerColor = captureMeta.targetColor;

  update(ref(db, 'hotspots/' + hs.id), {
    ctfOwnerType: ownerType,
    ctfOwnerId: ownerId,
    ctfOwnerName: ownerName,
    ctfOwnerColor: ownerColor,
    ctfCapturedAt: Date.now()
  })
    .then(() => {
      if (hs.ctfCapturePoints > 0) {
        awardPointsToPlayer(roundPts(hs.ctfCapturePoints), `${hs.name} (CTF)`);
      }
      playAlertTone(1040);
      showStatusFlashToast(`Przejęto „${hs.name}” dla: ${ownerName}`, 3000);
      scheduleGlobalCtfAnnouncement(hs.name, ownerName, hs.id);
    })
    .catch(() => {});
}

// ================= RANKINGI =================
function rankMedalClass(idx) {
  if (idx === 0) return 'rank-1';
  if (idx === 1) return 'rank-2';
  if (idx === 2) return 'rank-3';
  return '';
}

function rankLabel(idx) {
  if (idx === 0) return '🥇';
  if (idx === 1) return '🥈';
  if (idx === 2) return '🥉';
  return `#${idx + 1}`;
}

function buildLeaderboardHtml(targetElId) {
  const el = byId(targetElId);
  if (!el) return;

  const entries = Object.values(latestScoresSnapshot || {}).filter(x => x && x.name);
  if (entries.length === 0) {
    el.innerHTML = '<div style="font-size:0.84rem; color:#93a8b5;">Brak punktów w rankingu.</div>';
    return;
  }

  const teamTotals = new Map();
  entries.forEach(item => {
    const tKey = item.squadId ? `team:${item.squadId}` : `solo:${item.playerId}`;
    const tName = item.squadId ? (item.squadName || 'Drużyna') : `${item.name} (Solo)`;
    const tColor = (item.squadId && latestTeamsDirectory[item.squadId]?.color) || item.squadColor || '#94a3b8';
    const prev = teamTotals.get(tKey) || { name: tName, color: tColor, points: 0 };
    prev.points = roundPts(prev.points + roundPts(item.points));
    teamTotals.set(tKey, prev);
  });

  const sortedTeams = Array.from(teamTotals.values())
    .sort((a, b) => b.points - a.points)
    .slice(0, 5);

  const sortedPlayers = [...entries]
    .sort((a, b) => roundPts(b.points) - roundPts(a.points))
    .slice(0, 25);

  let html = '<div class="lb-section-title">TOP 5 Drużyny</div>';
  sortedTeams.forEach((t, idx) => {
    html += `
      <div class="lb-row ${rankMedalClass(idx)}" style="border-left:4px solid ${escapeHtml(t.color)};">
        <div style="display:flex; align-items:center; gap:6px; min-width:0;">
          <span class="lb-rank">${rankLabel(idx)}</span>
          <span class="lb-name">${escapeHtml(t.name)}</span>
        </div>
        <span class="lb-pts">${formatPts(t.points)}</span>
      </div>
    `;
  });

  html += '<div class="lb-section-title">TOP 25 Gracze</div>';
  sortedPlayers.forEach((p, idx) => {
    const isMe = p.playerId === playerId;
    html += `
      <div class="lb-row ${rankMedalClass(idx)} ${isMe ? 'is-me' : ''}">
        <div style="display:flex; align-items:center; gap:6px; min-width:0;">
          <span class="lb-rank">${rankLabel(idx)}</span>
          <span class="lb-name">${escapeHtml(p.name)}</span>
        </div>
        <span class="lb-pts">${formatPts(p.points)}</span>
      </div>
    `;
  });

  el.innerHTML = html;
}

function renderLeaderboards() {
  buildLeaderboardHtml('admin-leaderboard-content');
  buildLeaderboardHtml('player-leaderboard-content');
  buildLeaderboardHtml('rankingList');
}

window.openLeaderboardModal = function() {
  renderLeaderboards();
  const modal = byId('player-leaderboard-modal', 'rankingModal');
  setElementVisible(modal, true, 'flex');
};

window.resetScoresByAdmin = function() {
  if (!isAdmin) return;
  remove(ref(db, 'scores')).catch(() => {});
};

// ================= KOMUNIKATY GLOBALNE =================
function applyAnnouncementToPlayerUI(ann) {
  const banner = byId('announcement-banner');
  const textEl = byId('announcement-text');
  if (banner && textEl) {
    if (!ann || !ann.text || isAdmin || !playerName) {
      banner.style.display = 'none';
      textEl.textContent = '';
    } else {
      const sentAt = Number(ann.sentAt) || 0;
      if (playerEnteredAt && sentAt && sentAt < playerEnteredAt) {
        banner.style.display = 'none';
      } else {
        textEl.textContent = ann.text;
        banner.style.display = 'flex';
      }
    }
  }

  const globalPill = byId('globalNoticePill');
  const globalText = byId('globalNoticeText');
  if (globalPill && globalText && ann && ann.text && !isAdmin && playerName) {
    const sentAt = Number(ann.sentAt) || 0;
    if (!playerEnteredAt || !sentAt || sentAt >= playerEnteredAt) {
      globalText.textContent = ann.text;
      globalPill.classList.remove('hidden');
      globalPill.style.display = 'flex';
    }
  }
}

onValue(ref(db, 'announcement'), (snapshot) => {
  const ann = snapshot.val();
  currentAnnouncement = (ann && ann.text) ? ann : null;

  if (!currentAnnouncement) {
    applyAnnouncementToPlayerUI(null);
    return;
  }

  const sentAt = Number(currentAnnouncement.sentAt) || 0;
  if (!isAdmin && playerName && (!playerEnteredAt || !sentAt || sentAt >= playerEnteredAt)) {
    applyAnnouncementToPlayerUI(currentAnnouncement);
    if (currentAnnouncement.id && currentAnnouncement.id !== lastSeenAnnouncementId) {
      lastSeenAnnouncementId = String(currentAnnouncement.id);
      playAlertTone(660);
    }
  } else {
    applyAnnouncementToPlayerUI(null);
  }
}, () => {});

window.dismissAnnouncementBanner = function() {
  const banner = byId('announcement-banner');
  if (banner) banner.style.display = 'none';
  const pill = byId('globalNoticePill');
  if (pill) {
    pill.classList.add('hidden');
    pill.style.display = 'none';
  }
};

window.sendAnnouncementToAll = function() {
  if (!isAdmin) return;
  const input = byId('admin-announcement-input');
  const text = (input ? input.value : '').trim();
  if (!text) return;
  const id = 'ann_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  set(ref(db, 'announcement'), { id, text, sentAt: Date.now() })
    .then(() => { if (input) input.value = ''; })
    .catch(() => {});
};

window.clearAnnouncement = function() {
  if (!isAdmin) return;
  remove(ref(db, 'announcement')).catch(() => {});
};

// ================= DRUŻYNY =================
onValue(ref(db, 'teams'), (snapshot) => {
  latestTeamsDirectory = snapshot.val() || {};
  if (currentSquadId) {
    if (latestTeamsDirectory[currentSquadId]) {
      currentSquadName = latestTeamsDirectory[currentSquadId].name || currentSquadName;
      currentSquadCode = latestTeamsDirectory[currentSquadId].code || currentSquadCode;
      currentSquadColor = latestTeamsDirectory[currentSquadId].color || currentSquadColor;
      localStorage.setItem('azymut9_squad_name', currentSquadName);
      localStorage.setItem('azymut9_squad_code', currentSquadCode);
      localStorage.setItem('azymut9_squad_color', currentSquadColor);
      saveTeamSession();
    } else if (Object.keys(latestTeamsDirectory).length > 0 || !isAdmin) {
      currentSquadId = '';
      currentSquadName = '';
      currentSquadCode = '';
      currentSquadColor = '#3b82f6';
      localStorage.removeItem('azymut9_squad_id');
      localStorage.removeItem('azymut9_squad_name');
      localStorage.removeItem('azymut9_squad_code');
      localStorage.removeItem('azymut9_squad_color');
      saveTeamSession();
    }
    refreshTeamMembershipUI();
    if (currentLat !== null && currentLng !== null) updateUserMapMarker(currentLat, currentLng, currentAccuracy);
  }
  if (!isAdmin && playerName) {
    renderPlayerPeerMarkers();
    evaluateHotspotZones();
  }
  if (isAdmin) {
    renderAdminHotspots();
    renderAdminTeamsMarkers(latestPlayersSnapshot);
  }
  renderLeaderboards();
}, () => {});

// ================= LOGOWANIE I SESJA GRACZA =================
function activatePlayerSession(nameToUse) {
  isAdmin = false;
  playerName = nameToUse;
  if (!playerEnteredAt) playerEnteredAt = Date.now();
  saveTeamSession();
  setJoinError('');

  setElementVisible(byId('start-screen', 'joinScreen'), false);
  setElementVisible(byId('secret-admin-btn'), false);
  setElementVisible(byId('player-hud', 'gameScreen'), true, 'flex');

  const hudAvatar = byId('hud-team-avatar', 'hudPlayerAvatar');
  if (hudAvatar && hudAvatar.tagName === 'IMG') hudAvatar.src = teamAvatar;

  refreshMyScoreBadge();
  applyAnnouncementToPlayerUI(currentAnnouncement);
  applyDockState(isDockCollapsed);

  initMap();
  setTimeout(() => {
    if (map) map.invalidateSize({ pan: false });
  }, 150);

  updatePlayerHUD();
  startTrackingGPS();
  startBackgroundKeepAlive();
  startKothScoringLoop();
  startCtfCaptureLoop();
  listenToPeersForPlayer();
}

function enterGame() {
  const nameInput = byId('player-name-input', 'playerNickInput');
  const inputName = (nameInput ? nameInput.value : '').trim();
  if (!inputName) {
    setJoinError('Wpisz swój pseudonim, aby wejść do gry.');
    if (nameInput) nameInput.focus();
    return;
  }

  playerEnteredAt = Date.now();
  activatePlayerSession(inputName);
}

window.openTeamAccountModal = function() {
  const inp = byId('edit-team-nick-input');
  const joinInput = byId('join-team-code-input');
  const createInput = byId('create-team-name-input');
  if (inp) inp.value = playerName;
  if (joinInput) joinInput.value = '';
  if (createInput) createInput.value = '';
  renderAvatarPicker();
  refreshTeamMembershipUI();
  setElementVisible(byId('team-account-modal', 'accountModal'), true, 'flex');
};

function refreshTeamMembershipUI() {
  const infoEl = byId('my-team-membership-info');
  const codeEl = byId('my-team-code-display', 'modalTeamCode');
  const copyBtn = byId('copy-team-code-btn');
  const leaveBtn = byId('leave-team-btn');
  const hudTeamBadge = byId('hud-team-badge');

  const modalPlayerName = byId('modalPlayerName');
  const modalPlayerId = byId('modalPlayerId');
  const modalTeamName = byId('modalTeamName');
  const hudTeamName = byId('hudTeamName');

  const createInput = byId('create-team-name-input');
  const createBtn = byId('create-team-submit-btn');
  const joinInput = byId('join-team-code-input');
  const joinBtn = byId('join-team-submit-btn');
  const lockedNotice = byId('team-locked-notice');

  const hasSquad = Boolean(currentSquadId || currentSquadName);
  const label = hasSquad ? (currentSquadName || 'Drużyna') : 'Solo';

  refreshMyScoreBadge();

  if (modalPlayerName) modalPlayerName.textContent = playerName || 'Gracz';
  if (modalPlayerId) modalPlayerId.textContent = playerId;
  if (modalTeamName) modalTeamName.textContent = hasSquad ? label : 'Brak drużyny';
  if (hudTeamName) hudTeamName.textContent = hasSquad ? label : 'Brak drużyny';

  if (infoEl) {
    infoEl.textContent = hasSquad ? `Drużyna: ${label}` : 'Drużyna: brak (gra solo)';
    infoEl.style.color = hasSquad ? '#f8fafc' : '#bfdbfe';
  }
  if (codeEl) {
    codeEl.textContent = hasSquad && currentSquadCode ? currentSquadCode : '—';
  }
  if (copyBtn) {
    copyBtn.style.display = (hasSquad && currentSquadCode) ? 'inline-flex' : 'none';
  }
  if (leaveBtn) {
    leaveBtn.style.display = hasSquad ? 'block' : 'none';
  }

  if (createInput) createInput.disabled = Boolean(currentSquadId);
  if (createBtn) createBtn.disabled = Boolean(currentSquadId);
  if (joinInput) joinInput.disabled = Boolean(currentSquadId);
  if (joinBtn) joinBtn.disabled = Boolean(currentSquadId);
  if (lockedNotice) lockedNotice.style.display = currentSquadId ? 'block' : 'none';

  if (hudTeamBadge) {
    hudTeamBadge.textContent = (hasSquad && currentSquadCode) ? `${label} [${currentSquadCode}]` : label;
    hudTeamBadge.style.background = currentSquadId ? `${currentSquadColor}33` : 'rgba(59, 130, 246, 0.2)';
    hudTeamBadge.style.borderColor = currentSquadId ? currentSquadColor : 'rgba(96, 165, 250, 0.55)';
  }
}

window.copyActiveTeamCode = function() {
  if (!currentSquadCode) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(currentSquadCode).catch(() => {});
  }
};

function finishTeamCreationLocally(squadId, teamName, code, color) {
  currentSquadId = squadId;
  currentSquadName = teamName;
  currentSquadCode = code;
  currentSquadColor = color;
  localStorage.setItem('azymut9_squad_id', currentSquadId);
  localStorage.setItem('azymut9_squad_name', currentSquadName);
  localStorage.setItem('azymut9_squad_code', currentSquadCode);
  localStorage.setItem('azymut9_squad_color', currentSquadColor);
  saveTeamSession();

  refreshTeamMembershipUI();
  if (currentLat !== null && currentLng !== null) {
    updateUserMapMarker(currentLat, currentLng, currentAccuracy);
  }
  renderPlayerPeerMarkers();
  closeModal('team-account-modal');
  closeModal('accountModal');
  showStatusFlashToast(`Drużyna "${teamName}" została utworzona`, 3000);
}

window.createTeamWithCode = function(customName = '') {
  if (currentSquadId) return;
  const inputEl = byId('create-team-name-input', 'teamInput');
  const rawName = (customName || (inputEl ? inputEl.value : '') || '').trim();
  const teamName = rawName || `Drużyna ${playerName || 'Gracza'}`;
  const code = randomCode(6);
  const color = randomTeamColor();
  const squadId = 'team_' + code;

  finishTeamCreationLocally(squadId, teamName, code, color);

  const updates = {};
  updates[`teams/${squadId}`] = { id: squadId, name: teamName, code, color, createdAt: Date.now() };
  updates[`players/${playerId}/squadId`] = squadId;
  updates[`players/${playerId}/squadName`] = teamName;
  updates[`players/${playerId}/squadCode`] = code;
  updates[`players/${playerId}/squadColor`] = color;

  update(ref(db), updates).catch(() => {});
};

window.joinTeamByTeamCode = function() {
  if (currentSquadId) return;
  const joinEl = byId('join-team-code-input');
  const enteredCode = (joinEl ? joinEl.value : '').trim().toUpperCase();
  if (!enteredCode) return;

  let matchedSquad = null;
  Object.keys(latestTeamsDirectory || {}).forEach(sqId => {
    const t = latestTeamsDirectory[sqId];
    if (t && String(t.code || '').trim().toUpperCase() === enteredCode) {
      matchedSquad = {
        id: sqId,
        name: t.name || `Drużyna ${enteredCode}`,
        code: enteredCode,
        color: t.color || '#3b82f6'
      };
    }
  });

  if (!matchedSquad) {
    Object.keys(latestPlayersSnapshot || {}).forEach(pId => {
      const p = latestPlayersSnapshot[pId];
      if (p && p.squadId && String(p.squadCode || '').trim().toUpperCase() === enteredCode) {
        matchedSquad = {
          id: p.squadId,
          name: p.squadName || `Drużyna ${enteredCode}`,
          code: enteredCode,
          color: p.squadColor || '#3b82f6'
        };
      }
    });
  }

  if (!matchedSquad) return;

  currentSquadId = matchedSquad.id;
  currentSquadName = matchedSquad.name;
  currentSquadCode = matchedSquad.code;
  currentSquadColor = matchedSquad.color;
  localStorage.setItem('azymut9_squad_id', currentSquadId);
  localStorage.setItem('azymut9_squad_name', currentSquadName);
  localStorage.setItem('azymut9_squad_code', currentSquadCode);
  localStorage.setItem('azymut9_squad_color', currentSquadColor);
  saveTeamSession();

  refreshTeamMembershipUI();
  if (currentLat !== null && currentLng !== null) updateUserMapMarker(currentLat, currentLng, currentAccuracy);
  renderPlayerPeerMarkers();
  closeModal('team-account-modal');
  closeModal('accountModal');
  showStatusFlashToast(`Dołączono do drużyny "${currentSquadName}"`, 3000);

  update(ref(db, 'players/' + playerId), {
    squadId: currentSquadId,
    squadName: currentSquadName,
    squadCode: currentSquadCode,
    squadColor: currentSquadColor
  }).catch(() => {});
};

window.leaveCurrentTeam = function() {
  if (!currentSquadId && !currentSquadName) return;
  const oldName = currentSquadName;
  currentSquadId = '';
  currentSquadName = '';
  currentSquadCode = '';
  currentSquadColor = '#3b82f6';
  localStorage.removeItem('azymut9_squad_id');
  localStorage.removeItem('azymut9_squad_name');
  localStorage.removeItem('azymut9_squad_code');
  localStorage.removeItem('azymut9_squad_color');
  saveTeamSession();

  update(ref(db, 'players/' + playerId), { squadId: '', squadName: '', squadCode: '', squadColor: '' }).catch(() => {});
  refreshTeamMembershipUI();
  if (currentLat !== null && currentLng !== null) updateUserMapMarker(currentLat, currentLng, currentAccuracy);
  renderPlayerPeerMarkers();
  if (oldName) showStatusFlashToast(`Opuszczono drużynę "${oldName}"`, 3000);
};

window.saveTeamNickname = function() {
  const inp = byId('edit-team-nick-input');
  const nextNick = (inp ? inp.value : '').trim();
  if (!nextNick) return;
  playerName = nextNick;
  saveTeamSession();
  updatePlayerHUD();
  if (userMarker) userMarker.setTooltipContent(playerName);
  if (currentLat !== null && currentLng !== null) {
    syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
  }
  closeModal('team-account-modal');
  closeModal('accountModal');
};

window.selfLogoutTeam = function() {
  closeModal('team-account-modal');
  closeModal('accountModal');
  cleanupPlayerSessionToLoginScreen();
};

function cleanupPlayerSessionToLoginScreen() {
  playerName = '';
  playerEnteredAt = 0;
  activeCtfCapture = null;
  hideCtfCaptureBar();
  clearTeamSession();
  stopBackgroundKeepAlive();
  if (kothTickTimer) {
    clearInterval(kothTickTimer);
    kothTickTimer = null;
  }
  if (ctfTickTimer) {
    clearInterval(ctfTickTimer);
    ctfTickTimer = null;
  }
  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
  }
  clearPlayerHotspotLayers();
  Object.values(playerPeerMarkers).forEach(m => { if (map) map.removeLayer(m); });
  playerPeerMarkers = {};

  insideHotspotIds.clear();
  currentInsideHotspot = null;
  updateHotspotControlsState();

  remove(ref(db, 'players/' + playerId)).catch(() => {});
  remove(ref(db, 'visible_players/' + playerId)).catch(() => {});

  setElementVisible(byId('player-hud', 'gameScreen'), false);
  setElementVisible(byId('hotspot-toast'), false);
  setElementVisible(byId('announcement-banner', 'globalNoticePill'), false);
  setElementVisible(byId('start-screen', 'joinScreen'), true, 'flex');
  setElementVisible(byId('secret-admin-btn'), true, 'inline-flex');
  updatePermissionsUI();
}

// ================= SYNCHRONIZACJA POZYCJI Z FIREBASE =================
function syncPlayerLocationToFirebase(lat, lng, accuracy) {
  if (!playerName || typeof lat !== 'number' || typeof lng !== 'number' || Number.isNaN(lat) || Number.isNaN(lng)) {
    return Promise.resolve();
  }
  if (!hasValidFirebaseConfig()) {
    setGpsStatus('Błąd synchronizacji', 'error');
    return Promise.resolve();
  }

  const now = Date.now();
  const payload = {
    id: playerId,
    squadId: currentSquadId || '',
    squadName: currentSquadName || '',
    squadCode: currentSquadCode || '',
    squadColor: currentSquadId ? currentSquadColor : '',
    name: playerName,
    avatarUrl: teamAvatar,
    lat,
    lng,
    accuracy: typeof accuracy === 'number' ? Math.round(accuracy) : null,
    forceLogout: false,
    lastSeen: now,
    updatedAtIso: new Date(now).toISOString()
  };

  const writes = [set(ref(db, 'players/' + playerId), payload)];
  if (visibilityMode === 'all' || visibilityMode === 'team') {
    writes.push(set(ref(db, 'visible_players/' + playerId), payload));
  } else {
    writes.push(set(ref(db, 'visible_players/' + playerId), null));
  }

  return Promise.all(writes)
    .then(() => setGpsStatus('Zsynchronizowana', 'ok'))
    .catch(() => setGpsStatus('Błąd synchronizacji', 'error'));
}

onValue(ref(db, 'visibilityMode'), (snap) => {
  const val = snap.val();
  visibilityMode = (val === 'all' || val === 'team' || val === 'hidden') ? val : DEFAULT_VISIBILITY_MODE;
  const selectEl = byId('visibility-mode-select');
  if (selectEl && selectEl.value !== visibilityMode) selectEl.value = visibilityMode;
  renderPlayerPeerMarkers();
}, () => {});

window.changeVisibilityMode = function(newMode) {
  if (!isAdmin || !['team', 'all', 'hidden'].includes(newMode)) return;
  visibilityMode = newMode;
  set(ref(db, 'visibilityMode'), visibilityMode).catch(() => {});
  if (visibilityMode === 'all' || visibilityMode === 'team') {
    const publicPayload = {};
    Object.keys(latestPlayersSnapshot).forEach(id => {
      if (isValidTeamRecord(latestPlayersSnapshot[id])) publicPayload[id] = latestPlayersSnapshot[id];
    });
    set(ref(db, 'visible_players'), publicPayload).catch(() => {});
  } else {
    set(ref(db, 'visible_players'), null).catch(() => {});
  }
  renderAdminTeamsMarkers(latestPlayersSnapshot);
};

onValue(ref(db, 'players/' + playerId), (snap) => {
  if (isAdmin || !playerName) return;
  const val = snap.val();
  if (!val) return;
  if (val.forceLogout === true) {
    cleanupPlayerSessionToLoginScreen();
    return;
  }
  const serverSquadId = val.squadId || '';
  const serverSquadName = val.squadName || '';
  const serverSquadCode = val.squadCode || '';
  const dirColor = serverSquadId && latestTeamsDirectory[serverSquadId]?.color ? latestTeamsDirectory[serverSquadId].color : '';
  const serverSquadColor = dirColor || val.squadColor || '#3b82f6';

  if (
    serverSquadId !== currentSquadId ||
    serverSquadName !== currentSquadName ||
    serverSquadCode !== currentSquadCode ||
    serverSquadColor !== currentSquadColor
  ) {
    currentSquadId = serverSquadId;
    currentSquadName = serverSquadName;
    currentSquadCode = serverSquadCode;
    currentSquadColor = serverSquadColor;
    if (currentSquadId) {
      localStorage.setItem('azymut9_squad_id', currentSquadId);
      localStorage.setItem('azymut9_squad_name', currentSquadName);
      localStorage.setItem('azymut9_squad_code', currentSquadCode);
      localStorage.setItem('azymut9_squad_color', currentSquadColor);
    } else {
      localStorage.removeItem('azymut9_squad_id');
      localStorage.removeItem('azymut9_squad_name');
      localStorage.removeItem('azymut9_squad_code');
      localStorage.removeItem('azymut9_squad_color');
    }
    saveTeamSession();
    refreshTeamMembershipUI();
    if (currentLat !== null && currentLng !== null) updateUserMapMarker(currentLat, currentLng, currentAccuracy);
    renderPlayerPeerMarkers();
  }
}, () => {});

function listenToPeersForPlayer() {
  onValue(ref(db, 'players'), (snapshot) => {
    latestPlayersSnapshot = snapshot.val() || {};
    renderPlayerPeerMarkers();
  }, () => {});

  onValue(ref(db, 'visible_players'), (snapshot) => {
    latestVisibleSnapshot = snapshot.val() || {};
    renderPlayerPeerMarkers();
  }, () => {});
}

function renderPlayerPeerMarkers() {
  if (!map || isAdmin || !playerName) return;
  const sourceMap = Object.keys(latestPlayersSnapshot).length > 0 ? latestPlayersSnapshot : latestVisibleSnapshot;

  const allowedIds = Object.keys(sourceMap || {}).filter(id => {
    if (id === playerId || !isValidTeamRecord(sourceMap[id])) return false;
    if (visibilityMode === 'all') return true;
    if (visibilityMode === 'team') {
      return Boolean(currentSquadId && sourceMap[id].squadId === currentSquadId);
    }
    return false;
  });

  Object.keys(playerPeerMarkers).forEach(id => {
    if (!allowedIds.includes(id)) {
      map.removeLayer(playerPeerMarkers[id]);
      delete playerPeerMarkers[id];
    }
  });

  allowedIds.forEach(id => {
    const p = sourceMap[id];
    const peerName = (p.name && String(p.name).trim()) ? String(p.name).trim() : 'Gracz';
    const squadTag = p.squadName ? ` (${p.squadName})` : '';
    const squadColor = (p.squadId && latestTeamsDirectory[p.squadId]?.color) || p.squadColor || '#ffffff';
    const icon = createTeamIcon(p.avatarUrl, peerName, squadColor);
    if (playerPeerMarkers[id]) {
      playerPeerMarkers[id].setLatLng([p.lat, p.lng]).setIcon(icon).setTooltipContent(peerName + squadTag);
    } else {
      playerPeerMarkers[id] = L.marker([p.lat, p.lng], { icon })
        .addTo(map)
        .bindTooltip(peerName + squadTag, { direction: 'top', offset: [0, -18] });
    }
  });
}

// ================= ŚLEDZENIE GPS =================
function startTrackingGPS() {
  if (!navigator.geolocation) {
    setGpsStatus('Brak GPS', 'error');
    return;
  }
  if (gpsWatchId !== null) navigator.geolocation.clearWatch(gpsWatchId);

  setGpsStatus('Pobieranie lokalizacji', 'normal');
  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const isFirstFix = (currentLat === null && currentLng === null);
      geoGranted = true;
      currentLat = pos.coords.latitude;
      currentLng = pos.coords.longitude;
      currentAccuracy = pos.coords.accuracy;
      setGpsStatus('Lokalizacja pobrana', 'ok');
      updateUserMapMarker(currentLat, currentLng, currentAccuracy);
      if (isFirstFix && map) {
        map.setView([currentLat, currentLng], 17, { animate: true });
      }
      syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
      updatePlayerHUD();
      evaluateHotspotZones();
    },
    (err) => {
      setGpsStatus(err && err.code === 1 ? 'Brak dostępu do GPS' : 'Błąd GPS', 'error');
      updatePlayerHUD();
    },
    { enableHighAccuracy: true, maximumAge: 2500, timeout: 10000 }
  );
}

// ================= HOT SPOTY GRACZA =================
function clearPlayerHotspotLayers() {
  if (!map) return;
  Object.values(playerHotspotCircles).forEach(c => map.removeLayer(c));
  Object.values(playerHotspotLabels).forEach(m => map.removeLayer(m));
  playerHotspotCircles = {};
  playerHotspotLabels = {};
}

function ensurePlayerCircleVisible(hs, colorOverride = '') {
  if (!map || !hs) return;
  const col = colorOverride || getEffectiveHotspotColor(hs);

  if (!playerHotspotCircles[hs.id]) {
    playerHotspotCircles[hs.id] = L.circle([hs.lat, hs.lng], {
      radius: hs.radius, color: col, weight: 3, fillColor: col, fillOpacity: 0.22
    }).addTo(map);
  } else {
    playerHotspotCircles[hs.id]
      .setLatLng([hs.lat, hs.lng])
      .setRadius(hs.radius)
      .setStyle({ color: col, fillColor: col });
  }

  const labelIcon = createCenteredHotspotLabelIcon(hs, false, col);
  if (!playerHotspotLabels[hs.id]) {
    playerHotspotLabels[hs.id] = L.marker([hs.lat, hs.lng], {
      icon: labelIcon,
      interactive: false,
      zIndexOffset: 500
    }).addTo(map);
  } else {
    playerHotspotLabels[hs.id].setLatLng([hs.lat, hs.lng]).setIcon(labelIcon);
  }
}

function removePlayerCircle(id) {
  if (!map) return;
  if (playerHotspotCircles[id]) {
    map.removeLayer(playerHotspotCircles[id]);
    delete playerHotspotCircles[id];
  }
  if (playerHotspotLabels[id]) {
    map.removeLayer(playerHotspotLabels[id]);
    delete playerHotspotLabels[id];
  }
}

function evaluateHotspotZones() {
  if (isAdmin || !playerName || currentLat === null || currentLng === null) return;

  const activeById = new Map(hotspots.map(h => [h.id, h]));
  Array.from(insideHotspotIds).forEach(id => {
    if (!activeById.has(id)) {
      insideHotspotIds.delete(id);
      removePlayerCircle(id);
    }
  });

  let insideNowList = [];

  hotspots.forEach(hs => {
    if (Number.isNaN(hs.lat) || Number.isNaN(hs.lng)) return;
    const dist = getDistanceMeters(currentLat, currentLng, hs.lat, hs.lng);
    const isInside = dist <= hs.radius;
    const wasInside = insideHotspotIds.has(hs.id);

    const activeOverrideColor = (activeCtfCapture && activeCtfCapture.hotspotId === hs.id)
      ? getEffectiveHotspotColor(
          hs,
          Math.min(1, (Date.now() - activeCtfCapture.startedAt) / CTF_CAPTURE_DURATION_MS),
          activeCtfCapture.targetColor
        )
      : '';

    if (hs.visibility === 'all' || isInside) {
      ensurePlayerCircleVisible(hs, activeOverrideColor);
    } else {
      removePlayerCircle(hs);
    }

    if (isInside) {
      insideNowList.push(hs);
      if (!wasInside) {
        insideHotspotIds.add(hs.id);
        currentInsideHotspot = hs;
        const hsName = hs.name || `Punkt #${hs.order}`;
        showHotspotToast(hs, `Właśnie wkroczyłeś do Hot Spotu: ${hsName}`);
        triggerHotspotEntryAlert();
      }
    } else if (wasInside) {
      insideHotspotIds.delete(hs.id);
    }
  });

  if (insideNowList.length > 0) {
    if (!currentInsideHotspot || !insideHotspotIds.has(currentInsideHotspot.id)) {
      currentInsideHotspot = insideNowList[0];
    } else {
      currentInsideHotspot = insideNowList.find(h => h.id === currentInsideHotspot.id) || insideNowList[0];
    }
  } else {
    currentInsideHotspot = null;
    const toast = byId('hotspot-toast');
    if (toast) toast.style.display = 'none';
    const detailsModal = byId('hotspot-details-modal');
    if (detailsModal && detailsModal.style.display === 'flex') {
      closeHotspotDetailsModal();
    }
  }

  updateHotspotControlsState();
  updatePlayerHUD();
}

function updateHotspotControlsState() {
  const canAccessHotspotInfo = Boolean(!isAdmin && currentInsideHotspot && insideHotspotIds.has(currentInsideHotspot.id));
  const restoreBtn = byId('restore-hotspot-btn');
  if (restoreBtn) restoreBtn.disabled = !canAccessHotspotInfo;
}

function showHotspotToast(hs, customMsg) {
  if (!hs || !insideHotspotIds.has(hs.id)) return;
  currentInsideHotspot = hs;
  const hsName = hs.name || `Punkt #${hs.order}`;

  const toastName = byId('toast-hs-name');
  const toastMsg = byId('toast-hs-msg');
  const toast = byId('hotspot-toast');
  if (toastName) toastName.innerText = hsName;
  if (toastMsg) toastMsg.innerText = customMsg || `Właśnie wkroczyłeś do Hot Spotu: ${hsName}`;
  if (toast) toast.style.display = 'flex';

  updateHotspotControlsState();
}

window.dismissHotspotToast = function() {
  const toast = byId('hotspot-toast');
  if (toast) toast.style.display = 'none';
  updateHotspotControlsState();
};

window.restoreHotspotNotification = function() {
  if (!currentInsideHotspot || !insideHotspotIds.has(currentInsideHotspot.id)) {
    updateHotspotControlsState();
    return;
  }
  showHotspotToast(currentInsideHotspot);
};

function extractYouTubeEmbedUrl(url) {
  const clean = String(url || '').trim();
  const match = clean.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
  return match ? `https://www.youtube.com/embed/${match[1]}?rel=0` : '';
}

function buildHotspotMediaHtml(mediaSrc) {
  const src = String(mediaSrc || '').trim();
  if (!src) return '';

  const ytEmbed = extractYouTubeEmbedUrl(src);
  if (ytEmbed) {
    return `<div class="hotspot-embed-wrap"><iframe src="${escapeHtml(ytEmbed)}" allowfullscreen allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"></iframe></div>`;
  }

  const isVideoData = src.startsWith('data:video/');
  const isVideoExt = /\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(src);
  if (isVideoData || isVideoExt) {
    return `<video class="hotspot-responsive-video" src="${escapeHtml(src)}" controls playsinline></video>`;
  }

  const isImageData = src.startsWith('data:image/');
  const isImageExt = /\.(png|jpe?g|gif|webp|svg|bmp)(\?.*)?$/i.test(src);
  if (isImageData || isImageExt) {
    return `<img src="${escapeHtml(src)}" alt="Multimedia punktu" class="hotspot-responsive-img" />`;
  }

  return `<a href="${escapeHtml(src)}" target="_blank" rel="noopener noreferrer" class="hotspot-external-link-btn">Otwórz link ↗</a>`;
}

window.openHotspotDetailsModal = function() {
  if (!currentInsideHotspot || !insideHotspotIds.has(currentInsideHotspot.id)) {
    updateHotspotControlsState();
    return;
  }
  const hs = currentInsideHotspot;
  const nameEl = byId('details-hs-name');
  const descEl = byId('details-hs-desc');
  if (nameEl) nameEl.innerText = hs.name || `Punkt #${hs.order}`;
  if (descEl) descEl.innerText = hs.description || 'Brak dodatkowej treści.';

  const ctfBadge = byId('details-hs-ctf-badge');
  if (ctfBadge) {
    if (hs.ctfEnabled) {
      ctfBadge.style.display = 'inline-block';
      ctfBadge.textContent = hs.ctfOwnerName
        ? `CTF • Przejęty przez: ${hs.ctfOwnerName}`
        : 'CTF • Punkt neutralny (kontur biały)';
    } else {
      ctfBadge.style.display = 'none';
    }
  }

  const mediaContainer = byId('details-hs-media-container');
  if (mediaContainer) {
    mediaContainer.innerHTML = buildHotspotMediaHtml(hs.imageUrl);
  }

  const modal = byId('hotspot-details-modal');
  if (modal) modal.style.display = 'flex';
};

window.closeHotspotDetailsModal = function() {
  const mediaContainer = byId('details-hs-media-container');
  if (mediaContainer) mediaContainer.innerHTML = '';
  closeModal('hotspot-details-modal');
};

// ================= AKTUALIZACJA HUD GRACZA =================
function updatePlayerHUD() {
  const stageBadge = byId('hud-stage', 'hudPlayerName');
  const clueBox = byId('hud-clue', 'hotspotMessage');
  const distBox = byId('hud-distance', 'hudCoords');
  const statusEl = byId('gps-status');
  const hotspotCard = byId('hotspotCard');
  const hotspotBadge = byId('hotspotBadge');

  if (statusEl) {
    statusEl.innerText = `Status GPS: ${gpsStatusText}`;
    statusEl.className = 'gps-status-bar' + (gpsStatusType === 'error' ? ' error' : gpsStatusType === 'ok' ? ' ok' : '');
  }

  if (distBox) {
    const isNewCoords = distBox.id === 'hudCoords';
    distBox.innerText = (currentLat !== null && currentLng !== null)
      ? (isNewCoords ? `${currentLat.toFixed(4)}, ${currentLng.toFixed(4)}` : `GPS: ${currentLat.toFixed(4)}, ${currentLng.toFixed(4)}`)
      : (isNewCoords ? 'Brak sygnału GPS (mapa aktywna)' : 'GPS: --');
  }

  if (stageBadge) stageBadge.innerText = playerName || 'Gracz';
  refreshTeamMembershipUI();
  refreshMyScoreBadge();

  if (currentInsideHotspot) {
    if (hotspotCard) hotspotCard.classList.add('is-active');
    if (hotspotBadge) hotspotBadge.textContent = 'HOT SPOT';
    const ctfOwnerInfo = currentInsideHotspot.ctfEnabled
      ? ` • Właściciel CTF: ${currentInsideHotspot.ctfOwnerName || 'Neutralny'}`
      : '';
    if (clueBox) {
      clueBox.innerText = `Właśnie wkroczyłeś do Hot Spotu: ${currentInsideHotspot.name}${ctfOwnerInfo}`;
    }
  } else {
    if (hotspotCard) hotspotCard.classList.remove('is-active');
    if (hotspotBadge) hotspotBadge.textContent = 'HOT SPOT';
    if (clueBox) {
      clueBox.innerText = clueBox.id === 'hotspotMessage'
        ? 'Szukaj stref na mapie lub podejdź bliżej punktu'
        : 'Aktywna nawigacja terenowa AZYMUT-9.';
    }
  }
}

// ================= KODY RĘCZNE I TRYB ADMINA =================
window.openCodeModal = function() {
  const input = byId('manual-code-input', 'secretCodeInput');
  if (input) input.value = '';
  setElementVisible(byId('code-modal', 'codeModal'), true, 'flex');
};

window.checkManualCode = function(passedCode = '') {
  const input = byId('manual-code-input', 'secretCodeInput');
  const entered = (passedCode || (input ? input.value : '') || '').trim().toUpperCase();
  if (!entered) return;

  if (entered === ADMIN_PASSWORD.toUpperCase()) {
    closeModal('code-modal');
    closeModal('codeModal');
    switchPlayerToAdminMode();
    return;
  }

  const matched = hotspots.find(h => String(h.code || '').trim().toUpperCase() === entered);
  if (matched) {
    closeModal('code-modal');
    closeModal('codeModal');
    insideHotspotIds.add(matched.id);
    currentInsideHotspot = matched;
    ensurePlayerCircleVisible(matched);

    if (!claimedSpotIds.includes(matched.id) && matched.points > 0) {
      claimedSpotIds.push(matched.id);
      saveTeamSession();
      awardPointsToPlayer(matched.points, matched.name);
      showStatusFlashToast(`Kod poprawny! +${matched.points} pkt za „${matched.name}”.`);
    }

    showHotspotToast(matched);
    if (byId('hotspot-details-modal')) {
      openHotspotDetailsModal();
    }
  } else {
    showStatusFlashToast('Nieprawidłowy kod. Sprawdź tabliczkę w terenie.');
  }
};

function switchPlayerToAdminMode() {
  playerName = '';
  playerEnteredAt = 0;
  activeCtfCapture = null;
  hideCtfCaptureBar();
  clearTeamSession();
  stopBackgroundKeepAlive();
  if (kothTickTimer) {
    clearInterval(kothTickTimer);
    kothTickTimer = null;
  }
  if (ctfTickTimer) {
    clearInterval(ctfTickTimer);
    ctfTickTimer = null;
  }
  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
  }
  clearPlayerHotspotLayers();
  Object.values(playerPeerMarkers).forEach(m => { if (map) map.removeLayer(m); });
  playerPeerMarkers = {};
  remove(ref(db, 'players/' + playerId)).catch(() => {});
  remove(ref(db, 'visible_players/' + playerId)).catch(() => {});
  setElementVisible(byId('player-hud', 'gameScreen'), false);
  setElementVisible(byId('hotspot-toast'), false);
  setElementVisible(byId('announcement-banner', 'globalNoticePill'), false);
  activateAdminHUD();
}

function activateAdminHUD() {
  isAdmin = true;
  setElementVisible(byId('start-screen', 'joinScreen'), false);
  setElementVisible(byId('secret-admin-btn'), false);
  setElementVisible(byId('announcement-banner', 'globalNoticePill'), false);

  const adminHud = byId('admin-hud');
  const adminLb = byId('admin-leaderboard-panel');
  const adminPart = byId('admin-participants-panel');
  const adminModal = byId('adminModal');

  if (adminHud) adminHud.style.display = 'block';
  if (adminLb) adminLb.style.display = 'flex';
  if (adminPart) adminPart.style.display = 'flex';
  if (!adminHud && adminModal) {
    setElementVisible(byId('gameScreen'), true, 'flex');
    setElementVisible(adminModal, true, 'flex');
  }

  const selectEl = byId('visibility-mode-select');
  if (selectEl) selectEl.value = visibilityMode;

  initMap();
  makePanelDraggable('admin-hud', 'admin-drag-handle');
  makePanelDraggable('admin-leaderboard-panel', 'leaderboard-drag-handle');
  makePanelDraggable('admin-participants-panel', 'participants-drag-handle');

  if (adminHud && localStorage.getItem('podchody_admin_collapsed') === '1') {
    adminHud.classList.add('collapsed');
    const cBtn = byId('admin-collapse-btn');
    if (cBtn) cBtn.innerText = '▸';
  }

  if (window.AzymutItems) window.AzymutItems.updatePreview();
  renderAdminHotspots();
  renderLeaderboards();
  listenToAllPlayers();
}

function makePanelDraggable(panelId, handleId) {
  const panel = byId(panelId);
  const handle = byId(handleId);
  if (!panel || !handle || handle.dataset.dragReady === '1') return;
  handle.dataset.dragReady = '1';

  let isDragging = false, offsetX = 0, offsetY = 0;

  const startDrag = (clientX, clientY, target) => {
    if (target && target.closest('button')) return;
    isDragging = true;
    const rect = panel.getBoundingClientRect();
    panel.style.left = rect.left + 'px';
    panel.style.top = rect.top + 'px';
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    offsetX = clientX - rect.left;
    offsetY = clientY - rect.top;
  };

  const moveDrag = (clientX, clientY) => {
    if (!isDragging) return;
    const maxLeft = Math.max(8, window.innerWidth - panel.offsetWidth - 8);
    const maxTop = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
    panel.style.left = Math.min(Math.max(8, clientX - offsetX), maxLeft) + 'px';
    panel.style.top = Math.min(Math.max(8, clientY - offsetY), maxTop) + 'px';
  };

  handle.addEventListener('mousedown', (e) => {
    startDrag(e.clientX, e.clientY, e.target);
    if (isDragging) e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => moveDrag(e.clientX, e.clientY));
  window.addEventListener('mouseup', () => { isDragging = false; });

  handle.addEventListener('touchstart', (e) => {
    const t = e.touches && e.touches[0];
    if (!t) return;
    startDrag(t.clientX, t.clientY, e.target);
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (!isDragging) return;
    const t = e.touches && e.touches[0];
    if (t) moveDrag(t.clientX, t.clientY);
  }, { passive: true });
  window.addEventListener('touchend', () => { isDragging = false; });
}

window.toggleAdminCollapse = function() {
  const panel = byId('admin-hud');
  const btn = byId('admin-collapse-btn');
  if (!panel) return;
  const isCollapsed = panel.classList.toggle('collapsed');
  if (btn) btn.innerText = isCollapsed ? '▸' : '▾';
  localStorage.setItem('podchody_admin_collapsed', isCollapsed ? '1' : '0');
};

window.toggleLeaderboardPanelCollapse = function() {
  const panel = byId('admin-leaderboard-panel');
  const btn = byId('leaderboard-collapse-btn');
  if (!panel) return;
  const isCollapsed = panel.classList.toggle('collapsed');
  if (btn) btn.innerText = isCollapsed ? '▸' : '▾';
};

window.toggleParticipantsPanelCollapse = function() {
  const panel = byId('admin-participants-panel');
  const btn = byId('participants-collapse-btn');
  if (!panel) return;
  const isCollapsed = panel.classList.toggle('collapsed');
  if (btn) btn.innerText = isCollapsed ? '▸' : '▾';
};

window.logoutAdmin = function() {
  isAdmin = false;
  clearTeamSession();
  cancelAwaitingHotspotMapClick();
  location.reload();
};

function openAdminLogin() {
  setAdminLoginError('');
  const input = byId('admin-pass-input');
  if (input) input.value = '';
  const loginModal = byId('admin-login-modal');
  if (loginModal) {
    setElementVisible(loginModal, true, 'flex');
    if (input) setTimeout(() => input.focus(), 50);
  } else {
    activateAdminHUD();
  }
}

function verifyAdmin() {
  const input = byId('admin-pass-input');
  const pass = (input ? input.value : '').trim();
  if (pass === ADMIN_PASSWORD) {
    setAdminLoginError('');
    closeModal('admin-login-modal');
    switchPlayerToAdminMode();
  } else {
    setAdminLoginError('Nieprawidłowe hasło organizatora.');
    if (input) input.focus();
  }
}

function cancelAwaitingHotspotMapClick() {
  awaitingHotspotMapClick = false;
  if (map && map.getContainer()) {
    map.getContainer().style.cursor = '';
  }
  if (map) map.off('click');
}

// ================= ZARZĄDZANIE HOT SPOTAMI (ADMIN) =================
function renderAdminHotspots() {
  if (!map || !isAdmin) return;
  Object.values(adminHotspotLayers).forEach(pair => {
    if (pair.circle) map.removeLayer(pair.circle);
    if (pair.centerHandle) map.removeLayer(pair.centerHandle);
  });
  adminHotspotLayers = {};

  hotspots.forEach(hs => {
    const color = getEffectiveHotspotColor(hs);
    const circle = L.circle([hs.lat, hs.lng], {
      radius: hs.radius, color, weight: 3, fillColor: color, fillOpacity: 0.22
    }).addTo(map);

    const handleIcon = createCenteredHotspotLabelIcon(hs, true, color);
    const centerHandle = L.marker([hs.lat, hs.lng], { icon: handleIcon, draggable: true }).addTo(map);
    let justDragged = false;

    centerHandle.on('dragstart', () => { justDragged = true; });
    centerHandle.on('drag', (ev) => circle.setLatLng(ev.target.getLatLng()));
    centerHandle.on('dragend', (ev) => {
      const pos = ev.target.getLatLng();
      update(ref(db, 'hotspots/' + hs.id), { lat: pos.lat, lng: pos.lng });
      if (editingHotspotId === hs.id) {
        const latEl = byId('hs-lat');
        const lngEl = byId('hs-lng');
        const coordsEl = byId('edit-hs-coords');
        if (latEl) latEl.value = pos.lat.toFixed(5);
        if (lngEl) lngEl.value = pos.lng.toFixed(5);
        if (coordsEl) coordsEl.innerText = `Współrzędne: ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`;
      }
      setTimeout(() => { justDragged = false; }, 140);
    });

    centerHandle.on('click', (ev) => {
      L.DomEvent.stopPropagation(ev);
      if (justDragged) return;
      openHotspotEditor(hs.id);
    });

    adminHotspotLayers[hs.id] = { circle, centerHandle };
  });
}

window.openManageHotspotsModal = function() {
  if (!isAdmin) return;
  renderHotspotsListContainer();
  renderBulkDeleteHotspotsList();
  setElementVisible(byId('manage-hotspots-modal'), true, 'flex');
};

function renderHotspotsListContainer() {
  const container = byId('hotspots-list-container');
  if (!container) return;
  container.innerHTML = '';

  if (hotspots.length === 0) {
    container.innerHTML = '<p style="color:#94a3b8; font-size:0.84rem;">Brak Hot Spotów.</p>';
    return;
  }

  hotspots.forEach(hs => {
    const visLabel = hs.visibility === 'all' ? 'Wszyscy' : 'W środku';
    const kothTag = hs.kothEnabled ? ` • KOTH (${hs.kothPointsPerSec}/s, +${hs.kothTeamBonusPerMember}/os)` : '';
    const ctfTag = hs.ctfEnabled ? ` • CTF (${hs.ctfOwnerName || 'Neutralny'})` : '';
    const effectiveCol = getEffectiveHotspotColor(hs);
    const div = document.createElement('div');
    div.style = 'background:#0f172a; border:1px solid #334155; padding:10px 12px; border-radius:12px; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;';
    div.innerHTML = `
      <div style="font-size:0.86rem; flex:1; min-width:180px;">
        <div style="display:flex; align-items:center; gap:6px;">
          <span style="display:inline-block; width:12px; height:12px; border-radius:50%; background:${effectiveCol}; border:1px solid #475569;"></span>
          <strong>#${hs.order} ${escapeHtml(hs.name)}</strong>
        </div>
        <span style="color:#94a3b8; font-size:0.78rem;">Promień: <b>${hs.radius} m</b> • ${visLabel}${kothTag}${ctfTag} • Kod: <b>${escapeHtml(hs.code || '-')}</b></span>
      </div>
      <div style="display:flex; gap:6px;">
        <button type="button" class="btn-secondary btn-xs" onclick="focusHotspotOnMap('${hs.id}')">Pokaż</button>
        <button type="button" class="btn-secondary btn-xs" onclick="closeModal('manage-hotspots-modal'); openHotspotEditor('${hs.id}')">Edytuj</button>
        <button type="button" class="btn-danger btn-xs" onclick="deleteHotspot('${hs.id}')">Usuń</button>
      </div>
    `;
    container.appendChild(div);
  });
}

function renderBulkDeleteHotspotsList() {
  const listEl = byId('bulk-delete-hotspots-list');
  const countEl = byId('selected-hs-delete-count');
  const selectAllEl = byId('select-all-hs-checkbox');
  if (!listEl || !countEl) return;

  countEl.textContent = String(selectedHotspotIdsForDelete.size);
  if (selectAllEl) {
    selectAllEl.checked = hotspots.length > 0 && selectedHotspotIdsForDelete.size === hotspots.length;
  }

  listEl.innerHTML = '';
  if (hotspots.length === 0) {
    listEl.innerHTML = '<div style="font-size:0.8rem; color:#94a3b8;">Brak punktów.</div>';
    return;
  }

  hotspots.forEach(hs => {
    const checked = selectedHotspotIdsForDelete.has(hs.id);
    const modes = [];
    if (hs.kothEnabled) modes.push('KOTH');
    if (hs.ctfEnabled) modes.push('CTF');
    const modeSuffix = modes.length ? ` • ${modes.join('/')}` : '';
    const row = document.createElement('div');
    row.className = 'bulk-delete-row';
    row.innerHTML = `
      <label>
        <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleSingleHotspotForDelete('${hs.id}', this.checked)" />
        <span style="display:inline-block; width:10px; height:10px; border-radius:50%; background:${getEffectiveHotspotColor(hs)}; border:1px solid #475569;"></span>
        <strong>#${hs.order} ${escapeHtml(hs.name)}</strong>
        <span style="color:#94a3b8; font-size:0.76rem;">(${hs.radius} m${modeSuffix})</span>
      </label>
    `;
    listEl.appendChild(row);
  });
}

window.toggleSingleHotspotForDelete = function(id, isChecked) {
  if (isChecked) selectedHotspotIdsForDelete.add(id);
  else selectedHotspotIdsForDelete.delete(id);
  renderBulkDeleteHotspotsList();
};

window.toggleSelectAllHotspotsForDelete = function(isChecked) {
  selectedHotspotIdsForDelete.clear();
  if (isChecked) {
    hotspots.forEach(hs => selectedHotspotIdsForDelete.add(hs.id));
  }
  renderBulkDeleteHotspotsList();
};

window.deleteSelectedHotspotsFromCreator = function() {
  if (!isAdmin || selectedHotspotIdsForDelete.size === 0) return;
  const updates = {};
  Array.from(selectedHotspotIdsForDelete).forEach(id => {
    updates[`hotspots/${id}`] = null;
  });

  update(ref(db), updates)
    .then(() => {
      selectedHotspotIdsForDelete.clear();
      renderBulkDeleteHotspotsList();
    })
    .catch(() => {});
};

window.startPickingHotspotOnMap = function() {
  if (!isAdmin) return;
  if (!map) initMap();
  if (!map) return;

  awaitingHotspotMapClick = true;
  if (map.getContainer()) {
    map.getContainer().style.cursor = 'crosshair';
  }

  const statsEl = byId('admin-stats');
  if (statsEl) {
    statsEl.innerText = 'Kliknij na mapie miejsce nowego Hot Spotu...';
  }

  map.off('click');
  map.once('click', (e) => {
    if (!awaitingHotspotMapClick) return;
    cancelAwaitingHotspotMapClick();

    const nextOrder = hotspots.length + 1;
    const newHotspot = {
      order: nextOrder,
      name: `Punkt #${nextOrder}`,
      visibility: 'inside_only',
      kothEnabled: false,
      kothPointsPerSec: 1,
      kothTeamBonusPerMember: 1,
      ctfEnabled: false,
      ctfCapturePoints: 50,
      ctfOwnerType: '',
      ctfOwnerId: '',
      ctfOwnerName: '',
      ctfOwnerColor: '',
      points: 250,
      description: "",
      imageUrl: "",
      color: HOTSPOT_PALETTE[(nextOrder - 1) % HOTSPOT_PALETTE.length],
      radius: 30,
      code: randomCode(6),
      lat: e.latlng.lat,
      lng: e.latlng.lng
    };

    const newRef = push(ref(db, 'hotspots'));
    set(newRef, newHotspot)
      .then(() => openHotspotEditor(newRef.key))
      .catch(() => {});
  });
};

window.toggleKothOptionsUI = function() {
  const checked = Boolean(byId('hs-koth-enabled')?.checked);
  const box = byId('hs-koth-settings');
  if (box) box.style.display = checked ? 'block' : 'none';
};

window.toggleCtfOptionsUI = function() {
  const checked = Boolean(byId('hs-ctf-enabled')?.checked);
  const box = byId('hs-ctf-settings');
  if (box) box.style.display = checked ? 'block' : 'none';
};

window.resetCtfOwnerInEditor = function() {
  if (!isAdmin || !editingHotspotId) return;
  update(ref(db, 'hotspots/' + editingHotspotId), {
    ctfOwnerType: '',
    ctfOwnerId: '',
    ctfOwnerName: '',
    ctfOwnerColor: ''
  })
    .then(() => {
      const statusEl = byId('hs-ctf-owner-status');
      if (statusEl) statusEl.textContent = 'Neutralny';
    })
    .catch(() => {});
};

function renderEditorMediaPreview(mediaSrc) {
  const wrap = byId('hs-media-preview-wrap');
  const container = byId('hs-media-preview-container');
  if (!wrap || !container) return;

  if (!mediaSrc) {
    wrap.style.display = 'none';
    container.innerHTML = '';
    return;
  }

  container.innerHTML = buildHotspotMediaHtml(mediaSrc);
  wrap.style.display = 'block';
}

window.openHotspotEditor = function(id) {
  const hs = hotspots.find(item => item.id === id);
  if (!hs) return;

  editingHotspotId = id;
  tempHotspotMediaDataUrl = hs.imageUrl || '';

  const titleEl = byId('edit-hs-title');
  const coordsEl = byId('edit-hs-coords');
  if (titleEl) titleEl.innerText = `Edycja: ${hs.name}`;
  if (coordsEl) coordsEl.innerText = `Współrzędne: ${hs.lat.toFixed(5)}, ${hs.lng.toFixed(5)}`;

  const setVal = (elId, val) => { const el = byId(elId); if (el) el.value = val; };
  const setChk = (elId, val) => { const el = byId(elId); if (el) el.checked = Boolean(val); };

  setVal('hs-name', hs.name || '');
  setVal('hs-visibility', hs.visibility === 'all' ? 'all' : 'inside_only');

  setChk('hs-koth-enabled', hs.kothEnabled);
  setVal('hs-koth-pps', roundPts(hs.kothPointsPerSec || 1));
  setVal('hs-koth-bonus', roundPts(hs.kothTeamBonusPerMember ?? 1));
  toggleKothOptionsUI();

  setChk('hs-ctf-enabled', hs.ctfEnabled);
  setVal('hs-ctf-points', roundPts(hs.ctfCapturePoints ?? 50));
  const ctfStatusEl = byId('hs-ctf-owner-status');
  if (ctfStatusEl) ctfStatusEl.textContent = hs.ctfOwnerName || 'Neutralny';
  toggleCtfOptionsUI();

  setVal('hs-description', hs.description || '');
  setVal('hs-media-url', (hs.imageUrl && !hs.imageUrl.startsWith('data:')) ? hs.imageUrl : '');
  setVal('hs-media-file', '');
  renderEditorMediaPreview(hs.imageUrl || '');

  setVal('hs-color', hs.color || '#10b981');
  setVal('hs-order', hs.order);
  applyRadiusUI(hs.radius);
  setVal('hs-lat', hs.lat.toFixed(5));
  setVal('hs-lng', hs.lng.toFixed(5));
  setVal('hs-code', hs.code || '');

  setElementVisible(byId('edit-hotspot-modal'), true, 'flex');
};

function applyRadiusUI(radiusMeters) {
  const cleanRadius = Math.max(5, roundPts(radiusMeters || 30));
  const rInput = byId('hs-radius-input');
  const rSlider = byId('hs-radius');
  const rLabel = byId('hs-radius-label');
  if (rInput) rInput.value = cleanRadius;
  if (rSlider) rSlider.value = Math.min(500, cleanRadius);
  if (rLabel) rLabel.innerText = `${cleanRadius} m`;

  const color = byId('hs-color')?.value || '#10b981';
  if (editingHotspotId && adminHotspotLayers[editingHotspotId]?.circle) {
    adminHotspotLayers[editingHotspotId].circle.setRadius(cleanRadius);
    adminHotspotLayers[editingHotspotId].circle.setStyle({ color, fillColor: color });
  }
}

window.syncRadiusFromSlider = function() {
  const slider = byId('hs-radius');
  if (slider) applyRadiusUI(slider.value);
};

window.syncRadiusFromInput = function() {
  const input = byId('hs-radius-input');
  if (!input) return;
  const val = parseInt(input.value, 10);
  if (Number.isNaN(val) || val < 5) return;
  const rSlider = byId('hs-radius');
  const rLabel = byId('hs-radius-label');
  if (rSlider) rSlider.value = Math.min(500, val);
  if (rLabel) rLabel.innerText = `${val} m`;
  const color = byId('hs-color')?.value || '#10b981';
  if (editingHotspotId && adminHotspotLayers[editingHotspotId]?.circle) {
    adminHotspotLayers[editingHotspotId].circle.setRadius(val);
    adminHotspotLayers[editingHotspotId].circle.setStyle({ color, fillColor: color });
  }
};

window.previewHotspotStyle = function() {
  const val = Math.max(5, parseInt(byId('hs-radius-input')?.value, 10) || 30);
  applyRadiusUI(val);
};

window.handleHotspotMediaFile = async function(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    const isGif = file.type === 'image/gif';
    const isVideo = file.type.startsWith('video/');
    if (isGif || isVideo) {
      tempHotspotMediaDataUrl = await readFileAsDataUrl(file);
    } else {
      tempHotspotMediaDataUrl = await compressImageToDataUrl(file, 850, 0.78);
    }
    const urlInput = byId('hs-media-url');
    if (urlInput) urlInput.value = '';
    renderEditorMediaPreview(tempHotspotMediaDataUrl);
  } catch (_) {}
};

window.handleHotspotMediaUrlInput = function() {
  const typedUrl = (byId('hs-media-url')?.value || '').trim();
  if (typedUrl) {
    tempHotspotMediaDataUrl = '';
    renderEditorMediaPreview(typedUrl);
  } else {
    renderEditorMediaPreview(tempHotspotMediaDataUrl);
  }
};

window.clearHotspotMedia = function() {
  tempHotspotMediaDataUrl = '';
  const urlEl = byId('hs-media-url');
  const fileEl = byId('hs-media-file');
  if (urlEl) urlEl.value = '';
  if (fileEl) fileEl.value = '';
  renderEditorMediaPreview('');
};

window.previewHotspotPosition = function() {
  if (!editingHotspotId) return;
  const lat = parseFloat(byId('hs-lat')?.value);
  const lng = parseFloat(byId('hs-lng')?.value);
  if (Number.isNaN(lat) || Number.isNaN(lng)) return;
  const pair = adminHotspotLayers[editingHotspotId];
  if (pair?.circle) pair.circle.setLatLng([lat, lng]);
  if (pair?.centerHandle) pair.centerHandle.setLatLng([lat, lng]);
};

window.generatePasswordForHotspot = function() {
  const codeEl = byId('hs-code');
  if (codeEl) codeEl.value = randomCode(6);
};

window.saveEditedHotspot = function() {
  if (!editingHotspotId) return;
  const name = (byId('hs-name')?.value || '').trim();
  if (!name) return;

  const visibility = byId('hs-visibility')?.value === 'all' ? 'all' : 'inside_only';
  const kothEnabled = Boolean(byId('hs-koth-enabled')?.checked);
  const kothPointsPerSec = Math.max(1, roundPts(byId('hs-koth-pps')?.value || 1));
  const kothTeamBonusPerMember = Math.max(0, roundPts(byId('hs-koth-bonus')?.value ?? 1));

  const ctfEnabled = Boolean(byId('hs-ctf-enabled')?.checked);
  const ctfCapturePoints = Math.max(0, roundPts(byId('hs-ctf-points')?.value ?? 50));

  const description = (byId('hs-description')?.value || '').trim();
  const typedUrl = (byId('hs-media-url')?.value || '').trim();
  const imageUrl = typedUrl || tempHotspotMediaDataUrl || '';
  const color = byId('hs-color')?.value || '#10b981';
  const order = parseInt(byId('hs-order')?.value, 10) || 1;
  const radius = Math.max(5, parseInt(byId('hs-radius-input')?.value, 10) || 30);
  const lat = parseFloat(byId('hs-lat')?.value);
  const lng = parseFloat(byId('hs-lng')?.value);
  const code = (byId('hs-code')?.value || '').trim().toUpperCase();

  const patch = {
    name, visibility,
    kothEnabled, kothPointsPerSec, kothTeamBonusPerMember,
    ctfEnabled, ctfCapturePoints,
    description, imageUrl, color, order, radius, code
  };
  if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
    patch.lat = lat;
    patch.lng = lng;
  }

  update(ref(db, 'hotspots/' + editingHotspotId), patch)
    .then(() => closeModal('edit-hotspot-modal'))
    .catch(() => {});
};

window.focusHotspotOnMap = function(id) {
  const hs = hotspots.find(item => item.id === id);
  if (!hs || !map) return;
  closeModal('manage-hotspots-modal');
  map.setView([hs.lat, hs.lng], 16, { animate: true });
};

window.deleteHotspot = function(id) {
  remove(ref(db, 'hotspots/' + id));
};

// ================= PANEL UCZESTNIKÓW I DRUŻYN (ADMIN) =================
function formatLastUpdate(lastSeen) {
  if (typeof lastSeen !== 'number' || Number.isNaN(lastSeen)) return 'brak danych';
  const elapsedSec = Math.max(0, Math.round((Date.now() - lastSeen) / 1000));
  const clockText = new Date(lastSeen).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return elapsedSec < 60 ? `${clockText} (${elapsedSec} s temu)` : `${clockText} (${Math.floor(elapsedSec / 60)} min temu)`;
}

function isValidTeamRecord(p) {
  return Boolean(p && p.forceLogout !== true && typeof p.lat === 'number' && typeof p.lng === 'number' && !Number.isNaN(p.lat) && !Number.isNaN(p.lng) && typeof p.lastSeen === 'number');
}

function getAllAvailableSquads(playersMap, validIds) {
  const mapById = new Map();
  Object.keys(latestTeamsDirectory || {}).forEach(sqId => {
    const t = latestTeamsDirectory[sqId];
    if (t && t.name) {
      mapById.set(sqId, {
        id: sqId,
        name: t.name,
        code: t.code || '',
        color: t.color || '#3b82f6'
      });
    }
  });
  validIds.forEach(id => {
    const p = playersMap[id];
    if (p && p.squadId) {
      const existing = mapById.get(p.squadId);
      mapById.set(p.squadId, {
        id: p.squadId,
        name: p.squadName || (existing && existing.name) || `Drużyna ${p.squadId}`,
        code: p.squadCode || (existing && existing.code) || '',
        color: (existing && existing.color) || p.squadColor || '#3b82f6'
      });
    }
  });
  return Array.from(mapById.values());
}

window.createNewTeamByAdmin = function() {
  if (!isAdmin) return;
  const name = (prompt("Nazwa nowej drużyny:", `Drużyna ${Object.keys(latestTeamsDirectory || {}).length + 1}`) || '').trim();
  if (!name) return;
  const code = randomCode(6);
  const color = randomTeamColor();
  const squadId = 'team_' + code;
  set(ref(db, 'teams/' + squadId), { id: squadId, name, code, color, createdAt: Date.now() }).catch(() => {});
};

window.deleteTeamByAdmin = function(squadId) {
  if (!isAdmin || !squadId) return;
  const updates = {};
  updates[`teams/${squadId}`] = null;

  Object.keys(latestPlayersSnapshot || {}).forEach(pId => {
    const p = latestPlayersSnapshot[pId];
    if (p && p.squadId === squadId) {
      updates[`players/${pId}/squadId`] = '';
      updates[`players/${pId}/squadName`] = '';
      updates[`players/${pId}/squadCode`] = '';
      updates[`players/${pId}/squadColor`] = '';
      if (latestVisibleSnapshot && latestVisibleSnapshot[pId]) {
        updates[`visible_players/${pId}/squadId`] = '';
        updates[`visible_players/${pId}/squadName`] = '';
        updates[`visible_players/${pId}/squadCode`] = '';
        updates[`visible_players/${pId}/squadColor`] = '';
      }
    }
  });

  update(ref(db), updates)
    .then(() => {
      if (latestTeamsDirectory[squadId]) delete latestTeamsDirectory[squadId];
      renderAdminTeamsMarkers(latestPlayersSnapshot);
    })
    .catch(() => {});
};

window.kickPlayerFromTeamByAdmin = function(targetPlayerId) {
  if (!isAdmin || !targetPlayerId) return;
  const updates = {};
  updates[`players/${targetPlayerId}/squadId`] = '';
  updates[`players/${targetPlayerId}/squadName`] = '';
  updates[`players/${targetPlayerId}/squadCode`] = '';
  updates[`players/${targetPlayerId}/squadColor`] = '';
  if (latestVisibleSnapshot && latestVisibleSnapshot[targetPlayerId]) {
    updates[`visible_players/${targetPlayerId}/squadId`] = '';
    updates[`visible_players/${targetPlayerId}/squadName`] = '';
    updates[`visible_players/${targetPlayerId}/squadCode`] = '';
    updates[`visible_players/${targetPlayerId}/squadColor`] = '';
  }
  update(ref(db), updates).catch(() => {});
};

window.changeTeamColorByAdmin = function(squadId, nextColor) {
  if (!isAdmin || !squadId || !nextColor) return;
  const updates = {};
  updates[`teams/${squadId}/color`] = nextColor;
  Object.keys(latestPlayersSnapshot || {}).forEach(pId => {
    if (latestPlayersSnapshot[pId]?.squadId === squadId) {
      updates[`players/${pId}/squadColor`] = nextColor;
    }
  });
  update(ref(db), updates).catch(() => {});
};

function assignPlayerToGroup(targetPlayerId, targetGroupKey, squadsList) {
  if (!isAdmin || !targetPlayerId) return;
  if (!targetGroupKey || targetGroupKey === '__solo__') {
    update(ref(db, 'players/' + targetPlayerId), { squadId: '', squadName: '', squadCode: '', squadColor: '' }).catch(() => {});
    return;
  }
  const found = squadsList.find(s => s.id === targetGroupKey);
  const squadName = found ? found.name : `Drużyna ${targetGroupKey}`;
  const squadCode = found ? (found.code || '') : '';
  const squadColor = found ? (found.color || '#3b82f6') : '#3b82f6';
  update(ref(db, 'players/' + targetPlayerId), {
    squadId: targetGroupKey,
    squadName,
    squadCode,
    squadColor
  }).catch(() => {});
}

function renderAdminTeamsMarkers(playersMap) {
  if (!map || !isAdmin) return;
  const players = playersMap || {};
  const validIds = Object.keys(players).filter(id => isValidTeamRecord(players[id]));
  const allSquads = getAllAvailableSquads(players, validIds);

  const sideCountEl = byId('side-teams-count');
  if (sideCountEl) sideCountEl.textContent = `${validIds.length} | ${allSquads.length}`;

  Object.keys(adminPlayerMarkers).forEach(id => {
    if (!validIds.includes(id)) {
      map.removeLayer(adminPlayerMarkers[id]);
      delete adminPlayerMarkers[id];
    }
  });

  validIds.forEach(id => {
    const p = players[id];
    const pName = (p.name && String(p.name).trim()) ? String(p.name).trim() : 'Gracz bez nazwy';
    const squadColor = (p.squadId && latestTeamsDirectory[p.squadId]?.color) || p.squadColor || '#ffffff';
    const squadLine = p.squadName ? `<br>Drużyna: <b style="color:${escapeHtml(squadColor)}">${escapeHtml(p.squadName)}</b>` : '<br>Drużyna: <i>Solo</i>';
    const lastUpdateText = formatLastUpdate(p.lastSeen);
    const icon = createTeamIcon(p.avatarUrl, pName, squadColor);
    const popupHtml = `<div><b>${escapeHtml(pName)}</b>${squadLine}<br>Aktualizacja: <b>${lastUpdateText}</b><br>Dokładność: ${typeof p.accuracy === 'number' ? `±${p.accuracy} m` : 'b/d'}</div>`;

    if (adminPlayerMarkers[id]) {
      adminPlayerMarkers[id].setLatLng([p.lat, p.lng]).setIcon(icon).setPopupContent(popupHtml);
    } else {
      adminPlayerMarkers[id] = L.marker([p.lat, p.lng], { icon })
        .addTo(map)
        .bindTooltip(`${pName} (${lastUpdateText})`, { direction: 'top', offset: [0, -18] })
        .bindPopup(popupHtml);
    }
  });

  const statsEl = byId('admin-stats');
  if (statsEl && !awaitingHotspotMapClick) {
    const modeLabel = visibilityMode === 'all' ? 'Wszyscy' : visibilityMode === 'hidden' ? 'Ukryci' : 'Drużyna';
    statsEl.innerText = `Gracze: ${validIds.length} • Drużyny: ${allSquads.length} • Tryb: ${modeLabel}`;
  }

  renderSideParticipantsList(validIds, players, allSquads);
}

function attachPointerDropFallback(handleEl, rowEl, playerIdToMove, squadsList) {
  let pointerDragging = false;
  let hoverZone = null;

  const findZoneUnderPoint = (x, y) => {
    const zones = Array.from(document.querySelectorAll('.team-dropzone-card'));
    return zones.find(z => {
      const r = z.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    }) || null;
  };

  handleEl.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    pointerDragging = true;
    draggedPlayerId = playerIdToMove;
    rowEl.classList.add('dragging');
    try { handleEl.setPointerCapture(e.pointerId); } catch (_) {}
  });

  handleEl.addEventListener('pointermove', (e) => {
    if (!pointerDragging) return;
    const zone = findZoneUnderPoint(e.clientX, e.clientY);
    if (hoverZone && hoverZone !== zone) {
      hoverZone.classList.remove('drag-over');
    }
    hoverZone = zone;
    if (hoverZone) hoverZone.classList.add('drag-over');
  });

  const finishPointerDrag = () => {
    if (!pointerDragging) return;
    pointerDragging = false;
    rowEl.classList.remove('dragging');
    const zone = hoverZone;
    document.querySelectorAll('.team-dropzone-card.drag-over').forEach(el => el.classList.remove('drag-over'));
    if (zone && zone.dataset.groupKey && draggedPlayerId) {
      assignPlayerToGroup(draggedPlayerId, zone.dataset.groupKey, squadsList);
    }
    hoverZone = null;
    draggedPlayerId = null;
  };

  handleEl.addEventListener('pointerup', finishPointerDrag);
  handleEl.addEventListener('pointercancel', finishPointerDrag);
}

function renderSideParticipantsList(validIds, players, allSquads) {
  const listEl = byId('side-participants-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  if (validIds.length === 0 && allSquads.length === 0) {
    listEl.innerHTML = '<div class="empty-team-drop-hint">Brak uczestników.</div>';
    return;
  }

  const dropTargets = [
    ...allSquads.map(sq => ({ key: sq.id, title: sq.name, code: sq.code, color: sq.color || '#3b82f6', isTeam: true, members: [] })),
    { key: '__solo__', title: 'Solo', code: '', color: '#64748b', isTeam: false, members: [] }
  ];

  const targetByKey = new Map(dropTargets.map(item => [item.key, item]));

  validIds.forEach(id => {
    const p = players[id];
    const key = p.squadId || '__solo__';
    if (!targetByKey.has(key)) {
      const extra = {
        key,
        title: p.squadName || `Drużyna ${key}`,
        code: p.squadCode || '',
        color: p.squadColor || '#3b82f6',
        isTeam: true,
        members: []
      };
      dropTargets.unshift(extra);
      targetByKey.set(key, extra);
    }
    targetByKey.get(key).members.push({ id, p });
  });

  dropTargets.forEach(group => {
    if (group.key === '__solo__' && group.members.length === 0 && dropTargets.length > 1) return;

    const zoneCard = document.createElement('div');
    zoneCard.className = 'team-dropzone-card';
    zoneCard.dataset.groupKey = group.key;
    zoneCard.style.borderLeftColor = group.color;

    const codeBadge = group.code ? `<span class="team-code-chip">${escapeHtml(group.code)}</span>` : '';
    const colorControlHtml = group.isTeam
      ? `<input type="color" class="team-color-picker" value="${escapeHtml(group.color)}" onchange="changeTeamColorByAdmin('${group.key}', this.value)" />`
      : '';
    const deleteTeamBtnHtml = group.isTeam
      ? `<button type="button" class="btn-delete-team-x" title="Usuń drużynę" onclick="deleteTeamByAdmin('${group.key}')">✕</button>`
      : '';

    const header = document.createElement('div');
    header.className = 'team-group-header';
    header.innerHTML = `
      <div class="team-group-title-wrap">
        <span class="team-color-dot" style="background:${escapeHtml(group.color)};"></span>
        <span class="team-group-title">${escapeHtml(group.title)}</span>
        ${codeBadge}
      </div>
      <div class="team-header-right">
        ${colorControlHtml}
        <span class="team-group-count">${group.members.length} os.</span>
        ${deleteTeamBtnHtml}
      </div>
    `;
    zoneCard.appendChild(header);

    zoneCard.addEventListener('dragover', (e) => {
      e.preventDefault();
      zoneCard.classList.add('drag-over');
    });
    zoneCard.addEventListener('dragleave', () => {
      zoneCard.classList.remove('drag-over');
    });
    zoneCard.addEventListener('drop', (e) => {
      e.preventDefault();
      zoneCard.classList.remove('drag-over');
      const droppedId = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || draggedPlayerId;
      if (droppedId) {
        assignPlayerToGroup(droppedId, group.key, allSquads);
      }
      draggedPlayerId = null;
    });

    if (group.members.length === 0) {
      const emptyNote = document.createElement('div');
      emptyNote.className = 'empty-team-drop-hint';
      emptyNote.textContent = 'Przeciągnij gracza tutaj.';
      zoneCard.appendChild(emptyNote);
    }

    group.members.forEach(({ id, p }) => {
      const pName = (p.name && String(p.name).trim()) ? String(p.name).trim() : 'Gracz bez nazwy';
      const lastUpdateText = formatLastUpdate(p.lastSeen);
      const isFresh = Math.max(0, Math.round((Date.now() - p.lastSeen) / 1000)) <= 60;
      const kickFromTeamBtn = group.isTeam
        ? `<button type="button" class="btn-secondary btn-xs" onclick="kickPlayerFromTeamByAdmin('${id}')">Wyrzuć z druż.</button>`
        : '';

      const row = document.createElement('div');
      row.className = 'participant-drag-card';
      row.draggable = true;

      row.addEventListener('dragstart', (e) => {
        draggedPlayerId = id;
        row.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', id);
        }
      });
      row.addEventListener('dragend', () => {
        row.classList.remove('dragging');
        document.querySelectorAll('.team-dropzone-card.drag-over').forEach(el => el.classList.remove('drag-over'));
        draggedPlayerId = null;
      });

      row.innerHTML = `
        <div class="participant-main-info">
          <span class="participant-drag-handle">⋮⋮</span>
          <img src="${p.avatarUrl || DEFAULT_AVATARS[0].src}" alt="Ikona" style="width:28px; height:28px; border-radius:50%; object-fit:cover; border:2px solid ${escapeHtml(group.color)}; flex-shrink:0;" />
          <div class="participant-meta-col">
            <div class="participant-name-line">${escapeHtml(pName)}</div>
            <div class="participant-status-line" style="color:${isFresh ? '#6ee7b7' : '#fcd34d'};">${isFresh ? 'Online' : 'Brak GPS'} • ${lastUpdateText}</div>
          </div>
        </div>
        <div class="participant-actions-group">
          ${kickFromTeamBtn}
          <button type="button" class="btn-secondary btn-xs" onclick="focusTeamOnMap('${id}')">Mapa</button>
          <button type="button" class="btn-danger btn-xs" onclick="logoutTeamByAdmin('${id}')">Wyloguj</button>
        </div>
      `;

      const handleEl = row.querySelector('.participant-drag-handle');
      if (handleEl) {
        attachPointerDropFallback(handleEl, row, id, allSquads);
      }

      zoneCard.appendChild(row);
    });

    listEl.appendChild(zoneCard);
  });
}

window.logoutTeamByAdmin = function(id) {
  update(ref(db, 'players/' + id), { forceLogout: true })
    .then(() => setTimeout(() => remove(ref(db, 'players/' + id)), 1500))
    .catch(() => {});
  remove(ref(db, 'visible_players/' + id)).catch(() => {});
};

window.focusTeamOnMap = function(id) {
  const p = latestPlayersSnapshot[id];
  if (!p || !map) return;
  map.setView([p.lat, p.lng], 17, { animate: true });
};

function listenToAllPlayers() {
  onValue(ref(db, 'players'), (snapshot) => {
    latestPlayersSnapshot = snapshot.val() || {};
    renderAdminTeamsMarkers(latestPlayersSnapshot);
    if (visibilityMode === 'all' || visibilityMode === 'team') {
      const publicPayload = {};
      Object.keys(latestPlayersSnapshot).forEach(id => {
        if (isValidTeamRecord(latestPlayersSnapshot[id])) publicPayload[id] = latestPlayersSnapshot[id];
      });
      set(ref(db, 'visible_players'), publicPayload).catch(() => {});
    }
  }, () => {});

  setInterval(() => {
    if (isAdmin) renderAdminTeamsMarkers(latestPlayersSnapshot);
  }, 5000);
}

window.clearPlayers = function() {
  const updates = {};
  Object.keys(latestPlayersSnapshot).forEach(id => {
    updates[`players/${id}/forceLogout`] = true;
  });
  update(ref(db), updates).catch(() => {});
  setTimeout(() => {
    remove(ref(db, 'players')).catch(() => {});
    remove(ref(db, 'visible_players')).catch(() => {});
  }, 1500);
};

// ================= OBLICZENIA GEOGRAFICZNE I MODALE =================
function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const φ1 = lat1 * Math.PI / 180, φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180, Δλ = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

window.closeModal = function(id) {
  const el = byId(id);
  if (!el) return;
  el.classList.add('hidden');
  el.style.display = 'none';
  if (id === 'edit-hotspot-modal') {
    editingHotspotId = null;
    tempHotspotMediaDataUrl = '';
    const previewContainer = byId('hs-media-preview-container');
    if (previewContainer) previewContainer.innerHTML = '';
  }
};

window.enterGame = enterGame;
window.openAdminLogin = openAdminLogin;
window.verifyAdmin = verifyAdmin;

// ================= INICJALIZACJA ZDARZEŃ DOM =================
document.addEventListener('DOMContentLoaded', () => {
  renderAvatarPicker();
  updatePermissionsUI();
  updateHotspotControlsState();

  const enterBtn = byId('enter-game-btn');
  const adminBtn = byId('secret-admin-btn', 'adminToggleBtn');
  const verifyBtn = byId('verify-admin-btn');
  const passInput = byId('admin-pass-input');
  const nameInput = byId('player-name-input', 'playerNickInput');

  if (enterBtn) enterBtn.addEventListener('click', enterGame);
  if (adminBtn) adminBtn.addEventListener('click', openAdminLogin);
  if (verifyBtn) verifyBtn.addEventListener('click', verifyAdmin);
  if (passInput) {
    passInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        verifyAdmin();
      }
    });
  }
  if (nameInput) {
    nameInput.value = localStorage.getItem('azymut_player_name') || '';
    nameInput.addEventListener('input', () => setJoinError(''));
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        enterGame();
      }
    });
  }

  const joinForm = byId('joinForm');
  if (joinForm) {
    joinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      enterGame();
    });
  }

  const toggleDockBtn = byId('toggleDockBtn');
  if (toggleDockBtn) {
    toggleDockBtn.addEventListener('click', () => applyDockState(!isDockCollapsed));
  }

  const centerMeBtn = byId('centerMeBtn');
  if (centerMeBtn) {
    centerMeBtn.addEventListener('click', centerMapOnceOnCurrentLocation);
  }

  const hotspotCard = byId('hotspotCard');
  if (hotspotCard) {
    hotspotCard.addEventListener('click', () => {
      if (!currentInsideHotspot) {
        showStatusFlashToast('Wejdź w promień wybranego Hot Spotu na mapie.');
        return;
      }
      if (byId('hotspot-details-modal')) {
        openHotspotDetailsModal();
      } else if (!claimedSpotIds.includes(currentInsideHotspot.id) && currentInsideHotspot.points > 0) {
        claimedSpotIds.push(currentInsideHotspot.id);
        saveTeamSession();
        awardPointsToPlayer(currentInsideHotspot.points, currentInsideHotspot.name);
        showStatusFlashToast(`Zdobyto Hot Spot „${currentInsideHotspot.name}” (+${currentInsideHotspot.points} pkt)!`);
      } else {
        showStatusFlashToast(`Hot Spot „${currentInsideHotspot.name}” został już przez Ciebie przejęty.`);
      }
    });
  }

  const openAccountBtn = byId('openAccountBtn');
  if (openAccountBtn) openAccountBtn.addEventListener('click', window.openTeamAccountModal);

  const openCodeModalBtn = byId('openCodeModalBtn');
  if (openCodeModalBtn) openCodeModalBtn.addEventListener('click', window.openCodeModal);

  const openRankingBtn = byId('openRankingBtn');
  if (openRankingBtn) openRankingBtn.addEventListener('click', window.openLeaderboardModal);

  const menuBtn = byId('menuBtn');
  if (menuBtn) {
    menuBtn.addEventListener('click', () => {
      cleanupPlayerSessionToLoginScreen();
    });
  }

  const closeNoticeBtn = byId('closeNoticeBtn');
  if (closeNoticeBtn) closeNoticeBtn.addEventListener('click', window.dismissAnnouncementBanner);

  const teamForm = byId('teamForm');
  if (teamForm) {
    teamForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = (byId('teamInput')?.value || '').trim();
      if (!val) return;
      if (currentSquadId) window.leaveCurrentTeam();
      window.createTeamWithCode(val);
      byId('teamInput').value = '';
    });
  }

  const redeemCodeForm = byId('redeemCodeForm');
  if (redeemCodeForm) {
    redeemCodeForm.addEventListener('submit', (e) => {
      e.preventDefault();
      window.checkManualCode();
    });
  }

  const radiusRange = byId('spotRadiusRange');
  const radiusValue = byId('spotRadiusValue');
  if (radiusRange && radiusValue) {
    radiusRange.addEventListener('input', () => {
      radiusValue.textContent = `${radiusRange.value} m`;
    });
  }

  const addSpotForm = byId('addSpotForm');
  if (addSpotForm) {
    addSpotForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!map) return;

      const center = map.getCenter();
      const name = (byId('spotNameInput')?.value || '').trim();
      const code = (byId('spotCodeInput')?.value || '').trim().toUpperCase();
      const points = Number(byId('spotPointsInput')?.value) || 250;
      const radius = Number(radiusRange?.value) || 45;
      const nextOrder = hotspots.length + 1;

      const newHotspot = {
        order: nextOrder,
        name: name || `Punkt #${nextOrder}`,
        visibility: 'all',
        kothEnabled: false,
        kothPointsPerSec: 1,
        kothTeamBonusPerMember: 1,
        ctfEnabled: false,
        ctfCapturePoints: 50,
        ctfOwnerType: '',
        ctfOwnerId: '',
        ctfOwnerName: '',
        ctfOwnerColor: '',
        points,
        description: '',
        imageUrl: '',
        color: HOTSPOT_PALETTE[(nextOrder - 1) % HOTSPOT_PALETTE.length],
        radius,
        code: code || randomCode(6),
        lat: center.lat,
        lng: center.lng
      };

      push(ref(db, 'hotspots'), newHotspot)
        .then(() => {
          e.target.reset();
          if (radiusValue) radiusValue.textContent = '45 m';
          closeModal('adminModal');
          showStatusFlashToast(`Dodano Hot Spot „${newHotspot.name}” na mapie.`);
        })
        .catch(() => {});
    });
  }

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        backdrop.classList.add('hidden');
        backdrop.style.display = 'none';
      }
    });
  });

  if (window.AzymutItems) {
    window.AzymutItems.init({
      onSpawned: (item) => {
        closeModal('adminModal');
        showStatusFlashToast(`Zespawnowano przedmiot: ${item.name}`);
      }
    });
  }

  try {
    const rawSession = localStorage.getItem(SESSION_STORAGE_KEY);
    if (rawSession) {
      const parsed = JSON.parse(rawSession);
      if (parsed && parsed.loggedIn && parsed.playerName) {
        if (parsed.playerId) {
          playerId = parsed.playerId;
          localStorage.setItem('podchody_player_id', playerId);
          localStorage.setItem('azymut_player_id', playerId);
        }
        if (parsed.currentSquadId) {
          currentSquadId = parsed.currentSquadId;
          currentSquadName = parsed.currentSquadName || '';
          currentSquadCode = parsed.currentSquadCode || '';
          currentSquadColor = parsed.currentSquadColor || '#3b82f6';
          localStorage.setItem('azymut9_squad_id', currentSquadId);
          localStorage.setItem('azymut9_squad_name', currentSquadName);
          localStorage.setItem('azymut9_squad_code', currentSquadCode);
          localStorage.setItem('azymut9_squad_color', currentSquadColor);
        }
        if (parsed.playerEnteredAt) playerEnteredAt = Number(parsed.playerEnteredAt) || Date.now();
        if (parsed.teamAvatar) teamAvatar = parsed.teamAvatar;
        if (parsed.selectedAvatarLabel) selectedAvatarLabel = parsed.selectedAvatarLabel;
        if (typeof parsed.isCustomUploadedAvatar === 'boolean') isCustomUploadedAvatar = parsed.isCustomUploadedAvatar;
        geoGranted = true;
        activatePlayerSession(parsed.playerName);
      }
    }
  } catch (_) {}
});
