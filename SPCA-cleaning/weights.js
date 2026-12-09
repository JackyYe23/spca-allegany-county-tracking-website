'use strict';

window.createSPCAWeightSheet = ({ catsAtLocation, request, weightLabel, formatTime, animatePanel, onSaved, onSaving }) => {
  const Care = window.SPCACare;
  const form = document.getElementById('weight-sheet');
  const fields = form.elements;
  const rows = document.getElementById('weight-rows');
  const template = document.getElementById('weight-row');
  const save = document.getElementById('save-weights');
  const saveRow = save.closest('.profile-submit-row');
  const status = document.getElementById('weight-status');
  const error = document.getElementById('weight-error');
  const title = document.getElementById('weight-location');
  const back = document.getElementById('close-location-weights');
  const choices = document.getElementById('weight-location-choices');
  const roomStatus = document.getElementById('weight-room-status');
  const drafts = new Map();
  const savedWeights = new Map();
  const timeFormat = new Intl.DateTimeFormat('en-US', { timeZone: Care.TIME_ZONE, timeStyle: 'short' });
  let weightRequest = 0;
  let saving = false;
  let catsByLocation = new Map();
  let activeLocation = '';

  const rowKey = catId => Care.key(fields.date.value, catId);
  const rowDraft = row => drafts.get(rowKey(row.dataset.catId));

  function showError(message = '') {
    error.hidden = !message;
    error.textContent = message;
  }

  function renderRowStatus(row) {
    const draft = rowDraft(row);
    const entry = savedWeights.get(rowKey(row.dataset.catId));
    const saved = entry ? (draft ? 'Last saved' : 'Saved') + ' · ' + weightLabel(entry) + ' · ' +
      (entry.time ? formatTime(entry.time) : timeFormat.format(new Date(entry.recordedAt))) : '';
    row.querySelector('.weight-row-status').textContent = [draft ? 'Unsaved' : '', saved].filter(Boolean).join(' · ');
  }

  function rememberWeights(entries) {
    for (const entry of entries) {
      const key = Care.key(entry.date, entry.catId);
      const previous = savedWeights.get(key);
      if (!previous || Date.parse(entry.recordedAt) >= Date.parse(previous.recordedAt)) savedWeights.set(key, entry);
    }
    for (const row of rows.children) renderRowStatus(row);
  }

  function renderRows() {
    rows.replaceChildren(...catsByLocation.get(activeLocation).map(cat => {
      const row = template.content.firstElementChild.cloneNode(true);
      row.dataset.catId = cat.id;
      row.querySelector('img').src = cat.photo || 'assets/cat-placeholder.png';
      row.querySelector('strong').textContent = cat.name;
      const draft = rowDraft(row);
      for (const input of row.querySelectorAll('input')) {
        input.setAttribute('aria-label', (input.name === 'pounds' ? 'Pounds for ' : 'Ounces for ') + cat.name);
        input.value = draft?.[input.name] || '';
      }
      renderRowStatus(row);
      return row;
    }));
  }

  function showRoom(location) {
    activeLocation = location;
    for (const button of choices.children) button.setAttribute('aria-pressed', String(button.dataset.location === location));
    const hasCats = catsByLocation.get(location).length > 0;
    roomStatus.textContent = hasCats ? '' : 'No cats';
    roomStatus.hidden = hasCats;
    renderRows();
  }

  choices.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || saving || button.dataset.location === activeLocation) return;
    showError();
    showRoom(button.dataset.location);
    animatePanel(roomStatus.hidden ? rows : roomStatus);
  });

  async function loadWeights() {
    const requestId = ++weightRequest;
    if (form.hidden || saveRow.hidden || !fields.date.value || !fields.date.validity.valid) return;
    try {
      const data = await request('/api/cat-weights?date=' + encodeURIComponent(fields.date.value));
      if (requestId === weightRequest) rememberWeights(data.entries);
    } catch {
      if (requestId === weightRequest) showError('Could not load saved weights. Open the weight sheet again to retry.');
    }
  }

  fields.date.value = fields.date.max = Care.localDate();
  fields.time.value = Care.localTime();

  fields.date.addEventListener('change', () => {
    showError();
    status.textContent = '';
    renderRows();
    loadWeights();
  });

  rows.addEventListener('input', event => {
    const row = event.target.closest('.weight-row');
    const [pounds, ounces] = row.querySelectorAll('input');
    const key = rowKey(row.dataset.catId);
    if (pounds.value || ounces.value || pounds.validity.badInput || ounces.validity.badInput) {
      drafts.set(key, { ...rowDraft(row), pounds: pounds.value, ounces: ounces.value,
        badPounds: pounds.validity.badInput, badOunces: ounces.validity.badInput });
    } else {
      drafts.delete(key);
    }
    renderRowStatus(row);
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || saveRow.hidden) return;
    showError();
    status.textContent = '';
    const recordedBy = fields.recordedBy.value.trim();
    if (!recordedBy) {
      showError('Enter your name.');
      fields.recordedBy.focus();
      return;
    }
    if (!fields.date.reportValidity() || !fields.time.reportValidity()) return;
    const options = { date: fields.date.value, time: fields.time.value, recordedBy };
    const entries = [];
    for (const cat of [...catsByLocation.values()].flat()) {
      const draft = drafts.get(rowKey(cat.id));
      if (!draft) continue;
      const pounds = Number(draft.pounds);
      const ounces = Number(draft.ounces);
      const badPounds = draft.badPounds || !Number.isInteger(pounds) || pounds < 0 || pounds > 100;
      const badOunces = draft.badOunces || !Number.isInteger(ounces) || ounces < 0 || ounces > 15;
      if (badPounds || badOunces || pounds + ounces === 0) {
        showRoom(cat.location);
        const problem = badPounds ? 'Enter 0 to 100 whole pounds' : badOunces ? 'Enter 0 to 15 whole ounces' : 'Enter a weight greater than zero';
        showError(problem + ' for ' + cat.name + '.');
        [...rows.children].find(row => row.dataset.catId === cat.id)
          .querySelector(badOunces && !badPounds ? '[name=ounces]' : '[name=pounds]').focus();
        return;
      }
      const signature = JSON.stringify([options, pounds, ounces]);
      if (draft.signature !== signature) {
        draft.signature = signature;
        draft.id = crypto.randomUUID();
      }
      const sample = cat.sample ? { name: cat.name, location: cat.location } : undefined;
      entries.push({ ...options, id: draft.id, kind: 'weight', cats: [{ id: cat.id, sample }], pounds, ounces });
    }
    if (!entries.length) {
      showError('Enter a weight for at least one cat.');
      rows.querySelector('input')?.focus();
      return;
    }
    saving = true;
    onSaving(true);
    save.textContent = 'Saving…';
    back.disabled = true;
    const controls = [...form.querySelectorAll('fieldset, .weight-row input, #save-weights, #weight-location-choices button')];
    controls.forEach(control => { control.disabled = true; });
    try {
      const data = await request('/api/cat-weights', { entries });
      for (const entry of data.entries) drafts.delete(Care.key(entry.date, entry.catId));
      rememberWeights(data.entries);
      renderRows();
      status.textContent = data.entries.length === 1 ? '1 weight saved.' : data.entries.length + ' weights saved.';
      onSaved(data.entries, recordedBy);
    } catch (failure) {
      showError(failure.message || 'Could not save weights. Try again.');
    } finally {
      controls.forEach(control => { control.disabled = false; });
      back.disabled = false;
      save.textContent = 'Save weights';
      saving = false;
      onSaving(false);
    }
  });

  return {
    get isOpen() { return !form.hidden; },
    get isSaving() { return saving; },
    open(locations, recordedBy) {
      catsByLocation = new Map(locations.map(location => [location, catsAtLocation(location)]));
      title.textContent = locations.length === 1 ? locations[0] + ' weights' : 'Location weights';
      form.hidden = false;
      saveRow.hidden = ![...catsByLocation.values()].some(cats => cats.length);
      status.textContent = '';
      choices.hidden = locations.length === 1;
      choices.replaceChildren(...locations.map(location => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.location = location;
        button.textContent = location;
        return button;
      }));
      fields.date.max = Care.localDate();
      fields.recordedBy.value ||= recordedBy;
      showError();
      showRoom(catsByLocation.has(activeLocation) ? activeLocation : locations[0]);
      loadWeights();
    },
    close() {
      ++weightRequest;
      form.hidden = true;
    }
  };
};
