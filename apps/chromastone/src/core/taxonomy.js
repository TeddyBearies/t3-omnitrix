// What kind of site is this? A built-in knowledge base of 450+ sites, plus keyword fallbacks
// for domains we have never heard of.

import { hostOf, isLocalHost, parseUrl, isWeb, registrableDomain, pathSegments } from './url.js';

/**
 * Categories. `color` is the preferred Chrome tab-group color, `syn` are names a user might
 * already have given a group of this kind (used to decide whether a new tab belongs in it),
 * `weak` categories need more tabs before they deserve a group of their own.
 */
export const CATEGORIES = {
  dev:       { label: 'Dev',       emoji: '💻', color: 'blue',   syn: ['dev', 'code', 'coding', 'development', 'programming', 'engineering'] },
  ai:        { label: 'AI',        emoji: '🤖', color: 'purple', syn: ['ai', 'llm', 'chatbots', 'models'] },
  work:      { label: 'Work',      emoji: '💼', color: 'green',  syn: ['work', 'docs', 'documents', 'office', 'projects'] },
  mail:      { label: 'Inbox',     emoji: '📬', color: 'orange', syn: ['inbox', 'mail', 'email', 'calendar'] },
  chat:      { label: 'Chat',      emoji: '💬', color: 'cyan',   syn: ['chat', 'messages', 'messaging', 'comms'] },
  social:    { label: 'Social',    emoji: '👥', color: 'pink',   syn: ['social', 'socials', 'feeds'] },
  video:     { label: 'Watch',     emoji: '🎬', color: 'red',    syn: ['watch', 'videos', 'video', 'streaming', 'tv'] },
  music:     { label: 'Listen',    emoji: '🎧', color: 'pink',   syn: ['listen', 'music', 'audio', 'podcasts'] },
  shopping:  { label: 'Shop',      emoji: '🛒', color: 'yellow', syn: ['shop', 'shopping', 'buy', 'purchases', 'wishlist', 'cart'] },
  news:      { label: 'News',      emoji: '📰', color: 'grey',   syn: ['news', 'reading', 'read', 'articles'] },
  learn:     { label: 'Learn',     emoji: '🎓', color: 'purple', syn: ['learn', 'learning', 'study', 'school', 'courses', 'research'] },
  finance:   { label: 'Money',     emoji: '💰', color: 'green',  syn: ['money', 'finance', 'finances', 'banking', 'bank', 'invest', 'investing', 'crypto'] },
  travel:    { label: 'Travel',    emoji: '✈️', color: 'cyan',   syn: ['travel', 'trip', 'trips', 'vacation', 'holiday', 'flights'] },
  games:     { label: 'Games',     emoji: '🎮', color: 'red',    syn: ['games', 'gaming', 'game'] },
  design:    { label: 'Design',    emoji: '🎨', color: 'pink',   syn: ['design', 'ui', 'ux', 'creative', 'assets'] },
  reference: { label: 'Reference', emoji: '📚', color: 'grey',   syn: ['reference', 'wiki', 'refs'] },
  search:    { label: 'Search',    emoji: '🔎', color: 'grey',   syn: ['search', 'searches'], weak: true },
  files:     { label: 'Files',     emoji: '📁', color: 'grey',   syn: ['files', 'local'], weak: true },
  browser:   { label: 'Browser',   emoji: '🧩', color: 'grey',   syn: ['browser', 'settings', 'chrome'], weak: true },
  stale:     { label: 'Stale',     emoji: '💤', color: 'grey',   syn: ['stale', 'old', 'later'] },
  unknown:   { label: 'Misc',      emoji: '🔗', color: 'grey',   syn: [] },
};

