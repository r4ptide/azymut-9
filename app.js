import { ref, onValue, remove } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, ADMIN_PASSWORD, HOTSPOT_PALETTE, SESSION_STORAGE_KEY, state, registerHooks, roundPts, saveTeamSession, clearTeamSession, initSharedListeners } from "./state.js";
import { setGpsStatus, updatePermissionsUI, updateUserMapMarker, initMap, syncPlayerLocationToFirebase, startTrackingGPS, startBackgroundKeepAlive, stopBackgroundKeepAlive } from "./map-gps.js";
import { openAdminLogin, verifyAdmin, cancelAwaitingHotspotMapClick, activateAdminHUD, renderAdminHotspots, renderHotspotsListContainer, renderBulkDeleteHotspotsList, renderAdminTeamsMarkers, isValidTeamRecord } from "./admin.js";
import { refreshMyScoreBadge, refreshTeamMembershipUI, renderLeaderboards, renderAvatarPicker, listenToPeersForPlayer, startKothScoringLoop } from "./teams-ranking.js";
import { clearPlayerHotspotLayers, evaluateHotspotZones, updateHotspotControlsState, showHotspotToast, openHotspotDetailsModal, updatePlayerHUD, startCtfCaptureLoop, renderEditorMediaPreview } from "./gamemode-ctf.js";

registerHooks({
  cancelAwaitingHotspotMapClick,
  renderLeaderboards,
  updatePlayerHUD,
  evaluateHotspotZones,
  renderEditorMediaPreview
});

onValue(ref(db, 'hotspots'), (snapshot) => {
  const data = snapshot.val();
  state.hotspots = [];
  if (data) {
    Object.keys(data).forEach((key, idx) => {
      const raw = data[key];
      state.hotspots.push({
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
        description: raw.description || "",
        imageUrl: raw.imageUrl || "",
        color: raw.color || HOTSPOT_PALETTE[idx % HOTSPOT_PALETTE.length],
        radius: Number(raw.radius) || 30,
        code: raw.code || "",
        lat: Number(raw.lat),
        lng: Number(raw.lng)
      });
    });
    state.hotspots.sort((a, b) => a.order - b.order);
  }

  const hsCountEl = document.getElementById('hs-count');
  if (hsCountEl) hsCountEl.innerText = state.hotspots.length;

  const activeIds = new Set(state.hotspots.map(h => h.id));
  Array.from(state.selectedHotspotIdsForDelete).forEach(id => {
    if (!activeIds.has(id)) state.selectedHotspotIdsForDelete.delete(id);
  });
  renderBulkDeleteHotspotsList();
  renderHotspotsListContainer();

  if (state.isAdmin) {
    renderAdminHotspots();
  } else if (state.playerName) {
    updatePlayerHUD();
    evaluateHotspotZones();
  }
}, () => {});

onValue(ref(db, 'scores'), (snapshot) => {
  state.latestScoresSnapshot = snapshot.val() || {};
  refreshMyScoreBadge();
  refreshTeamMembershipUI();
  renderLeaderboards();
}, () => {});

onValue(ref(db, 'visibilityMode'), (snap) => {
  const val = snap.val();
  state.visibilityMode = (val === 'all' || val === 'team' || val === 'hidden') ? val : state.visibilityMode;
  const selectEl = document.getElementById('visibility-mode-select');
  if (selectEl && selectEl.value !== state.visibilityMode) selectEl.value = state.visibilityMode;
  if (state.hooks.renderPlayerPeerMarkers) state.hooks.renderPlayerPeerMarkers();
}, () => {});

onValue(ref(db, 'teams'), (snapshot) => {
  state.latestTeamsDirectory = snapshot.val() || {};
  if (state.currentSquadId) {
    if (state.latestTeamsDirectory[state.currentSquadId]) {
      state.currentSquadName = state.latestTeamsDirectory[state.currentSquadId].name || state.currentSquadName;
      state.currentSquadCode = state.latestTeamsDirectory[state.currentSquadId].code || state.currentSquadCode;
      state.currentSquadColor = state.latestTeamsDirectory[state.currentSquadId].color || state.currentSquadColor;
      localStorage.setItem('azymut9_squad_name', state.currentSquadName);
      localStorage.setItem('azymut9_squad_code', state.currentSquadCode);
      localStorage.setItem('azymut9_squad_color', state.currentSquadColor);
      saveTeamSession();
    } else if (Object.keys(state.latestTeamsDirectory).length > 0 || !state.isAdmin) {
      state.currentSquadId = '';
      state.currentSquadName = '';
      state.currentSquadCode = '';
      state.currentSquadColor = '#3b82f6';
      localStorage.removeItem('azymut9_squad_id');
      localStorage.removeItem('azymut9_squad_name');
      localStorage.removeItem('azymut9_squad_code');
      localStorage.removeItem('azymut9_squad_color');
      saveTeamSession();
    }
    refreshTeamMembershipUI();
    if (state.currentLat !== null && state.currentLng !== null) {
      updateUserMapMarker(state.currentLat, state.currentLng, state.currentAccuracy);
    }
  }
  if (!state.isAdmin && state.playerName) {
    if (state.hooks.renderPlayerPeerMarkers) state.hooks.renderPlayerPeerMarkers();
    evaluateHotspotZones();
  }
  if (state.isAdmin) {
    renderAdminHotspots();
    renderAdminTeamsMarkers(state.latestPlayersSnapshot);
  }
  renderLeaderboards();
}, () => {});

