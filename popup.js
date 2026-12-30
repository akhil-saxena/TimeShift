'use strict';

const Format = TimeShiftFormat;
const Zones = TimeShiftZones;

const MAX_RECENT = 5;
const MAX_PINNED = 5;
const TYPING_PAUSE_MS = 250;
const TOAST_MS = 1400;
const CONTEXT_MENU_TEXT_MAX_AGE_MS = 60000;
const EXAMPLES = ['3pm EST', 'tomorrow 9:30 Berlin', '9-5 PST'];

const PICKER_PROMPTS = {
    from: 'Convert from\u2026',
    to: 'Convert to\u2026',
    pin: 'Add a zone\u2026',
    home: 'Home timezone\u2026'
};

const DEFAULT_SETTINGS = {
    theme: 'system',
    timeFormat: localeUses12Hour() ? '12' : '24',
    showSeconds: false,
    homeTimezone: null,
    rememberZones: true,
    contextToHome: true,
    copyFormat: 'both'
};

const state = {
    settings: { ...DEFAULT_SETTINGS },
    detectedHome: Zones.detectHome(),
    fromZone: null,
    toZone: null,
    pinned: [],
    recent: [],
    view: null,
    pickerTarget: null,
    activePickerItem: -1
};

const el = {};
let typingTimer = null;
let toastTimer = null;
let lastClockStamp = 0;

// ---- Small helpers ----

function localeUses12Hour() {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 !== false;
}

function homeZoneName() {
    return state.settings.homeTimezone || state.detectedHome;
}

function sourceZoneName() {
    return state.fromZone || homeZoneName();
}

function targetZoneName() {
    return state.toZone || homeZoneName();
}

function timeOptions(overrides = {}) {
    return {
        hour12: state.settings.timeFormat === '12',
        seconds: state.settings.showSeconds,
        ...overrides
    };
}

function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), TOAST_MS);
}

async function copyToClipboard(text) {
    if (!text) return;
    try {
        await navigator.clipboard.writeText(text);
        showToast(`Copied ${text}`);
    } catch {
        showToast('Could not copy');
    }
}

// ---- Storage ----

async function loadSavedState() {
    const saved = await chrome.storage.local.get([
        'settings', 'pinnedTimezones', 'recentTimezones', 'preferredFromTimezone', 'preferredToTimezone'
    ]);
    state.settings = { ...DEFAULT_SETTINGS, ...saved.settings };
    state.pinned = (saved.pinnedTimezones || []).filter(name => Zones.get(name));
    state.recent = (saved.recentTimezones || []).filter(name => Zones.get(name));
    if (state.settings.rememberZones) {
        state.fromZone = Zones.get(saved.preferredFromTimezone)?.name || null;
        state.toZone = Zones.get(saved.preferredToTimezone)?.name || null;
    }
}

function saveSettings() {
    try {
        localStorage.setItem('timeshift-theme', state.settings.theme);
    } catch {
        // The theme still applies; it only repaints a moment later next time.
    }
    return chrome.storage.local.set({ settings: state.settings });
}

function saveZones() {
    const remember = state.settings.rememberZones;
    return chrome.storage.local.set({
        preferredFromTimezone: remember ? state.fromZone : null,
        preferredToTimezone: remember ? state.toZone : null
    });
}

function savePinned() {
    return chrome.storage.local.set({ pinnedTimezones: state.pinned });
}

function rememberRecent(zoneName) {
    if (!zoneName || zoneName === 'UTC') return;
    state.recent = [zoneName, ...state.recent.filter(name => name !== zoneName)].slice(0, MAX_RECENT);
    chrome.storage.local.set({ recentTimezones: state.recent });
}

/** Text sent by the right-click menu, if it arrived a moment ago. */
async function takeContextMenuText() {
    const keys = ['selectedText', 'fromContextMenu', 'timestamp'];
    const pending = await chrome.storage.local.get(keys);
    if (!pending.fromContextMenu || !pending.selectedText) return null;

    await chrome.storage.local.remove(keys);
    chrome.action.setBadgeText({ text: '' });

    const isFresh = Date.now() - (pending.timestamp || 0) < CONTEXT_MENU_TEXT_MAX_AGE_MS;
    return isFresh ? pending.selectedText : null;
}