// "host=Site Name" entries. Longest matching host suffix wins (docs.google.com beats google.com).
const SITE_TABLE = {
  dev: `github.com=GitHub, gist.github.com=GitHub Gist, gitlab.com=GitLab, bitbucket.org=Bitbucket,
    stackoverflow.com=Stack Overflow, stackexchange.com=Stack Exchange, superuser.com=Super User, serverfault.com=Server Fault,
    askubuntu.com=Ask Ubuntu, developer.mozilla.org=MDN, npmjs.com=npm, pypi.org=PyPI, crates.io=crates.io, docs.rs=docs.rs,
    pkg.go.dev=Go Packages, hub.docker.com=Docker Hub, docker.com=Docker, vercel.com=Vercel, netlify.com=Netlify,
    cloudflare.com=Cloudflare, aws.amazon.com=AWS, console.aws.amazon.com=AWS, cloud.google.com=Google Cloud,
    console.cloud.google.com=Google Cloud, portal.azure.com=Azure, azure.microsoft.com=Azure, learn.microsoft.com=Microsoft Learn,
    developer.apple.com=Apple Developer, developer.android.com=Android Dev, developers.google.com=Google Developers, web.dev=web.dev,
    codepen.io=CodePen, codesandbox.io=CodeSandbox, replit.com=Replit, jsfiddle.net=JSFiddle, stackblitz.com=StackBlitz,
    leetcode.com=LeetCode, hackerrank.com=HackerRank, codeforces.com=Codeforces, sentry.io=Sentry, datadoghq.com=Datadog,
    grafana.com=Grafana, postman.com=Postman, swagger.io=Swagger, readthedocs.io=Read the Docs, react.dev=React,
    reactjs.org=React, vuejs.org=Vue, nextjs.org=Next.js, tailwindcss.com=Tailwind, nodejs.org=Node.js, python.org=Python,
    rust-lang.org=Rust, typescriptlang.org=TypeScript, go.dev=Go, golang.org=Go, kubernetes.io=Kubernetes, terraform.io=Terraform,
    supabase.com=Supabase, firebase.google.com=Firebase, mongodb.com=MongoDB, postgresql.org=PostgreSQL, redis.io=Redis,
    digitalocean.com=DigitalOcean, heroku.com=Heroku, render.com=Render, railway.app=Railway, dev.to=DEV, hashnode.com=Hashnode,
    jetbrains.com=JetBrains, visualstudio.com=Visual Studio, vscode.dev=VS Code, regex101.com=Regex101, jwt.io=JWT, bun.sh=Bun,
    deno.com=Deno, npmtrends.com=npm trends, bundlephobia.com=Bundlephobia, caniuse.com=Can I use, openapis.org=OpenAPI,
    developer.chrome.com=Chrome Dev, chromewebstore.google.com=Chrome Web Store, wokwi.com=Wokwi, arduino.cc=Arduino`,
  ai: `chatgpt.com=ChatGPT, chat.openai.com=ChatGPT, openai.com=OpenAI, platform.openai.com=OpenAI, claude.ai=Claude,
    anthropic.com=Anthropic, console.anthropic.com=Anthropic, docs.anthropic.com=Anthropic, gemini.google.com=Gemini,
    aistudio.google.com=AI Studio, notebooklm.google.com=NotebookLM, perplexity.ai=Perplexity, poe.com=Poe,
    copilot.microsoft.com=Copilot, grok.com=Grok, x.ai=xAI, deepseek.com=DeepSeek, chat.deepseek.com=DeepSeek, mistral.ai=Mistral,
    huggingface.co=Hugging Face, midjourney.com=Midjourney, replicate.com=Replicate, openrouter.ai=OpenRouter,
    character.ai=Character.AI, cursor.com=Cursor, lovable.dev=Lovable, v0.dev=v0, bolt.new=Bolt, elevenlabs.io=ElevenLabs,
    runwayml.com=Runway, civitai.com=Civitai, kaggle.com=Kaggle, you.com=You.com, phind.com=Phind, suno.com=Suno`,
  work: `docs.google.com=Google Docs, sheets.google.com=Google Sheets, slides.google.com=Google Slides, forms.google.com=Google Forms,
    drive.google.com=Google Drive, keep.google.com=Keep, sites.google.com=Google Sites, notion.so=Notion, notion.site=Notion,
    linear.app=Linear, atlassian.net=Atlassian, atlassian.com=Atlassian, trello.com=Trello, asana.com=Asana, monday.com=monday.com,
    clickup.com=ClickUp, airtable.com=Airtable, dropbox.com=Dropbox, box.com=Box, office.com=Microsoft 365, sharepoint.com=SharePoint,
    onedrive.live.com=OneDrive, live.com=Microsoft, salesforce.com=Salesforce, hubspot.com=HubSpot, zendesk.com=Zendesk,
    coda.io=Coda, overleaf.com=Overleaf, todoist.com=Todoist, ticktick.com=TickTick, calendly.com=Calendly, evernote.com=Evernote,
    basecamp.com=Basecamp, smartsheet.com=Smartsheet, docusign.com=DocuSign, loom.com=Loom`,
  mail: `mail.google.com=Gmail, calendar.google.com=Google Calendar, outlook.live.com=Outlook, outlook.office.com=Outlook,
    outlook.office365.com=Outlook, mail.proton.me=Proton Mail, proton.me=Proton, mail.yahoo.com=Yahoo Mail,
    fastmail.com=Fastmail, hey.com=HEY, superhuman.com=Superhuman, icloud.com=iCloud, contacts.google.com=Contacts`,
  chat: `slack.com=Slack, app.slack.com=Slack, discord.com=Discord, web.whatsapp.com=WhatsApp, whatsapp.com=WhatsApp,
    messenger.com=Messenger, teams.microsoft.com=Teams, teams.live.com=Teams, web.telegram.org=Telegram, telegram.org=Telegram,
    meet.google.com=Google Meet, zoom.us=Zoom, messages.google.com=Messages, chat.google.com=Google Chat, signal.org=Signal,
    element.io=Element, whereby.com=Whereby`,
  social: `x.com=X, twitter.com=X, facebook.com=Facebook, instagram.com=Instagram, linkedin.com=LinkedIn, reddit.com=Reddit,
    old.reddit.com=Reddit, tiktok.com=TikTok, threads.net=Threads, bsky.app=Bluesky, mastodon.social=Mastodon,
    pinterest.com=Pinterest, tumblr.com=Tumblr, quora.com=Quora, snapchat.com=Snapchat, vk.com=VK, weibo.com=Weibo,
    tiktok.com=TikTok, nextdoor.com=Nextdoor, producthunt.com=Product Hunt`,
  video: `youtube.com=YouTube, youtu.be=YouTube, netflix.com=Netflix, twitch.tv=Twitch, vimeo.com=Vimeo,
    disneyplus.com=Disney+, hulu.com=Hulu, primevideo.com=Prime Video, max.com=Max, hbomax.com=Max, crunchyroll.com=Crunchyroll,
    dailymotion.com=Dailymotion, peacocktv.com=Peacock, tv.apple.com=Apple TV, plex.tv=Plex, kick.com=Kick, rumble.com=Rumble,
    bilibili.com=Bilibili, shahid.mbc.net=Shahid, paramountplus.com=Paramount+, ted.com=TED`,
  music: `spotify.com=Spotify, open.spotify.com=Spotify, music.youtube.com=YouTube Music, soundcloud.com=SoundCloud,
    music.apple.com=Apple Music, bandcamp.com=Bandcamp, tidal.com=Tidal, deezer.com=Deezer, last.fm=Last.fm, genius.com=Genius,
    anghami.com=Anghami, podcasts.apple.com=Podcasts, audible.com=Audible, mixcloud.com=Mixcloud`,
  shopping: `ebay.com=eBay, etsy.com=Etsy, walmart.com=Walmart, target.com=Target, bestbuy.com=Best Buy, aliexpress.com=AliExpress,
    temu.com=Temu, shein.com=Shein, newegg.com=Newegg, costco.com=Costco, ikea.com=IKEA, homedepot.com=Home Depot,
    lowes.com=Lowe's, wayfair.com=Wayfair, bhphotovideo.com=B&H, microcenter.com=Micro Center, noon.com=Noon, jumia.com=Jumia,
    mercadolibre.com=Mercado Libre, rakuten.com=Rakuten, shopify.com=Shopify, nike.com=Nike, adidas.com=Adidas, zara.com=Zara,
    hm.com=H&M, uniqlo.com=Uniqlo, sephora.com=Sephora, apple.com=Apple, store.google.com=Google Store, kickstarter.com=Kickstarter,
    camelcamelcamel.com=CamelCamelCamel, slickdeals.net=Slickdeals, pcpartpicker.com=PCPartPicker`,
  news: `nytimes.com=NYT, bbc.com=BBC, bbc.co.uk=BBC, cnn.com=CNN, theguardian.com=The Guardian, reuters.com=Reuters,
    apnews.com=AP News, bloomberg.com=Bloomberg, wsj.com=WSJ, washingtonpost.com=Washington Post, theverge.com=The Verge,
    techcrunch.com=TechCrunch, arstechnica.com=Ars Technica, wired.com=Wired, engadget.com=Engadget, news.ycombinator.com=Hacker News,
    medium.com=Medium, substack.com=Substack, forbes.com=Forbes, economist.com=The Economist, ft.com=Financial Times,
    aljazeera.com=Al Jazeera, npr.org=NPR, vox.com=Vox, theatlantic.com=The Atlantic, newyorker.com=The New Yorker,
    cnbc.com=CNBC, foxnews.com=Fox News, politico.com=Politico, news.google.com=Google News, 9to5mac.com=9to5Mac,
    9to5google.com=9to5Google, gsmarena.com=GSMArena, macrumors.com=MacRumors, xda-developers.com=XDA, slashdot.org=Slashdot,
    lobste.rs=Lobsters, bleepingcomputer.com=BleepingComputer, thehackernews.com=The Hacker News, rss.app=RSS`,
  learn: `coursera.org=Coursera, udemy.com=Udemy, edx.org=edX, khanacademy.org=Khan Academy, duolingo.com=Duolingo,
    brilliant.org=Brilliant, pluralsight.com=Pluralsight, skillshare.com=Skillshare, freecodecamp.org=freeCodeCamp,
    codecademy.com=Codecademy, udacity.com=Udacity, instructure.com=Canvas, blackboard.com=Blackboard, quizlet.com=Quizlet,
    scholar.google.com=Google Scholar, arxiv.org=arXiv, jstor.org=JSTOR, researchgate.net=ResearchGate, ncbi.nlm.nih.gov=PubMed,
    pubmed.ncbi.nlm.nih.gov=PubMed, semanticscholar.org=Semantic Scholar, ocw.mit.edu=MIT OCW, towardsdatascience.com=Towards Data Science,
    geeksforgeeks.org=GeeksforGeeks, w3schools.com=W3Schools, tutorialspoint.com=Tutorialspoint, academia.edu=Academia,
    openstax.org=OpenStax, ankiweb.net=AnkiWeb, mathworks.com=MathWorks, desmos.com=Desmos`,
  finance: `paypal.com=PayPal, stripe.com=Stripe, dashboard.stripe.com=Stripe, wise.com=Wise, coinbase.com=Coinbase, binance.com=Binance,
    robinhood.com=Robinhood, fidelity.com=Fidelity, schwab.com=Schwab, vanguard.com=Vanguard, chase.com=Chase,
    bankofamerica.com=Bank of America, wellsfargo.com=Wells Fargo, americanexpress.com=Amex, tradingview.com=TradingView,
    finance.yahoo.com=Yahoo Finance, investing.com=Investing.com, revolut.com=Revolut, monzo.com=Monzo, venmo.com=Venmo,
    cash.app=Cash App, coinmarketcap.com=CoinMarketCap, coingecko.com=CoinGecko, nerdwallet.com=NerdWallet, turbotax.com=TurboTax,
    intuit.com=Intuit, quickbooks.intuit.com=QuickBooks, xe.com=XE, capitalone.com=Capital One, hsbc.com=HSBC`,
  travel: `booking.com=Booking.com, expedia.com=Expedia, hotels.com=Hotels.com, trip.com=Trip.com, flightradar24.com=Flightradar24,
    opentable.com=OpenTable, yelp.com=Yelp, ryanair.com=Ryanair, delta.com=Delta, united.com=United, aa.com=American Airlines,
    lufthansa.com=Lufthansa, emirates.com=Emirates, qatarairways.com=Qatar Airways, easyjet.com=easyJet, hostelworld.com=Hostelworld,
    rome2rio.com=Rome2rio, uber.com=Uber, lyft.com=Lyft, maps.google.com=Google Maps, maps.apple.com=Apple Maps,
    tripadvisor.com=Tripadvisor, kayak.com=Kayak, skyscanner.com=Skyscanner,
    airbnb.com=Airbnb, vrbo.com=Vrbo, lonelyplanet.com=Lonely Planet, wikivoyage.org=Wikivoyage, visas.com=Visas,
    iata.org=IATA, seatguru.com=SeatGuru, tfl.gov.uk=TfL, numbeo.com=Numbeo, nomadlist.com=Nomad List`,
  games: `store.steampowered.com=Steam, steamcommunity.com=Steam, epicgames.com=Epic Games, roblox.com=Roblox, itch.io=itch.io,
    gog.com=GOG, ign.com=IGN, gamespot.com=GameSpot, minecraft.net=Minecraft, playstation.com=PlayStation, xbox.com=Xbox,
    nintendo.com=Nintendo, chess.com=Chess.com, lichess.org=Lichess, poki.com=Poki, crazygames.com=CrazyGames, ea.com=EA,
    battle.net=Battle.net, blizzard.com=Blizzard, leagueoflegends.com=League of Legends, op.gg=OP.GG, polygon.com=Polygon,
    pcgamer.com=PC Gamer, gamefaqs.gamespot.com=GameFAQs, howlongtobeat.com=HowLongToBeat, speedrun.com=speedrun.com`,
  design: `figma.com=Figma, dribbble.com=Dribbble, behance.net=Behance, adobe.com=Adobe, framer.com=Framer, webflow.com=Webflow,
    unsplash.com=Unsplash, pexels.com=Pexels, coolors.co=Coolors, fonts.google.com=Google Fonts, fontawesome.com=Font Awesome,
    canva.com=Canva, miro.com=Miro, lucid.app=Lucid, sketch.com=Sketch, spline.design=Spline, mobbin.com=Mobbin, lottiefiles.com=LottieFiles,
    iconify.design=Iconify, heroicons.com=Heroicons, flaticon.com=Flaticon, pixabay.com=Pixabay, freepik.com=Freepik,
    colorhunt.co=Color Hunt, fontshare.com=Fontshare, refactoringui.com=Refactoring UI`,
  reference: `wikipedia.org=Wikipedia, wikimedia.org=Wikimedia, britannica.com=Britannica, merriam-webster.com=Merriam-Webster,
    dictionary.com=Dictionary.com, thesaurus.com=Thesaurus.com, wikihow.com=wikiHow, imdb.com=IMDb, goodreads.com=Goodreads,
    archive.org=Internet Archive, fandom.com=Fandom, translate.google.com=Google Translate, wolframalpha.com=Wolfram Alpha,
    wiktionary.org=Wiktionary, weather.com=Weather, accuweather.com=AccuWeather, timeanddate.com=timeanddate, rottentomatoes.com=Rotten Tomatoes,
    wikidata.org=Wikidata, linguee.com=Linguee, deepl.com=DeepL, reverso.net=Reverso, themoviedb.org=TMDB, letterboxd.com=Letterboxd,
    myanimelist.net=MyAnimeList, gutenberg.org=Gutenberg`,
  search: `bing.com=Bing, duckduckgo.com=DuckDuckGo, search.brave.com=Brave Search, kagi.com=Kagi, ecosia.org=Ecosia,
    search.yahoo.com=Yahoo Search, yandex.com=Yandex, baidu.com=Baidu, startpage.com=Startpage, searx.org=SearXNG`,
};

