/* SG Leads Map — the browser app.
 * Reads businesses.json, shows it on a Leaflet map + list, and lets your team
 * mark leads (contacted / interested / …). No server, no build step, no API keys. */
(function () {
  'use strict';

  const Lead = window.LeadLib;
  const cfg = window.SG_CONFIG || {};
  const STORE_KEY = 'sgleads.v1';
  const SG_CENTER = [1.3521, 103.8198];
  const MAX_LIST = 150;
  const isNarrow = () => window.matchMedia('(max-width: 820px)').matches;

  const STATUSES = [
    { key: 'new', label: 'New', color: '#2563eb' },
    { key: 'contacted', label: 'Contacted', color: '#f59e0b' },
    { key: 'interested', label: 'Interested', color: '#10b981' },
    { key: 'declined', label: 'Not interested', color: '#9ca3af' },
    { key: 'won', label: 'Won', color: '#7c3aed' },
  ];
  const STATUS_BY_KEY = Object.fromEntries(STATUSES.map((s) => [s.key, s]));

  const state = {
    all: [],
    byId: new Map(),
    markers: new Map(),
    filtered: [],
    notes: {}, // id -> { status, note, t }
    userLoc: null, // { lat, lng }
    selectedId: null,
  };

  const $ = (id) => document.getElementById(id);
  const el = {};
  [
    'q', 'cat', 'status', 'fPhone', 'fOpen', 'fRecent', 'fSocial', 'list', 'listHead', 'detail',
    'dataInfo', 'sampleBanner', 'legend', 'btnNear', 'btnCsv', 'btnExportStatus', 'fileImport',
  ].forEach((id) => (el[id] = $(id)));

  let map, cluster, selRing, youMarker;

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ------------------------------ saved notes ------------------------------ */

  function loadNotes() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      state.notes = raw ? JSON.parse(raw) || {} : {};
    } catch (e) {
      state.notes = {};
    }
  }
  function saveNotes() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state.notes));
    } catch (e) {
      /* private mode / storage full: the app still works, it just won't remember */
    }
  }
  const getStatus = (id) => (state.notes[id] && state.notes[id].status) || 'new';
  const colorOf = (id) => STATUS_BY_KEY[getStatus(id)].color;

  function setEntry(id, patch) {
    const cur = state.notes[id] || { status: 'new', note: '' };
    const next = Object.assign({}, cur, patch, { t: Date.now() });
    if (next.status === 'new' && !next.note) delete state.notes[id];
    else state.notes[id] = next;
    saveNotes();
  }

  /* --------------------------------- map ---------------------------------- */

  function buildMap() {
    map = L.map('map', {
      center: SG_CENTER,
      zoom: isNarrow() ? 11 : 12,
      minZoom: 10,
      maxBounds: [[1.1, 103.5], [1.55, 104.2]],
      maxBoundsViscosity: 0.7,
      zoomControl: true,
    });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    cluster = L.markerClusterGroup({
      chunkedLoading: true,
      maxClusterRadius: 45,
      disableClusteringAtZoom: 17,
      showCoverageOnHover: false,
    });
    map.addLayer(cluster);

    let t;
    map.on('moveend', () => {
      clearTimeout(t);
      t = setTimeout(updateList, 150);
    });
  }

  function buildLegend() {
    el.legend.innerHTML = STATUSES.map(
      (s) => `<span><i class="dot" style="background:${s.color}"></i>${esc(s.label)}</span>`
    ).join('');
  }

  function createMarkers() {
    for (const b of state.all) {
      const m = L.circleMarker([b.lat, b.lon], {
        radius: 8,
        weight: 2,
        color: '#ffffff',
        fillColor: colorOf(b.id),
        fillOpacity: 0.95,
      });
      m.on('click', () => openDetail(b.id));
      m.on('mouseover', (e) => {
        if (!e.target.getTooltip()) e.target.bindTooltip(esc(b.name), { direction: 'top', offset: [0, -6] }).openTooltip();
      });
      state.markers.set(b.id, m);
    }
  }

  function refreshMarkers() {
    cluster.clearLayers();
    cluster.addLayers(state.filtered.map((b) => state.markers.get(b.id)));
  }

  /* -------------------------------- filters ------------------------------- */

  function applyFilters() {
    const q = el.q.value.trim().toLowerCase();
    const cat = el.cat.value;
    const st = el.status.value;
    const needPhone = el.fPhone.checked;
    const needOpen = el.fOpen.checked;
    const needRecent = el.fRecent.checked;
    const needSocial = el.fSocial.checked;
    const cutoff = new Date();
    cutoff.setFullYear(cutoff.getFullYear() - 2);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    const now = new Date();

    state.filtered = state.all.filter((b) => {
      if (cat && b.cat !== cat) return false;
      if (st && getStatus(b.id) !== st) return false;
      if (needPhone && !b.phones.length) return false;
      if (needSocial && !(b.facebook || b.instagram)) return false;
      if (needRecent && !(b.updated && b.updated >= cutoffStr)) return false;
      if (q && !b._search.includes(q)) return false;
      if (needOpen && Lead.isOpenNow(b.hours, now) !== true) return false;
      return true;
    });
    refreshMarkers();
    updateList();
  }

  function buildCategoryOptions() {
    const counts = {};
    for (const b of state.all) counts[b.cat] = (counts[b.cat] || 0) + 1;
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    el.cat.innerHTML =
      '<option value="">All categories</option>' +
      sorted.map(([c, n]) => `<option value="${esc(c)}">${esc(c)} (${n})</option>`).join('');
  }

  /* ---------------------------------- list -------------------------------- */

  function fmtDistance(km) {
    return km < 1 ? `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m` : `${km.toFixed(1)} km`;
  }

  function updateList() {
    const bounds = map.getBounds();
    const ref = state.userLoc || map.getCenter();
    const refLat = state.userLoc ? state.userLoc.lat : ref.lat;
    const refLng = state.userLoc ? state.userLoc.lng : ref.lng;

    const inView = [];
    for (const b of state.filtered) {
      if (bounds.contains([b.lat, b.lon])) {
        b._d = Lead.distanceKm(refLat, refLng, b.lat, b.lon);
        inView.push(b);
      }
    }
    inView.sort((a, b) => a._d - b._d);

    el.listHead.textContent =
      `${inView.length.toLocaleString()} in view · ${state.filtered.length.toLocaleString()} match filters · ` +
      `sorted by distance from ${state.userLoc ? 'you' : 'map centre'}`;

    if (!inView.length) {
      el.list.innerHTML =
        '<li class="empty">No businesses in this part of the map with these filters.<br>Zoom out or relax a filter.</li>';
      return;
    }

    const now = new Date();
    el.list.innerHTML = inView
      .slice(0, MAX_LIST)
      .map((b) => {
        const open = Lead.isOpenNow(b.hours, now);
        const badge = open === true ? '<span class="badge open">Open</span>' : open === false ? '<span class="badge closed">Closed</span>' : '';
        return `<li class="item${b.id === state.selectedId ? ' sel' : ''}" data-id="${esc(b.id)}" tabindex="0">
          <div class="ico">${esc(b.icon)}</div>
          <div class="meta">
            <div class="nm">${esc(b.name)}</div>
            <div class="sub">${esc(b.cat)}${b.address ? ' · ' + esc(b.address) : ''}</div>
          </div>
          <div class="end">
            <span><i class="dot" style="background:${colorOf(b.id)}"></i> ${fmtDistance(b._d)}</span>
            ${badge || (b.phones.length ? '<span>📞</span>' : '')}
          </div>
        </li>`;
      })
      .join('');

    if (inView.length > MAX_LIST) {
      el.list.insertAdjacentHTML(
        'beforeend',
        `<li class="empty">Showing the nearest ${MAX_LIST}. Zoom in to see the rest.</li>`
      );
    }
  }

  /* -------------------------------- detail -------------------------------- */

  function ageNote(updated) {
    if (!updated) return '';
    const years = (Date.now() - new Date(updated).getTime()) / (365.25 * 24 * 3600 * 1000);
    if (years > 3) {
      return `<div class="checknote">⚠️ Last edited on OpenStreetMap ${esc(updated)} — it may have closed. Check Street View or call before pitching.</div>`;
    }
    return '';
  }

  function detailHtml(b) {
    const st = getStatus(b.id);
    const entry = state.notes[b.id] || {};
    const open = Lead.isOpenNow(b.hours);
    const mobile = b.phones.find(Lead.isSgMobile);
    const gmapsQuery = encodeURIComponent(`${b.name} ${b.address || 'Singapore'}`);
    const gmaps = `https://www.google.com/maps/search/?api=1&query=${gmapsQuery}`;
    const street = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${b.lat},${b.lon}`;
    const search = `https://www.google.com/search?q=${encodeURIComponent(b.name + ' Singapore')}`;
    const directions = `https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lon}`;
    const osm = `https://www.openstreetmap.org/${b.id}`;

    const phones = b.phones.length
      ? b.phones.map((p) => `<a href="tel:${esc(p.replace(/\s/g, ''))}">${esc(p)}</a>`).join('<br>')
      : '<span style="color:var(--muted)">No phone listed</span>';

    const badge = open === true ? '<span class="badge open">Open now</span>' : open === false ? '<span class="badge closed">Closed now</span>' : '';

    return `
      <div class="hero">
        <div class="ph"><div>${esc(b.icon)}<small class="phnote">${b.image ? '' : cfg.mapillaryToken ? 'Looking for a street photo…' : 'No photo on file'}</small></div></div>
        ${b.image ? `<img src="${esc(b.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <button class="close" data-act="close" aria-label="Close">✕</button>
      </div>
      <div class="dbody">
        <div>
          <h2>${esc(b.name)}</h2>
          <div class="cat"><span>${esc(b.cat)}</span> ${badge}</div>
        </div>

        <div class="btnrow">
          ${b.phones.length ? `<a class="btn primary" href="tel:${esc(b.phones[0].replace(/\s/g, ''))}">📞 Call</a>` : ''}
          ${mobile ? `<a class="btn wa" target="_blank" rel="noopener noreferrer" href="${esc(Lead.whatsappUrl(mobile))}">WhatsApp</a>` : ''}
          <a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(directions)}">🧭 Directions</a>
          <a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(street)}">📷 Street View</a>
        </div>

        <div class="kv">
          <div><span class="k">📍</span><span>${b.address ? esc(b.address) : '<span style="color:var(--muted)">No address listed</span>'}</span></div>
          <div><span class="k">☎️</span><span>${phones}</span></div>
          ${b.email ? `<div><span class="k">✉️</span><a href="mailto:${esc(b.email)}">${esc(b.email)}</a></div>` : ''}
          <div><span class="k">🕒</span><span class="hours">${b.hours ? esc(b.hours) : '<span style="color:var(--muted)">No hours listed</span>'}</span></div>
          ${b.facebook ? `<div><span class="k">f</span><a target="_blank" rel="noopener noreferrer" href="${esc(b.facebook)}">Facebook page</a></div>` : ''}
          ${b.instagram ? `<div><span class="k">◎</span><a target="_blank" rel="noopener noreferrer" href="${esc(b.instagram)}">Instagram</a></div>` : ''}
          ${b.updated ? `<div><span class="k">🗓️</span><span style="color:var(--muted)">Last edited on OpenStreetMap: ${esc(b.updated)}</span></div>` : ''}
        </div>

        ${ageNote(b.updated)}
        <div class="checknote">Before you pitch: <a target="_blank" rel="noopener noreferrer" href="${esc(search)}">search Google for “${esc(b.name)}”</a> to confirm they really have no website.${b.facebook || b.instagram ? ' They already have a social page — a good opening for a proper site.' : ''}</div>

        <div class="field">
          <label for="stSel">Lead status</label>
          <select id="stSel">
            ${STATUSES.map((s) => `<option value="${s.key}"${s.key === st ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="noteTxt">Notes</label>
          <textarea id="noteTxt" placeholder="Who you spoke to, what they said, follow-up date…">${esc(entry.note || '')}</textarea>
        </div>

        <div class="btnrow">
          <a class="btn small" target="_blank" rel="noopener noreferrer" href="${esc(gmaps)}">Open in Google Maps</a>
          <a class="btn small" target="_blank" rel="noopener noreferrer" href="${esc(osm)}">View / fix on OpenStreetMap</a>
        </div>
      </div>`;
  }

  /* ------------------------ street photos (Mapillary) ----------------------- */

  const photoCache = new Map();

  function bearing(lat1, lon1, lat2, lon2) {
    const r = Math.PI / 180;
    const y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
    const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
    return ((Math.atan2(y, x) / r) + 360) % 360;
  }
  const angleDiff = (a, b) => {
    const d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
  };

  // Finds a recent street-level photo taken near the business AND pointing towards it.
  async function findStreetPhoto(b) {
    if (!cfg.mapillaryToken) return null;
    if (photoCache.has(b.id)) return photoCache.get(b.id);
    const d = 0.0003; // roughly 33 m each way
    const url =
      'https://graph.mapillary.com/images?' +
      new URLSearchParams({
        access_token: cfg.mapillaryToken,
        fields: 'id,thumb_1024_url,captured_at,compass_angle,is_pano,geometry',
        bbox: [b.lon - d, b.lat - d, b.lon + d, b.lat + d].join(','),
        limit: '60',
      });
    let best = null;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      const now = Date.now();
      const candidates = (json.data || [])
        .filter((i) => i.thumb_1024_url && !i.is_pano && i.geometry && i.geometry.coordinates && typeof i.compass_angle === 'number')
        .map((i) => {
          const lon = i.geometry.coordinates[0];
          const lat = i.geometry.coordinates[1];
          const dist = Lead.distanceKm(lat, lon, b.lat, b.lon) * 1000;
          const facing = angleDiff(i.compass_angle, bearing(lat, lon, b.lat, b.lon));
          const years = i.captured_at ? (now - i.captured_at) / (365.25 * 24 * 3600 * 1000) : 10;
          return { id: i.id, url: i.thumb_1024_url, captured: i.captured_at, dist, facing, score: dist + years * 10 };
        })
        .filter((i) => i.facing <= 60 && i.dist >= 3); // must point at the shop, and not be right on top of it
      candidates.sort((x, y) => x.score - y.score);
      best = candidates[0] || null;
    } catch (e) {
      best = null; // no internet / token problem: just show no photo
    }
    photoCache.set(b.id, best);
    return best;
  }

  async function loadStreetPhoto(b) {
    const photo = await findStreetPhoto(b);
    if (state.selectedId !== b.id) return; // user already moved on
    const hero = el.detail.querySelector('.hero');
    if (!hero || hero.querySelector('img')) return;
    const note = hero.querySelector('.phnote');
    if (!photo) {
      if (note) note.textContent = cfg.mapillaryToken ? 'No street photo found nearby' : 'No photo on file';
      return;
    }
    const img = document.createElement('img');
    img.alt = 'Street-level photo near ' + b.name;
    img.referrerPolicy = 'no-referrer';
    img.src = photo.url;
    const credit = document.createElement('a');
    credit.className = 'credit';
    credit.target = '_blank';
    credit.rel = 'noopener noreferrer';
    credit.href = 'https://www.mapillary.com/app/?pKey=' + encodeURIComponent(photo.id);
    const year = photo.captured ? ' · ' + new Date(photo.captured).getFullYear() : '';
    credit.textContent = 'Street photo (may not show this exact shop) · Mapillary, CC BY-SA' + year;
    img.addEventListener('error', () => {
      img.remove();
      credit.remove();
      if (note) note.textContent = 'No street photo found nearby';
    });
    hero.insertBefore(img, hero.querySelector('.close'));
    hero.appendChild(credit);
  }

  function openDetail(id) {
    const b = state.byId.get(id);
    if (!b) return;
    state.selectedId = id;
    el.detail.innerHTML = detailHtml(b);
    el.detail.hidden = false;
    el.detail.scrollTop = 0;

    const img = el.detail.querySelector('.hero img');
    if (img) img.addEventListener('error', () => img.remove());
    if (!b.image) loadStreetPhoto(b);

    if (selRing) map.removeLayer(selRing);
    selRing = L.circleMarker([b.lat, b.lon], { radius: 15, weight: 3, color: '#2563eb', fill: false, interactive: false }).addTo(map);

    if (!isNarrow()) {
      map.panInside([b.lat, b.lon], { paddingTopLeft: [30, 30], paddingBottomRight: [440, 40], animate: true });
    }
    try {
      history.replaceState(null, '', '#' + encodeURIComponent(id));
    } catch (e) { /* ignore */ }
    markSelectedInList();
  }

  function closeDetail() {
    el.detail.hidden = true;
    state.selectedId = null;
    if (selRing) {
      map.removeLayer(selRing);
      selRing = null;
    }
    try {
      history.replaceState(null, '', location.pathname + location.search);
    } catch (e) { /* ignore */ }
    markSelectedInList();
  }

  function markSelectedInList() {
    el.list.querySelectorAll('.item').forEach((li) => li.classList.toggle('sel', li.dataset.id === state.selectedId));
  }

  // Zoom to a lead (handles clusters), then open its details.
  function focusLead(id) {
    const b = state.byId.get(id);
    const m = state.markers.get(id);
    if (!b) return;
    if (m && cluster.hasLayer(m)) {
      cluster.zoomToShowLayer(m, () => openDetail(id));
    } else {
      map.setView([b.lat, b.lon], Math.max(map.getZoom(), 17));
      openDetail(id);
    }
  }

  /* --------------------------- status / notes events ----------------------- */

  function onStatusChange(id, status) {
    setEntry(id, { status });
    const m = state.markers.get(id);
    if (m) m.setStyle({ fillColor: colorOf(id) });
    if (el.status.value) applyFilters(); // the list is filtered by status
    else updateList();
  }

  let noteTimer;
  function onNoteInput(id, note) {
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => setEntry(id, { note, status: getStatus(id) }), 300);
  }

  /* ------------------------------- export / import ------------------------- */

  function download(filename, text, mime) {
    const blob = new Blob([text], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function csvCell(v, isPhone) {
    let s = String(v == null ? '' : v);
    if (isPhone) s = s.replace(/^\+(\d+) /, '(+$1) '); // keeps Excel from reading "+65…" as a formula
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet-formula safety for text from the internet
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function exportCsv() {
    const head = ['Name', 'Category', 'Address', 'Phone', 'WhatsApp', 'Email', 'Opening hours', 'Facebook', 'Instagram', 'Google Maps', 'Status', 'Notes', 'Last OSM edit'];
    const rows = state.filtered.map((b) => {
      const mobile = b.phones.find(Lead.isSgMobile);
      const entry = state.notes[b.id] || {};
      return [
        csvCell(b.name),
        csvCell(b.cat),
        csvCell(b.address),
        csvCell(b.phones.join(' / '), true),
        csvCell(mobile ? Lead.whatsappUrl(mobile) : ''),
        csvCell(b.email),
        csvCell(b.hours),
        csvCell(b.facebook),
        csvCell(b.instagram),
        csvCell(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.name + ' ' + (b.address || 'Singapore'))}`),
        csvCell(STATUS_BY_KEY[getStatus(b.id)].label),
        csvCell(entry.note || ''),
        csvCell(b.updated),
      ].join(',');
    });
    const csv = '﻿' + [head.map((h) => csvCell(h)).join(','), ...rows].join('\r\n');
    download(`sg-leads-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8');
  }

  function exportStatuses() {
    const payload = { app: 'sg-leads', version: 1, exported: new Date().toISOString(), notes: state.notes };
    download(`sg-leads-statuses-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), 'application/json');
  }

  function importStatuses(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!data || data.app !== 'sg-leads' || typeof data.notes !== 'object') throw new Error('bad file');
        let merged = 0;
        for (const [id, incoming] of Object.entries(data.notes)) {
          if (!state.byId.has(id) || !incoming || !STATUS_BY_KEY[incoming.status]) continue;
          const mine = state.notes[id];
          if (!mine || (incoming.t || 0) > (mine.t || 0)) {
            state.notes[id] = { status: incoming.status, note: String(incoming.note || ''), t: Number(incoming.t) || Date.now() };
            const m = state.markers.get(id);
            if (m) m.setStyle({ fillColor: colorOf(id) });
            merged++;
          }
        }
        saveNotes();
        applyFilters();
        alert(`Imported. ${merged} lead(s) updated.`);
      } catch (e) {
        alert("That file doesn't look like an SG Leads statuses export.");
      }
    };
    reader.readAsText(file);
  }

  /* ------------------------------- near me --------------------------------- */

  function locateMe() {
    if (!navigator.geolocation) {
      alert("Your browser can't share your location.");
      return;
    }
    el.btnNear.textContent = 'Locating…';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        el.btnNear.textContent = 'Near me';
        state.userLoc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (youMarker) map.removeLayer(youMarker);
        youMarker = L.circleMarker([state.userLoc.lat, state.userLoc.lng], {
          radius: 9, weight: 3, color: '#ffffff', fillColor: '#0ea5e9', fillOpacity: 1, interactive: false,
        }).addTo(map);
        map.setView([state.userLoc.lat, state.userLoc.lng], 15);
        updateList();
      },
      () => {
        el.btnNear.textContent = 'Near me';
        alert('Could not get your location. Allow location access in your browser and try again.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  /* ---------------------------------- wiring -------------------------------- */

  function bindUi() {
    let t;
    el.q.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(applyFilters, 200);
    });
    [el.cat, el.status, el.fPhone, el.fOpen, el.fRecent, el.fSocial].forEach((c) => c.addEventListener('change', applyFilters));

    el.list.addEventListener('click', (e) => {
      const li = e.target.closest('.item');
      if (li) focusLead(li.dataset.id);
    });
    el.list.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const li = e.target.closest('.item');
      if (li) focusLead(li.dataset.id);
    });

    el.detail.addEventListener('click', (e) => {
      if (e.target.closest('[data-act="close"]')) closeDetail();
    });
    el.detail.addEventListener('change', (e) => {
      if (e.target.id === 'stSel' && state.selectedId) onStatusChange(state.selectedId, e.target.value);
    });
    el.detail.addEventListener('input', (e) => {
      if (e.target.id === 'noteTxt' && state.selectedId) onNoteInput(state.selectedId, e.target.value);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !el.detail.hidden) closeDetail();
    });

    el.btnNear.addEventListener('click', locateMe);
    el.btnCsv.addEventListener('click', exportCsv);
    el.btnExportStatus.addEventListener('click', exportStatuses);
    el.fileImport.addEventListener('change', () => {
      if (el.fileImport.files[0]) importStatuses(el.fileImport.files[0]);
      el.fileImport.value = '';
    });
  }

  function showLoadError(err) {
    el.dataInfo.textContent = 'Could not load data';
    el.listHead.textContent = '';
    el.list.innerHTML =
      '<li class="empty"><b>Couldn’t load businesses.json.</b><br>' +
      'If you opened index.html by double-clicking it, browsers block that — run a tiny local server instead:<br>' +
      '<code>python3 -m http.server 8000</code> and open http://localhost:8000<br><br>' +
      `<small>${esc(err && err.message)}</small></li>`;
  }

  async function init() {
    loadNotes();
    buildMap();
    buildLegend();
    bindUi();

    let data;
    try {
      const res = await fetch('businesses.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      data = await res.json();
    } catch (err) {
      showLoadError(err);
      return;
    }

    state.all = data.businesses.map((b) => Object.assign(b, { _search: `${b.name} ${b.cat} ${b.address || ''}`.toLowerCase() }));
    state.byId = new Map(state.all.map((b) => [b.id, b]));
    el.sampleBanner.hidden = !data.sample;
    const gen = data.generated ? new Date(data.generated).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' }) : 'unknown';
    el.dataInfo.textContent = `${state.all.length.toLocaleString()} businesses with no website listed · data from ${gen}`;

    buildCategoryOptions();
    createMarkers();
    applyFilters();

    if (location.hash.length > 1) {
      const id = decodeURIComponent(location.hash.slice(1));
      if (state.byId.has(id)) focusLead(id);
    }
  }

  init();
})();
