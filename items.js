import { ref, push, set, onValue, update, remove } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db } from "./firebase-config.js";

const ITEM_CATALOG = [
  {
    id: "testowy_kompas",
    name: "Testowy kompas",
    description: "kompas stworzony od boga dla człowieka"
  }
];

let mapInstance = null;
let isAdminMode = false;
let spawnedItems = [];
const itemMarkers = new Map();
let awaitingItemMapClick = false;

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function createItemIcon(item) {
  return L.divIcon({
    className: "spawned-item-wrapper",
    html: `
      <div class="spawned-item-marker" title="${escapeHtml(item.name)}">
        <span class="spawned-item-pulse"></span>
        <span class="spawned-item-core">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4">
            <circle cx="12" cy="12" r="9" />
            <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
          </svg>
        </span>
      </div>
    `,
    iconSize: [26, 26],
    iconAnchor: [13, 13]
  });
}

function renderSpawnedItemsList() {
  const listEl = document.getElementById("spawned-items-list");
  const countEl = document.getElementById("spawned-items-count");
  if (countEl) countEl.textContent = String(spawnedItems.length);
  if (!listEl) return;

  listEl.innerHTML = "";
  if (spawnedItems.length === 0) {
    listEl.innerHTML = '<div class="hint-text">Brak przedmiotów na mapie.</div>';
    return;
  }

  spawnedItems.forEach((item) => {
    const row = document.createElement("div");
    row.className = "bulk-delete-row";
    row.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; width:100%;">
        <span style="font-size:12px; font-weight:600;">🧭 ${escapeHtml(item.name)}</span>
        <div style="display:flex; gap:4px;">
          <button type="button" class="btn-secondary btn-xs" data-focus-item="${item.id}">Pokaż</button>
          <button type="button" class="btn-danger btn-xs" data-del-item="${item.id}">Usuń</button>
        </div>
      </div>
    `;
    row.querySelector("[data-focus-item]").addEventListener("click", () => {
      if (mapInstance) mapInstance.setView([item.lat, item.lng], 17, { animate: true });
    });
    row.querySelector("[data-del-item]").addEventListener("click", () => {
      remove(ref(db, "spawned_items/" + item.id)).catch(() => {});
    });
    listEl.appendChild(row);
  });
}

function syncMarkersWithMap() {
  if (!mapInstance) return;

  const activeIds = new Set(spawnedItems.map((i) => i.id));
  for (const [id, marker] of itemMarkers.entries()) {
    if (!activeIds.has(id)) {
      mapInstance.removeLayer(marker);
      itemMarkers.delete(id);
    }
  }

  spawnedItems.forEach((item) => {
    const popupHtml = `
      <div style="font-family:inherit; min-width:170px;">
        <div style="font-weight:700; color:#4dd2ff; margin-bottom:4px;">${escapeHtml(item.name)}</div>
        <div style="font-size:12px; color:#d7e5ec;">${escapeHtml(item.description)}</div>
        ${isAdminMode ? '<div style="font-size:11px; color:#93a8b5; margin-top:4px;">Przeciągnij ikonę na mapie, aby zmienić pozycję.</div>' : ""}
      </div>
    `;

    let marker = itemMarkers.get(item.id);
    if (!marker) {
      marker = L.marker([item.lat, item.lng], {
        icon: createItemIcon(item),
        draggable: isAdminMode,
        zIndexOffset: 750
      })
        .addTo(mapInstance)
        .bindPopup(popupHtml);

      marker.on("dragend", (ev) => {
        const pos = ev.target.getLatLng();
        update(ref(db, "spawned_items/" + item.id), {
          lat: pos.lat,
          lng: pos.lng
        }).catch(() => {});
      });

      itemMarkers.set(item.id, marker);
    } else {
      marker.setLatLng([item.lat, item.lng]).setPopupContent(popupHtml);
      if (marker.dragging) {
        if (isAdminMode) marker.dragging.enable();
        else marker.dragging.disable();
      }
    }
  });
}

onValue(ref(db, "spawned_items"), (snapshot) => {
  const raw = snapshot.val() || {};
  spawnedItems = Object.keys(raw).map((id) => ({
    id,
    catalogId: raw[id].catalogId || "testowy_kompas",
    name: raw[id].name || "Przedmiot",
    description: raw[id].description || "",
    lat: Number(raw[id].lat),
    lng: Number(raw[id].lng)
  })).filter((item) => !Number.isNaN(item.lat) && !Number.isNaN(item.lng));

  renderSpawnedItemsList();
  syncMarkersWithMap();
}, () => {});

window.AzymutItems = {
  getCatalog() {
    return ITEM_CATALOG;
  },

  setAdminMode(flag) {
    isAdminMode = Boolean(flag);
    syncMarkersWithMap();
  },

  init(options = {}) {
    const selectEl = document.getElementById("itemCatalogSelect");
    const spawnBtn = document.getElementById("spawnItemBtn");

    if (selectEl) {
      selectEl.innerHTML = ITEM_CATALOG.map(
        (item) => `<option value="${item.id}">${item.name}</option>`
      ).join("");
      selectEl.addEventListener("change", () => this.updatePreview());
      this.updatePreview();
    }

    if (spawnBtn && spawnBtn.dataset.bound !== "1") {
      spawnBtn.dataset.bound = "1";
      spawnBtn.addEventListener("click", () => {
        if (!mapInstance) return;
        
        // Zamiast spawnować na środku, czekamy na kliknięcie na mapę tak jak przy hotspotach
        awaitingItemMapClick = true;
        if (mapInstance.getContainer()) {
          mapInstance.getContainer().style.cursor = 'crosshair';
        }

        mapInstance.off('click');
        mapInstance.once('click', (e) => {
          if (!awaitingItemMapClick) return;
          awaitingItemMapClick = false;
          if (mapInstance.getContainer()) {
            mapInstance.getContainer().style.cursor = '';
          }

          const selectedId = selectEl ? selectEl.value : ITEM_CATALOG[0].id;
          const template = ITEM_CATALOG.find((i) => i.id === selectedId) || ITEM_CATALOG[0];

          const newRef = push(ref(db, "spawned_items"));
          const payload = {
            catalogId: template.id,
            name: template.name,
            description: template.description,
            lat: e.latlng.lat,
            lng: e.latlng.lng,
            createdAt: Date.now()
          };

          set(newRef, payload)
            .then(() => {
              if (typeof options.onSpawned === "function") {
                options.onSpawned({ id: newRef.key, ...payload });
              }
            })
            .catch(() => {});
        });
      });
    }
  },

  updatePreview() {
    const selectEl = document.getElementById("itemCatalogSelect");
    const nameEl = document.getElementById("itemPreviewName");
    const descEl = document.getElementById("itemPreviewDesc");
    if (!selectEl || !nameEl || !descEl) return;

    const item = ITEM_CATALOG.find((entry) => entry.id === selectEl.value) || ITEM_CATALOG[0];
    nameEl.textContent = item.name;
    descEl.textContent = item.description;
  },

  renderOnMap(map) {
    mapInstance = map;
    syncMarkersWithMap();
  }
};
