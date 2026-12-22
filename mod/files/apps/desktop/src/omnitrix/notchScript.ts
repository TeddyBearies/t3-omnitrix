import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  OMNITRIX_MAX_CLIP_BYTES,
  OMNITRIX_MAX_DROP_FILE_BYTES,
  OMNITRIX_MAX_DROP_FILES,
} from "@t3tools/contracts";
import {
  collectOmnitrixDrop,
  describeOmnitrixCapture,
  isOmnitrixDrop,
} from "@t3tools/shared/omnitrixDrop";
import { NOTCH_ICONS } from "./notchIcons.ts";
import { NOTCH_LOGIC_SOURCE } from "./notchLogic.ts";

/**
 * The notch overlay's page script. It runs in a sandboxed data: page and talks to the main process
 * only through `window.omnitrixOverlay` (see omnitrix-overlay-preload.ts). Pure helpers live in
 * notchLogic.ts so they can be unit tested; this file must not use backslash escapes, because it is
 * an ordinary template literal.
 */
export function buildNotchScript(input: {
  readonly isMacNotch: boolean;
  readonly notchH: number;
  readonly camW: number;
}): string {
  return `
${NOTCH_LOGIC_SOURCE}
  const ICONS = ${JSON.stringify(NOTCH_ICONS)};
  // Lucide icons (see notchIcons.ts): 24 viewBox, stroke 1.75, currentColor.
  function ico(name, size) {
    const px = size || 15;
    return '<svg class="ico" width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || "") + '</svg>';
  }
  const collectDrop = ${collectOmnitrixDrop.toString()};
  const describeCapture = ${describeOmnitrixCapture.toString()};
  const isDrop = ${isOmnitrixDrop.toString()};
  const dropLimits = [${OMNITRIX_MAX_DROP_FILES}, ${OMNITRIX_MAX_DROP_FILE_BYTES}, ${OMNITRIX_MAX_CLIP_BYTES}];


  const shell = document.getElementById("shell");
  const notchBand = document.getElementById("notchBand");
  const peekChin = document.getElementById("peekChin");
  const peekLogo = document.getElementById("peekLogo");
  const peekTitle = document.getElementById("peekTitle");
  const peekSub = document.getElementById("peekSub");
  const peekCta = document.getElementById("peekCta");
  const emblem = document.getElementById("emblem");
  const coreTop = document.getElementById("coreTop");
  const coreBot = document.getElementById("coreBot");
  const pillHeadline = document.getElementById("pillHeadline");
  const wingRight = document.getElementById("wingRight");
  const drawer = document.getElementById("drawer");
  const tabTools = document.getElementById("tabTools");
  const clipSearch = document.getElementById("clipSearch");
  const clipFilters = document.getElementById("clipFilters");
  const clipViews = document.getElementById("clipViews");
  const openScreenshotsBtn = document.getElementById("openScreenshotsBtn");
  const tabBody = document.getElementById("tabBody");
  const chatView = document.getElementById("chatView");
  const chatForm = document.getElementById("chatForm");
  const chatInput = document.getElementById("chatInput");
  const chatEnhance = document.getElementById("chatEnhance");
  const chatSend = document.getElementById("chatSend");
  const chatMessages = document.getElementById("chatMessages");
  const chatTitle = document.getElementById("chatTitle");
  const chatMeta = document.getElementById("chatMeta");
  const chatStop = document.getElementById("chatStop");
  const chatClipsBtn = document.getElementById("chatClipsBtn");
  const chatClipPicker = document.getElementById("chatClipPicker");
  const chatNotice = document.getElementById("chatNotice");
  const chatActionDock = document.getElementById("chatActionDock");
  const chatCompose = document.querySelector(".chat-compose");
  const chatResize = document.getElementById("chatResize");
  const chatFileInput = document.getElementById("chatFileInput");
  const attachView = document.getElementById("attachView");
  const attachSearch = document.getElementById("attachSearch");
  const attachList = document.getElementById("attachList");
  const attachChip = document.getElementById("attachChip");
  const filterBtn = document.getElementById("threadFilterBtn");
  const filterChips = document.getElementById("filterChips");
  const filterPopover = document.getElementById("filterPopover");
  const rowMenu = document.getElementById("rowMenu");
  const chatLogo = document.getElementById("chatLogo");
  const chatProject = document.getElementById("chatProject");
  const chatOpen = document.getElementById("chatOpen");
  const bridge = window.omnitrixOverlay;
  let chatClipPickerOpen = false;
  let renderedMessages = [];
  let questionDrafts = {};
  let approvalSubmitting = new Set();
  let lastActionDockKey = "";
  let activeChatUserInput = null;
  let activeChatApproval = null;

  const IS_MAC_NOTCH = ${input.isMacNotch ? "true" : "false"};
  const NOTCH_H = ${input.notchH};
  const CAM_W = ${input.camW};
  const PEEK_W = 456;
  const EXPANDED_W = 486;
  // The open canvas is 640x720; keep the shell and its shadow inside it so nothing gets clipped.
  const MAX_SHELL_H = 640;
  const CHAT_MIN_H = 160;
  const CHAT_CHROME_H = 168;
  const FILE_LIMIT = ${PROVIDER_SEND_TURN_MAX_ATTACHMENTS};
  const IMAGE_LIMIT = ${PROVIDER_SEND_TURN_MAX_IMAGE_BYTES};
  const MAX_ROWS = 12;
  const LOW_USAGE_PCT = 10;
  const CHAT_LOAD_TIMEOUT_MS = 6000;
  const SEND_TIMEOUT_MS = 20000;
  const USAGE_LOAD_TIMEOUT_MS = 8000;

  let mode = "compact";
  let activeTab = "threads";
  const threadTools = document.getElementById("threadTools");
  const threadSearch = document.getElementById("threadSearch");
  const allRequests = document.getElementById("allRequests");
  let projectScope = "";
  let viewScope = "overview";
  let gotDefaults = false;
  const pinnedThreads = new Set();
  const sectionNames = { waiting: "Needs you", running: "Running", results: "New results", recent: "Recent", snoozed: "Snoozed" };
  function threadKey(t) { return t.environmentId + "::" + t.id; }
  function projectKey(t) { return t.environmentId + "::" + t.projectId; }
  function threadSection(t) {
    if (t.status === "waiting") return "waiting";
    if (isSnoozed(t)) return "snoozed";
    if (t.status === "running") return "running";
    if (t.unseen) return "results";
    return "recent";
  }
  function isSnoozed(thread) {
    return thread.snoozedUntil ? Date.parse(thread.snoozedUntil) > Date.now() : Boolean(thread.snoozed);
  }
  let cfg = {};
  let chat = null; // { kind: "thread", env, id } or { kind: "new" }
  let awaitingNewFrom = null;
  const pendingReplies = new Map(); // Scoped thread → current submission
  let chatOpenedAt = 0;
  let jumpOnChatOpen = false;
  let clips = [];
  let clipboardOn = false;
  let clipQuery = "";
  let clipFilter = "all";
  // "grid" = big previews, "comfy" = small previews, "compact" = icons only. Saved in settings.
  let clipView = "comfy";
  let externalDragging = false;
  let copiedId = null;
  const selectedClips = new Set();
  // Select mode: rows show checkboxes and a click selects instead of copying.
  let clipSelecting = false;
  // The clip the arrow keys are on (an id, so it follows the clip when it moves to the top).
  let clipCursor = null;
  // While set, an Undo bar is offered for the last remove or clear.
  let clipUndo = null;
  let clipUndoTimer = null;
  let clipTargets = false;
  let dragRoute = "";
  let clipNotice = "";
  let kbIndex = 0;
  let usageLoading = false;
  let usageTimer = null;
  let lastLowUsage; // undefined until the first state, so startup doesn't peek
  let leaveTimer = null;
  let hoverTimer = null;
  let peekTimer = null;
  let interactiveTimer = null;
  let isMouseInteractive = false;
  let peekPayload = null;
  let gotState = false;
  let state = { activeCount: 0, waitingCount: 0, threads: [], projects: [], pullRequests: [], usageQuotas: [], selectedThread: null };

  function renderProjectLogoHtml(icon, projectName, sizeClass, statusPip) {
    const fallbackText = (projectName || "T3").trim().slice(0, 2).toUpperCase();
    let inner = "";
    let style = "";
    if (icon && icon.kind === "image" && icon.dataUrl) {
      inner = '<img src="' + escapeHtml(icon.dataUrl) + '" alt="" />';
    } else if (icon && icon.kind === "emoji" && icon.emoji) {
      inner = '<span>' + escapeHtml(icon.emoji) + '</span>';
    } else if (icon && icon.kind === "monogram") {
      style = ' style="background:' + escapeHtml(icon.color) + '26;border-color:' + escapeHtml(icon.color) + '66;color:' + escapeHtml(icon.color) + '"';
      inner = '<span>' + escapeHtml(icon.text || fallbackText) + '</span>';
    } else {
      inner = '<span style="color:#6EE7B7">' + escapeHtml(fallbackText) + '</span>';
    }
    const pip = statusPip ? '<span class="status-pip ' + escapeHtml(statusPip) + '"></span>' : '';
    return '<span class="proj-logo ' + (sizeClass || "") + '"' + style + '>' + inner + pip + '</span>';
  }

  // Rewriting identical markup restarts CSS animations and reloads images, which reads as flicker.
  function setHtml(el, html) {
    if (el.__html === html) return false;
    el.__html = html;
    el.innerHTML = html;
    return true;
  }

  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  function isTyping() {
    const a = document.activeElement;
    return Boolean(a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT"));
  }

  function setInteractive(next, focusable) {
    clearTimeout(interactiveTimer);
    if (next) {
      if (!isMouseInteractive || focusable) {
        isMouseInteractive = true;
        bridge.setMouseInteractive(true, Boolean(focusable));
      }
      return;
    }
    interactiveTimer = setTimeout(() => {
      if (!isMouseInteractive) return;
      isMouseInteractive = false;
      bridge.setMouseInteractive(false, false);
    }, 45);
  }

  // Measure the intrinsic width of visible children inside a wing, NOT wingRight.scrollWidth
  // (in a 1fr grid column, scrollWidth equals the entire track width and causes compact width runaway).
  function measureWingContent(el) {
    if (!el) return 0;
    let total = 0;
    let count = 0;
    for (let i = 0; i < el.children.length; i++) {
      const child = el.children[i];
      if (!child || child.hidden) continue;
      const w = child.getBoundingClientRect ? child.getBoundingClientRect().width : child.offsetWidth;
      if (w > 0) {
        total += Math.ceil(w);
        count += 1;
      }
    }
    if (count > 1) total += (count - 1) * 6;
    if (total === 0 && el.scrollWidth > 0) return Math.min(118, el.scrollWidth);
    return total;
  }

  function measureShellTarget() {
    const baseH = IS_MAC_NOTCH ? NOTCH_H : 36;
    if (mode === "compact") {
      const rawRightW = measureWingContent(wingRight);
      const rightContentW = Math.min(118, Math.max(20, rawRightW));
      // 9px camera gap + content + 9px outer edge padding; min 40px hugs the 21px left emblem tightly.
      const wingSide = Math.max(40, rightContentW + 18);
      const baseW = IS_MAC_NOTCH
        ? Math.round(CAM_W + wingSide * 2)
        : Math.max(240, Math.min(330, 168 + rightContentW));
      const shelfOpen = externalDragging && fileDropOn();
      const w = shelfOpen ? Math.max(baseW, 300) : baseW;
      const extraH = shelfOpen ? 44 : shell.classList.contains("capture-notice") ? 24 : 0;
      return { w, h: baseH + extraH };
    }
    if (mode === "peek") {
      const chinH = peekChin.scrollHeight || 48;
      return { w: PEEK_W, h: Math.min(MAX_SHELL_H, Math.max(baseH + 46, baseH + chinH)) };
    }
    const drawerH = Math.max(drawer.scrollHeight || 190, floatingNeed());
    return { w: EXPANDED_W, h: Math.min(MAX_SHELL_H, Math.max(baseH + 140, baseH + drawerH)) };
  }

  // The compact notch is a tight interactive window (so it can receive file drags); open modes use the
  // full click-through canvas. Only message the main process when that actually changes.
  let hitTimer = null;
  let hitOpenSent = false;
  let hitKey = "";
  function syncHitRegion(immediate) {
    clearTimeout(hitTimer);
    if (dragSnapshot) return;
    if (mode !== "compact") {
      const tight = mode === "expanded" && chat;
      shell.classList.toggle("chat-tight", Boolean(tight));
      const size = tight ? measureShellTarget() : null;
      const width = size ? size.w + (IS_MAC_NOTCH ? 24 : 0) : 0;
      const height = size ? size.h + shell.offsetTop : 0;
      const key = "open:" + width + ":" + height;
      if (key === hitKey) return;
      hitKey = key;
      hitOpenSent = true;
      bridge.setNotchOpen(true, width, height);
      isMouseInteractive = Boolean(tight);
      return;
    }
    shell.classList.remove("chat-tight");
    const compact = measureShellTarget();
    // The window must hold the ears (notch) or the pill's top margin, or they get clipped.
    const earsW = IS_MAC_NOTCH ? 24 : 0;
    const topMargin = shell.offsetTop || 0;
    const applyCompact = () => {
      if (mode !== "compact") return;
      const width = compact.w + earsW + 16;
      const height = compact.h + topMargin + 4;
      const key = "compact:" + width + ":" + height;
      if (key === hitKey) return;
      hitKey = key;
      hitOpenSent = false;
      bridge.setNotchOpen(false, width, height);
    };
    if (immediate) {
      applyCompact();
      return;
    }
    hitTimer = setTimeout(applyCompact, hitOpenSent ? 480 : 60);
  }

  function applyAdaptiveSize(immediate) {
    const { w, h } = measureShellTarget();
    shell.style.setProperty("--shell-w", w + "px");
    shell.style.setProperty("--shell-h", h + "px");
    syncHitRegion(immediate);
  }

  let dragEntering = false;
  function setMode(next) {
    if (dragSnapshot) return;
    if (mode === next) {
      applyAdaptiveSize();
      return;
    }
    mode = next;
    // Stagger rows in only when the drawer opens, never on live updates.
    tabBody.classList.toggle("entering", next === "expanded");
    if (next === "expanded") setTimeout(() => tabBody.classList.remove("entering"), 500);
    shell.classList.toggle("peek", mode === "peek");
    shell.classList.toggle("expanded", mode === "expanded");
    if (mode === "compact") {
      closeChat();
      peekPayload = null;
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      bridge.setMouseInteractive(false, false);
      isMouseInteractive = false;
    } else {
      syncHitRegion();
      if (!dragSnapshot) setInteractive(true, mode === "expanded" && !dragEntering);
    }
    requestAnimationFrame(applyAdaptiveSize);
  }

  function triggerSmartPeek(payload) {
    if (mode === "expanded" || dragSnapshot) return;
    peekPayload = payload && typeof payload === "object" && payload.kind ? payload : null;
    render();
    setMode("peek");
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => {
      if (mode === "peek") setMode("compact");
    }, peekPayload && peekPayload.kind === "usage" ? 4200 : 2600);
  }

  // Click-through canvas hit-testing: forward clicks everywhere outside the shell.
  window.addEventListener("pointermove", (e) => {
    if (dragSnapshot || chat) return;
    const rect = shell.getBoundingClientRect();
    const pad = 8;
    const inside =
      e.clientX >= rect.left - pad &&
      e.clientX <= rect.right + pad &&
      e.clientY >= rect.top - pad &&
      e.clientY <= rect.bottom + pad;
    if (inside) setInteractive(true, false);
    else if (!isDrafting()) setInteractive(false, false);
  });

  // Height follows the content as rows, tabs or messages change.
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => {
      if (mode !== "compact") applyAdaptiveSize();
    });
    ro.observe(drawer);
    ro.observe(peekChin);
  }

  function notchThreads() {
    if (Array.isArray(state.notchThreads)) return state.notchThreads;
    return Array.isArray(state.threads) ? state.threads : [];
  }
  function visibleThreads() {
    const query = threadSearch.value.trim().toLowerCase();
    const rows = notchThreads().filter((t) => {
      const section = threadSection(t);
      if (viewScope !== "overview" && viewScope !== section) return false;
      if (viewScope === "overview" && section === "snoozed") return false;
      if (projectScope && projectKey(t) !== projectScope) return false;
      return !query || (t.title + " " + t.projectName).toLowerCase().includes(query);
    }).sort((a, b) => Number(pinnedThreads.has(threadKey(b))) - Number(pinnedThreads.has(threadKey(a))));
    if (viewScope !== "overview" || query || projectScope) return groupThreadRows(rows, MAX_ROWS);
    let remaining = MAX_ROWS;
    const sections = ["waiting", ...(cfg.notchOverviewRunning === false ? [] : ["running"]),
      ...(cfg.notchOverviewResults === false ? [] : ["results"]), ...(cfg.notchOverviewRecent === false ? [] : ["recent"])];
    return sections.flatMap((section) => {
      const quota = section === "recent" ? Math.min(5, remaining) : remaining;
      const grouped = groupThreadRows(rows.filter((t) => threadSection(t) === section), quota);
      remaining -= grouped.length;
      return grouped;
    });
  }
  function clearThreadFilters(showAllRequests) {
    projectScope = "";
    viewScope = showAllRequests === true ? "waiting" : "overview";
    threadSearch.value = "";
    kbIndex = 0;
    closeFilterPopover();
    renderThreadsTab();
  }
  threadSearch.addEventListener("input", () => { kbIndex = 0; renderThreadsTab(); });
  allRequests.addEventListener("click", () => clearThreadFilters(true));

  // ---------- Filters (one button, chips only while a filter is on) ----------
  const statusOptions = [["overview", "All"], ["waiting", "Needs you"], ["running", "Running"], ["results", "New results"], ["recent", "Recent"], ["snoozed", "Snoozed"]];
  let filterOpen = false;
  function projectChoices() {
    const choices = new Map(notchThreads().map((t) => [projectKey(t), t.projectName || "No project"]));
    if (projectScope && !choices.has(projectScope)) choices.set(projectScope, "Selected project");
    return choices;
  }
  function renderFilterChips() {
    const chips = [];
    if (viewScope !== "overview") {
      chips.push('<span class="chip" data-chip="view"><span>' + escapeHtml(sectionNames[viewScope] || viewScope) + '</span><button type="button" data-clear-chip="view" aria-label="Remove filter ' + escapeHtml(sectionNames[viewScope] || viewScope) + '">' + ico("x", 11) + '</button></span>');
    }
    if (projectScope) {
      const name = projectChoices().get(projectScope) || "Project";
      chips.push('<span class="chip" data-chip="project"><span>' + escapeHtml(name) + '</span><button type="button" data-clear-chip="project" aria-label="Remove filter ' + escapeHtml(name) + '">' + ico("x", 11) + '</button></span>');
    }
    setHtml(filterChips, chips.join(""));
    filterBtn.classList.toggle("active", chips.length > 0);
    return chips.length;
  }
  function renderFilterPopover() {
    if (!filterOpen) return;
    const view = statusOptions.map((o) =>
      '<button type="button" class="pop-opt' + (viewScope === o[0] ? " on" : "") + '" role="menuitemradio" aria-checked="' + (viewScope === o[0]) + '" data-filter-view="' + o[0] + '"><span>' + o[1] + '</span>' + (viewScope === o[0] ? ico("check", 13) : "") + '</button>').join("");
    const projects = ['<button type="button" class="pop-opt' + (!projectScope ? " on" : "") + '" role="menuitemradio" aria-checked="' + (!projectScope) + '" data-filter-project=""><span>All projects</span>' + (!projectScope ? ico("check", 13) : "") + '</button>']
      .concat(Array.from(projectChoices(), ([key, name]) =>
        '<button type="button" class="pop-opt' + (projectScope === key ? " on" : "") + '" role="menuitemradio" aria-checked="' + (projectScope === key) + '" data-filter-project="' + escapeHtml(key) + '"><span>' + escapeHtml(name) + '</span>' + (projectScope === key ? ico("check", 13) : "") + '</button>')).join("");
    setHtml(filterPopover, '<div class="pop-sec">Status</div>' + view + '<div class="pop-sec">Project</div>' + projects);
  }
  function openFilterPopover() {
    filterOpen = true;
    closeRowMenu();
    renderFilterPopover();
    filterPopover.hidden = false;
    filterBtn.setAttribute("aria-expanded", "true");
    positionFloating(filterPopover, filterBtn, "below");
    applyAdaptiveSize();
    const first = filterPopover.querySelector(".pop-opt.on") || filterPopover.querySelector(".pop-opt");
    if (first) first.focus();
  }
  function closeFilterPopover(restoreFocus) {
    if (!filterOpen) return false;
    filterOpen = false;
    filterPopover.hidden = true;
    filterBtn.setAttribute("aria-expanded", "false");
    if (restoreFocus) filterBtn.focus();
    applyAdaptiveSize();
    return true;
  }
  filterBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (filterOpen) closeFilterPopover(true);
    else openFilterPopover();
  });
  filterPopover.addEventListener("click", (e) => {
    e.stopPropagation();
    const opt = e.target && e.target.closest ? e.target.closest(".pop-opt") : null;
    if (!opt) return;
    if (opt.hasAttribute("data-filter-view")) viewScope = opt.getAttribute("data-filter-view");
    else projectScope = opt.getAttribute("data-filter-project") || "";
    kbIndex = 0;
    renderFilterPopover();
    renderThreadsTab();
  });
  filterPopover.addEventListener("keydown", (e) => menuKeys(e, filterPopover, ".pop-opt", () => closeFilterPopover(true)));
  filterChips.addEventListener("click", (e) => {
    const btn = e.target && e.target.closest ? e.target.closest("[data-clear-chip]") : null;
    if (!btn) return;
    const chip = btn.closest(".chip");
    const which = btn.getAttribute("data-clear-chip");
    const apply = () => {
      if (which === "view") viewScope = "overview";
      else projectScope = "";
      kbIndex = 0;
      renderFilterPopover();
      renderThreadsTab();
    };
    if (chip) chip.classList.add("leaving");
    setTimeout(apply, chip ? 140 : 0);
  });
  function activeFilterCount() {
    return (viewScope !== "overview" ? 1 : 0) + (projectScope ? 1 : 0);
  }

  // ---------- Floating surfaces (filter popover, row menu): positioned in the drawer, outside the scrolling list ----------
  function positionFloating(el, anchor, prefer) {
    if (!anchor || !el) return;
    const d = drawer.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const w = el.offsetWidth || 190;
    const h = el.offsetHeight || 120;
    const left = Math.max(8, Math.min(d.width - w - 8, a.right - d.left - w));
    let top = a.bottom - d.top + 6;
    let flipped = false;
    if (prefer === "below" && top + h > d.height - 6) {
      const up = a.top - d.top - h - 6;
      if (up >= 6) { top = up; flipped = true; }
      else top = Math.max(6, d.height - h - 6);
    } else if (prefer !== "below") {
      top = Math.max(6, Math.min(top, d.height - h - 6));
    }
    el.style.left = left + "px";
    el.style.top = top + "px";
    el.classList.toggle("flipped", flipped);
  }
  function floatingNeed() {
    const need = [filterPopover, rowMenu].filter((el) => !el.hidden).map((el) => el.offsetTop + el.offsetHeight + 8);
    return need.length ? Math.max.apply(null, need) : 0;
  }
  // Arrow keys / Home / End / Tab move through a menu's items; Esc closes it.
  function menuKeys(e, root, selector, close) {
    const items = Array.from(root.querySelectorAll(selector));
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length) items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1) + items.length) % items.length].focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      if (items.length) items[e.key === "Home" ? 0 : items.length - 1].focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      close();
    }
  }

  // ---------- Row menu (4A) ----------
  let menuFor = null; // { env, id }
  function rowAnchor() {
    if (!menuFor) return null;
    return Array.from(tabBody.querySelectorAll('[data-act="row-menu"]')).find((el) => el.getAttribute("data-env") === menuFor.env && el.getAttribute("data-id") === menuFor.id) || null;
  }
  function fillRowMenu(t) {
    const ids = ' data-env="' + escapeHtml(t.environmentId) + '" data-id="' + escapeHtml(t.id) + '"';
    const pinned = pinnedThreads.has(threadKey(t));
    const snoozed = isSnoozed(t);
    setHtml(rowMenu,
      '<button type="button" role="menuitem" data-act="pin-thread"' + ids + '>' + ico(pinned ? "pin-off" : "pin", 14) + '<span>' + (pinned ? "Unpin" : "Pin to notch") + '</span><kbd>P</kbd></button>'
      + '<button type="button" role="menuitem" data-act="snooze-thread" data-minutes="' + (snoozed ? "0" : "30") + '"' + ids + '>' + ico(snoozed ? "alarm-clock-off" : "clock", 14) + '<span>' + (snoozed ? "Unsnooze" : "Snooze 30 min") + '</span><kbd>S</kbd></button>'
      + (t.unseen ? '<button type="button" role="menuitem" data-act="mark-seen"' + ids + '>' + ico("eye", 14) + '<span>Mark as seen</span></button>' : "")
      + '<div class="menu-sep" role="separator"></div>'
      + '<button type="button" role="menuitem" data-act="settle"' + ids + '>' + ico("check-check", 14) + '<span>Settle</span><kbd>E</kbd></button>');
  }
  function openRowMenu(env, id, anchor) {
    const t = notchThreads().find((x) => x.environmentId === env && x.id === id);
    if (!t) return;
    closeFilterPopover();
    if (menuFor) { const prev = rowAnchor(); if (prev) prev.setAttribute("aria-expanded", "false"); }
    menuFor = { env, id };
    fillRowMenu(t);
    rowMenu.hidden = false;
    anchor.setAttribute("aria-expanded", "true");
    positionFloating(rowMenu, anchor, "below");
    applyAdaptiveSize();
    const first = rowMenu.querySelector('[role="menuitem"]');
    if (first) first.focus();
  }
  function closeRowMenu(restoreFocus) {
    if (!menuFor) return false;
    const anchor = rowAnchor();
    menuFor = null;
    rowMenu.hidden = true;
    if (anchor) {
      anchor.setAttribute("aria-expanded", "false");
      if (restoreFocus) anchor.focus();
    }
    applyAdaptiveSize();
    return true;
  }
  // Live updates refill the menu (labels follow the thread) but never close it; it only closes when the thread is gone.
  function refreshRowMenu() {
    if (!menuFor) return;
    const t = notchThreads().find((x) => x.environmentId === menuFor.env && x.id === menuFor.id);
    if (!t) { closeRowMenu(); return; }
    fillRowMenu(t);
    const anchor = rowAnchor();
    if (anchor) { anchor.setAttribute("aria-expanded", "true"); positionFloating(rowMenu, anchor, "below"); }
  }
  rowMenu.addEventListener("keydown", (e) => menuKeys(e, rowMenu, '[role="menuitem"]', () => closeRowMenu(true)));
  rowMenu.addEventListener("click", (e) => {
    e.stopPropagation();
    const el = e.target && e.target.closest ? e.target.closest("[data-act]") : null;
    if (!el) return;
    runThreadAction(el.getAttribute("data-act"), el.getAttribute("data-env"), el.getAttribute("data-id"), el);
    closeRowMenu();
  });
  function runThreadAction(act, env, id, el) {
    if (act === "pin-thread") {
      const key = env + "::" + id;
      const pinned = !pinnedThreads.delete(key);
      if (pinned) pinnedThreads.add(key);
      bridge.dispatchAction({ type: "pin-notch-thread", key, pinned });
      renderThreadsTab();
    } else if (act === "snooze-thread") {
      bridge.dispatchAction({ type: "snooze-thread", environmentId: env, threadId: id, minutes: Number(el && el.dataset ? el.dataset.minutes : 30) });
    } else if (act === "mark-seen") {
      bridge.dispatchAction({ type: "mark-thread-seen", environmentId: env, threadId: id });
    } else if (act === "settle") {
      bridge.dispatchAction({ type: "settle-thread", environmentId: env, threadId: id });
    }
  }
  document.addEventListener("pointerdown", (e) => {
    const t = e.target;
    if (menuFor && !rowMenu.contains(t) && !(t.closest && t.closest('[data-act="row-menu"]'))) closeRowMenu();
    if (filterOpen && !filterPopover.contains(t) && !(t.closest && t.closest("#threadFilterBtn"))) closeFilterPopover();
    if (chatClipPickerOpen && !chatClipPicker.contains(t) && !(t.closest && t.closest("#chatClipsBtn"))) {
      chatClipPickerOpen = false;
      renderChat();
    }
  });

  function waitingThreads() {
    return notchThreads().filter((t) => t.status === "waiting");
  }
  function threadStatusText(t) {
    let base = "Idle";
    if (t.statusLine) base = t.statusLine;
    else if (t.currentActivity) base = t.currentActivity;
    else if (t.status === "waiting") base = t.pendingRequestSummary || "Waiting on you";
    else if (t.status === "running") base = "Working…";
    else if (t.status === "error") base = "Failed";
    if (typeof t.changedFileCount === "number" && t.changedFileCount > 0) {
      return base + " · " + t.changedFileCount + (t.changedFileCount === 1 ? " file" : " files");
    }
    return base;
  }

  // ---------- Tabs ----------
  function allowedTabs() {
    return enabledTabs(clipTargets ? { ...cfg, notchShowClips: true } : cfg);
  }
  let tabSwitchTimer = null;
  function setTab(id) {
    const tabs = allowedTabs();
    const prevTab = activeTab;
    activeTab = tabs.indexOf(id) !== -1 ? id : "threads";
    if (activeTab === "usage") requestUsage();
    closeChat();
    closeAttach(true);
    closeRowMenu();
    closeFilterPopover();
    tabBody.setAttribute("data-drop", activeTab === "clips" ? "clips" : "");
    if (activeTab !== prevTab && mode === "expanded") {
      clearTimeout(tabSwitchTimer);
      tabBody.classList.remove("tab-switching");
      void tabBody.offsetWidth;
      tabBody.classList.add("tab-switching");
      tabSwitchTimer = setTimeout(() => tabBody.classList.remove("tab-switching"), 250);
    }
    render();
  }
  function renderTabs() {
    const tabs = allowedTabs();
    if (tabs.indexOf(activeTab) === -1) activeTab = "threads";
    const threadsCount = notchThreads().length;
    const prsCount = (state.pullRequests || []).length;
    document.querySelectorAll(".tab[data-tab]").forEach((btn) => {
      const id = btn.getAttribute("data-tab");
      const shown = tabs.indexOf(id) !== -1;
      btn.style.display = shown ? "" : "none";
      btn.classList.toggle("active", id === activeTab);
      btn.setAttribute("aria-selected", id === activeTab ? "true" : "false");
      const badge = btn.querySelector(".tab-count");
      if (badge) {
        if (id === "threads") setText(badge, threadsCount > 0 ? String(threadsCount) : "");
        if (id === "prs") setText(badge, prsCount > 0 ? String(prsCount) : "");
      }
    });
    // A single tab needs no tab strip.
    const strip = document.querySelector(".tabs");
    if (strip) strip.style.display = tabs.length > 1 ? "" : "none";
    tabTools.classList.toggle("shown", activeTab === "clips" && clips.length > 0 && dragRoute !== "clips");
    threadTools.hidden = activeTab !== "threads" || Boolean(chat);
    tabBody.setAttribute("data-drop", activeTab === "clips" ? "clips" : "");
  }

  // ---------- Threads ----------
  function threadRowHtml(t, idx) {
    const ids = ' data-env="' + escapeHtml(t.environmentId) + '" data-id="' + escapeHtml(t.id) + '"';
    const canApprove = t.status === "waiting" && t.pendingRequestKind === "approval" && t.pendingRequestId;
    const asks = t.status === "waiting" && t.pendingRequestKind === "user_input";
    const needsYou = canApprove || asks || (t.status === "waiting" && !t.pendingRequestId);
    let right = "";
    if (canApprove) {
      right = '<button type="button" class="pill-allow" title="Approve (A)" data-act="approve" data-req="' + escapeHtml(t.pendingRequestId) + '"' + ids + '>Allow</button>'
        + '<button type="button" class="pill-deny" title="Decline" aria-label="Decline" data-act="deny" data-req="' + escapeHtml(t.pendingRequestId) + '"' + ids + '>' + ico("x", 13) + '</button>';
    } else if (needsYou) {
      right = '<button type="button" class="pill-allow" title="Answer here" data-act="open-chat"' + ids + '>' + (asks ? "Answer" : "Review") + '</button>';
    } else {
      right = '<span class="row-time">' + escapeHtml(relTime(t.statusSince || t.updatedAt)) + '</span>';
    }
    const menuOpen = menuFor && menuFor.env === t.environmentId && menuFor.id === t.id;
    const icons = (t.status === "running"
        ? '<button type="button" class="icon-btn danger" title="Stop" aria-label="Stop" data-act="stop"' + ids + '>' + ico("square", 11) + '</button>' : "")
      + (needsYou ? "" : '<button type="button" class="icon-btn" title="Open in T3" aria-label="Open in T3" data-act="focus"' + ids + '>' + ico("arrow-up-right", 14) + '</button>')
      + '<button type="button" class="icon-btn' + (menuOpen ? " on" : "") + '" title="More" aria-label="Thread actions" aria-haspopup="menu" aria-expanded="' + (menuOpen ? "true" : "false") + '" data-act="row-menu"' + ids + '>' + ico("ellipsis", 15) + '</button>';
    const sameName = String(t.projectName || "").trim().toLowerCase() === String(t.title || "").trim().toLowerCase();
    const project = t.projectName && !sameName ? " · " + escapeHtml(t.projectName) : "";
    return '<div class="thread-card ' + (idx === kbIndex ? "kb-active" : "") + (t.unseen ? " unseen" : "") + (menuOpen ? " menu-open" : "") + '" data-idx="' + idx + '">'
      + '<div class="thread-row" tabindex="-1" data-act="open-chat" data-drop="thread"' + ids + '>'
      + renderProjectLogoHtml(t.projectIcon, t.projectName, "row", null)
      + '<div class="thread-meta">'
      + '<div class="thread-name">' + (t.unseen ? '<span class="unseen-dot" title="New since you last looked"></span>' : '') + escapeHtml(t.title || "Untitled thread") + '</div>'
      + '<div class="thread-sub ' + escapeHtml(t.status) + '">' + (t.providerLogo ? '<img class="provider-logo" src="' + escapeHtml(t.providerLogo) + '" alt="" />' : '') + escapeHtml(threadStatusText(t)) + project + '</div>'
      + '</div>'
      + '<div class="row-right">' + right + '<div class="hover-icons">' + icons + '</div><span class="row-dot ' + escapeHtml(t.status) + '" aria-hidden="true"></span></div>'
      + '</div>'
      + '<div class="drop-cue">' + ico("file-up", 13) + 'Drop to attach</div></div>';
  }
  function renderThreadsTab() {
    if (!gotState) {
      setHtml(tabBody, '<div class="empty"><span class="spinner"></span>Connecting to T3…</div>');
      return;
    }
    const chipCount = renderFilterChips();
    renderFilterPopover();
    const threads = visibleThreads();
    const filtered = Boolean(projectScope || threadSearch.value || viewScope !== "overview");
    const shownWaiting = threads.filter((t) => t.status === "waiting").length;
    allRequests.hidden = !filtered || viewScope === "waiting" && !projectScope && !threadSearch.value ||
      waitingThreads().length <= shownWaiting;
    // Always in the list (hidden until a file is dragged) so the rows don't swap out under the pointer.
    const newChatRow = '<div class="thread-card new-chat-card"><div class="thread-row" tabindex="-1" data-act="new-chat" data-drop="thread"><span class="proj-logo row new-logo">' + ico("plus", 14) + '</span><div class="thread-meta"><div class="thread-name">New chat</div><div class="thread-sub">Choose a project after you drop</div></div><div class="row-right"></div></div><div class="drop-cue">' + ico("file-up", 13) + 'Drop to attach</div></div>';
    if (threads.length === 0) {
      setHtml(tabBody, newChatRow + (filtered
        ? '<div class="empty">No threads match.<br/><button type="button" data-act="clear-filters">Clear filters</button></div>'
        : '<div class="empty">Nothing needs you right now.<br/><button type="button" data-act="new-chat">Start a thread</button></div>'));
      return;
    }
    if (kbIndex >= threads.length) kbIndex = threads.length - 1;
    let html = newChatRow;
    let lastSection = null;
    threads.forEach((t, idx) => {
      const section = threadSection(t);
      if (viewScope === "overview" && !threadSearch.value && !projectScope && section !== lastSection) {
        html += '<div class="thread-section-label">' + sectionNames[section] + '</div>';
        lastSection = section;
      }
      html += threadRowHtml(t, idx);
    });
    const hidden = filtered ? 0 : (Number(state.notchHiddenCount) || 0) + Math.max(0, notchThreads().filter((t) => !isSnoozed(t)).length - threads.length);
    if (hidden > 0) html += '<button type="button" class="more-row" data-act="more">' + hidden + ' more in T3' + ico("arrow-up-right", 12) + '</button>';
    setHtml(tabBody, html);
    refreshRowMenu();
  }

  // ---------- PRs ----------
  function renderPrsTab() {
    const prs = Array.isArray(state.pullRequests) ? state.pullRequests : [];
    if (prs.length === 0) {
      setHtml(tabBody, '<div class="empty">No pull requests linked to recent threads.<br/><button type="button" data-act="open-prs">Open Pull Requests</button></div>');
      return;
    }
    setHtml(tabBody, prs.slice(0, 10).map((pr) =>
      '<div class="thread-card"><div class="thread-row" data-act="open-prs">'
      + '<span class="proj-logo sm pr-logo">PR</span>'
      + '<div class="thread-meta">'
      + '<div class="thread-name">#' + escapeHtml(pr.number) + ' ' + escapeHtml(pr.title) + '</div>'
      + '<div class="thread-sub">' + escapeHtml(pr.repository) + (pr.checksState && pr.checksState !== "none" ? ' · CI ' + escapeHtml(pr.checksState) : '') + '</div>'
      + '</div></div></div>'
    ).join(""));
  }

  // ---------- Usage ----------
  function requestUsage(manual) {
    bridge.dispatchAction({ type: "refresh-usage", manual: manual === true });
    if ((state.usageQuotas || []).length > 0) return;
    usageLoading = true;
    clearTimeout(usageTimer);
    usageTimer = setTimeout(() => {
      usageLoading = false;
      if (activeTab === "usage") render();
    }, USAGE_LOAD_TIMEOUT_MS);
  }
  function clockTime(iso) {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  function renderUsageTab() {
    const groups = groupUsage(state.usageQuotas);
    const reserves = state.usageReserves || [];
    const hasBlocked = reserves.some((reserve) => reserve.status === "blocked");
    const hasBroken = reserves.some((reserve) => reserve.status === "orphaned" || reserve.status === "accountChanged");
    const activeLimits = hasBlocked || hasBroken
      ? '<button type="button" class="more-row usage-alert' + (hasBroken && !hasBlocked ? ' stale' : '') + '" data-act="manage-usage">'
        + (hasBlocked ? "Usage limit paused — manage" : "Stale usage limit — clean up") + ico("chevron-right", 12) + '</button>'
      : "";
    if (groups.length === 0) {
      setHtml(tabBody, activeLimits + (usageLoading
        ? '<div class="empty"><span class="spinner"></span>Checking usage…</div>'
        : '<div class="empty">No usage reported yet.<br/><span class="empty-sub">Providers report limits after their first run.</span><br/>'
          + '<button type="button" data-act="refresh-usage">Refresh</button> <button type="button" data-act="open-usage">Open Usage</button></div>'));
      return;
    }
    const html = groups.map((g) =>
      '<div class="usage-card ' + escapeHtml(g.health) + '">'
      + '<div class="usage-head">'
      + (g.logo ? '<img class="usage-logo" src="' + escapeHtml(g.logo) + '" alt="" />' : '<span class="usage-logo blank"></span>')
      + '<span class="usage-name">' + escapeHtml(g.provider) + '</span>'
      + '<span class="usage-pill ' + escapeHtml(g.health) + '">' + (g.lowest == null ? "No data" : g.lowest + '% left') + '</span>'
      + '</div>'
      + g.windows.map((w) => {
          const reset = resetsIn(w.resetsAt);
          const floorPill = w.reserveCount
            ? '<button type="button" class="quota-floor-tag' + (w.reserveStatus === "blocked" ? " blocked" : "") + '" data-act="manage-usage" title="Manage usage limit">'
              + (w.reservePercent != null
                ? (w.reserveStatus === "blocked" ? ("Paused ≤ " + w.reservePercent + "%") : ("≤ " + w.reservePercent + "%"))
                : (w.reserveCount + " limits")) + '</button>'
            : "";
          return '<div class="quota-row">'
            + '<div class="quota-head"><span class="quota-label">' + escapeHtml(w.label) + floorPill + '</span><span>' + (w.pct == null ? "Not reported" : w.pct + '% left') + (reset ? ' · ' + reset : '') + '</span></div>'
            + '<div class="quota-bar"><div class="quota-fill ' + escapeHtml(w.health) + '" style="width:' + (w.pct == null ? 0 : w.pct) + '%"></div>'
            + (w.reservePercent != null ? '<span class="quota-reserve" style="left:' + w.reservePercent + '%"></span>' : '') + '</div>'
            + '</div>';
        }).join("")
      + '</div>'
    ).join("") + '<div class="usage-foot"><button type="button" class="more-row" data-act="refresh-usage"' + (state.usageRefreshing ? ' disabled' : '') + '>'
      + (state.usageRefreshing ? '<span class="spinner"></span>Refreshing…' : 'Refresh')
      + (state.usageRefreshedAt && !state.usageRefreshing ? ' · Updated ' + escapeHtml(clockTime(state.usageRefreshedAt)) : '')
      + '</button><button type="button" class="more-row" data-act="open-usage">Open Usage in T3' + ico("arrow-up-right", 12) + '</button></div>';
    setHtml(tabBody, activeLimits + html);
  }

  // ---------- Clips ----------
  function clipIcon(c, size) {
    return ico(c.kind === "image" ? "image" : c.kind === "link" ? "link" : c.kind === "file" ? "file" : "file-text", size || 14);
  }
  function clipThumb(c) {
    return c.thumb ? '<img src="' + escapeHtml(c.thumb) + '" alt="" />' : '<span class="clip-ico">' + clipIcon(c, 14) + '</span>';
  }
  // The big preview in a grid tile: the image, the start of the text, or a large file icon.
  function clipTileMedia(c) {
    if (c.thumb) return '<span class="clip-tile-media"><img src="' + escapeHtml(c.thumb) + '" alt="" /></span>';
    if (c.kind === "text" || c.kind === "link") {
      return '<span class="clip-tile-media text"><span>' + escapeHtml(String(c.text || c.preview || "").slice(0, 320)) + '</span></span>';
    }
    return '<span class="clip-tile-media">' + clipIcon(c, 26) + '</span>';
  }
  // Grid footers name the clip; text tiles already show their words above, so just say what it is.
  function clipTileLabel(c) {
    if (c.kind === "link") {
      try { return new URL(c.text).hostname.replace(/^www[.]/, ""); } catch { return "Link"; }
    }
    if (c.kind === "text") return "Text";
    return c.name || c.preview;
  }
  function syncClipViewButtons() {
    if (!clipViews) return;
    clipViews.querySelectorAll("[data-clip-view]").forEach((el) => {
      el.setAttribute("aria-checked", String(el.dataset.clipView === clipView));
    });
  }
  const CLIP_LIMIT = 20;
  const CLIP_RETENTION = "Clips are saved on this Mac and stay after you quit or update. Passwords from password managers are never kept. Screenshots are also saved in your Screenshots folder.";
  // Chips only for kinds you have, each with its count. One kind alone needs no chips at all.
  function syncClipFilters() {
    if (!clipFilters) return;
    let shown = 0;
    clipFilters.querySelectorAll("[data-clip-filter]").forEach((el) => {
      const f = el.dataset.clipFilter || "all";
      const count = f === "all" ? clips.length : filterClips(clips, "", f).length;
      const visible = f === "all" || count > 0 || f === clipFilter;
      el.hidden = !visible;
      if (visible && f !== "all") shown += 1;
      let badge = el.querySelector(".clip-filter-count");
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "clip-filter-count";
        el.appendChild(badge);
      }
      setText(badge, f === "all" || count === 0 ? "" : String(count));
    });
    clipFilters.hidden = shown < 2 && clipFilter === "all";
  }
  // "· 14 lines" for longer text, so a one-line preview does not hide how much is there.
  function clipLines(c) {
    if (c.kind !== "text" || typeof c.text !== "string") return 0;
    const lines = c.text.trim().split("\\n").length;
    return lines > 1 ? lines : 0;
  }
  function visibleClips() {
    return filterClips(clips, clipQuery, clipFilter);
  }
  // macOS can stop Omnitrix reading the folder screenshots go to (it forgets the permission
  // after updates). Say so, with the two ways out, instead of screenshots silently not arriving.
  let screenshotAccess = { blocked: false, folder: "", toClipboard: false };
  function screenshotAlert() {
    if (!screenshotAccess.blocked) {
      // Clipboard-only screenshots never become files, so they need clipboard collection.
      if (!screenshotAccess.toClipboard || clipboardOn) return "";
      return '<div class="clip-alert" role="status"><span class="clip-alert-ico">' + ico("image", 14) + '</span>'
        + '<span class="clip-alert-text"><b>Your screenshots go to the clipboard</b>Collect copied items so they show up here.</span>'
        + '<span class="clip-alert-actions"><button type="button" data-act="clip-on">Collect copied items</button></span></div>';
    }
    return '<div class="clip-alert" role="status"><span class="clip-alert-ico">' + ico("image", 14) + '</span>'
      + '<span class="clip-alert-text"><b>New screenshots can’t reach Clips</b>macOS isn’t letting Omnitrix read your ' + escapeHtml(screenshotAccess.folder || "screenshots") + ' folder.</span>'
      + '<span class="clip-alert-actions"><button type="button" data-act="screenshot-allow">Allow access…</button>'
      + '<button type="button" data-act="screenshot-redirect" title="New screenshots are saved in Omnitrix’s Screenshots folder instead. Change it back with ⌘⇧5 › Options.">Save them to Omnitrix</button></span></div>';
  }
  function clipUndoBar() {
    return clipUndo
      ? '<div class="clip-undo" role="status"><span>' + escapeHtml(clipUndo) + '</span><button type="button" data-act="undo-clips">Undo</button></div>'
      : "";
  }
  function renderClipsTab() {
    tabBody.setAttribute("data-drop", "clips");
    if (dragRoute === "clips") {
      setHtml(tabBody, '<div class="clips-drop"><span class="clips-drop-ico">' + ico("clipboard", 20) + '</span><b>Drop to save to Clips</b><span>Hover “Threads” to send to a chat instead</span></div>');
      return;
    }
    syncClipFilters();
    const notice = clipNotice ? '<div class="thread-section-label" role="status">' + escapeHtml(clipNotice) + '</div>' : "";
    if (clips.length === 0) {
      clipSelecting = false;
      setHtml(tabBody, notice + screenshotAlert() + clipUndoBar() + '<div class="empty">Drop a file, link, or selected text onto the notch or watch to save it.'
        + (clipboardOn ? '' : '<br/><button type="button" data-act="clip-on">Also collect copied items</button>')
        + '<span class="empty-note">' + escapeHtml(CLIP_RETENTION) + '</span></div>');
      return;
    }
    const list = visibleClips();
    if (list.length === 0) {
      const emptyMsg = clipQuery
        ? 'No clips match “' + escapeHtml(clipQuery) + '”.'
        : clipFilter === "screenshots"
          ? 'No screenshots captured yet. Take a screenshot or drop one in your Screenshots folder.<br/><button type="button" data-act="open-screenshots-folder">Open Screenshots folder</button>'
          : 'No clips in this filter.';
      setHtml(tabBody, notice + screenshotAlert() + clipUndoBar() + '<div class="empty">' + emptyMsg + '</div>');
      return;
    }
    if (clipCursor && !list.some((c) => c.id === clipCursor)) clipCursor = null;
    const grid = clipView === "grid";
    const selecting = clipSelecting || selectedClips.size > 0;
    const rows = list.map((c, i) => {
      const id = escapeHtml(c.id);
      const label = escapeHtml(c.name || c.preview);
      const lines = !grid && clipView !== "compact" ? clipLines(c) : 0;
      const hint = selecting ? "Click to select" : c.kind === "file" ? "⌘-click to select" : "Click to copy · ⌘-click to select";
      return '<div class="clip-row' + (grid ? " clip-tile" : "") + (c.pinned ? " pinned" : "") + (copiedId === c.id ? " copied" : "")
        + (clipCursor === c.id ? " kb-active" : "") + (selectedClips.has(c.id) ? " selected" : "")
        + '" title="' + hint + (i < 9 && !selecting ? " (⌘" + (i + 1) + ")" : "") + '" data-clip="' + id + '">'
        + '<input type="checkbox" aria-label="Select ' + label + '" data-select-clip="' + id + '" ' + (selectedClips.has(c.id) ? "checked" : "") + ' />'
        + (grid ? clipTileMedia(c) : clipView === "compact" ? '<span class="clip-ico">' + clipIcon(c, 13) + '</span>' : clipThumb(c))
        + (grid ? '<span class="clip-tile-foot">' : '')
        + '<span class="clip-text">' + escapeHtml(grid ? clipTileLabel(c) : c.preview) + '</span>'
        + (lines ? '<span class="clip-meta">' + lines + ' lines</span>' : '')
        + (c.source === "screenshot" ? '<span class="clip-tag">Shot</span>' : '')
        + '<span class="row-time">' + (copiedId === c.id ? "Copied" : escapeHtml(relTime(c.copiedAt))) + '</span>'
        + (grid ? '</span>' : '')
        + '<span class="clip-actions">'
        + '<button type="button" class="icon-btn" title="Attach to… (⌘↩)" aria-label="Attach clip" data-act="send-clip" data-clip="' + id + '">' + ico("corner-down-left", 13) + '</button>'
        + '<button type="button" class="icon-btn pin-btn' + (c.pinned ? " on" : "") + '" title="' + (c.pinned ? "Unpin (P)" : "Pin: keep on top, never cleared (P)") + '" aria-label="' + (c.pinned ? "Unpin" : "Pin") + '" data-act="pin-clip" data-clip="' + id + '">' + ico(c.pinned ? "pin-off" : "pin", 13) + '</button>'
        + '<button type="button" class="icon-btn" title="Remove (⌫)" aria-label="Remove clip" data-act="remove-clip" data-clip="' + id + '">' + ico("x", 13) + '</button>'
        + '</span>'
        + '</div>';
    }).join("");
    const nearFull = clips.length >= CLIP_LIMIT - 2;
    const foot = selecting
      ? '<div class="clip-foot selecting" role="toolbar" aria-label="Selected clips">'
        + '<span class="clip-count">' + (selectedClips.size ? selectedClips.size + " selected" : "Click clips to select") + '</span>'
        + '<button type="button" class="clip-foot-primary" data-act="attach-selected"' + (selectedClips.size ? "" : " disabled") + '>Attach…</button>'
        + '<button type="button" data-act="select-done">Done</button></div>'
      : '<div class="clip-foot">'
        + '<button type="button" data-act="select-clips">Select</button>'
        + '<span class="clip-count' + (nearFull ? " near-full" : "") + '" title="' + escapeHtml(CLIP_RETENTION + " Older clips make room for new ones after " + CLIP_LIMIT + ".") + '">'
        + clips.length + ' / ' + CLIP_LIMIT + '</span>'
        + '<button type="button" data-act="clear-clips">' + (clips.some((c) => c.pinned) ? "Clear unpinned" : "Clear history") + '</button></div>';
    setHtml(tabBody, notice + screenshotAlert() + clipUndoBar()
      + '<div class="clip-list view-' + clipView + (selecting ? " selecting" : "") + '">' + rows + '</div>' + foot);
    const active = clipCursor ? tabBody.querySelector(".clip-row.kb-active") : null;
    if (active && active.scrollIntoView) active.scrollIntoView({ block: "nearest" });
  }

  // ---------- Attach picker (1A): replaces the whole drawer body while you choose a chat ----------
  let attachOpen = false;
  let attachIds = [];
  let attachIndex = 0;
  function attachMatches() {
    const q = attachSearch.value.trim().toLowerCase();
    const threads = notchThreads().filter((t) => !isSnoozed(t));
    if (q) {
      return { current: null, recent: threads.filter((t) => (t.title + " " + t.projectName).toLowerCase().includes(q)).slice(0, 24), searching: true };
    }
    const sel = state.selectedThread;
    const current = sel ? threads.find((t) => t.environmentId === sel.environmentId && t.id === sel.threadId) || null : null;
    return { current, recent: threads.filter((t) => t !== current).slice(0, 8), searching: false };
  }
  function attachRow(t, idx) {
    const sameName = String(t.projectName || "").trim().toLowerCase() === String(t.title || "").trim().toLowerCase();
    return '<div class="it' + (idx === attachIndex ? " sel" : "") + '" role="option" id="attach-opt-' + idx + '" aria-selected="' + (idx === attachIndex) + '" data-act="attach-to" data-env="' + escapeHtml(t.environmentId) + '" data-id="' + escapeHtml(t.id) + '" data-idx="' + idx + '">'
      + renderProjectLogoHtml(t.projectIcon, t.projectName, "row", null)
      + '<span class="tx"><b>' + escapeHtml(t.title || "Untitled thread") + '</b><span>' + escapeHtml((t.projectName && !sameName ? t.projectName + " · " : "") + relTime(t.statusSince || t.updatedAt)) + '</span></span>'
      + '<span class="row-dot ' + escapeHtml(t.status) + '" aria-hidden="true"></span>'
      + (idx === attachIndex ? '<kbd class="enter-key">' + ico("corner-down-left", 11) + '</kbd>' : '')
      + '</div>';
  }
  function attachOrder() {
    const m = attachMatches();
    return (m.current ? [m.current] : []).concat(m.recent);
  }
  function renderAttachList() {
    const m = attachMatches();
    const order = (m.current ? [m.current] : []).concat(m.recent);
    if (attachIndex >= order.length) attachIndex = Math.max(0, order.length - 1);
    let html = "";
    let idx = 0;
    if (m.current) html += '<div class="sec">Current chat</div>' + attachRow(m.current, idx++);
    if (m.recent.length) {
      html += '<div class="sec">' + (m.searching ? "Threads" : "Recent") + '</div>';
      m.recent.forEach((t) => { html += attachRow(t, idx++); });
    }
    if (!order.length) html = '<div class="empty small">No threads match.</div>';
    setHtml(attachList, html);
    attachSearch.setAttribute("aria-activedescendant", order.length ? "attach-opt-" + attachIndex : "");
    const active = attachList.querySelector(".sel");
    if (active && active.scrollIntoView) active.scrollIntoView({ block: "nearest" });
  }
  function attachChipHtml() {
    const picked = attachIds.map((id) => clips.find((c) => c.id === id)).filter(Boolean);
    if (picked.length === 0) return "";
    if (picked.length > 1) return '<span class="clip-ico">' + ico("paperclip", 12) + '</span>' + picked.length + ' items';
    const c = picked[0];
    return (c.thumb ? '<img src="' + escapeHtml(c.thumb) + '" alt="" />' : '<span class="clip-ico">' + clipIcon(c, 12) + '</span>') + '<span class="attach-chip-name">' + escapeHtml(c.name || c.preview) + '</span>';
  }
  function openAttach(ids) {
    attachIds = ids.filter((id) => clips.some((c) => c.id === id));
    if (!attachIds.length) return;
    closeRowMenu();
    closeFilterPopover();
    attachOpen = true;
    attachIndex = 0;
    attachSearch.value = "";
    setHtml(attachChip, attachChipHtml());
    drawer.classList.add("attaching");
    attachView.hidden = false;
    renderAttachList();
    bridge.setMouseInteractive(true, true);
    isMouseInteractive = true;
    applyAdaptiveSize();
    setTimeout(() => attachSearch.focus(), 40);
  }
  function closeAttach(silent) {
    if (!attachOpen) return false;
    attachOpen = false;
    attachView.hidden = true;
    drawer.classList.remove("attaching");
    clipTargets = false;
    if (!silent) { render(); applyAdaptiveSize(); }
    return true;
  }
  function attachTo(env, id) {
    const ids = attachIds.slice();
    closeAttach(true);
    selectedClips.clear();
    clipSelecting = false;
    if (env && id) openChat(env, id);
    else openChat();
    addChatClips(chatKey(chat), ids);
  }
  attachSearch.addEventListener("input", () => { attachIndex = 0; renderAttachList(); });
  attachSearch.addEventListener("keydown", (e) => {
    const order = attachOrder();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (order.length) attachIndex = (attachIndex + (e.key === "ArrowDown" ? 1 : order.length - 1)) % order.length;
      renderAttachList();
    } else if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      const t = order[attachIndex];
      if (t) attachTo(t.environmentId, t.id);
    }
  });
  attachList.addEventListener("click", (e) => {
    const row = e.target && e.target.closest ? e.target.closest("[data-act='attach-to']") : null;
    if (row) attachTo(row.getAttribute("data-env"), row.getAttribute("data-id"));
  });
  attachList.addEventListener("pointermove", (e) => {
    const row = e.target && e.target.closest ? e.target.closest("[data-idx]") : null;
    if (!row || Number(row.getAttribute("data-idx")) === attachIndex) return;
    attachIndex = Number(row.getAttribute("data-idx"));
    attachList.querySelectorAll(".it").forEach((el) => {
      const on = Number(el.getAttribute("data-idx")) === attachIndex;
      el.classList.toggle("sel", on);
      el.setAttribute("aria-selected", on ? "true" : "false");
    });
  });
  document.getElementById("attachBack").addEventListener("click", () => closeAttach());
  document.getElementById("attachNew").addEventListener("click", () => attachTo("", ""));
  tabBody.addEventListener("input", (e) => {
    const id = e.target.dataset.selectClip;
    if (!id) return;
    if (e.target.checked) selectedClips.add(id);
    else selectedClips.delete(id);
    renderClipsTab();
    Array.from(tabBody.querySelectorAll("[data-select-clip]")).find((el) => el.dataset.selectClip === id)?.focus();
  });

  function clipsShown() {
    return activeTab === "clips" && !chat && !attachOpen;
  }
  function toggleClipSelection(id) {
    if (selectedClips.has(id)) selectedClips.delete(id);
    else selectedClips.add(id);
    renderClipsTab();
  }
  function endClipSelecting() {
    clipSelecting = false;
    selectedClips.clear();
    renderClipsTab();
  }
  // Removing and clearing can be undone for a few seconds.
  function offerClipUndo(text) {
    clearTimeout(clipUndoTimer);
    clipUndo = text;
    clipUndoTimer = setTimeout(() => {
      clipUndo = null;
      if (clipsShown()) renderClipsTab();
    }, 5000);
  }
  function removeClip(clipId) {
    if (clipCursor === clipId) {
      const list = visibleClips();
      const at = list.findIndex((c) => c.id === clipId);
      const next = list[at + 1] || list[at - 1];
      clipCursor = next ? next.id : null;
    }
    void bridge.updateClip("remove", clipId).then((ok) => {
      if (ok) offerClipUndo("Clip removed");
      if (clipsShown()) renderClipsTab();
    }, () => {
      clipNotice = "Couldn’t remove clip";
      renderClipsTab();
    });
  }
  function undoClipRemoval() {
    clearTimeout(clipUndoTimer);
    clipUndo = null;
    void bridge.updateClip("restore", "").then((ok) => {
      if (!ok) clipNotice = "Those clips are gone now";
      if (clipsShown()) renderClipsTab();
    }, () => undefined);
    renderClipsTab();
  }

  // Copies a clip back to the clipboard and shows "Copied" on its row for a moment.
  let copiedTimer = null;
  function copyClip(clipId) {
    const done = (ok) => {
      clearTimeout(copiedTimer);
      if (ok) {
        copiedId = clipId;
        clipNotice = "";
        copiedTimer = setTimeout(() => {
          copiedId = null;
          if (activeTab === "clips" && !chat && !attachOpen) renderClipsTab();
        }, 1400);
      } else {
        clipNotice = "Couldn’t copy clip";
      }
      if (activeTab === "clips" && !chat && !attachOpen) renderClipsTab();
    };
    void bridge.updateClip("copy", clipId).then(done, () => done(false));
  }

  // One delegated listener for everything inside the tab body, so re-rendering never loses handlers.
  tabBody.addEventListener("click", (e) => {
    const el = e.target && e.target.closest ? e.target.closest("[data-act]") : null;
    if (!el) {
      // A plain click on a clip row copies it, like any clipboard manager. ⌘- or shift-click selects.
      const row = e.target && e.target.closest ? e.target.closest(".clip-row[data-clip]") : null;
      if (!row || (e.target.closest && e.target.closest("input"))) return;
      const clip = clips.find((c) => c.id === row.getAttribute("data-clip"));
      if (!clip) return;
      clipCursor = clip.id;
      if (e.metaKey || e.shiftKey || clipSelecting || selectedClips.size > 0) return toggleClipSelection(clip.id);
      if (clip.kind !== "file") copyClip(clip.id);
      else renderClipsTab();
      return;
    }
    e.stopPropagation();
    const act = el.getAttribute("data-act");
    const env = el.getAttribute("data-env");
    const id = el.getAttribute("data-id");
    const clipId = el.getAttribute("data-clip");
    if (act === "clear-filters") return clearThreadFilters(false);
    if (act === "row-menu") {
      if (menuFor && menuFor.env === env && menuFor.id === id) closeRowMenu();
      else openRowMenu(env, id, el);
      return;
    }
    closeRowMenu();
    if (act === "open-chat" && env && id) return openChat(env, id);
    if (act === "new-chat") return openChat();
    if (act === "approve" || act === "deny") {
      el.disabled = true;
      return bridge.dispatchAction({ type: "approve-request", environmentId: env, threadId: id, requestId: el.getAttribute("data-req"), decision: act === "approve" ? "accept" : "decline" });
    }
    if (act === "stop") return bridge.dispatchAction({ type: "stop-thread", environmentId: env, threadId: id });
    if (act === "settle") return runThreadAction("settle", env, id, el);
    if (act === "focus") {
      bridge.dispatchAction({ type: "focus-thread", environmentId: env, threadId: id });
      return setMode("compact");
    }
    if (act === "more") {
      const top = notchThreads()[0];
      if (top) bridge.dispatchAction({ type: "focus-thread", environmentId: top.environmentId, threadId: top.id });
      else bridge.dispatchAction({ type: "deep-link", route: "new" });
      return setMode("compact");
    }
    if (act === "open-prs") {
      bridge.dispatchAction({ type: "open-pull-requests" });
      return setMode("compact");
    }
    if (act === "refresh-usage") {
      requestUsage(true);
      return render();
    }
    if (act === "open-usage" || act === "manage-usage") {
      bridge.dispatchAction(act === "manage-usage" ? { type: "open-usage", manage: true } : { type: "open-usage" });
      return setMode("compact");
    }
    if (act === "clip-on") {
      clipboardOn = true;
      bridge.dispatchAction({ type: "set-clipboard", surface: "notch", enabled: true });
      return render();
    }
    if (act === "remove-clip" && clipId) return removeClip(clipId);
    if (act === "undo-clips") return undoClipRemoval();
    if (act === "screenshot-allow" || act === "screenshot-redirect") {
      return bridge.dispatchAction({ type: "fix-screenshot-access", fix: act === "screenshot-allow" ? "allow" : "redirect" });
    }
    if (act === "select-clips") {
      clipSelecting = true;
      return renderClipsTab();
    }
    if (act === "select-done") return endClipSelecting();
    if (act === "pin-clip" && clipId) {
      const clip = clips.find((c) => c.id === clipId);
      return bridge.dispatchAction({ type: "pin-clip", id: clipId, pinned: !(clip && clip.pinned) });
    }
    if (act === "send-clip" || act === "attach-selected") {
      if (clipId) { selectedClips.clear(); selectedClips.add(clipId); }
      if (!selectedClips.size) return;
      return openAttach(Array.from(selectedClips));
    }
    if (act === "open-screenshots-folder") {
      return bridge.dispatchAction({ type: "open-screenshots-folder" });
    }
    if (act === "clear-clips") {
      const cleared = clips.filter((c) => !c.pinned).length;
      bridge.dispatchAction({ type: "clear-clips" });
      if (cleared) offerClipUndo(cleared === 1 ? "1 clip cleared" : cleared + " clips cleared");
      return;
    }
    if (act === "open-t3") {
      bridge.dispatchAction({ type: "deep-link", route: "new" });
      return setMode("compact");
    }
  });

  clipSearch.addEventListener("input", () => {
    clipQuery = clipSearch.value;
    clipCursor = null;
    renderClipsTab();
  });
  // From search: ↓ moves into the list, Return copies the top match.
  clipSearch.addEventListener("keydown", (e) => {
    const list = visibleClips();
    if (e.key === "ArrowDown" && list.length) {
      e.preventDefault();
      clipCursor = list[0].id;
      clipSearch.blur();
      renderClipsTab();
    } else if (e.key === "Enter" && !e.isComposing && list.length && list[0].kind !== "file") {
      e.preventDefault();
      clipCursor = list[0].id;
      copyClip(list[0].id);
    }
  });
  if (clipFilters) {
    clipFilters.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-clip-filter]");
      if (!btn) return;
      clipFilter = btn.dataset.clipFilter || "all";
      clipFilters.querySelectorAll("[data-clip-filter]").forEach((el) => {
        const active = el === btn;
        el.classList.toggle("active", active);
        el.setAttribute("aria-pressed", String(active));
      });
      renderClipsTab();
      applyAdaptiveSize();
    });
  }
  if (clipViews) {
    clipViews.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-clip-view]");
      if (!btn || btn.dataset.clipView === clipView) return;
      clipView = btn.dataset.clipView;
      syncClipViewButtons();
      bridge.dispatchAction({ type: "set-notch-clip-view", view: clipView });
      renderClipsTab();
      applyAdaptiveSize();
    });
    clipViews.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const order = ["grid", "comfy", "compact"];
      const next = order[(order.indexOf(clipView) + (e.key === "ArrowRight" ? 1 : 2)) % 3];
      clipViews.querySelector('[data-clip-view="' + next + '"]')?.click();
      clipViews.querySelector('[data-clip-view="' + next + '"]')?.focus();
    });
  }
  if (openScreenshotsBtn) {
    openScreenshotsBtn.addEventListener("click", () => {
      bridge.dispatchAction({ type: "open-screenshots-folder" });
    });
  }

  // ---------- Chat ----------
  function isDrafting() {
    return Boolean(chat && (
      chatInput.value.trim() || document.activeElement === chatInput ||
      selectedChatClips().length || handingOffDrafts.has(chatKey(chat)) || sendAttempts.has(chatKey(chat))
    ));
  }

  const chatDrafts = new Map();
  const chatClipIds = new Map();
  const handingOffDrafts = new Set();
  const sendAttempts = new Map(); // chat key -> { replyId, text, ids, state: "sending" | "failed" }
  const enhanceRuns = new Map(); // chat key -> { original, runId }
  const enhanceUndo = new Map(); // chat key -> { original, enhanced, model }
  let enhanceRunSeq = 0;
  const chatAttachments = document.getElementById("chatAttachments");
  const chatLatest = document.getElementById("chatLatest");
  let threadsReturn = null;
  let newDraftProject = "";
  let followedReplyId = "";
  let forceBottom = false;
  let chatNoticeText = "";
  let chatNoticeTimer = null;
  let renderedChips = new Set();
  function chatKey(target) { return target.kind === "thread" ? target.env + "::" + target.id : "new"; }
  function newReplyId() {
    return "notch-" + Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  // The reading area's height is the user's: drag the separator or use the arrow keys; it is remembered.
  let chatHeight = 372;
  let resizeDrag = null;
  let saveHeightTimer = null;
  function maxChatHeight() {
    return Math.max(CHAT_MIN_H, Math.min(560, MAX_SHELL_H - (IS_MAC_NOTCH ? NOTCH_H : 36) - CHAT_CHROME_H));
  }
  function applyChatHeight(height) {
    chatHeight = Math.max(CHAT_MIN_H, Math.min(maxChatHeight(), Math.round(Number(height) || 372)));
    chatView.style.setProperty("--chat-h", chatHeight + "px");
    chatResize.setAttribute("aria-valuemin", String(CHAT_MIN_H));
    chatResize.setAttribute("aria-valuemax", String(maxChatHeight()));
    chatResize.setAttribute("aria-valuenow", String(chatHeight));
    chatResize.setAttribute("aria-valuetext", chatHeight + " pixels tall");
  }
  function saveChatHeight(now) {
    clearTimeout(saveHeightTimer);
    const send = () => bridge.dispatchAction({ type: "set-notch-chat-height", height: chatHeight });
    if (now) send();
    else saveHeightTimer = setTimeout(send, 250);
  }
  chatResize.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    resizeDrag = { y: e.clientY, h: chatHeight };
    if (chatResize.setPointerCapture && e.pointerId != null) {
      try { chatResize.setPointerCapture(e.pointerId); } catch (error) { /* not capturable */ }
    }
    chatView.classList.add("resizing");
    shell.classList.add("resizing");
  });
  chatResize.addEventListener("pointermove", (e) => {
    if (!resizeDrag) return;
    applyChatHeight(resizeDrag.h + (e.clientY - resizeDrag.y));
    applyAdaptiveSize();
  });
  function endResize() {
    if (!resizeDrag) return;
    resizeDrag = null;
    chatView.classList.remove("resizing");
    shell.classList.remove("resizing");
    saveChatHeight(true);
  }
  chatResize.addEventListener("pointerup", endResize);
  chatResize.addEventListener("pointercancel", endResize);
  chatResize.addEventListener("lostpointercapture", endResize);
  chatResize.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 64 : 16;
    let next = null;
    if (e.key === "ArrowDown") next = chatHeight + step;
    else if (e.key === "ArrowUp") next = chatHeight - step;
    else if (e.key === "Home") next = CHAT_MIN_H;
    else if (e.key === "End") next = maxChatHeight();
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    applyChatHeight(next);
    applyAdaptiveSize();
    saveChatHeight(false);
  });
  applyChatHeight(chatHeight);

  function openChat(env, id) {
    if (chat) saveChatDraft();
    else {
      threadsReturn = { scroll: tabBody.scrollTop, index: kbIndex, element: document.activeElement };
    }
    closeAttach(true);
    closeRowMenu();
    closeFilterPopover();
    chat = env && id ? { kind: "thread", env, id } : { kind: "new" };
    chatOpenedAt = Date.now();
    jumpOnChatOpen = true;
    followedReplyId = "";
    forceBottom = false;
    chatNoticeText = "";
    chatClipPickerOpen = false;
    chatInput.value = chatDrafts.get(chatKey(chat)) || "";
    chatLatest.hidden = true;
    chatMessages.scrollTop = 0;
    autoGrow();
    if (chat.kind === "thread") bridge.dispatchAction({ type: "select-thread", environmentId: env, threadId: id });
    drawer.classList.add("chatting");
    setMode("expanded");
    // Focus needs a focusable window; ask for it, then focus once it's granted.
    bridge.setMouseInteractive(true, true);
    isMouseInteractive = true;
    renderChat();
    setTimeout(() => {
      if (chatCompose && chatCompose.hidden && chatActionDock) {
        const firstChoice = chatActionDock.querySelector("button.act-opt, input[data-q-custom]");
        if (firstChoice && firstChoice.focus) {
          firstChoice.focus();
          return;
        }
      }
      chatInput.focus();
    }, 40);
  }

  function closeChat() {
    saveChatDraft();
    chat = null;
    chatClipPickerOpen = false;
    awaitingNewFrom = null;
    activeChatUserInput = null;
    activeChatApproval = null;
    lastActionDockKey = "";
    if (chatActionDock) {
      chatActionDock.hidden = true;
      chatActionDock.classList.remove("is-approval");
      setHtml(chatActionDock, "");
    }
    if (chatCompose) chatCompose.hidden = false;
    chatInput.value = "";
    autoGrow();
    chatInput.blur();
    drawer.classList.remove("chatting");
  }

  function openCurrentChat() {
    const sel = state.selectedThread;
    const top = notchThreads()[0];
    if (sel) openChat(sel.environmentId, sel.threadId);
    else if (top) openChat(top.environmentId, top.id);
    else openChat();
  }

  function saveChatDraft() {
    if (!chat) return;
    const key = chatKey(chat);
    if (chatInput.value.trim()) chatDrafts.set(key, chatInput.value);
    else chatDrafts.delete(key);
  }
  function backToList() {
    closeChat();
    render();
    if (!threadsReturn) return;
    tabBody.scrollTop = threadsReturn.scroll;
    kbIndex = threadsReturn.index;
    if (threadsReturn.element?.isConnected) threadsReturn.element.focus();
    else tabBody.querySelector('[data-idx="' + kbIndex + '"] .thread-row')?.focus();
    threadsReturn = null;
  }
  function addChatClips(key, ids) {
    chatClipIds.set(key, Array.from(new Set([...(chatClipIds.get(key) || []), ...ids])));
    if (chat && chatKey(chat) === key) renderChat();
  }
  function selectedChatClips() {
    return chat ? (chatClipIds.get(chatKey(chat)) || []).filter((id) => clips.some((clip) => clip.id === id)) : [];
  }
  function clipProblem(clip) {
    if (clip && clip.kind === "image" && typeof clip.size === "number" && clip.size > IMAGE_LIMIT) return "Over 10 MB";
    return "";
  }
  chatAttachments.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove]");
    const id = btn && btn.dataset.remove;
    if (!id || !chat) return;
    const attempt = sendAttempts.get(chatKey(chat));
    if (attempt && attempt.state === "sending") return;
    const target = chat;
    const chip = btn.closest(".chip");
    const remove = () => {
      if (chat !== target) return;
      chatClipIds.set(chatKey(chat), selectedChatClips().filter((clipId) => clipId !== id));
      renderChat();
    };
    if (chip) chip.classList.add("leaving");
    setTimeout(remove, chip ? 140 : 0);
  });
  chatLatest.addEventListener("click", () => {
    chatMessages.scrollTop = chatMessages.scrollHeight;
    chatLatest.hidden = true;
  });
  chatMessages.addEventListener("scroll", () => {
    if (chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight < 40) chatLatest.hidden = true;
  });
  async function handoffChat() {
    if (!chat) return;
    const target = chat;
    const key = chatKey(target);
    const parts = String(chatProject.value || "").split("::");
    if (handingOffDrafts.has(key) || (target.kind === "new" && !parts[1])) return;
    handingOffDrafts.add(key);
    updateSendState();
    try {
      const forwarded = await bridge.attachClips({
        type: "attach-clips", ids: selectedChatClips(), draftText: chatInput.value.trim(),
        targetEnvironmentId: target.kind === "thread" ? target.env : parts[0] || "",
        targetThreadId: target.kind === "thread" ? target.id : "",
        ...(target.kind === "new" && parts[1] ? { targetProjectId: parts[1] } : {}),
      });
      if (forwarded && chat === target) {
        chatInput.value = "";
        chatClipIds.delete(chatKey(target));
        setMode("compact");
      } else if (!forwarded) notify("Couldn’t open the draft · Clips kept");
    } catch { notify("Couldn’t open the draft"); }
    finally {
      handingOffDrafts.delete(key);
      if (chat) updateSendState();
    }
  }

  function autoGrow() {
    chatInput.style.height = "auto";
    chatInput.style.height = Math.min(96, chatInput.scrollHeight || 30) + "px";
  }

  function updateSendState() {
    const withClips = selectedChatClips().length > 0;
    const empty = !chatInput.value.trim() && !withClips;
    const key = chat ? chatKey(chat) : "";
    const opening = chat && handingOffDrafts.has(key);
    const attempt = chat && sendAttempts.get(key);
    const sending = Boolean(attempt && attempt.state === "sending");
    const label = sending ? "Sending" : opening ? "Opening" : "Send";
    chatSend.setAttribute("aria-label", label);
    chatSend.title = sending ? "Sending…" : "Send (Enter)";
    chatSend.classList.toggle("busy", sending);
    chatInput.readOnly = sending;
    const noProject = chat && chat.kind === "new" && !chatProject.value;
    const waitingForReply = chat && pendingReplies.has(key);
    const enhancingNow = Boolean(chat && enhanceRuns.has(key));
    chatSend.disabled = Boolean(opening || sending || empty || noProject || waitingForReply || awaitingNewFrom !== null);
    if (chatEnhance) {
      const canEnhanceNow = Boolean(
        chat &&
        bridge.enhancePrompt &&
        !opening &&
        !sending &&
        !enhancingNow &&
        chatInput.value.trim().length > 0 &&
        chatInput.value.length <= 32000,
      );
      chatEnhance.disabled = !canEnhanceNow;
      chatEnhance.classList.toggle("busy", enhancingNow);
      chatEnhance.title = enhancingNow ? "Enhancing prompt…" : "Enhance prompt (⌘⇧E)";
    }
  }

  async function enhanceQuickChatDraft() {
    if (!chat || !bridge.enhancePrompt) return;
    const key = chatKey(chat);
    if (enhanceRuns.has(key)) return;
    const original = chatInput.value;
    if (!original.trim() || original.length > 32000) return;
    let envId = "";
    let projectId = "";
    let threadTitle = "";
    if (chat.kind === "thread") {
      envId = chat.env;
      const found = (state.threads || []).find((t) => t.environmentId === chat.env && t.id === chat.id);
      if (found) {
        projectId = found.projectId || "";
        threadTitle = found.title || "";
      }
    } else {
      const parts = String(chatProject.value || "").split("::");
      envId = parts[0] || (state.projects && state.projects[0] ? state.projects[0].environmentId : "");
      projectId = parts[1] || "";
    }
    if (!envId) return;

    const runId = ++enhanceRunSeq;
    enhanceRuns.set(key, { original, runId });
    chatDrafts.set(key, original);
    updateSendState();
    renderChatNotice();

    try {
      const res = await bridge.enhancePrompt({
        type: "enhance-prompt",
        environmentId: envId,
        prompt: original,
        ...(projectId ? { projectId } : {}),
        ...(threadTitle ? { threadTitle } : {}),
      });
      const activeRun = enhanceRuns.get(key);
      if (!activeRun || activeRun.runId !== runId) return;
      enhanceRuns.delete(key);
      if (!res || !res.ok || !res.text) {
        if (chat && chatKey(chat) === key) {
          setChatNotice((res && res.error) || "Could not enhance prompt.");
        }
        return;
      }
      // Keep running in the background if the user switched away: persist straight to chatDrafts!
      const isViewing = Boolean(chat && chatKey(chat) === key);
      const liveText = isViewing ? chatInput.value : (chatDrafts.get(key) || "");
      if (liveText === original) {
        chatDrafts.set(key, res.text);
        enhanceUndo.set(key, { original, enhanced: res.text, model: res.model || "" });
        if (isViewing) {
          chatInput.value = res.text;
          autoGrow();
        }
      }
    } catch {
      const activeRun = enhanceRuns.get(key);
      if (activeRun && activeRun.runId === runId) {
        enhanceRuns.delete(key);
        if (chat && chatKey(chat) === key) setChatNotice("Could not enhance prompt.");
      }
    } finally {
      if (chat) {
        updateSendState();
        renderChatNotice();
      }
    }
  }

  // One status line above the composer: sending, "Not sent · Retry", or a short message.
  function setChatNotice(text) {
    chatNoticeText = text || "";
    clearTimeout(chatNoticeTimer);
    if (text) chatNoticeTimer = setTimeout(() => { chatNoticeText = ""; if (chat) renderChatNotice(); }, 4200);
    if (chat) renderChatNotice();
  }
  function renderChatNotice() {
    const key = chat ? chatKey(chat) : "";
    const attempt = chat && sendAttempts.get(key);
    const enhancingNow = chat && enhanceRuns.has(key);
    const undoInfo = chat && enhanceUndo.get(key);
    let html = "";
    let tone = "";
    if (attempt && attempt.state === "sending") {
      html = '<span class="spinner"></span><span>Sending…</span>';
    } else if (attempt && attempt.state === "failed") {
      tone = "error";
      html = ico("circle-alert", 13) + '<span>Not sent</span><span aria-hidden="true">·</span><button type="button" data-notice-act="retry">' + ico("rotate-cw", 12) + 'Retry</button>';
    } else if (enhancingNow) {
      html = '<span class="spinner"></span><span>Enhancing prompt…</span>';
    } else if (undoInfo) {
      html = ico("wand-sparkles", 12) + '<span>Enhanced' + (undoInfo.model ? ' · ' + escapeHtml(undoInfo.model) : '') + '</span><span aria-hidden="true">·</span><button type="button" data-notice-act="undo-enhance">Undo</button><button type="button" data-notice-act="dismiss-enhance" aria-label="Dismiss">' + ico("x", 11) + '</button>';
    } else if (chatNoticeText) {
      html = '<span>' + escapeHtml(chatNoticeText) + '</span>';
    }
    chatNotice.className = "chat-notice" + (tone ? " " + tone : "");
    setHtml(chatNotice, html);
    chatNotice.hidden = !html;
  }
  chatNotice.addEventListener("click", (e) => {
    const btn = e.target && e.target.closest ? e.target.closest("[data-notice-act]") : null;
    if (!btn || !chat) return;
    const key = chatKey(chat);
    const act = btn.getAttribute("data-notice-act");
    const attempt = sendAttempts.get(key);
    if (act === "retry" && attempt && attempt.state === "failed") {
      void sendWithClips(attempt.text, attempt.ids, attempt);
    } else if (act === "undo-enhance") {
      const undoInfo = enhanceUndo.get(key);
      if (undoInfo) {
        chatInput.value = undoInfo.original;
        chatDrafts.set(key, undoInfo.original);
        enhanceUndo.delete(key);
        autoGrow();
        updateSendState();
        renderChatNotice();
      }
    } else if (act === "dismiss-enhance") {
      enhanceUndo.delete(key);
      renderChatNotice();
    }
  });

  function renderClipPicker() {
    const attachedSet = new Set(selectedChatClips());
    const items = clips.slice(0, 8).map((clip) =>
      '<button type="button" role="menuitemcheckbox" aria-checked="' + attachedSet.has(clip.id) + '" data-pick-clip="' + escapeHtml(clip.id) + '">'
      + clipIcon(clip, 14)
      + '<span class="clip-pick-name">' + escapeHtml(clip.name || clip.preview) + '</span>'
      + '<span class="clip-pick-state">' + (attachedSet.has(clip.id) ? ico("check", 13) : "") + '</span></button>'
    ).join("");
    setHtml(chatClipPicker,
      '<button type="button" role="menuitem" data-pick-file>' + ico("file-up", 14) + '<span class="clip-pick-name">Choose file…</span></button>'
      + (items ? '<div class="menu-sep" role="separator"></div><div class="pop-sec">Clips</div>' + items : ""));
  }

  function renderChat() {
    if (!chat) return;
    const attachedIds = selectedChatClips();
    const chipsHtml = attachedIds.map((id) => {
      const clip = clips.find((item) => item.id === id);
      const label = clip.name || clip.preview;
      const problem = clipProblem(clip);
      return '<span class="chip' + (renderedChips.has(id) ? "" : " enter") + (problem ? " error" : "") + '">'
        + (clip.thumb ? '<img src="' + escapeHtml(clip.thumb) + '" alt="" />' : clipIcon(clip, 12))
        + '<span class="chip-name">' + escapeHtml(label) + '</span>'
        + (problem ? '<span class="chip-err">' + problem + '</span>' : "")
        + '<button type="button" data-remove="' + escapeHtml(id) + '" title="Remove attachment" aria-label="Remove ' + escapeHtml(label) + '">' + ico("x", 11) + '</button></span>';
    }).join("");
    renderedChips = new Set(attachedIds);
    setHtml(chatAttachments, chipsHtml);
    chatClipsBtn.classList.toggle("active", chatClipPickerOpen || attachedIds.length > 0);
    chatClipsBtn.setAttribute("aria-expanded", chatClipPickerOpen ? "true" : "false");
    chatClipPicker.hidden = !chatClipPickerOpen;
    if (chatClipPickerOpen) renderClipPicker();
    renderChatNotice();
    const isNew = chat.kind === "new";
    chatView.classList.toggle("is-new", isNew);
    chatProject.style.display = isNew ? "block" : "none";
    chatOpen.style.display = isNew ? "none" : "";
    chatResize.hidden = isNew;
    chatView.setAttribute("data-env", isNew ? "" : chat.env);
    chatView.setAttribute("data-id", isNew ? "" : chat.id);
    chatInput.placeholder = isNew ? "What should the new thread do?" : "Reply…";
    if (isNew) {
      setHtml(chatLogo, "");
      setText(chatTitle, "New thread");
      setText(chatMeta, "Draft in T3");
      chatMeta.className = "chat-meta";
      chatStop.hidden = true;
      renderedMessages = [];
      renderChatActionDock(null, null);
      const projects = state.projects || [];
      const options = '<option value="">Choose a project…</option>' + projects.map((p) => '<option value="' + escapeHtml(p.environmentId + "::" + p.id) + '">' + escapeHtml(p.name) + '</option>').join("");
      setHtml(chatProject, options);
      chatProject.value = newDraftProject;
      if (awaitingNewFrom !== null) {
        setHtml(chatMessages, '<div class="empty"><span class="spinner"></span>Starting the thread…</div>');
      } else {
        setHtml(chatMessages, projects.length
          ? '<div class="empty small">It starts in the chosen project with the model of its latest thread.</div>'
          : '<div class="empty">Add a project to start a draft. Your clips stay here.<br/><button type="button" data-chat-act="add-project">Add project</button></div>');
      }
      updateSendState();
      return;
    }
    const pending = pendingReplies.get(chatKey(chat));
    const thread = notchThreads().find((t) => t.environmentId === chat.env && t.id === chat.id)
      || (state.threads || []).find((t) => t.environmentId === chat.env && t.id === chat.id);
    const sel = state.selectedThread;
    const loaded = sel && sel.environmentId === chat.env && sel.threadId === chat.id;
    const status = thread ? thread.status : (loaded ? sel.status : "idle");
    setHtml(chatLogo, thread ? renderProjectLogoHtml(thread.projectIcon, thread.projectName, "sm", thread.status) : "");
    setText(chatTitle, (thread && thread.title) || (loaded && sel.title) || "Thread");
    const statusLabel = status === "running"
      ? (thread && (thread.currentActivity || thread.statusLine) || "Running")
      : status === "waiting"
        ? (thread && thread.pendingRequestKind === "user_input" ? "Waiting for your answer" : "Waiting for approval")
        : status === "error"
          ? "Last run failed"
          : (thread && thread.statusLine) || "Ready";
    const sameName = thread && String(thread.projectName || "").trim().toLowerCase() === String(thread.title || "").trim().toLowerCase();
    const metaParts = [thread && thread.projectName && !sameName ? thread.projectName : "", statusLabel].filter(Boolean);
    setText(chatMeta, metaParts.join(" · "));
    chatMeta.className = "chat-meta" + (status === "running" || status === "waiting" || status === "error" ? " " + status : "");
    chatStop.hidden = status !== "running";
    let html = "";
    let lastMessage = null;
    if (!loaded) {
      renderedMessages = [];
      html = Date.now() - chatOpenedAt > CHAT_LOAD_TIMEOUT_MS
        ? '<div class="empty error">Couldn’t load this thread here.<br/><button type="button" data-chat-act="open-thread">Open in T3</button></div>'
        : '<div class="empty"><span class="spinner"></span>Loading…</div>';
    } else {
      const messages = sel.messages.slice(-12);
      lastMessage = messages[messages.length - 1] || null;
      renderedMessages = messages.map((m) => m.text);
      html = messages.map((m, idx) => {
        const text = m.text.length > 4000 ? "…" + m.text.slice(-4000) : m.text;
        return m.role === "assistant"
          ? '<div class="bubble assistant md"><button type="button" class="bubble-copy" data-chat-act="copy-msg" data-msg-idx="' + idx + '" title="Copy reply" aria-label="Copy reply">' + ico("copy", 13) + '</button>' + renderMarkdown(text) + '</div>'
          : '<div class="bubble ' + escapeHtml(m.role) + '">' + escapeHtml(text) + '</div>';
      }).join("");
      if (status === "running") {
        const liveLabel = (thread && (thread.currentActivity || thread.statusLine)) || "Working…";
        html += '<div class="typing" role="status"><span class="typing-dots"><i></i><i></i><i></i></span><span class="typing-label">' + escapeHtml(liveLabel) + '</span></div>';
      }
      if (!html && !pending && !(thread && thread.status === "waiting")) html = '<div class="empty">No messages yet. Say something.</div>';
    }
    if (pending) {
      html += pending.failed
        ? '<div class="bubble user failed">' + escapeHtml(pending.text) + '<span class="bubble-note">Send unconfirmed · <button type="button" data-chat-act="retry">Retry</button> <button type="button" data-chat-act="dismiss-reply">Dismiss</button></span></div>'
        : '<div class="bubble user pending">' + escapeHtml(pending.text) + '<span class="bubble-note">Sending…</span></div>';
    }
    renderChatActionDock(loaded ? sel : null, thread || null);
    // A new reply opens at its first line (not its end); your own send jumps to the end.
    const newReply = Boolean(lastMessage && lastMessage.role === "assistant" && lastMessage.id !== followedReplyId);
    const nearBottom = chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight < 40;
    const following = jumpOnChatOpen || forceBottom || newReply || nearBottom;
    const previousScroll = chatMessages.scrollTop;
    if (setHtml(chatMessages, html)) {
      if (following) {
        const bottom = Math.max(0, chatMessages.scrollHeight - chatMessages.clientHeight);
        const replies = chatMessages.querySelectorAll(".bubble.assistant");
        const lastReply = replies[replies.length - 1];
        chatMessages.scrollTop = !forceBottom && lastReply && lastMessage && lastMessage.role === "assistant"
          ? Math.max(0, Math.min(bottom, lastReply.offsetTop - 4))
          : bottom;
        chatLatest.hidden = chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight < 40;
      } else {
        chatMessages.scrollTop = previousScroll;
        chatLatest.hidden = false;
      }
    }
    if (loaded) {
      jumpOnChatOpen = false;
      forceBottom = false;
      if (lastMessage && lastMessage.role === "assistant" && following) followedReplyId = lastMessage.id;
    }
    updateSendState();
  }

  function getQuestionDraft(req) {
    if (!questionDrafts[req.requestId]) {
      const custom = {};
      (req.questions || []).forEach((q) => {
        if (q.allowCustomAnswer !== false && typeof q.initialAnswer === "string") {
          custom[q.id] = q.initialAnswer;
        }
      });
      questionDrafts[req.requestId] = { step: 0, selected: {}, custom, submitting: false };
    }
    const draft = questionDrafts[req.requestId];
    const maxStep = Math.max(0, (req.questions || []).length - 1);
    if (draft.step > maxStep) draft.step = maxStep;
    return draft;
  }

  function optionValueOf(opt) {
    return opt.value !== undefined ? opt.value : opt.label;
  }

  function resolveQuestionAnswer(q, draft) {
    const rawCustom = q.allowCustomAnswer === false ? "" : String(draft.custom[q.id] || "");
    const trimmedCustom = rawCustom.trim();
    if (trimmedCustom.length > 0) return trimmedCustom;
    const selList = Array.isArray(draft.selected[q.id]) ? draft.selected[q.id] : [];
    if (q.multiSelect) {
      if (selList.length > 0) return selList;
    } else if (selList.length > 0) {
      return selList[0];
    }
    if (q.required === false && (!q.options || q.options.length === 0)) return "";
    return null;
  }

  function buildAllQuestionAnswers(req, draft) {
    const out = {};
    const questions = req.questions || [];
    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      const val = resolveQuestionAnswer(q, draft);
      if (val === null) return null;
      out[q.id] = val;
    }
    return out;
  }

  function submitUserInput(req, draft, answers) {
    if (!answers || draft.submitting) return;
    draft.submitting = true;
    lastActionDockKey = "";
    bridge.dispatchAction({
      type: "respond-user-input",
      environmentId: req.environmentId,
      threadId: req.threadId,
      requestId: req.requestId,
      answers,
    });
    renderChat();
    requestAnimationFrame(applyAdaptiveSize);
  }

  function pickQuestionOption(req, optIdx) {
    const draft = getQuestionDraft(req);
    if (draft.submitting) return;
    const questions = req.questions || [];
    const q = questions[draft.step];
    if (!q || !q.options || !q.options[optIdx]) return;
    const val = optionValueOf(q.options[optIdx]);
    draft.custom[q.id] = "";
    if (q.multiSelect) {
      const prev = Array.isArray(draft.selected[q.id]) ? draft.selected[q.id] : [];
      draft.selected[q.id] = prev.includes(val) ? prev.filter((x) => x !== val) : prev.concat([val]);
      lastActionDockKey = "";
      renderChat();
      return;
    }
    draft.selected[q.id] = [val];
    if (questions.length === 1) {
      const answers = {};
      answers[q.id] = val;
      return submitUserInput(req, draft, answers);
    }
    const nextUnanswered = questions.findIndex((item, idx) => idx > draft.step && resolveQuestionAnswer(item, draft) === null);
    if (nextUnanswered >= 0) {
      draft.step = nextUnanswered;
    } else {
      const anyUnanswered = questions.findIndex((item) => resolveQuestionAnswer(item, draft) === null);
      if (anyUnanswered >= 0) draft.step = anyUnanswered;
    }
    lastActionDockKey = "";
    renderChat();
    requestAnimationFrame(applyAdaptiveSize);
  }

  function submitCustomAnswer(req) {
    const draft = getQuestionDraft(req);
    if (draft.submitting) return;
    const questions = req.questions || [];
    const q = questions[draft.step];
    if (!q || q.allowCustomAnswer === false) return;
    const text = String(draft.custom[q.id] || "").trim();
    if (!text) return;
    draft.selected[q.id] = [];
    if (questions.length === 1) {
      const answers = {};
      answers[q.id] = text;
      return submitUserInput(req, draft, answers);
    }
    const all = buildAllQuestionAnswers(req, draft);
    if (all) return submitUserInput(req, draft, all);
    const nextUnanswered = questions.findIndex((item, idx) => idx > draft.step && resolveQuestionAnswer(item, draft) === null);
    draft.step = nextUnanswered >= 0 ? nextUnanswered : questions.findIndex((item) => resolveQuestionAnswer(item, draft) === null);
    if (draft.step < 0) draft.step = 0;
    lastActionDockKey = "";
    renderChat();
    requestAnimationFrame(applyAdaptiveSize);
  }

  function resolveChatPending(sel, thread) {
    if (!chat || chat.kind !== "thread") return { approval: null, userInput: null };
    let userInput = (sel && sel.pendingUserInput) || null;
    if (!userInput && state.topPendingQuestion && state.topPendingQuestion.environmentId === chat.env && state.topPendingQuestion.threadId === chat.id) {
      userInput = state.topPendingQuestion;
    }
    let approval = (sel && sel.pendingApproval) || null;
    if (!approval && state.topPendingApproval && state.topPendingApproval.environmentId === chat.env && state.topPendingApproval.threadId === chat.id) {
      approval = state.topPendingApproval;
    }
    if (!approval && thread && thread.status === "waiting" && thread.pendingRequestKind === "approval" && thread.pendingRequestId) {
      approval = {
        environmentId: chat.env,
        threadId: chat.id,
        threadTitle: thread.title || "Thread",
        requestId: thread.pendingRequestId,
        summary: thread.pendingRequestSummary || "Needs your approval",
        canAllowForSession: true,
        responseCapability: "live",
      };
    }
    return { approval, userInput };
  }

  function formatApprovalKind(kind) {
    if (!kind) return "";
    if (kind === "command") return "Command";
    if (kind === "file-change" || kind === "file_change") return "File edit";
    if (kind === "file-read" || kind === "file_read") return "File read";
    return String(kind).replace(/[_-]+/g, " ");
  }

  function renderChatActionDock(sel, thread) {
    if (!chatActionDock) return;
    const { approval, userInput } = resolveChatPending(sel, thread);
    activeChatUserInput = userInput;
    activeChatApproval = approval;
    const liveApprovalId = approval ? approval.requestId : "";
    for (const id of Array.from(approvalSubmitting)) {
      if (id !== liveApprovalId) approvalSubmitting.delete(id);
    }
    if (!userInput && !approval) {
      const wasVisible = !chatActionDock.hidden;
      chatActionDock.hidden = true;
      chatActionDock.classList.remove("is-approval");
      setHtml(chatActionDock, "");
      if (chatCompose) chatCompose.hidden = false;
      lastActionDockKey = "";
      if (wasVisible) requestAnimationFrame(applyAdaptiveSize);
      return;
    }

    if (userInput && userInput.questions && userInput.questions.length > 0) {
      const wasHidden = chatActionDock.hidden;
      chatActionDock.hidden = false;
      chatActionDock.classList.remove("is-approval");
      const notResumable = userInput.responseCapability === "not_resumable";
      if (chatCompose) chatCompose.hidden = !notResumable;
      const draft = getQuestionDraft(userInput);
      const questions = userInput.questions;
      const q = questions[draft.step] || questions[0];
      const selectedVals = Array.isArray(draft.selected[q.id]) ? draft.selected[q.id] : [];
      const answeredCount = questions.filter((item) => resolveQuestionAnswer(item, draft) !== null).length;
      const allReady = answeredCount === questions.length;
      const key = JSON.stringify([
        "q",
        userInput.requestId,
        draft.step,
        draft.submitting,
        notResumable,
        selectedVals,
        answeredCount,
        Boolean(String(draft.custom[q.id] || "").trim()),
      ]);
      const customFocused = document.activeElement && chatActionDock.contains(document.activeElement) && document.activeElement.hasAttribute("data-q-custom");
      if (key === lastActionDockKey || (customFocused && !draft.submitting && lastActionDockKey.indexOf(userInput.requestId) >= 0 && lastActionDockKey.indexOf("," + draft.step + ",") >= 0)) {
        const sendBtn = chatActionDock.querySelector("[data-q-custom-send]");
        if (sendBtn) sendBtn.disabled = !String(draft.custom[q.id] || "").trim();
        const subBtn = chatActionDock.querySelector("[data-q-submit]");
        if (subBtn) {
          subBtn.disabled = !allReady || draft.submitting;
          setText(subBtn, questions.length > 1 ? ("Submit (" + answeredCount + "/" + questions.length + ")") : (q.multiSelect && selectedVals.length ? ("Submit (" + selectedVals.length + ")") : "Submit"));
        }
        return;
      }
      lastActionDockKey = key;

      if (notResumable) {
        setHtml(chatActionDock,
          '<div class="act-head"><span class="act-badge">Question</span><span class="act-tag">' + escapeHtml(q.header || "Waiting") + '</span></div>'
          + '<div class="act-prompt">' + escapeHtml(q.question || q.header || "Agent asked a question") + '</div>'
          + '<div class="act-bar"><span class="act-hint">Session paused — continue in T3</span>'
          + '<div class="act-btns"><button type="button" class="act-btn primary" data-act-dock="open-t3">Open in T3</button></div></div>');
        if (wasHidden) requestAnimationFrame(applyAdaptiveSize);
        return;
      }

      if (draft.submitting) {
        setHtml(chatActionDock,
          '<div class="act-head"><span class="act-badge">Question</span><span class="act-tag">' + escapeHtml(q.header || "") + '</span></div>'
          + '<div class="act-sending"><span class="spinner"></span>Sending your answer…</div>');
        return;
      }

      const showTag = q.header && q.question && q.header.trim().toLowerCase() !== q.question.trim().toLowerCase();
      let dockHtml = '<div class="act-head">'
        + '<span class="act-badge">' + (questions.length > 1 ? ("Question " + (draft.step + 1) + "/" + questions.length) : "Question") + '</span>'
        + (showTag ? '<span class="act-tag">' + escapeHtml(q.header) + '</span>' : '<span class="act-tag"></span>')
        + (userInput.dismissible ? '<button type="button" class="act-dismiss" data-act-dock="dismiss-q" title="Dismiss question" aria-label="Dismiss question">' + ico("x", 13) + '</button>' : '')
        + '</div>';

      if (questions.length > 1) {
        dockHtml += '<div class="act-steps">' + questions.map((item, idx) => {
          const isAns = resolveQuestionAnswer(item, draft) !== null;
          const cls = "act-step" + (idx === draft.step ? " active" : "") + (isAns ? " answered" : "");
          return '<button type="button" class="' + cls + '" data-q-step="' + idx + '">'
            + (isAns ? '<span class="act-step-dot"></span>' : '')
            + escapeHtml((idx + 1) + ". " + (item.header || ("Q" + (idx + 1)))) + '</button>';
        }).join("") + '</div>';
      }

      dockHtml += '<div class="act-prompt">' + escapeHtml(q.question || q.header) + '</div>';

      if (q.options && q.options.length > 0) {
        dockHtml += '<div class="act-opts" role="listbox" aria-label="Choices">' + q.options.map((opt, idx) => {
          const val = optionValueOf(opt);
          const isSel = !String(draft.custom[q.id] || "").trim() && selectedVals.includes(val);
          const keyBadge = isSel ? ico("check", 11) : String(idx + 1);
          return '<button type="button" class="act-opt' + (isSel ? " selected" : "") + '" data-q-opt="' + idx + '" aria-selected="' + (isSel ? "true" : "false") + '">'
            + '<span class="act-key">' + keyBadge + '</span>'
            + '<span class="act-opt-body">'
            + '<span class="act-opt-label">' + escapeHtml(opt.label) + '</span>'
            + (opt.description ? '<span class="act-opt-desc">' + escapeHtml(opt.description) + '</span>' : '')
            + '</span></button>';
        }).join("") + '</div>';
      }

      if (q.allowCustomAnswer !== false) {
        const curCustom = String(draft.custom[q.id] || "");
        const ph = q.options && q.options.length > 0 ? "Or type a custom answer…" : "Type your answer…";
        dockHtml += '<div class="act-custom">'
          + '<input type="text" data-q-custom="' + escapeHtml(q.id) + '" placeholder="' + ph + '" value="' + escapeHtml(curCustom) + '" autocomplete="off" spellcheck="true" aria-label="' + ph + '" />'
          + '<button type="button" class="act-custom-send" data-q-custom-send title="Send answer (Enter)" aria-label="Send answer"' + (curCustom.trim() ? "" : " disabled") + '>' + ico("arrow-up", 13) + '</button>'
          + '</div>';
      }

      if (q.multiSelect || questions.length > 1) {
        const subLabel = questions.length > 1
          ? ("Submit (" + answeredCount + "/" + questions.length + ")")
          : (selectedVals.length ? ("Submit (" + selectedVals.length + ")") : "Submit");
        dockHtml += '<div class="act-bar">'
          + '<span class="act-hint">' + (q.multiSelect ? "Select one or more" : "Pick an option for each") + '</span>'
          + '<div class="act-btns"><button type="button" class="act-btn primary" data-q-submit' + (allReady ? "" : " disabled") + '>' + escapeHtml(subLabel) + '</button></div></div>';
      } else if (q.options && q.options.length > 0) {
        dockHtml += '<div class="act-bar"><span class="act-hint">Click a choice or press 1–' + Math.min(9, q.options.length) + '</span></div>';
      }

      setHtml(chatActionDock, dockHtml);
      if (wasHidden) requestAnimationFrame(applyAdaptiveSize);
      return;
    }

    // Approval card
    const wasHidden = chatActionDock.hidden;
    chatActionDock.hidden = false;
    chatActionDock.classList.add("is-approval");
    if (chatCompose) chatCompose.hidden = false;
    const isBusy = approvalSubmitting.has(approval.requestId);
    const notResumable = approval.responseCapability === "not_resumable";
    const key = JSON.stringify(["a", approval.requestId, isBusy, notResumable, approval.summary, approval.detail, approval.reason]);
    if (key === lastActionDockKey) return;
    lastActionDockKey = key;

    const kindLabel = formatApprovalKind(approval.requestKind);
    const detailText = approval.detail || approval.summary || "Needs your approval";
    const reasonText = approval.reason && approval.reason !== detailText ? approval.reason : "";
    let aHtml = '<div class="act-head">'
      + '<span class="act-badge">Approval</span>'
      + '<span class="act-tag">' + escapeHtml(kindLabel || "Permission requested") + '</span></div>';
    if (isBusy) {
      aHtml += '<div class="act-sending"><span class="spinner"></span>Sending decision…</div>';
    } else if (notResumable) {
      aHtml += '<div class="act-detail">' + escapeHtml(detailText) + '</div>'
        + '<div class="act-bar"><span class="act-hint">Session paused — review in T3</span>'
        + '<div class="act-btns"><button type="button" class="act-btn primary" data-act-dock="open-t3">Open in T3</button></div></div>';
    } else {
      aHtml += '<div class="act-detail">' + escapeHtml(detailText) + '</div>'
        + (reasonText ? '<div class="act-reason">' + escapeHtml(reasonText) + '</div>' : '')
        + '<div class="act-bar"><span class="act-hint">Approve right here</span><div class="act-btns">'
        + '<button type="button" class="act-btn danger" data-act-dock="decline">Decline</button>'
        + (approval.canAllowForSession !== false ? '<button type="button" class="act-btn" data-act-dock="allow-session" title="Allow similar actions for this session">Always</button>' : '')
        + '<button type="button" class="act-btn primary" data-act-dock="allow">Allow</button>'
        + '</div></div>';
    }
    setHtml(chatActionDock, aHtml);
    if (wasHidden) requestAnimationFrame(applyAdaptiveSize);
  }

  if (chatActionDock) {
    chatActionDock.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest ? e.target.closest("button") : null;
      if (!btn || btn.disabled) return;
      e.stopPropagation();
      if (btn.hasAttribute("data-q-step") && activeChatUserInput) {
        const draft = getQuestionDraft(activeChatUserInput);
        draft.step = Number(btn.getAttribute("data-q-step")) || 0;
        lastActionDockKey = "";
        renderChat();
        requestAnimationFrame(applyAdaptiveSize);
        return;
      }
      if (btn.hasAttribute("data-q-opt") && activeChatUserInput) {
        const idx = Number(btn.getAttribute("data-q-opt"));
        if (Number.isFinite(idx)) pickQuestionOption(activeChatUserInput, idx);
        return;
      }
      if (btn.hasAttribute("data-q-custom-send") && activeChatUserInput) {
        submitCustomAnswer(activeChatUserInput);
        return;
      }
      if (btn.hasAttribute("data-q-submit") && activeChatUserInput) {
        const draft = getQuestionDraft(activeChatUserInput);
        const answers = buildAllQuestionAnswers(activeChatUserInput, draft);
        if (answers) submitUserInput(activeChatUserInput, draft, answers);
        return;
      }
      const dockAct = btn.getAttribute("data-act-dock");
      if (dockAct === "open-t3" && chat && chat.kind === "thread") {
        bridge.dispatchAction({ type: "focus-thread", environmentId: chat.env, threadId: chat.id });
        return setMode("compact");
      }
      if (dockAct === "dismiss-q" && activeChatUserInput) {
        const req = activeChatUserInput;
        const draft = getQuestionDraft(req);
        draft.submitting = true;
        lastActionDockKey = "";
        bridge.dispatchAction({
          type: "dismiss-user-input",
          environmentId: req.environmentId,
          threadId: req.threadId,
          requestId: req.requestId,
        });
        renderChat();
        return;
      }
      if ((dockAct === "allow" || dockAct === "allow-session" || dockAct === "decline") && activeChatApproval) {
        const req = activeChatApproval;
        approvalSubmitting.add(req.requestId);
        lastActionDockKey = "";
        bridge.dispatchAction({
          type: "approve-request",
          environmentId: req.environmentId,
          threadId: req.threadId,
          requestId: req.requestId,
          decision: dockAct === "allow" ? "accept" : dockAct === "allow-session" ? "acceptForSession" : "decline",
        });
        renderChat();
      }
    });
    chatActionDock.addEventListener("input", (e) => {
      const inp = e.target && e.target.closest ? e.target.closest("input[data-q-custom]") : null;
      if (!inp || !activeChatUserInput) return;
      const qid = inp.getAttribute("data-q-custom");
      const draft = getQuestionDraft(activeChatUserInput);
      draft.custom[qid] = inp.value;
      if (inp.value.trim()) draft.selected[qid] = [];
      const sendBtn = chatActionDock.querySelector("[data-q-custom-send]");
      if (sendBtn) sendBtn.disabled = !inp.value.trim();
      const subBtn = chatActionDock.querySelector("[data-q-submit]");
      if (subBtn) {
        const answeredCount = (activeChatUserInput.questions || []).filter((item) => resolveQuestionAnswer(item, draft) !== null).length;
        subBtn.disabled = answeredCount < (activeChatUserInput.questions || []).length;
      }
    });
    chatActionDock.addEventListener("keydown", (e) => {
      const inp = e.target && e.target.closest ? e.target.closest("input[data-q-custom]") : null;
      if (!inp || !activeChatUserInput) return;
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        submitCustomAnswer(activeChatUserInput);
      }
    });
  }

  chatStop.addEventListener("click", () => {
    if (!chat || chat.kind !== "thread") return;
    bridge.dispatchAction({ type: "stop-thread", environmentId: chat.env, threadId: chat.id });
  });
  // "+" is always there: choose a file, or pick from Clips.
  chatClipsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    chatClipPickerOpen = !chatClipPickerOpen;
    renderChat();
    applyAdaptiveSize();
    if (chatClipPickerOpen) {
      const first = chatClipPicker.querySelector("button");
      if (first) first.focus();
    }
  });
  chatClipPicker.addEventListener("keydown", (e) => menuKeys(e, chatClipPicker, "button", () => {
    chatClipPickerOpen = false;
    renderChat();
    chatClipsBtn.focus();
  }));
  chatClipPicker.addEventListener("click", (e) => {
    const btn = e.target && e.target.closest ? e.target.closest("button") : null;
    if (!btn || !chat) return;
    if (btn.hasAttribute("data-pick-file")) {
      chatClipPickerOpen = false;
      renderChat();
      chatFileInput.value = "";
      chatFileInput.click();
      return;
    }
    const clipId = btn.dataset.pickClip;
    if (!clipId) return;
    const key = chatKey(chat);
    const current = selectedChatClips();
    if (current.includes(clipId)) {
      chatClipIds.set(key, current.filter((id) => id !== clipId));
    } else {
      addChatClips(key, [clipId]);
    }
    renderChat();
    applyAdaptiveSize();
  });
  chatFileInput.addEventListener("change", async () => {
    const files = Array.from(chatFileInput.files || []);
    const target = chat;
    if (!files.length || !target) return;
    try {
      const { items, skipped } = await collectDrop({ files, items: [], getData: () => "" }, ...dropLimits);
      const saved = await bridge.captureClips(items);
      if (saved.ids.length) addChatClips(chatKey(target), saved.ids);
      if (!saved.ids.length || skipped || saved.skipped) setChatNotice(describeCapture(saved, skipped, dropLimits[0], dropLimits[1]));
    } catch { setChatNotice("Couldn’t add the file"); }
    if (chat) chatInput.focus();
  });

  chatMessages.addEventListener("click", (e) => {
    const link = e.target && e.target.closest ? e.target.closest(".md-link") : null;
    if (link) {
      const href = link.getAttribute("title") || "";
      if (/^https?:/i.test(href)) bridge.dispatchAction({ type: "open-external-url", url: href });
      else if (/^(file:|[/~])/i.test(href)) bridge.dispatchAction({ type: "reveal-file", path: href });
      return;
    }
    const el = e.target && e.target.closest ? e.target.closest("[data-chat-act]") : null;
    if (!el || !chat) return;
    const act = el.getAttribute("data-chat-act");
    if (act === "copy-msg") {
      const idx = Number(el.getAttribute("data-msg-idx"));
      const raw = renderedMessages[idx];
      if (typeof raw === "string" && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(raw).then(() => {
          el.innerHTML = ico("check", 13);
          el.classList.add("copied");
          setTimeout(() => { if (el.isConnected) { el.innerHTML = ico("copy", 13); el.classList.remove("copied"); } }, 1400);
        }).catch(() => {});
      }
      return;
    }
    if (act === "add-project") {
      bridge.dispatchAction({ type: "add-project" });
      return setMode("compact");
    }
    if (chat.kind !== "thread") return;
    if (act === "open-thread" || act === "answer") {
      if (chatInput.value.trim() || selectedChatClips().length) return void handoffChat();
      bridge.dispatchAction({ type: "focus-thread", environmentId: chat.env, threadId: chat.id });
      return setMode("compact");
    }
    const pending = pendingReplies.get(chatKey(chat));
    if (act === "retry" && pending?.failed) return dispatchReply(pending);
    if (act === "dismiss-reply" && pending?.failed) {
      pendingReplies.delete(chatKey(chat));
      renderChat();
      return chatInput.focus();
    }
    if (act === "approve" || act === "deny") {
      const thread = notchThreads().find((t) => t.environmentId === chat.env && t.id === chat.id);
      if (!thread || !thread.pendingRequestId) return;
      el.disabled = true;
      bridge.dispatchAction({ type: "approve-request", environmentId: chat.env, threadId: chat.id, requestId: thread.pendingRequestId, decision: act === "approve" ? "accept" : "decline" });
    }
  });

  function dispatchReply(reply) {
    const key = reply.env + "::" + reply.id;
    const attempt = { ...reply, failed: false };
    pendingReplies.set(key, attempt);
    forceBottom = true;
    bridge.dispatchAction({ type: "send-message", environmentId: reply.env, threadId: reply.id, replyId: reply.replyId, text: reply.text });
    setTimeout(() => {
      if (pendingReplies.get(key) !== attempt) return;
      attempt.failed = true;
      if (chat && chatKey(chat) === key) renderChat();
    }, SEND_TIMEOUT_MS);
    renderChat();
  }

  // Text and files go through the bridge, which uploads the files and starts the turn in T3.
  // Text and chips stay in the composer until T3 confirms; a failure offers "Not sent · Retry".
  async function sendWithClips(text, ids, previous) {
    const target = chat;
    if (!target) return;
    const key = chatKey(target);
    const parts = String(chatProject.value || "").split("::");
    if (target.kind === "new" && !parts[1]) return;
    const live = ids.filter((id) => clips.some((clip) => clip.id === id));
    if (!live.length && !text) return;
    if (live.length > FILE_LIMIT) return setChatNotice("Send up to " + FILE_LIMIT + " files at once.");
    if (live.some((id) => clipProblem(clips.find((clip) => clip.id === id)))) return setChatNotice("Remove the file marked over 10 MB, then send.");
    const attempt = { replyId: previous ? previous.replyId : newReplyId(), text, ids: live, state: "sending" };
    sendAttempts.set(key, attempt);
    forceBottom = true;
    if (target.kind === "new") awaitingNewFrom = state.selectedThread ? state.selectedThread.threadId : "";
    renderChat();
    let ok = false;
    try {
      const action = target.kind === "thread"
        ? { type: "send-message", environmentId: target.env, threadId: target.id, replyId: attempt.replyId, text, clipIds: live }
        : { type: "create-thread", environmentId: parts[0], projectId: parts[1], text, clipIds: live };
      ok = Boolean(bridge.sendMessage) && Boolean(await bridge.sendMessage(action));
    } catch { ok = false; }
    if (sendAttempts.get(key) !== attempt) return;
    if (ok) {
      sendAttempts.delete(key);
      chatClipIds.delete(key);
      chatDrafts.delete(key);
      if (chat && chatKey(chat) === key) {
        chatInput.value = "";
        autoGrow();
      }
    } else {
      attempt.state = "failed";
      if (target.kind === "new") awaitingNewFrom = null;
    }
    if (chat) renderChat();
  }

  function sendChat() {
    const text = chatInput.value.trim();
    if (!chat || chatSend.disabled) return;
    const ids = selectedChatClips();
    if (ids.length) return void sendWithClips(text, ids);
    if (!text) return;
    if (chat.kind === "thread") {
      dispatchReply({ env: chat.env, id: chat.id, text, replyId: newReplyId() });
    } else {
      const parts = String(chatProject.value || "").split("::");
      if (!parts[1]) return;
      awaitingNewFrom = state.selectedThread ? state.selectedThread.threadId : "";
      bridge.dispatchAction({ type: "create-thread", environmentId: parts[0], projectId: parts[1], text });
    }
    chatInput.value = "";
    enhanceUndo.delete(chatKey(chat));
    autoGrow();
    renderChat();
  }

  if (chatEnhance) {
    chatEnhance.addEventListener("click", () => {
      void enhanceQuickChatDraft();
    });
  }
  chatInput.addEventListener("input", () => {
    autoGrow();
    updateSendState();
  });
  chatInput.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "e") {
      e.preventDefault();
      void enhanceQuickChatDraft();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendChat();
    }
  });
  chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    sendChat();
  });
  chatProject.addEventListener("change", () => {
    newDraftProject = chatProject.value;
    updateSendState();
  });
  document.getElementById("chatBack").addEventListener("click", () => {
    backToList();
  });
  chatOpen.addEventListener("click", () => {
    if (!chat || chat.kind !== "thread") return;
    if (chatInput.value.trim() || selectedChatClips().length) return void handoffChat();
    bridge.dispatchAction({ type: "focus-thread", environmentId: chat.env, threadId: chat.id });
    setMode("compact");
  });

  // ---------- Compact / peek ----------
  function renderCompact() {
    const waiting = state.waitingCount || 0;
    const running = state.activeCount || 0;
    const threads = notchThreads();
    const top = threads[0];
    const waitingList = threads.filter((t) => t.status === "waiting");
    const questionOnly = waiting > 0 && (
      (typeof state.questionCount === "number" && state.questionCount === waiting) ||
      (waitingList.length > 0 && waitingList.every((t) => t.pendingRequestKind === "user_input"))
    );
    shell.classList.toggle("waiting", waiting > 0);
    shell.classList.toggle("question-only", questionOnly);
    emblem.className = "emblem" + (questionOnly ? " question" : waiting > 0 ? " waiting" : running > 0 ? " running" : "");
    const coreColor = questionOnly ? "#A78BFA" : waiting > 0 ? "#F59E0B" : "#10B981";
    coreTop.setAttribute("fill", coreColor);
    coreBot.setAttribute("fill", coreColor);
    const unseen = state.unseenResultCount ?? threads.filter((t) => t.unseen).length;
    if (state.activityStale) {
      setHtml(wingRight, '<span class="wing-chip">' + escapeHtml(state.activityConnectionLabel || "Activity unavailable") + '</span>');
      setText(pillHeadline, "Activity unavailable");
    } else if (waiting > 0) {
      const chipCls = questionOnly ? "question" : "waiting";
      setHtml(wingRight, '<span class="wing-chip ' + chipCls + '"><span class="wing-dot"></span><span class="digit">' + waiting + '</span> waiting</span>');
      setText(pillHeadline, (top && top.title) || (waiting + " waiting"));
    } else if (running > 0) {
      setHtml(wingRight, '<span class="wing-chip running" title="Agents running"><span class="wave"><i></i><i></i><i></i></span><span class="digit">' + running + '</span></span>');
      setText(pillHeadline, (top && threadStatusText(top)) || (running + " running"));
    } else if (unseen > 0) {
      setHtml(wingRight, '<span class="wing-chip unseen"><span class="digit">' + unseen + '</span> new</span>');
      setText(pillHeadline, (top && top.title) || "T3 Omnitrix");
    } else {
      setHtml(wingRight, '<span class="wing-chip idle" title="Nothing needs you">' + ico("check", 12) + '</span>');
      setText(pillHeadline, "T3 Omnitrix");
    }
  }

  function setPeekCta(label, cls, handler) {
    setText(peekCta, label);
    peekCta.className = "peek-cta" + (cls ? " " + cls : "");
    peekCta.onclick = (e) => {
      e.stopPropagation();
      handler();
    };
  }

  function renderPeek() {
    const top = notchThreads()[0];
    const p = peekPayload;
    if (p && p.kind === "usage") {
      setHtml(peekLogo, p.logo ? '<img class="usage-logo" src="' + escapeHtml(p.logo) + '" alt="" />' : "");
      setText(peekTitle, p.reserve ? "Usage limit reached" : (p.provider || "Usage") + " · " + p.pct + "% left");
      setText(peekSub, p.reserve ? p.label : (p.label || "Usage window") + (p.reset ? " · " + p.reset : "") + " · running low");
      setPeekCta("Usage", "amber", () => {
        activeTab = "usage";
        setMode("expanded");
        render();
      });
      return;
    }
    if (p && p.kind === "finished" && p.title) {
      setHtml(peekLogo, renderProjectLogoHtml(p.projectIcon, p.projectName, "sm", "idle"));
      setText(peekTitle, "Finished · " + p.title);
      setText(peekSub, (p.projectName || "No project") + " · ready for review");
      setPeekCta("Open", "", () => {
        if (p.environmentId && p.threadId) openChat(p.environmentId, p.threadId);
      });
      return;
    }
    if (top) {
      const canAllow = top.status === "waiting" && top.pendingRequestKind === "approval" && top.pendingRequestId;
      const matchingQuestion =
        top.status === "waiting" &&
        top.pendingRequestKind === "user_input" &&
        state.topPendingQuestion &&
        state.topPendingQuestion.environmentId === top.environmentId &&
        state.topPendingQuestion.threadId === top.id
          ? state.topPendingQuestion
          : null;
      const firstQ = matchingQuestion && matchingQuestion.questions && matchingQuestion.questions[0];
      const peekStatus = firstQ ? (firstQ.question || firstQ.header) : threadStatusText(top);
      setHtml(peekLogo, renderProjectLogoHtml(top.projectIcon, top.projectName, "sm", top.status));
      setText(peekTitle, top.title || "Untitled thread");
      setText(peekSub, (top.projectName || "No project") + " · " + peekStatus);
      if (canAllow) {
        setPeekCta("Allow", "amber", () => {
          bridge.dispatchAction({ type: "approve-request", environmentId: top.environmentId, threadId: top.id, requestId: top.pendingRequestId, decision: "accept" });
          setMode("compact");
        });
      } else if (top.status === "waiting") {
        setPeekCta("Answer", "amber", () => openChat(top.environmentId, top.id));
      } else {
        setPeekCta("Open", "", () => openChat(top.environmentId, top.id));
      }
      return;
    }
    setHtml(peekLogo, "");
    setText(peekTitle, gotState ? "Nothing needs you" : "Connecting to T3…");
    setText(peekSub, "Click to start a thread, or drop files here");
    setPeekCta("New", "", () => openChat());
  }

  let rowPointerDown = false;
  tabBody.addEventListener("pointerdown", () => { rowPointerDown = true; });
  function releaseRowPointer() {
    if (!rowPointerDown) return;
    rowPointerDown = false;
    setTimeout(render, 0);
  }
  document.addEventListener("pointerup", releaseRowPointer);
  document.addEventListener("pointercancel", releaseRowPointer);
  function render() {
    if (dragSnapshot) return;
    const sel = state.selectedThread;
    if (chat && chat.kind === "new" && awaitingNewFrom !== null && sel && sel.threadId !== awaitingNewFrom) {
      awaitingNewFrom = null;
      chat = { kind: "thread", env: sel.environmentId, id: sel.threadId };
      chatOpenedAt = Date.now();
      jumpOnChatOpen = true;
    }
    renderChat();
    renderCompact();
    renderPeek();
    renderTabs();
    const waitingTile = document.querySelector('.tile[data-tile="next-waiting"]');
    if (waitingTile) {
      const n = waitingThreads().length || state.waitingCount || 0;
      waitingTile.disabled = n === 0;
      const label = waitingTile.querySelector(".tile-label");
      if (label) setText(label, n > 0 ? "Waiting · " + n : "Waiting");
    }
    if (attachOpen) renderAttachList();
    if (!chat && !attachOpen && !rowPointerDown && !dragSnapshot) renderActiveTab();
    requestAnimationFrame(applyAdaptiveSize);
  }
  function renderActiveTab() {
    if (activeTab === "threads") renderThreadsTab();
    else if (activeTab === "prs") renderPrsTab();
    else if (activeTab === "clips") renderClipsTab();
    else renderUsageTab();
  }

  function checkLowUsage() {
    const low = lowestUsage(state.usageQuotas);
    const prev = lastLowUsage;
    lastLowUsage = low;
    if (prev === undefined || cfg.notchAutoPeekOnLowUsage === false) return;
    if (allowedTabs().indexOf("usage") === -1) return;
    if (low == null || low >= LOW_USAGE_PCT) return;
    if (prev != null && prev < LOW_USAGE_PCT) return;
    let hit = null;
    groupUsage(state.usageQuotas).forEach((g) => {
      g.windows.forEach((w) => {
        if (w.pct === low && !hit) hit = { provider: g.provider, logo: g.logo, label: w.label, reset: resetsIn(w.resetsAt) };
      });
    });
    triggerSmartPeek({ kind: "usage", pct: low, provider: hit && hit.provider, logo: hit && hit.logo, label: hit && hit.label, reset: hit && hit.reset });
  }

  let previousReserves = new Map();
  function checkUsageReserves() {
    const reserves = state.usageReserves || [];
    const hit = reserves.find((reserve) => reserve.status === "blocked" && previousReserves.get(reserve.id) === "active");
    previousReserves = new Map(reserves.map((reserve) => [reserve.id, reserve.status]));
    if (hit && cfg.notchAutoPeekOnLowUsage !== false && allowedTabs().includes("usage")) {
      triggerSmartPeek({ kind: "usage", reserve: true, label: hit.label });
    }
  }

  // ---------- Hover and open/close ----------
  shell.addEventListener("mouseenter", () => {
    clearTimeout(leaveTimer);
    clearTimeout(peekTimer);
    if (dragSnapshot || chat) return;
    setInteractive(true, false);
    clearTimeout(hoverTimer);
    if (mode === "compact") hoverTimer = setTimeout(() => {
      if (!dragSnapshot && mode === "compact") setMode("peek");
    }, 180);
  });
  shell.addEventListener("mouseleave", () => {
    clearTimeout(leaveTimer);
    clearTimeout(hoverTimer);
    leaveTimer = setTimeout(() => {
      if (mode !== "compact" && !chat && !isTyping()) setMode("compact");
    }, mode === "expanded" ? 420 : 180);
  });
  notchBand.addEventListener("click", () => setMode(mode === "expanded" ? "compact" : "expanded"));
  peekChin.addEventListener("click", () => setMode("expanded"));

  let dragSnapshot = null;
  let dragIdleTimer = null;
  let dropTargetEl = null;
  let dragTabEl = null;
  let dragTabTimer = null;
  let edgeDir = 0;
  let edgeTimer = null;
  let lastCapture = [];
  let droppedClipIds = [];
  let noticeTimer = null;
  const dropNotice = document.getElementById("dropNotice");
  const undoDrop = document.getElementById("undoDrop");
  const chooseDropDestination = document.getElementById("chooseDropDestination");
  const drawerNotice = document.getElementById("drawerNotice");
  const drawerNoticeText = document.getElementById("drawerNoticeText");
  const drawerNoticeUndo = document.getElementById("drawerNoticeUndo");
  const drawerNoticeChoose = document.getElementById("drawerNoticeChoose");
  const TAB_HOVER_MS = 600;
  const EDGE_ZONE_PX = 30;

  function fileDropOn() { return cfg.notchFileDrop !== false; }
  function setDropTarget(el) {
    if (dropTargetEl === el) return;
    if (dropTargetEl) dropTargetEl.classList.remove("drop-hover");
    dropTargetEl = el;
    if (el) el.classList.add("drop-hover");
  }
  function targetAt(e) {
    return e.target && e.target.closest ? e.target.closest("[data-drop]") : null;
  }
  // Inside the open notch the message shows in the drawer (or above the composer); the top strip is for the closed notch.
  function showCaptureNotice(text, ids, retryIds) {
    lastCapture = ids || [];
    droppedClipIds = retryIds || [];
    setText(dropNotice, text);
    undoDrop.hidden = lastCapture.length === 0;
    chooseDropDestination.hidden = droppedClipIds.length === 0;
    clearTimeout(noticeTimer);
    if (mode === "expanded") {
      if (chat) {
        setChatNotice(text);
      } else {
        setText(drawerNoticeText, text);
        drawerNoticeUndo.hidden = undoDrop.hidden;
        drawerNoticeChoose.hidden = chooseDropDestination.hidden;
        drawerNotice.hidden = false;
        noticeTimer = setTimeout(() => { drawerNotice.hidden = true; applyAdaptiveSize(); }, 4200);
      }
      applyAdaptiveSize();
      return;
    }
    shell.classList.add("capture-notice");
    noticeTimer = setTimeout(() => {
      shell.classList.remove("capture-notice");
    shell.classList.remove("drag-shelf-open");
      undoDrop.hidden = true;
      chooseDropDestination.hidden = true;
      setText(dropNotice, "Save to Clips");
      applyAdaptiveSize();
    }, 4200);
    applyAdaptiveSize();
  }
  function notify(text) { showCaptureNotice(text); }
  function chooseAnotherThread(event) {
    event.stopPropagation();
    selectedClips.clear();
    for (const id of droppedClipIds) if (clips.some((clip) => clip.id === id)) selectedClips.add(id);
    if (!selectedClips.size) return showCaptureNotice("These clips are no longer available.");
    drawerNotice.hidden = true;
    setMode("expanded");
    if (!allowedTabs().includes(activeTab)) activeTab = "threads";
    render();
    openAttach(Array.from(selectedClips));
  }
  async function undoCapture(event) {
    event.stopPropagation();
    const ids = lastCapture;
    lastCapture = [];
    try {
      const removed = await Promise.all(ids.map((id) => bridge.updateClip("remove", id)));
      showCaptureNotice(removed.some(Boolean) ? "Capture removed" : "Capture was already removed");
    } catch { showCaptureNotice("Couldn’t remove capture"); }
  }
  chooseDropDestination.addEventListener("click", chooseAnotherThread);
  drawerNoticeChoose.addEventListener("click", chooseAnotherThread);
  undoDrop.addEventListener("click", undoCapture);
  drawerNoticeUndo.addEventListener("click", undoCapture);

  function stopEdgeScroll() {
    edgeDir = 0;
    clearInterval(edgeTimer);
    edgeTimer = null;
  }
  function setDragTab(el) {
    if (dragTabEl === el) return;
    clearTimeout(dragTabTimer);
    if (dragTabEl) dragTabEl.classList.remove("drag-hover");
    dragTabEl = el;
    if (!el) return;
    el.classList.add("drag-hover");
    dragTabTimer = setTimeout(() => {
      if (!dragSnapshot || dragTabEl !== el) return;
      activeTab = el.getAttribute("data-tab") || "threads";
      dragRoute = activeTab === "clips" ? "clips" : activeTab === "threads" ? "threads" : "";
      if (activeTab === "usage") requestUsage();
      setDragTab(null);
      renderTabs();
      renderActiveTab();
      tabBody.scrollTop = 0;
      applyAdaptiveSize();
    }, TAB_HOVER_MS);
  }
  // Hovering the list's top or bottom edge scrolls it, so any chat is reachable mid-drag.
  function updateEdgeScroll(e) {
    const rect = tabBody.getBoundingClientRect();
    const inside = rect.height > 0 && e.clientX >= rect.left && e.clientX <= rect.right;
    edgeDir = !inside ? 0 : e.clientY < rect.top + EDGE_ZONE_PX ? -1 : e.clientY > rect.bottom - EDGE_ZONE_PX ? 1 : 0;
    if (edgeDir === 0) return stopEdgeScroll();
    if (edgeTimer) return;
    edgeTimer = setInterval(() => { tabBody.scrollTop += edgeDir * 8; }, 16);
  }

  // The first drag event routes by what is open: a chat takes the file, Clips saves it,
  // anything else shows the Threads list plus "New chat". The notch grows to hold them.
  function beginDrag() {
    clearTimeout(hoverTimer);
    clearTimeout(leaveTimer);
    clearTimeout(hitTimer);
    clearTimeout(noticeTimer);
    clearTimeout(peekTimer);
    shell.classList.remove("capture-notice");
    shell.classList.remove("drag-shelf-open");
    undoDrop.hidden = true;
    chooseDropDestination.hidden = true;
    drawerNotice.hidden = true;
    const snapshot = { scroll: tabBody.scrollTop, tab: activeTab, mode };
    dragRoute = chat ? "chat" : activeTab === "clips" && allowedTabs().includes("clips") ? "clips" : "threads";
    if (!chat) {
      closeAttach(true);
      closeRowMenu();
      closeFilterPopover();
      if (dragRoute === "threads") activeTab = "threads";
      dragEntering = true;
      setMode("expanded");
      dragEntering = false;
      renderTabs();
      renderActiveTab();
    }
    dragSnapshot = snapshot;
    bridge.setDropActive?.(true);
    document.body.classList.add("file-dragging");
    shell.classList.add("drag-over");
  }
  // A drag that ends without a drop puts back exactly what was there.
  function endDrop(dropped) {
    const snapshot = dragSnapshot;
    if (!snapshot) return;
    dragSnapshot = null;
    clearTimeout(dragIdleTimer);
    stopEdgeScroll();
    setDragTab(null);
    dragRoute = "";
    document.body.classList.remove("file-dragging");
    shell.classList.remove("drag-over");
    setDropTarget(null);
    bridge.setDropActive?.(false);
    isMouseInteractive = Boolean(chat);
    setText(dropNotice, "Save to Clips");
    if (dropped !== true && !chat) {
      activeTab = snapshot.tab;
      if (snapshot.mode !== mode) setMode(snapshot.mode);
    }
    render();
    if (dropped !== true && !chat) tabBody.scrollTop = snapshot.scroll;
  }
  function trackDrop(e) {
    if (!isDrop(e.dataTransfer)) return;
    e.preventDefault();
    if (!fileDropOn() || !shell.contains(e.target)) return;
    e.dataTransfer.dropEffect = "copy";
    if (!dragSnapshot) beginDrag();
    clearTimeout(dragIdleTimer);
    dragIdleTimer = setTimeout(endDrop, 3000);
    setDropTarget(targetAt(e));
    setDragTab(e.target && e.target.closest ? e.target.closest(".tab[data-tab]") : null);
    updateEdgeScroll(e);
  }

  document.addEventListener("dragenter", trackDrop);
  document.addEventListener("dragover", trackDrop);
  document.addEventListener("dragleave", (e) => {
    if (!dragSnapshot || (e.relatedTarget && shell.contains(e.relatedTarget))) return;
    clearTimeout(dragIdleTimer);
    dragIdleTimer = setTimeout(endDrop, 200);
  });
  document.addEventListener("drop", async (e) => {
    if (!isDrop(e.dataTransfer)) return;
    e.preventDefault();
    if (!fileDropOn() || !shell.contains(e.target)) return endDrop();
    const target = targetAt(e);
    const kind = target ? target.dataset.drop : "";
    // A drop that misses every target does nothing.
    if (kind !== "thread" && kind !== "clips") return endDrop();
    const targetThread = kind === "thread";
    const environmentId = targetThread ? target.dataset.env || "" : "";
    const threadId = targetThread ? target.dataset.id || "" : "";
    const inChat = targetThread && chat && chatView.contains(target);
    const payload = collectDrop(e.dataTransfer, ...dropLimits);
    endDrop(true);
    try {
      const { items, skipped } = await payload;
      const saved = await bridge.captureClips(items);
      const notice = describeCapture(saved, skipped, dropLimits[0], dropLimits[1]);
      if (!saved.ids.length) return showCaptureNotice(notice);
      if (!targetThread) return showCaptureNotice(notice, saved.addedIds);
      const problem = skipped || saved.skipped || saved.capacityLimited;
      if (inChat) {
        addChatClips(chatKey(chat), saved.ids);
        if (problem) setChatNotice(notice);
        chatInput.focus();
        return;
      }
      if (!threadId) {
        openChat();
        addChatClips(chatKey(chat), saved.ids);
        if (problem) setChatNotice(notice);
        return;
      }
      if (!notchThreads().some((thread) => thread.environmentId === environmentId && thread.id === threadId)) {
        return showCaptureNotice(notice + " · Draft unavailable", saved.addedIds, saved.ids);
      }
      openChat(environmentId, threadId);
      addChatClips(chatKey(chat), saved.ids);
      if (problem) setChatNotice(notice);
    } catch { showCaptureNotice("Couldn’t capture the drop"); }
  });

  // Clips keys: ↑/↓ move, Return copies, ⌘Return attaches, ⌫ removes, P pins, ⌘1–9 copy the nth clip.
  function clipKeys(e) {
    const list = visibleClips();
    if (!list.length) return;
    const at = list.findIndex((c) => c.id === clipCursor);
    const current = at >= 0 ? list[at] : null;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    if (e.metaKey && e.key >= "1" && e.key <= "9") {
      const clip = list[Number(e.key) - 1];
      if (!clip || clip.kind === "file") return;
      e.preventDefault();
      clipCursor = clip.id;
      return copyClip(clip.id);
    }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && plain) {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      clipCursor = list[at < 0 ? (step > 0 ? 0 : list.length - 1) : (at + step + list.length) % list.length].id;
      return renderClipsTab();
    }
    if (!current) return;
    if (e.key === "Enter" && e.metaKey) {
      e.preventDefault();
      selectedClips.clear();
      selectedClips.add(current.id);
      return openAttach([current.id]);
    }
    if (e.key === "Enter" && plain) {
      e.preventDefault();
      if (clipSelecting || selectedClips.size > 0) return toggleClipSelection(current.id);
      if (current.kind !== "file") copyClip(current.id);
      return;
    }
    if (e.key === " " && plain) {
      e.preventDefault();
      return toggleClipSelection(current.id);
    }
    if ((e.key === "Backspace" || e.key === "Delete") && plain) {
      e.preventDefault();
      return removeClip(current.id);
    }
    if ((e.key === "p" || e.key === "P") && plain) {
      e.preventDefault();
      return bridge.dispatchAction({ type: "pin-clip", id: current.id, pinned: !current.pinned });
    }
  }

  // ---------- Keyboard ----------
  // Esc steps back (chat → list → closed). Not typing: ←/→ tabs, ↑/↓ rows, Enter opens, A allows, / searches clips.
  window.addEventListener("keydown", (e) => {
    if (mode === "compact") return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (dragSnapshot) return endDrop();
      if (closeRowMenu(true) || closeFilterPopover(true)) return;
      if (attachOpen) return void closeAttach();
      if (chatClipPickerOpen) {
        chatClipPickerOpen = false;
        renderChat();
        chatClipsBtn.focus();
        return;
      }
      if (chat) {
        backToList();
      } else if (activeTab === "threads" && threadSearch.value) {
        threadSearch.value = "";
        kbIndex = 0;
        renderThreadsTab();
      } else if (activeTab === "threads" && activeFilterCount() > 0) {
        viewScope = "overview";
        projectScope = "";
        kbIndex = 0;
        renderThreadsTab();
      } else if (activeTab === "clips" && (clipSelecting || selectedClips.size > 0)) {
        endClipSelecting();
      } else if (activeTab === "clips" && clipSearch.value) {
        clipSearch.value = "";
        clipQuery = "";
        renderClipsTab();
      } else if (activeTab === "clips" && clipCursor) {
        clipCursor = null;
        renderClipsTab();
      } else {
        setMode("compact");
      }
      return;
    }
    if (mode === "expanded" && chat && activeChatUserInput && activeChatUserInput.responseCapability !== "not_resumable" && !isTyping() && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (e.key >= "1" && e.key <= "9") {
        const idx = Number(e.key) - 1;
        const draft = getQuestionDraft(activeChatUserInput);
        const q = (activeChatUserInput.questions || [])[draft.step];
        if (q && q.options && q.options[idx]) {
          e.preventDefault();
          return pickQuestionOption(activeChatUserInput, idx);
        }
      }
    }
    if (mode !== "expanded" || chat || attachOpen || isTyping()) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const tabs = allowedTabs();
      const i = Math.max(0, tabs.indexOf(activeTab));
      e.preventDefault();
      return setTab(tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]);
    }
    if (activeTab === "clips" && e.key === "/" && tabTools.classList.contains("shown")) {
      e.preventDefault();
      bridge.setMouseInteractive(true, true);
      return setTimeout(() => clipSearch.focus(), 20);
    }
    if (activeTab === "clips") return clipKeys(e);
    if (activeTab !== "threads") return;
    if (e.key === "/") {
      e.preventDefault();
      bridge.setMouseInteractive(true, true);
      threadSearch.focus();
      return;
    }
    const threads = visibleThreads();
    if (threads.length === 0) return;
    const letter = e.key.length === 1 ? e.key.toLowerCase() : "";
    if ((letter === "p" || letter === "s" || letter === "e") && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const t = menuFor ? notchThreads().find((x) => x.environmentId === menuFor.env && x.id === menuFor.id) : threads[kbIndex];
      if (t) {
        e.preventDefault();
        runThreadAction(letter === "p" ? "pin-thread" : letter === "s" ? "snooze-thread" : "settle", t.environmentId, t.id, { dataset: { minutes: isSnoozed(t) ? "0" : "30" } });
        closeRowMenu();
        return;
      }
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      kbIndex = (kbIndex + 1) % threads.length;
      renderThreadsTab();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      kbIndex = (kbIndex - 1 + threads.length) % threads.length;
      renderThreadsTab();
    } else if ((e.key === "Enter" || e.key === "r" || e.key === "R") && threads[kbIndex]) {
      e.preventDefault();
      openChat(threads[kbIndex].environmentId, threads[kbIndex].id);
    } else if ((e.key === "a" || e.key === "A") && threads[kbIndex] && threads[kbIndex].pendingRequestKind === "approval" && threads[kbIndex].pendingRequestId) {
      const t = threads[kbIndex];
      bridge.dispatchAction({ type: "approve-request", environmentId: t.environmentId, threadId: t.id, requestId: t.pendingRequestId, decision: "accept" });
    }
  });

  document.querySelectorAll(".tab[data-tab]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      setTab(btn.getAttribute("data-tab") || "threads");
    });
  });

  document.querySelectorAll(".tile[data-tile]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-tile");
      if (id === "quick-chat") return openCurrentChat();
      if (id === "new-thread") return openChat();
      if (id === "next-waiting") {
        const w = waitingThreads()[0];
        if (w) return openChat(w.environmentId, w.id);
        return bridge.dispatchAction({ type: "fire-wheel-action", actionId: "next-waiting" });
      }
      if (id === "settings") bridge.dispatchAction({ type: "open-settings" });
      setMode("compact");
    });
  });

  // ---------- Main-process events ----------
  bridge.onState((next) => {
    if (!next || typeof next !== "object") return;
    state = next;
    const loaded = next.selectedThread;
    if (loaded) {
      const key = loaded.environmentId + "::" + loaded.threadId;
      const pending = pendingReplies.get(key);
      if (pending && loaded.messages.some((message) => message.role === "user" && message.id === pending.replyId)) {
        pendingReplies.delete(key);
      }
    }
    // The desktop sends an empty placeholder until T3's window syncs; the bridge always adds notchThreads.
    if (Array.isArray(next.notchThreads)) gotState = true;
    if ((next.usageQuotas || []).length > 0 && usageLoading) {
      usageLoading = false;
      clearTimeout(usageTimer);
    }
    if (!dragSnapshot) render();
    checkLowUsage();
    checkUsageReserves();
  });
  bridge.onConfig((next) => {
    if (!next || typeof next !== "object") return;
    const previous = cfg;
    cfg = next;
    if (Array.isArray(cfg.notchPinnedThreads)) {
      pinnedThreads.clear();
      cfg.notchPinnedThreads.forEach((key) => pinnedThreads.add(key));
    }
    clipboardOn = Boolean(cfg.notchClipboard);
    if (cfg.notchClipView === "grid" || cfg.notchClipView === "comfy" || cfg.notchClipView === "compact") {
      clipView = cfg.notchClipView;
    }
    syncClipViewButtons();
    if (!gotDefaults || cfg.notchDefaultView !== previous.notchDefaultView) {
      viewScope = cfg.notchDefaultView || "overview";
    }
    if (!gotDefaults || cfg.notchDefaultProject !== previous.notchDefaultProject) {
      projectScope = cfg.notchDefaultProject || "";
    }
    gotDefaults = true;
    if (typeof cfg.notchChatHeight === "number" && !resizeDrag) applyChatHeight(cfg.notchChatHeight);
    shell.classList.toggle("drop-enabled", fileDropOn());
    document.body.classList.remove("motion-fluid", "motion-snappy", "motion-minimal");
    document.body.classList.add("motion-" + (cfg.motionStyle || "fluid"));
    render();
  });
  bridge.onPreviewPeek((payload) => triggerSmartPeek(payload));
  bridge.onToggleDrawer(() => setMode(mode === "expanded" ? "compact" : "expanded"));
  bridge.onExternalDrag?.((payload) => {
    const next = Boolean(payload && payload.active);
    if (next === externalDragging) return;
    externalDragging = next;
    if (next) {
      if (fileDropOn() && mode === "compact" && !chat) {
        shell.classList.add("drag-shelf-open");
        applyAdaptiveSize(true);
      }
      return;
    }
    shell.classList.remove("drag-shelf-open");
    if (dragSnapshot) {
      endDrop(false);
    } else if (mode === "compact") {
      applyAdaptiveSize();
    }
  });
  if (bridge.onScreenshotAccess) {
    bridge.onScreenshotAccess((access) => {
      screenshotAccess = { blocked: Boolean(access && access.blocked), folder: String((access && access.folder) || ""), toClipboard: Boolean(access && access.toClipboard) };
      if (activeTab === "clips" && !chat && !attachOpen && !dragSnapshot) renderClipsTab();
    });
  }
  bridge.onClipboard((next) => {
    const had = new Set(clips.map((c) => c.id));
    clips = Array.isArray(next) ? next : [];
    // Say that a screenshot arrived, so you don't have to open Clips to check. Ones restored from
    // the last session are older than this and stay quiet.
    if (cfg.notchShowClips !== false && !dragSnapshot
      && clips.some((c) => c.source === "screenshot" && !had.has(c.id) && Date.now() - Date.parse(c.copiedAt) < 10000)) {
      showCaptureNotice("Screenshot saved to Clips");
    }
    if (copiedId && !clips.some((c) => c.id === copiedId)) copiedId = null;
    for (const id of selectedClips) if (!clips.some((clip) => clip.id === id)) selectedClips.delete(id);
    if (!selectedClips.size) clipTargets = false;
    if (attachOpen) {
      attachIds = attachIds.filter((id) => clips.some((clip) => clip.id === id));
      if (attachIds.length) setHtml(attachChip, attachChipHtml());
      else closeAttach();
    }
    if (chat) renderChat();
    if (activeTab === "clips" && !chat && !attachOpen && !dragSnapshot) {
      renderTabs();
      renderClipsTab();
    }
  });
  bridge.onMeta((meta) => {
    if (meta && meta.toggle && mode === "expanded" && chat) return setMode("compact");
    const match = meta && meta.threadId ? notchThreads().concat(state.threads || []).find((t) => t.id === meta.threadId) : null;
    const env = meta && (meta.environmentId || (match && match.environmentId));
    if (env && meta.threadId) openChat(env, meta.threadId);
    else openCurrentChat();
  });

  // Clicking into another app closes the drawer, unless a message is half written.
  window.addEventListener("blur", (e) => {
    if (e.target !== window) return;
    if (mode === "expanded" && !dragSnapshot && !chat) setMode("compact");
  });

  // Refresh relative times and the loading affordance while the drawer is open.
  setInterval(() => {
    if (mode !== "compact") render();
  }, 15000);
  setInterval(() => {
    if (chat && !dragSnapshot && mode !== "compact") renderChat();
  }, 1000);

  bridge.requestState();
  render();
`;
}
