import { ref, set } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, DEFAULT_AVATARS, state, escapeHtml, hasValidFirebaseConfig } from "./state.js";

export function setGpsStatus(text, type = 'normal') {
  state.gpsStatusText = text;
  state.gpsStatusType = type;
  const el = document.getElementById('gps-status');
  if (el) {
    el.innerText = `Status GPS: ${text}`;
    el.className = 'gps-status-bar' + (type === 'error' ? ' error' : type === 'ok' ? ' ok' : '');
  }
}

export function updatePermissionsUI() {
  const geoPill = document.getElementById('perm-geo-status');
  if (geoPill) {
    geoPill.textContent = state.geoGranted ? 'Lokalizacja GPS: zezwolono' : 'Lokalizacja GPS: wymagana';
    geoPill.className = 'perm-pill ' + (state.geoGranted ? 'granted' : 'pending');
  }
}

window.requestLocationPermission = function() {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.geoGranted = true;
      state.currentLat = pos.coords.latitude;
      state.currentLng = pos.coords.longitude;
      state.currentAccuracy = pos.coords.accuracy;
      setGpsStatus('Lokalizacja pobrana', 'ok');
      updatePermissionsUI();
    },
    () => {
      state.geoGranted = false;
      updatePermissionsUI();
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
};

export function createTeamIcon(avatarSrc, name, borderColor = '#ffffff') {
  const safeSrc = avatarSrc || DEFAULT_AVATARS[0].src;
  return L.divIcon({
    className: '',
    html: `<div class="team-map-avatar-pin" style="border-color:${escapeHtml(borderColor)};" title="${escapeHtml(name || 'Gracz')}"><img src="${safeSrc}" alt="Gracz" /></div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20]
  });
}

export function updateUserMapMarker(lat, lng, accuracy) {
  if (!state.map || typeof lat !== 'number' || typeof lng !== 'number') return;
  const ringColor = state.currentSquadId ? state.currentSquadColor : '#ffffff';
  const icon = createTeamIcon(state.teamAvatar, state.playerName, ringColor);
  if (!state.userMarker) {
    state.userMarker = L.marker([lat, lng], { icon, zIndexOffset: 900 })
      .addTo(state.map)
      .bindTooltip(state.playerName || 'Twoja pozycja', { direction: 'top', offset: [0, -18] });
  } else {
    state.userMarker.setLatLng([lat, lng]).setIcon(icon);
  }

  if (typeof accuracy === 'number' && accuracy > 0 && accuracy < 5000) {
    if (!state.userAccuracyCircle) {
      state.userAccuracyCircle = L.circle([lat, lng], {
        radius: accuracy, color: '#38bdf8', weight: 1.5, fillColor: '#38bdf8', fillOpacity: 0.14
      }).addTo(state.map);
    } else {
      state.userAccuracyCircle.setLatLng([lat, lng]).setRadius(accuracy);
    }
  }
}

export function initMap() {
  if (state.map || typeof L === 'undefined') return;
  state.map = L.map('map', { zoomControl: false }).setView([50.0619, 19.9368], 14);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri', maxZoom: 19
  }).addTo(state.map);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19
  }).addTo(state.map);
  if (state.hooks.cancelAwaitingHotspotMapClick) {
    state.hooks.cancelAwaitingHotspotMapClick();
  }
}

export function syncPlayerLocationToFirebase(lat, lng, accuracy) {
  if (!state.playerName || typeof lat !== 'number' || typeof lng !== 'number' || Number.isNaN(lat) || Number.isNaN(lng)) {
    return Promise.resolve();
  }
  if (!hasValidFirebaseConfig()) {
    setGpsStatus('Błąd synchronizacji', 'error');
    return Promise.resolve();
  }

  const now = Date.now();
  const payload = {
    id: state.playerId,
    squadId: state.currentSquadId || '',
    squadName: state.currentSquadName || '',
    squadCode: state.currentSquadCode || '',
    squadColor: state.currentSquadId ? state.currentSquadColor : '',
    name: state.playerName,
    avatarUrl: state.teamAvatar,
    lat,
    lng,
    accuracy: typeof accuracy === 'number' ? Math.round(accuracy) : null,
    forceLogout: false,
    lastSeen: now,
    updatedAtIso: new Date(now).toISOString()
  };

  const writes = [set(ref(db, 'players/' + state.playerId), payload)];
  if (state.visibilityMode === 'all' || state.visibilityMode === 'team') {
    writes.push(set(ref(db, 'visible_players/' + state.playerId), payload));
  } else {
    writes.push(set(ref(db, 'visible_players/' + state.playerId), null));
  }

  return Promise.all(writes)
    .then(() => setGpsStatus('Lokalizacja zsynchronizowana', 'ok'))
    .catch(() => setGpsStatus('Błąd synchronizacji', 'error'));
}

export function startTrackingGPS() {
  if (!navigator.geolocation) {
    setGpsStatus('Brak GPS', 'error');
    return;
  }
  if (state.gpsWatchId !== null) navigator.geolocation.clearWatch(state.gpsWatchId);

  setGpsStatus('Pobieranie lokalizacji', 'normal');
  state.gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const isFirstFix = (state.currentLat === null && state.currentLng === null);
      state.geoGranted = true;
      state.currentLat = pos.coords.latitude;
      state.currentLng = pos.coords.longitude;
      state.currentAccuracy = pos.coords.accuracy;
      setGpsStatus('Lokalizacja pobrana', 'ok');
      updateUserMapMarker(state.currentLat, state.currentLng, state.currentAccuracy);
      if (isFirstFix && state.map) {
        state.map.setView([state.currentLat, state.currentLng], 17, { animate: true });
      }
      syncPlayerLocationToFirebase(state.currentLat, state.currentLng, state.currentAccuracy);
      if (state.hooks.updatePlayerHUD) state.hooks.updatePlayerHUD();
      if (state.hooks.evaluateHotspotZones) state.hooks.evaluateHotspotZones();
    },
    (err) => {
      setGpsStatus(err && err.code === 1 ? 'Brak dostępu do GPS' : 'Błąd GPS', 'error');
      if (state.hooks.updatePlayerHUD) state.hooks.updatePlayerHUD();
    },
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 }
  );
}

async function requestScreenWakeLock() {
  if (!('wakeLock' in navigator) || state.wakeLockSentinel) return;
  try {
    state.wakeLockSentinel = await navigator.wakeLock.request('screen');
    state.wakeLockSentinel.addEventListener('release', () => {
      state.wakeLockSentinel = null;
    });
  } catch (_) {}
}

export function startBackgroundKeepAlive() {
  requestScreenWakeLock();
  if (state.backgroundKeepAliveTimer) clearInterval(state.backgroundKeepAliveTimer);
  state.backgroundKeepAliveTimer = setInterval(() => {
    if (state.isAdmin || !state.playerName) return;
    if (state.currentLat !== null && state.currentLng !== null) {
      syncPlayerLocationToFirebase(state.currentLat, state.currentLng, state.currentAccuracy);
    }
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          state.currentLat = pos.coords.latitude;
          state.currentLng = pos.coords.longitude;
          state.currentAccuracy = pos.coords.accuracy;
          updateUserMapMarker(state.currentLat, state.currentLng, state.currentAccuracy);
          syncPlayerLocationToFirebase(state.currentLat, state.currentLng, state.currentAccuracy);
          if (state.hooks.evaluateHotspotZones) state.hooks.evaluateHotspotZones();
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 8000 }
      );
    }
  }, 15000);
}

export function stopBackgroundKeepAlive() {
  if (state.backgroundKeepAliveTimer) {
    clearInterval(state.backgroundKeepAliveTimer);
    state.backgroundKeepAliveTimer = null;
  }
  if (state.wakeLockSentinel) {
    state.wakeLockSentinel.release().catch(() => {});
    state.wakeLockSentinel = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !state.isAdmin && state.playerName) {
    requestScreenWakeLock();
    state.lastKothTickAt = Date.now();
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          state.currentLat = pos.coords.latitude;
          state.currentLng = pos.coords.longitude;
          state.currentAccuracy = pos.coords.accuracy;
          updateUserMapMarker(state.currentLat, state.currentLng, state.currentAccuracy);
          syncPlayerLocationToFirebase(state.currentLat, state.currentLng, state.currentAccuracy);
          if (state.hooks.updatePlayerHUD) state.hooks.updatePlayerHUD();
          if (state.hooks.evaluateHotspotZones) state.hooks.evaluateHotspotZones();
        },
        () => {},
        { enableHighAccuracy: true, timeout: 8000 }
      );
    }
  }
});

function centerMapOnceOnCurrentLocation() {
  if (!state.map) initMap();
  if (state.currentLat !== null && state.currentLng !== null) {
    updateUserMapMarker(state.currentLat, state.currentLng, state.currentAccuracy);
    state.map.setView([state.currentLat, state.currentLng], 17, { animate: true });
    if (state.playerName) syncPlayerLocationToFirebase(state.currentLat, state.currentLng, state.currentAccuracy);
    return;
  }
  if (!navigator.geolocation) {
    setGpsStatus('Brak GPS', 'error');
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.geoGranted = true;
      state.currentLat = pos.coords.latitude;
      state.currentLng = pos.coords.longitude;
      state.currentAccuracy = pos.coords.accuracy;
      setGpsStatus('Lokalizacja pobrana', 'ok');
      updateUserMapMarker(state.currentLat, state.currentLng, state.currentAccuracy);
      state.map.setView([state.currentLat, state.currentLng], 17, { animate: true });
      if (state.playerName) syncPlayerLocationToFirebase(state.currentLat, state.currentLng, state.currentAccuracy);
      if (state.hooks.updatePlayerHUD) state.hooks.updatePlayerHUD();
      if (state.hooks.evaluateHotspotZones) state.hooks.evaluateHotspotZones();
    },
    () => setGpsStatus('Błąd GPS', 'error'),
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

window.handleLocateButtonClick = function() {
  centerMapOnceOnCurrentLocation();
};