onValue(ref(db, 'players/' + state.playerId), (snap) => {
  if (state.isAdmin || !state.playerName) return;
  const val = snap.val();
  if (!val) return;
  if (val.forceLogout === true) {
    cleanupPlayerSessionToLoginScreen();
    return;
  }
  const serverSquadId = val.squadId || '';
  const serverSquadName = val.squadName || '';
  const serverSquadCode = val.squadCode || '';
  const dirColor = serverSquadId && state.latestTeamsDirectory[serverSquadId]?.color ? state.latestTeamsDirectory[serverSquadId].color : '';
  const serverSquadColor = dirColor || val.squadColor || '#3b82f6';

  if (
    serverSquadId !== state.currentSquadId ||
    serverSquadName !== state.currentSquadName ||
    serverSquadCode !== state.currentSquadCode ||
    serverSquadColor !== state.currentSquadColor
  ) {
    state.currentSquadId = serverSquadId;
    state.currentSquadName = serverSquadName;
    state.currentSquadCode = serverSquadCode;
    state.currentSquadColor = serverSquadColor;
    if (state.currentSquadId) {
      localStorage.setItem('azymut9_squad_id', state.currentSquadId);
      localStorage.setItem('azymut9_squad_name', state.currentSquadName);
      localStorage.setItem('azymut9_squad_code', state.currentSquadCode);
      localStorage.setItem('azymut9_squad_color', state.currentSquadColor);
    } else {
      localStorage.removeItem('azymut9_squad_id');
      localStorage.removeItem('azymut9_squad_name');
      localStorage.removeItem('azymut9_squad_code');
      localStorage.removeItem('azymut9_squad_color');
    }
    saveTeamSession();
    refreshTeamMembershipUI();
    if (state.currentLat !== null && state.currentLng !== null) {
      updateUserMapMarker(state.currentLat, state.currentLng, state.currentAccuracy);
    }
    if (state.hooks.renderPlayerPeerMarkers) state.hooks.renderPlayerPeerMarkers();
  }
}, () => {});

export function activatePlayerSession(nameToUse) {
  state.playerName = nameToUse;
  if (!state.playerEnteredAt) state.playerEnteredAt = Date.now();
  saveTeamSession();

  document.getElementById('start-screen').style.display = 'none';
  document.getElementById('secret-admin-btn').style.display = 'none';
  document.getElementById('player-hud').style.display = 'block';

  const hudAvatar = document.getElementById('hud-team-avatar');
  if (hudAvatar) hudAvatar.src = state.teamAvatar;

  refreshMyScoreBadge();
  if (state.currentAnnouncement && state.currentAnnouncement.text) {
    const sentAt = Number(state.currentAnnouncement.sentAt) || 0;
    if (!state.playerEnteredAt || !sentAt || sentAt >= state.playerEnteredAt) {
      const banner = document.getElementById('announcement-banner');
      const textEl = document.getElementById('announcement-text');
      if (banner && textEl) {
        textEl.textContent = state.currentAnnouncement.text;
        banner.style.display = 'flex';
      }
    }
  }

  initMap();
  updatePlayerHUD();
  startTrackingGPS();
  startBackgroundKeepAlive();
  startKothScoringLoop();
  startCtfCaptureLoop();
  listenToPeersForPlayer();
}

export function enterGame() {
  const inputName = document.getElementById('player-name-input').value.trim();
  if (!inputName || !state.geoGranted) return;
  state.playerEnteredAt = Date.now();
  activatePlayerSession(inputName);
}

export function cleanupPlayerSessionToLoginScreen() {
  state.playerName = '';
  state.playerEnteredAt = 0;
  state.activeCtfCapture = null;
  const ctfBox = document.getElementById('ctf-capture-bar-box');
  if (ctfBox) ctfBox.style.display = 'none';
  clearTeamSession();
  stopBackgroundKeepAlive();
  if (state.kothTickTimer) {
    clearInterval(state.kothTickTimer);
    state.kothTickTimer = null;
  }
  if (state.ctfTickTimer) {
    clearInterval(state.ctfTickTimer);
    state.ctfTickTimer = null;
  }
  if (state.gpsWatchId !== null) {
    navigator.geolocation.clearWatch(state.gpsWatchId);
    state.gpsWatchId = null;
  }
  clearPlayerHotspotLayers();
  Object.values(state.playerPeerMarkers).forEach(m => { if (state.map) state.map.removeLayer(m); });
  state.playerPeerMarkers = {};

  state.insideHotspotIds.clear();
  state.currentInsideHotspot = null;
  updateHotspotControlsState();

  remove(ref(db, 'players/' + state.playerId)).catch(() => {});
  remove(ref(db, 'visible_players/' + state.playerId)).catch(() => {});

  document.getElementById('player-hud').style.display = 'none';
  document.getElementById('hotspot-toast').style.display = 'none';
  document.getElementById('announcement-banner').style.display = 'none';
  document.getElementById('start-screen').style.display = 'flex';
  document.getElementById('secret-admin-btn').style.display = 'inline-flex';
  updatePermissionsUI();
}

