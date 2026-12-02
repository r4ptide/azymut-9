import { ref, set, onValue, remove } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, firebaseConfig, DEFAULT_VISIBILITY_MODE } from "./firebase-config.js";

export const HOTSPOT_PALETTE = [
  "#10b981", "#3b82f6", "#f59e0b", "#ec4899",
  "#8b5cf6", "#06b6d4", "#f97316", "#84cc16"
];

export const TEAM_COLOR_PALETTE = [
  "#3b82f6", "#ef4444", "#10b981", "#f59e0b",
  "#a855f7", "#06b6d4", "#ec4899", "#84cc16",
  "#f97316", "#6366f1", "#14b8a6", "#e11d48"
];

export const DEFAULT_AVATARS = [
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

export const SESSION_STORAGE_KEY = 'azymut9_team_session_v5';
export const CTF_CAPTURE_DURATION_MS = 5000;
export const CTF_ANNOUNCEMENT_DELAY_MS = 10000;

export const state = {
  map: null,
  userMarker: null,
  userAccuracyCircle: null,
  isAdmin: false,
  playerId: localStorage.getItem('podchody_player_id') || 'gracz_' + Math.random().toString(36).substr(2, 9),

  currentSquadId: localStorage.getItem('azymut9_squad_id') || '',
  currentSquadName: localStorage.getItem('azymut9_squad_name') || '',
  currentSquadCode: localStorage.getItem('azymut9_squad_code') || '',
  currentSquadColor: localStorage.getItem('azymut9_squad_color') || '#3b82f6',

  playerName: '',
  playerEnteredAt: 0,
  teamAvatar: DEFAULT_AVATARS[0].src,
  selectedAvatarLabel: DEFAULT_AVATARS[0].name,
  isCustomUploadedAvatar: false,

  geoGranted: false,
  hotspots: [],
  playerHotspotCircles: {},
  playerHotspotLabels: {},
  selectedHotspotIdsForDelete: new Set(),

  currentLat: null,
  currentLng: null,
  currentAccuracy: null,
  gpsWatchId: null,
  backgroundKeepAliveTimer: null,
  wakeLockSentinel: null,
  kothTickTimer: null,
  ctfTickTimer: null,
  lastKothTickAt: Date.now(),
  gpsStatusText: 'Oczekiwanie na lokalizację',
  gpsStatusType: 'normal',

  activeCtfCapture: null,
  flashToastTimeout: null,
  pendingCtfAnnouncementTimers: new Map(),

  visibilityMode: DEFAULT_VISIBILITY_MODE,
  adminHotspotLayers: {},
  adminPlayerMarkers: {},
  playerPeerMarkers: {},
  latestPlayersSnapshot: {},
  latestVisibleSnapshot: {},
  latestTeamsDirectory: {},
  latestScoresSnapshot: {},
  editingHotspotId: null,
  tempHotspotMediaDataUrl: '',
  awaitingHotspotMapClick: false,
  draggedPlayerId: null,

  insideHotspotIds: new Set(),
  currentInsideHotspot: null,

  lastSeenAnnouncementId: '',
  currentAnnouncement: null,
  hooks: {}
};

localStorage.setItem('podchody_player_id', state.playerId);

export function registerHooks(nextHooks) {
  Object.assign(state.hooks, nextHooks || {});
}

export function randomCode(length) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < length; i++) result += chars.charAt(Math.floor(Math.random() * chars.length));
  return result;
}

export function randomTeamColor() {
  return TEAM_COLOR_PALETTE[Math.floor(Math.random() * TEAM_COLOR_PALETTE.length)];
}

export function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function roundPts(val) {
  return Math.max(0, Math.round(Number(val) || 0));
}

export function formatPts(val) {
  return `${roundPts(val)} pkt`;
}