// ---- Working out what to show ----

function buildView(text) {
    if (!text) return currentTimeView();
    try {
        const parsed = TimeShiftParser.parse(text, { userTimezone: sourceZoneName() });
        return parsed ? conversionView(parsed) : { kind: 'unrecognised' };
    } catch (error) {
        return { kind: 'error', message: error.message };
    }
}

function currentTimeView() {
    const now = new Date();
    const source = Zones.get(sourceZoneName());
    const target = Zones.get(targetZoneName());
    const time = Format.formatTime(now, target.name, timeOptions());

    return {
        kind: 'now',
        instant: now,
        source,
        target,
        referenceZone: target.name,
        time,
        dateText: Format.formatLongDate(now, target.name),
        abbreviation: Zones.abbreviationAt(target.name, now),
        copyText: `${time} ${target.city}`
    };
}

function conversionView(parsed) {
    const source = Zones.get(parsed.sourceTimezone) || Zones.get(sourceZoneName());
    const target = Zones.get(targetZoneName());
    const start = parsed.utcDate;
    const end = parsed.isRange ? parsed.rangeEndUtcDate : null;
    const options = timeOptions(end ? { seconds: false } : {});

    const sourceTime = joinRange(
        wallClockOrZoneTime(parsed.wallClock, start, source, options),
        end && wallClockOrZoneTime(parsed.rangeEndWallClock, end, source, options)
    );
    const time = joinRange(
        Format.formatTime(start, target.name, options),
        end && Format.formatTime(end, target.name, options)
    );
    const dateText = targetDateText(start, end, target);
    const abbreviation = Zones.abbreviationAt(target.name, start);

    return {
        kind: 'conversion',
        instant: start,
        rangeEnd: end,
        source,
        target,
        referenceZone: source.name,
        time,
        sourceTime,
        dateText,
        abbreviation,
        dayShift: Format.dayDiffLabel(Format.dayDiff(start, source.name, target.name)),
        note: confidenceNote(parsed, source),
        otherTimes: parsed.otherTimes.map(other => otherTimeRow(other, target)),
        copyText: Format.buildCopyText(state.settings.copyFormat, {
            sourceTime,
            sourceLabel: source.city,
            targetTime: time,
            targetLabel: state.settings.copyFormat === 'result' ? abbreviation : target.city,
            targetDate: parsed.hasExplicitDate ? dateText : ''
        })
    };
}

/** A further time found in the same text, converted to the same target. */
function otherTimeRow(parsed, target) {
    const source = Zones.get(parsed.sourceTimezone) || Zones.get(sourceZoneName());
    const options = timeOptions({ seconds: false });
    const sourceTime = wallClockOrZoneTime(parsed.wallClock, parsed.utcDate, source, options);
    const time = Format.formatTime(parsed.utcDate, target.name, options);

    return {
        label: `${sourceTime} ${source.city}`,
        time,
        dayShift: Format.dayDiffLabel(Format.dayDiff(parsed.utcDate, source.name, target.name)),
        copyText: `${time} ${target.city}`
    };
}

function wallClockOrZoneTime(wallClock, instant, zone, options) {
    return wallClock
        ? Format.formatWallClock(wallClock, options)
        : Format.formatTime(instant, zone.name, options);
}

function joinRange(start, end) {
    return end ? `${start} \u2013 ${end}` : start;
}

function targetDateText(start, end, target) {
    if (!end) return Format.formatLongDate(start, target.name);

    const startDay = Format.formatShortDate(start, target.name);
    const endDay = Format.formatShortDate(end, target.name);
    return startDay === endDay ? Format.formatLongDate(start, target.name) : `${startDay} \u2013 ${endDay}`;
}

function confidenceNote(parsed, source) {
    if (parsed.confidence === 'high') return '';
    if (parsed.confidenceDetail) return parsed.confidenceDetail;

    const label = Zones.label(source);
    if (parsed.confidence === 'medium') return `Timezone inferred: ${label}`;
    const origin = state.fromZone ? 'the From zone' : 'your home zone';
    return `No timezone in the text, so this uses ${origin}: ${label}`;
}

