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

const SESSION_STORAGE_KEY = 'azymut9_team_session_v1';

let map, userMarker, userAccuracyCircle;
let isAdmin = false;
let teamId = localStorage.getItem('podchody_player_id') || 'druzyna_' + Math.random().toString(36).substr(2, 9);
localStorage.setItem('podchody_player_id', teamId);

let playerName = '';
let teamAvatar = DEFAULT_AVATARS[0];
let geoGranted = false;
let notifGranted = ('Notification' in window && Notification.permission === 'granted');

let hotspots = [];
let playerHotspotCircles = {};
let currentLat = null, currentLng = null, currentAccuracy = null;
let gpsWatchId = null;
let gpsStatusText = 'Oczekiwanie na zgodę na lokalizację';
let gpsStatusType = 'normal';

// Jednorazowe centrowanie na gracza (nie podąża stale przy kolejnych odczytach GPS)
let centerOnNextGpsFix = false;
let isProgrammaticMove = false;
let awaitingHotspotMapClick = false;

let visibilityMode = DEFAULT_VISIBILITY_MODE;
let adminHotspotLayers = {};
let adminPlayerMarkers = {};
let playerPeerMarkers = {};
let latestTeamsSnapshot = {};
let latestVisibleSnapshot = {};
let editingHotspotId = null;
let tempHotspotImageDataUrl = '';

let insideHotspotIds = new Set();
let currentInsideHotspot = null;

let lastSeenAnnouncementId = localStorage.getItem('azymut9_last_announcement_id') || '';
let currentAnnouncement = null;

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

// ZGODY NA WEJŚCIU
function updatePermissionsUI() {
  const geoPill = document.getElementById('perm-geo-status');
  const notifPill = document.getElementById('perm-notif-status');
  const notifCurrent = ('Notification' in window && Notification.permission === 'granted');
  if (notifCurrent) notifGranted = true;

  if (geoPill) {
    geoPill.textContent = geoGranted ? 'Lokalizacja GPS: zezwolono' : 'Lokalizacja GPS: wymagana';
    geoPill.className = 'perm-pill ' + (geoGranted ? 'granted' : 'pending');
  }
  if (notifPill) {
    notifPill.textContent = notifGranted ? 'Powiadomienia: zezwolono' : 'Powiadomienia: wymagane';
    notifPill.className = 'perm-pill ' + (notifGranted ? 'granted' : 'pending');
  }
}

window.requestLocationPermission = function() {
  if (!navigator.geolocation) {
    alert("Przeglądarka nie obsługuje geolokalizacji GPS.");
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      geoGranted = true;
      currentLat = pos.coords.latitude;
      currentLng = pos.coords.longitude;
      currentAccuracy = pos.coords.accuracy;
      setGpsStatus('Lokalizacja pobrana', 'ok');
      updatePermissionsUI();
    },
    (err) => {
      geoGranted = false;
      updatePermissionsUI();
      alert(err && err.code === 1
        ? "Musisz zezwolić na dostęp do lokalizacji GPS, aby wejść do gry."
        : "Nie udało się pobrać lokalizacji. Spróbuj ponownie.");
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
};

window.requestNotificationPermission = async function() {
  if (!('Notification' in window)) {
    notifGranted = true;
    updatePermissionsUI();
    return;
  }
  if (Notification.permission === 'granted') {
    notifGranted = true;
    updatePermissionsUI();
    return;
  }
  try {
    const res = await Notification.requestPermission();
    notifGranted = (res === 'granted');
    updatePermissionsUI();
    if (!notifGranted) {
      alert("Aby wejść do gry, zezwól na wysyłanie powiadomień w przeglądarce.");
    }
  } catch (_) {
    alert("Nie udało się uzyskać zgody na powiadomienia.");
  }
};

// POWIADOMIENIA I DŹWIĘK
function playAlertTone(freq = 880) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch (_) {}
}

function sendSystemOrPageAlert(title, body, freq = 880) {
  if (navigator.vibrate) {
    try { navigator.vibrate([160, 70, 160]); } catch (_) {}
  }
  playAlertTone(freq);
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification(title, { body }); } catch (_) {}
  }
}

// PROFILOWE DRUŻYNY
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

