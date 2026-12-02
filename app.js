import { ref, set, push, onValue, remove, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, firebaseConfig, ADMIN_PASSWORD, DEFAULT_VISIBILITY_MODE } from "./firebase-config.js";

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

const SESSION_STORAGE_KEY = 'azymut9_team_session_v4';

let map, userMarker, userAccuracyCircle;
let isAdmin = false;
let playerId = localStorage.getItem('podchody_player_id') || 'gracz_' + Math.random().toString(36).substr(2, 9);
localStorage.setItem('podchody_player_id', playerId);

let currentSquadId = localStorage.getItem('azymut9_squad_id') || '';
let currentSquadName = localStorage.getItem('azymut9_squad_name') || '';
let currentSquadCode = localStorage.getItem('azymut9_squad_code') || '';
let currentSquadColor = localStorage.getItem('azymut9_squad_color') || '#3b82f6';

let playerName = '';
let playerEnteredAt = 0;
let teamAvatar = DEFAULT_AVATARS[0].src;
let selectedAvatarLabel = DEFAULT_AVATARS[0].name;
let isCustomUploadedAvatar = false;

let geoGranted = false;

let hotspots = [];
let playerHotspotCircles = {};
let playerHotspotLabels = {};
let selectedHotspotIdsForDelete = new Set();

let currentLat = null, currentLng = null, currentAccuracy = null;
let gpsWatchId = null;
let backgroundKeepAliveTimer = null;
let wakeLockSentinel = null;
let kothTickTimer = null;
let lastKothTickAt = Date.now();
let gpsStatusText = 'Oczekiwanie na lokalizację';
let gpsStatusType = 'normal';

let visibilityMode = DEFAULT_VISIBILITY_MODE;
let adminHotspotLayers = {};
let adminPlayerMarkers = {};
let playerPeerMarkers = {};
let latestPlayersSnapshot = {};
let latestVisibleSnapshot = {};
let latestTeamsDirectory = {};
let latestScoresSnapshot = {};
let editingHotspotId = null;
let tempHotspotImageDataUrl = '';
let awaitingHotspotMapClick = false;
let draggedPlayerId = null;

let insideHotspotIds = new Set();
let currentInsideHotspot = null;

let lastSeenAnnouncementId = '';
let currentAnnouncement = null;