export function switchPlayerToAdminMode() {
  state.playerName = '';
  state.playerEnteredAt = 0;
  state.activeCtfCapture = null;
  const ctfBox = document.getElementById('ctf-capture-bar-box');
  if (ctfBox) ctfBox.style.display = 'none';
  clearTeamSession();
  stopBackgroundKeepAlive();
  if (state.kothTickTimer) {
    clearInterval(state.kothTickTimer);
    state.kothTickTimer = null;
  }
  if (state.ctfTickTimer) {
    clearInterval(state.ctfTickTimer);
    state.ctfTickTimer = null;
  }
  if (state.gpsWatchId !== null) {
    navigator.geolocation.clearWatch(state.gpsWatchId);
    state.gpsWatchId = null;
  }
  clearPlayerHotspotLayers();
  Object.values(state.playerPeerMarkers).forEach(m => { if (state.map) state.map.removeLayer(m); });
  state.playerPeerMarkers = {};
  remove(ref(db, 'players/' + state.playerId)).catch(() => {});
  remove(ref(db, 'visible_players/' + state.playerId)).catch(() => {});
  document.getElementById('player-hud').style.display = 'none';
  document.getElementById('hotspot-toast').style.display = 'none';
  document.getElementById('announcement-banner').style.display = 'none';
  activateAdminHUD();
}

window.openCodeModal = function() {
  document.getElementById('manual-code-input').value = '';
  document.getElementById('code-modal').style.display = 'flex';
};

window.checkManualCode = function() {
  const entered = document.getElementById('manual-code-input').value.trim().toUpperCase();
  if (!entered) return;

  if (entered === ADMIN_PASSWORD.toUpperCase()) {
    window.closeModal('code-modal');
    switchPlayerToAdminMode();
    return;
  }

  const matched = state.hotspots.find(h => String(h.code || '').trim().toUpperCase() === entered);
  if (matched) {
    window.closeModal('code-modal');
    state.insideHotspotIds.add(matched.id);
    state.currentInsideHotspot = matched;
    if (state.hooks.ensurePlayerCircleVisible) state.hooks.ensurePlayerCircleVisible(matched);
    showHotspotToast(matched);
    openHotspotDetailsModal();
  }
};

window.changeVisibilityMode = function(newMode) {
  if (!state.isAdmin || !['team', 'all', 'hidden'].includes(newMode)) return;
  state.visibilityMode = newMode;
  import("https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js").then(({ set }) => {
    set(ref(db, 'visibilityMode'), state.visibilityMode).catch(() => {});
    if (state.visibilityMode === 'all' || state.visibilityMode === 'team') {
      const publicPayload = {};
      Object.keys(state.latestPlayersSnapshot).forEach(id => {
        if (isValidTeamRecord(state.latestPlayersSnapshot[id])) publicPayload[id] = state.latestPlayersSnapshot[id];
      });
      set(ref(db, 'visible_players'), publicPayload).catch(() => {});
    } else {
      set(ref(db, 'visible_players'), null).catch(() => {});
    }
  });
  renderAdminTeamsMarkers(state.latestPlayersSnapshot);
};

window.enterGame = enterGame;
window.openAdminLogin = openAdminLogin;
window.verifyAdmin = verifyAdmin;

document.addEventListener('DOMContentLoaded', () => {
  initSharedListeners();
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
          state.playerId = parsed.playerId;
          localStorage.setItem('podchody_player_id', state.playerId);
        }
        if (parsed.currentSquadId) {
          state.currentSquadId = parsed.currentSquadId;
          state.currentSquadName = parsed.currentSquadName || '';
          state.currentSquadCode = parsed.currentSquadCode || '';
          state.currentSquadColor = parsed.currentSquadColor || '#3b82f6';
          localStorage.setItem('azymut9_squad_id', state.currentSquadId);
          localStorage.setItem('azymut9_squad_name', state.currentSquadName);
          localStorage.setItem('azymut9_squad_code', state.currentSquadCode);
          localStorage.setItem('azymut9_squad_color', state.currentSquadColor);
        }
        if (parsed.playerEnteredAt) state.playerEnteredAt = Number(parsed.playerEnteredAt) || Date.now();
        if (parsed.teamAvatar) state.teamAvatar = parsed.teamAvatar;
        if (parsed.selectedAvatarLabel) state.selectedAvatarLabel = parsed.selectedAvatarLabel;
        if (typeof parsed.isCustomUploadedAvatar === 'boolean') state.isCustomUploadedAvatar = parsed.isCustomUploadedAvatar;
        state.geoGranted = true;
        activatePlayerSession(parsed.playerName);
      }
    }
  } catch (_) {}
});
