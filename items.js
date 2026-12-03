(() => {
  const ITEM_CATALOG = [
    {
      id: "test-compass",
      name: "Testowy kompas",
      description: "kompas stworzony od boga dla człowieka",
    },
    {
      id: "signal-scanner",
      name: "Skaner anomalii",
      description: "wykrywa ukryte drgania w promieniu strefy",
    },
    {
      id: "echo-beacon",
      name: "Nadajnik echa",
      description: "pozwala zostawić ślad dźwiękowy w wybranym punkcie",
    },
  ];

  const STORAGE_KEY = "azymut_spawned_items";

  const api = {
    map: null,
    spawnedItems: [],
    markers: new Map(),
    onSpawned: null,

    init({ onSpawned } = {}) {
      this.onSpawned = typeof onSpawned === "function" ? onSpawned : null;
      try {
        this.spawnedItems = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      } catch (_) {
        this.spawnedItems = [];
      }

      const selectEl = document.getElementById("itemCatalogSelect");
      const spawnBtn = document.getElementById("spawnItemBtn");

      if (selectEl) {
        selectEl.innerHTML = ITEM_CATALOG.map(
          (item, idx) => `<option value="${item.id}" ${idx === 0 ? "selected" : ""}>${item.name}</option>`
        ).join("");
        selectEl.addEventListener("change", () => this.updatePreview());
      }

      if (spawnBtn) {
        spawnBtn.addEventListener("click", () => this.spawnSelectedAtMapCenter());
      }

      this.updatePreview();
    },

    getSelectedItem() {
      const selectEl = document.getElementById("itemCatalogSelect");
      const id = selectEl ? selectEl.value : ITEM_CATALOG[0].id;
      return ITEM_CATALOG.find((item) => item.id === id) || ITEM_CATALOG[0];
    },

    updatePreview() {
      const nameEl = document.getElementById("itemPreviewName");
      const descEl = document.getElementById("itemPreviewDesc");
      const item = this.getSelectedItem();

      if (nameEl) nameEl.textContent = item.name;
      if (descEl) descEl.textContent = item.description;
    },

    createIcon() {
      return L.divIcon({
        className: "spawned-item-wrapper",
        iconSize: [26, 26],
        iconAnchor: [13, 13],
        html: `
          <div class="spawned-item-marker">
            <span class="spawned-item-pulse"></span>
            <span class="spawned-item-core">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4">
                <circle cx="12" cy="12" r="8" />
                <polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
              </svg>
            </span>
          </div>
        `,
      });
    },

    save() {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.spawnedItems));
    },

    spawnSelectedAtMapCenter() {
      if (!this.map) return null;

      const template = this.getSelectedItem();
      const center = this.map.getCenter();

      const spawned = {
        uid: "item-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
        catalogId: template.id,
        name: template.name,
        description: template.description,
        lat: center.lat,
        lng: center.lng,
      };

      this.spawnedItems.push(spawned);
      this.save();
      this.renderOnMap(this.map);

      if (this.onSpawned) {
        this.onSpawned(spawned);
      }

      return spawned;
    },

    renderOnMap(leafletMap) {
      if (leafletMap) {
        this.map = leafletMap;
      }
      if (!this.map) return;

      this.markers.forEach((marker) => marker.remove());
      this.markers.clear();

      // Widoczne dla każdego gracza niezależnie od odległości
      this.spawnedItems.forEach((item) => {
        const marker = L.marker([item.lat, item.lng], {
          icon: this.createIcon(),
          zIndexOffset: 500,
        }).addTo(this.map);

        marker.bindPopup(
          `<strong>${item.name}</strong><br/><span>${item.description}</span>`
        );

        this.markers.set(item.uid, marker);
      });
    },
  };

  window.AzymutItems = api;
})();
