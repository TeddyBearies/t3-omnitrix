import { notchIconSvg } from "./notchIcons.ts";
import { buildNotchScript } from "./notchScript.ts";
import { buildNotchStyles } from "./notchStyles.ts";

function escapeAttr(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );
}

export function buildNotchOverlayHtml(input: {
  readonly isMacNotch: boolean;
  readonly notchHeight: number;
  readonly cameraWidth: number;
  readonly hotkeyLabel: string;
}): string {
  const modeClass = input.isMacNotch ? "mode-notch" : "mode-pill";
  const notchH = Math.max(30, Math.min(48, Math.round(input.notchHeight)));
  const camW = Math.max(160, Math.min(240, Math.round(input.cameraWidth)));
  const chatTitle = input.hotkeyLabel
    ? `Chat here (${escapeAttr(input.hotkeyLabel)})`
    : "Chat here";

  const styles = buildNotchStyles({ notchH, camW });
  const script = buildNotchScript({ isMacNotch: input.isMacNotch, notchH, camW });

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>T3 Omnitrix Notch</title>
<style>${styles}</style>
</head>
<body class="${modeClass} motion-fluid">
  <div class="canvas">
    <div class="wrap" id="wrap">
      <svg class="ear" viewBox="0 0 12 12" aria-hidden="true"><path d="M12 0H0C6.627 0 12 5.373 12 12V0Z" fill="#000000"/></svg>
      <div class="shell" id="shell" role="region" aria-label="T3 Omnitrix">
        <div class="notch-band" id="notchBand" role="button" tabindex="-1" aria-label="Open Omnitrix drawer">
          <div class="wing-left">
            <div class="emblem" id="emblem">
              <svg class="progress-arc" viewBox="0 0 26 26" fill="none" aria-hidden="true">
                <circle cx="13" cy="13" r="11.5" stroke="#34D399" stroke-width="1.6" stroke-dasharray="18 54" stroke-linecap="round"/>
              </svg>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M8.6 4.2A8.2 8.2 0 0 0 8.6 19.8" stroke="#D7E0DC" stroke-width="1.8" stroke-linecap="round"/>
                <path d="M15.4 4.2A8.2 8.2 0 0 1 15.4 19.8" stroke="#D7E0DC" stroke-width="1.8" stroke-linecap="round"/>
                <path d="M8.5 6.8A6.5 6.5 0 0 1 15.5 6.8L12.9 11.4H11.1L8.5 6.8Z" fill="#10B981" id="coreTop"/>
                <path d="M11.1 12.6H12.9L15.5 17.2A6.5 6.5 0 0 1 8.5 17.2L11.1 12.6Z" fill="#10B981" id="coreBot"/>
              </svg>
            </div>
            <span class="pill-headline" id="pillHeadline">T3 Omnitrix</span>
          </div>
          <div class="camera-gap"></div>
          <div class="wing-right" id="wingRight">
            <span class="wing-chip">0</span>
          </div>
        </div>

        <div class="peek-chin" id="peekChin">
          <div id="peekLogo"></div>
          <div class="peek-meta">
            <span class="peek-title" id="peekTitle">T3 Omnitrix</span>
            <span class="peek-sub" id="peekSub">Click to open</span>
          </div>
          <button class="peek-cta" id="peekCta" type="button">Open</button>
        </div>

        <div class="drag-shelf" id="dragShelf" data-drop="clips" aria-live="polite">
          <span class="drag-shelf-pill">${notchIconSvg("file-up", 14)}<span id="dragShelfLabel">Drop to Omnitrix</span></span>
        </div>

        <div class="drop-landing">
          <span id="dropNotice" role="status">Save to Clips</span>
          <button id="chooseDropDestination" type="button" hidden>Choose another thread</button>
          <button id="undoDrop" type="button" hidden>Undo</button>
        </div>

        <div class="drawer" id="drawer">
          <div class="drawer-head">
            <div class="tabs" role="tablist">
              <button type="button" class="tab active" role="tab" data-tab="threads">Threads <span class="tab-count"></span></button>
              <button type="button" class="tab" role="tab" data-tab="prs">PRs <span class="tab-count"></span></button>
              <button type="button" class="tab" role="tab" data-tab="usage">Usage</button>
              <button type="button" class="tab" role="tab" data-tab="clips">Clips</button>
            </div>
          </div>

          <div class="drawer-notice" id="drawerNotice" role="status" hidden>
            <span id="drawerNoticeText"></span>
            <button type="button" id="drawerNoticeChoose" hidden>Choose another thread</button>
            <button type="button" id="drawerNoticeUndo" hidden>Undo</button>
          </div>

          <div class="tab-tools" id="tabTools">
            <div class="search-row">
              <label class="field">${notchIconSvg("search", 14)}<input id="clipSearch" type="search" placeholder="Search clips" aria-label="Search clips" autocomplete="off" spellcheck="false" /><kbd>/</kbd></label>
              <div class="clip-views" id="clipViews" role="radiogroup" aria-label="Clips layout">
                <button type="button" role="radio" data-clip-view="grid" aria-checked="false" title="Grid · big previews" aria-label="Grid with big previews">${notchIconSvg("layout-grid", 14)}</button>
                <button type="button" role="radio" data-clip-view="comfy" aria-checked="true" title="List · small previews" aria-label="List with small previews">${notchIconSvg("layout-list", 14)}</button>
                <button type="button" role="radio" data-clip-view="compact" aria-checked="false" title="Compact · icons only" aria-label="Compact list, icons only">${notchIconSvg("list", 14)}</button>
              </div>
              <button type="button" class="square-btn" id="openScreenshotsBtn" title="Open Screenshots folder" aria-label="Open Screenshots folder">${notchIconSvg("folder", 14)}</button>
            </div>
            <div class="clip-filters" id="clipFilters" role="group" aria-label="Filter clips">
              <button type="button" class="clip-filter active" data-clip-filter="all" aria-pressed="true">All</button>
              <button type="button" class="clip-filter" data-clip-filter="screenshots" aria-pressed="false">Screenshots</button>
              <button type="button" class="clip-filter" data-clip-filter="images" aria-pressed="false">Images</button>
              <button type="button" class="clip-filter" data-clip-filter="text" aria-pressed="false">Text</button>
              <button type="button" class="clip-filter" data-clip-filter="files" aria-pressed="false">Files</button>
              <button type="button" class="clip-filter" data-clip-filter="pinned" aria-pressed="false">Pinned</button>
            </div>
          </div>
          <div class="thread-tools" id="threadTools" hidden>
            <div class="search-row">
              <label class="field">${notchIconSvg("search", 14)}<input id="threadSearch" type="search" aria-label="Search threads" placeholder="Search threads" autocomplete="off" spellcheck="false" /><kbd>/</kbd></label>
              <button type="button" class="square-btn" id="threadFilterBtn" aria-label="Filter threads" title="Filter by status or project" aria-haspopup="dialog" aria-expanded="false" aria-controls="filterPopover">${notchIconSvg("list-filter", 15)}</button>
            </div>
            <div class="filter-chips" id="filterChips" aria-label="Active filters"></div>
            <button type="button" class="link-btn" id="allRequests" hidden>Show all requests</button>
          </div>
          <div class="tab-body" id="tabBody" role="tabpanel"></div>

          <div class="chat-view" id="chatView" data-drop="thread">
            <div class="chat-head">
              <button type="button" class="icon-btn" id="chatBack" title="Back (Esc)" aria-label="Back to Threads">${notchIconSvg("chevron-left", 16)}</button>
              <span id="chatLogo"></span>
              <div class="chat-head-meta">
                <span class="chat-title" id="chatTitle"></span>
                <span class="chat-meta" id="chatMeta"></span>
              </div>
              <button type="button" class="pill-stop" id="chatStop" hidden title="Stop current run">${notchIconSvg("square", 11)}Stop</button>
              <button type="button" class="icon-btn" id="chatOpen" title="Open in T3" aria-label="Open in T3">${notchIconSvg("arrow-up-right", 15)}</button>
            </div>
            <select class="chat-project" id="chatProject" aria-label="Project"></select>
            <div class="chat-stage">
              <div class="chat-messages" id="chatMessages" aria-live="polite"></div>
              <button id="chatLatest" type="button" hidden>${notchIconSvg("arrow-down", 13)}Jump to latest</button>
            </div>
            <div id="chatNotice" class="chat-notice" role="status" hidden></div>
            <div id="chatActionDock" class="chat-action-dock" hidden></div>
            <div id="chatAttachments" class="chat-attachments"></div>
            <div class="chat-compose">
              <div id="chatClipPicker" class="chat-clip-picker" role="menu" aria-label="Attach" hidden></div>
              <form class="chat-form" id="chatForm">
                <button type="button" class="chat-clip-btn" id="chatClipsBtn" title="Attach a clip or file" aria-label="Attach" aria-haspopup="menu" aria-expanded="false">${notchIconSvg("plus", 16)}</button>
                <textarea id="chatInput" rows="1" autocomplete="off" spellcheck="true" aria-label="Message" title="Enter to send · Shift+Enter for a new line · Esc to go back"></textarea>
                <button type="button" class="chat-enhance-btn" id="chatEnhance" title="Enhance prompt (⌘⇧E)" aria-label="Enhance prompt">${notchIconSvg("wand-sparkles", 14)}</button>
                <button type="submit" id="chatSend" title="Send (Enter)" aria-label="Send">${notchIconSvg("arrow-up", 15)}</button>
              </form>
              <input type="file" id="chatFileInput" multiple hidden tabindex="-1" aria-hidden="true" />
            </div>
            <div class="chat-resize" id="chatResize" role="separator" aria-orientation="horizontal" aria-label="Resize chat" title="Drag to resize · ↑↓ with the keyboard" tabindex="0"><span></span></div>
          </div>

          <div class="attach-view" id="attachView" hidden>
            <div class="attach-head">
              <button type="button" class="icon-btn" id="attachBack" title="Back (Esc)" aria-label="Back">${notchIconSvg("chevron-left", 16)}</button>
              <span class="attach-title">Attach to</span>
              <span class="attach-chip" id="attachChip"></span>
            </div>
            <label class="field">${notchIconSvg("search", 14)}<input id="attachSearch" type="search" placeholder="Search threads or projects" aria-label="Search threads or projects" autocomplete="off" spellcheck="false" aria-controls="attachList" /></label>
            <div class="attach-list" id="attachList" role="listbox" aria-label="Threads"></div>
            <div class="attach-foot">
              <button type="button" class="link-btn" id="attachNew">${notchIconSvg("plus", 13)}New draft</button>
              <span class="key-hints"><kbd>${notchIconSvg("arrow-up", 11)}${notchIconSvg("arrow-down", 11)}</kbd> move <kbd>${notchIconSvg("corner-down-left", 11)}</kbd> attach <kbd>esc</kbd> back</span>
            </div>
          </div>

          <div class="popover" id="filterPopover" role="dialog" aria-label="Filters" hidden></div>
          <div class="row-menu" id="rowMenu" role="menu" aria-label="Thread actions" hidden></div>

          <div class="footer-tiles">
            <button type="button" class="tile" data-tile="new-thread" data-drop="thread" title="Start a new thread, or drop files here">${notchIconSvg("message-square-plus", 15)}New</button>
            <button type="button" class="tile" data-tile="quick-chat" title="${chatTitle}">${notchIconSvg("message-circle", 15)}Chat</button>
            <button type="button" class="tile" data-tile="next-waiting" title="Jump to the thread waiting on you">${notchIconSvg("bell", 15)}<span class="tile-label">Waiting</span></button>
            <button type="button" class="tile" data-tile="settings" title="Omnitrix Settings">${notchIconSvg("settings", 15)}Settings</button>
          </div>
        </div>
      </div>
      <svg class="ear" viewBox="0 0 12 12" aria-hidden="true"><path d="M0 0H12C5.373 0 0 5.373 0 12V0Z" fill="#000000"/></svg>
    </div>
  </div>
<script>${script}</script>
</body>
</html>`;
}
