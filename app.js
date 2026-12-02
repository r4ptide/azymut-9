import { ref, set, push, onValue, remove, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, firebaseConfig, ADMIN_PASSWORD, DEFAULT_VISIBILITY_MODE } from "./firebase-config.js";

const HOTSPOT_PALETTE = [
  "#10b981", "#3b82f6", "#f59e0b", "#ec4899",
  "#8b5cf6", "#06b6d4", "#f97316", "#84cc16"
];

let map, userMarker, userAccuracyCircle;
let isAdmin = false;
let teamId = localStorage.getItem('podchody_player_id') || 'druzyna_' + Math.random().toString(36).substr(2, 9);
localStorage.setItem('podchody_player_id', teamId);

let playerName = '';
let hotspots = [];
let currentLat = null, currentLng = null, currentAccuracy = null;
let gpsWatchId = null;
let gpsStatusText = 'Oczekiwanie na zgodę na lokalizację';
let gpsStatusType = 'normal';
let isFirebaseConnected = false;
let followUserLocation = true;
let isProgrammaticMove = false;

let visibilityMode = DEFAULT_VISIBILITY_MODE;
let adminHotspotLayers = {};
let adminPlayerMarkers = {};
let playerPeerMarkers = {};
let latestTeamsSnapshot = {};
let latestVisibleSnapshot = {};
let editingHotspotId = null;
let tempUploadedImageDataUrl = null;

let insideHotspotIds = new Set();
let activeToastHotspot = null;

function updateLocateButtonUI(isLocating = false) {
  const btn = document.getElementById('gmaps-locate-btn');
  if (!btn) return;
  btn.classList.toggle('following', followUserLocation);
  btn.classList.toggle('locating', isLocating);
}