const HOSTS = new Map();
for (const [cat, spec] of Object.entries(SITE_TABLE)) {
  for (const part of spec.split(',')) {
    const [h, name] = part.trim().split('=');
    if (h) HOSTS.set(h.trim(), { cat, site: (name || '').trim() || null });
  }
}

// Words that name a platform, not a topic ("GitHub", "YouTube"): excluded when looking for shared topics.
// Languages, frameworks and tools (Python, React, Docker...) are deliberately NOT brands: people study them.
const TOPIC_LIKE_CATEGORIES = new Set(['dev', 'ai', 'learn', 'reference', 'games', 'design', 'finance', 'travel']);
const PLATFORM_DEV_SITES = ['github', 'gitlab', 'bitbucket', 'stack overflow', 'stack exchange', 'npm', 'pypi', 'codepen', 'replit', 'vercel', 'netlify', 'cloudflare'];
export const BRAND_TOKENS = new Set(
  [...HOSTS.values()]
    .filter((v) => v.site && (!TOPIC_LIKE_CATEGORIES.has(v.cat) || PLATFORM_DEV_SITES.includes(v.site.toLowerCase())))
    .flatMap((v) => v.site.toLowerCase().split(/[^a-z0-9]+/))
    .filter((w) => w.length >= 3),
);

