import { ref, set, push, onValue, remove, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, ADMIN_PASSWORD, HOTSPOT_PALETTE, DEFAULT_AVATARS, state, randomCode, randomTeamColor, escapeHtml, roundPts, getEffectiveHotspotColor, createCenteredHotspotLabelIcon, compressImageToDataUrl, readFileAsDataUrl } from "./state.js";
import { initMap, createTeamIcon } from "./map-gps.js";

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

export function openAdminLogin() {
  const input = document.getElementById('admin-pass-input');
  if (input) input.value = '';
  document.getElementById('admin-login-modal').style.display = 'flex';
  if (input) setTimeout(() => input.focus(), 50);
}

export function verifyAdmin() {
  const pass = (document.getElementById('admin-pass-input').value || '').trim();
  if (pass === ADMIN_PASSWORD) {
    window.closeModal('admin-login-modal');
    activateAdminHUD();
  }
}

export function cancelAwaitingHotspotMapClick() {
  state.awaitingHotspotMapClick = false;
  if (state.map && state.map.getContainer()) {
    state.map.getContainer().style.cursor = '';
  }
  if (state.map) state.map.off('click');
}

export function activateAdminHUD() {
  state.isAdmin = true;
  document.getElementById('start-screen').style.display = 'none';
  document.getElementById('secret-admin-btn').style.display = 'none';
  document.getElementById('announcement-banner').style.display = 'none';
  document.getElementById('admin-hud').style.display = 'block';
  document.getElementById('admin-leaderboard-panel').style.display = 'flex';
  document.getElementById('admin-participants-panel').style.display = 'flex';

  const selectEl = document.getElementById('visibility-mode-select');
  if (selectEl) selectEl.value = state.visibilityMode;

  initMap();
  makePanelDraggable('admin-hud', 'admin-drag-handle');
  makePanelDraggable('admin-leaderboard-panel', 'leaderboard-drag-handle');
  makePanelDraggable('admin-participants-panel', 'participants-drag-handle');

  if (localStorage.getItem('podchody_admin_collapsed') === '1') {
    document.getElementById('admin-hud').classList.add('collapsed');
    document.getElementById('admin-collapse-btn').innerText = '▸';
  }

  renderAdminHotspots();
  if (state.hooks.renderLeaderboards) state.hooks.renderLeaderboards();
  listenToAllPlayers();
}

export function renderAdminHotspots() {
  if (!state.map || !state.isAdmin) return;
  Object.values(state.adminHotspotLayers).forEach(pair => {
    if (pair.circle) state.map.removeLayer(pair.circle);
    if (pair.centerHandle) state.map.removeLayer(pair.centerHandle);
  });
  state.adminHotspotLayers = {};

  state.hotspots.forEach(hs => {
    const color = getEffectiveHotspotColor(hs);
    const circle = L.circle([hs.lat, hs.lng], {
      radius: hs.radius, color, weight: 3, fillColor: color, fillOpacity: 0.22
    }).addTo(state.map);

    const handleIcon = createCenteredHotspotLabelIcon(hs, true, color);
    const centerHandle = L.marker([hs.lat, hs.lng], { icon: handleIcon, draggable: true }).addTo(state.map);
    let justDragged = false;

    centerHandle.on('dragstart', () => { justDragged = true; });
    centerHandle.on('drag', (ev) => circle.setLatLng(ev.target.getLatLng()));
    centerHandle.on('dragend', (ev) => {
      const pos = ev.target.getLatLng();
      update(ref(db, 'hotspots/' + hs.id), { lat: pos.lat, lng: pos.lng });
      if (state.editingHotspotId === hs.id) {
        document.getElementById('hs-lat').value = pos.lat.toFixed(5);
        document.getElementById('hs-lng').value = pos.lng.toFixed(5);
        document.getElementById('edit-hs-coords').innerText = `Współrzędne: ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`;
      }
      setTimeout(() => { justDragged = false; }, 140);
    });

    centerHandle.on('click', (ev) => {
      L.DomEvent.stopPropagation(ev);
      if (justDragged) return;
      window.openHotspotEditor(hs.id);
    });

    state.adminHotspotLayers[hs.id] = { circle, centerHandle };
  });
}