// ---- Rendering ----

function render() {
    const text = el.input.value.trim();
    state.view = buildView(text);
    lastClockStamp = clockStamp();

    el.clearBtn.hidden = !text;
    renderRoute(state.view);
    renderResult(state.view);
    renderNote(state.view);
    renderOtherTimes(state.view);
    renderPinned(state.view);
}

function renderRoute(view) {
    const from = view.source || Zones.get(sourceZoneName());
    el.sourceTime.textContent = view.sourceTime || '';
    el.fromBtn.textContent = from.city;
    el.toBtn.textContent = Zones.get(targetZoneName()).city;
}

function renderResult(view) {
    const contentFor = {
        now: timeContent,
        conversion: timeContent,
        unrecognised: unrecognisedContent,
        error: errorContent
    };
    el.resultContent.replaceChildren(...contentFor[view.kind](view));
}

function timeContent(view) {
    const when = node('div', 'when', `${view.dateText} \u00B7 ${view.abbreviation}`);
    if (view.dayShift) when.append(node('span', 'day-shift', view.dayShift));
    return [timeButton(view), when];
}

function timeButton(view) {
    const button = node('button', view.rangeEnd ? 'time range' : 'time');
    button.title = 'Copy';
    button.dataset.copy = view.copyText;

    const [, clock, meridiem] = view.time.match(/^(.*?)\s?(AM|PM)?$/);
    const isSingleTwelveHourTime = meridiem && !view.rangeEnd;
    if (isSingleTwelveHourTime) {
        button.append(clock, node('span', 'meridiem', meridiem));
    } else {
        button.textContent = view.time;
    }
    return button;
}

function unrecognisedContent() {
    const examples = node('div', 'examples');
    for (const example of EXAMPLES) {
        const button = node('button', 'example', example);
        button.dataset.example = example;
        examples.append(button);
    }
    return [
        node('div', 'message-title', 'No time in that yet'),
        node('div', 'message-body', 'Try one of these:'),
        examples
    ];
}

function errorContent(view) {
    return [
        node('div', 'message-title', 'That could not be converted'),
        node('div', 'message-body', view.message)
    ];
}

function renderNote(view) {
    el.note.textContent = view.note || '';
    el.note.hidden = !view.note;
}

function renderOtherTimes(view) {
    const rows = (view.otherTimes || []).map(other => zoneRow(other.label, other.time, other.dayShift, other.copyText));
    el.otherTimes.replaceChildren(...rows);
    el.otherTimesSection.hidden = rows.length === 0;
}

function renderPinned(view) {
    const instant = view.instant || new Date();
    const referenceZone = view.referenceZone || targetZoneName();

    el.pinnedList.replaceChildren(
        ...state.pinned.map(zoneName => pinnedRow(Zones.get(zoneName), instant, view.rangeEnd, referenceZone))
    );
    el.addPinBtn.hidden = state.pinned.length >= MAX_PINNED;
}

function pinnedRow(zone, instant, rangeEnd, referenceZone) {
    const options = timeOptions(rangeEnd ? { seconds: false } : {});
    const time = joinRange(
        Format.formatTime(instant, zone.name, options),
        rangeEnd && Format.formatTime(rangeEnd, zone.name, options)
    );
    const dayShift = Format.dayDiffLabel(Format.dayDiff(instant, referenceZone, zone.name));

    const remove = node('button', 'icon-btn pinned-remove', '\u00D7');
    remove.title = `Remove ${zone.city}`;
    remove.setAttribute('aria-label', remove.title);
    remove.dataset.remove = zone.name;

    const row = zoneRow(zone.city, time, dayShift, `${time} ${zone.city}`);
    row.append(remove);
    return row;
}

/** A label on the left, a time on the right; clicking it copies. */
function zoneRow(label, time, dayShift, copyText) {
    const timeCell = node('span', 'pinned-time', time);
    if (dayShift) timeCell.append(node('span', 'day-shift', dayShift));

    const main = node('button', 'pinned-main');
    main.title = 'Copy';
    main.dataset.copy = copyText;
    main.append(node('span', 'pinned-city', label), timeCell);

    const row = node('li', 'pinned-row');
    row.append(main);
    return row;
}