function randomCode(length) {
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

function formatPts(val) {
  const num = Number(val) || 0;
  return Number.isInteger(num) ? `${num} pkt` : `${num.toFixed(1)} pkt`;
}

function createCenteredHotspotLabelIcon(labelText, color, clickable = false, isKoth = false) {
  const kothSuffix = isKoth ? ' 👑' : '';
  return L.divIcon({
    className: '',
    html: `<div class="hotspot-center-label-wrap"><div class="hotspot-name-label" style="background:${escapeHtml(color)}; cursor:${clickable ? 'pointer' : 'default'};">${escapeHtml(labelText + kothSuffix)}</div></div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });
}

function saveTeamSession() {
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

function updatePermissionsUI() {
  const geoPill = document.getElementById('perm-geo-status');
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

function renderAvatarPicker() {
  const presetsWrap = document.getElementById('login-avatar-presets');
  const previewEl = document.getElementById('login-avatar-preview');
  const captionEl = document.getElementById('selected-avatar-caption');
  const uploadBtn = document.querySelector('.avatar-upload-label');

  if (previewEl) previewEl.src = teamAvatar;
  if (captionEl) captionEl.textContent = selectedAvatarLabel;
  if (uploadBtn) uploadBtn.classList.toggle('custom-active', isCustomUploadedAvatar);
  if (!presetsWrap) return;

  presetsWrap.innerHTML = '';
  DEFAULT_AVATARS.forEach((item) => {
    const isActive = !isCustomUploadedAvatar && teamAvatar === item.src;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'avatar-preset-btn' + (isActive ? ' active' : '');
    btn.title = item.name;
    btn.innerHTML = `<img src="${item.src}" alt="${escapeHtml(item.name)}" />`;
    btn.onclick = () => {
      teamAvatar = item.src;
      selectedAvatarLabel = item.name;
      isCustomUploadedAvatar = false;
      renderAvatarPicker();
    };
    presetsWrap.appendChild(btn);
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

window.handleTeamAvatarUpload = async function(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    teamAvatar = await compressImageToDataUrl(file, 220, 0.8);
    selectedAvatarLabel = "Własny obraz";
    isCustomUploadedAvatar = true;
    renderAvatarPicker();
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
  const ringColor = currentSquadId ? currentSquadColor : '#ffffff';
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
        radius: accuracy, color: '#38bdf8', weight: 1.5, fillColor: '#38bdf8', fillOpacity: 0.14
      }).addTo(map);
    } else {
      userAccuracyCircle.setLatLng([lat, lng]).setRadius(accuracy);
    }
  }
}

function centerMapOnceOnCurrentLocation() {
  if (!map) initMap();
  if (currentLat !== null && currentLng !== null) {
    updateUserMapMarker(currentLat, currentLng, currentAccuracy);
    map.setView([currentLat, currentLng], 17, { animate: true });
    if (playerName) syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
    return;
  }
  if (!navigator.geolocation) {
    setGpsStatus('Brak GPS', 'error');
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      geoGranted = true;
      currentLat = pos.coords.latitude;
      currentLng = pos.coords.longitude;
      currentAccuracy = pos.coords.accuracy;
      setGpsStatus('Lokalizacja pobrana', 'ok');
      updateUserMapMarker(currentLat, currentLng, currentAccuracy);
      map.setView([currentLat, currentLng], 17, { animate: true });
      if (playerName) syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
      updatePlayerHUD();
      evaluateHotspotZones();
    },
    () => setGpsStatus('Błąd GPS', 'error'),
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

window.handleLocateButtonClick = function() {
  centerMapOnceOnCurrentLocation();
};

function setGpsStatus(text, type = 'normal') {
  gpsStatusText = text;
  gpsStatusType = type;
  const el = document.getElementById('gps-status');
  if (el) {
    el.innerText = `Status GPS: ${text}`;
    el.className = 'gps-status-bar' + (type === 'error' ? ' error' : type === 'ok' ? ' ok' : '');
  }
}

function hasValidFirebaseConfig() {
  return Boolean(firebaseConfig && firebaseConfig.databaseURL && !firebaseConfig.databaseURL.includes('TWOJ_PROJEKT'));
}

function initMap() {
  if (map || typeof L === 'undefined') return;
  map = L.map('map', { zoomControl: false }).setView([50.0619, 19.9368], 14);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri', maxZoom: 19
  }).addTo(map);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19
  }).addTo(map);
  cancelAwaitingHotspotMapClick();
}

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
        kothPointsPerSec: Math.max(0.1, Number(raw.kothPointsPerSec) || 1),
        kothTeamBonusPerMember: Math.max(0, Number(raw.kothTeamBonusPerMember) || 0.5),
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

  const hsCountEl = document.getElementById('hs-count');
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
  renderLeaderboards();
}, () => {});

function getMyPointsValue() {
  const rec = latestScoresSnapshot[playerId];
  return rec ? (Number(rec.points) || 0) : 0;
}

function refreshMyScoreBadge() {
  const badge = document.getElementById('hud-points-badge');
  if (badge) badge.textContent = formatPts(getMyPointsValue());
}

// KOTH: KAŻDY W STREFIE ZDOBYWA PUNKTY, A DRUŻYNY MAJĄ MNOŻNIK ZA LICZBĘ OSÓB Z TEJ SAMEJ DRUŻYNY W STREFIE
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

      // Jeśli gracz jest w drużynie, liczymy ilu graczy z TEJ SAMEJ drużyny stoi w tym Hot Spocie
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
        multiplier = 1 + extraTeammates * hs.kothTeamBonusPerMember;
      }

      earnedThisTick += elapsedSec * hs.kothPointsPerSec * multiplier;
    });

    if (earnedThisTick > 0) {
      const nextPoints = Number((getMyPointsValue() + earnedThisTick).toFixed(2));
      set(ref(db, 'scores/' + playerId), {
        playerId,
        name: playerName,
        squadId: currentSquadId || '',
        squadName: currentSquadName || 'Solo',
        squadColor: currentSquadId ? currentSquadColor : '#94a3b8',
        points: nextPoints,
        lastZone: activeKothName,
        updatedAt: now
      }).catch(() => {});
    }
  }, 1000);
}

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
  const el = document.getElementById(targetElId);
  if (!el) return;

  const entries = Object.values(latestScoresSnapshot || {}).filter(x => x && x.name);
  if (entries.length === 0) {
    el.innerHTML = '<div style="font-size:0.78rem; color:#94a3b8;">Brak punktów w rankingu KOTH.</div>';
    return;
  }

  const teamTotals = new Map();
  entries.forEach(item => {
    const tKey = item.squadId ? `team:${item.squadId}` : `solo:${item.playerId}`;
    const tName = item.squadId ? (item.squadName || 'Drużyna') : `${item.name} (Solo)`;
    const tColor = (item.squadId && latestTeamsDirectory[item.squadId]?.color) || item.squadColor || '#94a3b8';
    const prev = teamTotals.get(tKey) || { name: tName, color: tColor, points: 0 };
    prev.points += Number(item.points) || 0;
    teamTotals.set(tKey, prev);
  });

  const sortedTeams = Array.from(teamTotals.values()).sort((a, b) => b.points - a.points);
  const sortedPlayers = [...entries].sort((a, b) => (Number(b.points) || 0) - (Number(a.points) || 0));

  let html = '<div class="lb-section-title">Drużyny / Solo</div>';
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

  html += '<div class="lb-section-title">Gracze</div>';
  sortedPlayers.forEach((p, idx) => {
    html += `
      <div class="lb-row ${rankMedalClass(idx)}">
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
}

window.openLeaderboardModal = function() {
  renderLeaderboards();
  document.getElementById('player-leaderboard-modal').style.display = 'flex';
};

window.resetScoresByAdmin = function() {
  if (!isAdmin) return;
  remove(ref(db, 'scores')).catch(() => {});
};

function applyAnnouncementToPlayerUI(ann) {
  const banner = document.getElementById('announcement-banner');
  const textEl = document.getElementById('announcement-text');
  if (!banner || !textEl) return;

  if (!ann || !ann.text || isAdmin || !playerName) {
    banner.style.display = 'none';
    textEl.textContent = '';
    return;
  }

  const sentAt = Number(ann.sentAt) || 0;
  if (playerEnteredAt && sentAt && sentAt < playerEnteredAt) {
    banner.style.display = 'none';
    return;
  }

  textEl.textContent = ann.text;
  banner.style.display = 'flex';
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
  document.getElementById('announcement-banner').style.display = 'none';
};

window.sendAnnouncementToAll = function() {
  if (!isAdmin) return;
  const input = document.getElementById('admin-announcement-input');
  const text = (input ? input.value : '').trim();
  if (!text) return;
  const id = 'ann_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  set(ref(db, 'announcement'), { id, text, sentAt: Date.now() })
    .then(() => { input.value = ''; })
    .catch(() => {});
};

window.clearAnnouncement = function() {
  if (!isAdmin) return;
  remove(ref(db, 'announcement')).catch(() => {});
};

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
  }
  if (isAdmin) {
    renderAdminTeamsMarkers(latestPlayersSnapshot);
  }
  renderLeaderboards();
}, () => {});