window.openManageHotspotsModal = function() {
  if (!state.isAdmin) return;
  renderHotspotsListContainer();
  renderBulkDeleteHotspotsList();
  document.getElementById('manage-hotspots-modal').style.display = 'flex';
};

export function renderHotspotsListContainer() {
  const container = document.getElementById('hotspots-list-container');
  if (!container) return;
  container.innerHTML = '';

  if (state.hotspots.length === 0) {
    container.innerHTML = '<p style="color:#94a3b8; font-size:0.84rem;">Brak Hot Spotów.</p>';
    return;
  }

  state.hotspots.forEach(hs => {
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

export function renderBulkDeleteHotspotsList() {
  const listEl = document.getElementById('bulk-delete-hotspots-list');
  const countEl = document.getElementById('selected-hs-delete-count');
  const selectAllEl = document.getElementById('select-all-hs-checkbox');
  if (!listEl || !countEl) return;

  countEl.textContent = String(state.selectedHotspotIdsForDelete.size);
  if (selectAllEl) {
    selectAllEl.checked = state.hotspots.length > 0 && state.selectedHotspotIdsForDelete.size === state.hotspots.length;
  }

  listEl.innerHTML = '';
  if (state.hotspots.length === 0) {
    listEl.innerHTML = '<div style="font-size:0.8rem; color:#94a3b8;">Brak punktów.</div>';
    return;
  }

  state.hotspots.forEach(hs => {
    const checked = state.selectedHotspotIdsForDelete.has(hs.id);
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
  if (isChecked) state.selectedHotspotIdsForDelete.add(id);
  else state.selectedHotspotIdsForDelete.delete(id);
  renderBulkDeleteHotspotsList();
};

window.toggleSelectAllHotspotsForDelete = function(isChecked) {
  state.selectedHotspotIdsForDelete.clear();
  if (isChecked) {
    state.hotspots.forEach(hs => state.selectedHotspotIdsForDelete.add(hs.id));
  }
  renderBulkDeleteHotspotsList();
};

window.deleteSelectedHotspotsFromCreator = function() {
  if (!state.isAdmin || state.selectedHotspotIdsForDelete.size === 0) return;
  const updates = {};
  Array.from(state.selectedHotspotIdsForDelete).forEach(id => {
    updates[`hotspots/${id}`] = null;
  });

  update(ref(db), updates)
    .then(() => {
      state.selectedHotspotIdsForDelete.clear();
      renderBulkDeleteHotspotsList();
    })
    .catch(() => {});
};

window.startPickingHotspotOnMap = function() {
  if (!state.isAdmin) return;
  if (!state.map) initMap();
  if (!state.map) return;

  state.awaitingHotspotMapClick = true;
  if (state.map.getContainer()) {
    state.map.getContainer().style.cursor = 'crosshair';
  }

  const statsEl = document.getElementById('admin-stats');
  if (statsEl) {
    statsEl.innerText = 'Kliknij na mapie miejsce nowego Hot Spotu...';
  }

  state.map.off('click');
  state.map.once('click', (e) => {
    if (!state.awaitingHotspotMapClick) return;
    cancelAwaitingHotspotMapClick();

    const nextOrder = state.hotspots.length + 1;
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
      .then(() => window.openHotspotEditor(newRef.key))
      .catch(() => {});
  });
};

function applyRadiusUI(radiusMeters) {
  const cleanRadius = Math.max(5, roundPts(radiusMeters || 30));
  document.getElementById('hs-radius-input').value = cleanRadius;
  document.getElementById('hs-radius').value = Math.min(500, cleanRadius);
  document.getElementById('hs-radius-label').innerText = `${cleanRadius} m`;

  const color = document.getElementById('hs-color').value || '#10b981';
  if (state.editingHotspotId && state.adminHotspotLayers[state.editingHotspotId]?.circle) {
    state.adminHotspotLayers[state.editingHotspotId].circle.setRadius(cleanRadius);
    state.adminHotspotLayers[state.editingHotspotId].circle.setStyle({ color, fillColor: color });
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
  if (state.editingHotspotId && state.adminHotspotLayers[state.editingHotspotId]?.circle) {
    state.adminHotspotLayers[state.editingHotspotId].circle.setRadius(val);
    state.adminHotspotLayers[state.editingHotspotId].circle.setStyle({ color, fillColor: color });
  }
};

window.previewHotspotStyle = function() {
  const val = Math.max(5, parseInt(document.getElementById('hs-radius-input').value, 10) || 30);
  applyRadiusUI(val);
};

window.handleHotspotMediaFile = async function(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    const isGif = file.type === 'image/gif';
    const isVideo = file.type.startsWith('video/');
    if (isGif || isVideo) {
      state.tempHotspotMediaDataUrl = await readFileAsDataUrl(file);
    } else {
      state.tempHotspotMediaDataUrl = await compressImageToDataUrl(file, 850, 0.78);
    }
    document.getElementById('hs-media-url').value = '';
    if (state.hooks.renderEditorMediaPreview) {
      state.hooks.renderEditorMediaPreview(state.tempHotspotMediaDataUrl);
    }
  } catch (_) {}
};

window.handleHotspotMediaUrlInput = function() {
  const typedUrl = document.getElementById('hs-media-url').value.trim();
  if (typedUrl) {
    state.tempHotspotMediaDataUrl = '';
    if (state.hooks.renderEditorMediaPreview) state.hooks.renderEditorMediaPreview(typedUrl);
  } else if (state.hooks.renderEditorMediaPreview) {
    state.hooks.renderEditorMediaPreview(state.tempHotspotMediaDataUrl);
  }
};

window.clearHotspotMedia = function() {
  state.tempHotspotMediaDataUrl = '';
  document.getElementById('hs-media-url').value = '';
  document.getElementById('hs-media-file').value = '';
  if (state.hooks.renderEditorMediaPreview) state.hooks.renderEditorMediaPreview('');
};

window.previewHotspotPosition = function() {
  if (!state.editingHotspotId) return;
  const lat = parseFloat(document.getElementById('hs-lat').value);
  const lng = parseFloat(document.getElementById('hs-lng').value);
  if (Number.isNaN(lat) || Number.isNaN(lng)) return;
  const pair = state.adminHotspotLayers[state.editingHotspotId];
  if (pair?.circle) pair.circle.setLatLng([lat, lng]);
  if (pair?.centerHandle) pair.centerHandle.setLatLng([lat, lng]);
};

window.generatePasswordForHotspot = function() {
  document.getElementById('hs-code').value = randomCode(6);
};

window.saveEditedHotspot = function() {
  if (!state.editingHotspotId) return;
  const name = document.getElementById('hs-name').value.trim();
  const visibility = document.getElementById('hs-visibility').value === 'all' ? 'all' : 'inside_only';

  const kothEnabled = Boolean(document.getElementById('hs-koth-enabled').checked);
  const kothPointsPerSec = Math.max(1, roundPts(document.getElementById('hs-koth-pps').value || 1));
  const kothTeamBonusPerMember = Math.max(0, roundPts(document.getElementById('hs-koth-bonus').value ?? 1));

  const ctfEnabled = Boolean(document.getElementById('hs-ctf-enabled').checked);
  const ctfCapturePoints = Math.max(0, roundPts(document.getElementById('hs-ctf-points').value ?? 50));

  const description = document.getElementById('hs-description').value.trim();
  const typedUrl = document.getElementById('hs-media-url').value.trim();
  const imageUrl = typedUrl || state.tempHotspotMediaDataUrl || '';
  const color = document.getElementById('hs-color').value || '#10b981';
  const order = parseInt(document.getElementById('hs-order').value, 10) || 1;
  const radius = Math.max(5, parseInt(document.getElementById('hs-radius-input').value, 10) || 30);
  const lat = parseFloat(document.getElementById('hs-lat').value);
  const lng = parseFloat(document.getElementById('hs-lng').value);
  const code = document.getElementById('hs-code').value.trim().toUpperCase();

  if (!name) return;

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

  update(ref(db, 'hotspots/' + state.editingHotspotId), patch)
    .then(() => window.closeModal('edit-hotspot-modal'))
    .catch(() => {});
};

window.focusHotspotOnMap = function(id) {
  const hs = state.hotspots.find(item => item.id === id);
  if (!hs || !state.map) return;
  window.closeModal('manage-hotspots-modal');
  state.map.setView([hs.lat, hs.lng], 16, { animate: true });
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

export function isValidTeamRecord(p) {
  return Boolean(p && p.forceLogout !== true && typeof p.lat === 'number' && typeof p.lng === 'number' && !Number.isNaN(p.lat) && !Number.isNaN(p.lng) && typeof p.lastSeen === 'number');
}

function getAllAvailableSquads(playersMap, validIds) {
  const mapById = new Map();
  Object.keys(state.latestTeamsDirectory || {}).forEach(sqId => {
    const t = state.latestTeamsDirectory[sqId];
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
  if (!state.isAdmin) return;
  const name = (prompt("Nazwa nowej drużyny:", `Drużyna ${Object.keys(state.latestTeamsDirectory || {}).length + 1}`) || '').trim();
  if (!name) return;
  const code = randomCode(6);
  const color = randomTeamColor();
  const squadId = 'team_' + code;
  set(ref(db, 'teams/' + squadId), { id: squadId, name, code, color, createdAt: Date.now() }).catch(() => {});
};

window.deleteTeamByAdmin = function(squadId) {
  if (!state.isAdmin || !squadId) return;
  const updates = {};
  updates[`teams/${squadId}`] = null;

  Object.keys(state.latestPlayersSnapshot || {}).forEach(pId => {
    const p = state.latestPlayersSnapshot[pId];
    if (p && p.squadId === squadId) {
      updates[`players/${pId}/squadId`] = '';
      updates[`players/${pId}/squadName`] = '';
      updates[`players/${pId}/squadCode`] = '';
      updates[`players/${pId}/squadColor`] = '';
      if (state.latestVisibleSnapshot && state.latestVisibleSnapshot[pId]) {
        updates[`visible_players/${pId}/squadId`] = '';
        updates[`visible_players/${pId}/squadName`] = '';
        updates[`visible_players/${pId}/squadCode`] = '';
        updates[`visible_players/${pId}/squadColor`] = '';
      }
    }
  });

  update(ref(db), updates)
    .then(() => {
      if (state.latestTeamsDirectory[squadId]) delete state.latestTeamsDirectory[squadId];
      renderAdminTeamsMarkers(state.latestPlayersSnapshot);
    })
    .catch(() => {});
};

window.kickPlayerFromTeamByAdmin = function(targetPlayerId) {
  if (!state.isAdmin || !targetPlayerId) return;
  const updates = {};
  updates[`players/${targetPlayerId}/squadId`] = '';
  updates[`players/${targetPlayerId}/squadName`] = '';
  updates[`players/${targetPlayerId}/squadCode`] = '';
  updates[`players/${targetPlayerId}/squadColor`] = '';
  if (state.latestVisibleSnapshot && state.latestVisibleSnapshot[targetPlayerId]) {
    updates[`visible_players/${targetPlayerId}/squadId`] = '';
    updates[`visible_players/${targetPlayerId}/squadName`] = '';
    updates[`visible_players/${targetPlayerId}/squadCode`] = '';
    updates[`visible_players/${targetPlayerId}/squadColor`] = '';
  }
  update(ref(db), updates).catch(() => {});
};

window.changeTeamColorByAdmin = function(squadId, nextColor) {
  if (!state.isAdmin || !squadId || !nextColor) return;
  const updates = {};
  updates[`teams/${squadId}/color`] = nextColor;
  Object.keys(state.latestPlayersSnapshot || {}).forEach(pId => {
    if (state.latestPlayersSnapshot[pId]?.squadId === squadId) {
      updates[`players/${pId}/squadColor`] = nextColor;
    }
  });
  update(ref(db), updates).catch(() => {});
};

function assignPlayerToGroup(targetPlayerId, targetGroupKey, squadsList) {
  if (!state.isAdmin || !targetPlayerId) return;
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

export function renderAdminTeamsMarkers(playersMap) {
  if (!state.map || !state.isAdmin) return;
  const players = playersMap || {};
  const validIds = Object.keys(players).filter(id => isValidTeamRecord(players[id]));
  const allSquads = getAllAvailableSquads(players, validIds);

  const sideCountEl = document.getElementById('side-teams-count');
  if (sideCountEl) sideCountEl.textContent = `${validIds.length} | ${allSquads.length}`;

  Object.keys(state.adminPlayerMarkers).forEach(id => {
    if (!validIds.includes(id)) {
      state.map.removeLayer(state.adminPlayerMarkers[id]);
      delete state.adminPlayerMarkers[id];
    }
  });

  validIds.forEach(id => {
    const p = players[id];
    const pName = (p.name && String(p.name).trim()) ? String(p.name).trim() : 'Gracz bez nazwy';
    const squadColor = (p.squadId && state.latestTeamsDirectory[p.squadId]?.color) || p.squadColor || '#ffffff';
    const squadLine = p.squadName ? `<br>Drużyna: <b style="color:${escapeHtml(squadColor)}">${escapeHtml(p.squadName)}</b>` : '<br>Drużyna: <i>Solo</i>';
    const lastUpdateText = formatLastUpdate(p.lastSeen);
    const icon = createTeamIcon(p.avatarUrl, pName, squadColor);
    const popupHtml = `<div><b>${escapeHtml(pName)}</b>${squadLine}<br>Aktualizacja: <b>${lastUpdateText}</b><br>Dokładność: ${typeof p.accuracy === 'number' ? `±${p.accuracy} m` : 'b/d'}</div>`;

    if (state.adminPlayerMarkers[id]) {
      state.adminPlayerMarkers[id].setLatLng([p.lat, p.lng]).setIcon(icon).setPopupContent(popupHtml);
    } else {
      state.adminPlayerMarkers[id] = L.marker([p.lat, p.lng], { icon })
        .addTo(state.map)
        .bindTooltip(`${pName} (${lastUpdateText})`, { direction: 'top', offset: [0, -18] })
        .bindPopup(popupHtml);
    }
  });

  const statsEl = document.getElementById('admin-stats');
  if (statsEl && !state.awaitingHotspotMapClick) {
    const modeLabel = state.visibilityMode === 'all' ? 'Wszyscy' : state.visibilityMode === 'hidden' ? 'Ukryci' : 'Drużyna';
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
    state.draggedPlayerId = playerIdToMove;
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
    if (zone && zone.dataset.groupKey && state.draggedPlayerId) {
      assignPlayerToGroup(state.draggedPlayerId, zone.dataset.groupKey, squadsList);
    }
    hoverZone = null;
    state.draggedPlayerId = null;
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
      const droppedId = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || state.draggedPlayerId;
      if (droppedId) {
        assignPlayerToGroup(droppedId, group.key, allSquads);
      }
      state.draggedPlayerId = null;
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
        state.draggedPlayerId = id;
        row.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', id);
        }
      });
      row.addEventListener('dragend', () => {
        row.classList.remove('dragging');
        document.querySelectorAll('.team-dropzone-card.drag-over').forEach(el => el.classList.remove('drag-over'));
        state.draggedPlayerId = null;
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
  const p = state.latestPlayersSnapshot[id];
  if (!p || !state.map) return;
  state.map.setView([p.lat, p.lng], 17, { animate: true });
};

function listenToAllPlayers() {
  onValue(ref(db, 'players'), (snapshot) => {
    state.latestPlayersSnapshot = snapshot.val() || {};
    renderAdminTeamsMarkers(state.latestPlayersSnapshot);
    if (state.visibilityMode === 'all' || state.visibilityMode === 'team') {
      const publicPayload = {};
      Object.keys(state.latestPlayersSnapshot).forEach(id => {
        if (isValidTeamRecord(state.latestPlayersSnapshot[id])) publicPayload[id] = state.latestPlayersSnapshot[id];
      });
      set(ref(db, 'visible_players'), publicPayload).catch(() => {});
    }
  }, () => {});

  setInterval(() => {
    if (state.isAdmin) renderAdminTeamsMarkers(state.latestPlayersSnapshot);
  }, 5000);
}

window.clearPlayers = function() {
  const updates = {};
  Object.keys(state.latestPlayersSnapshot).forEach(id => {
    updates[`players/${id}/forceLogout`] = true;
  });
  update(ref(db), updates).catch(() => {});
  setTimeout(() => {
    remove(ref(db, 'players')).catch(() => {});
    remove(ref(db, 'visible_players')).catch(() => {});
  }, 1500);
};