// Retailers and travel sites that exist under many country domains.
const WILDCARD_SITES = [
  [/^amazon\.[a-z.]+$/, 'shopping', 'Amazon'],
  [/^ebay\.[a-z.]+$/, 'shopping', 'eBay'],
  [/^zalando\.[a-z.]+$/, 'shopping', 'Zalando'],
  [/^aliexpress\.[a-z.]+$/, 'shopping', 'AliExpress'],
  [/^airbnb\.[a-z.]+$/, 'travel', 'Airbnb'],
  [/^tripadvisor\.[a-z.]+$/, 'travel', 'Tripadvisor'],
  [/^kayak\.[a-z.]+$/, 'travel', 'Kayak'],
  [/^skyscanner\.[a-z.]+$/, 'travel', 'Skyscanner'],
  [/^booking\.[a-z.]+$/, 'travel', 'Booking.com'],
  [/^wikipedia\.org$|\.wikipedia\.org$/, 'reference', 'Wikipedia'],
  [/^craigslist\.org$|\.craigslist\.org$/, 'shopping', 'Craigslist'],
];

// Keyword fallbacks for sites we do not know. `min` = matches needed.
const KEYWORD_RULES = [
  ['dev', /\b(github|gitlab|npm|pull request|stack trace|typescript|javascript|kubernetes|docker(file)?|webpack|vite|nginx|postgres(ql)?|graphql|devops|regex|localhost|sdk|compiler|rust|golang|python|node\.?js|react|vue|svelte|css|html|api reference|cli)\b/gi, 2],
  ['shopping', /\b(cart|checkout|add to cart|buy now|free shipping|coupon|discount|price drop|in stock|deals?|wishlist|shop|store|order status)\b/gi, 2],
  ['travel', /\b(hotels?|flights?|itinerary|hostels?|visa requirements|things to do|airport|boarding pass|travel guide|check-?in)\b/gi, 1],
  ['finance', /\b(mortgage|loan|savings account|credit card|stocks?|etf|invest(ing|ment)?|tax(es)?|brokerage|crypto|bitcoin|ethereum|401k|ira)\b/gi, 2],
  ['learn', /\b(course|lecture|syllabus|lesson|curriculum|exam|homework|textbook|study guide|tutorial|learn)\b/gi, 2],
  ['news', /\b(breaking news|headlines?|latest news|opinion|editorial|press release)\b/gi, 1],
  ['video', /\b(trailer|episode|season \d+|full movie|watch online|streaming)\b/gi, 1],
  ['games', /\b(gameplay|walkthrough|patch notes|speedrun|game guide|esports|tier list|loadout)\b/gi, 1],
  ['ai', /\b(llm|gpt|prompt engineering|machine learning|neural network|diffusion|chatbot|generative)\b/gi, 1],
];