// ---- Live clock ----

function clockStamp() {
    const unit = state.settings.showSeconds ? 1000 : 60000;
    return Math.floor(Date.now() / unit);
}

function tickClock() {
    const showingCurrentTime = state.view && state.view.kind !== 'conversion';
    if (showingCurrentTime && clockStamp() !== lastClockStamp) render();
}

// ---- Timezone picker ----

function openPicker(target) {
    state.pickerTarget = target;
    el.pickerInput.placeholder = PICKER_PROMPTS[target];
    el.pickerInput.value = '';
    el.pickerPanel.hidden = false;
    renderPickerResults();
    el.pickerInput.focus();
}

function closePicker() {
    el.pickerPanel.hidden = true;
    state.pickerTarget = null;
}

function renderPickerResults() {
    const query = el.pickerInput.value.trim();
    const rows = query ? searchRows(query) : browseRows();

    el.pickerResults.replaceChildren(...rows);
    if (rows.length === 0) {
        el.pickerResults.append(node('div', 'picker-empty', 'Nothing matches that'));
    }
    el.pickerResults.scrollTop = 0;
    setActivePickerItem(query ? 0 : -1);
}

function canBePicked(zone) {
    return state.pickerTarget !== 'pin' || !state.pinned.includes(zone.name);
}

function browseRows() {
    const rows = [];
    const followHome = followHomeItem();
    if (followHome) rows.push(followHome);

    const recent = state.recent.map(name => Zones.get(name)).filter(canBePicked);
    if (recent.length) {
        rows.push(node('div', 'picker-group', 'Recent'), ...recent.map(zone => pickerItem(zone)));
    }
    for (const { region, zones } of Zones.byRegion()) {
        const pickable = zones.filter(canBePicked);
        if (pickable.length) {
            rows.push(node('div', 'picker-group', region), ...pickable.map(zone => pickerItem(zone)));
        }
    }
    return rows;
}

/** The first row of the picker: stop choosing a zone and follow home instead. */
function followHomeItem() {
    const target = state.pickerTarget;
    if (target === 'pin') return null;

    const zone = Zones.get(target === 'home' ? state.detectedHome : homeZoneName());
    const name = target === 'home' ? 'Detect automatically' : 'Home';
    return pickerItem(zone, { name, detail: zone.city, value: '' });
}

function searchRows(query) {
    const rows = [];
    for (const group of Zones.search(query)) {
        const zones = [group.primary, ...group.others].filter(canBePicked);
        if (zones.length === 0) continue;

        rows.push(pickerItem(zones[0]));
        if (zones.length > 1) rows.push(...foldedItems(zones.slice(1)));
    }
    return rows;
}

function foldedItems(zones) {
    const collapsedLabel = `${zones.length} more with the same time`;
    const toggle = node('div', 'picker-more', collapsedLabel);
    const list = node('div');
    list.hidden = true;
    list.append(...zones.map(zone => pickerItem(zone)));

    toggle.addEventListener('click', () => {
        list.hidden = !list.hidden;
        toggle.textContent = list.hidden ? collapsedLabel : 'Show fewer';
    });
    return [toggle, list];
}

function pickerItem(zone, { name, detail, value } = {}) {
    const label = node('span', 'picker-name', name || zone.city);
    label.append(node('span', 'detail', detail || zone.longName));

    const item = node('div', 'picker-item');
    item.setAttribute('role', 'option');
    item.dataset.zone = value ?? zone.name;
    item.append(label, node('span', 'picker-offset', zone.offsetString.replace('UTC', '')));
    return item;
}

function visiblePickerItems() {
    return [...el.pickerResults.querySelectorAll('.picker-item')].filter(item => item.offsetParent !== null);
}

function setActivePickerItem(index) {
    const items = visiblePickerItems();
    items.forEach(item => item.classList.remove('active'));
    state.activePickerItem = Math.max(-1, Math.min(index, items.length - 1));

    const active = items[state.activePickerItem];
    if (active) {
        active.classList.add('active');
        active.scrollIntoView({ block: 'nearest' });
    }
}

