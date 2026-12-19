(() => {
  'use strict';

  const Care = window.SPCACare;
  const byId = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const uid = () => crypto.randomUUID();
  const placeholder = 'assets/cat-placeholder.png';
  const form = byId('profile-form');
  const editor = byId('profile-editor');
  const roster = byId('cat-roster');
  const rosterToggle = byId('toggle-roster');
  const rosterContent = byId('roster-content');
  const profileLayout = rosterToggle.closest('.profiles-layout');
  const desktopProfileLayout = window.matchMedia('(min-width: 1080px)');
  const overview = byId('cat-overview');
  const locationFilter = byId('roster-location');
  const locationGrids = [...locationFilter.querySelectorAll('.roster-location-grid')];
  const selectedLocations = new Set();
  const weightLocations = new Set();
  const locationSelection = () => weightSheet.isOpen ? weightLocations : selectedLocations;
  let entryOpenedOnDesktop = false;
  let locationDrag = null;
  let suppressLocationClick = false;
  const findCat = byId('show-cat-profiles');
  const openWeights = byId('open-location-weights');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const panelAnimations = new WeakMap();
  const search = byId('roster-search');
  const dateFilter = byId('history-date');
  const kindFilter = byId('history-kind');
  const historyCards = byId('history-entries');
  const historyTable = byId('history-table');
  const historyRows = byId('history-table-rows');
  const observationColumns = [['food', 'Food'], ['drinking', 'Drinking'], ['other', 'Other observations']];
  const observationGroups = [
    ['Food & water', [
      ['dryAppetite', 'Dry food appetite', ['Ate well', 'Ate some', 'Did not eat', 'Not offered']],
      ['wetAppetite', 'Wet food appetite', ['Ate well', 'Ate some', 'Did not eat', 'Not offered']],
      ['water', 'Drinking', ['Drank water', 'Did not see drinking']]
    ]],
    ['Health & behavior', [
      ['urine', 'Urine', ['Normal', 'Abnormal', 'None seen']],
      ['stool', 'Stool', ['Normal', 'Abnormal', 'None seen']],
      ['behavior', 'Behavior', ['Friendly', 'Angry', 'Shy', 'Scared', 'Other']]
    ]],
    ['Care', [
      ['cage', 'Cage cleaned', ['Done', 'Not done']],
      ['blanket', 'Blanket cleaned or changed', ['Done', 'Not done']],
      ['enrichment', 'Enrichment and toys', ['Done', 'Not done']]
    ]]
  ];
  const observationLabels = new Map(observationGroups.flatMap(([, fields]) => fields.map(([key, label]) => [key, label])));
  const observationOutcomes = new Map([
    ['Did not eat', 'concern'], ['Abnormal', 'concern'],
    ['Did not see drinking', 'uncertain'], ['None seen', 'uncertain']
  ]);
  const namesByLocationId = new Map([...Care.rooms, ...Care.condos].map(location => [location.id, location.name]));
  const cats = new Map(Care.cats.map(cat => [cat.id, { ...cat, location: namesByLocationId.get(cat.locationId) }]));
  const commonLocations = [...namesByLocationId.values(), 'Hallway', 'Featured Room', 'Maternity'];
  const editorDrafts = new Map();
  let selectedId = '';
  let entries = [];
  let historyRequest = 0;
  let historyLoaded = false;
  let entryEditor = null;
  let recordedBy = '';
  let saving = false;

  const labelOrder = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });
  const sortedCats = () => Array.from(cats.values()).sort((a, b) => labelOrder(a.name, b.name) || labelOrder(a.location, b.location));
  const issueName = id => Care.issues.find(issue => issue.id === id)?.name || 'Feeding exception';
  const catContext = cat => [cat.location, cat.chip && 'Chip ' + cat.chip].filter(Boolean).join(' · ');
  const photo = (cat, size) => '<img class="cat-photo" src="' + escape(cat.photo || placeholder) + '" alt="" width="' + size + '" height="' + size + '">';
  const dateLabel = value => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'));
  const shortDateLabel = value => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'));
  const clockFormat = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' });
  const formatTime = value => clockFormat.format(new Date('2000-01-01T' + value + ':00Z'));
  const weightLabel = entry => [entry.pounds && entry.pounds + ' lb', entry.ounces && entry.ounces + ' oz'].filter(Boolean).join(' ');
  const editorKey = (kind, catId) => kind + ':' + catId;
  const draftMarker = ' <span class="draft-marker" role="img" aria-label="Draft" hidden></span>';
  const weightSheet = window.createSPCAWeightSheet({
    catsAtLocation: location => sortedCats().filter(cat => cat.location === location),
    request,
    weightLabel,
    dateLabel,
    formatTime,
    syncTimeLimits,
    animatePanel,
    onSaved(savedEntries, name) {
      recordedBy = name;
      if (savedEntries.some(entry => entry.catId === selectedId)) loadHistory(selectedId);
    },
    onSaving(isSaving) {
      locationFilter.disabled = findCat.disabled = openWeights.disabled = byId('add-cat').disabled = isSaving;
      roster.inert = isSaving;
    }
  });

  function syncTimeLimits(fields, now = new Date()) {
    const today = Care.localDate(now);
    fields.date.max = today;
    if (fields.date.value === today) fields.time.max = Care.localTime(now);
    else fields.time.removeAttribute('max');
  }

  async function request(path, payload) {
    const options = payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {};
    const response = await fetch(path, { ...options, cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.error || 'Could not reach the cat records. Check that the local preview server is running.');
    return data;
  }

  function notice(message = '', isError = false) {
    const element = byId('profile-notice');
    element.textContent = message;
    element.hidden = !message;
    element.classList.toggle('profile-error', isError);
  }

  function animatePanel(panel, { fadeOnly = false } = {}) {
    panelAnimations.get(panel)?.cancel();
    if (reducedMotion.matches || panel.hidden || !panel.animate) return;
    const frames = fadeOnly ? [{ opacity: .9 }, { opacity: 1 }] :
      [{ opacity: .65, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }];
    panelAnimations.set(panel, panel.animate(frames, { duration: fadeOnly ? 140 : 180, easing: 'ease-out' }));
  }

  function setRosterExpanded(expanded, { animate = false } = {}) {
    const label = expanded ? 'Collapse Find Cat' : 'Expand Find Cat';
    rosterToggle.setAttribute('aria-expanded', String(expanded));
    rosterToggle.setAttribute('aria-label', label);
    rosterToggle.title = label;
    byId('roster-title').hidden = !expanded;
    rosterContent.hidden = !expanded;
    profileLayout.classList.toggle('is-roster-collapsed', !expanded);
    updateHistoryLayout();
    if (animate) {
      animatePanel(byId('cat-profile'), { fadeOnly: true });
      animatePanel(byId('profile-history'), { fadeOnly: true });
    }
  }

  function updateLocationFilter() {
    const rooms = Care.rooms.map(location => location.name);
    const condos = Care.condos.map(location => location.name);
    const other = [...new Set(sortedCats().map(cat => cat.location).filter(location => location && !rooms.includes(location) && !condos.includes(location)))].sort(labelOrder);
    const locations = [...rooms, ...condos, ...other];
    for (const selection of [selectedLocations, weightLocations]) {
      for (const location of selection) {
        if (!locations.includes(location)) selection.delete(location);
      }
    }
    const selection = locationSelection();
    for (const [id, group] of [['roster-rooms', rooms], ['roster-condos', condos], ['roster-other', other]]) {
      const highlight = '<svg class="location-highlight-layer" aria-hidden="true"><g filter="url(#location-highlight-outline)"></g></svg>';
      byId(id).innerHTML = highlight + group.map(location => {
        const number = id === 'roster-other' ? '' : /^(?:Room|Condo) (\d+)$/.exec(location)?.[1];
        const button = '<button type="button" class="location-toggle" data-location="' + escape(location) +
          '" aria-label="' + escape(location) + '" aria-pressed="' + selection.has(location) + '">' +
          escape(number || location) + '</button>';
        return id === 'roster-rooms' && location === 'Playroom'
          ? '<div class="roster-playroom-row">' + button + '</div>' : button;
      }).join('');
    }
    byId('roster-other-locations').hidden = !other.length;
    syncLocationGroups();
  }

  function syncLocationSelection() {
    const selection = locationSelection();
    for (const button of locationFilter.querySelectorAll('[data-location]')) {
      button.setAttribute('aria-pressed', String(selection.has(button.dataset.location)));
    }
    syncLocationGroups();
  }

  function syncLocationGroups() {
    const selection = locationSelection();
    for (const selectAll of locationFilter.querySelectorAll('[data-select-group]')) {
      const group = selectAll.closest('.roster-location-group');
      const buttons = [...group.querySelectorAll('[data-location]')];
      const count = buttons.filter(button => selection.has(button.dataset.location)).length;
      selectAll.inert = count === buttons.length;
      group.querySelector('[data-clear-group]').inert = !count;
    }
    locationGrids.forEach(syncLocationHighlights);
  }

  function syncLocationHighlights(grid) {
    const layer = grid.querySelector('.location-highlight-layer > g');
    if (!layer) return;
    const bounds = grid.getBoundingClientRect();
    const style = getComputedStyle(grid);
    const columnGap = parseFloat(style.columnGap);
    const rowGap = parseFloat(style.rowGap);
    const selected = bounds.width ? [...grid.querySelectorAll('[data-location][aria-pressed=true]')]
      .map(button => button.getBoundingClientRect()) : [];
    const shapes = [];
    const verticalBridges = [];
    const draw = (left, top, right, bottom, radius = 0) => {
      shapes.push('<rect x="' + (left - bounds.left) + '" y="' + (top - bounds.top) +
        '" width="' + (right - left) + '" height="' + (bottom - top) + '" rx="' + radius + '"/>');
    };
    for (const [index, rect] of selected.entries()) {
      draw(rect.left + 1, rect.top + 1, rect.right - 1, rect.bottom - 1, 5);
      for (const next of selected.slice(index + 1)) {
        const top = Math.max(rect.top, next.top);
        const bottom = Math.min(rect.bottom, next.bottom);
        const left = Math.max(rect.left, next.left);
        const right = Math.min(rect.right, next.right);
        if (bottom - top > 2 && Math.abs(next.left - rect.right - columnGap) < 1) {
          draw(rect.right - 6, top + 1, next.left + 6, bottom - 1);
        }
        if (right - left > 2 && Math.abs(next.top - rect.bottom - rowGap) < 1) {
          const bridge = { left: left + 1, right: right - 1, top: rect.bottom - 6, bottom: next.top + 6 };
          verticalBridges.push(bridge);
          draw(bridge.left, bridge.top, bridge.right, bridge.bottom);
        }
      }
    }
    // Fill the center where four adjacent tiles enclose a gap.
    for (const [index, bridge] of verticalBridges.entries()) {
      for (const next of verticalBridges.slice(index + 1)) {
        if (Math.abs(next.top - bridge.top) < 1 && Math.abs(next.bottom - bridge.bottom) < 1 &&
            Math.abs(next.left - bridge.right - columnGap - 2) < 1) {
          draw(bridge.right - 1, bridge.top, next.left + 1, bridge.bottom);
        }
      }
    }
    layer.innerHTML = shapes.join('');
  }

  function setLocation(button, selected) {
    button.setAttribute('aria-pressed', String(selected));
    if (selected) locationSelection().add(button.dataset.location);
    else locationSelection().delete(button.dataset.location);
  }

  function setLocationGroup(control, selected) {
    const group = control.closest('.roster-location-group');
    for (const button of group.querySelectorAll('[data-location]')) setLocation(button, selected);
    updateLocationResults();
    return group;
  }

  function dragCrossesTile(rect, from, to) {
    let enter = 0;
    let exit = 1;
    for (const [start, end, low, high] of [
      [from.x, to.x, rect.left, rect.right],
      [from.y, to.y, rect.top, rect.bottom]
    ]) {
      const distance = end - start;
      if (!distance) {
        if (start < low || start > high) return false;
        continue;
      }
      const first = (low - start) / distance;
      const last = (high - start) / distance;
      enter = Math.max(enter, Math.min(first, last));
      exit = Math.min(exit, Math.max(first, last));
    }
    return enter <= exit;
  }

  function traceLocationDrag(drag, event) {
    // Fast pointer moves can skip over a tile between the reported positions.
    const unvisited = drag.buttons.filter(button => !drag.visited.has(button))
      .map(button => ({ button, rect: button.getBoundingClientRect() }));
    for (const point of [...(event.getCoalescedEvents?.() || []), event]) {
      const next = { x: point.clientX, y: point.clientY };
      for (const { button, rect } of unvisited) {
        if (dragCrossesTile(rect, drag.last, next)) drag.visited.add(button);
      }
      drag.last = next;
    }
    if (drag.visited.size > 1) {
      for (const button of drag.visited) button.setAttribute('aria-pressed', String(drag.selected));
      syncLocationHighlights(drag.grid);
    }
  }

  function finishLocationDrag(commit) {
    const drag = locationDrag;
    locationDrag = null;
    if (!drag?.active) return;
    for (const button of drag.visited) {
      if (commit) setLocation(button, drag.selected);
      else button.setAttribute('aria-pressed', String(locationSelection().has(button.dataset.location)));
    }
    if (commit) {
      // Ignore the separate click generated when the pointer is released after a drag.
      suppressLocationClick = true;
      updateLocationResults();
    } else syncLocationHighlights(drag.grid);
  }

  function updateLocationResults() {
    syncLocationGroups();
    if (weightSheet.isOpen) weightSheet.open([...weightLocations].sort(labelOrder), recordedBy);
    else renderRoster({ animate: true, resetScroll: true });
  }

  function updateWorkspace() {
    const weighing = weightSheet.isOpen;
    byId('roster-title').textContent = weighing ? 'Weigh-in locations' : 'Find Cat';
    byId('cat-profile').hidden = byId('profile-history-slot').hidden = weighing;
    byId('roster-search-field').hidden = byId('roster-results').hidden = byId('roster-actions').hidden = weighing;
    findCat.setAttribute('aria-pressed', String(!weighing));
    openWeights.setAttribute('aria-pressed', String(weighing));
    locationFilter.setAttribute('aria-label', weighing ? 'Choose rooms or condos to weigh' : 'Filter by room or condo');
    syncLocationSelection();
  }

  function showLocationWeights() {
    if (saving || weightSheet.isOpen) return;
    finishLocationDrag(false);
    closeEditor({ keepDraft: true });
    notice();
    weightSheet.open([...weightLocations].sort(labelOrder), recordedBy);
    updateWorkspace();
    animatePanel(byId('weight-sheet'));
  }

  function closeLocationWeights() {
    if (!weightSheet.isOpen || weightSheet.isSaving) return;
    finishLocationDrag(false);
    weightSheet.close();
    updateWorkspace();
    animatePanel(byId('cat-profile'));
    animatePanel(byId('profile-history'));
  }

  function matches(cat, query) {
    return [cat.name, cat.chip].some(value => value?.toLowerCase().includes(query));
  }

  function entryTimeLabel(entry, { includeLogLabel = true } = {}) {
    if (entry.time) return formatTime(entry.time);
    if (!entry.shift) return '';
    const logged = new Date(entry.recordedAt);
    if (Number.isFinite(logged.getTime()) && Care.localDate(logged) === entry.date) {
      const time = Care.localTime(logged);
      if ((time < '12:00' ? 'AM' : 'PM') === entry.shift) return (includeLogLabel ? 'Logged ' : '') + formatTime(time);
    }
    return entry.shift;
  }

  function renderRoster({ animate = false, resetScroll = false } = {}) {
    const query = search.value.trim().toLowerCase();
    const showRoster = !weightSheet.isOpen && (query !== '' || selectedLocations.size > 0);
    const list = showRoster
      ? sortedCats().filter(cat => (!selectedLocations.size || selectedLocations.has(cat.location)) && (!query || matches(cat, query)))
      : [];
    const scrollTop = resetScroll ? 0 : roster.scrollTop;
    roster.innerHTML = list.map(cat => '<li><button type="button" data-cat="' + escape(cat.id) + '"' +
      (cat.id === selectedId ? ' aria-current="true"' : '') + '>' + photo(cat, 44) + '<span><span class="cat-name">' + escape(cat.name) +
      '</span><span class="cat-meta">' + escape(catContext(cat)) + '</span></span></button></li>').join('');
    roster.scrollTop = scrollTop;
    const noResults = showRoster && !list.length;
    byId('roster-status').textContent = noResults ? 'No cats found.' : '';
    byId('roster-status').hidden = !noResults;
    if (animate && (list.length || noResults)) animatePanel(byId('roster-results'));
  }

  function renderProfile() {
    const cat = cats.get(selectedId);
    rosterToggle.hidden = !cat;
    overview.hidden = !cat;
    byId('profile-empty').hidden = !!cat;
    byId('profile-history').hidden = !cat;
    if (!cat) return;
    const medicationExpanded = overview.dataset.catId === cat.id &&
      overview.querySelector('.medication-toggle')?.getAttribute('aria-expanded') === 'true';
    overview.dataset.catId = cat.id;
    const weight = entries.find(entry => entry.kind === 'weight');
    const lastObservation = entries.find(entry => entry.kind === 'observation');
    const facts = historyLoaded ? [
      ['Latest weight', weight ? [weightLabel(weight), shortDateLabel(weight.date)].filter(Boolean).join(' · ') : 'No weight recorded', true],
      ['Last observation', lastObservation ? [shortDateLabel(lastObservation.date), entryTimeLabel(lastObservation, { includeLogLabel: false })].filter(Boolean).join(' · ') : 'No observation recorded', true]
    ] : [];
    const sex = cat.sex === 'Unknown' ? 'Sex unknown' : cat.sex;
    const identityDetails = [cat.location, sex].filter(Boolean).join(' · ');
    facts.push(...[['Microchip', cat.chip], ['Color', cat.color], ['Special diet', cat.diet],
      ['Spay/neuter status', cat.spayNeuterStatus || 'Unknown'], ['Medications', cat.medications]].filter(([, value]) => value));
    overview.innerHTML = '<div class="profile-heading cat-profile-top"><div class="cat-identity">' + photo(cat, 84) +
      '<div><h2 id="selected-cat-name" tabindex="-1">' + escape(cat.name) + '</h2>' +
      (identityDetails ? '<p>' + escape(identityDetails) + '</p>' : '') + '</div></div>' +
      editorButton('edit-cat', 'profile', 'Edit profile') + '</div>' +
      (facts.length ? '<dl class="profile-facts">' + facts.map(([label, value, compact]) => {
        if (label === 'Medications') {
          return '<div class="medications-fact"><dt>Medications' +
            '<button type="button" class="medication-toggle" aria-label="Show medications" aria-controls="medication-text" aria-expanded="' +
            Boolean(medicationExpanded) + '" hidden><span class="history-expand-icon" aria-hidden="true"></span></button></dt>' +
            '<dd><span id="medication-text" class="medication-text">' + escape(value) + '</span></dd></div>';
        }
        return '<div' + (compact ? ' class="recent-fact"' : '') + '><dt>' + label + '</dt><dd>' + escape(value || '') + '</dd></div>';
      }).join('') + '</dl>' : '') +
      '<div class="cat-actions">' + editorButton('log-observation', 'observation', 'Log observation') +
      editorButton('log-weight', 'weight', 'Log weight') +
      '</div>';
    updateEditorControls();
    updateMedicationDisclosure();
  }

  function updateMedicationDisclosure() {
    const text = byId('medication-text');
    if (!text) return;
    const toggle = overview.querySelector('.medication-toggle');
    const oneLine = Math.ceil(parseFloat(getComputedStyle(text).lineHeight));
    const needsToggle = text.scrollHeight > oneLine;
    if (!needsToggle) toggle.setAttribute('aria-expanded', 'false');
    const expanded = toggle.getAttribute('aria-expanded') === 'true';
    text.classList.toggle('is-expanded', expanded);
    toggle.setAttribute('aria-label', expanded ? 'Collapse medications' : 'Show full medications');
    toggle.hidden = !needsToggle;
  }

  function editorButton(id, kind, label) {
    return '<button type="button" id="' + id + '" class="editor-action" data-editor="' + kind +
      '" aria-controls="profile-editor" aria-expanded="false">' + label + draftMarker + '</button>';
  }

  function observationSummary(entry) {
    const values = entry.observations || {};
    const summary = [];
    const dry = values.dryAppetite;
    const wet = values.wetAppetite;
    const food = [dry, wet].filter(Boolean);
    if (food.length && food.every(value => value === 'Not offered')) {
      summary.push('Food not offered');
    } else if (food.length === 2 && dry === wet) {
      summary.push(dry === 'Did not eat' ? 'Did not eat' : dry === 'Ate well' ? 'Ate both foods well' :
        dry === 'Ate some' ? 'Ate some of both foods' : 'Food intake recorded');
    } else if (food.length) {
      const parts = [];
      if (dry && dry !== 'Not offered') parts.push((wet ? 'Dry food: ' : '') + dry.toLowerCase());
      if (wet && wet !== 'Not offered') parts.push((dry ? 'Wet food: ' : '') + wet.toLowerCase());
      if (parts.length) summary.push(parts.join('; '));
    }
    if (values.water === 'Drank water') summary.push('drank water');
    if (values.water === 'Did not see drinking') summary.push('drinking not observed');
    for (const key of ['urine', 'stool']) {
      if (values[key] && values[key] !== 'Normal') summary.push(observationLabels.get(key) + ': ' + values[key].toLowerCase());
    }
    if (values.behavior && values.behavior !== 'Friendly') summary.push('Behavior: ' + values.behavior.toLowerCase());
    const incompleteCare = { cage: 'Cage cleaning', blanket: 'Blanket cleaning', enrichment: 'Enrichment and toys' };
    for (const [key, label] of Object.entries(incompleteCare)) {
      if (values[key] === 'Not done') summary.push(label + ' not completed');
    }
    if (!summary.length) return entry.flaggedForManagement || entry.healthCategories?.length ? 'Health concern noted' :
      entry.healthConcerns || entry.note ? 'Notes added' : 'No concerns noted';
    const text = summary.join('; ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function updateHistoryLayout() {
    historyCards.hidden = rosterContent.hidden;
    historyTable.hidden = !rosterContent.hidden || !historyRows.childElementCount;
  }

  function historyTableValue(value) {
    const displayValue = value === 'Did not see drinking' ? 'Not observed' : value;
    const outcome = observationOutcomes.get(value) || 'neutral';
    return '<span class="history-table-value" data-outcome="' + outcome + '">' + escape(displayValue) + '</span>';
  }

  function historyTableValues(observations) {
    if (!observations.length) return '';
    const values = new Map(observations);
    const keys = [...new Set([...observationLabels.keys(), ...values.keys()])];
    return '<dl class="history-table-values">' + keys.filter(key => values.has(key)).map(key => {
      const label = (observationLabels.get(key) || key).replace(/ appetite$/, '');
      return '<div><dt>' + escape(label) + '</dt><dd>' + historyTableValue(values.get(key)) + '</dd></div>';
    }).join('') + '</dl>';
  }

  function groupedHistoryValues(observations) {
    if (observations.length <= 2) return historyTableValues(observations);
    const recorded = new Map(observations);
    const groups = observationGroups.map(([label, fields]) => [label,
      fields.filter(([key]) => recorded.has(key)).map(([key]) => [key, recorded.get(key)])]);
    groups.push(['Other observations', observations.filter(([key]) => !observationLabels.has(key))]);
    const careTaskLabels = { cage: 'cage cleaning', blanket: 'blanket care', enrichment: 'enrichment' };
    return groups.filter(([, values]) => values.length).map(([label, values]) => {
      const outcome = values[0][1];
      const combineCare = label === 'Care' && values.length > 1 && (outcome === 'Done' || outcome === 'Not done') &&
        values.every(([, value]) => value === outcome);
      let content;
      if (combineCare) {
        const tasks = new Intl.ListFormat('en-US').format(values.map(([key]) => careTaskLabels[key]));
        const taskList = tasks[0].toUpperCase() + tasks.slice(1);
        content = '<p class="history-care-summary">' + escape(taskList) + ' <strong>' +
          (outcome === 'Done' ? 'completed' : 'not completed') + '</strong></p>';
      } else {
        content = historyTableValues(values);
      }
      return '<div class="history-recorded-group"><span class="history-recorded-label">' + escape(label) + '</span>' + content + '</div>';
    }).join('');
  }

  function comparisonCells(observations, flags) {
    const isFood = key => key === 'dryAppetite' || key === 'wetAppetite';
    const drinking = observations.find(([key]) => key === 'water');
    const values = [historyTableValues(observations.filter(([key]) => isFood(key))), drinking ? historyTableValue(drinking[1]) : '',
      historyTableValues(observations.filter(([key]) => key !== 'water' && !isFood(key))) + flags];
    return observationColumns.map(([, label], index) => '<td class="history-comparison-cell" role="cell">' +
      '<span class="history-comparison-label" aria-hidden="true">' + label + '</span>' +
      (values[index] || '<span class="history-table-empty" aria-hidden="true">—</span><span class="sr-only">Not recorded</span>') + '</td>').join('');
  }

  function renderHistory() {
    const hasFilter = !!(dateFilter.value || kindFilter.value);
    byId('clear-history-date').hidden = !hasFilter;
    const visible = entries.filter(entry => (!dateFilter.value || entry.date === dateFilter.value) &&
      (!kindFilter.value || entry.kind === kindFilter.value));
    const status = byId('history-status');
    status.hidden = visible.length > 0;
    status.textContent = visible.length ? '' : entries.length ? 'No entries match these filters.' : 'No care entries yet.';
    const compareObservations = kindFilter.value === 'observation';
    const columns = [['date', 'Date & time'], ...(compareObservations ? observationColumns : [['recorded', 'Recorded']])];
    historyTable.classList.toggle('history-table-comparison', compareObservations);
    historyTable.querySelector('colgroup').innerHTML = columns.map(([key]) => '<col class="history-' + key + '-column">').join('');
    historyTable.querySelector('thead tr').innerHTML = columns.map(([, label]) => '<th scope="col" role="columnheader">' + escape(label) + '</th>').join('');
    const cards = [];
    const rows = [];
    visible.forEach(entry => {
      const title = entry.kind === 'weight' ? 'Weight' : entry.kind === 'observation'
        ? 'Observation' : 'Feeding exception';
      const date = dateLabel(entry.date);
      const timeLabel = entryTimeLabel(entry, { includeLogLabel: false });
      const when = [date, timeLabel].filter(Boolean).join(' · ');
      const fullTimeLabel = entryTimeLabel(entry);
      const dateTime = escape(entry.time ? entry.date + 'T' + entry.time : entry.date);
      const timestamp = '<time class="history-meta" datetime="' + dateTime + '"' +
        (fullTimeLabel !== timeLabel ? ' title="' + escape(date + ' · ' + fullTimeLabel) + '"' : '') + '>' + escape(when) + '</time>';
      const observations = Object.entries(entry.observations || {});
      const healthCategories = Array.isArray(entry.healthCategories) ? entry.healthCategories : [];
      const flags = healthCategories.map(value => value[0].toUpperCase() + value.slice(1));
      if (entry.flaggedForManagement) flags.unshift('Flagged for management');
      const flagMarkup = flags.length ? '<div class="history-flags">' + flags.map(value => '<span>' + escape(value) + '</span>').join('') + '</div>' : '';
      const visibleValues = observations.map(([key, value]) => '<div><dt>' + escape(observationLabels.get(key)) + '</dt><dd>' + escape(value) + '</dd></div>').join('');
      const observationPairs = observations.map(([key, value]) => '<div data-outcome="' + (observationOutcomes.get(value) || 'neutral') +
        '"><dt>' + escape(observationLabels.get(key) || key) + '</dt><dd>' + escape(value) + '</dd></div>');
      const concernMeta = healthCategories.map(value => value[0].toUpperCase() + value.slice(1) + ' concern');
      if (entry.flaggedForManagement) concernMeta.push('Flagged for management');
      const concernText = [entry.healthConcerns, entry.note].filter(Boolean);
      if (concernMeta.length || concernText.length) {
        observationPairs.push('<div class="observation-note-pair" data-outcome="' +
          (entry.flaggedForManagement || concernMeta.length || entry.healthConcerns ? 'concern' : 'neutral') + '"><dt><span>Notes and concerns</span>' +
          (concernMeta.length ? '<span class="observation-note-meta">' + concernMeta.map(value => '<span>' + escape(value) + '</span>').join('') + '</span>' : '') +
          '</dt><dd>' + (concernText.length ? '<span class="observation-note-text">' + concernText.map(escape).join('<br>') + '</span>' : '') + '</dd></div>');
      }
      const detailValues = entry.kind === 'observation' && observationPairs.length
        ? '<dl class="observation-detail-pairs">' + observationPairs.join('') + '</dl>' : '';
      const notes = entry.kind === 'exception' ? exceptionNotes(entry) :
        (entry.kind === 'weight' && entry.note ? '<p>' + escape(entry.note) + '</p>' : '');
      const loggedBy = entry.recordedBy ? '<p class="history-logged-by">Logged by ' + escape(entry.recordedBy) + '</p>' : '';
      const resultText = entry.kind === 'weight' ? weightLabel(entry) : entry.kind === 'exception'
        ? [issueName(entry.issue), entry.otherDetails].filter(Boolean).join(' · ') : observationSummary(entry);
      const result = '<p class="history-result">' + escape(resultText) + '</p>';
      const details = detailValues + (notes ? '<div class="history-notes">' + notes + '</div>' : '') + loggedBy;
      const noteText = entry.kind === 'observation' ? concernText.map(text => '<p>' + escape(text) + '</p>').join('') : notes;
      const tableNotes = noteText ? '<details class="history-table-notes"><summary aria-label="Notes for ' + escape(title + ' on ' + when) +
        '">Notes</summary><div class="history-notes">' + noteText + '</div></details>' : '';
      const tableType = compareObservations ? '' : '<span class="history-title">' + escape(title) + '</span>';
      const attribution = entry.recordedBy ? '<span class="history-table-author">' + (compareObservations ? 'By ' : '') + escape(entry.recordedBy) + '</span>' : '';
      let tableCells;
      if (compareObservations) {
        tableCells = comparisonCells(observations, flagMarkup);
      } else {
        const tableValues = entry.kind === 'observation' ? groupedHistoryValues(observations) : historyTableValues(observations);
        const tableResult = entry.kind === 'observation' && tableValues ? '' : result;
        tableCells = '<td class="history-table-summary" role="cell">' + flagMarkup + tableResult + tableValues + '</td>';
      }
      rows.push('<tr class="history-table-entry" role="row"><td class="history-table-date" role="cell">' + timestamp +
        '<div class="history-table-meta"><div class="history-table-type">' + tableType + attribution + '</div>' + tableNotes + '</div></td>' + tableCells + '</tr>');
      if (entry.kind === 'observation') {
        const observationHeader = '<div class="history-card-heading history-card-heading-expandable"><span class="history-title">Observation</span>' +
          timestamp +
          '<span class="history-expand-icon" aria-hidden="true"></span></div>';
        const inset = details ? '<div class="history-detail history-detail-inset">' + details + '</div>' : '';
        cards.push('<li><details class="history-observation"><summary aria-label="Expand or collapse observation details">' + observationHeader + result +
          '</summary>' + inset + '</details></li>');
      } else {
        const header = '<div class="history-card-heading' + (details ? ' history-card-heading-expandable' : '') + '"><span class="history-title">' + escape(title) + '</span>' +
          timestamp + (details ? '<span class="history-expand-icon" aria-hidden="true"></span>' : '') + '</div>';
        const summary = flagMarkup + (visibleValues ? '<dl class="history-snapshot">' + visibleValues + '</dl>' : '') + result;
        cards.push(details ? '<li><details><summary>' + header + summary + '</summary><div class="history-detail">' + details + '</div></details></li>' :
          '<li><article>' + header + summary + '</article></li>');
      }
    });
    historyCards.innerHTML = cards.join('');
    historyRows.innerHTML = rows.join('');
    updateHistoryLayout();
  }

  function exceptionNotes(entry) {
    const fromChecklist = entry.source === 'Checklist';
    const labels = [['Shared', !fromChecklist && entry.note], ['Individual', entry.individualNote], ['Note', fromChecklist && entry.note]]
      .filter(([, value]) => value).map(([label, value]) =>
        '<div><dt>' + label + '</dt><dd>' + escape(value) + '</dd></div>').join('');
    return labels ? '<dl class="exception-note-labels">' + labels + '</dl>' : '';
  }

  async function loadHistory(catId) {
    const requestId = ++historyRequest;
    const status = byId('history-status');
    status.textContent = 'Loading care history…';
    status.hidden = false;
    historyCards.replaceChildren();
    historyRows.replaceChildren();
    updateHistoryLayout();
    try {
      const data = await request('/api/cat-history?cat=' + encodeURIComponent(catId));
      if (requestId !== historyRequest) return;
      entries = data.entries;
      historyLoaded = true;
      const focusedId = document.activeElement.id;
      renderProfile();
      if (['selected-cat-name', 'edit-cat', 'log-observation', 'log-weight'].includes(focusedId)) byId(focusedId)?.focus({ preventScroll: true });
      renderHistory();
    } catch (error) {
      if (requestId !== historyRequest) return;
      status.textContent = error.message;
    }
  }

  function selectCat(catId, focus = true) {
    const isDifferentCat = selectedId !== catId;
    closeLocationWeights();
    if (selectedId !== catId) closeEditor({ keepDraft: true });
    selectedId = catId;
    entries = [];
    historyLoaded = false;
    dateFilter.value = '';
    kindFilter.value = '';
    byId('clear-history-date').hidden = true;
    renderRoster();
    renderProfile();
    loadHistory(catId);
    if (isDifferentCat) {
      animatePanel(byId('cat-profile'));
      animatePanel(byId('profile-history'));
    }
    if (focus) {
      const name = byId('selected-cat-name');
      name.focus({ preventScroll: true });
      name.scrollIntoView({ block: 'nearest' });
    }
  }

  function addTemplate(id) {
    form.append(byId(id).content.cloneNode(true));
  }

  function renderObservationFields() {
    const sections = observationGroups.map(([title, fields]) => {
      const controls = fields.map(([key, label, options]) => '<label class="field">' + label +
        '<select name="' + key + '"><option value="">Choose</option>' + options.map(option => '<option>' + option + '</option>').join('') +
        '</select></label>').join('');
      return '<details class="entry-panel observation-section" open><summary>' + title + '</summary>' +
        '<div class="entry-panel-body observation-fields">' + controls + '</div></details>';
    });
    const concernsPanel = '<div class="observation-concerns"><div class="field"><span>Notes and concerns</span>' +
      '<div class="note-categories">' + ['medical', 'behavioral', 'other'].map(value => '<label class="check-label"><input type="checkbox" name="healthCategories" value="' + value + '">' + value[0].toUpperCase() + value.slice(1) + '</label>').join('') +
      '<label class="check-label"><input type="checkbox" name="flaggedForManagement" value="true">Flag for management</label></div>' +
      '<textarea name="healthConcerns" aria-label="Notes and concerns" maxlength="1000" rows="2"></textarea></div></div>';
    form.insertAdjacentHTML('beforeend', '<div class="observation-sections">' + sections.join('') + concernsPanel + '</div>');
  }

  function beginEditor(kind, catId, opener) {
    if (saving) return;
    const key = editorKey(kind, catId);
    if (entryEditor?.key === key) {
      closeEditor({ keepDraft: true, restoreFocus: true });
      return;
    }
    closeEditor({ keepDraft: true });
    const draft = editorDrafts.get(key);
    if (draft) {
      editorDrafts.delete(key);
      entryEditor = draft;
      form.append(draft.fields);
      delete draft.fields;
      if (kind !== 'profile') syncTimeLimits(form.elements);
    } else {
      createEditor(kind, catId, opener, key);
    }
    byId('editor-title').textContent = entryEditor.title;
    editor.hidden = false;
    updateEditorControls();
    notice();
    if ((kind === 'observation' || kind === 'weight') && desktopProfileLayout.matches && !entryOpenedOnDesktop) {
      entryOpenedOnDesktop = true;
      if (!rosterContent.hidden) setRosterExpanded(false, { animate: true });
    }
    byId('editor-title').focus({ preventScroll: true });
  }

  function createEditor(kind, catId, opener, key) {
    const cat = cats.get(catId);
    const title = kind === 'profile' ? (cat ? 'Edit profile' : 'Add cat') : kind === 'observation' ? 'Log observation' : 'Log weight';
    entryEditor = { key, kind, catId, opener, title, id: uid(), targets: new Map(catId ? [[catId, '']] : []),
      photo: cat?.photo || '', initialPhoto: cat?.photo || '', photoPending: false };
    if (kind === 'profile') {
      addTemplate('identity-fields');
      for (const field of ['name', 'location', 'chip', 'color', 'sex', 'diet', 'medications']) form.elements[field].value = cat?.[field] || '';
      form.elements.spayNeuterStatus.value = cat?.spayNeuterStatus || 'Unknown';
      const locations = [...new Set([...commonLocations, ...sortedCats().map(item => item.location).filter(Boolean)])].sort(labelOrder);
      byId('cat-locations').replaceChildren(...locations.map(location => new Option(location)));
      updatePhoto(entryEditor.photo);
    } else {
      addTemplate('entry-fields');
      const now = new Date();
      form.elements.date.value = Care.localDate(now);
      form.elements.time.value = Care.localTime(now);
      syncTimeLimits(form.elements, now);
      form.elements.recordedBy.value = recordedBy;
      if (kind === 'observation') renderObservationFields();
      if (kind === 'weight') addTemplate('weight-fields');
    }
    form.insertAdjacentHTML('beforeend', '<div class="profile-submit-row"><button type="submit" class="primary-button" id="save-cat-entry">' +
      (kind === 'profile' ? 'Save profile' : 'Save entry') + '</button><p id="entry-error" class="profile-error" role="alert"></p></div>');
    entryEditor.initialValues = editorValues(entryEditor);
  }

  function editorValues(state) {
    return JSON.stringify([Array.from(new FormData(form)), Array.from(state.targets)]);
  }

  function hasChanges(state) {
    return state.photoPending || state.photo !== state.initialPhoto || state.initialValues !== editorValues(state);
  }

  function updateEditorControls() {
    const hasDraft = entryEditor && hasChanges(entryEditor);
    for (const button of [byId('add-cat'), ...overview.querySelectorAll('[data-editor]')]) {
      const key = button.id === 'add-cat' ? editorKey('profile', '') : editorKey(button.dataset.editor, selectedId);
      const active = key === entryEditor?.key;
      button.setAttribute('aria-expanded', String(active));
      if (button.closest('.cat-actions')) button.classList.toggle('primary-button', active);
      button.querySelector('.draft-marker').hidden = active ? !hasDraft : !editorDrafts.has(key);
    }
  }

  function closeEditor({ keepDraft = false, restoreFocus = false } = {}) {
    const state = entryEditor;
    if (!state) return;
    if (keepDraft && hasChanges(state)) {
      // Moving the form preserves selections, typed values, and disclosure state.
      state.fields = document.createDocumentFragment();
      state.fields.append(...form.childNodes);
      editorDrafts.set(state.key, state);
    } else {
      form.replaceChildren();
    }
    entryEditor = null;
    editor.hidden = true;
    updateEditorControls();
    if (restoreFocus) byId(state.opener)?.focus();
  }

  function updatePhoto(photo, preview = byId('photo-preview'), remove = byId('remove-photo')) {
    preview.src = photo || placeholder;
    remove.hidden = !photo;
  }

  async function loadPhoto(file) {
    if (!file) return;
    const state = entryEditor;
    const input = byId('photo-input');
    const preview = byId('photo-preview');
    const remove = byId('remove-photo');
    const error = byId('entry-error');
    state.photoPending = true;
    input.disabled = true;
    remove.disabled = true;
    error.textContent = '';
    updateEditorControls();
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const size = Math.min(image.naturalWidth, image.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 320;
      canvas.getContext('2d').drawImage(image, (image.naturalWidth - size) / 2, (image.naturalHeight - size) / 2, size, size, 0, 0, 320, 320);
      state.photo = canvas.toDataURL('image/jpeg', .83);
      updatePhoto(state.photo, preview, remove);
    } catch (_) {
      error.textContent = 'Choose a photo your browser can open.';
    } finally {
      URL.revokeObjectURL(url);
      state.photoPending = false;
      input.disabled = false;
      remove.disabled = false;
      if (entryEditor === state) updateEditorControls();
    }
  }

  function entryPayload(state, values) {
    const { kind, id, targets } = state;
    if (!targets.size) throw new Error('Choose at least one cat.');
    const data = { ...values, kind, id, cats: Array.from(targets, ([catId, note]) => {
      const cat = cats.get(catId);
      return { id: catId, note, sample: cat.sample ? { name: cat.name, location: cat.location } : undefined };
    }) };
    if (kind === 'observation') {
      data.observations = {};
      for (const key of observationLabels.keys()) {
        if (data[key]) data.observations[key] = data[key];
        delete data[key];
      }
    }
    if (kind === 'weight') {
      data.pounds = Number(data.pounds);
      data.ounces = Number(data.ounces);
    }
    return data;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!entryEditor || saving) return;
    const state = entryEditor;
    if (state.kind !== 'profile') syncTimeLimits(form.elements);
    if (!form.reportValidity()) return;
    const errorMessage = byId('entry-error');
    if (state.photoPending) {
      errorMessage.textContent = 'Wait for the photo to finish loading.';
      return;
    }
    const formData = new FormData(form);
    const values = Object.fromEntries(formData);
    if (state.kind === 'observation') {
      values.healthCategories = formData.getAll('healthCategories');
      values.flaggedForManagement = formData.has('flaggedForManagement');
    }
    const save = byId('save-cat-entry');
    const label = save.textContent;
    const fields = Array.from(form.elements).filter(field => !field.disabled && 'disabled' in field);
    saving = true;
    fields.forEach(field => { field.disabled = true; });
    byId('close-entry').disabled = true;
    save.textContent = 'Saving…';
    errorMessage.textContent = '';
    try {
      if (state.kind === 'profile') {
        const data = await request('/api/cat-profiles', { profile: { ...values, id: state.catId || state.id, photo: state.photo } });
        cats.set(data.profile.id, data.profile);
        updateLocationFilter();
        closeEditor();
        notice('Cat profile saved.');
        selectCat(data.profile.id);
      } else {
        const data = await request('/api/cat-history', { entry: entryPayload(state, values) });
        recordedBy = values.recordedBy.trim();
        const catId = state.targets.has(selectedId) ? selectedId : state.targets.keys().next().value;
        closeEditor();
        notice('Entry saved.');
        selectCat(catId);
      }
    } catch (error) {
      errorMessage.textContent = error.message;
    } finally {
      saving = false;
      byId('close-entry').disabled = false;
      fields.forEach(field => { field.disabled = false; });
      save.textContent = label;
      updateEditorControls();
    }
  });

  form.addEventListener('input', event => {
    if (event.target.name) updateEditorControls();
  });
  form.addEventListener('change', event => {
    if (event.target.id === 'photo-input') loadPhoto(event.target.files[0]);
    if (event.target.name === 'date') syncTimeLimits(form.elements);
    if (event.target.name) updateEditorControls();
  });
  form.addEventListener('focusin', event => {
    if (event.target.name === 'date' || event.target.name === 'time') syncTimeLimits(form.elements);
  });
  form.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.id === 'remove-photo') {
      entryEditor.photo = '';
      byId('photo-input').value = '';
      updatePhoto(entryEditor.photo);
      updateEditorControls();
      byId('photo-input').focus();
    }
  });

  roster.addEventListener('click', event => {
    const cat = event.target.closest('[data-cat]');
    if (cat && !saving && !weightSheet.isSaving) selectCat(cat.dataset.cat);
  });
  search.addEventListener('input', () => renderRoster({ resetScroll: true }));
  rosterToggle.addEventListener('click', () => setRosterExpanded(rosterContent.hidden, { animate: true }));
  desktopProfileLayout.addEventListener('change', ({ matches }) => {
    if (!matches && rosterContent.hidden) setRosterExpanded(true);
  });
  const locationGridResize = new ResizeObserver(entries => entries.forEach(entry => syncLocationHighlights(entry.target)));
  locationGrids.forEach(grid => locationGridResize.observe(grid));
  locationFilter.addEventListener('pointerdown', event => {
    suppressLocationClick = false;
    const button = event.target.closest('button[data-location]');
    if (!button || event.button !== 0 || !event.isPrimary || event.pointerType === 'touch' || locationFilter.disabled) return;
    const grid = button.closest('.roster-location-grid');
    locationDrag = {
      pointerId: event.pointerId,
      grid,
      buttons: [...grid.querySelectorAll('button[data-location]')],
      visited: new Set([button]),
      selected: !locationSelection().has(button.dataset.location),
      last: { x: event.clientX, y: event.clientY },
      active: false
    };
  });
  window.addEventListener('pointermove', event => {
    const drag = locationDrag;
    if (!drag || event.pointerId !== drag.pointerId || !(event.buttons & 1)) return;
    traceLocationDrag(drag, event);
    if (!drag.active && drag.visited.size > 1) {
      drag.active = true;
      locationFilter.setPointerCapture?.(event.pointerId);
    }
  });
  window.addEventListener('pointerup', event => {
    const drag = locationDrag;
    if (drag?.pointerId !== event.pointerId) return;
    if (drag.active) traceLocationDrag(drag, event);
    finishLocationDrag(true);
  });
  window.addEventListener('pointercancel', event => {
    if (locationDrag?.pointerId === event.pointerId) finishLocationDrag(false);
  });
  locationFilter.addEventListener('lostpointercapture', event => {
    if (locationDrag?.pointerId === event.pointerId) finishLocationDrag(false);
  });
  window.addEventListener('blur', () => finishLocationDrag(false));
  locationFilter.addEventListener('click', event => {
    if (suppressLocationClick && event.detail) {
      suppressLocationClick = false;
      return;
    }
    const action = event.target.closest('[data-select-group], [data-clear-group]');
    if (action) {
      const selectAll = action.hasAttribute('data-select-group');
      const group = setLocationGroup(action, selectAll);
      group.querySelector(selectAll ? '[data-clear-group]' : '[data-select-group]').focus({ preventScroll: true });
      return;
    }
    const button = event.target.closest('button[data-location]');
    if (!button) return;
    setLocation(button, !locationSelection().has(button.dataset.location));
    updateLocationResults();
  });
  openWeights.addEventListener('click', showLocationWeights);
  findCat.addEventListener('click', closeLocationWeights);
  overview.addEventListener('click', event => {
    const button = event.target.closest('[data-editor]');
    if (button) beginEditor(button.dataset.editor, selectedId, button.id);
    const medicationToggle = event.target.closest('.medication-toggle');
    if (medicationToggle) {
      medicationToggle.setAttribute('aria-expanded', String(medicationToggle.getAttribute('aria-expanded') !== 'true'));
      updateMedicationDisclosure();
    }
  });
  new ResizeObserver(updateMedicationDisclosure).observe(overview);
  byId('add-cat').addEventListener('click', () => {
    beginEditor('profile', '', 'add-cat');
    if (!editor.hidden) byId('editor-title').scrollIntoView({ block: 'nearest' });
  });
  byId('close-entry').addEventListener('click', () => closeEditor({ keepDraft: true, restoreFocus: true }));
  dateFilter.max = Care.localDate();
  dateFilter.addEventListener('change', () => { if (historyLoaded) renderHistory(); });
  kindFilter.addEventListener('change', () => { if (historyLoaded) renderHistory(); });
  byId('clear-history-date').addEventListener('click', () => {
    dateFilter.value = '';
    kindFilter.value = '';
    renderHistory();
    kindFilter.focus();
  });

  request('/api/cat-profiles').then(data => {
    data.profiles.forEach(profile => cats.set(profile.id, profile));
    updateLocationFilter();
    renderRoster();
    locationFilter.disabled = findCat.disabled = openWeights.disabled = false;
    byId('add-cat').disabled = false;
    if (window.location.hash === '#weight-sheet') showLocationWeights();
  }).catch(error => {
    byId('roster-status').textContent = 'Could not load cats.';
    notice(error.message, true);
  });
})();
