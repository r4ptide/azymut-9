import { ref, set, push, onValue, remove, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, firebaseConfig, ADMIN_PASSWORD, DEFAULT_VISIBILITY_MODE } from "./firebase-config.js";

const HOTSPOT_PALETTE = [
  "#10b981", "#3b82f6", "#f59e0b", "#ec4899",
  "#8b5cf6", "#06b6d4", "#f97316", "#84cc16"
];

const DEFAULT_AVATARS = [
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><circle cx='32' cy='32' r='32' fill='%23065f46'/><polygon points='32,12 42,46 32,39 22,46' fill='%236ee7b7'/></svg>",
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><circle cx='32' cy='32' r='32' fill='%231e3a8a'/><circle cx='32' cy='32' r='13' fill='none' stroke='%2393c5fd' stroke-width='4'/><circle cx='32' cy='32' r='4' fill='%23ffffff'/></svg>",
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><circle cx='32' cy='32' r='32' fill='%2378350f'/><polygon points='32,14 48,46 16,46' fill='%23fcd34d'/></svg>",
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><circle cx='32' cy='32' r='32' fill='%23831843'/><rect x='20' y='20' width='24' height='24' rx='6' fill='%23f9a8d4'/></svg>"
];

const SESSION_STORAGE_KEY = 'podchody_team_session_v1';

let map, userMarker, userAccuracyCircle;
let isAdmin = false;
let teamId = localStorage.getItem('podchody_player_id') || 'druzyna_' + Math.random().toString(36).substr(2, 9);
localStorage.setItem('podchody_player_id', teamId);

let playerName = '';
let teamAvatar = DEFAULT_AVATARS[0];
let hotspots = [];
let currentLat = null, currentLng = null, currentAccuracy = null;
let gpsWatchId = null;
let gpsStatusText = 'Oczekiwanie na zgodę na lokalizację';
let gpsStatusType = 'normal';
let followUserLocation = true;
let isProgrammaticMove = false;

let visibilityMode = DEFAULT_VISIBILITY_MODE;
let adminHotspotLayers = {};
let adminPlayerMarkers = {};
let playerPeerMarkers = {};
let latestTeamsSnapshot = {};
let latestVisibleSnapshot = {};
let editingHotspotId = null;
let tempHotspotImageDataUrl = '';

let insideHotspotIds = new Set();
let activeHotspot = null;
let toastDismissedForActive = false;

function saveTeamSession() {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
    teamId,
    playerName,
    teamAvatar,
    loggedIn: Boolean(playerName)
  }));
}

function clearTeamSession() {
  localStorage.removeItem(SESSION_STORAGE_KEY);
}

