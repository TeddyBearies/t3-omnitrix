# Stay Awake

Stay Awake keeps your Mac or Windows PC from going to sleep while something needs it, and lets it sleep again afterwards. It is off until you turn it on under **Settings → Omnitrix → Features**. It works while Omnitrix is running.

Once on, a cup appears at the bottom of the sidebar. It is green while your computer is being kept awake. Click it to see why, to keep it awake for 15 minutes, 30 minutes, an hour or until you stop, or to **Let it sleep**.

## When it stays awake

Each of these has its own switch:

- **Agents are working**, in Omnitrix, or Claude Code, Codex and Antigravity anywhere on the computer. This is the same setting as **Keep awake while agents work**. For agents outside Omnitrix it looks at whether their session files changed in the last three minutes; it never reads them.
- **Plugged into power.**
- **An external display is connected.**
- **Someone is signed in over SSH**, or on Windows over Remote Desktop.
- **The microphone is in use**, as in a call or a recording.

**Let it sleep** ignores these until none of them applies any more, or until you press **Resume**.

## Safety

It lets the computer sleep, whatever else is going on, when the battery is at or below the level you choose (20% to begin with) while unplugged. On a Mac it also does so when it has been running hot for half a minute. It resumes by itself.

## Lid closed

A closed laptop cannot cool itself as well as an open one. Do not put it in a bag while it is being kept awake.

### On a Mac

Press **Set up** in the desktop app and enter your Mac password once. This adds a rule that lets Omnitrix switch lid sleep on and off, and nothing else. The screen turns off when you close the lid.

Lid sleep goes back to normal when Stay Awake no longer needs it, when Omnitrix quits or crashes, and after a restart. **Remove the permission** undoes the setup.

### On Windows

Turn on **Keep working with the lid closed**. There is nothing to set up. While it is needed, Stay Awake changes your power plan so that closing the lid does nothing, both plugged in and on battery, then puts your own choice back. It does that when the work is done, when Omnitrix quits or crashes, and at your next sign-in if the PC restarted in between.

If the lid is already shut when the work finishes, the PC sleeps after your usual idle time rather than at once. If you have set it never to sleep, it stays on until you open it.

A work or school policy can stop the change. Stay Awake then says so and leaves the lid as it is.

## Windows notes

- Many newer laptops use a power mode called Modern Standby. On battery, Windows can put these to sleep some time after the screen turns off, even while an app asks it not to.
- There is no pause for heat.
- A server that runs inside WSL does not have Stay Awake. It still keeps the PC awake while agents work, as before.

## Keepresso

On a Mac, if Keepresso is running, Stay Awake leaves lid sleep alone so the two do not undo each other. Quit Keepresso once you have switched.
