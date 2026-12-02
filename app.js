* { box-sizing: border-box; margin: 0; padding: 0; font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
body, html { height: 100%; width: 100%; overflow: hidden; background: #0b1120; color: #f9fafb; }

/* EKRAN LOGOWANIA – MOTYW TOPOGRAFICZNY I NAWIGACJA */
#start-screen {
  position: fixed; inset: 0; z-index: 2000;
  background:
    radial-gradient(circle at 20% 20%, rgba(16, 185, 129, 0.14), transparent 45%),
    radial-gradient(circle at 80% 75%, rgba(59, 130, 246, 0.14), transparent 50%),
    linear-gradient(160deg, #0b1120 0%, #0f172a 55%, #070b14 100%);
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  padding: 24px; text-align: center;
  overflow: hidden;
}

.topo-bg-layer { position: absolute; inset: -10%; z-index: 0; pointer-events: none; opacity: 0.55; }
.topo-grid {
  position: absolute; inset: 0;
  background-image:
    linear-gradient(to right, rgba(148, 163, 184, 0.06) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(148, 163, 184, 0.06) 1px, transparent 1px);
  background-size: 44px 44px;
  mask-image: radial-gradient(circle at center, black 35%, transparent 85%);
}
.topo-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.topo-contour {
  fill: none; stroke: rgba(52, 211, 153, 0.16); stroke-width: 1.4;
  stroke-dasharray: 6 6; animation: topoDrift 26s linear infinite;
}
.topo-contour.alt { stroke: rgba(96, 165, 250, 0.14); animation-direction: reverse; animation-duration: 34s; }
@keyframes topoDrift {
  0% { transform: translate3d(0, 0, 0) scale(1); }
  50% { transform: translate3d(-12px, 8px, 0) scale(1.02); }
  100% { transform: translate3d(0, 0, 0) scale(1); }
}

.geo-ping {
  position: absolute; width: 12px; height: 12px; border-radius: 50%;
  background: #10b981; box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.55);
  animation: pingPulse 3.2s infinite ease-out;
}
.geo-ping::after {
  content: ""; position: absolute; inset: -5px; border-radius: 50%;
  border: 1px solid rgba(16, 185, 129, 0.45);
}
.geo-ping.p1 { top: 22%; left: 18%; animation-delay: 0s; }
.geo-ping.p2 { top: 68%; right: 20%; background: #38bdf8; box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.55); animation-delay: 1.1s; }
.geo-ping.p3 { bottom: 20%; left: 26%; animation-delay: 2.1s; }
@keyframes pingPulse {
  0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.5); }
  70% { box-shadow: 0 0 0 18px rgba(16, 185, 129, 0); }
  100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
}

.login-card {
  position: relative; z-index: 1; width: 100%; max-width: 410px;
  background: rgba(15, 23, 42, 0.86); backdrop-filter: blur(14px);
  border: 1px solid rgba(148, 163, 184, 0.22); border-radius: 24px;
  padding: 32px 24px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.08);
}
.login-tag {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 999px;
  background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(16, 185, 129, 0.35);
  color: #6ee7b7; font-size: 0.78rem; font-weight: 700; letter-spacing: 0.6px;
  text-transform: uppercase; margin-bottom: 14px;
}
#start-screen h1 { font-size: 2.1rem; margin-bottom: 12px; letter-spacing: 0.8px; color: #f8fafc; }
#start-screen h1 span { color: #34d399; }
#start-screen p { color: #cbd5e1; max-width: 360px; margin: 0 auto 24px; line-height: 1.55; font-size: 0.98rem; }

