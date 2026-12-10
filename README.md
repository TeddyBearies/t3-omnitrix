# T3 Omnitrix

**Cross-platform T3 Code Super-Suite (macOS & Windows)** — featuring a MacBook Dynamic Notch HUD, Windows 11 Top-Bezel Dynamic Pill, Floating Live-Chat & Spotlight Launcher, a non-destructive T3 Code Mod Repackager with runtime feature toggles, and **Jetray** (the optional Raycast Extension).

---

## What's Inside

| Package / App | Role |
| :--- | :--- |
| [`apps/omnitrix-desktop`](apps/omnitrix-desktop) | Tauri v2 desktop app (macOS & Windows): Dynamic Notch (`NSPanel` concave shoulders) / Windows 11 Dynamic Pill (`WS_EX_NOACTIVATE`), Floating Live-Chat (`⌥Space` / `Alt+Space`), Omnitrix Control Hub, authenticated loopback Control IPC, OS Keychain / Credential Manager |
| [`apps/jetray-raycast`](apps/jetray-raycast) | **Jetray** — optional Raycast extension (macOS & Windows) with thread triage, prompt launcher, T3 Omnitrix settings control, Menu Bar counter, and `@jetray` Raycast AI tools |
| [`packages/omnitrix-config`](packages/omnitrix-config) | Shared single-writer schemas & atomic JSON I/O for server-scoped mod flags (`omnitrix-server-config.json`), device-scoped overlay settings (`omnitrix-device-config.json`), and live helper presence (`omnitrix-runtime.json`) |
| [`packages/t3-core`](packages/t3-core) | Shared HTTP + WebSocket Effect RPC v2 client, auto-discovery, Tailscale/HTTPS origin security guard, and model/preset normalization |
| [`packages/repackager`](packages/repackager) | Portable single-file `omnitrix-repack.mjs` (macOS side-by-side `~/Applications/T3 Omnitrix.app` + Windows side-by-side support, 9-module integrity verifier, 1-click Restore Original T3 Code) |

## All Toggleable Modules

- **Overlays & Launchers (Device-Scoped):** Dynamic Notch / Windows 11 Pill · Floating Live-Chat & Quick Launcher · Menu Bar & System Tray Deck · **Jetray** (Optional Raycast Extension)
- **In-T3 Code Mod Suite (Server-Scoped, Runtime-Toggleable):** Open Design Studio & Headless Engine · Prompt Enhancer (Web + Mobile) · Interactive Chat Preview Studio · Inline Media Previews & Live Reasoning · Projects Sidebar Rail & Smart Icons · Finder-Style Project Artifacts Browser · Multi-Account Pooled Usage Dashboard · Upgraded Model Picker · Native `T3 Code → Settings → Omnitrix` Control Center

## Development

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test

# Run T3 Omnitrix Desktop (Tauri v2)
pnpm --filter @t3-omnitrix/desktop tauri:dev

# Check repackager status
node packages/repackager/dist/omnitrix-repack.mjs status --json

# Run Jetray (optional Raycast extension)
pnpm --filter jetray dev
```

## License

MIT
