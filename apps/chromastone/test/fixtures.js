// Realistic tab sessions for the planner tests, shaped like chrome.tabs.Tab objects.

let nextId = 1;
export function resetIds() {
  nextId = 1;
}

export function tab(url, title, extra = {}) {
  const id = extra.id ?? nextId++;
  return {
    id,
    windowId: 1,
    index: extra.index ?? id - 1,
    url,
    title,
    pinned: false,
    active: false,
    audible: false,
    groupId: -1,
    status: 'complete',
    favIconUrl: '',
    lastAccessed: Date.now(),
    ...extra,
  };
}

/** A developer mid-task: one repo, some Q&A, local servers, and one tab of docs. */
export function devSession() {
  resetIds();
  return [
    tab('https://github.com/facebook/react', 'GitHub - facebook/react: The library for web and native user interfaces'),
    tab('https://github.com/facebook/react/issues/28000', 'Bug: useEffect fires twice · Issue #28000 · facebook/react'),
    tab('https://github.com/facebook/react/pull/29000', 'Fix hydration warning by gaearon · Pull Request #29000 · facebook/react'),
    tab('https://github.com/facebook/react/blob/main/packages/react/src/ReactHooks.js', 'react/packages/react/src/ReactHooks.js at main · facebook/react'),
    tab('https://stackoverflow.com/questions/1/how-to-fix-useeffect-running-twice', 'How to fix useEffect running twice - Stack Overflow'),
    tab('https://stackoverflow.com/questions/2/typescript-generic-constraints', 'TypeScript generic constraints - Stack Overflow'),
    tab('https://developer.mozilla.org/en-US/docs/Web/API/AbortController', 'AbortController - Web APIs | MDN'),
    tab('http://localhost:3000/', 'My App'),
    tab('http://localhost:5173/dashboard', 'Dashboard · My App'),
  ];
}

/** Someone planning a trip: the same subject spread across very different sites. */
export function tripSession() {
  resetIds();
  return [
    tab('https://docs.google.com/document/d/abc/edit', 'Tokyo itinerary - Google Docs'),
    tab('https://www.booking.com/searchresults.html?ss=Tokyo', 'Booking.com: Hotels in Tokyo. Book your hotel now!'),
    tab('https://www.youtube.com/watch?v=aaa', 'Tokyo travel guide 2026: 10 things to do - YouTube'),
    tab('https://www.reddit.com/r/JapanTravel/comments/xyz/tokyo_itinerary_help/', 'Tokyo itinerary help : r/JapanTravel'),
    tab('https://www.tripadvisor.com/Attractions-g298184-Activities-Tokyo.html', 'THE 15 BEST Things to Do in Tokyo - Tripadvisor'),
    tab('https://www.google.com/travel/flights?q=Flights%20to%20Tokyo', 'Flights to Tokyo - Google Flights'),
  ];
}

/** A shopping research session that started on a search page. */
export function shoppingSession() {
  resetIds();
  const search = tab('https://www.google.com/search?q=best+mechanical+keyboard+2026', 'best mechanical keyboard 2026 - Google Search');
  return [
    search,
    tab('https://www.amazon.com/dp/B0AAAA', 'Keychron K2 Wireless Mechanical Keyboard : Amazon.com', { openerTabId: search.id }),
    tab('https://www.rtings.com/keyboard/reviews/keychron/k2', 'Keychron K2 Review - RTINGS.com', { openerTabId: search.id }),
    tab('https://www.reddit.com/r/MechanicalKeyboards/comments/q/which/', 'Which mechanical keyboard should I buy? : r/MechanicalKeyboards', { openerTabId: search.id }),
  ];
}

/** A pile of unrelated browsing, like a normal Tuesday. */
export function messySession() {
  resetIds();
  return [
    tab('https://mail.google.com/mail/u/0/#inbox', 'Inbox (12) - me@example.com - Gmail', { pinned: true }),
    tab('https://calendar.google.com/calendar/u/0/r', 'Calendar - Week of Dec 15'),
    tab('https://www.youtube.com/watch?v=111', 'Lofi hip hop radio - YouTube'),
    tab('https://www.youtube.com/watch?v=222', 'How a CPU works - YouTube'),
    tab('https://www.youtube.com/watch?v=333', 'The history of Rome - YouTube'),
    tab('https://www.nytimes.com/2026/12/10/world/story.html', 'World news - The New York Times'),
    tab('https://www.theguardian.com/world/2026/dec/10/story', 'The Guardian world news'),
    tab('https://x.com/home', 'Home / X'),
    tab('https://www.linkedin.com/feed/', 'Feed | LinkedIn'),
    tab('https://chatgpt.com/c/123', 'ChatGPT'),
    tab('https://claude.ai/chat/456', 'Claude'),
    tab('https://some-random-blog.dev/posts/my-thing', 'A thing I wrote'),
    tab('chrome://newtab/', 'New Tab'),
    tab('chrome://newtab/', 'New Tab'),
    tab('https://www.youtube.com/watch?v=111&utm_source=x', 'Lofi hip hop radio - YouTube'),
  ];
}