function activatePlayerSession(nameToUse) {
  playerName = nameToUse;
  if (!playerEnteredAt) playerEnteredAt = Date.now();
  saveTeamSession();

  document.getElementById('start-screen').style.display = 'none';
  document.getElementById('secret-admin-btn').style.display = 'none';
  document.getElementById('player-hud').style.display = 'block';

  const hudAvatar = document.getElementById('hud-team-avatar');
  if (hudAvatar) hudAvatar.src = teamAvatar;

  refreshMyScoreBadge();
  applyAnnouncementToPlayerUI(currentAnnouncement);

  initMap();
  updatePlayerHUD();
  startTrackingGPS();
  startBackgroundKeepAlive();
  startKothScoringLoop();
  listenToPeersForPlayer();
}

function enterGame() {
  const inputName = document.getElementById('player-name-input').value.trim();
  if (!inputName || !geoGranted) return;
  playerEnteredAt = Date.now();
  activatePlayerSession(inputName);
}

window.openTeamAccountModal = function() {
  const inp = document.getElementById('edit-team-nick-input');
  const joinInput = document.getElementById('join-team-code-input');
  const createInput = document.getElementById('create-team-name-input');
  if (inp) inp.value = playerName;
  if (joinInput) joinInput.value = '';
  if (createInput) createInput.value = '';
  refreshTeamMembershipUI();
  document.getElementById('team-account-modal').style.display = 'flex';
};

function refreshTeamMembershipUI() {
  const infoEl = document.getElementById('my-team-membership-info');
  const codeEl = document.getElementById('my-team-code-display');
  const copyBtn = document.getElementById('copy-team-code-btn');
  const leaveBtn = document.getElementById('leave-team-btn');
  const hudTeamBadge = document.getElementById('hud-team-badge');

  const hasSquad = Boolean(currentSquadId);
  const label = hasSquad ? (currentSquadName || 'Drużyna') : 'Solo';

  if (infoEl) {
    infoEl.textContent = hasSquad ? `Drużyna: ${label}` : 'Drużyna: brak (gra solo)';
    infoEl.style.color = hasSquad ? '#f8fafc' : '#bfdbfe';
  }
  if (codeEl) {
    codeEl.textContent = hasSquad && currentSquadCode ? currentSquadCode : '------';
  }
  if (copyBtn) {
    copyBtn.style.display = (hasSquad && currentSquadCode) ? 'inline-flex' : 'none';
  }
  if (leaveBtn) {
    leaveBtn.style.display = hasSquad ? 'block' : 'none';
  }
  if (hudTeamBadge) {
    hudTeamBadge.textContent = (hasSquad && currentSquadCode) ? `${label} [${currentSquadCode}]` : label;
    hudTeamBadge.style.background = hasSquad ? `${currentSquadColor}33` : 'rgba(59, 130, 246, 0.2)';
    hudTeamBadge.style.borderColor = hasSquad ? currentSquadColor : 'rgba(96, 165, 250, 0.55)';
  }
}

window.copyActiveTeamCode = function() {
  if (!currentSquadCode) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(currentSquadCode).catch(() => {});
  }
};