function handlePickerKey(event) {
    if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActivePickerItem(state.activePickerItem + 1);
    } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActivePickerItem(Math.max(0, state.activePickerItem - 1));
    } else if (event.key === 'Enter') {
        const active = visiblePickerItems()[state.activePickerItem];
        if (active) choose(active.dataset.zone || null);
    }
}

/** Apply the picked zone. null means "follow home". */
function choose(zoneName) {
    const target = state.pickerTarget;
    closePicker();

    if (target === 'from') state.fromZone = zoneName;
    if (target === 'to') state.toZone = zoneName;
    if (target === 'pin') pinZone(zoneName);
    if (target === 'home') {
        state.settings.homeTimezone = zoneName;
        saveSettings();
        renderSettings();
    }

    rememberRecent(zoneName);
    saveZones();
    render();
}

function pinZone(zoneName) {
    if (!zoneName || state.pinned.includes(zoneName)) return;
    state.pinned = [...state.pinned, zoneName].slice(0, MAX_PINNED);
    savePinned();
}

function unpinZone(zoneName) {
    state.pinned = state.pinned.filter(name => name !== zoneName);
    savePinned();
    render();
}

// ---- Actions ----

function swapZones() {
    const shownFrom = state.view.source ? state.view.source.name : sourceZoneName();
    const shownTo = targetZoneName();
    state.fromZone = shownTo;
    state.toZone = shownFrom;

    // A zone typed in the text would win over the new From zone, so take it out.
    el.input.value = Format.stripTimezone(el.input.value);
    saveZones();
    render();
}

function setInput(text) {
    el.input.value = text;
    render();
    el.input.focus();
}

function renderAfterTypingPause() {
    clearTimeout(typingTimer);
    el.clearBtn.hidden = !el.input.value;
    typingTimer = setTimeout(render, TYPING_PAUSE_MS);
}

function renderImmediately() {
    clearTimeout(typingTimer);
    render();
}

// ---- Settings ----

function applyTheme() {
    const { theme } = state.settings;
    if (theme === 'system') {
        delete document.documentElement.dataset.theme;
    } else {
        document.documentElement.dataset.theme = theme;
    }
}

function renderSettings() {
    for (const group of el.settingsPanel.querySelectorAll('.segmented')) {
        const current = String(state.settings[group.dataset.setting]);
        for (const button of group.querySelectorAll('button')) {
            button.setAttribute('aria-pressed', String(button.dataset.value === current));
        }
    }
    for (const toggle of el.settingsPanel.querySelectorAll('.switch')) {
        toggle.checked = Boolean(state.settings[toggle.dataset.setting]);
    }

    el.homeBtn.textContent = Zones.get(homeZoneName()).city;
    el.homeHint.textContent = state.settings.homeTimezone ? 'Chosen by you' : 'Detected from this computer';
}

function changeSetting(key, value) {
    state.settings[key] = value;
    saveSettings();
    if (key === 'rememberZones') saveZones();
    applyTheme();
    renderSettings();
    render();
}

function handleSettingsClick(event) {
    const option = event.target.closest('.segmented button');
    if (option) changeSetting(option.parentElement.dataset.setting, option.dataset.value);
}

function handleSettingsToggle(event) {
    if (event.target.matches('.switch')) {
        changeSetting(event.target.dataset.setting, event.target.checked);
    }
}

async function handleResetClick() {
    const alreadyAsked = el.resetBtn.dataset.confirming === 'true';
    if (!alreadyAsked) {
        el.resetBtn.dataset.confirming = 'true';
        el.resetBtn.textContent = 'Click again to reset';
        return;
    }
    await chrome.storage.local.clear();
    localStorage.removeItem('timeshift-theme');
    Object.assign(state, {
        settings: { ...DEFAULT_SETTINGS }, fromZone: null, toZone: null, pinned: [], recent: []
    });
    endResetConfirmation();
    applyTheme();
    renderSettings();
    render();
    showToast('TimeShift was reset');
}

function endResetConfirmation() {
    el.resetBtn.dataset.confirming = 'false';
    el.resetBtn.textContent = 'Reset';
}

