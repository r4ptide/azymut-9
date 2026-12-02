let awaitingHotspotMapClick = false;

function cancelAwaitingHotspotMapClick() {
  awaitingHotspotMapClick = false;
  if (map && map.getContainer()) {
    map.getContainer().style.cursor = '';
  }
  const statsEl = document.getElementById('admin-stats');
  if (isAdmin && statsEl) {
    const validCount = Object.keys(latestTeamsSnapshot).filter(id => isValidTeamRecord(latestTeamsSnapshot[id])).length;
    statsEl.innerText = `Aktywne drużyny: ${validCount} • Tryb: ${visibilityMode === 'all' ? 'Wszyscy' : visibilityMode === 'hidden' ? 'Ukryty' : 'Drużynowy'}`;
  }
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
    cancelAwaitingHotspotMapClick();

    const nextOrder = hotspots.length + 1;
    const newHotspot = {
      order: nextOrder,
      name: `Punkt #${nextOrder}`,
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