window.createTeamWithCode = function() {
  const rawName = (document.getElementById('create-team-name-input').value || '').trim();
  const teamName = rawName || `Drużyna ${playerName || 'Gracza'}`;
  const code = randomCode(6);
  const color = randomTeamColor();
  const squadId = 'team_' + code;

  currentSquadId = squadId;
  currentSquadName = teamName;
  currentSquadCode = code;
  currentSquadColor = color;
  localStorage.setItem('azymut9_squad_id', currentSquadId);
  localStorage.setItem('azymut9_squad_name', currentSquadName);
  localStorage.setItem('azymut9_squad_code', currentSquadCode);
  localStorage.setItem('azymut9_squad_color', currentSquadColor);
  saveTeamSession();

  const updates = {};
  updates[`teams/${squadId}`] = { id: squadId, name: teamName, code, color, createdAt: Date.now() };
  updates[`players/${playerId}/squadId`] = squadId;
  updates[`players/${playerId}/squadName`] = teamName;
  updates[`players/${playerId}/squadCode`] = code;
  updates[`players/${playerId}/squadColor`] = color;

  update(ref(db), updates)
    .then(() => {
      refreshTeamMembershipUI();
      if (currentLat !== null && currentLng !== null) updateUserMapMarker(currentLat, currentLng, currentAccuracy);
      renderPlayerPeerMarkers();
    })
    .catch(() => {});
};

window.joinTeamByTeamCode = function() {
  const enteredCode = (document.getElementById('join-team-code-input').value || '').trim().toUpperCase();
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

  update(ref(db, 'players/' + playerId), {
    squadId: currentSquadId,
    squadName: currentSquadName,
    squadCode: currentSquadCode,
    squadColor: currentSquadColor
  })
    .then(() => {
      refreshTeamMembershipUI();
      if (currentLat !== null && currentLng !== null) updateUserMapMarker(currentLat, currentLng, currentAccuracy);
      renderPlayerPeerMarkers();
    })
    .catch(() => {});
};

window.leaveCurrentTeam = function() {
  if (!currentSquadId) return;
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
};

window.saveTeamNickname = function() {
  const inp = document.getElementById('edit-team-nick-input');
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
};

window.selfLogoutTeam = function() {
  closeModal('team-account-modal');
  cleanupPlayerSessionToLoginScreen();
};

function cleanupPlayerSessionToLoginScreen() {
  playerName = '';
  playerEnteredAt = 0;
  clearTeamSession();
  stopBackgroundKeepAlive();
  if (kothTickTimer) {
    clearInterval(kothTickTimer);
    kothTickTimer = null;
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

  document.getElementById('player-hud').style.display = 'none';
  document.getElementById('hotspot-toast').style.display = 'none';
  document.getElementById('announcement-banner').style.display = 'none';
  document.getElementById('start-screen').style.display = 'flex';
  document.getElementById('secret-admin-btn').style.display = 'inline-flex';
  updatePermissionsUI();
}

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
    .then(() => setGpsStatus('Lokalizacja zsynchronizowana', 'ok'))
    .catch(() => setGpsStatus('Błąd synchronizacji', 'error'));
}

onValue(ref(db, 'visibilityMode'), (snap) => {
  const val = snap.val();
  visibilityMode = (val === 'all' || val === 'team' || val === 'hidden') ? val : DEFAULT_VISIBILITY_MODE;
  const selectEl = document.getElementById('visibility-mode-select');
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
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 }
  );
}

function clearPlayerHotspotLayers() {
  if (!map) return;
  Object.values(playerHotspotCircles).forEach(c => map.removeLayer(c));
  Object.values(playerHotspotLabels).forEach(m => map.removeLayer(m));
  playerHotspotCircles = {};
  playerHotspotLabels = {};
}

function ensurePlayerCircleVisible(hs) {
  if (!map || !hs) return;
  const col = hs.color || '#10b981';
  const hsName = hs.name || `Punkt #${hs.order}`;

  if (!playerHotspotCircles[hs.id]) {
    playerHotspotCircles[hs.id] = L.circle([hs.lat, hs.lng], {
      radius: hs.radius, color: col, weight: 3, fillColor: col, fillOpacity: 0.24
    }).addTo(map);
  } else {
    playerHotspotCircles[hs.id].setLatLng([hs.lat, hs.lng]).setRadius(hs.radius);
  }

  const labelIcon = createCenteredHotspotLabelIcon(hsName, col, false, hs.kothEnabled);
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

    if (hs.visibility === 'all' || isInside) {
      ensurePlayerCircleVisible(hs);
    } else {
      removePlayerCircle(hs.id);
    }

    if (isInside) {
      insideNowList.push(hs);
      if (!wasInside) {
        insideHotspotIds.add(hs.id);
        currentInsideHotspot = hs;
        const hsName = hs.name || `Punkt #${hs.order}`;
        showHotspotToast(hs, `Uwaga, właśnie wkroczyłeś do Hot Spotu: ${hsName}`);
        triggerHotspotEntryAlert();
      }
    } else if (wasInside) {
      insideHotspotIds.delete(hs.id);
    }
  });

  if (insideNowList.length > 0) {
    if (!currentInsideHotspot || !insideHotspotIds.has(currentInsideHotspot.id)) {
      currentInsideHotspot = insideNowList[0];
    }
  } else {
    currentInsideHotspot = null;
    document.getElementById('hotspot-toast').style.display = 'none';
    const detailsModal = document.getElementById('hotspot-details-modal');
    if (detailsModal && detailsModal.style.display === 'flex') {
      detailsModal.style.display = 'none';
    }
  }

  updateHotspotControlsState();
}