const GOOGLE_PATH_RULES = [
  [/^\/search|^\/imgres|^\/webhp/, 'search', 'Google Search'],
  [/^\/maps/, 'travel', 'Google Maps'],
  [/^\/travel|^\/flights/, 'travel', 'Google Travel'],
  [/^\/finance/, 'finance', 'Google Finance'],
  [/^\/shopping/, 'shopping', 'Google Shopping'],
];

function titleCaseDomain(domain) {
  const label = domain.split('.')[0].replace(/[-_]+/g, ' ');
  if (!label) return domain;
  if (label.length <= 3 && !label.includes(' ')) return label.toUpperCase();
  return label.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

function lookupHost(host) {
  const parts = host.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    const candidate = parts.slice(i).join('.');
    const hit = HOSTS.get(candidate);
    if (hit) return hit;
  }
  return null;
}

function googleDocsProduct(path) {
  if (path.startsWith('/spreadsheets')) return 'Google Sheets';
  if (path.startsWith('/presentation')) return 'Google Slides';
  if (path.startsWith('/forms')) return 'Google Forms';
  return 'Google Docs';
}

/**
 * Classify a URL. Returns { kind, cat, site, key, domain, host }.
 *  kind: 'web' | 'internal' | 'blank' | 'file' | 'local'
 *  key:  stable identifier of the "site" for clustering (two Google Sheets tabs share a key).
 */