function openSettings() {
    endResetConfirmation();
    renderSettings();
    el.settingsPanel.hidden = false;
    el.settingsClose.focus();
}

function closeSettings() {
    el.settingsPanel.hidden = true;
    el.input.focus();
}

// ---- Wiring ----

function findElements() {
    const ids = {
        input: 'dateTimeInput', clearBtn: 'clearBtn', settingsBtn: 'settingsBtn',
        sourceTime: 'sourceTime', fromBtn: 'fromBtn', swapBtn: 'swapBtn', toBtn: 'toBtn',
        resultContent: 'resultContent', note: 'noteText',
        otherTimes: 'otherTimes', otherTimesSection: 'otherTimesSection', pinnedList: 'pinnedList', addPinBtn: 'addPinBtn', toast: 'toast',
        settingsPanel: 'settingsPanel', settingsClose: 'settingsClose', versionText: 'versionText',
        homeBtn: 'homeBtn', homeHint: 'homeHint', resetBtn: 'resetBtn',
        pickerPanel: 'pickerPanel', pickerClose: 'pickerClose',
        pickerInput: 'pickerInput', pickerResults: 'pickerResults'
    };
    for (const [name, id] of Object.entries(ids)) {
        el[name] = document.getElementById(id);
    }
}

function handleEscape(event) {
    if (event.key !== 'Escape') return;
    if (!el.pickerPanel.hidden) {
        event.preventDefault();
        closePicker();
    } else if (!el.settingsPanel.hidden) {
        event.preventDefault();
        closeSettings();
    }
}

function handleResultClick(event) {
    const example = event.target.closest('[data-example]');
    const copy = event.target.closest('[data-copy]');
    if (example) setInput(example.dataset.example);
    else if (copy) copyToClipboard(copy.dataset.copy);
}

function handlePinnedClick(event) {
    const remove = event.target.closest('[data-remove]');
    const copy = event.target.closest('[data-copy]');
    if (remove) unpinZone(remove.dataset.remove);
    else if (copy) copyToClipboard(copy.dataset.copy);
}

function handlePickerClick(event) {
    const item = event.target.closest('.picker-item');
    if (item) choose(item.dataset.zone || null);
}

function listen() {
    el.input.addEventListener('input', renderAfterTypingPause);
    el.input.addEventListener('keydown', event => {
        if (event.key === 'Enter') renderImmediately();
    });
    el.clearBtn.addEventListener('click', () => setInput(''));

    el.fromBtn.addEventListener('click', () => openPicker('from'));
    el.toBtn.addEventListener('click', () => openPicker('to'));
    el.swapBtn.addEventListener('click', swapZones);

    el.resultContent.addEventListener('click', handleResultClick);
    el.addPinBtn.addEventListener('click', () => openPicker('pin'));
    el.pinnedList.addEventListener('click', handlePinnedClick);
    el.otherTimes.addEventListener('click', handlePinnedClick);

    el.settingsBtn.addEventListener('click', openSettings);
    el.settingsClose.addEventListener('click', closeSettings);
    el.settingsPanel.addEventListener('click', handleSettingsClick);
    el.settingsPanel.addEventListener('change', handleSettingsToggle);
    el.homeBtn.addEventListener('click', () => openPicker('home'));
    el.resetBtn.addEventListener('click', handleResetClick);

    el.pickerClose.addEventListener('click', closePicker);
    el.pickerInput.addEventListener('input', renderPickerResults);
    el.pickerInput.addEventListener('keydown', handlePickerKey);
    el.pickerResults.addEventListener('click', handlePickerClick);

    document.addEventListener('keydown', handleEscape);
}

async function start() {
    findElements();
    listen();
    el.versionText.textContent = `TimeShift ${chrome.runtime.getManifest().version}`;

    await loadSavedState();
    applyTheme();

    const selectedText = await takeContextMenuText();
    if (selectedText) {
        el.input.value = selectedText;
        if (state.settings.contextToHome) state.toZone = null;
    }

    render();
    el.input.focus();
    setInterval(tickClock, 1000);
}

document.addEventListener('DOMContentLoaded', start);