/** ~30 tabs of a realistic mixed life: studying, shopping, taxes, work, reading. */
export function bigSession() {
  resetIds();
  const rows = [
  // learning python
  ['https://www.youtube.com/watch?v=a1', 'Python Tutorial for Beginners - Full Course - YouTube'],
  ['https://docs.python.org/3/library/functions.html', 'Built-in Functions — Python 3.13 documentation'],
  ['https://realpython.com/primer-on-python-decorators/', 'Primer on Python Decorators – Real Python'],
  ['https://stackoverflow.com/questions/101/python-list-comprehension-vs-map', 'Python list comprehension vs map - Stack Overflow'],
  ['https://www.reddit.com/r/learnpython/comments/z/how_do_i_learn_python_fast/', 'How do I learn Python fast? : r/learnpython'],
  // laptop purchase
  ['https://www.theverge.com/reviews/macbook-air-m3', 'MacBook Air M3 review: the default laptop - The Verge'],
  ['https://www.apple.com/shop/buy-mac/macbook-air', 'Buy MacBook Air - Apple'],
  ['https://www.amazon.com/dp/B0CX', 'Apple 2024 MacBook Air 13-inch Laptop with M3 chip : Amazon.com'],
  ['https://www.reddit.com/r/macbookair/comments/y/m3_air_or_m3_pro/', 'M3 Air or M3 Pro for programming? : r/macbookair'],
  ['https://www.youtube.com/watch?v=b2', 'MacBook Air M3 vs MacBook Pro M3 - which one? - YouTube'],
  // taxes
  ['https://www.irs.gov/filing/free-file-do-your-federal-taxes-for-free', 'Free File: Do Your Federal Taxes for Free | Internal Revenue Service'],
  ['https://www.nerdwallet.com/article/taxes/federal-income-tax-brackets', '2026 Federal Income Tax Brackets and Rates - NerdWallet'],
  ['https://turbotax.intuit.com/', 'TurboTax® Official Site: File Taxes Online'],
  // work
  ['https://www.notion.so/Q1-Roadmap-abc', 'Q1 Roadmap'],
  ['https://www.notion.so/Team-Wiki-def', 'Team Wiki'],
  ['https://linear.app/acme/issue/ENG-123/fix-login-bug', 'ENG-123 Fix login bug'],
  ['https://linear.app/acme/issue/ENG-130/payment-retries', 'ENG-130 Payment retries'],
  ['https://app.slack.com/client/T0/C0', 'acme-eng | Slack'],
  ['https://mail.google.com/mail/u/0/#inbox', 'Inbox (4) - Gmail'],
  // history reading
  ['https://en.wikipedia.org/wiki/Roman_Empire', 'Roman Empire - Wikipedia'],
  ['https://en.wikipedia.org/wiki/Julius_Caesar', 'Julius Caesar - Wikipedia'],
  ['https://en.wikipedia.org/wiki/Augustus', 'Augustus - Wikipedia'],
  // misc / unknowns
  ['https://some-cool-tool.io/pricing', 'Pricing - Some Cool Tool'],
  ['https://news.ycombinator.com/item?id=1', 'Show HN: I built a tab organizer | Hacker News'],
  ['https://news.ycombinator.com/item?id=2', 'Ask HN: What are you working on? | Hacker News'],
  ['https://open.spotify.com/playlist/xyz', 'Deep Focus - Spotify'],
  ['https://www.figma.com/file/abc/Landing-page', 'Landing page – Figma'],
  ['https://www.figma.com/file/def/Design-system', 'Design system – Figma'],
  ['https://example-recipes.com/best-chocolate-chip-cookies', 'Best Chocolate Chip Cookies Recipe'],
  ['https://other-recipes.org/chocolate-chip-cookie-dough', 'Chocolate Chip Cookie Dough Ice Cream'],
];
  return rows.map(([u, t]) => tab(u, t));
}