// MAPA I JEDNORAZOWE CENTROWANIE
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
        radius: accuracy, color: '#38bdf8', weight: 1.5, fillColor: '#38bdf8', fillOpacity: 0.14
      }).addTo(map);
    } else {
      userAccuracyCircle.setLatLng([lat, lng]).setRadius(accuracy);
    }
  }

  if (centerOnNextGpsFix) {
    centerOnNextGpsFix = false;
    isProgrammaticMove = true;
    map.setView([lat, lng], 17, { animate: true });
    setTimeout(() => { isProgrammaticMove = false; }, 250);
  }
}

window.handleLocateButtonClick = function() {
  if (!map) initMap();
  if (currentLat !== null && currentLng !== null) {
    updateUserMapMarker(currentLat, currentLng, currentAccuracy);
    isProgrammaticMove = true;
    map.setView([currentLat, currentLng], 17, { animate: true });
    setTimeout(() => { isProgrammaticMove = false; }, 250);
    if (playerName) syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
    return;
  }
  centerOnNextGpsFix = true;
  requestLocationPermission();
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
  awaitingHotspotMapClick = false;
}

// HOT SPOTY Z FIREBASE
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
        visibility: raw.visibility === 'everyone' ? 'everyone' : 'inside_only',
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
    renderPlayerHotspots();
    updatePlayerHUD();
    evaluateHotspotZones();
  }
}, () => {});

// OGŁOSZENIA ADMINISTRATORA
function applyAnnouncementToPlayerUI(ann) {
  const banner = document.getElementById('announcement-banner');
  const textEl = document.getElementById('announcement-text');
  if (!banner || !textEl) return;

  if (!ann || !ann.text) {
    banner.style.display = 'none';
    textEl.textContent = '';
    return;
  }

  if (!isAdmin && playerName) {
    textEl.textContent = ann.text;
    banner.style.display = 'flex';
  }
}

onValue(ref(db, 'announcement'), (snapshot) => {
  const ann = snapshot.val();
  currentAnnouncement = (ann && ann.text) ? ann : null;

  if (!currentAnnouncement) {
    applyAnnouncementToPlayerUI(null);
    return;
  }

  applyAnnouncementToPlayerUI(currentAnnouncement);

  if (!isAdmin && playerName && currentAnnouncement.id && currentAnnouncement.id !== lastSeenAnnouncementId) {
    lastSeenAnnouncementId = String(currentAnnouncement.id);
    localStorage.setItem('azymut9_last_announcement_id', lastSeenAnnouncementId);
    sendSystemOrPageAlert('Ogłoszenie organizatora • AZYMUT-9', currentAnnouncement.text, 660);
  }
}, () => {});

window.dismissAnnouncementBanner = function() {
  document.getElementById('announcement-banner').style.display = 'none';
};

window.sendAnnouncementToAll = function() {
  if (!isAdmin) {
    alert("Tylko administrator może wysyłać ogłoszenia.");
    return;
  }
  const input = document.getElementById('admin-announcement-input');
  const text = (input ? input.value : '').trim();
  if (!text) {
    alert("Wpisz treść ogłoszenia.");
    return;
  }
  const id = 'ann_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  set(ref(db, 'announcement'), { id, text, sentAt: Date.now() })
    .then(() => {
      input.value = '';
      alert("Ogłoszenie zostało wysłane do wszystkich uczestników.");
    })
    .catch((err) => {
      alert("Nie udało się wysłać ogłoszenia: " + (err && err.message ? err.message : 'sprawdź reguły Firebase'));
    });
};

window.clearAnnouncement = function() {
  if (!isAdmin) return;
  remove(ref(db, 'announcement')).catch(() => {});
};

// WEJŚCIE DO GRY I SESJA
function activatePlayerSession(nameToUse) {
  playerName = nameToUse;
  saveTeamSession();
  centerOnNextGpsFix = true;

  document.getElementById('start-screen').style.display = 'none';
  document.getElementById('secret-admin-btn').style.display = 'none';
  document.getElementById('admin-participants-panel').style.display = 'none';
  document.getElementById('player-hud').style.display = 'block';

  const hudAvatar = document.getElementById('hud-team-avatar');
  if (hudAvatar) hudAvatar.src = teamAvatar;

  applyAnnouncementToPlayerUI(currentAnnouncement);

  initMap();
  renderPlayerHotspots();
  updatePlayerHUD();
  startTrackingGPS();
  listenToVisiblePeersForPlayer();
}

