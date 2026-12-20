# Brainstorm

Brainstorm puts a live **MagicPath** visual ideation canvas side-by-side with your chat thread and shares one MagicPath OAuth connection across your coding agents.

## Getting started

1. Open **Settings → Omnitrix → Connections → Brainstorm (MagicPath)**.
2. Click **Sign in to MagicPath** and approve access in your browser.
3. Open **Brainstorm** from the right panel's `+` menu or press `Cmd+Alt+M` (`Ctrl+Alt+M` on Windows/Linux).

## How agent access works

- T3 Omnitrix uses OAuth 2.1 with PKCE and delivers MagicPath MCP tools per chat session to **Antigravity**, **Codex**, **Claude Code**, **OpenCode**, **Cursor**, **Grok**, and other ACP agents without modifying local CLI config files.
- Use the per-agent switches in **Settings → Omnitrix → Connections** to choose which accounts receive MagicPath tools.
- Click **Disconnect** at any time to revoke the token and remove MagicPath access from every agent immediately.

## Canvas sessions

- On desktop, Brainstorm runs in its own persistent browser partition by default so MagicPath cookies stay separate from Browser Preview.
- You can switch to your Default Browser Profile or sign out of the canvas from **Settings → Omnitrix → Connections**.
- Each project remembers the last MagicPath board URL you opened.
