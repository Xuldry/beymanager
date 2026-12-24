(function () {
  'use strict';

  var BASE_BLADES = window.BLADES_DATA || [];
  var BASE_RATCHETS = window.RATCHETS_DATA || [];
  var BASE_BITS = window.BITS_DATA || [];

  var BLADES, RATCHETS, BITS, STANDARD_BLADES, CX_LOCKCHIPS, CX_MAINBLADES, CX_ASSISTBLADES, byId;
  var FULL_BEY_PRODUCTS, FULL_BEY_BY_ID;
  var BOOTSTRAP_CACHE;

  function rebuildDerived() {
    BLADES = BASE_BLADES.concat(store.customParts.blades);
    RATCHETS = BASE_RATCHETS.concat(store.customParts.ratchets);
    BITS = BASE_BITS.concat(store.customParts.bits);

    STANDARD_BLADES = BLADES.filter(function (b) { return !b.isCX; });
    CX_LOCKCHIPS = BLADES.filter(function (b) { return b.isCX && b.role === 'Lock Chip'; });
    CX_MAINBLADES = BLADES.filter(function (b) { return b.isCX && b.role === 'Main Blade'; });
    CX_ASSISTBLADES = BLADES.filter(function (b) { return b.isCX && b.role === 'Assist Blade'; });

    byId = { blades: {}, ratchets: {}, bits: {} };
    BLADES.forEach(function (b) { byId.blades[b.id] = b; });
    RATCHETS.forEach(function (r) { byId.ratchets[r.id] = r; });
    BITS.forEach(function (b) { byId.bits[b.id] = b; });

    FULL_BEY_PRODUCTS = computeFullBeyProducts();
    FULL_BEY_BY_ID = {};
    FULL_BEY_PRODUCTS.forEach(function (p) { FULL_BEY_BY_ID[p.id] = p; });

    window.BeyScoring.shapeAllParts(BLADES, RATCHETS, BITS);
    BOOTSTRAP_CACHE = window.BeyScoring.buildBootstrapCache(BLADES, RATCHETS, BITS);
    applyMetaData();
  }

  // Resolves data/meta.js's weekly bbxhub.net snapshot (rank/score/trend per
  // part, matched by name) onto the matching part objects as
  // metaTier/metaRank/metaScore/metaTrend/metaNote/metaUpdated. Re-derived
  // every rebuildDerived() call, never hand-edited into the part data files —
  // replace data/meta.js wholesale with a fresh export to update. A part not
  // in this week's report simply has no meta fields, same as before any
  // snapshot existed.
  function metaTrendPhrase(trend) {
    if (trend == null) return '';
    if (trend === 'new') return 'new this week';
    var n = parseInt(trend, 10);
    if (isNaN(n) || n === 0) return 'steady';
    return n > 0 ? 'up ' + n : 'down ' + Math.abs(n);
  }

  function metaTierForRank(rank) {
    return rank <= 3 ? 'S' : rank <= 7 ? 'A' : 'B';
  }

  // Your own manually-entered tier list (store.customMeta) always wins over
  // the bundled data/meta.js snapshot when one exists — it's a full wholesale
  // replacement, never a merge, so entering a new week's list automatically
  // discards the previous one.
  function getActiveMeta() {
    return store.customMeta || window.META_DATA || null;
  }

  // BLADES/RATCHETS/BITS hold the same shared objects across every
  // rebuildDerived() call (concat() doesn't clone them), so a part tagged by
  // a previous meta snapshot but absent from the new one would otherwise keep
  // showing last week's rank/tier forever. Clear every meta field first so a
  // replacement snapshot — manual or bundled — always starts from a blank
  // slate rather than merging onto whatever was there before.
  function clearMetaFields(part) {
    delete part.metaTier;
    delete part.metaRank;
    delete part.metaScore;
    delete part.metaTrend;
    delete part.metaUpdated;
    delete part.metaNote;
  }

  function applyMetaData() {
    BLADES.forEach(clearMetaFields);
    RATCHETS.forEach(clearMetaFields);
    BITS.forEach(clearMetaFields);
    var meta = getActiveMeta();
    if (!meta) return;
    var updated = meta.metaUpdated;

    function applyRanked(part, row) {
      if (!part) return;
      part.metaTier = metaTierForRank(row.rank);
      part.metaRank = row.rank;
      part.metaScore = row.score;
      part.metaTrend = row.trend;
      part.metaUpdated = updated;
      part.metaNote = 'Rank #' + row.rank + ' this week (' + row.score + ' uses) · ' + metaTrendPhrase(row.trend);
    }

    (meta.blades || []).forEach(function (row) {
      applyRanked(BLADES.find(function (b) { return squash(b.name) === squash(row.name); }), row);
    });
    (meta.ratchets || []).forEach(function (row) {
      applyRanked(byId.ratchets[row.name], row);
    });
    (meta.bits || []).forEach(function (row) {
      applyRanked(byId.bits[row.code] || BITS.find(function (b) { return squash(b.name) === squash(row.name); }), row);
    });

    // CX parts here carry no rank/score, just "seen in this week's top
    // builds" — a flat signal, not a ranked one. Names with no match in our
    // database yet (a part we haven't scraped in) are silently skipped
    // rather than guessed at.
    if (meta.cx) {
      var cxNames = [].concat(meta.cx.lockChips || [], meta.cx.overBlades || [], meta.cx.assistBlades || []);
      cxNames.forEach(function (name) {
        var blade = BLADES.find(function (b) { return b.isCX && squash(b.name) === squash(name); });
        if (!blade) return;
        blade.metaTier = blade.metaTier || 'A';
        blade.metaUpdated = updated;
        blade.metaNote = 'Seen in this week’s top CX builds';
      });
    }
  }

  // Reconstructs "as sold" Blade+Ratchet+Bit (or, for CX, LockChip+MainBlade+
  // AssistBlade+Ratchet+Bit) groupings purely from the scraped `includedIn` /
  // `productCode` cross-references already in the data — no extra scraping.
  // A product code with more than one valid ratchet/bit (random boosters) is
  // expanded into one selectable row per real pairing rather than guessed at.
  function explicitReleases() {
    return (window.RELEASES_DATA || []).concat(window.CX_PRODUCTS_DATA || []);
  }

  // Every known release of a part = its color variants, one per release:
  // explicit releases first, then any product code the part is listed under
  // that no explicit release already accounts for.
  function partVariants(cat, id) {
    var p = byId[cat][id];
    if (!p) return [];
    var covered = {}, out = [];
    explicitReleases().forEach(function (rel) {
      var has = cat === 'blades' ? rel.blades.indexOf(id) !== -1 : (cat === 'ratchets' ? rel.ratchet === id : rel.bit === id);
      if (!has) return;
      var codes = rel.codes.concat(rel.hasbroCodes);
      codes.forEach(function (c) { covered[c] = true; });
      out.push({ key: rel.id, label: rel.hasbroName || rel.name, sub: codes.join(' / ') });
    });
    var seen = {};
    [p.productCode].concat(p.altCodes || [], p.includedIn || []).forEach(function (code) {
      if (!code || covered[code] || seen[code]) return;
      seen[code] = true;
      var names = cat === 'blades' ? [] : STANDARD_BLADES.filter(function (b) {
        return b.productCode === code || (b.altCodes || []).indexOf(code) !== -1;
      }).map(function (b) { return spacedPartName(b.name); });
      out.push({ key: code, label: code, sub: names.length > 3 ? names.slice(0, 3).join(', ') + '…' : names.join(', ') });
    });
    return out;
  }

  function computeFullBeyProducts() {
    var CAP = 12;
    var products = [];

    // A blade can have more than one real retail SKU (e.g. a Hasbro/EU
    // re-release pairs it with a different ratchet/bit than the original
    // Takara Tomy code) — check productCode plus any known altCodes and
    // dedupe the resulting (blade,ratchet,bit) triples by id.
    var seenIds = {};
    (window.RELEASES_DATA || []).forEach(function (r) {
      if (r.blades.length === 1) seenIds['fb-' + r.blades[0] + '-' + (r.ratchet || 'integrated') + '-' + r.bit] = true;
    });
    STANDARD_BLADES.forEach(function (blade) {
      var codes = (blade.productCode ? [blade.productCode] : []).concat(blade.altCodes || []);
      codes.forEach(function (code) {
        // A blade with its ratchet built in (e.g. Vanish Lucifer) is sold with
        // just a bit — pair it with a null ratchet instead of requiring one.
        var rs = blade.integratedRatchet ? [null] : RATCHETS.filter(function (r) { return (r.includedIn || []).indexOf(code) !== -1; });
        var bs = BITS.filter(function (b) { return (b.includedIn || []).indexOf(code) !== -1; });
        if (!rs.length || !bs.length) return;
        var combos = [];
        rs.forEach(function (r) { bs.forEach(function (b) { combos.push([r, b]); }); });
        combos.slice(0, CAP).forEach(function (pair) {
          var id = 'fb-' + blade.id + '-' + (pair[0] ? pair[0].id : 'integrated') + '-' + pair[1].id;
          if (seenIds[id]) return;
          seenIds[id] = true;
          products.push({
            id: id,
            label: blade.name + ' (' + (pair[0] ? pair[0].id + ' / ' : '') + pair[1].name + ')',
            sub: code + (combos.length > 1 ? ' · one of ' + combos.length + ' known pairings for this code' : ''),
            image: blade.image, isCX: false,
            blades: [blade.id], ratchet: pair[0] ? pair[0].id : null, bit: pair[1].id,
            variantKey: code
          });
        });
      });
    });

    // Explicit release lists (data/releases.js, data/cx_products.js) — exact
    // parts, no guessing. CX needs this because random boosters hold several
    // different sets under one code, and Expand Blade sets have four blade pieces.
    explicitReleases().forEach(function (rel) {
      var parts = rel.blades.map(function (id) { return byId.blades[id]; });
      var bit = byId.bits[rel.bit];
      if (parts.some(function (b) { return !b; }) || !bit || (rel.ratchet && !byId.ratchets[rel.ratchet])) return;
      var isCX = parts[0].isCX;
      var face = parts.find(function (b) { return b.role === 'Metal Blade' || b.role === 'Main Blade'; }) || parts[0];
      var partNames = parts.map(function (b) { return b.name; }).concat(rel.ratchet ? [rel.ratchet] : [], [bit.name]);
      var codes = rel.codes.concat(rel.hasbroCodes);
      products.push({
        id: rel.id,
        label: rel.name,
        sub: partNames.join(' · ') + (codes.length ? ' — ' + codes.join(' / ') : '') + (rel.hasbroName ? ' · Hasbro: ' + rel.hasbroName : ''),
        image: face.image, isCX: isCX,
        blades: rel.blades.slice(), ratchet: rel.ratchet || null, bit: rel.bit,
        variantKey: rel.id
      });
    });

    products.sort(function (a, b) { return a.label.localeCompare(b.label); });
    return products;
  }

  // ---------------- storage ----------------
  var STORE_KEY = 'beymanager_v1';
  var store = loadStore();
  rebuildDerived();

  // backupVersion 6: owned[cat][id] went from `true` to a count per color
  // variant, { variantKey: copies }, where the key is a release id/code and ''
  // means "color not specified". Older data is upgraded on load as one
  // unspecified copy.
  // backupVersion 5: adds customMeta (your own manually-entered weekly tier
  // list, overriding the bundled data/meta.js snapshot when present), on top
  // of backupVersion 3's decks. Purely additive — an older backup still
  // imports cleanly, it just starts with none saved. Fields from the removed
  // stats/battle features (battles, opponentProfiles, ordinalLists,
  // measuredOverrides, learnedStats, weightOverrides) are no longer read or
  // created, but are left untouched if present so old backups round-trip.
  function normalizeOwned(map) {
    Object.keys(map).forEach(function (id) {
      var v = map[id], out = {};
      if (v === true) out[''] = 1;
      else if (typeof v === 'number') out[''] = v;
      else if (v && typeof v === 'object') out = v;
      Object.keys(out).forEach(function (k) {
        out[k] = Math.floor(Number(out[k]));
        if (!(out[k] > 0)) delete out[k];
      });
      if (Object.keys(out).length) map[id] = out;
      else delete map[id];
    });
  }

  function normalizeStore(s) {
    if (!s || typeof s !== 'object') s = {};
    if (!s.owned || typeof s.owned !== 'object') s.owned = {};
    if (!s.owned.blades) s.owned.blades = {};
    if (!s.owned.ratchets) s.owned.ratchets = {};
    if (!s.owned.bits) s.owned.bits = {};
    normalizeOwned(s.owned.blades);
    normalizeOwned(s.owned.ratchets);
    normalizeOwned(s.owned.bits);
    if (!Array.isArray(s.combos)) s.combos = [];
    if (!Array.isArray(s.decks)) s.decks = [];
    if (!s.customParts || typeof s.customParts !== 'object') s.customParts = {};
    if (!Array.isArray(s.customParts.blades)) s.customParts.blades = [];
    if (!Array.isArray(s.customParts.ratchets)) s.customParts.ratchets = [];
    if (!Array.isArray(s.customParts.bits)) s.customParts.bits = [];
    if (s.customMeta !== null && typeof s.customMeta !== 'object') s.customMeta = null;
    if (s.customMeta === undefined) s.customMeta = null;
    return s;
  }

  function loadStore() {
    var s = null;
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) s = JSON.parse(raw);
    } catch (e) { /* ignore */ }
    return normalizeStore(s);
  }

  function saveStore() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) { /* ignore */ }
  }

  function isOwned(cat, id) { return !!store.owned[cat][id]; }
  function ownedVariantCount(cat, id, key) { return (store.owned[cat][id] && store.owned[cat][id][key]) || 0; }
  function ownedCount(cat, id) {
    var v = store.owned[cat][id] || {};
    return Object.keys(v).reduce(function (n, k) { return n + v[k]; }, 0);
  }
  // Changes how many copies of one variant are owned. Doesn't save — callers
  // often change several parts at once, then call saveStore().
  function changeOwned(cat, id, key, delta) {
    var v = store.owned[cat][id] || {};
    var n = (v[key] || 0) + delta;
    if (n > 0) v[key] = n; else delete v[key];
    if (Object.keys(v).length) store.owned[cat][id] = v;
    else delete store.owned[cat][id];
  }

  // ---------------- backup / restore ----------------
  // No backend exists (static site) — a downloaded .json file is the closest
  // thing to a real, portable, user-controlled "database file" this app can
  // offer, and doubles as the way to move data between devices/browsers.
  function backupSummary(s) {
    var partCount = Object.keys(s.owned.blades).length + Object.keys(s.owned.ratchets).length + Object.keys(s.owned.bits).length;
    return partCount + ' owned part' + (partCount === 1 ? '' : 's') + ', ' + s.combos.length + ' saved combo' + (s.combos.length === 1 ? '' : 's');
  }

  document.getElementById('btnExportBackup').addEventListener('click', function () {
    var payload = { app: 'beymanager', backupVersion: 6, exportedAt: new Date().toISOString(), data: store };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = 'beymanager-backup-' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  });

  var importInput = document.getElementById('importBackupInput');
  document.getElementById('btnImportBackup').addEventListener('click', function () {
    importInput.value = '';
    importInput.click();
  });
  importInput.addEventListener('change', function () {
    var file = importInput.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try { parsed = JSON.parse(reader.result); } catch (e) {
        alert('That file isn\'t valid JSON — couldn\'t read it as a BeyManager backup.');
        return;
      }
      var incoming = parsed && parsed.data ? parsed.data : parsed;
      if (!incoming || !incoming.owned || !incoming.combos) {
        alert('That file doesn\'t look like a BeyManager backup.');
        return;
      }
      incoming = normalizeStore(incoming);
      confirmImport(incoming);
    };
    reader.readAsText(file);
  });

  function confirmImport(incoming) {
    document.getElementById('modalContent').innerHTML =
      '<div class="modal-content">' +
      '<h2 style="margin:0 0 10px">Restore this backup?</h2>' +
      '<p class="hint">Backup file: <b>' + escapeHtml(backupSummary(incoming)) + '</b></p>' +
      '<p class="hint">Your current data here: <b>' + escapeHtml(backupSummary(store)) + '</b></p>' +
      '<p class="hint" style="color:var(--attack)">This replaces everything currently in this browser with the backup file. Export a backup first if you want to keep what\'s here.</p>' +
      '<button class="modal-own-btn" id="importConfirmBtn" style="border-color:var(--attack);color:var(--attack)">Replace my data with this backup</button>' +
      '<button class="modal-own-btn" id="importCancelBtn" style="margin-top:8px">Cancel</button>' +
      '</div>';
    document.getElementById('importConfirmBtn').addEventListener('click', function () {
      store = incoming;
      saveStore();
      rebuildDerived();
      populateSeriesFilter();
      renderDatabase();
      refreshComboSelects();
      renderOwnershipSummary();
      renderSavedCombos();
      renderSavedDecks();
      renderBuyNext();
      closeModal();
    });
    document.getElementById('importCancelBtn').addEventListener('click', closeModal);
    modal.classList.add('open');
  }


  // ---------------- tab navigation ----------------
  document.getElementById('mainTabs').addEventListener('click', function (e) {
    var btn = e.target.closest('.tab-btn');
    if (!btn) return;
    document.querySelectorAll('.tab-btn').forEach(function (b) { b.classList.remove('active'); });
    document.querySelectorAll('.tab-panel').forEach(function (p) { p.classList.remove('active'); });
    btn.classList.add('active');
    document.getElementById('panel-' + btn.dataset.tab).classList.add('active');
    if (btn.dataset.tab === 'mybeys') { renderOwnershipSummary(); renderSavedCombos(); }
    if (btn.dataset.tab === 'builder') { refreshComboSelects(); renderBuyNext(); }
    if (btn.dataset.tab === 'tierlist') { renderTierList(); }
  });

  // ---------------- swipe between main tabs (mobile) ----------------
  // touchstart/touchend only (no touchmove/preventDefault) so ordinary
  // vertical scrolling is never touched — a gesture only counts as a tab
  // swipe once it's finished, horizontal-dominant, past the threshold, and
  // fast enough to be a flick rather than a slow drag.
  (function () {
    var SWIPE_MIN_DX = 60;
    var SWIPE_MAX_DY = 80;
    var SWIPE_MAX_MS = 700;
    var startX = 0, startY = 0, startTime = 0, tracking = false;
    var appEl = document.getElementById('app');

    function blocked() {
      return document.getElementById('partModal').classList.contains('open');
    }

    appEl.addEventListener('touchstart', function (e) {
      if (blocked() || e.touches.length !== 1) { tracking = false; return; }
      tracking = true;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startTime = Date.now();
    }, { passive: true });

    appEl.addEventListener('touchend', function (e) {
      if (!tracking || blocked() || e.touches.length !== 0) { tracking = false; return; }
      tracking = false;
      var t = e.changedTouches[0];
      var dx = t.clientX - startX;
      var dy = t.clientY - startY;
      if (Date.now() - startTime > SWIPE_MAX_MS) return;
      if (Math.abs(dx) < SWIPE_MIN_DX || Math.abs(dy) > SWIPE_MAX_DY) return;
      var buttons = Array.prototype.slice.call(document.querySelectorAll('#mainTabs .tab-btn'));
      var activeIdx = buttons.findIndex(function (b) { return b.classList.contains('active'); });
      if (activeIdx === -1) return;
      var nextIdx = activeIdx + (dx < 0 ? 1 : -1);
      if (nextIdx < 0 || nextIdx >= buttons.length) return;
      buttons[nextIdx].click();
    }, { passive: true });
  })();

  // ---------------- database tab ----------------
  var dbState = { partType: 'blades', search: '', series: '', type: '', ownedOnly: false };

  document.getElementById('partTypeTabs').addEventListener('click', function (e) {
    var btn = e.target.closest('.subtab-btn');
    if (!btn) return;
    document.querySelectorAll('.subtab-btn').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
    dbState.partType = btn.dataset.parttype;
    populateSeriesFilter();
    renderDatabase();
  });

  document.getElementById('searchInput').addEventListener('input', function (e) {
    dbState.search = e.target.value.trim().toLowerCase();
    renderDatabase();
  });
  document.getElementById('filterSeries').addEventListener('change', function (e) {
    dbState.series = e.target.value;
    renderDatabase();
  });
  document.getElementById('filterType').addEventListener('change', function (e) {
    dbState.type = e.target.value;
    renderDatabase();
  });
  document.getElementById('filterOwnedOnly').addEventListener('change', function (e) {
    dbState.ownedOnly = e.target.checked;
    renderDatabase();
  });

  function currentDataset() {
    if (dbState.partType === 'blades') return BLADES;
    if (dbState.partType === 'ratchets') return RATCHETS;
    return BITS;
  }

  function populateSeriesFilter() {
    var sel = document.getElementById('filterSeries');
    if (dbState.partType !== 'blades') {
      sel.style.display = 'none';
      dbState.series = '';
      return;
    }
    sel.style.display = '';
    var series = Array.from(new Set(BLADES.map(function (b) { return b.series; }).filter(Boolean)));
    sel.innerHTML = '<option value="">All series</option>' + series.map(function (s) {
      return '<option value="' + s + '">' + s + '</option>';
    }).join('');
  }

  function partDisplayName(cat, p) {
    if (cat === 'ratchets') return p.id;
    return p.name || p.id;
  }

  // Beyblade names get spelled many ways across sources (Hasbro vs Takara Tomy
  // word order, "Dran Sword" vs "DranSword", aliases, etc). Strip spaces/hyphens
  // and match each search word independently so word order and spacing never
  // cause a false "not found".
  function squash(s) { return String(s || '').toLowerCase().replace(/[\s-]+/g, ''); }

  function partSearchHaystack(cat, p) {
    var parts = [partDisplayName(cat, p), p.id, p.productCode || ''].concat(p.aliases || []);
    return squash(parts.join(' '));
  }

  function partMatchesFilters(cat, p) {
    if (dbState.ownedOnly && !isOwned(cat, p.id)) return false;
    if (dbState.type && p.type !== dbState.type) return false;
    if (cat === 'blades' && dbState.series && p.series !== dbState.series) return false;
    if (dbState.search) {
      var hay = partSearchHaystack(cat, p);
      var words = dbState.search.split(/\s+/).filter(Boolean).map(squash);
      if (!words.every(function (w) { return hay.indexOf(w) !== -1; })) return false;
    }
    return true;
  }

  function renderDatabase() {
    var cat = dbState.partType;
    var data = currentDataset().filter(function (p) { return partMatchesFilters(cat, p); });
    var grid = document.getElementById('partGrid');
    if (!data.length) {
      grid.innerHTML = '<div class="empty-state">No parts match these filters.</div>';
    } else {
      grid.innerHTML = data.map(function (p) { return partCardHTML(cat, p); }).join('');
    }
    document.getElementById('count-blades').textContent = BLADES.length;
    document.getElementById('count-ratchets').textContent = RATCHETS.length;
    document.getElementById('count-bits').textContent = BITS.length;
  }

  var PLACEHOLDER_IMG = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#1f2330"/><text x="50" y="55" font-size="12" fill="#5b6178" text-anchor="middle" font-family="sans-serif">no image</text></svg>'
  );
  function partImg(p) { return p.image || PLACEHOLDER_IMG; }

  function partCardHTML(cat, p) {
    var copies = ownedCount(cat, p.id);
    var owned = copies > 0;
    var name = partDisplayName(cat, p);
    var sub = '';
    if (cat === 'blades') {
      sub = (p.productCode || p.series || '') + (typeof p.weight === 'number' ? ' · ' + p.weight + 'g' : '');
      if (p.isCX) sub = (p.role || 'CX') + (sub ? ' · ' + sub : '');
    } else if (cat === 'ratchets') {
      sub = p.height ? p.height + ' dmm' : '';
      if (typeof p.contactPoints === 'number') sub += ' · ' + p.contactPoints + ' pts';
    } else {
      sub = p.shape ? p.shape + ' tip' : '';
      if (typeof p.gearTeeth === 'number') sub += ' · ' + p.gearTeeth + 't';
    }
    var tag = p.isCustom ? '<span class="type-badge" style="background:rgba(255,255,255,0.1);color:var(--text-dim)">Custom</span>' :
      (p.isHasbroRetool ? '<span class="type-badge" style="background:rgba(255,255,255,0.1);color:var(--text-dim)">Hasbro</span>' : '');
    return (
      '<div class="part-card' + (owned ? ' owned' : '') + '" data-cat="' + cat + '" data-id="' + escapeAttr(p.id) + '">' +
        '<div class="owned-check">' + (owned ? (copies > 1 ? '×' + copies : '✓') : '') + '</div>' +
        '<img src="' + partImg(p) + '" alt="' + escapeAttr(name) + '" loading="lazy" onerror="this.style.opacity=0.2">' +
        '<div class="part-name">' + escapeHtml(name) + ' ' + metaTierBadgeHTML(cat, p.id) + '</div>' +
        '<div class="part-sub">' + escapeHtml(sub) + '</div>' +
        (p.type ? '<span class="type-badge type-' + p.type + '">' + p.type + '</span>' : '') + ' ' + tag +
      '</div>'
    );
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function escapeAttr(s) { return escapeHtml(s); }

  document.getElementById('partGrid').addEventListener('click', function (e) {
    var card = e.target.closest('.part-card');
    if (!card) return;
    openPartModal(card.dataset.cat, card.dataset.id);
  });

  // ---------------- part modal ----------------
  var modal = document.getElementById('partModal');
  document.getElementById('modalClose').addEventListener('click', closeModal);
  modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
  function closeModal() { modal.classList.remove('open'); }

  // "− n +" control; the − only appears once there's something to remove.
  function stepperHTML(count, attrs) {
    return '<span class="stepper">' +
      (count ? '<button type="button" class="step-btn" data-step="-1" ' + attrs + ' aria-label="Remove one">−</button><b>' + count + '</b>' : '') +
      '<button type="button" class="step-btn" data-step="1" ' + attrs + ' aria-label="Add one">+</button></span>';
  }

  // Copies owned per color variant. Variants you own (plus "not specified")
  // stay visible; the rest fold away, since a common ratchet has dozens.
  function variantSectionHTML(cat, id) {
    var variants = partVariants(cat, id);
    var known = {};
    variants.forEach(function (v) { known[v.key] = true; });
    // A copy stored under a release no longer in the data still counts.
    Object.keys(store.owned[cat][id] || {}).forEach(function (k) {
      if (k && !known[k]) variants.push({ key: k, label: k, sub: '' });
    });
    function row(v) {
      var n = ownedVariantCount(cat, id, v.key);
      return '<div class="variant-row' + (n ? ' owned' : '') + '"><div><div class="name">' + escapeHtml(v.label) + '</div>' +
        (v.sub ? '<div class="reason">' + escapeHtml(v.sub) + '</div>' : '') + '</div>' +
        stepperHTML(n, 'data-key="' + escapeAttr(v.key) + '"') + '</div>';
    }
    var mine = variants.filter(function (v) { return ownedVariantCount(cat, id, v.key); });
    var others = variants.filter(function (v) { return !ownedVariantCount(cat, id, v.key); });
    var total = ownedCount(cat, id);
    return '<div id="variantSection" style="margin-top:14px">' +
      '<div class="variant-head">' + (total ? '✓ You own ' + total : 'Not in your collection') + '</div>' +
      mine.map(row).join('') +
      row({ key: '', label: variants.length ? 'Color not specified' : 'My copies', sub: '' }) +
      (others.length ? '<details><summary>' + (mine.length ? 'Other releases' : 'Pick the release / color') + ' (' + others.length + ')</summary>' + others.map(row).join('') + '</details>' : '') +
      '</div>';
  }

  function openPartModal(cat, id) {
    var p = byId[cat][id];
    if (!p) return;
    var name = partDisplayName(cat, p);
    var rows = [];
    if (cat === 'blades') {
      rows.push(['Series', p.series]);
      if (p.role) rows.push(['Role', p.role]);
      rows.push(['Type', p.type]);
      rows.push(['Spin', p.spin === 'R' ? 'Right (R)' : (p.spin === 'L' ? 'Left (L)' : '—')]);
      rows.push(['Weight', typeof p.weight === 'number' ? p.weight + ' g' : 'Not published']);
      rows.push(['Contact points', p.contactPoints != null ? p.contactPoints : '—']);
      if (p.productCode) rows.push(['Product code', p.productCode]);
      if (p.includedIn && p.includedIn.length) rows.push(['Included in', p.includedIn.join(', ')]);
    } else if (cat === 'ratchets') {
      rows.push(['Type', p.type]);
      rows.push(['Contact points', p.contactPoints != null ? p.contactPoints : '—']);
      rows.push(['Height', p.height != null ? p.height + ' dmm' : '—']);
      rows.push(['Metal', p.isMetal ? 'Yes' : 'No']);
      rows.push(['Simplified design', p.isSimple ? 'Yes' : 'No']);
      if (p.includedIn && p.includedIn.length) rows.push(['Included in', p.includedIn.join(', ')]);
    } else {
      rows.push(['Type', p.type]);
      rows.push(['Tip shape', p.shape || '—']);
      rows.push(['Gear teeth', p.gearTeeth != null ? p.gearTeeth : '—']);
      rows.push(['Shaft width', p.shaftWidth != null ? p.shaftWidth : '—']);
      rows.push(['Height', p.height != null ? p.height : '—']);
      rows.push(['Fused (integrated ratchet)', p.isFused ? 'Yes' : 'No']);
      if (p.includedIn && p.includedIn.length) rows.push(['Included in', p.includedIn.join(', ')]);
    }
    if (p.aliases && p.aliases.length) rows.push(['Also known as', p.aliases.join(', ')]);

    document.getElementById('modalContent').innerHTML =
      '<div class="modal-content">' +
      '<img src="' + partImg(p) + '" alt="' + escapeAttr(name) + '">' +
      '<h2 style="margin:0 0 4px">' + escapeHtml(name) + ' <span style="font-weight:400;color:var(--text-dim);font-size:14px">(' + id + ')</span> ' + metaTierBadgeHTML(cat, id) + '</h2>' +
      (p.metaNote ? '<p class="hint" style="margin:0 0 4px">' + escapeHtml(p.metaNote) + (p.metaUpdated ? ' (as of ' + escapeHtml(p.metaUpdated) + ')' : '') + '</p>' : '') +
      (p.note ? '<p class="hint" style="margin:0 0 10px">' + escapeHtml(p.note) + '</p>' : '') +
      rows.map(function (r) {
        return '<div class="modal-spec-row"><span>' + r[0] + '</span><span>' + escapeHtml(r[1]) + '</span></div>';
      }).join('') +
      variantSectionHTML(cat, id) +
      (p.isCustom ? '<button class="modal-own-btn" id="modalDeleteBtn" style="margin-top:8px;border-color:var(--attack);color:var(--attack)">Remove this custom part</button>' : '') +
      '</div>';
    document.querySelectorAll('#variantSection [data-step]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        changeOwned(cat, id, btn.dataset.key, Number(btn.dataset.step));
        saveStore();
        var openList = document.querySelector('#variantSection details');
        var wasOpen = !!(openList && openList.open);
        var scroller = document.querySelector('.part-modal-inner'), top = scroller.scrollTop;
        openPartModal(cat, id);
        openList = document.querySelector('#variantSection details');
        if (openList) openList.open = wasOpen;
        scroller.scrollTop = top;
        renderDatabase();
        renderOwnershipSummary();
      });
    });
    var delBtn = document.getElementById('modalDeleteBtn');
    if (delBtn) {
      delBtn.addEventListener('click', function () {
        store.customParts[cat] = store.customParts[cat].filter(function (x) { return x.id !== id; });
        delete store.owned[cat][id];
        saveStore();
        rebuildDerived();
        closeModal();
        renderDatabase();
      });
    }
    modal.classList.add('open');
  }

  // ---------------- add custom part ----------------
  function slugify(s) {
    return String(s || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'Part';
  }

  function uniqueId(cat, base) {
    var id = base, n = 1;
    while (byId[cat][id]) { id = base + n; n++; }
    return id;
  }

  document.getElementById('btnAddCustomPart').addEventListener('click', openAddCustomPartModal);

  function openAddCustomPartModal() {
    document.getElementById('modalContent').innerHTML =
      '<div class="modal-content">' +
      '<h2 style="margin:0 0 10px">Add a part I own</h2>' +
      '<p class="hint">For a bey the built-in database is missing — e.g. a Hasbro-exclusive retool with a new name. It\'ll show up in the Database, Combo Builder and Recommendations like any other part.</p>' +
      '<div class="picker-group"><label>Category</label><select id="cpCategory">' +
        '<option value="blades">Blade</option><option value="ratchets">Ratchet</option><option value="bits">Bit</option>' +
      '</select></div>' +
      '<div class="picker-group"><label>Name (or code, e.g. "9-60" for a ratchet)</label><input type="text" id="cpName" placeholder="e.g. Stun Medusa"></div>' +
      '<div class="picker-group"><label>Type</label><select id="cpType">' +
        '<option value="Attack">Attack</option><option value="Defense">Defense</option><option value="Stamina">Stamina</option><option value="Balance">Balance</option>' +
      '</select></div>' +
      '<div class="picker-group"><label>Weight in grams (optional, blades only)</label><input type="number" step="0.1" id="cpWeight" placeholder="e.g. 32.5"></div>' +
      '<div class="picker-group"><label>Note (optional)</label><input type="text" id="cpNote" placeholder="e.g. Hasbro retool of ShinobiShadow"></div>' +
      '<label class="owned-toggle" style="margin:6px 0"><input type="checkbox" id="cpOwned" checked> I own this</label>' +
      '<button class="btn-primary" id="cpSubmit">Add part</button>' +
      '</div>';
    document.getElementById('cpSubmit').addEventListener('click', function () {
      var cat = document.getElementById('cpCategory').value;
      var rawName = document.getElementById('cpName').value.trim();
      if (!rawName) { document.getElementById('cpName').focus(); return; }
      var type = document.getElementById('cpType').value;
      var weightVal = parseFloat(document.getElementById('cpWeight').value);
      var note = document.getElementById('cpNote').value.trim();
      var owned = document.getElementById('cpOwned').checked;

      var id = cat === 'blades' ? uniqueId(cat, 'custom-' + slugify(rawName)) : uniqueId(cat, rawName);
      var part = { id: id, type: type, image: '', isCustom: true, note: note || undefined, includedIn: [] };
      if (cat === 'blades') {
        part.name = rawName;
        part.series = 'Collaboration';
        part.spin = 'R';
        part.weight = isNaN(weightVal) ? null : weightVal;
        part.contactPoints = null;
        part.productCode = null;
        part.isCX = false;
        part.role = null;
      } else if (cat === 'ratchets') {
        part.contactPoints = null;
        part.height = null;
        part.isMetal = false;
        part.isSimple = false;
        part.weightCode = null;
      } else {
        part.name = rawName;
        part.shape = null;
        part.gearTeeth = null;
        part.height = null;
        part.shaftWidth = null;
        part.weightCode = null;
        part.isFused = false;
      }
      store.customParts[cat].push(part);
      if (owned) changeOwned(cat, id, '', 1);
      saveStore();
      rebuildDerived();
      populateSeriesFilter();
      renderDatabase();
      closeModal();
    });
    modal.classList.add('open');
  }

  // ---------------- add a bey I bought ----------------
  function productParts(p) {
    return p.blades.map(function (id) { return ['blades', id]; })
      .concat(p.ratchet ? [['ratchets', p.ratchet]] : [], [['bits', p.bit]]);
  }
  function minOverParts(p, fn) {
    return Math.min.apply(null, productParts(p).map(function (x) { return fn(x[0], x[1]); }));
  }
  // How many complete copies of this exact release are owned.
  function fullBeyCount(p) {
    return minOverParts(p, function (cat, id) { return ownedVariantCount(cat, id, p.variantKey); });
  }
  // True when every part is owned but with no release recorded (typical of
  // anything added before variants existed) — it can be labeled as this
  // release instead of being added a second time.
  function fullBeyUnlabeled(p) {
    return minOverParts(p, function (cat, id) { return ownedVariantCount(cat, id, ''); }) > 0;
  }
  function changeFullBey(p, delta) {
    productParts(p).forEach(function (x) { changeOwned(x[0], x[1], p.variantKey, delta); });
    saveStore();
  }
  function labelFullBey(p) {
    productParts(p).forEach(function (x) { changeOwned(x[0], x[1], '', -1); });
    changeFullBey(p, 1);
  }

  document.getElementById('btnAddBey').addEventListener('click', openAddBeyModal);

  function openAddBeyModal() {
    document.getElementById('modalContent').innerHTML =
      '<div class="modal-content">' +
      '<h2 style="margin:0 0 10px">Add a bey I bought</h2>' +
      '<p class="hint">Search for the set you bought — this adds one copy of each of its parts, in that release\'s color. Bought a second one? Tap + again. If you already had the parts marked as owned, "Already mine" records which release they came from without adding another copy. Set not here? Use "Pick the exact parts yourself" below.</p>' +
      '<input type="search" id="fbSearch" placeholder="e.g. Dran Sword, PhoenixRudder…" ' +
        'style="width:100%;padding:9px 10px;border-radius:10px;border:1px solid var(--border);background:var(--bg-elev-2);color:var(--text);margin-bottom:10px;box-sizing:border-box">' +
      '<div id="fbResults" style="max-height:36vh;overflow-y:auto;display:flex;flex-direction:column;gap:6px"></div>' +
      '<details style="margin-top:14px;border-top:1px solid var(--border);padding-top:10px">' +
        '<summary style="cursor:pointer;font-weight:600;font-size:13px">Not listed? Pick the exact parts yourself</summary>' +
        '<div style="margin-top:10px">' +
          '<div class="picker-group"><label>Blade</label><select id="fbBlade"></select></div>' +
          '<div class="picker-group"><label>Ratchet</label><select id="fbRatchet"></select></div>' +
          '<div class="picker-group"><label>Bit</label><select id="fbBit"></select></div>' +
          '<button class="btn-primary" id="fbManualAdd" style="margin-top:8px">Add one of each</button>' +
        '</div>' +
      '</details>' +
      '</div>';
    var input = document.getElementById('fbSearch');
    input.addEventListener('input', function () { renderFbResults(input.value); });
    renderFbResults('');

    var fbBlade = document.getElementById('fbBlade');
    var fbRatchet = document.getElementById('fbRatchet');
    var fbBit = document.getElementById('fbBit');
    fbBlade.innerHTML = '<option value="">— select —</option>' + STANDARD_BLADES.map(function (b) {
      return '<option value="' + b.id + '">' + escapeHtml(b.name) + (b.productCode ? ' (' + b.productCode + ')' : '') + '</option>';
    }).join('');
    fbRatchet.innerHTML = optionsHTML(RATCHETS, 'ratchets', false);
    fbBit.innerHTML = optionsHTML(BITS, 'bits', false);
    fbBlade.addEventListener('change', function () { syncIntegratedRatchet(fbBlade, fbRatchet, false); });
    document.getElementById('fbManualAdd').addEventListener('click', function () {
      var integrated = bladeHasIntegratedRatchet(fbBlade.value);
      if (!fbBlade.value || (!fbRatchet.value && !integrated) || !fbBit.value) return;
      changeOwned('blades', fbBlade.value, '', 1);
      if (!integrated) changeOwned('ratchets', fbRatchet.value, '', 1);
      changeOwned('bits', fbBit.value, '', 1);
      saveStore();
      renderDatabase();
      renderFbResults(document.getElementById('fbSearch').value);
      var btn = document.getElementById('fbManualAdd');
      btn.textContent = '✓ Added';
      setTimeout(function () { btn.textContent = 'Add one of each'; }, 1200);
    });

    modal.classList.add('open');
    input.focus();
  }

  function renderFbResults(query) {
    var words = query.split(/\s+/).filter(Boolean).map(squash);
    var filtered = FULL_BEY_PRODUCTS.filter(function (p) {
      var hay = squash(p.label + ' ' + p.sub);
      return words.every(function (w) { return hay.indexOf(w) !== -1; });
    });
    var results = document.getElementById('fbResults');
    if (!filtered.length) {
      results.innerHTML = '<div class="empty-state">No matches. If this bey truly isn\'t catalogued, close this and use "+ Add a part I own" instead.</div>';
      return;
    }
    results.innerHTML = filtered.slice(0, 80).map(function (p) {
      var n = fullBeyCount(p);
      var idAttr = 'data-set="' + escapeAttr(p.id) + '"';
      return '<div class="suggested-part-row">' +
        '<img src="' + partImg(p) + '" alt="" loading="lazy" onerror="this.style.opacity=0.2">' +
        '<div><div class="name">' + escapeHtml(p.label) + '</div><div class="reason">' + escapeHtml(p.sub) + '</div></div>' +
        '<div class="fb-actions">' +
          (!n && fullBeyUnlabeled(p) ? '<button class="btn-secondary fb-btn" data-label ' + idAttr + '>Already mine</button>' : '') +
          (n ? stepperHTML(n, idAttr) : '<button class="btn-primary fb-btn" data-step="1" ' + idAttr + '>Add</button>') +
        '</div>' +
        '</div>';
    }).join('');
    results.querySelectorAll('[data-set]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var p = FULL_BEY_BY_ID[btn.dataset.set];
        if (btn.hasAttribute('data-label')) labelFullBey(p);
        else changeFullBey(p, Number(btn.dataset.step));
        var top = results.scrollTop;
        renderFbResults(document.getElementById('fbSearch').value);
        results.scrollTop = top;
        renderDatabase();
        renderOwnershipSummary();
      });
    });
  }

  // ---------------- combo builder ----------------
  function optionsHTML(list, cat, ownedOnly) {
    var filtered = ownedOnly ? list.filter(function (p) { return isOwned(cat, p.id); }) : list;
    if (!filtered.length) return '<option value="">— none available —</option>';
    return '<option value="">— select —</option>' + filtered.map(function (p) {
      return '<option value="' + p.id + '">' + escapeHtml(partDisplayName(cat, p)) + '</option>';
    }).join('');
  }

  var selBlade = document.getElementById('selectBlade');
  var selLock = document.getElementById('selectLockChip');
  var selMain = document.getElementById('selectMainBlade');
  var selAssist = document.getElementById('selectAssistBlade');
  var selRatchet = document.getElementById('selectRatchet');
  var selBit = document.getElementById('selectBit');
  var comboOwnedOnly = document.getElementById('comboOwnedOnly');

  // Blade select includes both standard blades and a CX marker; we detect CX by picking any CX main blade too.
  function refreshComboSelects() {
    var ownedOnly = comboOwnedOnly.checked;
    var bladeOptions = STANDARD_BLADES.slice();
    var showCX = true;
    selBlade.innerHTML = '<option value="">— standard blade —</option>' +
      (ownedOnly ? bladeOptions.filter(function (b) { return isOwned('blades', b.id); }) : bladeOptions)
        .map(function (b) { return '<option value="' + b.id + '">' + escapeHtml(b.name) + ' (' + b.productCode + ')</option>'; }).join('');
    selLock.innerHTML = optionsHTML(CX_LOCKCHIPS, 'blades', ownedOnly);
    selMain.innerHTML = optionsHTML(CX_MAINBLADES, 'blades', ownedOnly);
    selAssist.innerHTML = optionsHTML(CX_ASSISTBLADES, 'blades', ownedOnly);
    selRatchet.innerHTML = optionsHTML(RATCHETS, 'ratchets', ownedOnly);
    selBit.innerHTML = optionsHTML(BITS, 'bits', ownedOnly);
    updateBuilderState();
  }

  comboOwnedOnly.addEventListener('change', refreshComboSelects);

  var cxModeToggle = document.createElement('label');
  cxModeToggle.className = 'owned-toggle';
  cxModeToggle.innerHTML = '<input type="checkbox" id="cxModeCheckbox"> Building a CX combo (Main/Assist/Lock Chip)';
  document.getElementById('pickerBladeStandard').parentNode.insertBefore(cxModeToggle, document.getElementById('pickerBladeStandard'));
  var cxModeCheckbox = document.getElementById('cxModeCheckbox');
  cxModeCheckbox.addEventListener('change', function () {
    document.getElementById('pickerBladeStandard').style.display = cxModeCheckbox.checked ? 'none' : '';
    document.getElementById('pickerCXGroup').style.display = cxModeCheckbox.checked ? '' : 'none';
    updateBuilderState();
  });

  [selBlade, selLock, selMain, selAssist, selRatchet, selBit].forEach(function (el) {
    el.addEventListener('change', updateBuilderState);
  });

  function getCurrentCombo() {
    var ratchet = byId.ratchets[selRatchet.value];
    var bit = byId.bits[selBit.value];
    if (cxModeCheckbox.checked) {
      var lock = byId.blades[selLock.value];
      var main = byId.blades[selMain.value];
      var assist = byId.blades[selAssist.value];
      return { isCX: true, lock: lock, main: main, assist: assist, ratchet: ratchet, bit: bit };
    }
    var blade = byId.blades[selBlade.value];
    return { isCX: false, blade: blade, ratchet: ratchet, bit: bit };
  }

  function updateBuilderState() {
    var integrated = syncIntegratedRatchet(selBlade, selRatchet, cxModeCheckbox.checked);
    var combo = getCurrentCombo();
    var ready = (combo.isCX ? !!(combo.lock || combo.main || combo.assist) : !!combo.blade) && (!!combo.ratchet || integrated) && !!combo.bit;
    document.getElementById('btnSaveCombo').disabled = !ready;
  }

  document.getElementById('btnSaveCombo').addEventListener('click', function () {
    var combo = getCurrentCombo();
    var entry = combo.isCX
      ? { isCX: true, lock: combo.lock && combo.lock.id, main: combo.main && combo.main.id, assist: combo.assist && combo.assist.id, ratchet: combo.ratchet && combo.ratchet.id, bit: combo.bit && combo.bit.id }
      : { isCX: false, blade: combo.blade && combo.blade.id, ratchet: (combo.ratchet && combo.ratchet.id) || null, bit: combo.bit && combo.bit.id };
    store.combos.push(entry);
    saveStore();
    renderSavedCombos();
  });

  // A few blades (e.g. Bullet Griffon, Glory Valkyrie) have their ratchet
  // molded in — they're flagged integratedRatchet in data/blades.js and a
  // combo using one has no separate ratchet (stored as ratchet: null).
  function bladeHasIntegratedRatchet(id) { var b = byId.blades[id]; return !!(b && b.integratedRatchet); }
  function entryHasIntegratedRatchet(entry) { return !!entry && !entry.isCX && bladeHasIntegratedRatchet(entry.blade); }
  function syncIntegratedRatchet(bladeSel, ratchetSel, isCX) {
    var integrated = !isCX && bladeHasIntegratedRatchet(bladeSel.value);
    ratchetSel.disabled = integrated;
    if (integrated) ratchetSel.value = '';
    var label = ratchetSel.parentNode.querySelector('label');
    if (label) label.textContent = integrated ? 'Ratchet (built into this blade)' : 'Ratchet';
    return integrated;
  }
  function ratchetLabel(entry) { return entry.ratchet || (entryHasIntegratedRatchet(entry) ? 'integrated' : '—'); }

  function bitName(id) { return (byId.bits[id] && byId.bits[id].name) || id || '—'; }

  function comboLabel(entry) {
    if (entry.isCX) {
      var parts = [entry.lock, entry.main, entry.assist].filter(Boolean).map(function (id) {
        return byId.blades[id] ? byId.blades[id].name : id;
      });
      return parts.join(' + ') + ' / ' + ratchetLabel(entry) + ' / ' + bitName(entry.bit);
    }
    var bladeName = entry.blade && byId.blades[entry.blade] ? byId.blades[entry.blade].name : '—';
    return bladeName + ' / ' + ratchetLabel(entry) + ' / ' + bitName(entry.bit);
  }

  // Compact form for tight spaces (a deck's "3 combos on one line" summary)
  // — "Dran Sword 0-60A" instead of "DranSword / 0-60 / Accel": a spaced-out
  // blade name (data names are camelCase, e.g. "DranSword") followed by the
  // ratchet and bit ids run together with no separator, since a bit's id is
  // already its short code (e.g. "A" for Accel, "LF" for Low Flat). CX combos
  // use just the Main Blade, same "most recognizable piece" choice as
  // comboRepresentativeImage below, rather than all three blade names.
  function spacedPartName(s) { return String(s || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2'); }
  function comboShortLabel(entry) {
    if (!entry) return '⚠ combo deleted';
    var bladeId = entry.isCX ? entry.main : entry.blade;
    var bladeName = bladeId && byId.blades[bladeId] ? byId.blades[bladeId].name : '—';
    if (entryHasIntegratedRatchet(entry)) return spacedPartName(bladeName) + ' ' + (entry.bit || '');
    return spacedPartName(bladeName) + ' ' + (entry.ratchet || '—') + (entry.bit || '');
  }

  // For CX combos the Main Blade is the biggest, most recognizable piece,
  // so it stands in as the combo's thumbnail alongside the standard blade.
  function comboRepresentativeImage(entry) {
    var bladeId = entry.isCX ? entry.main : entry.blade;
    var blade = bladeId && byId.blades[bladeId];
    return blade ? partImg(blade) : PLACEHOLDER_IMG;
  }

  // The same engine the role board ranks with — a saved combo's three
  // role scores, not a separate blended stat. Whichever call site used to
  // read the old flat {atk,def,sta,total} shape now reads {attack,
  // stamina,defense}.{score,...} instead.
  function comboScoreOf(entry) {
    var ratchet = byId.ratchets[entry.ratchet];
    var bit = byId.bits[entry.bit];
    if (entry.isCX) {
      return window.BeyScoring.scoreComboAllRoles(byId.blades[entry.main], ratchet, bit, byId.blades[entry.lock], byId.blades[entry.assist], BOOTSTRAP_CACHE);
    }
    return window.BeyScoring.scoreComboAllRoles(byId.blades[entry.blade], ratchet, bit, null, null, BOOTSTRAP_CACHE);
  }

  // Identifies a combo by its parts so we can tell whether a recommended
  // combo has already been saved (and avoid pushing an exact duplicate).
  function comboEntryKey(e) {
    return e.isCX ? ['cx', e.lock, e.main, e.assist, e.ratchet, e.bit].join('|') : ['std', e.blade, e.ratchet, e.bit].join('|');
  }

  var ROLE_ABBR = { attack: 'ATK', stamina: 'STA', defense: 'DEF' };
  var ROLE_CLASS = { attack: 'atk', stamina: 'sta', defense: 'def' };
  function comboBestRole(stats) {
    return ['attack', 'stamina', 'defense'].reduce(function (a, b) { return stats[b].score > stats[a].score ? b : a; });
  }

  // Compact per-role readout (built-in estimate) shown on saved combos and
  // in the combo detail modal.
  function comboStatChipsHTML(stats) {
    var best = comboBestRole(stats);
    return '<div class="cc-stats">' + ['attack', 'stamina', 'defense'].map(function (r) {
      return '<span class="cc-stat ' + ROLE_CLASS[r] + (r === best ? ' cc-stat-best' : '') + '">' + ROLE_ABBR[r] + ' <b>' + stats[r].score.toFixed(1) + '</b></span>';
    }).join('') + '</div>';
  }

  // ---------------- saved combos: filter + sort ----------------
  var savedCombosState = {
    blade: '', ratchet: '', bit: '', sort: 'total_desc',
    deckMode: false, deckSelection: [], deckFlash: '', deckSaveOpen: false, editingDeck: null,
    selectMode: false, bulkSelection: [], bulkDeleteConfirming: false
  };

  document.getElementById('btnDeckMode').addEventListener('click', function () {
    savedCombosState.deckMode = !savedCombosState.deckMode;
    if (!savedCombosState.deckMode) { savedCombosState.deckSelection = []; savedCombosState.deckSaveOpen = false; savedCombosState.deckFlash = ''; savedCombosState.editingDeck = null; }
    else { savedCombosState.selectMode = false; savedCombosState.bulkSelection = []; savedCombosState.bulkDeleteConfirming = false; savedCombosState.editingDeck = null; }
    renderSavedCombos();
  });

  document.getElementById('btnSelectCombos').addEventListener('click', function () {
    savedCombosState.selectMode = !savedCombosState.selectMode;
    if (!savedCombosState.selectMode) { savedCombosState.bulkSelection = []; savedCombosState.bulkDeleteConfirming = false; }
    else { savedCombosState.deckMode = false; savedCombosState.deckSelection = []; savedCombosState.deckSaveOpen = false; savedCombosState.deckFlash = ''; savedCombosState.editingDeck = null; }
    renderSavedCombos();
  });

  // A combo's "role" for deck-mix purposes is whichever of the three
  // per-role estimates is highest for it.
  function comboDominantRole(entry) {
    var blade = entry.isCX ? byId.blades[entry.main] : byId.blades[entry.blade];
    var blade2 = entry.isCX ? byId.blades[entry.lock] : null;
    var blade3 = entry.isCX ? byId.blades[entry.assist] : null;
    var ratchet = byId.ratchets[entry.ratchet];
    var bit = byId.bits[entry.bit];
    if (!blade || !bit || (!ratchet && !entryHasIntegratedRatchet(entry))) return null;
    var all = window.BeyScoring.scoreComboAllRoles(blade, ratchet, bit, blade2, blade3, BOOTSTRAP_CACHE);
    var roles = ['attack', 'stamina', 'defense'];
    var best = roles[0];
    roles.forEach(function (r) { if (all[r].score > all[best].score) best = r; });
    return best;
  }

  // Ratchet repeats are illegal in a 3-on-3 WBO match — flag it by name,
  // don't just say "conflict". Takes an array of store.combos entries.
  function deckRatchetClash(entries) {
    var seen = {};
    var clash = null;
    entries.forEach(function (e) {
      if (!e || !e.ratchet) return;
      if (seen[e.ratchet]) clash = e.ratchet; else seen[e.ratchet] = true;
    });
    return clash;
  }

  function deckFlashMessage(text) {
    savedCombosState.deckFlash = text;
    renderDeckStickyBar();
    setTimeout(function () {
      if (savedCombosState.deckFlash === text) { savedCombosState.deckFlash = ''; renderDeckStickyBar(); }
    }, 2000);
  }

  function renderSavedCombosControls() {
    var container = document.getElementById('savedCombosControls');
    if (!store.combos.length) { container.innerHTML = ''; return; }

    var bladeIds = [], ratchetIds = [], bitIds = [];
    store.combos.forEach(function (e) {
      if (e.isCX) { [e.lock, e.main, e.assist].forEach(function (id) { if (id && bladeIds.indexOf(id) === -1) bladeIds.push(id); }); }
      else if (e.blade && bladeIds.indexOf(e.blade) === -1) bladeIds.push(e.blade);
      if (e.ratchet && ratchetIds.indexOf(e.ratchet) === -1) ratchetIds.push(e.ratchet);
      if (e.bit && bitIds.indexOf(e.bit) === -1) bitIds.push(e.bit);
    });

    function opts(ids, cat, current) {
      return '<option value="">Any ' + cat.slice(0, -1) + '</option>' + ids.map(function (id) {
        var label = cat === 'ratchets' ? id : partDisplayName(cat, byId[cat][id] || { id: id });
        return '<option value="' + escapeAttr(id) + '"' + (id === current ? ' selected' : '') + '>' + escapeHtml(label) + '</option>';
      }).join('');
    }

    container.innerHTML =
      '<select id="scfBlade" class="filter-select">' + opts(bladeIds, 'blades', savedCombosState.blade) + '</select>' +
      '<select id="scfRatchet" class="filter-select">' + opts(ratchetIds, 'ratchets', savedCombosState.ratchet) + '</select>' +
      '<select id="scfBit" class="filter-select">' + opts(bitIds, 'bits', savedCombosState.bit) + '</select>' +
      '<select id="scfSort" class="filter-select">' +
        ['total_desc:Best role score (high→low)', 'atk_desc:Attack (high→low)', 'def_desc:Defense (high→low)', 'sta_desc:Stamina (high→low)',
          'newest:Newest first'].map(function (o) {
          var parts = o.split(':');
          return '<option value="' + parts[0] + '"' + (parts[0] === savedCombosState.sort ? ' selected' : '') + '>' + parts[1] + '</option>';
        }).join('') +
      '</select>';

    document.getElementById('scfBlade').addEventListener('change', function (e) { savedCombosState.blade = e.target.value; renderSavedCombos(); });
    document.getElementById('scfRatchet').addEventListener('change', function (e) { savedCombosState.ratchet = e.target.value; renderSavedCombos(); });
    document.getElementById('scfBit').addEventListener('change', function (e) { savedCombosState.bit = e.target.value; renderSavedCombos(); });
    document.getElementById('scfSort').addEventListener('change', function (e) { savedCombosState.sort = e.target.value; renderSavedCombos(); });
  }

  function entryHasPart(entry, cat, id) {
    if (!id) return true;
    if (cat === 'blades') return entry.isCX ? [entry.lock, entry.main, entry.assist].indexOf(id) !== -1 : entry.blade === id;
    if (cat === 'ratchets') return entry.ratchet === id;
    return entry.bit === id;
  }

  function renderSavedCombos() {
    renderSavedCombosControls();
    var deckBtn = document.getElementById('btnDeckMode');
    deckBtn.textContent = savedCombosState.deckMode ? 'Cancel deck mode' : 'Build a deck';
    deckBtn.classList.toggle('active', savedCombosState.deckMode);
    var selectBtn = document.getElementById('btnSelectCombos');
    selectBtn.textContent = savedCombosState.selectMode ? 'Cancel select' : 'Select';
    selectBtn.classList.toggle('active', savedCombosState.selectMode);
    var container = document.getElementById('savedCombos');
    if (!store.combos.length) {
      container.innerHTML = '<div class="empty-state">No saved combos yet. Build one above and hit "Save this combo".</div>';
      renderDeckStickyBar();
      return;
    }

    var rows = store.combos.map(function (entry, i) {
      return { entry: entry, idx: i, stats: comboScoreOf(entry) };
    }).filter(function (row) {
      return entryHasPart(row.entry, 'blades', savedCombosState.blade) &&
        entryHasPart(row.entry, 'ratchets', savedCombosState.ratchet) &&
        entryHasPart(row.entry, 'bits', savedCombosState.bit);
    });

    function bestScore(stats) { return Math.max(stats.attack.score, stats.stamina.score, stats.defense.score); }
    var sorters = {
      total_desc: function (a, b) { return bestScore(b.stats) - bestScore(a.stats); },
      atk_desc: function (a, b) { return b.stats.attack.score - a.stats.attack.score; },
      def_desc: function (a, b) { return b.stats.defense.score - a.stats.defense.score; },
      sta_desc: function (a, b) { return b.stats.stamina.score - a.stats.stamina.score; },
      newest: function (a, b) { return b.idx - a.idx; }
    };
    rows.sort(sorters[savedCombosState.sort] || sorters.total_desc);

    if (!rows.length) {
      container.innerHTML = '<div class="empty-state">No saved combos match these filters.</div>';
      renderDeckStickyBar();
      return;
    }

    container.innerHTML = rows.map(function (row) {
      var autoLabel = comboLabel(row.entry);
      var displayName = row.entry.name || autoLabel;
      var selPos = savedCombosState.deckSelection.indexOf(row.idx);
      var deckCls = savedCombosState.deckMode ? (selPos !== -1 ? ' deck-selected' : ' deck-selectable') : '';
      var deckCheck = savedCombosState.deckMode ? '<div class="deck-check">' + (selPos !== -1 ? (selPos + 1) : '') + '</div>' : '';
      var bulkSelected = savedCombosState.bulkSelection.indexOf(row.idx) !== -1;
      var bulkCls = savedCombosState.selectMode ? (bulkSelected ? ' bulk-selected bulk-selectable' : ' bulk-selectable') : '';
      var bulkCheck = savedCombosState.selectMode ? '<div class="bulk-check">' + (bulkSelected ? '✓' : '') + '</div>' : '';
      return '<div class="combo-chip-v2' + deckCls + bulkCls + '" data-idx="' + row.idx + '">' +
        deckCheck + bulkCheck +
        '<div class="cc-row">' +
          '<img class="cc-thumb" src="' + comboRepresentativeImage(row.entry) + '" alt="" loading="lazy" onerror="this.style.opacity=0.2">' +
          '<div class="cc-body">' +
            '<div class="cc-top">' +
              '<span class="combo-title-wrap">' +
                '<span class="combo-parts" data-nameview="' + row.idx + '">' + escapeHtml(displayName) + '</span>' +
                (row.entry.name ? '<span class="combo-subparts">' + escapeHtml(autoLabel) + '</span>' : '') +
              '</span>' +
              '<span class="cc-top-btns">' +
                '<button class="btn-icon" data-rename="' + row.idx + '" title="Rename">✏️</button>' +
                '<button class="btn-del" data-del="' + row.idx + '" title="Delete">&times;</button>' +
              '</span>' +
            '</div>' +
            comboStatChipsHTML(row.stats) +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    container.querySelectorAll('[data-del]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (btn.dataset.confirming === '1') {
          store.combos.splice(Number(btn.dataset.del), 1);
          saveStore();
          renderSavedCombos();
          return;
        }
        btn.dataset.confirming = '1';
        btn.textContent = 'Sure?';
        btn.classList.add('confirm-delete');
        setTimeout(function () {
          if (btn.dataset.confirming === '1') {
            btn.dataset.confirming = '';
            btn.textContent = '×';
            btn.classList.remove('confirm-delete');
          }
        }, 2500);
      });
    });
    container.querySelectorAll('[data-rename]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        startRenameCombo(Number(btn.dataset.rename));
      });
    });
    container.querySelectorAll('.combo-chip-v2').forEach(function (card) {
      card.addEventListener('click', function (e) {
        if (e.target.closest('[data-del],[data-rename],.combo-rename-input')) return;
        var idx = Number(card.dataset.idx);
        if (savedCombosState.deckMode) {
          var pos = savedCombosState.deckSelection.indexOf(idx);
          if (pos !== -1) savedCombosState.deckSelection.splice(pos, 1);
          else if (savedCombosState.deckSelection.length >= 3) { deckFlashMessage('Max 3 combos — deselect one first.'); return; }
          else savedCombosState.deckSelection.push(idx);
          renderSavedCombos();
          return;
        }
        if (savedCombosState.selectMode) {
          var bpos = savedCombosState.bulkSelection.indexOf(idx);
          if (bpos !== -1) savedCombosState.bulkSelection.splice(bpos, 1);
          else savedCombosState.bulkSelection.push(idx);
          savedCombosState.bulkDeleteConfirming = false;
          renderSavedCombos();
          return;
        }
        openComboModal(idx);
      });
    });
    renderDeckStickyBar();
  }

  // ---------------- deck builder + bulk select: sticky bar + saved decks ----------------
  function renderDeckStickyBar() {
    var bar = document.getElementById('deckStickyBar');
    var panel = document.getElementById('panel-mybeys');

    if (savedCombosState.selectMode) {
      var bsel = savedCombosState.bulkSelection;
      if (!bsel.length) {
        bar.classList.remove('open'); bar.innerHTML = ''; panel.classList.remove('deck-bar-open');
        return;
      }
      panel.classList.add('deck-bar-open');
      bar.classList.add('open');
      bar.innerHTML =
        '<div class="deck-names">' + bsel.length + ' combo' + (bsel.length > 1 ? 's' : '') + ' selected</div>' +
        '<div class="deck-bar-btns">' +
          '<button class="btn-primary" id="bulkDeleteBtn" style="border-color:var(--attack);background:var(--attack)">' +
            (savedCombosState.bulkDeleteConfirming ? 'Sure? Delete ' + bsel.length : 'Delete selected') +
          '</button>' +
          '<button class="btn-secondary" id="bulkCancelBtn">Cancel</button>' +
        '</div>';
      document.getElementById('bulkDeleteBtn').addEventListener('click', function () {
        if (savedCombosState.bulkDeleteConfirming) {
          bsel.slice().sort(function (a, b) { return b - a; }).forEach(function (idx) { store.combos.splice(idx, 1); });
          saveStore();
          savedCombosState.selectMode = false; savedCombosState.bulkSelection = []; savedCombosState.bulkDeleteConfirming = false;
          renderSavedCombos();
          return;
        }
        savedCombosState.bulkDeleteConfirming = true;
        renderDeckStickyBar();
        setTimeout(function () {
          if (savedCombosState.bulkDeleteConfirming) { savedCombosState.bulkDeleteConfirming = false; renderDeckStickyBar(); }
        }, 2500);
      });
      document.getElementById('bulkCancelBtn').addEventListener('click', function () {
        savedCombosState.bulkSelection = [];
        savedCombosState.bulkDeleteConfirming = false;
        renderSavedCombos();
      });
      return;
    }

    var sel = savedCombosState.deckSelection;
    if (!savedCombosState.deckMode || (!sel.length && !savedCombosState.deckFlash)) {
      bar.classList.remove('open');
      bar.innerHTML = '';
      panel.classList.remove('deck-bar-open');
      return;
    }
    panel.classList.add('deck-bar-open');
    bar.classList.add('open');

    if (savedCombosState.deckFlash) {
      bar.innerHTML = '<div class="deck-flash">' + escapeHtml(savedCombosState.deckFlash) + '</div>';
      return;
    }

    var entries = sel.map(function (idx) { return store.combos[idx]; }).filter(Boolean);
    var names = entries.map(function (e) { return e.name || comboShortLabel(e); });
    var roles = entries.map(function (e) { var r = comboDominantRole(e); return r ? capitalize(r) : '?'; });
    var clash = deckRatchetClash(entries);

    if (savedCombosState.deckSaveOpen) {
      bar.innerHTML =
        '<div class="deck-names">' + names.map(escapeHtml).join(' · ') + '</div>' +
        '<input type="text" id="deckNameInput" placeholder="Name this deck" maxlength="40">' +
        '<div class="deck-bar-btns">' +
          '<button class="btn-primary" id="deckSaveConfirm">Save</button>' +
          '<button class="btn-secondary" id="deckSaveCancel">Cancel</button>' +
        '</div>';
      var input = document.getElementById('deckNameInput');
      input.focus();
      document.getElementById('deckSaveConfirm').addEventListener('click', function () {
        var name = input.value.trim() || ('Deck ' + (store.decks.length + 1));
        store.decks.push({ name: name, comboKeys: entries.map(comboEntryKey), savedAt: new Date().toISOString() });
        saveStore();
        savedCombosState.deckMode = false; savedCombosState.deckSelection = []; savedCombosState.deckSaveOpen = false; savedCombosState.editingDeck = null;
        renderSavedCombos();
        renderSavedDecks();
      });
      document.getElementById('deckSaveCancel').addEventListener('click', function () {
        savedCombosState.deckSaveOpen = false;
        renderDeckStickyBar();
      });
      return;
    }

    bar.innerHTML =
      '<div class="deck-names">' + (names.length ? names.map(escapeHtml).join(' · ') : 'Tap up to 3 combos above') + '</div>' +
      (entries.length ? '<div class="deck-role-mix">' + roles.join(' / ') + '</div>' : '') +
      (clash ? '<div class="deck-clash-warning">⚠ Ratchet clash: two combos use ' + escapeHtml(clash) + ' — illegal in 3-on-3.</div>' : '') +
      '<div class="deck-bar-btns">' +
        '<button class="btn-primary" id="deckSaveBtn"' + (entries.length ? '' : ' disabled') + '>Save deck</button>' +
        '<button class="btn-secondary" id="deckCancelBtn">Clear</button>' +
      '</div>';
    var saveBtn = document.getElementById('deckSaveBtn');
    if (saveBtn) saveBtn.addEventListener('click', function () { savedCombosState.deckSaveOpen = true; renderDeckStickyBar(); });
    document.getElementById('deckCancelBtn').addEventListener('click', function () {
      if (savedCombosState.editingDeck != null) {
        // Clearing while editing a loaded deck cancels the edit entirely,
        // rather than dropping you back into an empty "build a new one"
        // session you didn't ask for.
        savedCombosState.deckMode = false;
        savedCombosState.deckSaveOpen = false;
        savedCombosState.editingDeck = null;
      }
      savedCombosState.deckSelection = [];
      renderSavedCombos();
    });
  }

  function renderSavedDecks() {
    var container = document.getElementById('savedDecks');
    if (!store.decks.length) { container.innerHTML = '<div class="empty-state">No saved decks yet.</div>'; return; }
    container.innerHTML = store.decks.map(function (deck, di) {
      var entries = deck.comboKeys.map(function (key) {
        return store.combos.find(function (e) { return comboEntryKey(e) === key; }) || null;
      });
      var names = entries.map(function (e) { return e ? (e.name || comboShortLabel(e)) : '⚠ combo deleted'; });
      var roles = entries.filter(Boolean).map(function (e) { var r = comboDominantRole(e); return r ? capitalize(r) : '?'; });
      var clash = deckRatchetClash(entries.filter(Boolean));
      var thumbEntry = entries.filter(Boolean)[0];
      var thumbSrc = thumbEntry ? comboRepresentativeImage(thumbEntry) : PLACEHOLDER_IMG;
      return '<div class="saved-deck-row" data-deck="' + di + '">' +
        '<div class="cc-row">' +
          '<img class="cc-thumb" src="' + thumbSrc + '" alt="" loading="lazy" onerror="this.style.opacity=0.2">' +
          '<div class="cc-body">' +
            '<div class="cc-top"><span class="deck-row-name">' + escapeHtml(deck.name) + '</span>' +
              '<span class="cc-top-btns"><button class="btn-icon" data-deck-load="' + di + '" title="Load">⬆</button><button class="btn-del" data-deck-del="' + di + '" title="Delete">&times;</button></span>' +
            '</div>' +
            '<div class="deck-names">' + names.map(escapeHtml).join(' · ') + '</div>' +
            '<div class="deck-role-mix">' + roles.join(' / ') + '</div>' +
            (clash ? '<div class="deck-clash-warning">⚠ Ratchet clash: ' + escapeHtml(clash) + '</div>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
    container.querySelectorAll('[data-deck-load]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var deck = store.decks[Number(btn.dataset.deckLoad)];
        var idxs = deck.comboKeys.map(function (key) {
          var i = store.combos.findIndex(function (e) { return comboEntryKey(e) === key; });
          return i;
        }).filter(function (i) { return i !== -1; });
        savedCombosState.deckMode = true;
        savedCombosState.deckSelection = idxs;
        savedCombosState.deckSaveOpen = false;
        savedCombosState.editingDeck = Number(btn.dataset.deckLoad);
        renderSavedCombos();
      });
    });
    container.querySelectorAll('[data-deck-del]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (btn.dataset.confirming === '1') {
          store.decks.splice(Number(btn.dataset.deckDel), 1);
          saveStore();
          renderSavedDecks();
          return;
        }
        btn.dataset.confirming = '1';
        btn.textContent = 'Sure?';
        btn.classList.add('confirm-delete');
        setTimeout(function () {
          if (btn.dataset.confirming === '1') {
            btn.dataset.confirming = '';
            btn.textContent = '×';
            btn.classList.remove('confirm-delete');
          }
        }, 2500);
      });
    });
    container.querySelectorAll('.saved-deck-row').forEach(function (row) {
      row.addEventListener('click', function (e) {
        if (e.target.closest('[data-deck-load],[data-deck-del]')) return;
        openDeckModal(Number(row.dataset.deck));
      });
    });
  }

  // Deck detail modal — all 3 (or fewer, if one was since deleted) builds in
  // one view. Tapping a build drills into its full openComboModal.
  function deckBuildRowHTML(item) {
    if (!item) {
      return '<div class="deck-build-row deck-build-missing">⚠ This combo was deleted.</div>';
    }
    var entry = item.entry;
    var stats = comboScoreOf(entry);
    var autoLabel = comboLabel(entry);
    var displayName = entry.name || autoLabel;
    return '<div class="deck-build-row" data-build-idx="' + item.idx + '">' +
      '<div class="cc-row">' +
        '<img class="cc-thumb" src="' + comboRepresentativeImage(entry) + '" alt="" loading="lazy" onerror="this.style.opacity=0.2">' +
        '<div class="cc-body">' +
          '<div class="cc-top"><span class="combo-title-wrap">' +
            '<span class="combo-parts">' + escapeHtml(displayName) + '</span>' +
            (entry.name ? '<span class="combo-subparts">' + escapeHtml(autoLabel) + '</span>' : '') +
          '</span></div>' +
          comboStatChipsHTML(stats) +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function openDeckModal(di) {
    var deck = store.decks[di];
    if (!deck) return;
    var items = deck.comboKeys.map(function (key) {
      var i = store.combos.findIndex(function (e) { return comboEntryKey(e) === key; });
      return i !== -1 ? { entry: store.combos[i], idx: i } : null;
    });
    var clash = deckRatchetClash(items.filter(Boolean).map(function (x) { return x.entry; }));

    document.getElementById('modalContent').innerHTML =
      '<div class="modal-content">' +
      '<h2 style="margin:0 0 10px">' + escapeHtml(deck.name) + '</h2>' +
      (clash ? '<div class="deck-clash-warning" style="margin-bottom:10px">⚠ Ratchet clash: ' + escapeHtml(clash) + ' — illegal in 3-on-3.</div>' : '') +
      items.map(deckBuildRowHTML).join('') +
      '</div>';
    document.querySelectorAll('#modalContent [data-build-idx]').forEach(function (row) {
      row.addEventListener('click', function () { openComboModal(Number(row.dataset.buildIdx)); });
    });
    modal.classList.add('open');
  }

  // Inline part-editing picker for the combo detail modal, unfiltered by
  // ownership so editing never dead-ends on a part you no longer own.
  function comboEditPickerHTML(entry) {
    var isCX = !!entry.isCX;
    return '<div class="combo-picker" style="margin:10px 0">' +
      '<label class="owned-toggle standalone"><input type="checkbox" id="editCXToggle"' + (isCX ? ' checked' : '') + '> CX combo (Lock/Main/Assist)</label>' +
      '<div class="picker-group" id="editStdGroup" style="display:' + (isCX ? 'none' : '') + '"><label>Blade</label><select id="editBlade">' + optionsHTML(STANDARD_BLADES, 'blades', false) + '</select></div>' +
      '<div class="picker-group cx-only" id="editCXGroup" style="display:' + (isCX ? '' : 'none') + '">' +
        '<label>Lock Chip</label><select id="editLock">' + optionsHTML(CX_LOCKCHIPS, 'blades', false) + '</select>' +
        '<label>Main Blade</label><select id="editMain">' + optionsHTML(CX_MAINBLADES, 'blades', false) + '</select>' +
        '<label>Assist Blade</label><select id="editAssist">' + optionsHTML(CX_ASSISTBLADES, 'blades', false) + '</select>' +
      '</div>' +
      '<div class="picker-group"><label>Ratchet</label><select id="editRatchet">' + optionsHTML(RATCHETS, 'ratchets', false) + '</select></div>' +
      '<div class="picker-group"><label>Bit</label><select id="editBit">' + optionsHTML(BITS, 'bits', false) + '</select></div>' +
      '<p class="hint" id="editWarning" style="color:var(--attack);display:none">Pick at least a blade (or Lock/Main/Assist for CX), a ratchet, and a bit.</p>' +
      '<div class="opponent-picker-btns">' +
        '<button class="btn-primary" id="editSaveBtn">Save</button>' +
        '<button class="btn-secondary" id="editCancelBtn">Cancel</button>' +
      '</div>' +
    '</div>';
  }

  function fillComboEditPicker(entry) {
    if (entry.isCX) {
      if (entry.lock) document.getElementById('editLock').value = entry.lock;
      if (entry.main) document.getElementById('editMain').value = entry.main;
      if (entry.assist) document.getElementById('editAssist').value = entry.assist;
    } else if (entry.blade) {
      document.getElementById('editBlade').value = entry.blade;
    }
    if (entry.ratchet) document.getElementById('editRatchet').value = entry.ratchet;
    if (entry.bit) document.getElementById('editBit').value = entry.bit;
  }

  function wireComboEditPicker(idx) {
    var editCX = document.getElementById('editCXToggle');
    editCX.addEventListener('change', function () {
      document.getElementById('editStdGroup').style.display = editCX.checked ? 'none' : '';
      document.getElementById('editCXGroup').style.display = editCX.checked ? '' : 'none';
    });
    function syncEditRatchet() { return syncIntegratedRatchet(document.getElementById('editBlade'), document.getElementById('editRatchet'), editCX.checked); }
    document.getElementById('editBlade').addEventListener('change', syncEditRatchet);
    editCX.addEventListener('change', syncEditRatchet);
    syncEditRatchet();
    document.getElementById('editCancelBtn').addEventListener('click', function () { openComboModal(idx, false); });
    document.getElementById('editSaveBtn').addEventListener('click', function () {
      var entry = store.combos[idx];
      var isCX = editCX.checked;
      var ratchet = document.getElementById('editRatchet').value;
      var bit = document.getElementById('editBit').value;
      var newEntry;
      if (isCX) {
        var lock = document.getElementById('editLock').value;
        var main = document.getElementById('editMain').value;
        var assist = document.getElementById('editAssist').value;
        if (!(lock || main || assist) || !ratchet || !bit) { document.getElementById('editWarning').style.display = ''; return; }
        newEntry = { isCX: true, lock: lock || undefined, main: main || undefined, assist: assist || undefined, ratchet: ratchet, bit: bit };
      } else {
        var blade = document.getElementById('editBlade').value;
        var editIntegrated = bladeHasIntegratedRatchet(blade);
        if (!blade || (!ratchet && !editIntegrated) || !bit) { document.getElementById('editWarning').style.display = ''; return; }
        newEntry = { isCX: false, blade: blade, ratchet: editIntegrated ? null : ratchet, bit: bit };
      }
      if (entry.name) newEntry.name = entry.name;
      store.combos[idx] = newEntry;
      saveStore();
      renderSavedCombos();
      renderSavedDecks();
      openComboModal(idx, false);
    });
  }

  // ---------------- combo detail modal ----------------
  function openComboModal(idx, editing) {
    var entry = store.combos[idx];
    if (!entry) return;
    var stats = comboScoreOf(entry);
    var autoLabel = comboLabel(entry);
    var displayName = entry.name || autoLabel;

    var partsHTML;
    if (editing) {
      partsHTML = comboEditPickerHTML(entry);
    } else {
      var partRows = [];
      if (entry.isCX) {
        partRows.push(['Lock Chip', entry.lock && byId.blades[entry.lock] ? partDisplayName('blades', byId.blades[entry.lock]) : '—']);
        partRows.push(['Main Blade', entry.main && byId.blades[entry.main] ? partDisplayName('blades', byId.blades[entry.main]) : '—']);
        partRows.push(['Assist Blade', entry.assist && byId.blades[entry.assist] ? partDisplayName('blades', byId.blades[entry.assist]) : '—']);
      } else {
        partRows.push(['Blade', entry.blade && byId.blades[entry.blade] ? partDisplayName('blades', byId.blades[entry.blade]) : '—']);
      }
      partRows.push(['Ratchet', entry.ratchet || (entryHasIntegratedRatchet(entry) ? 'Built into the blade' : '—')]);
      partRows.push(['Bit', bitName(entry.bit)]);
      partsHTML = partRows.map(function (r) { return '<div class="modal-spec-row"><span>' + r[0] + '</span><span>' + escapeHtml(r[1]) + '</span></div>'; }).join('') +
        '<button class="btn-icon" id="editPartsBtn" style="margin-top:6px">✏️ Edit parts</button>';
    }

    document.getElementById('modalContent').innerHTML =
      '<div class="modal-content">' +
      '<img src="' + comboRepresentativeImage(entry) + '" alt="" onerror="this.style.opacity=0.2">' +
      '<h2 style="margin:0 0 4px">' + escapeHtml(displayName) + '</h2>' +
      (entry.name ? '<p class="hint" style="margin:0 0 10px">' + escapeHtml(autoLabel) + '</p>' : '') +
      comboStatChipsHTML(stats) +
      partsHTML +
      '</div>';
    if (editing) {
      fillComboEditPicker(entry);
      wireComboEditPicker(idx);
    } else {
      var editBtn = document.getElementById('editPartsBtn');
      if (editBtn) editBtn.addEventListener('click', function () { openComboModal(idx, true); });
    }
    modal.classList.add('open');
  }

  function startRenameCombo(idx) {
    var span = document.querySelector('[data-nameview="' + idx + '"]');
    if (!span) return;
    var entry = store.combos[idx];
    var current = entry.name || comboLabel(entry);
    var input = document.createElement('input');
    input.type = 'text';
    input.value = current;
    input.className = 'combo-rename-input';
    span.replaceWith(input);
    input.focus();
    input.select();

    var done = false;
    function commit(save) {
      if (done) return;
      done = true;
      if (save) {
        var val = input.value.trim();
        entry.name = val && val !== comboLabel(entry) ? val : undefined;
        saveStore();
      }
      renderSavedCombos();
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') commit(true);
      else if (e.key === 'Escape') commit(false);
    });
    input.addEventListener('blur', function () { commit(true); });
  }

  // ---------------- recommendations ----------------
  function ownedList(cat, dataset) {
    return dataset.filter(function (p) { return isOwned(cat, p.id); });
  }

  function copiesOf(cat) {
    return Object.keys(store.owned[cat]).reduce(function (n, id) { return n + (byId[cat][id] ? ownedCount(cat, id) : 0); }, 0);
  }

  function renderOwnershipSummary() {
    var ob = ownedList('blades', STANDARD_BLADES.concat(CX_LOCKCHIPS, CX_MAINBLADES, CX_ASSISTBLADES));
    var or_ = ownedList('ratchets', RATCHETS);
    var obit = ownedList('bits', BITS);
    var cards = [
      ['Blades', ob.length, BLADES.length, copiesOf('blades')],
      ['Ratchets', or_.length, RATCHETS.length, copiesOf('ratchets')],
      ['Bits', obit.length, BITS.length, copiesOf('bits')]
    ];
    var html = cards.map(function (c) {
      return '<div class="summary-card"><div class="big">' + c[1] + '<span style="color:var(--text-dim);font-size:14px">/' + c[2] + '</span></div><div class="lbl">' + c[0] + ' owned' + (c[3] > c[1] ? ' · ' + c[3] + ' copies' : '') + '</div></div>';
    }).join('');
    document.getElementById('ownershipSummary').innerHTML = html;
  }

  function typeDistribution(list) {
    var counts = { Attack: 0, Defense: 0, Stamina: 0, Balance: 0 };
    list.forEach(function (p) { if (p.type && counts.hasOwnProperty(p.type)) counts[p.type]++; });
    return counts;
  }

  // Community tier badge — derived at load time from data/meta.js's weekly
  // bbxhub.net snapshot (applyMetaData), never hand-typed. Absent entirely
  // for any part not in that week's report.
  function metaTierBadgeHTML(cat, id) {
    var part = byId[cat] && byId[cat][id];
    if (!part || !part.metaTier) return '';
    var title = part.metaNote || ('Community tier ' + part.metaTier);
    if (part.metaUpdated) title += ' (synced ' + part.metaUpdated + ')';
    return '<span class="meta-tier-badge tier-' + escapeAttr(part.metaTier) + '" title="' + escapeAttr(title) + '">' + escapeHtml(part.metaTier) + '</span>';
  }

  // The "what should I buy next" view. Four filters: Attack/Defense/Stamina
  // list unowned parts of that type (real weekly meta data outranking the
  // type-diversity/set-popularity heuristic), and Meta lists unowned parts
  // purely by this week's real usage data, regardless of type.
  var BUY_NEXT_FILTERS = ['Attack', 'Defense', 'Stamina', 'Meta'];
  var buyNextFilter = 'Meta';

  function renderBuyNext() { renderBuyNextView(document.getElementById('buyNextBoard')); }

  function suggestedRowHTML(item) {
    var name = partDisplayName(item.cat, item.p);
    return '<div class="suggested-part-row" data-cat="' + item.cat + '" data-id="' + escapeAttr(item.p.id) + '">' +
      '<img src="' + partImg(item.p) + '" alt="" loading="lazy" onerror="this.style.opacity=0.2">' +
      '<div><div class="name">' + escapeHtml(name) + ' ' + metaTierBadgeHTML(item.cat, item.p.id) + (item.p.type ? ' <span class="type-badge type-' + item.p.type + '">' + item.p.type + '</span>' : '') + '</div>' +
      '<div class="reason">' + escapeHtml(item.reason) + '</div></div>' +
      '</div>';
  }

  function buyNextRoleItems(role) {
    var ownedBlades = ownedList('blades', STANDARD_BLADES);
    var ownedRatchets = ownedList('ratchets', RATCHETS);
    var ownedBits = ownedList('bits', BITS);
    function gapScore(list, owned) {
      var dist = typeDistribution(owned.length ? owned : []);
      var maxCount = Math.max(1, dist.Attack, dist.Defense, dist.Stamina, dist.Balance);
      return function (p) { return maxCount - (dist[p.type] || 0); };
    }
    var bladeGap = gapScore(STANDARD_BLADES, ownedBlades);
    var ratchetGap = gapScore(RATCHETS, ownedRatchets);
    var bitGap = gapScore(BITS, ownedBits);
    function popularity(p) { return Math.min(6, (p.includedIn || []).length); }
    var TIER_RANK = { S: 2, A: 1 };

    function candidateFor(cat, p, gapFn, reasonSuffix) {
      var tierRank = TIER_RANK[p.metaTier] || 0;
      var reason = tierRank ? (p.metaNote || ('Community tier ' + p.metaTier)) : 'Fills a ' + p.type + ' gap' + reasonSuffix;
      return { cat: cat, p: p, tierRank: tierRank, gapScore: gapFn(p) * 10 + popularity(p) * 2, reason: reason };
    }

    var missingBlades = STANDARD_BLADES.concat(CX_LOCKCHIPS, CX_MAINBLADES, CX_ASSISTBLADES)
      .filter(function (b) { return !isOwned('blades', b.id) && b.type === role && (TIER_RANK[b.metaTier] || typeof b.weight === 'number'); })
      .map(function (b) { return candidateFor('blades', b, bladeGap, ' in your blades'); });
    var missingRatchets = RATCHETS.filter(function (r) { return !isOwned('ratchets', r.id) && r.type === role; })
      .map(function (r) { return candidateFor('ratchets', r, ratchetGap, ' · used in ' + (r.includedIn || []).length + ' sets'); });
    var missingBits = BITS.filter(function (b) { return !isOwned('bits', b.id) && b.type === role; })
      .map(function (b) { return candidateFor('bits', b, bitGap, ' · used in ' + (b.includedIn || []).length + ' sets'); });

    var all = missingBlades.concat(missingRatchets, missingBits);
    all.sort(function (a, b) { return a.tierRank !== b.tierRank ? b.tierRank - a.tierRank : b.gapScore - a.gapScore; });
    return all.slice(0, 10);
  }

  function buyNextMetaItems() {
    var rows = [];
    ['blades', 'ratchets', 'bits'].forEach(function (cat) {
      var list = cat === 'blades' ? BLADES : cat === 'ratchets' ? RATCHETS : BITS;
      list.forEach(function (p) {
        if (p.metaRank != null && !isOwned(cat, p.id)) rows.push({ cat: cat, p: p, reason: p.metaNote || '' });
      });
    });
    rows.sort(function (a, b) { return a.p.metaRank - b.p.metaRank; });
    var cxRows = BLADES.filter(function (b) { return b.isCX && b.metaTier && b.metaRank == null && !isOwned('blades', b.id); })
      .map(function (b) { return { cat: 'blades', p: b, reason: b.metaNote || '' }; });
    return rows.concat(cxRows).slice(0, 15);
  }

  function renderBuyNextView(container) {
    var pillsHTML = '<div class="subtabs buy-next-filters">' + BUY_NEXT_FILTERS.map(function (f) {
      return '<button class="subtab-btn' + (buyNextFilter === f ? ' active' : '') + '" data-buyfilter="' + f + '">' + f + '</button>';
    }).join('') + '</div>';

    var items, emptyMsg, headerHTML = '';
    if (buyNextFilter === 'Meta') {
      items = buyNextMetaItems();
      emptyMsg = 'You already own every part in this week’s meta report, or no meta data has synced yet.';
      var activeMeta = getActiveMeta();
      if (activeMeta) {
        headerHTML = '<p class="hint">' + (activeMeta.metaSample ?
          'From ' + activeMeta.metaSample.events + ' events / ' + activeMeta.metaSample.combos + ' combos · ' : '') +
          (activeMeta.metaWindow ? 'week of ' + escapeHtml(activeMeta.metaWindow) + ' · ' : '') +
          'updated ' + escapeHtml(activeMeta.metaUpdated) +
          (activeMeta.metaSource === 'manual' ? ' · entered manually' : '') + '.</p>';
      }
    } else {
      items = buyNextRoleItems(buyNextFilter);
      emptyMsg = 'You own everything tracked here for ' + buyNextFilter + ', or the database is empty.';
    }

    var listHTML = items.length ? items.map(suggestedRowHTML).join('') : '<div class="empty-state">' + emptyMsg + '</div>';
    container.innerHTML = pillsHTML + headerHTML + listHTML;

    container.querySelectorAll('[data-buyfilter]').forEach(function (btn) {
      btn.addEventListener('click', function () { buyNextFilter = btn.dataset.buyfilter; renderBuyNextView(container); });
    });
    container.querySelectorAll('.suggested-part-row').forEach(function (row) {
      row.addEventListener('click', function () { openPartModal(row.dataset.cat, row.dataset.id); });
    });
  }

  // ---------------- tier list tab ----------------
  // Displays the active meta snapshot (your own manual entry if you've made
  // one, otherwise the bundled data/meta.js) and lets you replace it wholesale
  // with a fresh weekly entry — no scraping, you type in bbxhub.net's digest
  // yourself. See getActiveMeta()/applyMetaData() above for how it's resolved.
  function tierListRowHTML(row) {
    return '<div class="tier-row">' +
      '<span class="tier-rank">#' + row.rank + '</span>' +
      '<span class="tier-name">' + escapeHtml(row.name) + '</span>' +
      '<span class="tier-score">' + row.score + ' uses</span>' +
      '<span class="tier-trend">' + escapeHtml(metaTrendPhrase(row.trend)) + '</span>' +
      '</div>';
  }

  function tierChipListHTML(names) {
    if (!names || !names.length) return '<p class="hint" style="margin:2px 0 14px">None entered this week.</p>';
    return '<div class="tier-chip-list">' + names.map(function (n) {
      return '<span class="tier-chip">' + escapeHtml(n) + '</span>';
    }).join('') + '</div>';
  }

  function tierListSectionHTML(title, rows) {
    if (!rows || !rows.length) return '';
    return '<h4 class="tier-section-title">' + title + '</h4>' +
      rows.slice().sort(function (a, b) { return a.rank - b.rank; }).map(tierListRowHTML).join('');
  }

  function renderTierList() {
    var meta = getActiveMeta();
    var hintEl = document.getElementById('tierListHint');
    var board = document.getElementById('tierListBoard');
    if (!meta) {
      hintEl.textContent = 'No meta data yet — tap "Update meta" to enter this week’s tier list.';
      board.innerHTML = '<div class="empty-state">Nothing entered yet.</div>';
      return;
    }
    hintEl.textContent = 'Updated ' + meta.metaUpdated + (meta.metaWindow ? ' · week of ' + meta.metaWindow : '') +
      ' · ' + (meta.metaSource === 'manual' ? 'entered manually' : 'bundled snapshot') + '.';
    var html = tierListSectionHTML('Blades', meta.blades) +
      tierListSectionHTML('Ratchets', meta.ratchets) +
      tierListSectionHTML('Bits', meta.bits);
    if (meta.cx) {
      html += '<h4 class="tier-section-title">Lock Chips</h4>' + tierChipListHTML(meta.cx.lockChips);
      html += '<h4 class="tier-section-title">Over Blades</h4>' + tierChipListHTML(meta.cx.overBlades);
      html += '<h4 class="tier-section-title">Assist Blades</h4>' + tierChipListHTML(meta.cx.assistBlades);
    }
    board.innerHTML = html || '<div class="empty-state">Nothing entered yet.</div>';
  }

  function metaRowHTML(row) {
    return '<div class="meta-row">' +
      '<span class="meta-row-rank">#' + '</span>' +
      '<input type="text" class="meta-row-name" placeholder="Name" value="' + (row ? escapeAttr(row.name) : '') + '">' +
      '<input type="number" class="meta-row-score" placeholder="Uses" min="0" value="' + (row && row.score != null ? row.score : '') + '">' +
      '<input type="text" class="meta-row-trend" placeholder="+1 / -2 / new" value="' + (row ? escapeAttr(row.trend || '') : '') + '">' +
      '<button type="button" class="meta-row-remove" aria-label="Remove row">&times;</button>' +
      '</div>';
  }

  function renumberMetaRows(container) {
    container.querySelectorAll('.meta-row-rank').forEach(function (el, i) { el.textContent = '#' + (i + 1); });
  }

  document.getElementById('btnUpdateMeta').addEventListener('click', openMetaEntryModal);

  function openMetaEntryModal() {
    var meta = getActiveMeta();
    function rowsHTML(rows) {
      var list = (rows && rows.length) ? rows.slice().sort(function (a, b) { return a.rank - b.rank; }) : [null, null, null, null, null];
      return list.map(metaRowHTML).join('');
    }
    function cxText(names) { return (names || []).join('\n'); }

    document.getElementById('modalContent').innerHTML =
      '<div class="modal-content">' +
      '<h2 style="margin:0 0 10px">Update this week’s meta</h2>' +
      '<p class="hint">Enter parts top-to-bottom in rank order — position becomes the rank. This replaces the current meta list entirely, so leave a section blank to clear it.</p>' +
      '<h4 class="tier-section-title">Blades</h4>' +
      '<div id="metaRows-blades" class="meta-rows">' + rowsHTML(meta && meta.blades) + '</div>' +
      '<button type="button" class="btn-secondary meta-add-row" data-section="blades" style="width:auto;min-height:32px;padding:4px 12px;margin-bottom:14px">+ Add blade</button>' +
      '<h4 class="tier-section-title">Ratchets</h4>' +
      '<p class="hint" style="margin:2px 0 6px">Use the exact ratchet code, e.g. 1-60, 9-70.</p>' +
      '<div id="metaRows-ratchets" class="meta-rows">' + rowsHTML(meta && meta.ratchets) + '</div>' +
      '<button type="button" class="btn-secondary meta-add-row" data-section="ratchets" style="width:auto;min-height:32px;padding:4px 12px;margin-bottom:14px">+ Add ratchet</button>' +
      '<h4 class="tier-section-title">Bits</h4>' +
      '<div id="metaRows-bits" class="meta-rows">' + rowsHTML(meta && meta.bits) + '</div>' +
      '<button type="button" class="btn-secondary meta-add-row" data-section="bits" style="width:auto;min-height:32px;padding:4px 12px;margin-bottom:14px">+ Add bit</button>' +
      '<h4 class="tier-section-title">Lock Chips</h4>' +
      '<p class="hint" style="margin:2px 0 6px">One name per line — unranked, just this week’s notable picks.</p>' +
      '<textarea id="metaCX-lockChips" rows="2">' + escapeHtml(cxText(meta && meta.cx && meta.cx.lockChips)) + '</textarea>' +
      '<h4 class="tier-section-title">Over Blades</h4>' +
      '<textarea id="metaCX-overBlades" rows="2">' + escapeHtml(cxText(meta && meta.cx && meta.cx.overBlades)) + '</textarea>' +
      '<h4 class="tier-section-title">Assist Blades</h4>' +
      '<textarea id="metaCX-assistBlades" rows="2">' + escapeHtml(cxText(meta && meta.cx && meta.cx.assistBlades)) + '</textarea>' +
      '<button class="btn-primary" id="metaSubmit" style="margin-top:14px">Save this week’s meta</button>' +
      '</div>';

    ['blades', 'ratchets', 'bits'].forEach(function (section) {
      var container = document.getElementById('metaRows-' + section);
      document.querySelector('.meta-add-row[data-section="' + section + '"]').addEventListener('click', function () {
        container.insertAdjacentHTML('beforeend', metaRowHTML(null));
        renumberMetaRows(container);
      });
      container.addEventListener('click', function (e) {
        var rmBtn = e.target.closest('.meta-row-remove');
        if (!rmBtn) return;
        rmBtn.closest('.meta-row').remove();
        renumberMetaRows(container);
      });
      renumberMetaRows(container);
    });

    document.getElementById('metaSubmit').addEventListener('click', submitMetaEntry);
    modal.classList.add('open');
  }

  function collectMetaRows(section) {
    var rows = [];
    document.querySelectorAll('#metaRows-' + section + ' .meta-row').forEach(function (row) {
      var name = row.querySelector('.meta-row-name').value.trim();
      if (!name) return;
      var scoreVal = parseInt(row.querySelector('.meta-row-score').value, 10);
      var trend = row.querySelector('.meta-row-trend').value.trim();
      rows.push({ name: name, rank: rows.length + 1, score: isNaN(scoreVal) ? 0 : scoreVal, trend: trend || '0' });
    });
    return rows;
  }

  function collectCXNames(key) {
    return document.getElementById('metaCX-' + key).value.split('\n')
      .map(function (s) { return s.trim(); }).filter(Boolean);
  }

  function submitMetaEntry() {
    var blades = collectMetaRows('blades');
    var ratchets = collectMetaRows('ratchets');
    var bits = collectMetaRows('bits');
    var cx = {
      lockChips: collectCXNames('lockChips'),
      overBlades: collectCXNames('overBlades'),
      assistBlades: collectCXNames('assistBlades')
    };
    store.customMeta = {
      metaSource: 'manual',
      metaUpdated: new Date().toISOString().slice(0, 10),
      blades: blades, ratchets: ratchets, bits: bits, cx: cx
    };
    saveStore();
    rebuildDerived();
    renderTierList();
    closeModal();
    var total = blades.length + ratchets.length + bits.length + cx.lockChips.length + cx.overBlades.length + cx.assistBlades.length;
    showToast(total ? ('This week’s meta updated — ' + total + ' entries saved.') : 'Meta list cleared.');
  }

  // ---------------- toast notifications ----------------
  var toastTimer = null;
  function showToast(msg) {
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.remove('show');
    void el.offsetWidth; // restart the fade animation if a toast is already showing
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 3200);
  }

  function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // ---------------- init ----------------
  populateSeriesFilter();
  renderDatabase();
  refreshComboSelects();
  renderOwnershipSummary();
  renderSavedCombos();
  renderSavedDecks();
  renderBuyNext();
})();