function updateHotspotControlsState() {
  const canAccessHotspotInfo = Boolean(!isAdmin && currentInsideHotspot && insideHotspotIds.has(currentInsideHotspot.id));
  const restoreBtn = document.getElementById('restore-hotspot-btn');
  const openBtn = document.getElementById('open-hotspot-msg-btn');

  if (restoreBtn) restoreBtn.disabled = !canAccessHotspotInfo;
  if (openBtn) openBtn.disabled = !canAccessHotspotInfo;
}

function showHotspotToast(hs, customMsg) {
  if (!hs || !insideHotspotIds.has(hs.id)) return;
  currentInsideHotspot = hs;
  const hsName = hs.name || `Punkt #${hs.order}`;
  document.getElementById('toast-hs-name').innerText = hsName;
  document.getElementById('toast-hs-msg').innerText = customMsg || `Uwaga, właśnie wkroczyłeś do Hot Spotu: ${hsName}`;
  document.getElementById('hotspot-toast').style.display = 'flex';
  updateHotspotControlsState();
}

window.dismissHotspotToast = function() {
  document.getElementById('hotspot-toast').style.display = 'none';
  updateHotspotControlsState();
};

window.restoreHotspotNotification = function() {
  if (!currentInsideHotspot || !insideHotspotIds.has(currentInsideHotspot.id)) {
    updateHotspotControlsState();
    return;
  }
  showHotspotToast(currentInsideHotspot);
};

window.openHotspotDetailsModal = function() {
  if (!currentInsideHotspot || !insideHotspotIds.has(currentInsideHotspot.id)) {
    updateHotspotControlsState();
    return;
  }
  const hs = currentInsideHotspot;
  document.getElementById('details-hs-name').innerText = hs.name || `Punkt #${hs.order}`;
  document.getElementById('details-hs-desc').innerText = hs.description || 'Brak dodatkowej treści.';

  const imgEl = document.getElementById('details-hs-image');
  if (hs.imageUrl) {
    imgEl.src = hs.imageUrl;
    imgEl.style.display = 'block';
  } else {
    imgEl.style.display = 'none';
    imgEl.removeAttribute('src');
  }

  document.getElementById('hotspot-details-modal').style.display = 'flex';
};

function updatePlayerHUD() {
  const stageBadge = document.getElementById('hud-stage');
  const clueBox = document.getElementById('hud-clue');
  const distBox = document.getElementById('hud-distance');
  const statusEl = document.getElementById('gps-status');

  if (statusEl) {
    statusEl.innerText = `Status GPS: ${gpsStatusText}`;
    statusEl.className = 'gps-status-bar' + (gpsStatusType === 'error' ? ' error' : gpsStatusType === 'ok' ? ' ok' : '');
  }

  distBox.innerText = (currentLat !== null && currentLng !== null)
    ? `GPS: ${currentLat.toFixed(4)}, ${currentLng.toFixed(4)}`
    : 'GPS: --';

  stageBadge.innerText = playerName || 'Gracz';
  refreshTeamMembershipUI();
  refreshMyScoreBadge();
  clueBox.innerText = currentInsideHotspot
    ? `Uwaga, właśnie wkroczyłeś do Hot Spotu: ${currentInsideHotspot.name}`
    : "Aktywna nawigacja terenowa AZYMUT-9.";
}

window.openCodeModal = function() {
  document.getElementById('manual-code-input').value = '';
  document.getElementById('code-modal').style.display = 'flex';
};

window.checkManualCode = function() {
  const entered = document.getElementById('manual-code-input').value.trim().toUpperCase();
  if (!entered) return;

  if (entered === ADMIN_PASSWORD.toUpperCase()) {
    closeModal('code-modal');
    switchPlayerToAdminMode();
    return;
  }

  const matched = hotspots.find(h => String(h.code || '').trim().toUpperCase() === entered);
  if (matched) {
    closeModal('code-modal');
    insideHotspotIds.add(matched.id);
    currentInsideHotspot = matched;
    ensurePlayerCircleVisible(matched);
    showHotspotToast(matched);
    openHotspotDetailsModal();
  }
};