function enterGame() {
  const inputName = document.getElementById('player-name-input').value.trim();
  if (!inputName) {
    alert("Wpisz swój nick lub nazwę drużyny!");
    return;
  }
  if (!geoGranted) {
    alert("Aby wejść do gry, najpierw zezwól na dostęp do lokalizacji GPS.");
    return;
  }
  if (!notifGranted) {
    alert("Aby wejść do gry, najpierw zezwól na powiadomienia.");
    return;
  }
  activatePlayerSession(inputName);
}

window.openTeamAccountModal = function() {
  const inp = document.getElementById('edit-team-nick-input');
  if (inp) inp.value = playerName;
  document.getElementById('team-account-modal').style.display = 'flex';
};

window.saveTeamNickname = function() {
  const inp = document.getElementById('edit-team-nick-input');
  const nextNick = (inp ? inp.value : '').trim();
  if (!nextNick) {
    alert("Nick nie może być pusty.");
    return;
  }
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
  if (!confirm("Czy na pewno chcesz wylogować się z gry?")) return;
  closeModal('team-account-modal');
  cleanupPlayerSessionToLoginScreen();
};

function cleanupPlayerSessionToLoginScreen() {
  playerName = '';
  clearTeamSession();
  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
  }
  clearPlayerHotspotCircles();
  insideHotspotIds.clear();
  currentInsideHotspot = null;
  updateHotspotControlsState();

  remove(ref(db, 'players/' + teamId)).catch(() => {});
  remove(ref(db, 'visible_players/' + teamId)).catch(() => {});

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
  if (visibilityMode === 'all') {
    const publicPayload = {};
    Object.keys(latestTeamsSnapshot).forEach(id => {
      if (isValidTeamRecord(latestTeamsSnapshot[id])) publicPayload[id] = latestTeamsSnapshot[id];
    });
    set(ref(db, 'visible_players'), publicPayload).catch(() => {});
  } else {
    set(ref(db, 'visible_players'), null).catch(() => {});
  }
  renderAdminTeamsMarkers(latestTeamsSnapshot);
};

onValue(ref(db, 'players/' + teamId), (snap) => {
  if (isAdmin || !playerName) return;
  const val = snap.val();
  if (val && val.forceLogout === true) {
    cleanupPlayerSessionToLoginScreen();
    alert("Administrator wylogował Twoją drużynę.");
  }
}, () => {});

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
    setGpsStatus('Brak dostępu do GPS', 'error');
    return;
  }
  if (gpsWatchId !== null) navigator.geolocation.clearWatch(gpsWatchId);

  setGpsStatus('Pobieranie lokalizacji', 'normal');
  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      geoGranted = true;
      currentLat = pos.coords.latitude;
      currentLng = pos.coords.longitude;
      currentAccuracy = pos.coords.accuracy;
      setGpsStatus('Lokalizacja pobrana', 'ok');
      updateUserMapMarker(currentLat, currentLng, currentAccuracy);
      syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
      updatePlayerHUD();
      evaluateHotspotZones();
    },
    (err) => {
      setGpsStatus(err && err.code === 1 ? 'Brak dostępu do GPS' : 'Błąd synchronizacji', 'error');
      updatePlayerHUD();
    },
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 }
  );
}

// WIDOCZNOŚĆ HOT SPOTÓW U GRACZA (DLA KAŻDEGO LUB TYLKO W ŚRODKU)
function clearPlayerHotspotCircles() {
  if (!map) return;
  Object.values(playerHotspotCircles).forEach(c => map.removeLayer(c));
  playerHotspotCircles = {};
}

function shouldShowHotspotToPlayer(hs) {
  if (!hs || Number.isNaN(hs.lat) || Number.isNaN(hs.lng)) return false;
  if (hs.visibility === 'everyone') return true;
  return insideHotspotIds.has(hs.id);
}

function renderPlayerHotspots() {
  if (!map || isAdmin || !playerName) return;

  const visibleIds = new Set();
  hotspots.forEach(hs => {
    if (shouldShowHotspotToPlayer(hs)) {
      visibleIds.add(hs.id);
      if (!playerHotspotCircles[hs.id]) {
        const col = hs.color || '#10b981';
        playerHotspotCircles[hs.id] = L.circle([hs.lat, hs.lng], {
          radius: hs.radius, color: col, weight: 3, fillColor: col, fillOpacity: 0.24
        }).addTo(map);
      } else {
        playerHotspotCircles[hs.id].setLatLng([hs.lat, hs.lng]).setRadius(hs.radius);
      }
    }
  });

  Object.keys(playerHotspotCircles).forEach(id => {
    if (!visibleIds.has(id)) {
      map.removeLayer(playerHotspotCircles[id]);
      delete playerHotspotCircles[id];
    }
  });
}

