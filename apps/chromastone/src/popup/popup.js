import { DEFAULTS } from '../core/defaults.js';
import { loadSettings, saveSettings } from '../core/settings.js';
import { goopFace, goopHead, gooPanel, ufo } from './art.js';
import { faviconNode, siteStack } from './favicon.js';
import { icon } from './icons.js';
import { createGoopMotion } from './motion.js';
import { GROUP_HEX, tabModel } from './tab-model.js';

const $ = (sel) => document.querySelector(sel);
const panel = $('#panel');

const state = {
  settings: null,
  plan: null,
  last: null,
  phase: 'loading', // loading | ready | applied | error
  message: '',
  expanded: new Set(),
  applied: null, // the plan that was just applied, kept so the meter still shows what happened
  view: 'main', // main | settings
  dirty: false,
  busy: false, // an apply is in flight
  checking: false, // the tabs are being read
  asked: false, // ...because you pressed Rescan
  slow: false, // ...and it is taking long enough to say so
  asleep: 0, // tabs in view that Chrome has put to sleep
};

const hero = $('#hero'); // carries the goo's state: scanning, happy, stuck
let motion; // and how it moves

/* --------------------------------------------------------------- helpers */

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') {
      e.setAttribute('value', v);
      e.value = v;
    } else if (k === 'checked' || k === 'disabled') e[k] = v;
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return e;
}

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;


const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const PATIENCE = { apply: 45000, undo: 45000 }; // ms; anything else gets 10s