function switchPlayerToAdminMode() {
  playerName = '';
  playerEnteredAt = 0;
  clearTeamSession();
  stopBackgroundKeepAlive();
  if (kothTickTimer) {
    clearInterval(kothTickTimer);
    kothTickTimer = null;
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
  document.getElementById('player-hud').style.display = 'none';
  document.getElementById('hotspot-toast').style.display = 'none';
  document.getElementById('announcement-banner').style.display = 'none';
  activateAdminHUD();
}

function activateAdminHUD() {
  isAdmin = true;
  document.getElementById('start-screen').style.display = 'none';
  document.getElementById('secret-admin-btn').style.display = 'none';
  document.getElementById('announcement-banner').style.display = 'none';
  document.getElementById('admin-hud').style.display = 'block';
  document.getElementById('admin-leaderboard-panel').style.display = 'flex';
  document.getElementById('admin-participants-panel').style.display = 'flex';

  const selectEl = document.getElementById('visibility-mode-select');
  if (selectEl) selectEl.value = visibilityMode;

  initMap();
  makePanelDraggable('admin-hud', 'admin-drag-handle');
  makePanelDraggable('admin-leaderboard-panel', 'leaderboard-drag-handle');
  makePanelDraggable('admin-participants-panel', 'participants-drag-handle');

  if (localStorage.getItem('podchody_admin_collapsed') === '1') {
    document.getElementById('admin-hud').classList.add('collapsed');
    document.getElementById('admin-collapse-btn').innerText = '▸';
  }

  renderAdminHotspots();
  renderLeaderboards();
  listenToAllPlayers();
}

function makePanelDraggable(panelId, handleId) {
  const panel = document.getElementById(panelId);
  const handle = document.getElementById(handleId);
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
  const panel = document.getElementById('admin-hud');
  const btn = document.getElementById('admin-collapse-btn');
  const isCollapsed = panel.classList.toggle('collapsed');
  btn.innerText = isCollapsed ? '▸' : '▾';
  localStorage.setItem('podchody_admin_collapsed', isCollapsed ? '1' : '0');
};

window.toggleLeaderboardPanelCollapse = function() {
  const panel = document.getElementById('admin-leaderboard-panel');
  const btn = document.getElementById('leaderboard-collapse-btn');
  const isCollapsed = panel.classList.toggle('collapsed');
  btn.innerText = isCollapsed ? '▸' : '▾';
};

window.toggleParticipantsPanelCollapse = function() {
  const panel = document.getElementById('admin-participants-panel');
  const btn = document.getElementById('participants-collapse-btn');
  const isCollapsed = panel.classList.toggle('collapsed');
  btn.innerText = isCollapsed ? '▸' : '▾';
};

window.logoutAdmin = function() {
  cancelAwaitingHotspotMapClick();
  location.reload();
};

function openAdminLogin() {
  const input = document.getElementById('admin-pass-input');
  if (input) input.value = '';
  document.getElementById('admin-login-modal').style.display = 'flex';
  if (input) setTimeout(() => input.focus(), 50);
}

function verifyAdmin() {
  const pass = (document.getElementById('admin-pass-input').value || '').trim();
  if (pass === ADMIN_PASSWORD) {
    closeModal('admin-login-modal');
    activateAdminHUD();
  }
}

function cancelAwaitingHotspotMapClick() {
  awaitingHotspotMapClick = false;
  if (map && map.getContainer()) {
    map.getContainer().style.cursor = '';
  }
  if (map) map.off('click');
}

function renderAdminHotspots() {
  if (!map || !isAdmin) return;
  Object.values(adminHotspotLayers).forEach(pair => {
    if (pair.circle) map.removeLayer(pair.circle);
    if (pair.centerHandle) map.removeLayer(pair.centerHandle);
  });
  adminHotspotLayers = {};

  hotspots.forEach(hs => {
    const color = hs.color || '#10b981';
    const labelText = hs.name || `Punkt #${hs.order}`;
    const circle = L.circle([hs.lat, hs.lng], {
      radius: hs.radius, color, weight: 3, fillColor: color, fillOpacity: 0.22
    }).addTo(map);

    const handleIcon = createCenteredHotspotLabelIcon(labelText, color, true, hs.kothEnabled);
    const centerHandle = L.marker([hs.lat, hs.lng], { icon: handleIcon, draggable: true }).addTo(map);
    let justDragged = false;

    centerHandle.on('dragstart', () => { justDragged = true; });
    centerHandle.on('drag', (ev) => circle.setLatLng(ev.target.getLatLng()));
    centerHandle.on('dragend', (ev) => {
      const pos = ev.target.getLatLng();
      update(ref(db, 'hotspots/' + hs.id), { lat: pos.lat, lng: pos.lng });
      if (editingHotspotId === hs.id) {
        document.getElementById('hs-lat').value = pos.lat.toFixed(5);
        document.getElementById('hs-lng').value = pos.lng.toFixed(5);
        document.getElementById('edit-hs-coords').innerText = `Współrzędne: ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`;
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
  document.getElementById('manage-hotspots-modal').style.display = 'flex';
};

function renderHotspotsListContainer() {
  const container = document.getElementById('hotspots-list-container');
  if (!container) return;
  container.innerHTML = '';

  if (hotspots.length === 0) {
    container.innerHTML = '<p style="color:#94a3b8; font-size:0.84rem;">Brak Hot Spotów.</p>';
    return;
  }

  hotspots.forEach(hs => {
    const visLabel = hs.visibility === 'all' ? 'Wszyscy' : 'W środku';
    const kothTag = hs.kothEnabled ? ` • KOTH (${hs.kothPointsPerSec}/s, +${hs.kothTeamBonusPerMember}/os)` : '';
    const div = document.createElement('div');
    div.style = 'background:#0f172a; border:1px solid #334155; padding:10px 12px; border-radius:12px; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;';
    div.innerHTML = `
      <div style="font-size:0.86rem; flex:1; min-width:180px;">
        <div style="display:flex; align-items:center; gap:6px;">
          <span style="display:inline-block; width:12px; height:12px; border-radius:50%; background:${hs.color};"></span>
          <strong>#${hs.order} ${escapeHtml(hs.name)}</strong>
        </div>
        <span style="color:#94a3b8; font-size:0.78rem;">Promień: <b>${hs.radius} m</b> • ${visLabel}${kothTag} • Kod: <b>${escapeHtml(hs.code || '-')}</b></span>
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
  const listEl = document.getElementById('bulk-delete-hotspots-list');
  const countEl = document.getElementById('selected-hs-delete-count');
  const selectAllEl = document.getElementById('select-all-hs-checkbox');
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
    const row = document.createElement('div');
    row.className = 'bulk-delete-row';
    row.innerHTML = `
      <label>
        <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleSingleHotspotForDelete('${hs.id}', this.checked)" />
        <span style="display:inline-block; width:10px; height:10px; border-radius:50%; background:${hs.color || '#10b981'};"></span>
        <strong>#${hs.order} ${escapeHtml(hs.name)}</strong>
        <span style="color:#94a3b8; font-size:0.76rem;">(${hs.radius} m${hs.kothEnabled ? ' • KOTH' : ''})</span>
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

  const statsEl = document.getElementById('admin-stats');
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
      kothTeamBonusPerMember: 0.5,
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
  const checked = Boolean(document.getElementById('hs-koth-enabled')?.checked);
  const box = document.getElementById('hs-koth-settings');
  if (box) box.style.display = checked ? 'grid' : 'none';
};

window.openHotspotEditor = function(id) {
  const hs = hotspots.find(item => item.id === id);
  if (!hs) return;

  editingHotspotId = id;
  tempHotspotImageDataUrl = hs.imageUrl || '';

  document.getElementById('edit-hs-title').innerText = `Edycja: ${hs.name}`;
  document.getElementById('edit-hs-coords').innerText = `Współrzędne: ${hs.lat.toFixed(5)}, ${hs.lng.toFixed(5)}`;
  document.getElementById('hs-name').value = hs.name || '';
  document.getElementById('hs-visibility').value = hs.visibility === 'all' ? 'all' : 'inside_only';

  document.getElementById('hs-koth-enabled').checked = Boolean(hs.kothEnabled);
  document.getElementById('hs-koth-pps').value = hs.kothPointsPerSec || 1;
  document.getElementById('hs-koth-bonus').value = hs.kothTeamBonusPerMember ?? 0.5;
  toggleKothOptionsUI();

  document.getElementById('hs-description').value = hs.description || '';
  document.getElementById('hs-image-url').value = (hs.imageUrl && !hs.imageUrl.startsWith('data:')) ? hs.imageUrl : '';
  document.getElementById('hs-image-file').value = '';

  const previewWrap = document.getElementById('hs-image-preview-wrap');
  const previewImg = document.getElementById('hs-image-preview');
  if (hs.imageUrl) {
    previewImg.src = hs.imageUrl;
    previewWrap.style.display = 'block';
  } else {
    previewWrap.style.display = 'none';
    previewImg.removeAttribute('src');
  }

  document.getElementById('hs-color').value = hs.color || '#10b981';
  document.getElementById('hs-order').value = hs.order;
  applyRadiusUI(hs.radius);
  document.getElementById('hs-lat').value = hs.lat.toFixed(5);
  document.getElementById('hs-lng').value = hs.lng.toFixed(5);
  document.getElementById('hs-code').value = hs.code || '';

  document.getElementById('edit-hotspot-modal').style.display = 'flex';
};

function applyRadiusUI(radiusMeters) {
  const cleanRadius = Math.max(5, parseInt(radiusMeters, 10) || 30);
  document.getElementById('hs-radius-input').value = cleanRadius;
  document.getElementById('hs-radius').value = Math.min(500, cleanRadius);
  document.getElementById('hs-radius-label').innerText = `${cleanRadius} m`;

  const color = document.getElementById('hs-color').value || '#10b981';
  if (editingHotspotId && adminHotspotLayers[editingHotspotId]?.circle) {
    adminHotspotLayers[editingHotspotId].circle.setRadius(cleanRadius);
    adminHotspotLayers[editingHotspotId].circle.setStyle({ color, fillColor: color });
  }
}

window.syncRadiusFromSlider = function() {
  applyRadiusUI(document.getElementById('hs-radius').value);
};

window.syncRadiusFromInput = function() {
  const val = parseInt(document.getElementById('hs-radius-input').value, 10);
  if (Number.isNaN(val) || val < 5) return;
  document.getElementById('hs-radius').value = Math.min(500, val);
  document.getElementById('hs-radius-label').innerText = `${val} m`;
  const color = document.getElementById('hs-color').value || '#10b981';
  if (editingHotspotId && adminHotspotLayers[editingHotspotId]?.circle) {
    adminHotspotLayers[editingHotspotId].circle.setRadius(val);
    adminHotspotLayers[editingHotspotId].circle.setStyle({ color, fillColor: color });
  }
};

window.previewHotspotStyle = function() {
  const val = Math.max(5, parseInt(document.getElementById('hs-radius-input').value, 10) || 30);
  applyRadiusUI(val);
};

window.handleHotspotImageFile = async function(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    tempHotspotImageDataUrl = await compressImageToDataUrl(file, 800, 0.75);
    document.getElementById('hs-image-url').value = '';
    const previewImg = document.getElementById('hs-image-preview');
    previewImg.src = tempHotspotImageDataUrl;
    document.getElementById('hs-image-preview-wrap').style.display = 'block';
  } catch (_) {}
};

window.clearHotspotImage = function() {
  tempHotspotImageDataUrl = '';
  document.getElementById('hs-image-url').value = '';
  document.getElementById('hs-image-file').value = '';
  document.getElementById('hs-image-preview-wrap').style.display = 'none';
  document.getElementById('hs-image-preview').removeAttribute('src');
};

window.previewHotspotPosition = function() {
  if (!editingHotspotId) return;
  const lat = parseFloat(document.getElementById('hs-lat').value);
  const lng = parseFloat(document.getElementById('hs-lng').value);
  if (Number.isNaN(lat) || Number.isNaN(lng)) return;
  const pair = adminHotspotLayers[editingHotspotId];
  if (pair?.circle) pair.circle.setLatLng([lat, lng]);
  if (pair?.centerHandle) pair.centerHandle.setLatLng([lat, lng]);
};

window.generatePasswordForHotspot = function() {
  document.getElementById('hs-code').value = randomCode(6);
};

window.saveEditedHotspot = function() {
  if (!editingHotspotId) return;
  const name = document.getElementById('hs-name').value.trim();
  const visibility = document.getElementById('hs-visibility').value === 'all' ? 'all' : 'inside_only';
  const kothEnabled = Boolean(document.getElementById('hs-koth-enabled').checked);
  const kothPointsPerSec = Math.max(0.1, parseFloat(document.getElementById('hs-koth-pps').value) || 1);
  const kothTeamBonusPerMember = Math.max(0, parseFloat(document.getElementById('hs-koth-bonus').value) || 0);
  const description = document.getElementById('hs-description').value.trim();
  const typedUrl = document.getElementById('hs-image-url').value.trim();
  const imageUrl = typedUrl || tempHotspotImageDataUrl || '';
  const color = document.getElementById('hs-color').value || '#10b981';
  const order = parseInt(document.getElementById('hs-order').value, 10) || 1;
  const radius = Math.max(5, parseInt(document.getElementById('hs-radius-input').value, 10) || 30);
  const lat = parseFloat(document.getElementById('hs-lat').value);
  const lng = parseFloat(document.getElementById('hs-lng').value);
  const code = document.getElementById('hs-code').value.trim().toUpperCase();

  if (!name) return;

  const patch = {
    name, visibility, kothEnabled, kothPointsPerSec, kothTeamBonusPerMember,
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

  const sideCountEl = document.getElementById('side-teams-count');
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

  const statsEl = document.getElementById('admin-stats');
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
  const listEl = document.getElementById('side-participants-list');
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

function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const φ1 = lat1 * Math.PI / 180, φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180, Δλ = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

window.closeModal = function(id) {
  document.getElementById(id).style.display = 'none';
  if (id === 'edit-hotspot-modal') {
    editingHotspotId = null;
    tempHotspotImageDataUrl = '';
  }
};

window.enterGame = enterGame;
window.openAdminLogin = openAdminLogin;
window.verifyAdmin = verifyAdmin;

document.addEventListener('DOMContentLoaded', () => {
  renderAvatarPicker();
  updatePermissionsUI();
  updateHotspotControlsState();

  const enterBtn = document.getElementById('enter-game-btn');
  const adminBtn = document.getElementById('secret-admin-btn');
  const verifyBtn = document.getElementById('verify-admin-btn');
  const passInput = document.getElementById('admin-pass-input');
  const nameInput = document.getElementById('player-name-input');

  if (enterBtn) enterBtn.addEventListener('click', enterGame);
  if (adminBtn) adminBtn.addEventListener('click', openAdminLogin);
  if (verifyBtn) verifyBtn.addEventListener('click', verifyAdmin);
  if (passInput) passInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') verifyAdmin(); });
  if (nameInput) nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') enterGame(); });

  try {
    const rawSession = localStorage.getItem(SESSION_STORAGE_KEY);
    if (rawSession) {
      const parsed = JSON.parse(rawSession);
      if (parsed && parsed.loggedIn && parsed.playerName) {
        if (parsed.playerId) {
          playerId = parsed.playerId;
          localStorage.setItem('podchody_player_id', playerId);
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