export function hexToRgb(hex) {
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

export function interpolateHexColor(fromHex, toHex, t) {
  const clamped = Math.max(0, Math.min(1, t));
  const a = hexToRgb(fromHex);
  const b = hexToRgb(toHex);
  const r = Math.round(a.r + (b.r - a.r) * clamped);
  const g = Math.round(a.g + (b.g - a.g) * clamped);
  const bl = Math.round(a.b + (b.b - a.b) * clamped);
  return `rgb(${r}, ${g}, ${bl})`;
}

export function showStatusFlashToast(message, durationMs = 3000) {
  const el = document.getElementById('status-flash-toast');
  if (!el) return;
  el.textContent = message;
  el.style.display = 'block';
  if (state.flashToastTimeout) clearTimeout(state.flashToastTimeout);
  state.flashToastTimeout = setTimeout(() => {
    el.style.display = 'none';
  }, durationMs);
}

export function getEffectiveHotspotColor(hs, captureProgress = 0, captureTargetColor = '') {
  if (!hs) return '#10b981';
  if (hs.ctfEnabled) {
    const ownerColor = (hs.ctfOwnerType === 'team' && hs.ctfOwnerId && state.latestTeamsDirectory[hs.ctfOwnerId]?.color)
      ? state.latestTeamsDirectory[hs.ctfOwnerId].color
      : (hs.ctfOwnerColor || '');

    if (captureProgress > 0 && captureTargetColor) {
      const startColor = ownerColor || '#ffffff';
      return interpolateHexColor(startColor, captureTargetColor, captureProgress);
    }

    return ownerColor || '#ffffff';
  }
  return hs.color || '#10b981';
}

export function createCenteredHotspotLabelIcon(hs, clickable = false, visualColor = '') {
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

export function saveTeamSession() {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
    playerId: state.playerId,
    currentSquadId: state.currentSquadId,
    currentSquadName: state.currentSquadName,
    currentSquadCode: state.currentSquadCode,
    currentSquadColor: state.currentSquadColor,
    playerName: state.playerName,
    playerEnteredAt: state.playerEnteredAt,
    teamAvatar: state.teamAvatar,
    selectedAvatarLabel: state.selectedAvatarLabel,
    isCustomUploadedAvatar: state.isCustomUploadedAvatar,
    loggedIn: Boolean(state.playerName)
  }));
}

export function clearTeamSession() {
  localStorage.removeItem(SESSION_STORAGE_KEY);
}

export function hasValidFirebaseConfig() {
  return Boolean(firebaseConfig && firebaseConfig.databaseURL && !firebaseConfig.databaseURL.includes('TWOJ_PROJEKT'));
}

export function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const φ1 = lat1 * Math.PI / 180, φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180, Δλ = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function playAlertTone(freq = 880) {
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

export function triggerHotspotEntryAlert() {
  if (navigator.vibrate) {
    try { navigator.vibrate([180, 80, 180]); } catch (_) {}
  }
  playAlertTone(880);
}

export function compressImageToDataUrl(file, maxWidth = 800, quality = 0.76) {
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

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function applyAnnouncementToPlayerUI(ann) {
  const banner = document.getElementById('announcement-banner');
  const textEl = document.getElementById('announcement-text');
  if (!banner || !textEl) return;

  if (!ann || !ann.text || state.isAdmin || !state.playerName) {
    banner.style.display = 'none';
    textEl.textContent = '';
    return;
  }

  const sentAt = Number(ann.sentAt) || 0;
  if (state.playerEnteredAt && sentAt && sentAt < state.playerEnteredAt) {
    banner.style.display = 'none';
    return;
  }

  textEl.textContent = ann.text;
  banner.style.display = 'flex';
}

export function initSharedListeners() {
  onValue(ref(db, 'announcement'), (snapshot) => {
    const ann = snapshot.val();
    state.currentAnnouncement = (ann && ann.text) ? ann : null;

    if (!state.currentAnnouncement) {
      applyAnnouncementToPlayerUI(null);
      return;
    }

    const sentAt = Number(state.currentAnnouncement.sentAt) || 0;
    if (!state.isAdmin && state.playerName && (!state.playerEnteredAt || !sentAt || sentAt >= state.playerEnteredAt)) {
      applyAnnouncementToPlayerUI(state.currentAnnouncement);
      if (state.currentAnnouncement.id && state.currentAnnouncement.id !== state.lastSeenAnnouncementId) {
        state.lastSeenAnnouncementId = String(state.currentAnnouncement.id);
        playAlertTone(660);
      }
    } else {
      applyAnnouncementToPlayerUI(null);
    }
  }, () => {});
}

window.dismissAnnouncementBanner = function() {
  document.getElementById('announcement-banner').style.display = 'none';
};

window.sendAnnouncementToAll = function() {
  if (!state.isAdmin) return;
  const input = document.getElementById('admin-announcement-input');
  const text = (input ? input.value : '').trim();
  if (!text) return;
  const id = 'ann_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  set(ref(db, 'announcement'), { id, text, sentAt: Date.now() })
    .then(() => { input.value = ''; })
    .catch(() => {});
};

window.clearAnnouncement = function() {
  if (!state.isAdmin) return;
  remove(ref(db, 'announcement')).catch(() => {});
};

window.closeModal = function(id) {
  document.getElementById(id).style.display = 'none';
  if (id === 'edit-hotspot-modal') {
    state.editingHotspotId = null;
    state.tempHotspotMediaDataUrl = '';
    const previewContainer = document.getElementById('hs-media-preview-container');
    if (previewContainer) previewContainer.innerHTML = '';
  }
};
