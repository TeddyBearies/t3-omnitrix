export function buildNotchStyles(input: {
  readonly notchH: number;
  readonly camW: number;
}): string {
  return `
  :root {
    --notch-h: ${input.notchH}px;
    --cam-w: ${input.camW}px;
    --emerald: #10B981;
    --emerald-bright: #34D399;
    --emerald-glow: rgba(16, 185, 129, 0.48);
    --amber: #F59E0B;
    --amber-glow: rgba(245, 158, 11, 0.44);
    --rose: #F43F5E;
    --obsidian: #000000;
    --text: #F2F5F3;
    --muted: rgba(242, 245, 243, 0.56);
    --border: rgba(255, 255, 255, 0.085);
    /* True damped harmonic oscillator springs matching Apple Dynamic Island physics */
    --spring-open: linear(0.0000 0.0%, 0.0767 5.0%, 0.2426 10.0%, 0.4304 15.0%, 0.6034 20.0%, 0.7452 25.0%, 0.8517 30.0%, 0.9257 35.0%, 0.9732 40.0%, 1.0008 45.0%, 1.0146 50.0%, 1.0196 55.0%, 1.0193 60.0%, 1.0166 65.0%, 1.0129 70.0%, 1.0093 75.0%, 1.0062 80.0%, 1.0038 85.0%, 1.0020 90.0%, 1.0009 95.0%, 1.0000 100.0%);
    --spring-close: linear(0.0000 0.0%, 0.0915 6.3%, 0.2724 12.5%, 0.4604 18.8%, 0.6214 25.0%, 0.7460 31.3%, 0.8362 37.5%, 0.8983 43.8%, 0.9394 50.0%, 0.9654 56.3%, 0.9814 62.5%, 0.9907 68.8%, 0.9959 75.0%, 0.9986 81.3%, 1.0000 87.5%, 1.0005 93.8%, 1.0000 100.0%);
    --spring: linear(0.0000 0.0%, 0.1053 6.3%, 0.3123 12.5%, 0.5229 18.8%, 0.6964 25.0%, 0.8229 31.3%, 0.9071 37.5%, 0.9585 43.8%, 0.9871 50.0%, 1.0011 56.3%, 1.0067 62.5%, 1.0077 68.8%, 1.0067 75.0%, 1.0051 81.3%, 1.0035 87.5%, 1.0022 93.8%, 1.0000 100.0%);
    --dur-open: 540ms;
    --dur-close: 360ms;
    --dur: 360ms;
    --dur-fast: 165ms;
  }
  body.motion-snappy {
    --spring-open: cubic-bezier(0.22, 1, 0.36, 1);
    --spring-close: cubic-bezier(0.32, 0.72, 0, 1);
    --spring: cubic-bezier(0.22, 1, 0.36, 1);
    --dur-open: 320ms;
    --dur-close: 230ms;
    --dur: 240ms;
    --dur-fast: 140ms;
  }
  body.motion-minimal {
    --spring-open: ease-out;
    --spring-close: ease-out;
    --spring: ease-out;
    --dur-open: 150ms;
    --dur-close: 130ms;
    --dur: 140ms;
    --dur-fast: 110ms;
  }
  [hidden] { display: none !important; }
  @keyframes omniTesterPulse {
    0% { opacity: 0.72; transform: scale(0.985); }
    50% { opacity: 1; transform: scale(1.015); }
    100% { opacity: 1; transform: scale(1); }
  }
  .tester-pulse {
    animation: omniTesterPulse 350ms cubic-bezier(0.22, 1, 0.36, 1) 1;
  }
  @media (prefers-reduced-motion: reduce) {
    .tester-pulse { animation: none; }
  }
  .drop-landing {
    display: none; align-items: center; justify-content: center; gap: 8px;
    position: absolute; z-index: 5; inset: var(--notch-h) 0 auto;
    height: 24px; font-size: 10px; color: #a7f3d0; background: #0a1410;
    border-top: 1px solid rgba(52, 211, 153, 0.2);
  }
  .drag-shelf {
    display: flex; align-items: center; justify-content: center;
    position: absolute; z-index: 4; inset: var(--notch-h) 0 auto;
    height: 44px; padding: 6px 10px 8px;
    opacity: 0; transform: translateY(-6px) scale(0.97); pointer-events: none;
    transition: opacity var(--dur-fast) ease, transform var(--dur) var(--spring);
  }
  .shell.drag-shelf-open:not(.expanded):not(.peek) .drag-shelf {
    opacity: 1; transform: translateY(0) scale(1); pointer-events: auto;
  }
  .drag-shelf-pill {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    width: 100%; height: 100%; padding: 0 12px; border-radius: 10px;
    border: 1px dashed rgba(52, 211, 153, 0.45);
    background: rgba(16, 185, 129, 0.1);
    color: #a7f3d0; font-size: 11.5px; font-weight: 600; letter-spacing: -0.01em;
    box-shadow: inset 0 0 18px rgba(16, 185, 129, 0.08);
  }
  .shell.drag-over:not(.peek):not(.expanded) .drop-landing {
    inset: 0; height: 100%; z-index: 6; border-top: 0;
    background: rgba(7, 20, 14, 0.96); font-weight: 600;
  }
  .shell.drag-over .drop-landing,
  .shell.capture-notice .drop-landing { display: flex; }
  .shell.drag-over .drop-landing { pointer-events: none; }
  .shell.resizing { transition: none; }
  .drop-landing button {
    background: #153026; color: #a7f3d0; border: 0; border-radius: 6px;
    padding: 2px 7px; font: inherit; cursor: pointer;
  }
  #dropNotice { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .drop-landing button { flex-shrink: 0; }
  .ico { display: block; flex-shrink: 0; }
  /* One focus ring everywhere: 1px green plus a soft glow, never the system orange. */
  button:focus-visible, [tabindex]:focus-visible, select:focus-visible, summary:focus-visible {
    outline: none; box-shadow: 0 0 0 1px #34D399, 0 0 0 3px rgba(52, 211, 153, 0.22);
  }
  textarea:focus-visible, input:focus-visible { outline: none; }
  .thread-section-label {
    padding: 7px 3px 2px; color: #a7f3d0; font-size: 11px; font-weight: 600;
  }
  .drawer.chatting .drawer-head, .drawer.chatting .thread-tools, .drawer.chatting .footer-tiles,
  .drawer.chatting .drawer-notice { display: none; }
  .drawer.attaching .drawer-head, .drawer.attaching .tab-tools, .drawer.attaching .thread-tools,
  .drawer.attaching .tab-body, .drawer.attaching .footer-tiles, .drawer.attaching .chat-view,
  .drawer.attaching .drawer-notice { display: none; }

  /* Search field + one filter button; filters show as chips only while they are on. */
  .thread-tools { display: flex; flex-direction: column; gap: 6px; padding-bottom: 6px; }
  .search-row { display: flex; gap: 6px; }
  .field {
    flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; height: 32px; padding: 0 10px;
    background: #101412; border: 1px solid #232b27; border-radius: 10px; color: #7d8681;
    transition: border-color var(--dur-fast) ease, box-shadow var(--dur-fast) ease, color var(--dur-fast) ease;
  }
  .field:focus-within { border-color: #34D399; box-shadow: 0 0 0 2px rgba(52, 211, 153, 0.18); color: var(--text); }
  .field input {
    flex: 1; min-width: 0; background: transparent; border: 0; outline: none; color: var(--text);
    font: inherit; font-size: 12px; user-select: text; -webkit-user-select: text;
  }
  .field input::placeholder { color: #7d8681; }
  .field input::-webkit-search-cancel-button { display: none; }
  .field kbd, .key-hints kbd, .row-menu kbd, .enter-key {
    display: inline-flex; align-items: center; gap: 1px; font: inherit; font-size: 10px; color: #8b948f;
    border: 1px solid #2a332f; border-radius: 5px; padding: 0 5px; line-height: 16px;
  }
  .field:focus-within kbd, .field:has(input:not(:placeholder-shown)) kbd { display: none; }
  .square-btn {
    width: 32px; height: 32px; flex-shrink: 0; display: grid; place-items: center; cursor: pointer;
    background: #101412; border: 1px solid #232b27; border-radius: 10px; color: #aab3ae;
    transition: border-color var(--dur-fast) ease, color var(--dur-fast) ease, background var(--dur-fast) ease;
  }
  .square-btn:hover { background: #151b18; color: var(--text); }
  .square-btn.active, .square-btn[aria-expanded="true"] { border-color: #2C6B52; color: #6EE7B7; }
  .filter-chips { display: flex; flex-wrap: wrap; gap: 5px; }
  .filter-chips:empty { display: none; }
  .chip {
    display: inline-flex; align-items: center; gap: 5px; max-width: 100%; min-width: 0;
    padding: 3px 6px 3px 9px; border-radius: 999px; font-size: 11px; color: #A7F3D0;
    background: #12251D; border: 1px solid #2C6B52;
  }
  .filter-chips .chip, .chip.enter { animation: chipIn var(--dur) var(--spring) both; }
  .chip.leaving { animation: chipOut 140ms ease forwards; pointer-events: none; }
  .chip > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chip button {
    border: 0; background: transparent; color: inherit; display: grid; place-items: center;
    width: 16px; height: 16px; border-radius: 999px; cursor: pointer; flex-shrink: 0; opacity: 0.8;
  }
  .chip button:hover { opacity: 1; background: rgba(255, 255, 255, 0.1); }
  .chip img { width: 14px; height: 14px; border-radius: 3px; object-fit: cover; }
  .chip.error { color: #FDA4AF; background: rgba(244, 63, 94, 0.12); border-color: rgba(244, 63, 94, 0.5); }
  .chip-err { font-size: 10px; opacity: 0.9; }
  .link-btn {
    display: inline-flex; align-items: center; gap: 5px; align-self: flex-start; border: 0; background: transparent;
    color: #6EE7B7; font: inherit; font-size: 11px; cursor: pointer; padding: 2px 4px; border-radius: 6px;
  }
  .link-btn:hover { color: #A7F3D0; }

  /* Floating surfaces live in the drawer, outside the scrolling list, so nothing clips them. */
  .popover, .row-menu, .chat-clip-picker {
    position: absolute; z-index: 20; padding: 4px; background: #161b19; border: 1px solid #2c3531; border-radius: 11px;
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.6); transform-origin: top right;
    animation: popIn var(--dur) var(--spring) both;
  }
  .popover.flipped, .row-menu.flipped { transform-origin: bottom right; animation-name: popInUp; }
  .row-menu { width: 190px; }
  .popover { width: 214px; max-height: 250px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
  .pop-sec { padding: 6px 8px 2px; font-size: 10px; font-weight: 600; color: #7d8681; }
  .row-menu button, .pop-opt, .chat-clip-picker button {
    display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 8px; border: 0; border-radius: 7px;
    background: transparent; color: var(--text); font: inherit; font-size: 11.5px; text-align: left; cursor: pointer;
    transition: background var(--dur-fast) ease;
  }
  .row-menu button > span, .pop-opt > span, .chat-clip-picker .clip-pick-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row-menu button:hover, .pop-opt:hover, .chat-clip-picker button:hover,
  .row-menu button:focus-visible, .pop-opt:focus-visible, .chat-clip-picker button:focus-visible { background: #12251D; }
  .pop-opt.on { color: #A7F3D0; }
  .menu-sep { height: 1px; background: #252d2a; margin: 4px 6px; }
  .chat-clip-picker .clip-pick-state { color: #6EE7B7; flex-shrink: 0; width: 14px; }

  /* Attach picker (full drawer view) */
  .attach-view { display: none; flex-direction: column; gap: 8px; }
  .drawer.attaching .attach-view { display: flex; animation: viewIn var(--dur) var(--spring) both; }
  .attach-head { display: flex; align-items: center; gap: 8px; font-size: 12.5px; font-weight: 600; min-width: 0; }
  .attach-chip {
    margin-left: auto; min-width: 0; max-width: 58%; display: flex; align-items: center; gap: 5px;
    background: #141917; border-radius: 7px; padding: 3px 7px; font-size: 10.5px; font-weight: 500; color: #c6cfca;
  }
  .attach-chip img { width: 14px; height: 14px; border-radius: 3px; object-fit: cover; flex-shrink: 0; }
  .attach-chip-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .attach-list { display: flex; flex-direction: column; gap: 1px; max-height: 262px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
  .sec { padding: 6px 4px 2px; font-size: 10px; font-weight: 600; color: #7d8681; }
  .it {
    display: flex; align-items: center; gap: 9px; min-width: 0; padding: 6px 8px; border-radius: 9px; cursor: pointer;
    transition: background var(--dur-fast) ease;
  }
  .it.sel { background: #12251D; }
  .it .tx { min-width: 0; flex: 1; }
  .it .tx b { display: block; font-size: 12px; font-weight: 550; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .it .tx span { display: block; font-size: 10.5px; color: #7d8681; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .attach-foot {
    display: flex; align-items: center; justify-content: space-between; gap: 6px; padding-top: 8px;
    border-top: 1px solid var(--border); color: #8b948f; font-size: 11px;
  }
  .key-hints { display: inline-flex; align-items: center; gap: 4px; }
  .key-hints kbd { margin-left: 3px; }

  /* Message under the drawer head after a drop (Saved to Clips, Undo, Choose another thread). */
  .drawer-notice {
    display: flex; align-items: center; gap: 8px; margin-bottom: 6px; padding: 6px 10px; border-radius: 9px;
    background: #12251D; border: 1px solid #2C6B52; color: #A7F3D0; font-size: 11px;
    animation: viewIn var(--dur) var(--spring) both;
  }
  .drawer-notice > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .drawer-notice button { border: 0; background: transparent; color: #6EE7B7; font: inherit; font-size: 11px; font-weight: 600; cursor: pointer; text-decoration: underline; }

  @keyframes popIn { from { opacity: 0; transform: translateY(-5px) scale(0.96); filter: blur(2px); } to { opacity: 1; transform: none; filter: blur(0); } }
  @keyframes popInUp { from { opacity: 0; transform: translateY(5px) scale(0.96); filter: blur(2px); } to { opacity: 1; transform: none; filter: blur(0); } }
  @keyframes viewIn { from { opacity: 0; transform: translateY(6px) scale(0.985); filter: blur(3px); } to { opacity: 1; transform: none; filter: blur(0); } }
  @keyframes tabFadeIn { from { opacity: 0; transform: translateY(5px); filter: blur(2px); } to { opacity: 1; transform: none; filter: blur(0); } }
  @keyframes chipIn { from { opacity: 0; transform: scale(0.86); } to { opacity: 1; transform: none; } }
  @keyframes chipOut { to { opacity: 0; transform: scale(0.86); } }
  body.motion-minimal .peek-chin, body.motion-minimal .drawer { filter: none !important; }
  body.motion-minimal .emblem, body.motion-minimal .progress-arc,
  body.motion-minimal .wave i, body.motion-minimal .typing i { animation: none !important; }
  * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; -webkit-user-select: none; }
  html, body {
    width: 100%; height: 100%; overflow: hidden; background: transparent;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif;
    color: var(--text);
  }
  .canvas {
    width: 100%; height: 100%;
    display: flex; justify-content: center; align-items: flex-start;
    pointer-events: none;
  }
  .wrap {
    position: relative; display: flex; align-items: flex-start; justify-content: center;
    pointer-events: none;
  }
  .ear {
    width: 12px; height: 12px; display: block; flex-shrink: 0; pointer-events: none;
    transition: opacity var(--dur-fast) ease;
  }
  .mode-pill .ear { display: none; }

  .shell {
    pointer-events: auto;
    background: var(--obsidian);
    border-radius: 0 0 18px 18px;
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.58);
    overflow: hidden;
    width: var(--shell-w, 260px);
    height: var(--shell-h, var(--notch-h));
    position: relative;
    contain: layout paint;
    will-change: width, height;
    transition:
      width var(--dur-close) var(--spring-close),
      height var(--dur-close) var(--spring-close),
      border-radius var(--dur-close) ease,
      box-shadow 220ms ease;
  }
  .shell.peek, .shell.expanded, .shell.drag-shelf-open {
    transition:
      width var(--dur-open) var(--spring-open),
      height var(--dur-open) var(--spring-open),
      border-radius var(--dur-open) ease,
      box-shadow 240ms ease;
  }
  /* The compact window hugs the shell, so any outer shadow would be clipped into a hard-edged box. */
  .shell:not(.peek):not(.expanded):not(.drag-over) { box-shadow: none; }
  .shell::after {
    content: "";
    position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
    box-shadow: inset 0 -1px 0 rgba(16, 185, 129, 0.22);
    opacity: 0; transition: opacity 220ms ease, box-shadow 220ms ease;
  }
  .shell.peek::after, .shell.expanded::after { opacity: 0.72; }
  .shell.waiting.peek::after, .shell.waiting.expanded::after {
    box-shadow: inset 0 -1px 0 rgba(245, 158, 11, 0.45); opacity: 1;
  }
  .shell.waiting.question-only.peek::after, .shell.waiting.question-only.expanded::after {
    box-shadow: inset 0 -1px 0 rgba(167, 139, 250, 0.48); opacity: 1;
  }
  /* Shadows stay well inside the open canvas (77px each side, 74px below), so they never clip. */
  .shell.drag-over {
    box-shadow: 0 12px 26px rgba(16, 185, 129, 0.26), 0 0 0 1.5px rgba(52, 211, 153, 0.85);
  }
  .shell.drag-over:not(.peek):not(.expanded) {
    box-shadow: inset 0 0 18px rgba(16, 185, 129, 0.24), 0 0 0 1.5px rgba(52, 211, 153, 0.85);
  }
  .shell.peek {
    border-radius: 0 0 22px 22px;
    box-shadow: 0 12px 26px rgba(0, 0, 0, 0.56), 0 0 0 0.5px rgba(255, 255, 255, 0.09);
  }
  .shell.expanded {
    border-radius: 0 0 26px 26px;
    box-shadow: 0 14px 28px rgba(0, 0, 0, 0.58), 0 0 0 0.5px rgba(16, 185, 129, 0.26);
  }
  /* Tight chat window hugs the shell (+12px ears, 0px bottom), so suppress outer blur that would clip into a side band. */
  .shell.expanded.chat-tight {
    box-shadow: 0 0 0 0.5px rgba(16, 185, 129, 0.34), inset 0 0 0 0.5px rgba(255, 255, 255, 0.08);
  }
  .mode-pill .shell {
    margin-top: 6px;
    border-radius: 999px;
    background: rgba(7, 10, 8, 0.96);
    border: 1px solid rgba(255, 255, 255, 0.1);
  }
  .mode-pill .shell.peek { border-radius: 22px; }
  .mode-pill .shell.expanded { border-radius: 24px; }

  .notch-band {
    height: var(--notch-h);
    display: flex; align-items: center; justify-content: space-between;
    padding: 0 11px; cursor: pointer; position: relative;
  }
  /* Lock the MacBook notch wings to the fixed center camera so the left Omnitrix icon never jumps when right-wing badges or drawer width change. */
  .mode-notch .notch-band {
    display: grid;
    grid-template-columns: 1fr var(--cam-w) 1fr;
    align-items: center;
    padding: 0 9px;
  }
  .mode-pill .notch-band { height: 34px; padding: 0 14px; }
  .wing-left, .wing-right {
    display: flex; align-items: center; gap: 6px; min-width: 44px; z-index: 2;
  }
  .wing-right { justify-content: flex-end; }
  .mode-notch .wing-left {
    justify-content: flex-end;
    padding-right: 9px;
    min-width: 0;
  }
  .mode-notch .wing-right {
    justify-content: flex-start;
    padding-left: 9px;
    min-width: 0;
  }
  .camera-gap { width: var(--cam-w); height: 100%; flex-shrink: 0; }
  .mode-pill .camera-gap { display: none; }

  .pill-headline {
    display: none; font-size: 11.5px; font-weight: 560; color: rgba(242, 245, 243, 0.92);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 170px; margin-left: 4px;
  }
  .mode-pill .pill-headline { display: block; }

  .emblem {
    width: 21px; height: 21px; border-radius: 999px; display: grid; place-items: center;
    position: relative; background: rgba(16, 185, 129, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.14);
    transition: border-color 220ms ease, box-shadow 220ms ease, transform 240ms var(--spring);
  }
  .shell:hover .emblem { transform: scale(1.06); }
  .emblem.running { border-color: rgba(16, 185, 129, 0.78); box-shadow: 0 0 6px rgba(16, 185, 129, 0.34); }
  .emblem.waiting { border-color: rgba(245, 158, 11, 0.85); box-shadow: 0 0 5px rgba(245, 158, 11, 0.34); animation: omniNotchPulse 1.8s ease-in-out infinite; }
  .emblem.question { border-color: rgba(167, 139, 250, 0.88); box-shadow: 0 0 5px rgba(167, 139, 250, 0.34); animation: omniQuestionPulse 1.8s ease-in-out infinite; }
  .progress-arc { position: absolute; inset: -2px; pointer-events: none; opacity: 0; transition: opacity 200ms ease; }
  .emblem.running .progress-arc { opacity: 1; animation: omniSpin 1.3s linear infinite; }

  @keyframes omniSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  @keyframes omniNotchPulse { 0%, 100% { box-shadow: 0 0 3px rgba(245,158,11,0.28); } 50% { box-shadow: 0 0 7px rgba(245,158,11,0.54); } }
  @keyframes omniQuestionPulse { 0%, 100% { box-shadow: 0 0 3px rgba(167,139,250,0.28); } 50% { box-shadow: 0 0 7px rgba(167,139,250,0.54); } }
  @keyframes digitTick { 0% { opacity: 0; transform: translateY(5px); } 100% { opacity: 1; transform: translateY(0); } }
  @keyframes rowSlideIn { 0% { opacity: 0; transform: translateY(6px); } 100% { opacity: 1; transform: translateY(0); } }

  .wing-chip {
    height: 20px; font-size: 10.5px; font-weight: 600; padding: 0 7px; border-radius: 999px;
    display: inline-flex; align-items: center; gap: 4.5px; line-height: 1;
    background: rgba(255, 255, 255, 0.08); border: 1px solid transparent;
    color: rgba(242, 245, 243, 0.82); white-space: nowrap;
  }
  .wing-chip.running { background: rgba(16, 185, 129, 0.16); border-color: rgba(16, 185, 129, 0.3); color: var(--emerald-bright); }
  .wing-chip.waiting { background: rgba(245, 158, 11, 0.14); border-color: rgba(245, 158, 11, 0.34); color: #FCD34D; }
  .wing-chip.question { background: rgba(167, 139, 250, 0.14); border-color: rgba(167, 139, 250, 0.36); color: #DDD6FE; }
  .wing-chip.unseen { background: rgba(56, 189, 248, 0.15); border-color: rgba(56, 189, 248, 0.3); color: #7DD3FC; }
  .wing-chip.idle { background: transparent; color: rgba(242, 245, 243, 0.48); padding: 0 4px; }
  .wing-dot { width: 5px; height: 5px; border-radius: 999px; background: currentColor; flex-shrink: 0; }
  .digit { display: inline-block; font-variant-numeric: tabular-nums; animation: digitTick 220ms ease-out; }

  .wave { display: inline-flex; align-items: flex-end; gap: 1.5px; height: 9px; }
  .wave i { display: block; width: 2px; border-radius: 2px; background: var(--emerald-bright); animation: omniWave 0.9s ease-in-out infinite; }
  .wave i:nth-child(1) { height: 4px; animation-delay: 0ms; }
  .wave i:nth-child(2) { height: 9px; animation-delay: 140ms; }
  .wave i:nth-child(3) { height: 5px; animation-delay: 280ms; }
  @keyframes omniWave { 0%, 100% { transform: scaleY(0.4); opacity: 0.6; } 50% { transform: scaleY(1); opacity: 1; } }

  /* Real Project Logo Squircle (used in compact wing, peek chin, and drawer rows) */
  .proj-logo {
    position: relative;
    width: 24px; height: 24px; border-radius: 7px; flex-shrink: 0;
    display: grid; place-items: center; font-size: 10.5px; font-weight: 700;
    background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.12);
    overflow: visible;
  }
  .proj-logo.xs { width: 15px; height: 15px; border-radius: 4px; font-size: 7.5px; }
  .proj-logo.sm { width: 20px; height: 20px; border-radius: 6px; font-size: 9px; }
  .proj-logo img { width: 100%; height: 100%; object-fit: cover; border-radius: inherit; display: block; }
  .status-pip {
    position: absolute; right: -2.5px; bottom: -2.5px;
    width: 8px; height: 8px; border-radius: 999px; border: 1.5px solid #050806;
  }
  .status-pip.running { background: var(--emerald-bright); box-shadow: 0 0 7px var(--emerald-glow); }
  .status-pip.waiting { background: var(--amber); box-shadow: 0 0 7px var(--amber-glow); }
  .status-pip.idle { background: rgba(255, 255, 255, 0.3); }
  .status-pip.error { background: #EF4444; }

  /* Peek chin & drawer use fixed-width centered layers + blur-crossfade so content NEVER reflows or hard-pops during shell morphing. */
  .peek-chin {
    position: absolute; top: var(--notch-h); left: 50%; width: 456px;
    padding: 4px 14px 10px;
    display: flex; align-items: center; gap: 9px;
    cursor: pointer;
    opacity: 0; visibility: hidden; pointer-events: none;
    transform: translate(-50%, -6px) scale(0.965);
    filter: blur(4px);
    will-change: opacity, transform, filter;
    transition:
      opacity 120ms ease,
      transform 220ms var(--spring-close),
      filter 130ms ease,
      visibility 0ms linear 130ms;
  }
  .shell.peek .peek-chin {
    opacity: 1; visibility: visible; pointer-events: auto;
    transform: translate(-50%, 0) scale(1);
    filter: blur(0px);
    transition:
      opacity 230ms ease 65ms,
      transform 420ms var(--spring-open) 35ms,
      filter 240ms ease 55ms,
      visibility 0ms linear 0ms;
  }
  .peek-meta { min-width: 0; flex: 1; display: flex; flex-direction: column; }
  .peek-title { font-size: 11.5px; font-weight: 580; color: rgba(242, 245, 243, 0.95); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .peek-sub { font-size: 10px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .peek-cta {
    border: 1px solid rgba(16, 185, 129, 0.45); background: rgba(16, 185, 129, 0.18);
    color: #6EE7B7; font-size: 10.5px; font-weight: 620; padding: 3.5px 10px;
    border-radius: 999px; cursor: pointer; flex-shrink: 0;
    transition: background 140ms ease, transform 180ms var(--spring);
  }
  .peek-cta:hover { background: rgba(16, 185, 129, 0.3); }
  .peek-cta:active { transform: scale(0.95); }
  .peek-cta.amber {
    border-color: rgba(245, 158, 11, 0.55); background: rgba(245, 158, 11, 0.22); color: #FDE68A;
  }

  /* Drawer content (fixed 486px layout width eliminates text reflow jitter while shell morphs; measured cleanly on frame 0) */
  .drawer {
    position: absolute; top: var(--notch-h); left: 50%; width: 486px;
    padding: 4px 14px 13px;
    opacity: 0; visibility: hidden; pointer-events: none;
    transform: translate(-50%, -10px) scale(0.968);
    filter: blur(5px);
    will-change: opacity, transform, filter;
    transition:
      opacity 115ms ease,
      transform 220ms var(--spring-close),
      filter 125ms ease,
      visibility 0ms linear 125ms;
  }
  .shell.expanded .drawer {
    opacity: 1; visibility: visible; pointer-events: auto;
    transform: translate(-50%, 0) scale(1);
    filter: blur(0px);
    transition:
      opacity 240ms ease 75ms,
      transform 460ms var(--spring-open) 35ms,
      filter 250ms ease 65ms,
      visibility 0ms linear 0ms;
  }
  .mode-pill .peek-chin, .mode-pill .drawer { top: 34px; }
  .drawer-head {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    margin-bottom: 9px; padding-top: 7px; border-top: 1px solid var(--border);
  }
  .tabs {
    display: inline-flex; gap: 2px; background: rgba(255, 255, 255, 0.05);
    padding: 2px; border-radius: 10px; border: 1px solid rgba(255, 255, 255, 0.07);
  }
  .tab {
    border: none; background: transparent; color: var(--muted);
    font-size: 10.5px; font-weight: 600; padding: 3.5px 9px; border-radius: 7.5px; cursor: pointer;
    display: inline-flex; align-items: center; gap: 4px;
    transition: background 180ms ease, color 180ms ease, transform 160ms var(--spring);
  }
  .tab:active { transform: scale(0.96); }
  .tab.active { background: #12251D; color: #6EE7B7; }
  .tab.drag-hover { background: rgba(52, 211, 153, 0.24); color: #ECFDF5; }
  .tab-count { font-size: 9.5px; opacity: 0.72; font-variant-numeric: tabular-nums; }
  .icon-btn {
    width: 26px; height: 26px; border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.1); background: rgba(255, 255, 255, 0.05);
    color: rgba(242, 245, 243, 0.78); display: grid; place-items: center; cursor: pointer;
    transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
  }
  .icon-btn:hover { background: rgba(255, 255, 255, 0.14); color: #fff; border-color: rgba(16, 185, 129, 0.4); }
  .icon-btn.danger:hover { border-color: rgba(244, 63, 94, 0.55); color: #FDA4AF; background: rgba(244, 63, 94, 0.14); }
  .drawer-actions { display: flex; gap: 5px; }

  .tab-body {
    display: flex; flex-direction: column; gap: 4px; max-height: 300px; overflow-y: auto;
    overscroll-behavior: contain;
  }
  .tab-body.tab-switching { animation: tabFadeIn 220ms var(--spring) both; }
  .tab-tools { display: none; flex-direction: column; gap: 6px; margin-bottom: 6px; }
  .tab-tools.shown { display: flex; }
  .drawer.chatting .tab-tools { display: none; }
  .tab-tools .field { height: 30px; }
  .tab-tools .square-btn { width: 30px; height: 30px; }
  .clip-filters { display: flex; flex-wrap: nowrap; gap: 4px; overflow-x: auto; scrollbar-width: none; }
  .clip-filters::-webkit-scrollbar { display: none; }
  .clip-filter {
    flex-shrink: 0; border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 999px;
    background: rgba(255, 255, 255, 0.04); color: var(--muted); cursor: pointer;
    padding: 3px 9px; font: inherit; font-size: 10.5px; font-weight: 500;
    transition: background var(--dur-fast) ease, color var(--dur-fast) ease, border-color var(--dur-fast) ease;
  }
  .clip-filter:hover { background: rgba(255, 255, 255, 0.09); color: var(--text); }
  .clip-filter.active {
    background: rgba(16, 185, 129, 0.18); border-color: rgba(52, 211, 153, 0.5); color: #a7f3d0; font-weight: 600;
  }
  .group-label {
    display: flex; align-items: center; gap: 6px; padding: 4px 4px 2px;
    font-size: 9.5px; font-weight: 650; letter-spacing: 0.05em; text-transform: uppercase; color: var(--muted);
  }
  .thread-card {
    position: relative; border-radius: 9px; background: transparent; border: 1px solid transparent;
    transition: background var(--dur-fast) ease, border-color var(--dur-fast) ease;
  }
  .tab-body.entering .thread-card { animation: rowSlideIn 300ms var(--spring) both; }
  .tab-body.entering .thread-card:nth-child(2) { animation-delay: 18ms; }
  .tab-body.entering .thread-card:nth-child(3) { animation-delay: 36ms; }
  .tab-body.entering .thread-card:nth-child(4) { animation-delay: 54ms; }
  .tab-body.entering .thread-card:nth-child(5) { animation-delay: 72ms; }
  .tab-body.entering .thread-card:nth-child(6) { animation-delay: 90ms; }
  .more-row {
    display: inline-flex; align-items: center; justify-content: center; gap: 4px;
    border: none; background: transparent; color: var(--muted); cursor: pointer;
    font-size: 10.5px; font-weight: 600; padding: 6px; flex-shrink: 0;
  }
  .more-row:hover { color: #6EE7B7; }
  .thread-card:hover, .thread-card.menu-open { background: rgba(255, 255, 255, 0.05); }
  .thread-card.kb-active { background: #12251D; border-color: #2C6B52; }
  .thread-row {
    display: flex; align-items: center; gap: 9px; padding: 6px 9px; cursor: pointer; border-radius: 9px; min-height: 42px;
  }
  .proj-logo.row { width: 22px; height: 22px; border-radius: 6px; font-size: 9.5px; }
  .new-chat-card { display: none; }
  .file-dragging .new-chat-card { display: block; }
  .proj-logo.new-logo { color: #6EE7B7; background: rgba(110, 231, 183, 0.12); border-color: rgba(110, 231, 183, 0.3); }
  .thread-meta { min-width: 0; flex: 1; }
  .thread-name { font-size: 12px; font-weight: 560; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .thread-sub { font-size: 10px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 1px; }
  .thread-sub.waiting { color: #FCD34D; }
  .thread-sub.running { color: #6EE7B7; }
  .thread-sub.error { color: #FDA4AF; }
  .unseen-dot { display: inline-block; width: 6px; height: 6px; border-radius: 999px; background: #38BDF8; margin-right: 5px; vertical-align: 1px; }
  .pr-logo { color: #6EE7B7; }

  .provider-logo { width: 11px; height: 11px; object-fit: contain; vertical-align: -1.5px; margin-right: 4px; flex-shrink: 0; }

  /* Calm right side: relative time at rest, icon-only actions crossfade on hover! */
  .row-right { display: flex; align-items: center; gap: 6px; flex-shrink: 0; position: relative; }
  .row-dot { width: 7px; height: 7px; border-radius: 999px; flex-shrink: 0; background: rgba(255, 255, 255, 0.2); }
  .row-dot.running { background: var(--emerald-bright); box-shadow: 0 0 7px var(--emerald-glow); }
  .row-dot.waiting { background: var(--amber); box-shadow: 0 0 7px var(--amber-glow); }
  .row-dot.error { background: #EF4444; }
  .drop-cue {
    display: none; position: absolute; right: 9px; top: 50%; transform: translateY(-50%); align-items: center; gap: 5px;
    padding: 2px 6px; border-radius: 6px; background: #12251D; color: #6EE7B7; font-size: 10.5px; font-weight: 600; pointer-events: none;
  }
  .row-time {
    font-size: 10px; color: rgba(242, 245, 243, 0.42); font-variant-numeric: tabular-nums;
    transition: opacity 160ms ease, transform 160ms ease;
  }
  .hover-icons {
    position: absolute; right: 13px; top: 50%; transform: translate(4px, -50%);
    display: flex; align-items: center; gap: 3px;
    padding-left: 14px;
    background: linear-gradient(90deg, rgba(13, 17, 15, 0) 0%, #0d110f 22%, #0d110f 100%);
    opacity: 0; pointer-events: none;
    transition: opacity 160ms ease, transform 220ms var(--spring);
  }
  .thread-card.kb-active .hover-icons {
    background: linear-gradient(90deg, rgba(18, 37, 29, 0) 0%, #12251D 22%, #12251D 100%);
  }
  .thread-card:hover .row-time, .thread-card.kb-active .row-time, .thread-card.menu-open .row-time {
    opacity: 0; transform: translateX(-4px); pointer-events: none;
  }
  .thread-card:hover .hover-icons, .thread-card.kb-active .hover-icons, .thread-card.menu-open .hover-icons {
    opacity: 1; transform: translate(0, -50%); pointer-events: auto;
  }
  .hover-icons .icon-btn { width: 24px; height: 24px; border-radius: 7px; }
  .icon-btn.on { background: rgba(255, 255, 255, 0.14); color: #fff; }

  .pill-allow {
    border: 1px solid rgba(16, 185, 129, 0.55); background: rgba(16, 185, 129, 0.22);
    color: #6EE7B7; font-size: 10px; font-weight: 620; padding: 3px 8px; border-radius: 7px; cursor: pointer;
  }
  .pill-allow:hover { background: rgba(16, 185, 129, 0.34); }
  .pill-deny {
    border: 1px solid rgba(244, 63, 94, 0.42); background: rgba(244, 63, 94, 0.16);
    color: #FDA4AF; width: 22px; height: 22px; border-radius: 7px; display: grid; place-items: center; cursor: pointer;
  }

  .chat-view { position: relative; display: none; flex-direction: column; gap: 8px; border-radius: 12px; }
  .drawer.chatting .chat-view { display: flex; animation: viewIn 280ms var(--spring) both; }
  .drawer.chatting .tab-body, .drawer.chatting .footer-tiles { display: none; }
  .chat-head {
    display: flex; align-items: center; gap: 8px;
    padding-bottom: 7px; border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  }
  .chat-head-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .chat-title { font-size: 12.5px; font-weight: 640; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chat-meta { font-size: 10px; color: var(--muted); line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chat-meta.running { color: #6EE7B7; }
  .chat-meta.waiting { color: #FCD34D; }
  .chat-meta.error { color: #FDA4AF; }
  .pill-stop {
    display: inline-flex; align-items: center; gap: 5px;
    border: 1px solid rgba(244, 63, 94, 0.48); background: rgba(244, 63, 94, 0.16);
    color: #FDA4AF; font-size: 10px; font-weight: 620; padding: 3px 8px; border-radius: 7px; cursor: pointer;
    flex-shrink: 0; transition: background 140ms ease;
  }
  .pill-stop svg { fill: currentColor; }
  .pill-stop:hover { background: rgba(244, 63, 94, 0.28); }
  .chat-project {
    background: #0d1310; color: var(--text); border: 1px solid var(--border);
    border-radius: 8px; padding: 6px 8px; font-size: 11px;
  }
  .chat-stage { position: relative; }
  /* The reading area is the user's height (drag the grip under the composer); it eases when changed by keyboard. */
  .chat-messages {
    position: relative; display: flex; flex-direction: column; gap: 12px; min-height: 0;
    height: var(--chat-h, 372px); padding: 10px 6px 8px 2px; overflow-y: auto; overscroll-behavior: contain;
    transition: height var(--dur) var(--spring);
    scrollbar-width: thin; scrollbar-color: rgba(255, 255, 255, 0.16) transparent;
    -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 18px), transparent);
    mask-image: linear-gradient(to bottom, #000 calc(100% - 18px), transparent);
  }
  .chat-view.resizing .chat-messages { transition: none; }
  .chat-view.is-new .chat-messages { height: auto; min-height: 56px; max-height: 140px; }
  .chat-messages::-webkit-scrollbar { width: 4px; }
  .chat-messages::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.16); border-radius: 999px; }
  .chat-messages > * { flex-shrink: 0; }
  .bubble {
    position: relative; max-width: 93%; flex-shrink: 0; padding: 7px 11px; border-radius: 14px;
    font-size: 12px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere;
    user-select: text; -webkit-user-select: text;
    background: rgba(255, 255, 255, 0.048); align-self: flex-start;
  }
  .bubble.user {
    max-width: 86%; align-self: flex-end; border-radius: 14px 14px 4px 14px;
    background: rgba(16, 185, 129, 0.17);
  }
  /* Replies are plain text at full width; only your own messages sit in a bubble. */
  .bubble.assistant {
    max-width: 100%; padding: 0; background: none; border: 0; border-radius: 0;
    font-size: 12.5px; line-height: 1.55; color: #E6ECE9;
  }
  .bubble.md { white-space: normal; }
  .bubble.pending { opacity: 0.65; }
  .bubble.failed { box-shadow: 0 0 0 1px rgba(244, 63, 94, 0.55); }
  .bubble-copy {
    position: absolute; top: 0; right: 0; opacity: 0; pointer-events: none; display: grid; place-items: center;
    width: 22px; height: 22px; border: 1px solid rgba(255, 255, 255, 0.12); background: rgba(10, 14, 12, 0.9);
    color: rgba(242, 245, 243, 0.78); border-radius: 6px; cursor: pointer;
    transition: opacity 140ms ease, border-color 140ms ease, color 140ms ease;
  }
  .bubble:hover .bubble-copy, .bubble-copy:focus-visible, .bubble-copy.copied { opacity: 1; pointer-events: auto; }
  .bubble-copy:hover, .bubble-copy.copied { border-color: rgba(52, 211, 153, 0.55); color: #6EE7B7; }
  .bubble-note { display: block; font-size: 9.5px; color: var(--muted); margin-top: 3px; }
  .bubble-note button { background: none; border: none; color: #6EE7B7; font-size: 9.5px; cursor: pointer; text-decoration: underline; }
  .md-code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px;
    background: rgba(16, 185, 129, 0.11); border: 1px solid rgba(52, 211, 153, 0.18);
    color: #D1FAE5; padding: 0.5px 4px; border-radius: 4px;
  }
  .md-block { margin: 6px 0; }
  .md-block summary { cursor: pointer; font-size: 10px; color: var(--muted); padding: 2px 0; }
  .md-pre {
    margin-top: 3px; padding: 7px 9px; border-radius: 8px;
    background: rgba(0, 0, 0, 0.5); border: 1px solid rgba(255, 255, 255, 0.08);
    overflow-x: auto; white-space: pre; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px; line-height: 1.45;
  }
  .md-h { display: block; margin: 2px 0 6px; font-size: 13px; font-weight: 660; color: #ECFDF5; }
  .md-h:first-child { margin-top: 0; }
  .md-li { display: block; padding-left: 16px; text-indent: -12px; margin: 6px 0; }
  .md-hr { border: 0; border-top: 1px solid rgba(255, 255, 255, 0.1); margin: 7px 0; }
  .md-quote { display: block; color: var(--muted); border-left: 2px solid rgba(52, 211, 153, 0.42); padding-left: 8px; margin: 4px 0; }
  .md-link { text-decoration: underline; text-decoration-color: rgba(110, 231, 183, 0.6); color: #6EE7B7; cursor: pointer; }
  .typing {
    align-self: flex-start; display: inline-flex; align-items: center; gap: 7px;
    padding: 5px 10px; border-radius: 999px;
    background: rgba(16, 185, 129, 0.09); border: 1px solid rgba(52, 211, 153, 0.22);
  }
  .typing-dots { display: inline-flex; align-items: center; gap: 3px; }
  .typing i { width: 4.5px; height: 4.5px; border-radius: 999px; background: var(--emerald-bright); animation: omniWave 1s ease-in-out infinite; }
  .typing i:nth-child(2) { animation-delay: 150ms; }
  .typing i:nth-child(3) { animation-delay: 300ms; }
  .typing-label { font-size: 10.5px; font-weight: 540; color: #A7F3D0; max-width: 240px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chat-approval { display: flex; align-items: center; gap: 6px; padding: 7px 9px; border-radius: 10px; background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.28); font-size: 10.5px; }
  .chat-approval span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Native inline Action & Choice Dock (approvals + structured questions right in the notch) */
  .chat-action-dock {
    display: flex; flex-direction: column; gap: 8px;
    padding: 10px 11px; border-radius: 14px;
    background: #101412; border: 1px solid rgba(167, 139, 250, 0.32);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
    animation: viewIn var(--dur) var(--spring) both;
  }
  .chat-action-dock.is-approval {
    background: #14120d; border-color: rgba(245, 158, 11, 0.34);
  }
  .act-head {
    display: flex; align-items: center; gap: 6px; min-width: 0;
  }
  .act-badge {
    display: inline-flex; align-items: center; gap: 4px;
    font-size: 10px; font-weight: 650; letter-spacing: 0.01em;
    padding: 2px 7px; border-radius: 999px; flex-shrink: 0;
    background: rgba(167, 139, 250, 0.16); color: #DDD6FE;
  }
  .chat-action-dock.is-approval .act-badge {
    background: rgba(245, 158, 11, 0.16); color: #FCD34D;
  }
  .act-tag {
    font-size: 10.5px; font-weight: 560; color: var(--muted);
    min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1;
  }
  .act-dismiss {
    width: 22px; height: 22px; border: 0; border-radius: 6px; flex-shrink: 0;
    background: transparent; color: var(--muted); display: grid; place-items: center; cursor: pointer;
    transition: background var(--dur-fast) ease, color var(--dur-fast) ease;
  }
  .act-dismiss:hover { background: rgba(255, 255, 255, 0.08); color: var(--text); }
  .act-steps {
    display: flex; align-items: center; gap: 4px; flex-wrap: wrap;
  }
  .act-step {
    display: inline-flex; align-items: center; gap: 4px;
    padding: 2px 8px; border-radius: 999px; cursor: pointer;
    border: 1px solid rgba(255, 255, 255, 0.1); background: rgba(255, 255, 255, 0.04);
    color: var(--muted); font: inherit; font-size: 10px; font-weight: 560;
    transition: border-color var(--dur-fast) ease, background var(--dur-fast) ease, color var(--dur-fast) ease;
  }
  .act-step.active { border-color: rgba(167, 139, 250, 0.55); background: rgba(167, 139, 250, 0.16); color: #F2F5F3; }
  .act-step.answered { border-color: rgba(52, 211, 153, 0.42); color: #A7F3D0; }
  .act-step-dot { width: 5px; height: 5px; border-radius: 999px; background: currentColor; }
  .act-prompt {
    font-size: 12px; font-weight: 560; line-height: 1.4; color: #F5F7F6;
    word-break: break-word;
  }
  .act-detail {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px; line-height: 1.42; color: #FDE68A;
    background: rgba(0, 0, 0, 0.44); border: 1px solid rgba(245, 158, 11, 0.18);
    border-radius: 8px; padding: 6px 8px; max-height: 76px; overflow-y: auto;
    white-space: pre-wrap; word-break: break-word; scrollbar-width: thin;
  }
  .act-reason { font-size: 11px; color: var(--muted); line-height: 1.38; }
  .act-opts {
    display: flex; flex-direction: column; gap: 4px;
    max-height: 186px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin;
  }
  .act-opt {
    display: flex; align-items: flex-start; gap: 8px; width: 100%;
    padding: 7px 9px; border-radius: 10px; cursor: pointer; text-align: left;
    border: 1px solid rgba(255, 255, 255, 0.09); background: rgba(255, 255, 255, 0.035);
    color: var(--text); font: inherit;
    transition: background var(--dur-fast) ease, border-color var(--dur-fast) ease, transform 140ms var(--spring);
  }
  .act-opt:hover:not(:disabled) {
    background: rgba(16, 185, 129, 0.12); border-color: rgba(52, 211, 153, 0.42);
  }
  .act-opt:active:not(:disabled) { transform: scale(0.99); }
  .act-opt.selected {
    background: rgba(16, 185, 129, 0.17); border-color: rgba(52, 211, 153, 0.65);
  }
  .act-opt:disabled { opacity: 0.55; cursor: default; }
  .act-key {
    width: 18px; height: 18px; margin-top: 1px; border-radius: 5px; flex-shrink: 0;
    display: grid; place-items: center; font-size: 10px; font-weight: 650;
    background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.12);
    color: rgba(242, 245, 243, 0.72);
  }
  .act-opt.selected .act-key {
    background: #10B981; border-color: #34D399; color: #04130D;
  }
  .act-opt-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .act-opt-label { font-size: 11.5px; font-weight: 600; color: #F5F7F6; line-height: 1.3; }
  .act-opt-desc { font-size: 10.5px; color: var(--muted); line-height: 1.32; }
  .act-custom {
    display: flex; align-items: center; gap: 6px; padding: 3px 4px 3px 10px;
    border-radius: 999px; background: #0b0f0d; border: 1px solid rgba(255, 255, 255, 0.12);
    transition: border-color var(--dur-fast) ease;
  }
  .act-custom:focus-within { border-color: #34D399; }
  .act-custom input {
    flex: 1; min-width: 0; border: 0; outline: none; background: transparent;
    color: var(--text); font: inherit; font-size: 11.5px;
    user-select: text; -webkit-user-select: text;
  }
  .act-custom input::placeholder { color: #7d8681; }
  .act-custom-send {
    width: 24px; height: 24px; border: 0; border-radius: 50%; flex-shrink: 0;
    background: #10B981; color: #04130D; display: grid; place-items: center; cursor: pointer;
    transition: opacity var(--dur-fast) ease, background var(--dur-fast) ease;
  }
  .act-custom-send:disabled { opacity: 0.32; cursor: default; }
  .act-custom-send:hover:not(:disabled) { background: #34D399; }
  .act-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;
  }
  .act-hint { font-size: 10px; color: var(--muted); }
  .act-btns { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }
  .act-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 5px;
    height: 27px; padding: 0 11px; border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.06); color: var(--text);
    font: inherit; font-size: 11px; font-weight: 600; cursor: pointer;
    transition: background var(--dur-fast) ease, border-color var(--dur-fast) ease, color var(--dur-fast) ease;
  }
  .act-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.13); }
  .act-btn:disabled { opacity: 0.42; cursor: default; }
  .act-btn.primary { background: #10B981; border-color: #34D399; color: #04130D; }
  .act-btn.primary:hover:not(:disabled) { background: #34D399; }
  .act-btn.amber { background: rgba(245, 158, 11, 0.2); border-color: rgba(245, 158, 11, 0.5); color: #FDE68A; }
  .act-btn.amber:hover:not(:disabled) { background: rgba(245, 158, 11, 0.3); }
  .act-btn.danger { background: rgba(244, 63, 94, 0.1); border-color: rgba(244, 63, 94, 0.32); color: #FDA4AF; }
  .act-btn.danger:hover:not(:disabled) { background: rgba(244, 63, 94, 0.22); }
  .act-sending {
    display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: #A7F3D0; padding: 2px 0;
  }
  #chatLatest {
    position: absolute; left: 50%; bottom: 10px; transform: translateX(-50%); z-index: 2;
    display: inline-flex; align-items: center; gap: 5px; font-size: 10.5px; font-weight: 600;
    padding: 3px 10px; border-radius: 999px; cursor: pointer; font-family: inherit;
    background: #12251D; border: 1px solid #2C6B52; color: #A7F3D0;
    animation: viewIn var(--dur) var(--spring) both;
  }
  #chatLatest:hover { background: #17332a; }
  .chat-notice { display: flex; align-items: center; gap: 6px; padding: 0 4px; font-size: 10.5px; color: var(--muted); }
  .chat-notice.error { color: #FDA4AF; }
  .chat-notice button { display: inline-flex; align-items: center; gap: 4px; border: 0; background: transparent; color: #6EE7B7; font: inherit; font-size: 10.5px; font-weight: 600; cursor: pointer; }
  .chat-notice .spinner { margin-right: 0; }
  .chat-attachments { display: flex; gap: 5px; flex-wrap: wrap; }
  .chat-attachments:empty { display: none; }
  .chat-attachments .chip { background: #141917; border-color: #2a332f; color: var(--text); max-width: 180px; }
  .chat-attachments .chip svg { color: var(--muted); }
  .chat-attachments .chip.error { background: rgba(244, 63, 94, 0.12); border-color: rgba(244, 63, 94, 0.5); color: #FDA4AF; }
  .chat-compose { position: relative; }
  .chat-clip-picker { left: 0; bottom: calc(100% + 6px); width: 248px; max-height: 250px; overflow-y: auto; transform-origin: bottom left; animation-name: popInUp; scrollbar-width: thin; }
  .chat-form {
    display: flex; align-items: center; gap: 6px; padding: 4px; border-radius: 20px;
    background: #121614; border: 1px solid rgba(255, 255, 255, 0.1);
    transition: border-color 150ms ease;
  }
  .chat-form:focus-within { border-color: #2C6B52; }
  .chat-clip-btn {
    width: 28px; height: 28px; flex-shrink: 0; display: grid; place-items: center; cursor: pointer;
    border: 0; border-radius: 50%; background: rgba(255, 255, 255, 0.06); color: rgba(242, 245, 243, 0.78);
    transition: background var(--dur-fast) ease, color var(--dur-fast) ease, transform var(--dur) var(--spring);
  }
  .chat-clip-btn:hover, .chat-clip-btn.active { background: #12251D; color: #A7F3D0; }
  .chat-clip-btn[aria-expanded="true"] svg { transform: rotate(45deg); }
  .chat-clip-btn svg { transition: transform var(--dur) var(--spring); }
  .chat-enhance-btn {
    width: 26px; height: 26px; flex-shrink: 0; display: grid; place-items: center; cursor: pointer;
    border: 0; border-radius: 50%; background: transparent; color: rgba(242, 245, 243, 0.65);
    transition: background var(--dur-fast) ease, color var(--dur-fast) ease;
  }
  .chat-enhance-btn:hover:not(:disabled) { background: rgba(110, 231, 183, 0.14); color: #A7F3D0; }
  .chat-enhance-btn:disabled { opacity: 0.35; cursor: default; }
  .chat-enhance-btn.busy { background: rgba(110, 231, 183, 0.16); color: #6EE7B7; }
  .chat-form textarea {
    resize: none; font-family: inherit; line-height: 1.4; min-height: 24px; max-height: 96px;
    flex: 1; min-width: 0; background: transparent; border: 0;
    padding: 4px 2px; font-size: 12.5px; color: var(--text); outline: none;
    user-select: text; -webkit-user-select: text;
  }
  .chat-form button[type="submit"] {
    position: relative; width: 28px; height: 28px; flex-shrink: 0; display: grid; place-items: center; cursor: pointer;
    border: 0; border-radius: 50%; background: #10B981; color: #04130D;
    transition: background 140ms ease, color 140ms ease;
  }
  .chat-form button[type="submit"]:not(:disabled):hover { background: #34D399; }
  .chat-form button[type="submit"]:disabled { background: #1b2420; color: #5d6b64; cursor: default; }
  .chat-form button[type="submit"].busy:disabled { background: #10B981; color: #04130D; }
  .chat-form button[type="submit"].busy svg { opacity: 0; }
  .chat-form button[type="submit"].busy::after {
    content: ""; position: absolute; width: 12px; height: 12px; border-radius: 999px;
    border: 1.5px solid rgba(4, 19, 13, 0.28); border-top-color: #04130D; animation: omniSpin 0.8s linear infinite;
  }
  .chat-resize {
    flex-shrink: 0; height: 14px; margin: -2px 0 -4px; display: grid; place-items: center; cursor: ns-resize;
    border-radius: 6px; touch-action: none;
  }
  .chat-resize span { width: 36px; height: 4px; border-radius: 9px; background: rgba(255, 255, 255, 0.18); transition: background var(--dur-fast) ease, width var(--dur) var(--spring); }
  .chat-resize:hover span, .chat-resize:focus-visible span, .chat-view.resizing .chat-resize span { width: 46px; background: rgba(52, 211, 153, 0.75); }
  .clip-row {
    display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; flex-shrink: 0;
    border: 1px solid transparent; border-radius: 10px; padding: 7px 9px; cursor: pointer;
    background: rgba(255, 255, 255, 0.035); color: var(--text); font-size: 11px;
  }
  .clip-row:hover { background: rgba(255, 255, 255, 0.08); border-color: rgba(16, 185, 129, 0.3); }
  .clip-row img {
    width: 40px; height: 28px; object-fit: cover; flex-shrink: 0;
    border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.14); background: #0c100e;
  }
  .clip-tag {
    flex-shrink: 0; padding: 1px 5px; border-radius: 999px;
    background: rgba(16, 185, 129, 0.16); color: #6ee7b7;
    font-size: 9px; font-weight: 600; letter-spacing: 0.01em;
  }
  .clip-ico { display: grid; place-items: center; flex-shrink: 0; width: 22px; height: 22px; border-radius: 6px; background: rgba(255, 255, 255, 0.06); color: var(--muted); }
  .chip .clip-ico, .attach-chip .clip-ico, .chat-clip-picker .clip-ico { width: auto; height: auto; background: none; }
  .clips-drop {
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; min-height: 146px;
    border: 1.5px dashed rgba(52, 211, 153, 0.4); border-radius: 12px; text-align: center; font-size: 11px; color: var(--muted);
    transition: border-color var(--dur-fast) ease, background var(--dur-fast) ease;
  }
  .clips-drop b { font-size: 12.5px; color: var(--text); font-weight: 600; }
  .clips-drop-ico { color: #6EE7B7; }
  .tab-body.drop-hover .clips-drop { border: 1.5px solid #6EE7B7; background: #12251D; }
  .tab-body.drop-hover .clips-drop span:not(.clips-drop-ico) { color: #A7F3D0; }
  .clip-text { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* Rows stay calm: the time shows until you hover or arrow onto a row, then its actions do. */
  .clip-actions { display: none; gap: 3px; }
  .clip-row:hover .clip-actions, .clip-row:focus-within .clip-actions, .clip-row.kb-active .clip-actions { display: flex; }
  .clip-row .row-time { flex-shrink: 0; color: var(--muted); font-size: 10px; }
  .clip-row:hover .row-time, .clip-row:focus-within .row-time, .clip-row.kb-active .row-time { display: none; }
  .clip-row.copied { border-color: rgba(52, 211, 153, 0.55); }
  .clip-row.copied .row-time { display: inline; color: #6ee7b7; font-weight: 600; }
  .clip-row.kb-active { background: #12251D; border-color: #2C6B52; }
  .clip-row.selected { background: rgba(16, 185, 129, 0.12); border-color: rgba(52, 211, 153, 0.45); }
  .clip-meta { flex-shrink: 0; color: var(--muted); font-size: 10px; }
  .clip-row input[type="checkbox"] { display: none; flex-shrink: 0; margin: 0; accent-color: #10B981; }
  .selecting .clip-row input[type="checkbox"] { display: block; }
  .clip-filter-count { margin-left: 4px; opacity: 0.7; font-variant-numeric: tabular-nums; }
  .clip-filter-count:empty { display: none; }
  .clip-filter[hidden], .clip-filters[hidden] { display: none; }
  .clip-foot {
    position: sticky; bottom: 0; z-index: 2; display: flex; align-items: center; gap: 6px; flex-shrink: 0;
    margin-top: 2px; padding: 4px 2px 0; background: linear-gradient(transparent, var(--obsidian) 35%);
  }
  .clip-foot button {
    border: none; background: transparent; color: var(--muted); cursor: pointer;
    font: inherit; font-size: 10.5px; font-weight: 600; padding: 5px 6px; border-radius: 7px;
  }
  .clip-foot button:hover:not(:disabled) { color: #6EE7B7; }
  .clip-foot button:disabled { opacity: 0.45; cursor: default; }
  .clip-foot .clip-foot-primary { background: #12251D; color: #A7F3D0; }
  .clip-count { flex: 1; text-align: center; color: var(--muted); font-size: 10px; font-variant-numeric: tabular-nums; }
  .clip-foot.selecting .clip-count { text-align: left; padding-left: 4px; color: var(--text); }
  .clip-count.near-full { color: #FCD34D; }
  .clip-undo {
    position: sticky; top: 0; z-index: 3; display: flex; align-items: center; gap: 8px; flex-shrink: 0; padding: 5px 6px 5px 10px; border-radius: 9px;
    background: #12251D; border: 1px solid #2C6B52; color: #A7F3D0; font-size: 10.5px;
    animation: tabFadeIn 220ms var(--spring) both;
  }
  .clip-undo span { flex: 1; }
  .clip-undo button {
    border: none; border-radius: 6px; padding: 3px 8px; cursor: pointer;
    background: rgba(16, 185, 129, 0.22); color: #ECFDF5; font: inherit; font-size: 10.5px; font-weight: 650;
  }
  .clip-undo button:hover { background: rgba(16, 185, 129, 0.36); }
  .clip-alert {
    display: grid; grid-template-columns: auto 1fr; gap: 4px 9px; align-items: start; flex-shrink: 0;
    padding: 8px 10px; border-radius: 10px; font-size: 10.5px; line-height: 1.4;
    background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.32); color: #FDE68A;
  }
  .clip-alert-ico { padding-top: 1px; color: #FCD34D; }
  .clip-alert-text b { display: block; color: #FEF3C7; font-weight: 650; }
  .clip-alert-actions { grid-column: 2; display: flex; gap: 6px; margin-top: 2px; }
  .clip-alert-actions button {
    border: none; border-radius: 6px; padding: 3px 8px; cursor: pointer; font: inherit; font-weight: 650;
    background: rgba(245, 158, 11, 0.2); color: #FEF3C7;
  }
  .clip-alert-actions button:hover { background: rgba(245, 158, 11, 0.34); }
  .empty-note { display: block; margin-top: 8px; font-size: 10px; opacity: 0.75; }
  /* Layout toggle: grid (big previews) · list (small previews) · compact (icons only). */
  .clip-views {
    display: flex; align-items: center; gap: 2px; height: 32px; padding: 2px; flex-shrink: 0; box-sizing: border-box;
    background: #101412; border: 1px solid #232b27; border-radius: 10px;
  }
  .clip-views button {
    width: 26px; height: 26px; display: grid; place-items: center; cursor: pointer;
    border: 0; border-radius: 7px; background: none; color: #7d8681;
    transition: background var(--dur-fast) ease, color var(--dur-fast) ease;
  }
  .clip-views button:hover { color: var(--text); }
  .clip-views button[aria-checked="true"] { background: #12251D; color: #6EE7B7; }
  .clip-list { display: flex; flex-direction: column; gap: 4px; flex-shrink: 0; }
  .clip-list.view-compact { gap: 2px; }
  .view-compact .clip-row { padding: 4px 8px; border-radius: 8px; gap: 7px; }
  .view-compact .clip-ico { width: 18px; height: 18px; background: none; }
  .view-compact .clip-actions .icon-btn { width: 20px; height: 20px; }
  .view-compact .clip-row { font-size: 10.5px; min-height: 28px; box-sizing: border-box; }
  .view-compact .clip-row input[type="checkbox"] { width: 12px; height: 12px; }
  .clip-list.view-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
  .clip-tile {
    position: relative; flex-direction: column; align-items: stretch; gap: 5px; padding: 5px; min-width: 0;
  }
  .clip-tile-media {
    display: grid; place-items: center; height: 92px; overflow: hidden; border-radius: 7px;
    background: #0c100e; color: var(--muted);
  }
  .clip-tile .clip-tile-media img { width: 100%; height: 100%; object-fit: cover; border: 0; border-radius: 0; }
  .clip-tile-media.text {
    display: block; padding: 7px 8px; box-sizing: border-box;
    font-size: 10px; line-height: 1.35; color: #c9d1cc; text-align: left;
  }
  .clip-tile-media.text > span {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 5; overflow: hidden;
    white-space: pre-wrap; word-break: break-word;
  }
  .clip-tile-foot { display: flex; align-items: center; gap: 5px; min-width: 0; padding: 0 2px; font-size: 10.5px; }
  .clip-tile .row-time, .clip-tile:hover .row-time, .clip-tile.kb-active .row-time { display: inline; }
  .clip-tile .clip-tag { font-size: 8.5px; }
  .clip-tile input[type="checkbox"] { position: absolute; top: 9px; left: 9px; z-index: 1; }
  .clip-tile .clip-actions {
    display: flex; position: absolute; top: 8px; right: 8px; padding: 2px; border-radius: 8px;
    background: rgba(8, 11, 10, 0.82); opacity: 0; pointer-events: none; transition: opacity var(--dur-fast) ease;
  }
  .clip-tile:hover .clip-actions, .clip-tile:focus-within .clip-actions, .clip-tile.kb-active .clip-actions { opacity: 1; pointer-events: auto; }
  /* Select mode: a click selects, so the row's own buttons step aside and the time stays. */
  .selecting .clip-row .clip-actions { display: none; }
  .selecting .clip-row .row-time { display: inline; }
  .clip-tile.pinned .clip-tile-media { box-shadow: inset 0 0 0 1px rgba(16, 185, 129, 0.35); }
  .clip-actions .icon-btn { width: 22px; height: 22px; border-radius: 6px; }
  .clip-row.pinned { border-color: rgba(16, 185, 129, 0.22); }
  .pin-btn.on { color: #6EE7B7; border-color: rgba(16, 185, 129, 0.45); }

  .quota-row { padding: 8px 10px; border-radius: 10px; background: rgba(255, 255, 255, 0.04); }
  .quota-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 11px; margin-bottom: 5px; }
  .quota-label { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .quota-floor-tag {
    display: inline-flex; align-items: center; height: 16px; padding: 0 6px; border-radius: 999px;
    border: 1px solid rgba(245, 158, 11, 0.34); background: rgba(245, 158, 11, 0.12);
    color: #FCD34D; font: inherit; font-size: 9.5px; font-weight: 600; cursor: pointer;
    transition: background var(--dur-fast) ease, border-color var(--dur-fast) ease;
  }
  .quota-floor-tag:hover { background: rgba(245, 158, 11, 0.22); border-color: rgba(245, 158, 11, 0.55); }
  .quota-floor-tag.blocked { background: rgba(245, 158, 11, 0.24); border-color: rgba(245, 158, 11, 0.65); color: #FEF08A; }
  .more-row.usage-alert {
    color: #FCD34D; background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.3);
    border-radius: 10px; padding: 6px 10px; margin-bottom: 4px; width: 100%; justify-content: space-between;
  }
  .more-row.usage-alert.stale { color: #FDA4AF; background: rgba(244, 63, 94, 0.1); border-color: rgba(244, 63, 94, 0.3); }
  .quota-bar { position: relative; height: 5px; border-radius: 999px; background: rgba(255, 255, 255, 0.1); overflow: hidden; }
  .quota-reserve { position: absolute; inset-block: 0; width: 2px; transform: translateX(-50%); background: #FBBF24; }
  .quota-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #10B981, #34D399); }
  .quota-fill.warn { background: linear-gradient(90deg, #EAB308, #FACC15); }
  .quota-fill.low { background: linear-gradient(90deg, #F59E0B, #FB923C); }
  .quota-fill.critical { background: linear-gradient(90deg, #F43F5E, #EF4444); }
  .quota-fill.unknown { background: transparent; }
  .usage-card { display: flex; flex-direction: column; gap: 4px; padding: 6px; border-radius: 12px; background: rgba(255, 255, 255, 0.025); border: 1px solid transparent; flex-shrink: 0; }
  .usage-card.critical { border-color: rgba(244, 63, 94, 0.4); }
  .usage-head { display: flex; align-items: center; gap: 7px; padding: 2px 4px; }
  .usage-logo { width: 16px; height: 16px; border-radius: 4px; object-fit: contain; flex-shrink: 0; }
  .usage-logo.blank { background: rgba(255, 255, 255, 0.1); }
  .usage-name { flex: 1; font-size: 11.5px; font-weight: 620; }
  .usage-pill { font-size: 10px; font-weight: 620; padding: 1px 7px; border-radius: 999px; background: rgba(16, 185, 129, 0.18); color: #6EE7B7; }
  .usage-pill.warn { background: rgba(234, 179, 8, 0.18); color: #FDE047; }
  .usage-pill.low { background: rgba(245, 158, 11, 0.22); color: #FDBA74; }
  .usage-pill.critical { background: rgba(244, 63, 94, 0.22); color: #FDA4AF; }
  .usage-pill.unknown { background: rgba(255, 255, 255, 0.08); color: var(--muted); }
  .usage-foot { display: flex; justify-content: space-between; }

  .footer-tiles {
    display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px;
    margin-top: 9px; padding-top: 8px; border-top: 1px solid var(--border);
  }
  .tile {
    border: 1px solid rgba(255, 255, 255, 0.09); background: rgba(255, 255, 255, 0.04);
    color: rgba(242, 245, 243, 0.85); border-radius: 10px; padding: 6px 4px;
    display: flex; flex-direction: column; align-items: center; gap: 3px;
    font-size: 9.5px; font-weight: 560; cursor: pointer;
    transition: background 140ms ease, border-color 140ms ease, transform 140ms ease;
  }
  .tile:disabled { opacity: 0.45; cursor: default; }
  .tile:not(:disabled):hover { background: rgba(16, 185, 129, 0.14); border-color: rgba(52, 211, 153, 0.45); color: #ECFDF5; transform: translateY(-1px); }

  /* While a file is being dragged, every chat row reads as a target. */
  .file-dragging .chat-view, .file-dragging .tile[data-drop] { outline: 1.5px dashed rgba(52, 211, 153, 0.32); }
  .file-dragging .drop-hover.chat-view, .file-dragging .drop-hover.tile { outline: 1.5px solid #6EE7B7; background: rgba(16, 185, 129, 0.2); }
  .file-dragging .thread-row { outline: 1px dashed rgba(52, 211, 153, 0.3); outline-offset: -1px; }
  .file-dragging .thread-row.drop-hover { outline: 1.5px solid #6EE7B7; background: #12251D; }
  .file-dragging .thread-row.drop-hover .row-right { visibility: hidden; }
  .file-dragging .thread-row.drop-hover + .drop-cue { display: flex; }
  .file-dragging .hover-icons, .file-dragging .row-time { opacity: 0.35; pointer-events: none; }
  .shell.expanded .drop-landing { display: none; }
  .empty { padding: 18px 10px; text-align: center; font-size: 11.5px; color: var(--muted); }
  .empty.small { padding: 8px; font-size: 10.5px; }
  .empty.error { color: #FDA4AF; }
  .empty-sub { font-size: 10px; opacity: 0.8; }
  .spinner { display: inline-block; width: 10px; height: 10px; margin-right: 6px; vertical-align: -1px; border-radius: 999px; border: 1.5px solid rgba(255, 255, 255, 0.2); border-top-color: #6EE7B7; animation: omniSpin 0.8s linear infinite; }
  .empty button {
    margin-top: 8px; border: 1px solid rgba(16, 185, 129, 0.45); background: rgba(16, 185, 129, 0.16);
    color: #6EE7B7; font-size: 10.5px; font-weight: 600; padding: 4px 10px; border-radius: 8px; cursor: pointer;
  }

  @media (prefers-reduced-motion: reduce) {
    .shell, .peek-chin, .drawer, .emblem, .thread-card, .digit {
      transition: opacity 120ms ease !important; animation: none !important;
    }
    .row-menu, .popover, .chat-clip-picker, .attach-view, .chip, .drawer-notice, #chatLatest { animation: none !important; }
    .chat-messages, .chat-resize span, .chat-clip-btn, .chat-clip-btn svg, .field, .it { transition: none !important; }
    .wave i, .progress-arc, .typing i, .spinner, .chat-form button[type="submit"].busy::after { animation: none !important; }
  }
`;
}