function renderAvatarPicker() {
  const presetsWrap = document.getElementById('login-avatar-presets');
  const previewEl = document.getElementById('login-avatar-preview');
  if (previewEl) previewEl.src = teamAvatar;
  if (!presetsWrap) return;

  presetsWrap.innerHTML = '';
  DEFAULT_AVATARS.forEach((src, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'avatar-preset-btn' + (teamAvatar === src ? ' active' : '');
    btn.title = `Profilowe ${index + 1}`;
    btn.innerHTML = `<img src="${src}" alt="Profilowe ${index + 1}" />`;
    btn.onclick = () => {
      teamAvatar = src;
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
    renderAvatarPicker();
  } catch (_) {
    alert("Nie udało się wczytać zdjęcia profilowego.");
  }
};

function createTeamIcon(avatarSrc, name) {
  const safeSrc = avatarSrc || DEFAULT_AVATARS[0];
  return L.divIcon({
    className: '',
    html: `<div class="team-map-avatar-pin" title="${name || 'Drużyna'}"><img src="${safeSrc}" alt="Drużyna" /></div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20]
  });
}

function updateLocateButtonUI(isLocating = false) {
  const btn = document.getElementById('gmaps-locate-btn');
  if (!btn) return;
  btn.classList.toggle('following', followUserLocation);
  btn.classList.toggle('locating', isLocating);
}

function updateUserMapMarker(lat, lng, accuracy) {
  if (!map || typeof lat !== 'number' || typeof lng !== 'number') return;

  const icon = createTeamIcon(teamAvatar, playerName);
  if (!userMarker) {
    userMarker = L.marker([lat, lng], { icon, zIndexOffset: 900 })
      .addTo(map)
      .bindTooltip(playerName || 'Twoja drużyna', { direction: 'top', offset: [0, -18] });
  } else {
    userMarker.setLatLng([lat, lng]).setIcon(icon);
  }

  if (typeof accuracy === 'number' && accuracy > 0 && accuracy < 5000) {
    if (!userAccuracyCircle) {
      userAccuracyCircle = L.circle([lat, lng], {
        radius: accuracy,
        color: '#38bdf8',
        weight: 1.5,
        fillColor: '#38bdf8',
        fillOpacity: 0.14
      }).addTo(map);
    } else {
      userAccuracyCircle.setLatLng([lat, lng]).setRadius(accuracy);
    }
  }

  if (followUserLocation) {
    isProgrammaticMove = true;
    map.setView([lat, lng], Math.max(map.getZoom(), 17), { animate: true });
    setTimeout(() => { isProgrammaticMove = false; }, 250);
  }
}

window.handleLocateButtonClick = function() {
  if (!map) initMap();
  followUserLocation = true;
  updateLocateButtonUI(true);

  if (currentLat !== null && currentLng !== null) {
    updateUserMapMarker(currentLat, currentLng, currentAccuracy);
    isProgrammaticMove = true;
    map.setView([currentLat, currentLng], 18, { animate: true });
    setTimeout(() => { isProgrammaticMove = false; }, 250);
    updateLocateButtonUI(false);
    if (playerName) syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
    return;
  }

  if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    updateLocateButtonUI(false);
    setGpsStatus('Brak dostępu do GPS (wymagane HTTPS)', 'error');
    return;
  }

  if (!navigator.geolocation) {
    updateLocateButtonUI(false);
    setGpsStatus('Brak dostępu do GPS', 'error');
    return;
  }

  setGpsStatus('Pobieranie lokalizacji', 'normal');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      currentLat = pos.coords.latitude;
      currentLng = pos.coords.longitude;
      currentAccuracy = pos.coords.accuracy;
      updateLocateButtonUI(false);
      setGpsStatus('Lokalizacja pobrana', 'ok');
      updateUserMapMarker(currentLat, currentLng, currentAccuracy);
      if (playerName) syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
      updatePlayerHUD();
      evaluateHotspotZones();
    },
    (err) => {
      updateLocateButtonUI(false);
      setGpsStatus(err && err.code === 1 ? 'Brak dostępu do GPS' : 'Błąd synchronizacji', 'error');
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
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

function rebuildVisiblePlayersInFirebase(mode, playersMap) {
  if (!hasValidFirebaseConfig()) return;
  const players = playersMap || {};
  if (mode === 'all') {
    const publicPayload = {};
    Object.keys(players).forEach(id => {
      if (isValidTeamRecord(players[id])) publicPayload[id] = players[id];
    });
    set(ref(db, 'visible_players'), publicPayload).catch(() => {});
  } else {
    set(ref(db, 'visible_players'), null).catch(() => {});
  }
}

onValue(ref(db, 'visibilityMode'), (snap) => {
  const val = snap.val();
  visibilityMode = (val === 'all' || val === 'team' || val === 'hidden') ? val : DEFAULT_VISIBILITY_MODE;
  const selectEl = document.getElementById('visibility-mode-select');
  if (selectEl && selectEl.value !== visibilityMode) selectEl.value = visibilityMode;
  renderPlayerPeerMarkers(latestVisibleSnapshot);
}, () => {});

window.changeVisibilityMode = function(newMode) {
  if (!isAdmin || !['team', 'all', 'hidden'].includes(newMode)) return;
  visibilityMode = newMode;
  set(ref(db, 'visibilityMode'), visibilityMode).catch(() => {});
  rebuildVisiblePlayersInFirebase(visibilityMode, latestTeamsSnapshot);
  renderAdminTeamsMarkers(latestTeamsSnapshot);
};

// Nasłuch na zdalne wylogowanie drużyny przez administratora
onValue(ref(db, 'players/' + teamId), (snap) => {
  if (isAdmin || !playerName) return;
  const val = snap.val();
  if (val && val.forceLogout === true) {
    forceLocalTeamLogout();
  }
}, () => {});

function forceLocalTeamLogout() {
  playerName = '';
  clearTeamSession();
  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
  }
  remove(ref(db, 'players/' + teamId)).catch(() => {});
  remove(ref(db, 'visible_players/' + teamId)).catch(() => {});
  document.getElementById('player-hud').style.display = 'none';
  document.getElementById('gmaps-locate-btn').style.display = 'none';
  document.getElementById('hotspot-toast').style.display = 'none';
  document.getElementById('start-screen').style.display = 'flex';
  document.getElementById('secret-admin-btn').style.display = 'inline-flex';
  alert("Administrator wylogował Twoją drużynę.");
}

function initMap() {
  if (map) return;
  if (typeof L === 'undefined') return;
  map = L.map('map', { zoomControl: false }).setView([50.0619, 19.9368], 14);

  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri',
    maxZoom: 19
  }).addTo(map);

  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19
  }).addTo(map);

  map.on('dragstart', () => {
    if (!isProgrammaticMove && followUserLocation) {
      followUserLocation = false;
      updateLocateButtonUI(false);
    }
  });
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
        shortMessage: raw.shortMessage || "",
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

  if (isAdmin) {
    renderAdminHotspots();
  } else if (playerName) {
    updatePlayerHUD();
    evaluateHotspotZones();
  }
}, () => {});

function activatePlayerSession(nameToUse) {
  playerName = nameToUse;
  saveTeamSession();
  followUserLocation = true;

  document.getElementById('start-screen').style.display = 'none';
  document.getElementById('secret-admin-btn').style.display = 'none';
  document.getElementById('player-hud').style.display = 'block';
  document.getElementById('gmaps-locate-btn').style.display = 'flex';

  const hudAvatar = document.getElementById('hud-team-avatar');
  if (hudAvatar) hudAvatar.src = teamAvatar;

  updateLocateButtonUI(true);
  initMap();
  setGpsStatus('Oczekiwanie na zgodę na lokalizację', 'normal');
  updatePlayerHUD();
  startTrackingGPS();
  listenToVisiblePeersForPlayer();
}

function enterGame() {
  const inputName = document.getElementById('player-name-input').value.trim();
  if (!inputName) {
    alert("Wpisz nazwę swojej drużyny!");
    return;
  }
  activatePlayerSession(inputName);
}

function syncPlayerLocationToFirebase(lat, lng, accuracy) {
  if (!playerName || typeof lat !== 'number' || typeof lng !== 'number' || Number.isNaN(lat) || Number.isNaN(lng)) {
    return Promise.resolve();
  }
  if (!hasValidFirebaseConfig()) {
    setGpsStatus('Błąd synchronizacji', 'error');
    return Promise.resolve();
  }

  setGpsStatus('Wysyłanie do Firebase', 'normal');
  const now = Date.now();
  const payload = {
    id: teamId,
    name: playerName,
    avatarUrl: teamAvatar,
    lat,
    lng,
    accuracy: typeof accuracy === 'number' ? Math.round(accuracy) : null,
    forceLogout: false,
    lastSeen: now,
    updatedAtIso: new Date(now).toISOString()
  };

  const writes = [set(ref(db, 'players/' + teamId), payload)];
  if (visibilityMode === 'all') {
    writes.push(set(ref(db, 'visible_players/' + teamId), payload));
  } else {
    writes.push(set(ref(db, 'visible_players/' + teamId), null));
  }

  return Promise.all(writes)
    .then(() => setGpsStatus('Lokalizacja zsynchronizowana', 'ok'))
    .catch(() => setGpsStatus('Błąd synchronizacji', 'error'));
}

function listenToVisiblePeersForPlayer() {
  onValue(ref(db, 'visible_players'), (snapshot) => {
    latestVisibleSnapshot = snapshot.val() || {};
    renderPlayerPeerMarkers(latestVisibleSnapshot);
  }, () => {});
}

function renderPlayerPeerMarkers(visibleMap) {
  if (!map || isAdmin || !playerName) return;
  const allowedIds = visibilityMode === 'all'
    ? Object.keys(visibleMap || {}).filter(id => id !== teamId && isValidTeamRecord(visibleMap[id]))
    : [];

  Object.keys(playerPeerMarkers).forEach(id => {
    if (!allowedIds.includes(id)) {
      map.removeLayer(playerPeerMarkers[id]);
      delete playerPeerMarkers[id];
    }
  });

  allowedIds.forEach(id => {
    const p = visibleMap[id];
    const peerName = (p.name && String(p.name).trim()) ? String(p.name).trim() : 'Inna drużyna';
    const icon = createTeamIcon(p.avatarUrl, peerName);
    if (playerPeerMarkers[id]) {
      playerPeerMarkers[id].setLatLng([p.lat, p.lng]).setIcon(icon);
    } else {
      playerPeerMarkers[id] = L.marker([p.lat, p.lng], { icon })
        .addTo(map)
        .bindTooltip(peerName, { direction: 'top', offset: [0, -18] });
    }
  });
}

function startTrackingGPS() {
  if (!navigator.geolocation) {
    updateLocateButtonUI(false);
    setGpsStatus('Brak dostępu do GPS', 'error');
    return;
  }
  if (gpsWatchId !== null) navigator.geolocation.clearWatch(gpsWatchId);

  updateLocateButtonUI(true);
  setGpsStatus('Pobieranie lokalizacji', 'normal');

  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      currentLat = pos.coords.latitude;
      currentLng = pos.coords.longitude;
      currentAccuracy = pos.coords.accuracy;
      updateLocateButtonUI(false);
      setGpsStatus('Lokalizacja pobrana', 'ok');
      updateUserMapMarker(currentLat, currentLng, currentAccuracy);
      syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
      updatePlayerHUD();
      evaluateHotspotZones();
    },
    (err) => {
      updateLocateButtonUI(false);
      setGpsStatus(err && err.code === 1 ? 'Brak dostępu do GPS' : 'Błąd synchronizacji', 'error');
      updatePlayerHUD();
    },
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 }
  );
}

function evaluateHotspotZones() {
  if (isAdmin || !playerName || currentLat === null || currentLng === null) return;

  const activeIds = new Set(hotspots.map(h => h.id));
  Array.from(insideHotspotIds).forEach(id => {
    if (!activeIds.has(id)) insideHotspotIds.delete(id);
  });

  let currentlyInsideHotspot = null;

  hotspots.forEach(hs => {
    if (Number.isNaN(hs.lat) || Number.isNaN(hs.lng)) return;
    const dist = getDistanceMeters(currentLat, currentLng, hs.lat, hs.lng);
    const isInside = dist <= hs.radius;
    const wasInside = insideHotspotIds.has(hs.id);

    if (isInside) currentlyInsideHotspot = hs;

    if (isInside && !wasInside) {
      insideHotspotIds.add(hs.id);
      activeHotspot = hs;
      toastDismissedForActive = false;
      showHotspotBottomToast(hs);
    } else if (!isInside && wasInside) {
      insideHotspotIds.delete(hs.id);
    }
  });

  if (currentlyInsideHotspot) {
    activeHotspot = currentlyInsideHotspot;
  }
  updateRestoreButtonVisibility();
}

function updateRestoreButtonVisibility() {
  const restoreBtn = document.getElementById('restore-hotspot-btn');
  if (!restoreBtn) return;
  const isInsideAny = Array.from(insideHotspotIds).length > 0;
  restoreBtn.style.display = (activeHotspot && (isInsideAny || toastDismissedForActive)) ? 'inline-flex' : 'none';
}

function showHotspotBottomToast(hs) {
  if (!hs) return;
  activeHotspot = hs;
  document.getElementById('toast-hs-name').innerText = hs.name || `Punkt #${hs.order}`;
  document.getElementById('toast-hs-short').innerText = hs.shortMessage || 'Kliknij „Otwórz opis”, aby zobaczyć szczegóły.';
  document.getElementById('hotspot-toast').style.display = 'flex';
  updateRestoreButtonVisibility();
}

window.dismissHotspotToast = function() {
  document.getElementById('hotspot-toast').style.display = 'none';
  toastDismissedForActive = true;
  updateRestoreButtonVisibility();
};

window.restoreHotspotNotification = function() {
  if (!activeHotspot) return;
  toastDismissedForActive = false;
  showHotspotBottomToast(activeHotspot);
};

window.openHotspotDetailsModal = function() {
  if (!activeHotspot) return;
  const hs = activeHotspot;
  document.getElementById('details-hs-name').innerText = hs.name || `Punkt #${hs.order}`;
  document.getElementById('details-hs-short').innerText = hs.shortMessage || '';
  document.getElementById('details-hs-desc').innerText = hs.description || hs.shortMessage || 'Brak dodatkowego opisu.';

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

  stageBadge.innerText = playerName || 'Drużyna';
  clueBox.innerText = hotspots.length === 0
    ? "Lokalizacja działa niezależnie od trasy."
    : `Aktywne Hot Spoty na mapie: ${hotspots.length}.`;
}

window.openCodeModal = function() {
  document.getElementById('manual-code-input').value = '';
  document.getElementById('code-modal').style.display = 'flex';
};

window.checkManualCode = function() {
  const entered = document.getElementById('manual-code-input').value.trim().toUpperCase();
  if (!entered) return;
  const matched = hotspots.find(h => String(h.code || '').trim().toUpperCase() === entered);
  if (matched) {
    closeModal('code-modal');
    insideHotspotIds.add(matched.id);
    activeHotspot = matched;
    toastDismissedForActive = false;
    showHotspotBottomToast(matched);
    openHotspotDetailsModal();
  } else {
    alert("Nieprawidłowy kod awaryjny!");
  }
};

// PANEL ORGANIZATORA
function initAdminFloatingPanel() {
  const panel = document.getElementById('admin-hud');
  const handle = document.getElementById('admin-drag-handle');
  if (!panel || !handle) return;

  if (localStorage.getItem('podchody_admin_collapsed') === '1') {
    panel.classList.add('collapsed');
    document.getElementById('admin-collapse-btn').innerText = '▸';
  }

  const savedPos = localStorage.getItem('podchody_admin_pos');
  if (savedPos && window.innerWidth > 768) {
    try {
      const parsed = JSON.parse(savedPos);
      if (typeof parsed.left === 'number' && typeof parsed.top === 'number') {
        panel.style.left = Math.min(Math.max(8, parsed.left), window.innerWidth - 320) + 'px';
        panel.style.top = Math.min(Math.max(8, parsed.top), window.innerHeight - 80) + 'px';
      }
    } catch (_) {}
  }

  let isDragging = false, offsetX = 0, offsetY = 0;
  handle.addEventListener('mousedown', (e) => {
    if (window.innerWidth <= 768 || e.target.closest('button')) return;
    isDragging = true;
    const rect = panel.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    e.preventDefault();
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging || window.innerWidth <= 768) return;
    panel.style.left = Math.min(Math.max(8, e.clientX - offsetX), window.innerWidth - panel.offsetWidth - 8) + 'px';
    panel.style.top = Math.min(Math.max(8, e.clientY - offsetY), window.innerHeight - panel.offsetHeight - 8) + 'px';
  });

  window.addEventListener('mouseup', () => {
    if (!isDragging) return;
    isDragging = false;
    const rect = panel.getBoundingClientRect();
    localStorage.setItem('podchody_admin_pos', JSON.stringify({ left: rect.left, top: rect.top }));
  });
}

window.toggleAdminCollapse = function() {
  const panel = document.getElementById('admin-hud');
  const btn = document.getElementById('admin-collapse-btn');
  const isCollapsed = panel.classList.toggle('collapsed');
  btn.innerText = isCollapsed ? '▸' : '▾';
  localStorage.setItem('podchody_admin_collapsed', isCollapsed ? '1' : '0');
};

window.logoutAdmin = function() {
  location.reload();
};

function openAdminLogin() {
  const input = document.getElementById('admin-pass-input');
  if (input) input.value = '';
  document.getElementById('admin-login-modal').style.display = 'flex';
  if (input) setTimeout(() => input.focus(), 50);
}

function verifyAdmin() {
  const pass = document.getElementById('admin-pass-input').value;
  if (pass === ADMIN_PASSWORD) {
    isAdmin = true;
    closeModal('admin-login-modal');
    document.getElementById('start-screen').style.display = 'none';
    document.getElementById('secret-admin-btn').style.display = 'none';
    document.getElementById('admin-hud').style.display = 'block';

    const selectEl = document.getElementById('visibility-mode-select');
    if (selectEl) selectEl.value = visibilityMode;

    initMap();
    initAdminFloatingPanel();
    renderAdminHotspots();
    listenToAllPlayers();
  } else {
    alert("Błędne hasło administratora!");
  }
}

// HOT SPOTY (OKRĘGI + DOWOLNY PROMIEŃ > 500 M + OBRAZ)
function renderAdminHotspots() {
  if (!map || !isAdmin) return;
  Object.values(adminHotspotLayers).forEach(pair => {
    if (pair.circle) map.removeLayer(pair.circle);
    if (pair.centerHandle) map.removeLayer(pair.centerHandle);
  });
  adminHotspotLayers = {};

  hotspots.forEach(hs => {
    const color = hs.color || '#10b981';
    const circle = L.circle([hs.lat, hs.lng], {
      radius: hs.radius,
      color,
      weight: 3,
      fillColor: color,
      fillOpacity: 0.22
    }).addTo(map).bindTooltip(`#${hs.order} • ${hs.name} (${hs.radius} m)`, { sticky: true });

    const handleIcon = L.divIcon({
      className: '',
      html: `<div class="hotspot-center-handle" style="background:${color};">${hs.order}</div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12]
    });

    const centerHandle = L.marker([hs.lat, hs.lng], { icon: handleIcon, draggable: true }).addTo(map);
    centerHandle.on('drag', (ev) => circle.setLatLng(ev.target.getLatLng()));
    centerHandle.on('dragend', (ev) => {
      const pos = ev.target.getLatLng();
      update(ref(db, 'hotspots/' + hs.id), { lat: pos.lat, lng: pos.lng });
      if (editingHotspotId === hs.id) {
        document.getElementById('hs-lat').value = pos.lat.toFixed(5);
        document.getElementById('hs-lng').value = pos.lng.toFixed(5);
        document.getElementById('edit-hs-coords').innerText = `Współrzędne: ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`;
      }
    });

    adminHotspotLayers[hs.id] = { circle, centerHandle };
  });
}

window.addNewHotspotAtCenter = function() {
  if (!isAdmin) return;
  if (!map) initMap();
  const center = map.getCenter();
  const nextOrder = hotspots.length + 1;
  const newHotspot = {
    order: nextOrder,
    name: `Punkt #${nextOrder}`,
    shortMessage: "",
    description: "",
    imageUrl: "",
    color: HOTSPOT_PALETTE[(nextOrder - 1) % HOTSPOT_PALETTE.length],
    radius: 30,
    code: randomCode(6),
    lat: center.lat,
    lng: center.lng
  };
  const newRef = push(ref(db, 'hotspots'));
  set(newRef, newHotspot)
    .then(() => openHotspotEditor(newRef.key))
    .catch(() => alert("Błąd zapisu Hot Spotu do Firebase. Sprawdź reguły bazy."));
};

window.openHotspotEditor = function(id) {
  const hs = hotspots.find(item => item.id === id);
  if (!hs) return;

  editingHotspotId = id;
  tempHotspotImageDataUrl = hs.imageUrl || '';

  document.getElementById('edit-hs-title').innerText = `Edycja: ${hs.name}`;
  document.getElementById('edit-hs-coords').innerText = `Współrzędne: ${hs.lat.toFixed(5)}, ${hs.lng.toFixed(5)}`;
  document.getElementById('hs-name').value = hs.name || '';
  document.getElementById('hs-short-msg').value = hs.shortMessage || '';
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
  } catch (_) {
    alert("Nie udało się przetworzyć zdjęcia.");
  }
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
  const shortMessage = document.getElementById('hs-short-msg').value.trim();
  const description = document.getElementById('hs-description').value.trim();
  const typedUrl = document.getElementById('hs-image-url').value.trim();
  const imageUrl = typedUrl || tempHotspotImageDataUrl || '';
  const color = document.getElementById('hs-color').value || '#10b981';
  const order = parseInt(document.getElementById('hs-order').value, 10) || 1;
  const radius = Math.max(5, parseInt(document.getElementById('hs-radius-input').value, 10) || 30);
  const lat = parseFloat(document.getElementById('hs-lat').value);
  const lng = parseFloat(document.getElementById('hs-lng').value);
  const code = document.getElementById('hs-code').value.trim().toUpperCase();

  if (!name) {
    alert("Wpisz nazwę Hot Spotu!");
    return;
  }

  const patch = { name, shortMessage, description, imageUrl, color, order, radius, code };
  if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
    patch.lat = lat;
    patch.lng = lng;
  }

  update(ref(db, 'hotspots/' + editingHotspotId), patch)
    .then(() => closeModal('edit-hotspot-modal'))
    .catch(() => alert("Błąd zapisu zmian do Firebase."));
};

window.toggleHotspotList = function() {
  const container = document.getElementById('hotspots-list-container');
  container.innerHTML = '';

  if (hotspots.length === 0) {
    container.innerHTML = '<p style="color:#94a3b8;">Brak utworzonych Hot Spotów.</p>';
  } else {
    hotspots.forEach(hs => {
      const div = document.createElement('div');
      div.style = 'background:#0f172a; border:1px solid #334155; padding:10px 12px; border-radius:12px; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;';
      div.innerHTML = `
        <div style="font-size:0.88rem; flex:1; min-width:180px;">
          <div style="display:flex; align-items:center; gap:6px;">
            <span style="display:inline-block; width:12px; height:12px; border-radius:50%; background:${hs.color};"></span>
            <strong>#${hs.order} ${hs.name}</strong>
          </div>
          <span style="color:#94a3b8; font-size:0.8rem;">Promień: <b>${hs.radius} m</b> • Kod: <b>${hs.code || '-'}</b>${hs.imageUrl ? ' • Zdjęcie' : ''}</span>
        </div>
        <div style="display:flex; gap:6px;">
          <button type="button" class="btn-secondary btn-xs" onclick="focusHotspotOnMap('${hs.id}')">Pokaż</button>
          <button type="button" class="btn-secondary btn-xs" onclick="closeModal('list-modal'); openHotspotEditor('${hs.id}')">Edytuj</button>
          <button type="button" class="btn-danger btn-xs" onclick="deleteHotspot('${hs.id}')">Usuń</button>
        </div>
      `;
      container.appendChild(div);
    });
  }
  document.getElementById('list-modal').style.display = 'flex';
};

window.focusHotspotOnMap = function(id) {
  const hs = hotspots.find(item => item.id === id);
  if (!hs || !map) return;
  closeModal('list-modal');
  map.setView([hs.lat, hs.lng], 16, { animate: true });
};

window.deleteHotspot = function(id) {
  if (!confirm("Czy na pewno usunąć ten Hot Spot?")) return;
  remove(ref(db, 'hotspots/' + id));
  closeModal('list-modal');
};

// UCZESTNICY I WYLOGOWYWANIE PRZEZ ADMINA
function formatLastUpdate(lastSeen) {
  if (typeof lastSeen !== 'number' || Number.isNaN(lastSeen)) return 'brak danych';
  const elapsedSec = Math.max(0, Math.round((Date.now() - lastSeen) / 1000));
  const clockText = new Date(lastSeen).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return elapsedSec < 60 ? `${clockText} (${elapsedSec} s temu)` : `${clockText} (${Math.floor(elapsedSec / 60)} min temu)`;
}

function isValidTeamRecord(p) {
  return Boolean(p && p.forceLogout !== true && typeof p.lat === 'number' && typeof p.lng === 'number' && !Number.isNaN(p.lat) && !Number.isNaN(p.lng) && typeof p.lastSeen === 'number');
}

function renderAdminTeamsMarkers(playersMap) {
  if (!map || !isAdmin) return;
  const players = playersMap || {};
  const validIds = Object.keys(players).filter(id => isValidTeamRecord(players[id]));

  const teamsCountEl = document.getElementById('teams-count');
  if (teamsCountEl) teamsCountEl.innerText = validIds.length;

  Object.keys(adminPlayerMarkers).forEach(id => {
    if (!validIds.includes(id)) {
      map.removeLayer(adminPlayerMarkers[id]);
      delete adminPlayerMarkers[id];
    }
  });

  validIds.forEach(id => {
    const p = players[id];
    const teamName = (p.name && String(p.name).trim()) ? String(p.name).trim() : 'Drużyna bez nazwy';
    const lastUpdateText = formatLastUpdate(p.lastSeen);
    const icon = createTeamIcon(p.avatarUrl, teamName);
    const popupHtml = `<div><b>${teamName}</b><br>Aktualizacja: <b>${lastUpdateText}</b><br>Dokładność: ${typeof p.accuracy === 'number' ? `±${p.accuracy} m` : 'b/d'}</div>`;

    if (adminPlayerMarkers[id]) {
      adminPlayerMarkers[id].setLatLng([p.lat, p.lng]).setIcon(icon).setPopupContent(popupHtml);
    } else {
      adminPlayerMarkers[id] = L.marker([p.lat, p.lng], { icon })
        .addTo(map)
        .bindTooltip(`${teamName} (${lastUpdateText})`, { direction: 'top', offset: [0, -18] })
        .bindPopup(popupHtml);
    }
  });

  const statsEl = document.getElementById('admin-stats');
  if (statsEl) {
    statsEl.innerText = `Aktywne drużyny: ${validIds.length} • Tryb: ${visibilityMode === 'all' ? 'Wszyscy' : visibilityMode === 'hidden' ? 'Ukryty' : 'Drużynowy'}`;
  }
}

window.openParticipantsModal = function() {
  const container = document.getElementById('participants-list-container');
  container.innerHTML = '';

  const validIds = Object.keys(latestTeamsSnapshot).filter(id => isValidTeamRecord(latestTeamsSnapshot[id]));
  document.getElementById('modal-teams-count').innerText = validIds.length;

  if (validIds.length === 0) {
    container.innerHTML = '<p style="color:#94a3b8;">Brak aktywnych drużyn.</p>';
  } else {
    validIds.forEach(id => {
      const p = latestTeamsSnapshot[id];
      const teamName = (p.name && String(p.name).trim()) ? String(p.name).trim() : 'Drużyna bez nazwy';
      const lastUpdateText = formatLastUpdate(p.lastSeen);
      const isFresh = Math.max(0, Math.round((Date.now() - p.lastSeen) / 1000)) <= 60;

      const row = document.createElement('div');
      row.style = 'background:#0f172a; border:1px solid #334155; padding:10px 12px; border-radius:12px; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;';
      row.innerHTML = `
        <div style="display:flex; align-items:center; gap:10px; font-size:0.88rem;">
          <img src="${p.avatarUrl || DEFAULT_AVATARS[0]}" alt="Profilowe" style="width:36px; height:36px; border-radius:50%; object-fit:cover; border:1.5px solid #34d399;" />
          <div>
            <strong>${teamName}</strong>
            <span style="margin-left:6px; font-size:0.75rem; padding:2px 8px; border-radius:999px; background:${isFresh ? 'rgba(16,185,129,0.2)' : 'rgba(245,158,11,0.2)'}; color:${isFresh ? '#6ee7b7' : '#fcd34d'};">${isFresh ? 'Online' : 'Nieaktywny >60s'}</span><br>
            <span style="color:#94a3b8; font-size:0.79rem;">Aktualizacja: <b>${lastUpdateText}</b></span>
          </div>
        </div>
        <div style="display:flex; gap:6px;">
          <button type="button" class="btn-secondary btn-xs" onclick="focusTeamOnMap('${id}')">Mapa</button>
          <button type="button" class="btn-danger btn-xs" onclick="logoutTeamByAdmin('${id}')">Wyloguj drużynę</button>
        </div>
      `;
      container.appendChild(row);
    });
  }

  document.getElementById('participants-modal').style.display = 'flex';
};

window.logoutTeamByAdmin = function(id) {
  if (!confirm("Wylogować tę drużynę z gry?")) return;
  update(ref(db, 'players/' + id), { forceLogout: true })
    .then(() => setTimeout(() => remove(ref(db, 'players/' + id)), 1500))
    .catch(() => {});
  remove(ref(db, 'visible_players/' + id)).catch(() => {});
  setTimeout(() => {
    if (document.getElementById('participants-modal').style.display === 'flex') {
      openParticipantsModal();
    }
  }, 300);
};

window.focusTeamOnMap = function(id) {
  const p = latestTeamsSnapshot[id];
  if (!p || !map) return;
  closeModal('participants-modal');
  map.setView([p.lat, p.lng], 17, { animate: true });
};

function listenToAllPlayers() {
  onValue(ref(db, 'players'), (snapshot) => {
    latestTeamsSnapshot = snapshot.val() || {};
    renderAdminTeamsMarkers(latestTeamsSnapshot);
    rebuildVisiblePlayersInFirebase(visibilityMode, latestTeamsSnapshot);
  }, () => {});

  setInterval(() => {
    if (isAdmin) renderAdminTeamsMarkers(latestTeamsSnapshot);
  }, 5000);
}

window.clearPlayers = function() {
  if (!confirm("Usunąć wszystkich aktywnych graczy z mapy?")) return;
  const updates = {};
  Object.keys(latestTeamsSnapshot).forEach(id => {
    updates[`players/${id}/forceLogout`] = true;
  });
  update(ref(db), updates).catch(() => {});
  setTimeout(() => {
    remove(ref(db, 'players')).catch(() => {});
    remove(ref(db, 'visible_players')).catch(() => {});
  }, 1500);
};

function randomCode(length) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < length; i++) result += chars.charAt(Math.floor(Math.random() * chars.length));
  return result;
}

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

  // Automatyczne przywrócenie sesji gracza po resecie / odświeżeniu strony
  try {
    const rawSession = localStorage.getItem(SESSION_STORAGE_KEY);
    if (rawSession) {
      const parsed = JSON.parse(rawSession);
      if (parsed && parsed.loggedIn && parsed.playerName) {
        if (parsed.teamId) {
          teamId = parsed.teamId;
          localStorage.setItem('podchody_player_id', teamId);
        }
        if (parsed.teamAvatar) teamAvatar = parsed.teamAvatar;
        activatePlayerSession(parsed.playerName);
      }
    }
  } catch (_) {}
});
