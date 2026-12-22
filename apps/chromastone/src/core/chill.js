// Big Chill: tabs you have left alone are put to sleep (Chrome "discards" them) to free their memory. They stay in the
// strip, in their groups, and reload when you click them. Off unless you switch it on.

export const IDLE_MS = 60 * 60 * 1000;

// A silent call looks idle, and dropping one would hang up on people.
const MEETINGS = /(^|\.)(meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|discord\.com|app\.slack\.com|webex\.com|whereby\.com)$/;

/** Only web pages nobody is using. Anything we cannot tell about stays awake. */
export function canSleep(tab, now, idleMs = IDLE_MS) {
  if (tab.active || tab.pinned || tab.audible || tab.discarded || tab.autoDiscardable === false || tab.status === 'loading') return false;
  if (!tab.lastAccessed || now - tab.lastAccessed < idleMs) return false;
  try {
    const { protocol, hostname } = new URL(tab.url);
    return (protocol === 'http:' || protocol === 'https:') && !MEETINGS.test(hostname);
  } catch {
    return false;
  }
}

/** Returns how many went to sleep. */
export async function sleepIdleTabs(now = Date.now()) {
  const idle = (await chrome.tabs.query({})).filter((t) => canSleep(t, now));
  const slept = await Promise.all(idle.map((t) => chrome.tabs.discard(t.id).then(Boolean, () => false)));
  return slept.filter(Boolean).length;
}