export function classifyUrl(rawUrl, title = '') {
  const url = rawUrl || '';
  if (!url || /^(chrome|edge|brave):\/\/(newtab|new-tab-page)\/?/i.test(url) || url === 'about:blank' || url === 'chrome://newtab/') {
    return { kind: 'blank', cat: 'unknown', site: '', key: 'blank', domain: '', host: '' };
  }
  const u = parseUrl(url);
  if (!u) return { kind: 'internal', cat: 'browser', site: 'Browser', key: 'browser', domain: '', host: '' };

  if (u.protocol === 'file:') {
    return { kind: 'file', cat: 'files', site: 'Local files', key: 'file', domain: '', host: '' };
  }
  if (!isWeb(u)) {
    return { kind: 'internal', cat: 'browser', site: 'Browser', key: 'browser', domain: '', host: u.hostname || '' };
  }

  const host = hostOf(u);
  const path = u.pathname;

  if (isLocalHost(host)) {
    return { kind: 'local', cat: 'dev', site: 'Localhost', key: 'localhost', domain: host, host };
  }

  const domain = registrableDomain(host);

  if (host === 'google.com' || /^google\.[a-z.]+$/.test(host)) {
    for (const [re, cat, site] of GOOGLE_PATH_RULES) {
      if (re.test(path)) return { kind: 'web', cat, site, key: site.toLowerCase(), domain, host };
    }
    return { kind: 'web', cat: 'search', site: 'Google', key: 'google', domain, host };
  }

  if (host === 'docs.google.com') {
    const site = googleDocsProduct(path);
    return { kind: 'web', cat: 'work', site, key: site.toLowerCase(), domain, host };
  }

  for (const [re, cat, site] of WILDCARD_SITES) {
    if (re.test(host)) return { kind: 'web', cat, site, key: site.toLowerCase(), domain, host };
  }

  const hit = lookupHost(host);
  if (hit) {
    const site = hit.site || titleCaseDomain(domain);
    return { kind: 'web', cat: hit.cat, site, key: site.toLowerCase(), domain, host };
  }

  // Unknown site: try keywords in host + path + title.
  const haystack = `${host} ${decodeURIComponentSafe(path)} ${title}`.toLowerCase();
  let best = null;
  for (const [cat, re, min] of KEYWORD_RULES) {
    const matches = new Set((haystack.match(re) || []).map((m) => m.toLowerCase()));
    if (matches.size >= min && (!best || matches.size > best.n)) best = { cat, n: matches.size };
  }
  const site = titleCaseDomain(domain);
  return { kind: 'web', cat: best ? best.cat : 'unknown', site, key: domain, domain, host };
}

function decodeURIComponentSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const GITHUB_RESERVED = new Set([
  'orgs', 'settings', 'notifications', 'pulls', 'issues', 'marketplace', 'explore', 'topics', 'search', 'login',
  'new', 'features', 'sponsors', 'codespaces', 'organizations', 'enterprise', 'pricing', 'about', 'collections',
  'trending', 'events', 'apps', 'readme', 'security', 'customer-stories', 'resources', 'solutions', 'site',
]);

/** "owner/repo" for GitHub / GitLab project URLs, else null. */
export function repoOf(rawUrl) {
  const u = parseUrl(rawUrl);
  if (!isWeb(u)) return null;
  const host = hostOf(u);
  if (host !== 'github.com' && host !== 'gitlab.com') return null;
  const seg = pathSegments(u);
  if (seg.length < 2) return null;
  if (host === 'github.com' && GITHUB_RESERVED.has(seg[0].toLowerCase())) return null;
  return `${seg[0]}/${seg[1]}`;
}

const SEARCH_PARAMS = ['q', 'query', 'search_query', 'search', 'k', 'keyword', 'keywords', 'text', 'p', 'wd', 'term'];

/** The text of a search the tab is showing, if it is a search/results page. */
export function searchQueryOf(rawUrl, cat) {
  const u = parseUrl(rawUrl);
  if (!isWeb(u)) return '';
  const looksLikeSearch =
    cat === 'search' || /\/(search|results|find|s)\/?$/i.test(u.pathname) || /\/search\b/i.test(u.pathname);
  if (!looksLikeSearch) return '';
  for (const p of SEARCH_PARAMS) {
    const v = u.searchParams.get(p);
    if (v && v.trim().length >= 2 && v.length <= 120) return v.trim();
  }
  return '';
}