.input-group { width: 100%; max-width: 340px; margin: 0 auto 16px; text-align: left; }
.input-label { display: block; font-size: 0.82rem; font-weight: 600; color: #94a3b8; margin-bottom: 6px; }

input[type="text"], input[type="password"], input[type="number"], textarea, select {
  width: 100%; padding: 12px 14px; border-radius: 11px; border: 1px solid #334155;
  background: rgba(2, 6, 23, 0.78); color: #f8fafc; font-size: 0.96rem; outline: none;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}
input:focus, textarea:focus, select:focus {
  border-color: #34d399; box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.18);
}
input[type="range"] { width: 100%; accent-color: #10b981; cursor: pointer; margin: 6px 0; }

.btn-primary {
  width: 100%; max-width: 340px; padding: 15px 18px; border: none; border-radius: 13px;
  background: linear-gradient(135deg, #10b981 0%, #059669 100%);
  color: #022c22; font-size: 1.05rem; font-weight: 800; letter-spacing: 0.4px;
  cursor: pointer; transition: transform 0.15s, filter 0.15s;
  box-shadow: 0 12px 28px rgba(16, 185, 129, 0.35);
}
.btn-primary:hover { filter: brightness(1.06); }
.btn-primary:active { transform: scale(0.98); }

#secret-admin-btn {
  position: fixed; bottom: 14px; right: 14px; z-index: 2100;
  background: rgba(15, 23, 42, 0.7); border: 1px solid rgba(148, 163, 184, 0.2);
  border-radius: 10px; color: rgba(226, 232, 240, 0.45);
  font-size: 1.2rem; cursor: pointer; padding: 8px 10px;
}
#secret-admin-btn:hover { color: #f8fafc; border-color: rgba(52, 211, 153, 0.5); }

#map { height: 100%; width: 100%; z-index: 1; }

/* PRZYCISK LOKALIZACJI WZOROWANY NA GOOGLE MAPS */
#gmaps-locate-btn {
  display: none; position: fixed; right: 16px; bottom: 210px; z-index: 1100;
  width: 48px; height: 48px; border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.16); background: #ffffff; color: #1f2937;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.38); cursor: pointer;
  align-items: center; justify-content: center;
}
#gmaps-locate-btn.following {
  color: #1a73e8;
  box-shadow: 0 0 0 3px rgba(26, 115, 232, 0.25), 0 4px 14px rgba(0, 0, 0, 0.38);
}
#gmaps-locate-btn.locating svg { animation: pulseLocate 1.1s infinite ease-in-out; }
@keyframes pulseLocate {
  0%, 100% { transform: scale(1); opacity: 1; }
  50% { transform: scale(1.12); opacity: 0.65; }
}