function evaluateHotspotZones() {
  if (isAdmin || !playerName || currentLat === null || currentLng === null) return;

  const activeById = new Map(hotspots.map(h => [h.id, h]));
  Array.from(insideHotspotIds).forEach(id => {
    if (!activeById.has(id)) insideHotspotIds.delete(id);
  });

  let insideNowList = [];

  hotspots.forEach(hs => {
    if (Number.isNaN(hs.lat) || Number.isNaN(hs.lng)) return;
    const dist = getDistanceMeters(currentLat, currentLng, hs.lat, hs.lng);
    const isInside = dist <= hs.radius;
    const wasInside = insideHotspotIds.has(hs.id);

    if (isInside) {
      insideNowList.push(hs);
      if (!wasInside) {
        insideHotspotIds.add(hs.id);
        currentInsideHotspot = hs;
        showHotspotToast(hs);
        sendSystemOrPageAlert(hs.name || 'Hot Spot', 'Wszedłeś w obszar Hot Spotu.', 880);
      }
    } else if (wasInside) {
      insideHotspotIds.delete(hs.id);
    }
  });

  renderPlayerHotspots();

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

function showHotspotToast(hs) {
  if (!hs || !insideHotspotIds.has(hs.id)) return;
  currentInsideHotspot = hs;
  document.getElementById('toast-hs-name').innerText = hs.name || `Punkt #${hs.order}`;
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
  document.getElementById('details-hs-desc').innerText = hs.description || 'Brak dodatkowej treści wiadomości.';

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
  clueBox.innerText = currentInsideHotspot
    ? `W obszarze Hot Spotu: ${currentInsideHotspot.name}`
    : "Poruszaj się w terenie i obserwuj mapę.";
}

// KOD AWARYJNY HOT SPOTU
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
    currentInsideHotspot = matched;
    renderPlayerHotspots();
    showHotspotToast(matched);
    openHotspotDetailsModal();
  } else {
    alert("Nieprawidłowy kod!");
  }
};

// PANEL ORGANIZATORA + OSOBNY PANEL UCZESTNIKÓW
function activateAdminHUD() {
  isAdmin = true;
  clearPlayerHotspotCircles();
  document.getElementById('start-screen').style.display = 'none';
  document.getElementById('secret-admin-btn').style.display = 'none';
  document.getElementById('player-hud').style.display = 'none';
  document.getElementById('hotspot-toast').style.display = 'none';
  document.getElementById('announcement-banner').style.display = 'none';
  document.getElementById('admin-hud').style.display = 'block';
  document.getElementById('admin-participants-panel').style.display = 'flex';

  const selectEl = document.getElementById('visibility-mode-select');
  if (selectEl) selectEl.value = visibilityMode;

  initMap();
  initAdminFloatingPanel();
  renderAdminHotspots();
  listenToAllPlayers();
}

function initAdminFloatingPanel() {
  const panel = document.getElementById('admin-hud');
  const handle = document.getElementById('admin-drag-handle');
  if (!panel || !handle) return;

  if (localStorage.getItem('podchody_admin_collapsed') === '1') {
    panel.classList.add('collapsed');
    document.getElementById('admin-collapse-btn').innerText = '▸';
  }

  let isDragging = false, offsetX = 0, offsetY = 0;
  handle.addEventListener('mousedown', (e) => {
    if (window.innerWidth <= 900 || e.target.closest('button')) return;
    isDragging = true;
    const rect = panel.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    e.preventDefault();
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging || window.innerWidth <= 900) return;
    panel.style.left = Math.min(Math.max(8, e.clientX - offsetX), window.innerWidth - panel.offsetWidth - 8) + 'px';
    panel.style.top = Math.min(Math.max(8, e.clientY - offsetY), window.innerHeight - panel.offsetHeight - 8) + 'px';
  });

  window.addEventListener('mouseup', () => { isDragging = false; });
}