function updateUserMapMarker(lat, lng, accuracy) {
  if (!map || typeof lat !== 'number' || typeof lng !== 'number') return;

  const label = playerName ? `${playerName} (Twoja drużyna)` : 'Twoja pozycja';
  if (!userMarker) {
    userMarker = L.circleMarker([lat, lng], {
      radius: 10,
      fillColor: '#1a73e8',
      color: '#ffffff',
      weight: 3,
      fillOpacity: 1
    }).addTo(map)
      .bindTooltip(playerName || 'Twoja pozycja', { direction: 'top', offset: [0, -8] })
      .bindPopup(label);
  } else {
    userMarker.setLatLng([lat, lng]);
  }

  if (typeof accuracy === 'number' && accuracy > 0 && accuracy < 5000) {
    if (!userAccuracyCircle) {
      userAccuracyCircle = L.circle([lat, lng], {
        radius: accuracy,
        color: '#1a73e8',
        weight: 1,
        fillColor: '#1a73e8',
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
    if (playerName) {
      syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
    }
    return;
  }

  if (!isSecureContextForGeo()) {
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
      if (playerName) {
        syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
      }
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

function isSecureContextForGeo() {
  return window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
}

function hasValidFirebaseConfig() {
  return Boolean(
    firebaseConfig &&
    firebaseConfig.databaseURL &&
    !firebaseConfig.databaseURL.includes('TWOJ_PROJEKT')
  );
}

function rebuildVisiblePlayersInFirebase(mode, playersMap) {
  if (!hasValidFirebaseConfig()) return;
  const players = playersMap || {};

  if (mode === 'all') {
    const publicPayload = {};
    Object.keys(players).forEach(id => {
      if (isValidTeamRecord(players[id])) {
        publicPayload[id] = players[id];
      }
    });
    set(ref(db, 'visible_players'), publicPayload).catch(() => {});
  } else {
    set(ref(db, 'visible_players'), null).catch(() => {});
  }
}

onValue(ref(db, 'visibilityMode'), (snap) => {
  const val = snap.val();
  if (val === 'all' || val === 'team' || val === 'hidden') {
    visibilityMode = val;
  } else {
    visibilityMode = DEFAULT_VISIBILITY_MODE;
    if (hasValidFirebaseConfig()) {
      set(ref(db, 'visibilityMode'), visibilityMode).catch(() => {});
    }
  }

  const selectEl = document.getElementById('visibility-mode-select');
  if (selectEl && selectEl.value !== visibilityMode) {
    selectEl.value = visibilityMode;
  }

  renderPlayerPeerMarkers(latestVisibleSnapshot);
}, () => {});

window.changeVisibilityMode = function(newMode) {
  if (!isAdmin) return;
  if (!['team', 'all', 'hidden'].includes(newMode)) return;
  visibilityMode = newMode;
  if (hasValidFirebaseConfig()) {
    set(ref(db, 'visibilityMode'), visibilityMode).catch(() => {});
    rebuildVisiblePlayersInFirebase(visibilityMode, latestTeamsSnapshot);
  }
  renderAdminTeamsMarkers(latestTeamsSnapshot);
};

onValue(ref(db, '.info/connected'), (snap) => {
  const connected = Boolean(snap.val());
  const wasDisconnected = !isFirebaseConnected && connected;
  isFirebaseConnected = connected;

  if (playerName && currentLat !== null && currentLng !== null) {
    if (!connected) {
      setGpsStatus('Błąd synchronizacji', 'error');
    } else if (wasDisconnected) {
      syncPlayerLocationToFirebase(currentLat, currentLng, currentAccuracy);
    }
  }
}, () => {
  isFirebaseConnected = false;
  if (playerName) {
    setGpsStatus('Błąd synchronizacji', 'error');
  }
});

function initMap() {
  if (map) return;
  if (typeof L === 'undefined') {
    alert("Nie udało się załadować mapy (Leaflet). Sprawdź połączenie internetowe.");
    return;
  }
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
        name: raw.name || raw.title || `Punkt #${raw.order || idx + 1}`,
        shortMessage: raw.shortMessage || raw.hint || "Zbliżono się do punktu terenowego.",
        description: raw.description || raw.reward || "",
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

function enterGame() {
  const inputName = document.getElementById('player-name-input').value.trim();
  if (!inputName) {
    alert("Wpisz nazwę swojej drużyny!");
    return;
  }
  playerName = inputName;
  followUserLocation = true;
  document.getElementById('start-screen').style.display = 'none';
  document.getElementById('secret-admin-btn').style.display = 'none';
  document.getElementById('player-hud').style.display = 'block';
  document.getElementById('gmaps-locate-btn').style.display = 'flex';
  updateLocateButtonUI(true);

  initMap();
  setGpsStatus('Oczekiwanie na zgodę na lokalizację', 'normal');
  updatePlayerHUD();
  startTrackingGPS();
  listenToVisiblePeersForPlayer();
}

function syncPlayerLocationToFirebase(lat, lng, accuracy) {
  if (typeof lat !== 'number' || typeof lng !== 'number' || Number.isNaN(lat) || Number.isNaN(lng)) {
    setGpsStatus('Błąd synchronizacji', 'error');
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
    lat: lat,
    lng: lng,
    accuracy: typeof accuracy === 'number' ? Math.round(accuracy) : null,
    gpsStatus: 'Aktywny GPS',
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
    .then(() => {
      setGpsStatus('Lokalizacja zsynchronizowana', 'ok');
    })
    .catch(() => {
      setGpsStatus('Błąd synchronizacji', 'error');
    });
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
    const lastUpdateText = formatLastUpdate(p.lastSeen);
    const tooltipText = `🏃 ${peerName} (${lastUpdateText})`;

    if (playerPeerMarkers[id]) {
      playerPeerMarkers[id].setLatLng([p.lat, p.lng]).setTooltipContent(tooltipText);
    } else {
      playerPeerMarkers[id] = L.circleMarker([p.lat, p.lng], {
        radius: 9,
        fillColor: '#f59e0b',
        color: '#ffffff',
        weight: 2,
        fillOpacity: 0.9
      }).addTo(map).bindTooltip(tooltipText, { direction: 'top', offset: [0, -8] });
    }
  });
}

function startTrackingGPS() {
  if (!isSecureContextForGeo()) {
    updateLocateButtonUI(false);
    setGpsStatus('Brak dostępu do GPS (wymagane HTTPS)', 'error');
    return;
  }

  if (!navigator.geolocation) {
    updateLocateButtonUI(false);
    setGpsStatus('Brak dostępu do GPS', 'error');
    return;
  }

  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
  }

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
      if (err && err.code === 1) {
        setGpsStatus('Brak dostępu do GPS', 'error');
      } else {
        setGpsStatus('Błąd synchronizacji', 'error');
      }
      updatePlayerHUD();
    },
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 }
  );
}

function evaluateHotspotZones() {
  if (isAdmin || !playerName) return;
  if (currentLat === null || currentLng === null) return;

  const activeIds = new Set(hotspots.map(h => h.id));
  Array.from(insideHotspotIds).forEach(id => {
    if (!activeIds.has(id)) insideHotspotIds.delete(id);
  });

  hotspots.forEach(hs => {
    if (Number.isNaN(hs.lat) || Number.isNaN(hs.lng)) return;
    const dist = getDistanceMeters(currentLat, currentLng, hs.lat, hs.lng);
    const isInside = dist <= hs.radius;
    const wasInside = insideHotspotIds.has(hs.id);

    if (isInside && !wasInside) {
      insideHotspotIds.add(hs.id);
      showHotspotBottomToast(hs);
    } else if (!isInside && wasInside) {
      insideHotspotIds.delete(hs.id);
    }
  });
}

function showHotspotBottomToast(hs) {
  activeToastHotspot = hs;
  document.getElementById('toast-hs-name').innerText = hs.name || `Punkt #${hs.order}`;
  document.getElementById('toast-hs-short').innerText = hs.shortMessage || 'Dotarłeś do obszaru Hot Spotu.';
  document.getElementById('hotspot-toast').style.display = 'flex';
}

window.dismissHotspotToast = function() {
  document.getElementById('hotspot-toast').style.display = 'none';
};

window.openHotspotDetailsModal = function() {
  if (!activeToastHotspot) return;
  const hs = activeToastHotspot;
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

  if (currentLat !== null && currentLng !== null) {
    distBox.innerText = `GPS: ${currentLat.toFixed(4)}, ${currentLng.toFixed(4)}`;
  } else {
    distBox.innerText = 'Dystans: --';
  }

  stageBadge.innerText = `Drużyna: ${playerName || 'Aktywna'}`;

  if (hotspots.length === 0) {
    clueBox.innerText = "Lokalizacja działa niezależnie od trasy. Eksploruj teren — powiadomienie pojawi się po wejściu w obszar Hot Spotu.";
  } else {
    clueBox.innerText = `Aktywne obszary w terenie: ${hotspots.length}. Po wejściu w Hot Spot na dole ekranu pojawi się powiadomienie.`;
  }
}

window.openCodeModal = function() {
  document.getElementById('manual-code-input').value = '';
  document.getElementById('code-modal').style.display = 'flex';
};

window.checkManualCode = function() {
  const entered = document.getElementById('manual-code-input').value.trim().toUpperCase();
  if (!entered) return;

  const matched = hotspots.find(h => h.code && h.code.toUpperCase() === entered);
  if (matched) {
    closeModal('code-modal');
    insideHotspotIds.add(matched.id);
    showHotspotBottomToast(matched);
    openHotspotDetailsModal();
  } else {
    alert("Nieprawidłowy kod awaryjny!");
  }
};

function initAdminFloatingPanel() {
  const panel = document.getElementById('admin-hud');
  const handle = document.getElementById('admin-drag-handle');
  if (!panel || !handle) return;

  const savedCollapsed = localStorage.getItem('podchody_admin_collapsed') === '1';
  if (savedCollapsed) {
    panel.classList.add('collapsed');
    document.getElementById('admin-collapse-btn').innerText = '▸';
  }

  const savedPos = localStorage.getItem('podchody_admin_pos');
  if (savedPos && window.innerWidth > 768) {
    try {
      const parsed = JSON.parse(savedPos);
      if (typeof parsed.left === 'number' && typeof parsed.top === 'number') {
        const maxLeft = Math.max(8, window.innerWidth - 320);
        const maxTop = Math.max(8, window.innerHeight - 80);
        panel.style.left = Math.min(Math.max(8, parsed.left), maxLeft) + 'px';
        panel.style.top = Math.min(Math.max(8, parsed.top), maxTop) + 'px';
      }
    } catch (_) {}
  }

  let isDragging = false;
  let offsetX = 0;
  let offsetY = 0;

  handle.addEventListener('mousedown', (e) => {
    if (window.innerWidth <= 768) return;
    if (e.target.closest('button')) return;
    isDragging = true;
    const rect = panel.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    e.preventDefault();
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging || window.innerWidth <= 768) return;
    const maxLeft = Math.max(8, window.innerWidth - panel.offsetWidth - 8);
    const maxTop = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
    const nextLeft = Math.min(Math.max(8, e.clientX - offsetX), maxLeft);
    const nextTop = Math.min(Math.max(8, e.clientY - offsetY), maxTop);
    panel.style.left = nextLeft + 'px';
    panel.style.top = nextTop + 'px';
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
      color: color,
      weight: 3,
      fillColor: color,
      fillOpacity: 0.24
    }).addTo(map);

    circle.bindTooltip(`#${hs.order} • ${hs.name} (${hs.radius} m)`, { sticky: true });

    const handleIcon = L.divIcon({
      className: '',
      html: `<div class="hotspot-center-handle" style="background:${color};" title="Przeciągnij środek okręgu">${hs.order}</div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12]
    });

    const centerHandle = L.marker([hs.lat, hs.lng], {
      icon: handleIcon,
      draggable: true
    }).addTo(map);

    centerHandle.on('drag', (ev) => {
      const pos = ev.target.getLatLng();
      circle.setLatLng(pos);
    });

    centerHandle.on('dragend', (ev) => {
      const pos = ev.target.getLatLng();
      update(ref(db, 'hotspots/' + hs.id), { lat: pos.lat, lng: pos.lng });
      if (editingHotspotId === hs.id) {
        document.getElementById('hs-lat').value = pos.lat.toFixed(5);
        document.getElementById('hs-lng').value = pos.lng.toFixed(5);
        document.getElementById('edit-hs-coords').innerText =
          `Współrzędne: ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`;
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
  const autoColor = HOTSPOT_PALETTE[(nextOrder - 1) % HOTSPOT_PALETTE.length];

  const newHotspot = {
    order: nextOrder,
    name: `Punkt #${nextOrder}`,
    shortMessage: "Zbliżyłeś się do oznaczonego obszaru gry!",
    description: "Opis zadania lub historia tego miejsca.",
    imageUrl: "",
    color: autoColor,
    radius: 30,
    code: randomCode(6),
    lat: center.lat,
    lng: center.lng
  };

  const newRef = push(ref(db, 'hotspots'));
  set(newRef, newHotspot)
    .then(() => {
      openHotspotEditor(newRef.key);
    })
    .catch(() => {
      alert("Błąd zapisu Hot Spotu do Firebase. Sprawdź reguły bazy.");
    });
};

window.openHotspotEditor = function(id) {
  const hs = hotspots.find(item => item.id === id);
  if (!hs) return;

  editingHotspotId = id;
  tempUploadedImageDataUrl = hs.imageUrl || '';

  document.getElementById('edit-hs-title').innerText = `Edycja: ${hs.name}`;
  document.getElementById('edit-hs-coords').innerText =
    `Współrzędne: ${hs.lat.toFixed(5)}, ${hs.lng.toFixed(5)}`;
  document.getElementById('hs-name').value = hs.name || '';
  document.getElementById('hs-short-msg').value = hs.shortMessage || '';
  document.getElementById('hs-description').value = hs.description || '';
  document.getElementById('hs-image-url').value = hs.imageUrl && !hs.imageUrl.startsWith('data:') ? hs.imageUrl : '';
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
  document.getElementById('hs-radius').value = hs.radius;
  document.getElementById('hs-radius-label').innerText = `${hs.radius} m`;
  document.getElementById('hs-lat').value = hs.lat.toFixed(5);
  document.getElementById('hs-lng').value = hs.lng.toFixed(5);
  document.getElementById('hs-code').value = hs.code || '';

  document.getElementById('edit-hotspot-modal').style.display = 'flex';
};

window.handleHotspotImageFile = function(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    tempUploadedImageDataUrl = reader.result;
    document.getElementById('hs-image-url').value = '';
    const previewImg = document.getElementById('hs-image-preview');
    previewImg.src = tempUploadedImageDataUrl;
    document.getElementById('hs-image-preview-wrap').style.display = 'block';
  };
  reader.readAsDataURL(file);
};