/* DOLNE POWIADOMIENIE PO WEJŚCIU W HOT SPOT */
#hotspot-toast {
  display: none;
  position: fixed;
  left: 12px;
  right: 12px;
  bottom: 185px;
  z-index: 1150;
  max-width: 520px;
  margin: 0 auto;
  background: rgba(15, 23, 42, 0.96);
  border: 1px solid #10b981;
  border-radius: 16px;
  padding: 12px 14px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.6);
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.toast-badge {
  display: inline-block; font-size: 0.75rem; font-weight: 800; color: #6ee7b7;
  background: rgba(16, 185, 129, 0.16); padding: 2px 8px; border-radius: 999px; margin-bottom: 4px;
}
.toast-content h4 { font-size: 0.98rem; color: #f8fafc; margin-bottom: 2px; }
.toast-content p { font-size: 0.85rem; color: #cbd5e1; line-height: 1.35; }
.toast-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.btn-toast-open {
  background: #10b981; color: #022c22; border: none; border-radius: 10px;
  padding: 9px 12px; font-size: 0.82rem; font-weight: 800; cursor: pointer; white-space: nowrap;
}
.btn-toast-close {
  background: #1e293b; color: #cbd5e1; border: 1px solid #334155; border-radius: 10px;
  width: 34px; height: 34px; cursor: pointer; font-weight: 700;
}

/* PANEL GRACZA (TELEFON) */
#player-hud {
  display: none; position: fixed; bottom: 0; left: 0; right: 0; z-index: 1000;
  background: rgba(15, 23, 42, 0.95); backdrop-filter: blur(10px);
  border-top: 2px solid #10b981; padding: 14px 16px; border-radius: 18px 18px 0 0;
  box-shadow: 0 -8px 30px rgba(0,0,0,0.6);
}
.hud-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px; gap: 8px; }
.badge { background: #065f46; color: #6ee7b7; padding: 4px 10px; border-radius: 20px; font-size: 0.82rem; font-weight: bold; }
.distance-box { font-size: 1rem; font-weight: 700; color: #fbbf24; }
.gps-status-bar { font-size: 0.83rem; color: #93c5fd; margin-bottom: 6px; font-weight: 600; }
.gps-status-bar.error { color: #fca5a5; }
.gps-status-bar.ok { color: #6ee7b7; }
.clue-box { background: #1e293b; padding: 10px 12px; border-radius: 10px; margin: 6px 0 10px; font-size: 0.9rem; line-height: 1.4; border-left: 4px solid #10b981; }
.hud-actions { display: flex; gap: 8px; }
.btn-small {
  flex: 1; padding: 11px 12px; border-radius: 10px; border: 1px solid #334155;
  background: #1e293b; color: #fff; font-weight: 700; cursor: pointer; font-size: 0.9rem;
}

/* PŁYWAJĄCY PANEL ORGANIZATORA – DESKTOP (PRZESUWANY) + TELEFON (STAŁY) */
#admin-hud {
  display: none;
  position: fixed;
  top: 16px;
  left: 16px;
  width: 390px;
  max-width: calc(100vw - 32px);
  z-index: 1200;
  background: rgba(15, 23, 42, 0.96);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(239, 68, 68, 0.65);
  border-radius: 16px;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.65);
  overflow: hidden;
}

.admin-header-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 11px 14px;
  background: rgba(30, 41, 59, 0.9);
  border-bottom: 1px solid #334155;
  cursor: grab;
  user-select: none;
}
.admin-header-bar:active { cursor: grabbing; }
.admin-title { color: #f87171; font-weight: 800; font-size: 0.94rem; letter-spacing: 0.3px; }
.admin-header-controls { display: flex; align-items: center; gap: 6px; }

#admin-panel-body { padding: 12px 14px; }
#admin-hud.collapsed #admin-panel-body { display: none; }

.admin-stats { font-size: 0.82rem; color: #cbd5e1; margin-bottom: 10px; line-height: 1.4; }
.visibility-box {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  background: #1e293b; padding: 7px 10px; border-radius: 10px; border: 1px solid #334155;
  margin-bottom: 10px;
}
.visibility-box label { font-size: 0.82rem; color: #e2e8f0; font-weight: 600; white-space: nowrap; }
.visibility-box select { width: auto; min-width: 135px; padding: 6px 10px; font-size: 0.85rem; }

.admin-grid-btns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.btn-accent { background: #10b981; color: #022c22; border: none; padding: 9px 11px; border-radius: 10px; cursor: pointer; font-size: 0.84rem; font-weight: 800; }
.btn-danger { background: #991b1b; color: #fecaca; border: none; padding: 9px 11px; border-radius: 10px; cursor: pointer; font-size: 0.84rem; font-weight: 700; }
.btn-secondary { background: #334155; color: #fff; border: none; padding: 9px 11px; border-radius: 10px; cursor: pointer; font-size: 0.84rem; font-weight: 700; }
.btn-icon { background: #334155; color: #fff; border: none; width: 28px; height: 28px; border-radius: 8px; cursor: pointer; font-weight: 800; }
.btn-xs { padding: 5px 9px; font-size: 0.78rem; }
.btn-gen { background: #2563eb; color: #fff; border: none; padding: 11px 12px; border-radius: 10px; cursor: pointer; font-size: 0.85rem; font-weight: 700; white-space: nowrap; }

/* UKŁAD MOBILNY PANELU ORGANIZATORA (NIERUCHOMY, DOPASOWANY DO EKRANU) */
@media (max-width: 768px) {
  #admin-hud {
    top: 10px !important;
    left: 10px !important;
    right: 10px !important;
    width: auto !important;
    max-width: none !important;
  }
  .admin-header-bar { cursor: default; }
  .admin-grid-btns button { padding: 12px 10px; font-size: 0.88rem; }
}

/* MODALE */
.modal-overlay {
  display: none; position: fixed; inset: 0; z-index: 3000;
  background: rgba(2, 6, 23, 0.82); align-items: center; justify-content: center; padding: 16px;
}
.modal-card {
  background: #1e293b; border: 1px solid #334155; border-radius: 18px;
  padding: 20px; width: 100%; max-width: 440px; max-height: 90vh; overflow-y: auto;
  box-shadow: 0 20px 50px rgba(0,0,0,0.6);
}
.modal-card.modal-wide { max-width: 560px; }
.modal-card h3 { margin-bottom: 8px; color: #34d399; }
.modal-card label { display: block; font-size: 0.83rem; color: #cbd5e1; margin: 10px 0 4px; }
.modal-footer { display: flex; gap: 10px; margin-top: 16px; }
.code-row { display: flex; gap: 8px; align-items: center; }
.row-2col { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.range-header { display: flex; justify-content: space-between; align-items: center; }
.range-value { font-weight: 800; color: #34d399; font-size: 0.95rem; }

/* UCHWYT PRZECIĄGANIA ŚRODKA OKRĘGU NA MAPIE (ADMIN) */
.hotspot-center-handle {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 3px solid #ffffff;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.65);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  font-size: 11px;
  font-weight: 900;
  cursor: move;
}