window.toggleAdminCollapse = function() {
  const panel = document.getElementById('admin-hud');
  const btn = document.getElementById('admin-collapse-btn');
  const isCollapsed = panel.classList.toggle('collapsed');
  btn.innerText = isCollapsed ? '▸' : '▾';
  localStorage.setItem('podchody_admin_collapsed', isCollapsed ? '1' : '0');
};

window.toggleParticipantsPanelCollapse = function() {
  const panel = document.getElementById('admin-participants-panel');
  const btn = document.getElementById('participants-collapse-btn');
  const isCollapsed = panel.classList.toggle('collapsed');
  btn.innerText = isCollapsed ? '▸' : '▾';
};

window.logoutAdmin = function() {
  awaitingHotspotMapClick = false;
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
  } else {
    alert("Błędne hasło administratora!");
  }
}

// HOT SPOTY (ADMIN — DODAWANIE PO KLIKNIĘCIU NA MAPIE + WIDOCZNOŚĆ)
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
      radius: hs.radius, color, weight: 3, fillColor: color, fillOpacity: 0.22
    }).addTo(map).bindTooltip(`#${hs.order} • ${hs.name} (${hs.radius} m)`, { sticky: true });

    const handleIcon = L.divIcon({
      className: '',
      html: `<div class="hotspot-center-handle" style="background:${color};">${hs.order}</div>`,
      iconSize: [24, 24], iconAnchor: [12, 12]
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

function resetAdminStatsText() {
  const statsEl = document.getElementById('admin-stats');
  if (!statsEl) return;
  const validCount = Object.keys(latestTeamsSnapshot).filter(id => isValidTeamRecord(latestTeamsSnapshot[id])).length;
  statsEl.innerText = `Aktywne drużyny: ${validCount} • Tryb: ${visibilityMode === 'all' ? 'Wszyscy' : visibilityMode === 'hidden' ? 'Ukryty' : 'Drużynowy'}`;
}

window.addNewHotspotAtCenter = function() {
  if (!isAdmin) return;
  if (!map) initMap();
  if (!map) return;

  awaitingHotspotMapClick = true;
  if (map.getContainer()) {
    map.getContainer().style.cursor = 'crosshair';
  }

  const statsEl = document.getElementById('admin-stats');
  if (statsEl) {
    statsEl.innerText = 'Kliknij na mapie miejsce, w którym chcesz utworzyć Hot Spot...';
  }

  map.off('click');
  map.once('click', (e) => {
    if (!awaitingHotspotMapClick) return;
    awaitingHotspotMapClick = false;
    if (map.getContainer()) {
      map.getContainer().style.cursor = '';
    }
    resetAdminStatsText();

    const nextOrder = hotspots.length + 1;
    const newHotspot = {
      order: nextOrder,
      name: `Punkt #${nextOrder}`,
      visibility: 'inside_only',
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
      .then(() => {
        openHotspotEditor(newRef.key);
      })
      .catch(() => {
        alert("Błąd zapisu Hot Spotu do Firebase. Sprawdź reguły bazy.");
      });
  });
};

window.openHotspotEditor = function(id) {
  const hs = hotspots.find(item => item.id === id);
  if (!hs) return;

  editingHotspotId = id;
  tempHotspotImageDataUrl = hs.imageUrl || '';

  document.getElementById('edit-hs-title').innerText = `Zarządzanie: ${hs.name}`;
  document.getElementById('edit-hs-coords').innerText = `Współrzędne: ${hs.lat.toFixed(5)}, ${hs.lng.toFixed(5)}`;
  document.getElementById('hs-name').value = hs.name || '';
  document.getElementById('hs-visibility').value = hs.visibility === 'everyone' ? 'everyone' : 'inside_only';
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
  const visibility = document.getElementById('hs-visibility').value === 'everyone' ? 'everyone' : 'inside_only';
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

  const patch = { name, visibility, description, imageUrl, color, order, radius, code };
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
      const visLabel = hs.visibility === 'everyone' ? 'Dla każdego' : 'Tylko w Hot Spotcie';
      const div = document.createElement('div');
      div.style = 'background:#0f172a; border:1px solid #334155; padding:10px 12px; border-radius:12px; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;';
      div.innerHTML = `
        <div style="font-size:0.88rem; flex:1; min-width:180px;">
          <div style="display:flex; align-items:center; gap:6px;">
            <span style="display:inline-block; width:12px; height:12px; border-radius:50%; background:${hs.color};"></span>
            <strong>#${hs.order} ${hs.name}</strong>
          </div>
          <span style="color:#94a3b8; font-size:0.8rem;">${visLabel} • Promień: <b>${hs.radius} m</b> • Kod: <b>${hs.code || '-'}</b>${hs.imageUrl ? ' • Zdjęcie' : ''}</span>
        </div>
        <div style="display:flex; gap:6px;">
          <button type="button" class="btn-secondary btn-xs" onclick="focusHotspotOnMap('${hs.id}')">Pokaż</button>
          <button type="button" class="btn-secondary btn-xs" onclick="closeModal('list-modal'); openHotspotEditor('${hs.id}')">Zarządzaj</button>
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

// UCZESTNICY W PANELU BOCZNYM (TYLKO DLA ADMINA)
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

  const sideCountEl = document.getElementById('side-teams-count');
  if (sideCountEl) sideCountEl.innerText = validIds.length;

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

  if (!awaitingHotspotMapClick) {
    resetAdminStatsText();
  }

  renderSideParticipantsList(validIds, players);
}

function renderSideParticipantsList(validIds, players) {
  const listEl = document.getElementById('side-participants-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  if (validIds.length === 0) {
    listEl.innerHTML = '<p style="color:#94a3b8; font-size:0.82rem;">Brak aktywnych drużyn.</p>';
    return;
  }

  validIds.forEach(id => {
    const p = players[id];
    const teamName = (p.name && String(p.name).trim()) ? String(p.name).trim() : 'Drużyna bez nazwy';
    const lastUpdateText = formatLastUpdate(p.lastSeen);
    const isFresh = Math.max(0, Math.round((Date.now() - p.lastSeen) / 1000)) <= 60;

    const item = document.createElement('div');
    item.style = 'background:#0f172a; border:1px solid #334155; border-radius:11px; padding:8px 10px; margin-bottom:8px;';
    item.innerHTML = `
      <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px;">
        <img src="${p.avatarUrl || DEFAULT_AVATARS[0]}" alt="Profilowe" style="width:32px; height:32px; border-radius:50%; object-fit:cover; border:1.5px solid #34d399;" />
        <div style="flex:1; min-width:0;">
          <div style="font-size:0.85rem; font-weight:700; color:#f8fafc; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${teamName}</div>
          <div style="font-size:0.74rem; color:${isFresh ? '#6ee7b7' : '#fcd34d'};">${isFresh ? 'Online' : 'Brak świeżego GPS'} • ${lastUpdateText}</div>
        </div>
      </div>
      <div style="display:flex; gap:6px;">
        <button type="button" class="btn-secondary btn-xs" style="flex:1;" onclick="focusTeamOnMap('${id}')">Mapa</button>
        <button type="button" class="btn-danger btn-xs" style="flex:1;" onclick="logoutTeamByAdmin('${id}')">Wyloguj</button>
      </div>
    `;
    listEl.appendChild(item);
  });
}

window.logoutTeamByAdmin = function(id) {
  if (!confirm("Wylogować tę drużynę z gry?")) return;
  update(ref(db, 'players/' + id), { forceLogout: true })
    .then(() => setTimeout(() => remove(ref(db, 'players/' + id)), 1500))
    .catch(() => {});
  remove(ref(db, 'visible_players/' + id)).catch(() => {});
};

window.focusTeamOnMap = function(id) {
  const p = latestTeamsSnapshot[id];
  if (!p || !map) return;
  map.setView([p.lat, p.lng], 17, { animate: true });
};

function listenToAllPlayers() {
  onValue(ref(db, 'players'), (snapshot) => {
    latestTeamsSnapshot = snapshot.val() || {};
    renderAdminTeamsMarkers(latestTeamsSnapshot);
    if (visibilityMode === 'all') {
      const publicPayload = {};
      Object.keys(latestTeamsSnapshot).forEach(id => {
        if (isValidTeamRecord(latestTeamsSnapshot[id])) publicPayload[id] = latestTeamsSnapshot[id];
      });
      set(ref(db, 'visible_players'), publicPayload).catch(() => {});
    }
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
        if (parsed.teamId) {
          teamId = parsed.teamId;
          localStorage.setItem('podchody_player_id', teamId);
        }
        if (parsed.teamAvatar) teamAvatar = parsed.teamAvatar;
        geoGranted = true;
        activatePlayerSession(parsed.playerName);
      }
    }
  } catch (_) {}
});