/** Ask the background worker. It always settles, so a worker that never answers cannot leave the popup stuck. */
async function send(msg) {
  let timer;
  const late = new Promise((_, fail) => {
    timer = setTimeout(() => fail(new Error('Chrome didn’t answer. Try again.')), PATIENCE[msg.type] || 10000);
  });
  try {
    const res = await Promise.race([chrome.runtime.sendMessage(msg), late]);
    if (!res || res.error) throw new Error(res?.error || 'No response from the background worker');
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------- hero */

/** Nothing to do at all: no groups to make and nothing to fix. */
const allTidy = () => state.phase === 'ready' && !!state.plan && !state.plan.groups.length && !state.plan.fixes.length;

/** What the hero says, in plain words, for the current state. */
function speech(model) {
  if (state.phase === 'loading') return state.slow ? ['Sniffing…', 'Reading your tabs'] : ['', ''];
  if (state.phase === 'error') return ['Goop got stuck', ''];
  if (state.phase === 'applied') return ['Goop’d!', state.message];
  if (allTidy()) return ['All tidy', `${plural(model.total, 'tab')}, nothing to reshape`];
  const groups = state.plan.groups.filter((g) => g.enabled).length;
  if (groups) return [plural(model.counts.group, 'tab'), `into ${plural(groups, 'group')}`];
  if (model.counts.closing) return [plural(model.counts.closing, 'tab'), 'to clear away'];
  return ['Ready', 'Pick what to reshape'];
}

const segNodes = new Map(); // segment id -> element, reused so widths glide instead of jumping

function paintMeter(model) {
  const meter = $('#meter');
  const keep = new Set();
  for (const s of model.segments) {
    keep.add(s.id);
    let node = segNodes.get(s.id);
    if (!node) {
      node = h('i', { class: `seg k-${s.kind}`, 'data-seg': s.id });
      node.addEventListener('pointerenter', () => {
        highlight([node.dataset.seg]);
        hoverRow(node.dataset.seg);
      });
      node.addEventListener('pointerleave', () => {
        highlight([]);
        hoverRow(null);
      });
      segNodes.set(s.id, node);
    }
    node.style.setProperty('--c', s.color);
    node.style.flexGrow = String(s.count);
    node.classList.toggle('off', !s.on);
    node.title = `${s.label} · ${plural(s.count, 'tab')}${s.on ? '' : ' (off)'}`;
    meter.append(node); // keep DOM order = drawing order
  }
  for (const [id, node] of segNodes) {
    if (!keep.has(id)) {
      node.remove();
      segNodes.delete(id);
    }
  }
  meter.setAttribute('aria-label', model.total ? `${model.total} tabs: ${model.counts.group} to group, ${model.counts.pinned} pinned, ${model.counts.closing} to close` : 'Your tabs');
}

/** Meter segments to emphasise (the rest fade). Empty to clear. */
function highlight(ids) {
  const want = new Set(ids);
  $('#meter').classList.toggle('has-hl', want.size > 0);
  for (const [id, node] of segNodes) node.classList.toggle('hl', want.has(id));
  motion.point(segNodes.get(ids[0])?.style.getPropertyValue('--c') || null);
}

function paintHero() {
  const plan = state.plan || state.applied;
  const model = tabModel(plan);
  const onMain = state.view === 'main';
  // Results get the whole stage; a plan to review gets the compact layout so the list has room.
  $('#app').classList.toggle('stage', onMain && (state.phase === 'applied' || allTidy()));

  hero.classList.toggle('happy', state.phase === 'applied' || allTidy());
  hero.classList.toggle('stuck', state.phase === 'error');
  if (state.phase === 'error') motion.drop();

  const [big, sub] = speech(model);
  $('#say-big').textContent = big;
  $('#say-sub').textContent = sub;

  paintMeter(model);
  $('#meter').hidden = !model.total || state.phase === 'error';

  const legend = $('#legend');
  legend.replaceChildren();
  if (state.phase === 'ready' && !allTidy()) {
    const items = [
      ['closing', model.counts.closing, 'to close'],
      ['pinned', model.counts.pinned, 'pinned'],
      ['rest', model.counts.rest, 'left loose'],
    ];
    for (const [kind, n, label] of items) {
      if (!n) continue;
      const li = h('li', { 'data-seg': kind }, h('i', { class: `sw ${kind}` }), h('b', { text: n }), ` ${label}`);
      li.addEventListener('pointerenter', () => highlight([kind]));
      li.addEventListener('pointerleave', () => highlight([]));
      legend.append(li);
    }
    if (state.settings.chill && state.asleep) legend.append(h('li', { class: 'asleep' }, icon('snow'), h('b', { text: state.asleep }), ' asleep'));
  }

  $('#scope').replaceChildren(...(state.phase === 'ready' && onMain ? [scopeToggle()] : []));
  paintMade();
  paintChecking();
}

/** A hunting saucer and a turning Rescan icon while the tabs are read, without redrawing anything. */
function paintChecking() {
  const visible = state.checking && (state.asked || state.slow);
  hero.classList.toggle('scanning', visible);
  motion.hunt(visible);
  hero.classList.toggle('reading', state.phase === 'loading' && state.slow);
  $('#app').classList.toggle('checking', visible);
  panel.inert = state.checking; // the plan on screen is about to be replaced
}

/** A line at the foot of the popup that says what just happened, then leaves. */
let toastTimer;
function toast(text) {
  const note = $('#toast');
  note.textContent = text;
  note.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => note.classList.remove('on'), 2400);
}

/** After a run, the goo shows what it made: one bubble per new group, in the colour Chrome gave it. */
function paintMade() {
  const groups = state.phase === 'applied' ? state.applied.groups.filter((g) => g.enabled) : [];
  const shown = groups.slice(0, 6);
  $('#made').replaceChildren(
    ...shown.map((g, i) =>
      h('li', { style: `--c:${GROUP_HEX[g.color] || GROUP_HEX.grey};animation-delay:${180 + i * 80}ms` }, h('span', { text: g.label }), h('b', { text: g.tabIds.length })),
    ),
    ...(groups.length > shown.length ? [h('li', { class: 'more', text: `+${groups.length - shown.length} more` })] : []),
  );
}

/** Meter segment hovered -> light up its row (and bring it into view). */
function hoverRow(id) {
  for (const row of panel.querySelectorAll('.group')) row.classList.toggle('hl', id != null && row.dataset.id === id);
  if (id != null) panel.querySelector(`.group[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

/* ---------------------------------------------------------------- actions */

const SHOW_RESCAN = 650; // ms a rescan you asked for stays visible, so you can see that it happened
const SLOW = 180; // ms before a first read admits to taking a while
let scanNo = 0;

/** What a plan would do, to tell whether a rescan changed anything. */
const shapeOf = (plan) => JSON.stringify([plan.groups.map((g) => [g.planned, g.tabIds]), plan.fixes.map((f) => [f.kind, f.tabIds])]);

/** A rescan must not undo your choices: ticks and typed names carry over to the same group in the new plan. */
function keepChoices(from, to) {
  const keyOf = (g) => `${g.windowId}|${g.planned}`;
  const groups = new Map((from?.groups || []).map((g) => [keyOf(g), g]));
  const fixes = new Map((from?.fixes || []).map((f) => [`${f.kind}|${f.windowId}`, f.enabled]));
  for (const g of to.groups) {
    g.planned = g.label;
    const old = groups.get(keyOf(g));
    if (!old) continue;
    g.enabled = old.enabled;
    if (old.label !== old.planned) g.label = old.label;
  }
  for (const f of to.fixes) f.enabled = fixes.get(`${f.kind}|${f.windowId}`) ?? f.enabled;
}

/**
 * Read the tabs again. Whatever is on screen stays there until the answer arrives, so nothing blinks.
 * `asked` is a press of Rescan or Retry: it is shown, it keeps your choices and it reports back.
 */
async function scan({ asked = false } = {}) {
  const mine = ++scanNo;
  const previous = asked && state.phase === 'ready' ? state.plan : null;
  Object.assign(state, { checking: true, asked, slow: false });
  paintChecking();
  const slowTimer = setTimeout(() => {
    state.slow = true;
    if (state.phase === 'loading') render();
    else paintChecking();
  }, SLOW);

  const shown = asked ? wait(SHOW_RESCAN) : null;
  let res;
  let failure;
  try {
    res = await send({ type: 'scan', scope: state.settings.scope });
  } catch (err) {
    failure = err;
  }
  await shown;
  clearTimeout(slowTimer);
  if (mine !== scanNo) return; // a newer read is on its way
  Object.assign(state, { checking: false, asked: false, slow: false });

  if (failure) {
    state.phase = 'error';
    state.message = failure.message;
    return render();
  }
  keepChoices(previous, res.plan);
  Object.assign(state, { plan: res.plan, applied: null, last: res.last, asleep: res.asleep, phase: 'ready', message: '' });
  render();
  if (asked) {
    const tabs = Object.keys(res.plan.tabs).length;
    const changed = previous && shapeOf(previous) !== shapeOf(res.plan);
    toast(`Checked ${plural(tabs, 'tab')}${previous ? (changed ? ' · plan updated' : ' · nothing new') : ''}`);
  }
}

const rescan = () => scan({ asked: true });

/** Where the droplets start from: each group and fix the user left ticked. */
function dropSources() {
  const rows = [...panel.querySelectorAll('.group:not(.off)')].map((row) => ({ from: row.querySelector('.favs'), color: row.style.getPropertyValue('--c') }));
  const fixes = [...panel.querySelectorAll('.pill.on')].map((pill) => ({ from: pill, color: GROUP_HEX.grey }));
  return [...rows, ...fixes]
    .map(({ from, color }) => ({ rect: from.getBoundingClientRect(), color }))
    .filter(({ rect }) => rect.bottom > 0 && rect.top < window.innerHeight);
}

async function apply() {
  const plan = state.plan;
  if (!plan || state.busy) return;
  state.busy = true;
  $('#app').inert = true; // nothing else can be started while this run is in the air
  const swallow = motion.absorb(dropSources());
  motion.slosh();
  try {
    const [{ result, last }] = await Promise.all([send({ type: 'apply', plan }), swallow]);
    state.last = last;
    state.phase = 'applied';
    state.message = result.summary;
    state.applied = plan;
    state.plan = null;
  } catch (err) {
    state.phase = 'error';
    state.message = err.message;
  }
  state.busy = false;
  $('#app').inert = false;
  render();
  motion.surge(); // back up, whether it worked or not
}

async function undo() {
  try {
    const { result, last } = await send({ type: 'undo' });
    state.last = last;
    if (!result.ok) throw new Error(result.summary);
  } catch (err) {
    state.phase = 'error';
    state.message = err.message;
    render();
    return;
  }
  scan();
}

async function setSetting(patch, { rescan = false } = {}) {
  state.settings = await saveSettings(patch);
  if (rescan) await scan();
  else render();
}

/* ------------------------------------------------------------------ views */

function render() {
  const onPage = state.view !== 'main';
  $('#app').classList.toggle('in-page', onPage);
  $('#btn-settings').setAttribute('aria-pressed', String(state.view === 'settings'));
  // Whatever was hovered is about to be rebuilt, so it will never report that the pointer left.
  motion.excite(false);
  highlight([]);
  paintHero();
  panel.replaceChildren();
  if (state.view === 'settings') return panel.append(viewSettings());
  if (state.phase === 'loading') return state.slow && panel.append(h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' }));
  if (state.phase === 'error') return panel.append(viewError());
  if (state.phase === 'applied') return panel.append(viewApplied());
  panel.append(...viewPlan());
}

/** The settings button is a toggle: pressing it again goes back. Settings changes rescan on the way back. */
function go(view) {
  state.view = state.view === view ? 'main' : view;
  render();
  if (state.view === 'main' && state.dirty) {
    state.dirty = false;
    scan();
  }
}

function viewError() {
  return h(
    'div',
    { class: 'notice err' },
    icon('alert'),
    h('div', { class: 'txt' }, h('b', { text: 'Something went wrong' }), h('span', { text: state.message })),
    h('button', { class: 'link-btn', text: 'Retry', onclick: rescan }),
  );
}

function viewApplied() {
  return h(
    'div',
    { class: 'notice ok result' },
    h('div', { class: 'txt' }, h('b', { text: 'Transformed' }), h('span', { text: state.message })),
    h(
      'div',
      { class: 'result-actions' },
      state.last ? h('button', { class: 'btn link-btn', onclick: undo }, icon('undo'), 'Undo') : null,
      h('button', { class: 'btn link-btn rescan', onclick: rescan }, icon('refresh'), 'Rescan'),
    ),
  );
}

function scopeToggle() {
  const mk = (value, label, title) =>
    h('button', {
      text: label,
      title,
      'aria-label': title,
      'aria-pressed': String(state.settings.scope === value),
      onclick: () => setSetting({ scope: value }, { rescan: true }),
    });
  return h('div', { class: 'seg-toggle', role: 'group', 'aria-label': 'Scope' }, mk('current', 'Window', 'This window'), mk('all', 'All', 'All windows'));
}

/** The main button and its neighbours; rebuilt on their own when a box is ticked. */
function actionsBar() {
  const { plan } = state;
  const enabledGroups = plan.groups.filter((g) => g.enabled);
  const enabledFixes = plan.fixes.filter((f) => f.enabled);
  const tabsMoving = enabledGroups.reduce((n, g) => n + g.tabIds.length, 0);
  const closing = enabledFixes.filter((f) => f.kind === 'dedupe' || f.kind === 'blank').reduce((n, f) => n + f.tabIds.length, 0);

  const label = enabledGroups.length
    ? `Goop it · group ${plural(tabsMoving, 'tab')}`
    : closing
      ? `Goop it · close ${plural(closing, 'tab')}`
      : enabledFixes.length
        ? 'Goop it'
        : 'Nothing selected';
  return h(
    'div',
    { class: 'actions' },
    h('button', {
      id: 'apply',
      class: 'btn primary',
      text: label,
      disabled: !enabledGroups.length && !enabledFixes.length,
      onclick: apply,
      onpointerenter: () => motion.excite(true),
      onpointerleave: () => motion.excite(false),
      onfocus: () => motion.excite(true),
      onblur: () => motion.excite(false),
    }),
    h('button', { class: 'btn square rescan', title: 'Scan again', 'aria-label': 'Scan again', onclick: rescan }, icon('refresh')),
    state.last ? h('button', { class: 'btn', title: state.last.summary, onclick: undo }, icon('undo'), 'Undo') : null,
  );
}

/** Something was ticked or unticked: update what depends on it and leave the list alone. */
function choiceChanged() {
  motion.excite(false);
  panel.querySelector('.actions')?.replaceWith(actionsBar());
  paintHero();
}

function viewPlan() {
  const { plan } = state;

  if (!plan.groups.length && !plan.fixes.length) {
    return [
      h(
        'div',
        { class: 'notice ok result' },
        h('div', { class: 'txt' }, h('b', { text: 'Nothing to tidy' }), h('span', { text: 'Your tabs are already in good shape.' })),
        h('div', { class: 'result-actions' }, h('button', { class: 'btn link-btn rescan', onclick: rescan }, icon('refresh'), 'Rescan')),
      ),
    ];
  }

  return [
    h(
      'div',
      { class: 'surface' },
      plan.groups.length ? h('ul', { class: 'list', 'aria-label': 'Proposed groups' }, plan.groups.map(groupCard)) : null,
      plan.fixes.length ? viewFixes() : null,
    ),
    actionsBar(),
  ];
}

const nameWidth = (text) => `${Math.min(24, Math.max(3, text.length)) + 1}ch`;

function groupCard(g) {
  const tabs = g.tabIds.map((id) => state.plan.tabs[id]).filter(Boolean);
  const input = h('input', {
    class: 'name',
    type: 'text',
    value: g.label,
    maxlength: '24',
    'aria-label': `Name for group ${g.label}`,
    spellcheck: 'false',
    disabled: g.joinGroupId != null,
    style: `width:${nameWidth(g.label)}`,
  });
  input.addEventListener('input', () => {
    g.label = input.value.slice(0, 24) || g.label;
    input.style.width = nameWidth(input.value);
  });
  input.addEventListener('blur', () => {
    if (!input.value.trim()) input.value = g.label;
    input.style.width = nameWidth(input.value);
  });

  // The pill is what Chrome will show: the group's colour and its title. A glyph appears in the title only if you opted in.
  const pill = h(
    'div',
    { class: 'chip-name', style: `--c:${GROUP_HEX[g.color] || GROUP_HEX.grey}` },
    state.settings.emoji && g.emoji ? h('span', { class: 'emoji', text: g.emoji }) : null,
    input,
  );

  // Real site logos: one tile per distinct site, overlapped. A tab-by-tab list is one click away.
  const { shown, more } = siteStack(tabs);
  const favs = h(
    'span',
    { class: 'favs', title: shown.map((t) => t.site).filter(Boolean).join(', ') },
    shown.map((t) => h('span', { class: 'fav-tile' }, faviconNode(t, { size: 32, className: 'fav-img' }))),
    more ? h('span', { class: 'fav-more', text: `+${more}` }) : null,
  );

  const check = h('input', { class: 'check', type: 'checkbox', checked: g.enabled, 'aria-label': `Include ${g.label}` });
  const expand = h('button', { class: 'expand' });
  const card = h(
    'li',
    { class: `group${g.enabled ? '' : ' off'}`, 'data-id': g.id, style: `--c:${GROUP_HEX[g.color] || GROUP_HEX.grey}` },
    check,
    // The reason gets its own line only when it says more than the count does ("3 GitHub tabs" doesn't).
    h('div', { class: 'meta', title: g.reason }, pill, /^\d/.test(g.reason) ? null : h('div', { class: 'why', text: g.reason })),
    favs,
    h('div', { class: 'count', title: plural(g.tabIds.length, 'tab') }, String(g.tabIds.length), expand),
  );

  const showTabs = (open) => {
    expand.setAttribute('aria-expanded', String(open));
    expand.setAttribute('aria-label', open ? 'Hide tabs' : 'Show tabs');
    expand.replaceChildren(icon(open ? 'up' : 'down'));
    card.querySelector('.tabs')?.remove();
    if (open) card.append(h('ul', { class: 'tabs' }, tabs.map((t) => h('li', {}, faviconNode(t, { size: 16, className: 'fav' }), h('span', { title: t.title, text: t.title })))));
  };
  showTabs(state.expanded.has(g.id));
  expand.addEventListener('click', () => {
    const open = !state.expanded.has(g.id);
    open ? state.expanded.add(g.id) : state.expanded.delete(g.id);
    showTabs(open);
  });
  check.addEventListener('change', () => {
    g.enabled = check.checked;
    card.classList.toggle('off', !g.enabled);
    choiceChanged();
    highlight([g.id]);
  });
  // Hovering a row lights up its slice of the goo meter (and the other way round, see hoverRow).
  card.addEventListener('pointerenter', () => highlight([g.id]));
  card.addEventListener('pointerleave', () => highlight([]));
  card.addEventListener('focusin', () => highlight([g.id]));
  card.addEventListener('focusout', () => highlight([]));
  return card;
}

function viewFixes() {
  const { plan } = state;
  const sum = (fs) => fs.reduce((n, f) => n + f.tabIds.length, 0);
  const kinds = [
    ['dedupe', (fs) => `Close ${plural(sum(fs), 'duplicate tab')}`, (fs) => fs.map((f) => `${f.tabIds.length}× ${f.title}`).join('\n')],
    ['blank', (fs) => `Close ${plural(sum(fs), 'blank tab')}`, () => 'Extra new-tab pages'],
    ['name', (fs) => `Name ${plural(fs.length, 'unnamed group')}`, (fs) => fs.map((f) => `${state.settings.emoji ? f.emoji + ' ' : ''}${f.label}`).join('\n')],
    ['single', (fs) => `Ungroup ${plural(fs.length, 'single-tab group')}`, () => 'Groups that hold just one tab'],
  ];
  const pills = [];
  for (const [kind, label, detail] of kinds) {
    const fs = plan.fixes.filter((f) => f.kind === kind);
    if (!fs.length) continue;
    const on = fs.every((f) => f.enabled);
    const check = h('input', { class: 'check', type: 'checkbox', checked: on, 'aria-label': label(fs) });
    const pill = h('label', { class: `pill${on ? ' on' : ''}`, title: detail(fs) }, check, h('span', { text: label(fs) }));
    check.addEventListener('change', () => {
      fs.forEach((f) => (f.enabled = check.checked));
      pill.classList.toggle('on', check.checked);
      choiceChanged();
    });
    pills.push(pill);
  }
  return h('div', { class: 'fixes', 'aria-label': 'Fixes' }, pills);
}

/* --------------------------------------------------------------- settings */

const SHORTCUT_NAMES = { _execute_action: 'Open Chromastone', 'organize-now': 'Tidy this window now' };

let savedTimer;
function flashSaved() {
  const note = panel.querySelector('.saved');
  note?.classList.add('on');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => note?.classList.remove('on'), 1400);
}

async function store(patch, { affectsPlan = true } = {}) {
  state.settings = await saveSettings(patch);
  if (affectsPlan) state.dirty = true;
  flashSaved();
}

/** Switching Big Chill on does a first round straight away, and says what it did. */
async function chillNow(on) {
  if (!on) return;
  try {
    const { slept } = await send({ type: 'chill' });
    toast(slept ? `Big Chill · ${plural(slept, 'tab')} asleep` : 'Big Chill on · nothing idle yet');
  } catch (err) {
    toast(err.message);
  }
}

function viewSettings() {
  const s = state.settings;
  const lead = (name, title, desc) => [
    h('span', { class: 'tile' }, icon(name)),
    h('div', { class: 'txt' }, h('div', { class: 't', text: title }), h('div', { class: 'd', text: desc })),
  ];

  // Settings save at once; the plan is rebuilt when you leave this view.
  const toggle = (name, key, title, desc, opts = {}) => {
    const input = h('input', { class: 'switch', type: 'checkbox', checked: !!s[key], role: 'switch', 'aria-label': title });
    input.addEventListener('change', async () => {
      await store({ [key]: input.checked }, opts);
      opts.then?.(input.checked);
    });
    return h('label', { class: `setting ${key}` }, lead(name, title, desc), input);
  };

  const choice = (name, key, title, desc, options) => {
    const seg = h('div', { class: 'seg-toggle', role: 'group', 'aria-label': title });
    const buttons = options.map(([value, label]) => {
      const b = h('button', {
        text: label,
        'aria-pressed': String(state.settings[key] === value),
        onclick: async () => {
          await store({ [key]: value });
          options.forEach(([v], i) => buttons[i].setAttribute('aria-pressed', String(v === value)));
        },
      });
      seg.append(b);
      return b;
    });
    return h('div', { class: 'setting wide' }, lead(name, title, desc), seg);
  };

  const section = (title, cls, ...rows) => h('section', {}, h('h3', { text: title }), h('div', { class: `surface ${cls}` }, rows));

  const keys = h('div', { class: 'surface keys' });
  chrome.commands.getAll().then((commands) => {
    keys.prepend(
      ...commands
        .filter((c) => SHORTCUT_NAMES[c.name])
        .map((c) => h('div', { class: 'key' }, h('span', { text: SHORTCUT_NAMES[c.name] }), c.shortcut ? h('kbd', { text: c.shortcut }) : h('kbd', { class: 'unset', text: 'Not set' }))),
    );
  });
  keys.append(h('button', { class: 'key go', onclick: () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }) }, h('span', { text: 'Change shortcuts' }), icon('external')));

  const reset = async () => {
    await store(DEFAULTS);
    const top = panel.querySelector('.page-scroll').scrollTop;
    panel.replaceChildren(viewSettings());
    panel.querySelector('.page-scroll').scrollTop = top;
    flashSaved();
  };

  return h(
    'div',
    { class: 'settings-page' },
    h(
      'div',
      { class: 'page-head' },
      h('button', { class: 'icon-btn', 'aria-label': 'Back', title: 'Back', onclick: () => go('main') }, icon('left')),
      h('h2', { text: 'Settings' }),
      h('span', { class: 'saved', role: 'status', text: 'Saved' }),
    ),
    h(
      'div',
      { class: 'page-scroll' },
      section(
        'Automatic',
        'featured',
        toggle('bolt', 'autoTidy', 'Auto-tidy new tabs', 'Quietly files new tabs into matching groups.', { affectsPlan: false }),
        toggle('fold', 'collapseAfter', 'Collapse groups afterwards', 'Never the group you are looking at.'),
        toggle('snow', 'chill', 'Big Chill', 'Sleeps tabs unused for an hour. Pinned and playing tabs stay awake.', { then: chillNow }),
      ),
      section(
        'Grouping',
        '',
        toggle('merge', 'adoptIntoExisting', 'Join groups you already have', 'A loose tab that clearly matches moves in.'),
        toggle('shuffle', 'includeGrouped', 'Re-sort tabs already in groups', 'Off keeps your own groups as they are.'),
        choice('layers', 'minGroupSize', 'Smallest group', 'Tabs needed to make a group.', [[2, '2 tabs'], [3, '3 tabs']]),
        toggle('smile', 'emoji', 'Emoji in group names', 'Easier to spot a collapsed group.'),
      ),
      section(
        'Cleanup',
        '',
        choice('copy', 'dedupe', 'Duplicate tabs', 'The same page open more than once.', [['preview', 'Ask first'], ['always', 'Close'], ['off', 'Ignore']]),
        toggle('blank', 'closeBlanks', 'Close blank new-tab pages', 'Keeps the one you are on.'),
        toggle('tag', 'nameUnnamed', 'Name unnamed groups', 'Gives color-only groups a title.'),
        choice('moon', 'staleDays', 'Park stale tabs', 'Collapses tabs you haven’t opened for a while.', [[0, 'Off'], [3, '3 days'], [7, '7 days'], [14, '14 days']]),
      ),
      h('section', {}, h('h3', { text: 'Shortcuts' }), keys),
      h('footer', { class: 'page-foot' }, h('button', { class: 'link-btn', text: 'Reset to defaults', onclick: reset }), h('span', { text: `Chromastone ${chrome.runtime.getManifest().version}` })),
    ),
  );
}

/* ------------------------------------------------------------------- init */

const loaded = () => new Promise((done) => (document.readyState === 'complete' ? done() : addEventListener('load', done, { once: true })));

async function init() {
  // The goo is drawn before waiting on anything. It is drawn twice, small for reviewing a plan and tall for a result;
  // CSS shows the one that fits.
  const wrap = h('div', { class: 'goo-wrap' }, gooPanel('compact', 146), gooPanel('tall', 272));
  const drops = [1, 2, 3].map(() => h('i', { class: 'lift' }));
  const head = goopHead();
  const mascot = h('div', { class: 'mascot', onclick: () => motion.poke() }, head);
  const saucer = h('div', { class: 'ufo' }, ufo());
  // He sits inside the pool's layer, so they slosh as one.
  wrap.append(h('div', { class: 'sunk' }, mascot));
  $('#goo').append(wrap, ...drops, saucer);
  motion = createGoopMotion(hero);
  $('#btn-settings').append(icon('sliders'));
  // He is decoration: the tabs never wait for him.
  goopFace().then((face) => head.querySelector('#slime').append(...face), console.warn);
  motion.arrive();
  motion.wake();
  for (const sign of ['pointermove', 'keydown']) document.addEventListener(sign, motion.wake, { passive: true });

  state.settings = await loadSettings();
  $('#btn-settings').addEventListener('click', () => go('settings'));
  // Enter does the main thing, unless a control already has the keyboard.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target === document.body && !state.checking) $('#apply')?.click();
  });
  // Chrome shows the popup once the page has loaded, so nothing fetched for the list (site logos) may come before that.
  await loaded();
  await scan();
}

init();