window.clearHotspotImage = function() {
  tempUploadedImageDataUrl = '';
  document.getElementById('hs-image-url').value = '';
  document.getElementById('hs-image-file').value = '';
  document.getElementById('hs-image-preview-wrap').style.display = 'none';
  document.getElementById('hs-image-preview').removeAttribute('src');
};

window.previewHotspotStyle = function() {
  const val = Math.min(500, Math.max(5, parseInt(document.getElementById('hs-radius').value, 10) || 30));
  const color = document.getElementById('hs-color').value || '#10b981';
  document.getElementById('hs-radius-label').innerText = `${val} m`;

  if (editingHotspotId && adminHotspotLayers[editingHotspotId]?.circle) {
    adminHotspotLayers[editingHotspotId].circle.setRadius(val);
    adminHotspotLayers[editingHotspotId].circle.setStyle({ color, fillColor: color });
  }
};

window.previewHotspotPosition = function() {
  if (!editingHotspotId) return;
  const lat = parseFloat(document.getElementById('hs-lat').value);
  const lng = parseFloat(document.getElementById('hs-lng').value);
  if (Number.isNaN(lat) || Number.isNaN(lng)) return;

  const layerPair = adminHotspotLayers[editingHotspotId];
  if (layerPair?.circle) layerPair.circle.setLatLng([lat, lng]);
  if (layerPair?.centerHandle) layerPair.centerHandle.setLatLng([lat, lng]);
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
  const imageUrl = typedUrl || tempUploadedImageDataUrl || '';
  const color = document.getElementById('hs-color').value || '#10b981';
  const order = parseInt(document.getElementById('hs-order').value, 10) || 1;
  const radius = Math.min(500, Math.max(5, parseInt(document.getElementById('hs-radius').value, 10) || 30));
  const lat = parseFloat(document.getElementById('hs-lat').value);
  const lng = parseFloat(document.getElementById('hs-lng').value);
  const code = document.getElementById('hs-code').value.trim().toUpperCase();

  if (!name) {
    alert("Wpisz nazwę Hot Spotu!");
    return;
  }

  const patch = {
    name,
    shortMessage: shortMessage || "Odkryto punkt terenowy!",
    description,
    imageUrl,
    color,
    order,
    radius,
    code
  };

  if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
    patch.lat = lat;
    patch.lng = lng;
  }

  update(ref(db, 'hotspots/' + editingHotspotId), patch);
  closeModal('edit-hotspot-modal');
};

window.toggleHotspotList = function() {
  const container = document.getElementById('hotspots-list-container');
  container.innerHTML = '';

  if (hotspots.length === 0) {
    container.innerHTML = '<p style="color:#94a3b8;">Brak utworzonych Hot Spotów. Kliknij „Dodaj nowy punkt”, aby utworzyć pierwszy okrąg.</p>';
  } else {
    hotspots.forEach(hs => {
      const div = document.createElement('div');
      div.style = 'background:#0f172a; border:1px solid #334155; padding:10px 12px; border-radius:12px; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;';
      div.innerHTML = `
        <div style="font-size:0.88rem; min-width:190px; flex:1;">
          <div style="display:flex; align-items:center; gap:6px;">
            <span style="display:inline-block; width:12px; height:12px; border-radius:50%; background:${hs.color};"></span>
            <strong style="color:#f8fafc;">#${hs.order} ${hs.name}</strong>
          </div>
          <span style="color:#94a3b8; font-size:0.8rem;">Promień: <b>${hs.radius} m</b> • Kod: <b>${hs.code || '-'}</b>${hs.imageUrl ? ' • 🖼️ Zdjęcie' : ''}</span>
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
  map.setView([hs.lat, hs.lng], 17, { animate: true });
};

window.deleteHotspot = function(id) {
  if (!confirm("Czy na pewno usunąć ten Hot Spot?")) return;
  remove(ref(db, 'hotspots/' + id));
  closeModal('list-modal');
};

function formatLastUpdate(lastSeen) {
  if (typeof lastSeen !== 'number' || Number.isNaN(lastSeen)) return 'brak danych';
  const elapsedSec = Math.max(0, Math.round((Date.now() - lastSeen) / 1000));
  const clockText = new Date(lastSeen).toLocaleTimeString('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
  if (elapsedSec < 60) return `${clockText} (${elapsedSec} s temu)`;
  const elapsedMin = Math.floor(elapsedSec / 60);
  return `${clockText} (${elapsedMin} min temu)`;
}

function isValidTeamRecord(p) {
  return Boolean(
    p &&
    typeof p.lat === 'number' &&
    typeof p.lng === 'number' &&
    !Number.isNaN(p.lat) &&
    !Number.isNaN(p.lng) &&
    typeof p.lastSeen === 'number' &&
    !Number.isNaN(p.lastSeen)
  );
}

function getVisibilityLabel(mode) {
  if (mode === 'all') return 'Wszyscy';
  if (mode === 'hidden') return 'Ukryty';
  return 'Drużynowy';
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
    const tooltipText = `🏃 ${teamName} (${lastUpdateText})`;
    const popupHtml = `
      <div style="min-width:170px;">
        <b>🏃 ${teamName}</b><br>
        Status: ${p.gpsStatus || 'Aktywny GPS'}<br>
        Aktualizacja: <b>${lastUpdateText}</b><br>
        Dokładność GPS: ${typeof p.accuracy === 'number' ? `±${p.accuracy} m` : 'b/d'}
      </div>
    `;

    if (adminPlayerMarkers[id]) {
      adminPlayerMarkers[id]
        .setLatLng([p.lat, p.lng])
        .setTooltipContent(tooltipText)
        .setPopupContent(popupHtml);
    } else {
      adminPlayerMarkers[id] = L.circleMarker([p.lat, p.lng], {
        radius: 10,
        fillColor: '#ef4444',
        color: '#ffffff',
        weight: 2,
        fillOpacity: 0.92
      })
        .addTo(map)
        .bindTooltip(tooltipText, { direction: 'top', offset: [0, -8] })
        .bindPopup(popupHtml);
    }
  });

  const statsEl = document.getElementById('admin-stats');
  if (statsEl) {
    statsEl.innerText =
      `Aktywne drużyny: ${validIds.length} • Tryb: ${getVisibilityLabel(visibilityMode)} • Przeciągnij środek okręgu, aby przesunąć Hot Spot.`;
  }
}

window.openParticipantsModal = function() {
  const container = document.getElementById('participants-list-container');
  container.innerHTML = '';

  const validIds = Object.keys(latestTeamsSnapshot).filter(id => isValidTeamRecord(latestTeamsSnapshot[id]));
  document.getElementById('modal-teams-count').innerText = validIds.length;

  if (validIds.length === 0) {
    container.innerHTML = '<p style="color:#94a3b8;">Brak aktywnych drużyn z zsynchronizowaną lokalizacją.</p>';
  } else {
    validIds.forEach(id => {
      const p = latestTeamsSnapshot[id];
      const teamName = (p.name && String(p.name).trim()) ? String(p.name).trim() : 'Drużyna bez nazwy';
      const lastUpdateText = formatLastUpdate(p.lastSeen);
      const elapsedSec = Math.max(0, Math.round((Date.now() - p.lastSeen) / 1000));
      const isFresh = elapsedSec <= 60;

      const row = document.createElement('div');
      row.style = 'background:#0f172a; border:1px solid #334155; padding:10px 12px; border-radius:12px; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;';
      row.innerHTML = `
        <div style="font-size:0.88rem;">
          <strong style="color:#f8fafc;">🏃 ${teamName}</strong>
          <span style="margin-left:6px; font-size:0.76rem; padding:2px 8px; border-radius:999px; background:${isFresh ? 'rgba(16,185,129,0.2)' : 'rgba(245,158,11,0.2)'}; color:${isFresh ? '#6ee7b7' : '#fcd34d'};">
            ${isFresh ? 'Online' : 'Brak świeżego odczytu'}
          </span><br>
          <span style="color:#94a3b8; font-size:0.8rem;">Ostatnia aktualizacja: <b>${lastUpdateText}</b></span>
        </div>
        <button type="button" class="btn-secondary btn-xs" onclick="focusTeamOnMap('${id}')">Pokaż na mapie</button>
      `;
      container.appendChild(row);
    });
  }

  document.getElementById('participants-modal').style.display = 'flex';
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
    if (isAdmin) {
      renderAdminTeamsMarkers(latestTeamsSnapshot);
    }
  }, 5000);
}

window.clearPlayers = function() {
  if (confirm("Czy na pewno usunąć bieżące pozycje graczy z mapy? (Hot Spoty pozostaną nietknięte)")) {
    remove(ref(db, 'players'));
    remove(ref(db, 'visible_players'));
  }
};

function randomCode(length) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;

  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

window.closeModal = function(id) {
  document.getElementById(id).style.display = 'none';
  if (id === 'edit-hotspot-modal') {
    editingHotspotId = null;
    tempUploadedImageDataUrl = null;
  }
};

// Bezpośrednie podpięcie głównych przycisków po załadowaniu DOM
window.enterGame = enterGame;
window.openAdminLogin = openAdminLogin;
window.verifyAdmin = verifyAdmin;

document.addEventListener('DOMContentLoaded', () => {
  const enterBtn = document.getElementById('enter-game-btn');
  const adminBtn = document.getElementById('secret-admin-btn');
  const verifyBtn = document.getElementById('verify-admin-btn');
  const passInput = document.getElementById('admin-pass-input');
  const nameInput = document.getElementById('player-name-input');

  if (enterBtn) enterBtn.addEventListener('click', enterGame);
  if (adminBtn) adminBtn.addEventListener('click', openAdminLogin);
  if (verifyBtn) verifyBtn.addEventListener('click', verifyAdmin);
  if (passInput) {
    passInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') verifyAdmin();
    });
  }
  if (nameInput) {
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') enterGame();
    });
  }
});
