const axios = require("axios");
const cheerio = require("cheerio");
const qs = require("qs");
const { generateFreeServers } = require("./freeProvidersController");
const { flareGet, flarePost } = require("../utils/flareSolverr");
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36";
const SCRAPER_REQUEST_OPTIONS = {
  headers: { "User-Agent": USER_AGENT },
  timeout: 11000,
  proxy: false,
};

const arabicNumbers = {
  1: ["الاول", "الاولى", "1"],
  2: ["الثاني", "الثانية", "2"],
  3: ["الثالث", "الثالثة", "3"],
  4: ["الرابع", "الرابعة", "4"],
  5: ["الخامس", "الخامسة", "5"],
  6: ["السادس", "السادسة", "6"],
  7: ["السابع", "السابعة", "7"],
  8: ["الثامن", "الثامنة", "8"],
  9: ["التاسع", "التاسعة", "9"],
  10: ["العاشر", "العاشرة", "10"],
  11: ["الحادي عشر", "11"],
  12: ["الثاني عشر", "12"],
  13: ["الثالث عشر", "13"],
  14: ["الرابع عشر", "14"],
  15: ["الخامس عشر", "15"],
  16: ["السادس عشر", "16"],
  17: ["السابع عشر", "17"],
  18: ["الثامن عشر", "18"],
  19: ["التاسع عشر", "19"],
  20: ["العشرون", "20"]
};

const normalizeTitleForMatch = (value = "") =>
  String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const buildTitleVariants = (title, year = null, isTV = false) => {
  const raw = String(title || "").trim();
  if (!raw) return [];

  const variants = new Set([raw]);
  const noYear = raw.replace(/\b(?:19|20)\d{2}\b/g, " ").replace(/\s+/g, " ").trim();
  if (noYear && noYear !== raw) variants.add(noYear);

  const punctuationLight = raw
    .replace(/[\:|]/g, " ")
    .replace(/[?']/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (punctuationLight && punctuationLight !== raw) variants.add(punctuationLight);

  const colonHead = raw.split(":")[0]?.trim();
  if (colonHead && colonHead !== raw) variants.add(colonHead);

  const dashHead = raw.split("-")[0]?.trim();
  if (dashHead && dashHead !== raw) variants.add(dashHead);

  if (year && !isTV) {
    variants.add(`${raw} ${year}`);
    if (colonHead) variants.add(`${colonHead} ${year}`);
  }

  return Array.from(variants)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .filter((entry, index, list) =>
      list.findIndex(
        (candidate) => normalizeTitleForMatch(candidate) === normalizeTitleForMatch(entry)
      ) === index
    );
};
// Robust link scoring system for Movies
function scoreMovieLink(url, title, year) {
  let score = 0;
  const decoded = decodeURIComponent(url).toLowerCase().replace(/[-_]/g, ' ');
  const cleanTitle = title.toLowerCase();
  
  if (decoded.includes(cleanTitle)) {
    score += 50;
  } else {
    const words = cleanTitle.split(/\s+/).filter(w => w.length > 2);
    let matchedWord = false;
    for (const w of words) {
      if (decoded.includes(w)) {
        matchedWord = true;
        break;
      }
    }
    if (!matchedWord && words.length > 0) {
      return -999; // Disqualify if no significant title word matches
    }
  }

  if (year && decoded.includes(year.toString())) score += 30;
  
  // We want to avoid assemblies/collections or TV shows
  if (decoded.includes('assembly') || decoded.includes('سلسلة') || decoded.includes('series') || decoded.includes('episode') || decoded.includes('الحلقة') || decoded.includes('الموسم')) {
    score -= 60;
  }
  
  // Prefer watch/download pages of the movie
  if (decoded.includes('فيلم') || decoded.includes('movie') || decoded.includes('مشاهدة') || decoded.includes('تحميل')) {
    score += 15;
  }
  
  return score;
}

// Robust link scoring system for TV Shows
function scoreTVLink(url, title, season, episode) {
  let score = 0;
  const decoded = decodeURIComponent(url).toLowerCase().replace(/[-_]/g, ' ');
  const cleanTitle = title.toLowerCase();
  
  if (decoded.includes(cleanTitle)) {
    score += 50;
  } else {
    const words = cleanTitle.split(/\s+/).filter(w => w.length > 2);
    let matchedWord = false;
    for (const w of words) {
      if (decoded.includes(w)) {
        matchedWord = true;
        break;
      }
    }
    if (!matchedWord && words.length > 0) {
      return -999; // Disqualify if no significant title word matches
    }
  }
  
  // Avoid movies
  if (decoded.includes('فيلم') || decoded.includes('movie')) return -999;
  
  // Basic TV markers
  if (decoded.includes('episode') || decoded.includes('الحلقة') || decoded.includes('حلقة')) score += 10;
  if (decoded.includes('season') || decoded.includes('الموسم') || decoded.includes('موسم')) score += 10;

  if (season !== null && season !== undefined) {
    const sNum = Number(season);
    // Disqualify any link that explicitly mentions another season
    for (let otherS = 1; otherS <= 20; otherS++) {
      if (otherS !== sNum) {
        const otherRegexes = [
          new RegExp(`(?:الموسم|موسم)\\s*0*${otherS}(?!\\d)`, 'i'),
          new RegExp(`(?:s|season)\\s*0*${otherS}(?!\\d)`, 'i'),
        ];
        if (arabicNumbers[otherS]) {
          arabicNumbers[otherS].forEach(term => {
            if (isNaN(term)) otherRegexes.push(new RegExp(`(?:الموسم|موسم)\\s*${term}`, 'i'));
          });
        }
        if (otherRegexes.some(rx => rx.test(decoded))) {
          return -999; // Disqualify wrong season!
        }
      }
    }

    const seasonRegexes = [
      new RegExp(`(?:الموسم|موسم)\\s*0*${sNum}(?!\\d)`, 'i'),
      new RegExp(`(?:s|season)\\s*0*${sNum}(?!\\d)`, 'i'),
    ];
    if (arabicNumbers[sNum]) {
      arabicNumbers[sNum].forEach(term => {
        if (isNaN(term)) seasonRegexes.push(new RegExp(`(?:الموسم|موسم)\\s*${term}`, 'i'));
      });
    }
    const hasSeasonMatch = seasonRegexes.some(rx => rx.test(decoded));
    if (!hasSeasonMatch && sNum !== 1) return -999; // Must match requested season if not season 1
    if (hasSeasonMatch) score += 40;
  }

  if (episode !== null && episode !== undefined) {
    const eNum = Number(episode);
    const episodeRegexes = [
      new RegExp(`(?:الحلقة|حلقة)\\s*0*${eNum}(?!\\d)`, 'i'),
      new RegExp(`(?:e|episode)\\s*0*${eNum}(?!\\d)`, 'i'),
    ];
    if (arabicNumbers[eNum]) {
      arabicNumbers[eNum].forEach(term => {
        if (isNaN(term)) episodeRegexes.push(new RegExp(`(?:الحلقة|حلقة)\\s*${term}`, 'i'));
      });
    }
    const hasEpisodeMatch = episodeRegexes.some(rx => rx.test(decoded));
    if (hasEpisodeMatch) {
      score += 50;
    } else {
      // If another episode number is explicitly found, penalize heavily
      for (let otherE = 1; otherE <= 30; otherE++) {
        if (otherE !== eNum) {
          const otherRx = new RegExp(`(?:الحلقة|حلقة)\\s*0*${otherE}(?!\\d)`, 'i');
          const otherRxEng = new RegExp(`(?:e|episode)\\s*0*${otherE}(?!\\d)`, 'i');
          if (otherRx.test(decoded) || otherRxEng.test(decoded)) return -999;
        }
      }
    }
  }

  return score;
}

// Score results to find the best match
function scoreEgyDeadResult(item, title, year, isTV = false) {
  let score = 0;
  const name = normalizeTitleForMatch(item.name || "");
  const orig = normalizeTitleForMatch(item.original_title || item.original_name || "");
  const query = normalizeTitleForMatch(title);

  if (item.model_type === 'person') return -999;
  if (!name && !orig) return -999;

  if (name === query || orig === query) score += 80;
  else if (name.includes(query) || orig.includes(query)) score += 50;

  const queryWords = query.split(" ").filter(Boolean);
  if (queryWords.length > 1) {
    const wordMatches = queryWords.filter(
      (word) => name.includes(word) || orig.includes(word)
    ).length;
    score += wordMatches * 12;
  }

  if (year && String(item.year) === String(year)) {
    score += 40;
  }

  const itemIsTV = Boolean(item.is_series || item.type === 'series');
  if (isTV === itemIsTV) {
    score += 30;
  } else {
    score -= 20;
  }

  return score;
}
const parseBootstrapData = (html) => {
  const match = html.match(/window\.bootstrapData\s*=\s*(.*?);\s*\n/);
  if (match) {
    try {
      return JSON.parse(match[1]);
    } catch (e) {
      console.error("Failed to parse bootstrap JSON:", e.message);
    }
  }
  return null;
};

// --- EgyDead URL helpers for the current (nested) TV structure -------------
// The site now nests TV episodes three levels deep:
//   search -> /Series/<show>/  ->  /seasons/<show>-sNN/  ->  /episodes/<show>-sNNeNN/
// Movie links still appear directly in search results, so only TV needs this chain.

const normEgyUrl = (s) =>
  decodeURIComponent(String(s || "")).toLowerCase().replace(/[-_]/g, " ");

const egyUrlHasSeason = (url, sNum) => {
  const d = normEgyUrl(url);
  if (new RegExp(`(?:^|[\\s/.-])s0*${sNum}(?!\\d)`, "i").test(d)) return true;
  if (new RegExp(`season\\s*0*${sNum}(?!\\d)`, "i").test(d)) return true;
  return false;
};

const egyUrlHasEpisode = (url, sNum, eNum) => {
  const d = normEgyUrl(url);
  return new RegExp(`s0*${sNum}e0*${eNum}(?!\\d)`, "i").test(d);
};

const egyTitleInUrl = (url, title) => {
  const d = normEgyUrl(url);
  const t = normEgyUrl(title);
  if (d.includes(t)) return true;
  const words = t.split(/\s+/).filter((w) => w.length > 2);
  return words.length > 0 && words.every((w) => d.includes(w));
};

// Real content links (not the generic /episode/ or /seasons/ index pages)
const isRealEgyEpisodeLink = (href) =>
  /\/episodes?\//.test(href) &&
  !href.endsWith("/episode/") &&
  !href.endsWith("/episodes/");

const isRealEgySeasonLink = (href) =>
  /\/seasons?\//.test(href) &&
  !href.includes("/series-category/") &&
  !href.endsWith("/seasons/") &&
  !href.endsWith("/season/");

const isRealEgySeriesLink = (href) =>
  /\/series\//i.test(href) && !href.includes("/series-category/");

// Fetch an EgyDead page with axios, falling back to FlareSolverr for Cloudflare pages.
const fetchEgyPage = async (url) => {
  try {
    const res = await axios.get(url, {
      headers: { "User-Agent": USER_AGENT },
      timeout: 8000,
    });
    return res.data;
  } catch (axiosErr) {
    try {
      const resp = await flareGet(url);
      return resp.data;
    } catch (fErr) {
      console.log(`EgyDead fetch failed (${url}): ${fErr.message}`);
      return null;
    }
  }
};

/**
 * Resolve a TV episode page URL on the current EgyDead structure.
 *   search -> /Series/<show>/ -> /seasons/<show>-sNN/ -> /episodes/<show>-sNNeNN/
 * Direct episode/season hits in the search results are used as fast paths.
 * Returns the final episode page URL, or null.
 */
const resolveEgyDeadEpisodeUrl = async (searchHtml, title, season, episode) => {
  const sNum = Number(season);
  const eNum = Number(episode);
  const $search = cheerio.load(searchHtml);

  const seriesLinks = [];
  const seasonLinks = [];
  const episodeLinks = [];
  $search("a").each((_, el) => {
    const href = $search(el).attr("href");
    if (!href || !href.includes("egydead")) return;
    if (isRealEgyEpisodeLink(href)) episodeLinks.push(href);
    else if (isRealEgySeasonLink(href)) seasonLinks.push(href);
    else if (isRealEgySeriesLink(href)) seriesLinks.push(href);
  });

  const uniqEpisodeLinks = [...new Set(episodeLinks)];
  const uniqSeasonLinks = [...new Set(seasonLinks)];
  const uniqSeriesLinks = [...new Set(seriesLinks)];

  // A) Direct episode link in search results matching SxxExx
  const directEp = uniqEpisodeLinks.find((h) =>
    egyTitleInUrl(h, title) &&
    (egyUrlHasEpisode(h, sNum, eNum) || scoreTVLink(h, title, sNum, eNum) >= 140)
  );
  if (directEp) {
    console.log(`EgyDead: direct episode match in search: ${directEp}`);
    return directEp;
  }

  // B) Direct season link in search results matching the requested season
  let seasonUrl = uniqSeasonLinks.find(
    (h) => egyTitleInUrl(h, title) && egyUrlHasSeason(h, sNum)
  );
  if (seasonUrl) console.log(`EgyDead: direct season match in search: ${seasonUrl}`);

  // C) Series page -> find the requested season
  if (!seasonUrl) {
    let seriesUrl = uniqSeriesLinks.find((h) => egyTitleInUrl(h, title));
    if (!seriesUrl && uniqSeriesLinks.length) seriesUrl = uniqSeriesLinks[0];
    if (seriesUrl) {
      console.log(`EgyDead: fetching series page: ${seriesUrl}`);
      const seriesHtml = await fetchEgyPage(seriesUrl);
      if (seriesHtml) {
        const $series = cheerio.load(seriesHtml);
        const found = [];
        $series("a").each((_, el) => {
          const h = $series(el).attr("href");
          if (h && isRealEgySeasonLink(h)) found.push(h);
        });
        seasonUrl = [...new Set(found)].find((h) => egyUrlHasSeason(h, sNum));
        if (seasonUrl) console.log(`EgyDead: season from series page: ${seasonUrl}`);
      }
    }
  }

  if (!seasonUrl) return null;

  // D) Season page -> find the requested episode
  console.log(`EgyDead: fetching season page: ${seasonUrl}`);
  const seasonHtml = await fetchEgyPage(seasonUrl);
  if (!seasonHtml) return null;
  const $season = cheerio.load(seasonHtml);
  const found = [];
  $season("a").each((_, el) => {
    const h = $season(el).attr("href");
    if (h && isRealEgyEpisodeLink(h)) found.push(h);
  });
  const epUrl = [...new Set(found)].find((h) => egyUrlHasEpisode(h, sNum, eNum));
  if (epUrl) console.log(`EgyDead: episode from season page: ${epUrl}`);
  return epUrl || null;
};

function detectProvider(url, name) {
  const urlLower = String(url || "").toLowerCase();
  const nameLower = String(name || "").toLowerCase();
  
  if (urlLower.includes("voe")) return "Voe";
  if (urlLower.includes("dood") || urlLower.includes("ds2play") || urlLower.includes("playmogo")) return "DoodStream";
  if (urlLower.includes("mixdrop")) return "Mixdrop";
  if (urlLower.includes("earnvids") || urlLower.includes("minochinos") || urlLower.includes("morencius")) return "EarnVids";
  if (urlLower.includes("streamix") || urlLower.includes("vidaraa")) return "Streamix";
  if (urlLower.includes("byse") || urlLower.includes("byso") || urlLower.includes("bysekoze")) return "Byse";
  if (urlLower.includes("streamhg") || urlLower.includes("hgcloud") || urlLower.includes("audinifer") || urlLower.includes("hanerix")) return "StreamHG";
  if (urlLower.includes("streamruby") || urlLower.includes("rubystream") || urlLower.includes("stmruby")) return "StreamRuby";
  if (urlLower.includes("egybestvid")) return "EgyBestVid";
  if (urlLower.includes("1fichier")) return "1Fichier";
  if (urlLower.includes("uptobox")) return "Uptobox";
  if (urlLower.includes("nitroflare")) return "Nitroflare";
  if (urlLower.includes("ddownload")) return "DDownload";
  if (urlLower.includes("mdiaload")) return "Mdiaload";
  if (urlLower.includes("updown")) return "UpDown";
  if (urlLower.includes("vidtube") || urlLower.includes("videotube")) return "VidTube";
  if (urlLower.includes("giga")) return "Giga";
  if (urlLower.includes("drive.google")) return "Google Drive";
  if (urlLower.includes("mega.nz") || urlLower.includes("mega.co")) return "Mega";
  if (urlLower.includes("megaup")) return "MegaUp";
  if (urlLower.includes("forafile")) return "Forafile";
  if (urlLower.includes("krakenfiles")) return "KrakenFiles";
  if (urlLower.includes("vikingfile")) return "VikingFile";
  if (urlLower.includes("koramaup")) return "KoramaUp";
  if (urlLower.includes("1cloudfile") || urlLower.includes("cloudfile")) return "CloudFile";
  if (urlLower.includes("bowfile")) return "BowFile";
  if (urlLower.includes("send.now") || urlLower.includes("send.cm")) return "Send";
  
  // Fallbacks based on name
  if (nameLower.includes("voe")) return "Voe";
  if (nameLower.includes("dood")) return "DoodStream";
  if (nameLower.includes("mixdrop")) return "Mixdrop";
  if (nameLower.includes("earnvids") || nameLower.includes("minochinos")) return "EarnVids";
  if (nameLower.includes("streamix")) return "Streamix";
  if (nameLower.includes("1fichier")) return "1Fichier";
  if (nameLower.includes("uptobox")) return "Uptobox";
  if (nameLower.includes("nitroflare")) return "Nitroflare";
  if (nameLower.includes("ddownload")) return "DDownload";
  if (nameLower.includes("mdiaload")) return "Mdiaload";
  if (nameLower.includes("updown")) return "UpDown";
  if (nameLower.includes("vidtube") || nameLower.includes("videotube")) return "VidTube";
  if (nameLower.includes("cloudfile")) return "CloudFile";
  if (nameLower.includes("bowfile")) return "BowFile";
  if (nameLower.includes("giga")) return "Giga";
  if (nameLower.includes("google")) return "Google Drive";
  if (nameLower.includes("mega")) return "Mega";
  
  return name || "CyberFlix";
}

const PLAYABLE_EMBED_PROVIDERS = new Set([
  "voe",
  "doodstream",
  "mixdrop",
  "earnvids",
  "streamix",
  "byse",
  "streamhg",
  "streamruby",
  "egybestvid",
  "vidtube",
]);

const PLAYABLE_DIRECT_PROVIDERS = new Set([
  "google drive",
]);

const isDirectMediaUrl = (url) =>
  /\.(m3u8|mp4|webm|mkv)(\?|#|$)/i.test(String(url || "").trim());

const inferScrapedSourceType = (url, providerName = "") => {
  if (isDirectMediaUrl(url)) {
    return String(url || "").toLowerCase().includes(".m3u8") ? "hls" : "mp4";
  }

  const normalizedProvider = String(providerName || "").trim().toLowerCase();
  if (
    PLAYABLE_EMBED_PROVIDERS.has(normalizedProvider) ||
    PLAYABLE_DIRECT_PROVIDERS.has(normalizedProvider)
  ) {
    return "embed";
  }

  return "download";
};

const isPlayableScrapedSource = (url, providerName = "") =>
  inferScrapedSourceType(url, providerName) !== "unknown";

const searchTitle = async (query) => {
  const searchUrl = `https://egydead.ca/search/${encodeURIComponent(query)}/`;
  try {
    console.log(`Searching for '${query}' on EgyDead.ca...`);
    const { data } = await axios.get(searchUrl, {
      headers: { "User-Agent": USER_AGENT },
      timeout: 10000,
    });
    
    const bootData = parseBootstrapData(data);
    if (!bootData) return [];
    
    return bootData.loaders?.searchPage?.results || [];
  } catch (err) {
    console.error("EgyDead Search error:", err.message);
    return [];
  }
};

const scrapeEgyDeadCA = async (title, year, isTV = false, season = null, episode = null) => {
  try {
    const results = await searchTitle(title);
    if (results.length === 0) return null;
    
    let bestItem = null;
    let bestScore = -999;
    
    results.forEach(item => {
      const score = scoreEgyDeadResult(item, title, year, isTV);
      if (score > bestScore) {
        bestScore = score;
        bestItem = item;
      }
    });
    
    if (!bestItem || bestScore < 10) {
      console.log(`EgyDeadCA: No good match found. Best score: ${bestScore}`);
      return null;
    }
    
    console.log(`EgyDeadCA: Best match ID=${bestItem.id} | Score=${bestScore}`);
    
    const servers = [];
    const watchUrl = isTV 
      ? `https://egydead.ca/titles/${bestItem.id}/watch/season/${season}/episode/${episode}`
      : `https://egydead.ca/titles/${bestItem.id}/watch`;
      
    const { data } = await axios.get(watchUrl, {
      headers: { "User-Agent": USER_AGENT },
      timeout: 10000,
    });
    
    const bootData = parseBootstrapData(data);
    const mediaObj = isTV ? bootData?.loaders?.episodePage?.episode : bootData?.loaders?.titlePage?.title;
    const videos = mediaObj?.videos || [];
    
    videos.forEach(v => {
      const providerName = detectProvider(v.src, v.name || "EgyDead");
      servers.push({
        name: v.name || `${providerName} HD`,
        provider: providerName,
        url: v.src,
        type: inferScrapedSourceType(v.src, providerName),
        language: "AR",
        quality: String(v.quality || "HD").toUpperCase()
      });
      // Also provide as a download server so it populates the Download servers grid
      servers.push({
        name: `${providerName} سيرفر المشاهدة والتحميل`,
        provider: providerName,
        url: v.src,
        type: "download",
        language: "AR",
        quality: String(v.quality || "HD").toUpperCase()
      });
    });
    
    // Check if by any chance downloads exist on the new platform
    const downloads = mediaObj?.downloads || [];
    downloads.forEach(d => {
      const providerName = detectProvider(d.src, d.name || "EgyDead Download");
      servers.push({
        name: d.name || `${providerName} 1080p`,
        provider: providerName,
        url: d.src,
        type: "download",
        language: "AR",
        quality: "1080p"
      });
    });
    
    console.log(`EgyDeadCA: ${servers.length} servers found for "${title}"`);
    return servers.length > 0 ? { provider: "CyberFlix (EgyDeadCA)", servers } : null;
  } catch (err) {
    console.error("EgyDeadCA Scraper Error:", err.message);
    return null;
  }
};

const scrapeEgyDead = async (title, year, isTV = false, season = null, episode = null) => {
  try {
    const searchQuery = title;
    const searchUrl = `https://tv11.egydead.live/?s=${encodeURIComponent(searchQuery)}`;

    console.log(`Searching for '${searchQuery}' on tv11.egydead.live...`);
    let searchHtml = null;
    try {
      const res = await axios.get(searchUrl, {
        headers: { "User-Agent": USER_AGENT },
        timeout: 8000,
      });
      searchHtml = res.data;
    } catch (axiosErr) {
      console.log(`EgyDead axios search failed (${axiosErr.message}), trying FlareSolverr fallback...`);
      try {
        const searchResp = await flareGet(searchUrl);
        searchHtml = searchResp.data;
      } catch (fErr) {
        console.log(`EgyDead FlareSolverr fallback failed: ${fErr.message}`);
      }
    }

    if (!searchHtml) return null;

    let bestLink = null;
    let bestScore = -999;

    // TV episodes require multi-level navigation (search -> series -> season -> episode)
    if (isTV) {
      bestLink = await resolveEgyDeadEpisodeUrl(searchHtml, title, season, episode);
      if (!bestLink) {
        console.log(`EgyDead: No TV episode found for S${season}E${episode}`);
        return null;
      }
      bestScore = 100; // resolved, no scoring needed
      console.log(`EgyDead: Resolved TV episode: ${bestLink}`);
    } else {
      // Movies still appear directly in search results
      const $search = cheerio.load(searchHtml);
      $search('a').each((_, el) => {
        const href = $search(el).attr('href');
        if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;

        let candidate = false;
        if (
          !href.includes('/category/') &&
          !href.includes('/series-category/') &&
          !href.includes('/page/') &&
          !href.includes('/assembly/') &&
          !href.includes('/season/') &&
          !href.includes('/episode/') &&
          !href.includes('/tag/')
        ) {
          candidate = true;
        }

        if (candidate) {
          const score = scoreMovieLink(href, title, year);
          if (score > bestScore) {
            bestScore = score;
            bestLink = href;
          }
        }
      });

      if (!bestLink || bestScore < 10) {
        console.log(`EgyDead: No good match found. Best score: ${bestScore}`);
        return null;
      }

      console.log(`EgyDead: Found best match: ${bestLink} (Score: ${bestScore})`);
    }
    
    // POST View=1 to bypass anti-bot and get servers (axios first, flarePost fallback)
    console.log(`EgyDead: POSTing View=1 to get servers...`);
    let postHtml = null;
    try {
      const postRes = await axios.post(bestLink, 'View=1', {
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Referer': bestLink,
        },
        timeout: 8000,
      });
      postHtml = postRes.data;
    } catch (postAxiosErr) {
      console.log(`EgyDead axios POST failed (${postAxiosErr.message}), trying flarePost fallback...`);
      try {
        const postResp = await flarePost(bestLink, 'View=1');
        postHtml = postResp.data;
      } catch (fErr) {
        console.log(`EgyDead flarePost fallback failed: ${fErr.message}`);
      }
    }

    if (!postHtml) return null;
    const $post = cheerio.load(postHtml);
    
    const servers = [];
    const seenUrls = new Set();
    
    // 1. Download Servers
    $post('.donwload-servers-list li').each((_, el) => {
      const name = $post(el).find('.ser-name').text().trim();
      const url = $post(el).find('a.ser-link').attr('href');
      const qualityText = $post(el).find('.server-info').text().trim().toLowerCase();
      const quality = qualityText.includes('1080') ? '1080p' : qualityText.includes('720') ? '720p' : qualityText.includes('480') ? '480p' : 'HD';

      if (url && url.startsWith('http') && !seenUrls.has(url)) {
        seenUrls.add(url);
        const providerName = detectProvider(url, name);
        
        servers.push({
          name: name || `${providerName} ${quality}`,
          provider: providerName,
          url,
          type: "download",
          language: "AR",
          quality 
        });

        const inferredType = inferScrapedSourceType(url, providerName);
        if (inferredType === "embed" || inferredType === "mp4" || inferredType === "hls") {
           servers.push({
             name: name || `${providerName} ${quality}`,
             provider: providerName,
             url,
             type: inferredType,
             language: "AR",
             quality
           });
        }
      }
    });

    // 2. Watch Servers
    $post('.serversList li, ul.serversList li').each((_, el) => {
      const url = $post(el).attr('data-link');
      const name = $post(el).text().trim();
      if (url && url.startsWith('http') && !seenUrls.has(url)) {
        seenUrls.add(url);
        const providerName = detectProvider(url, name);
        servers.push({
          name: name || `${providerName} HD`,
          provider: providerName,
          url,
          type: "embed",
          language: "AR",
          quality: "HD"
        });
      }
    });
    
    console.log(`EgyDead: ${servers.length} servers found for "${title}"`);
    return servers.length > 0 ? { provider: "CyberFlix", servers } : null;
  } catch (err) {
    console.error("EgyDead Scraper Error:", err.message);
    return null;
  }
};

const TOPCINEMA_DOMAINS = [
  "https://topcineema.com",
  "https://topcinemaa.one",
  "https://topcinema.film",
  "https://web2.topcinema.io",
  "https://topcinemaa.live"
];

const fetchTopCinemaHtml = async (pathOrUrl) => {
  for (const domain of TOPCINEMA_DOMAINS) {
    const targetUrl = pathOrUrl.startsWith("http") ? pathOrUrl : `${domain}${pathOrUrl}`;
    try {
      const res = await axios.get(targetUrl, {
        ...SCRAPER_REQUEST_OPTIONS,
        headers: { ...SCRAPER_REQUEST_OPTIONS.headers, Referer: `${domain}/` }
      });
      if (res.data) return { data: res.data, domain, url: targetUrl };
    } catch {
      // try next domain
    }
  }
  return null;
};

/**
 * Scrape TopCinema
 */
const scrapeTopCinema = async (title, year, isTV = false, season = null, episode = null) => {
  try {
    let bestLink = null;
    let bestScore = -999;
    let activeDomain = TOPCINEMA_DOMAINS[0];

    const scanLinks = ($doc, domain) => {
      $doc("a").each((_, el) => {
        const href = $doc(el).attr("href");
        if (href && (href.includes("topcinema") || href.includes("topcineema") || href.includes("topcinma") || href.startsWith("/"))) {
          const fullHref = href.startsWith("http") ? href : `${domain}${href}`;
          const score = isTV 
            ? scoreTVLink(fullHref, title, season, episode)
            : scoreMovieLink(fullHref, title, year);
          if (score > bestScore) {
            bestScore = score;
            bestLink = fullHref;
          }
        }
      });
    };

    // 1. First search page
    const searchRes = await fetchTopCinemaHtml(`/search/?query=${encodeURIComponent(title)}&type=all`);
    if (searchRes) {
      activeDomain = searchRes.domain;
      scanLinks(cheerio.load(searchRes.data), activeDomain);
    }

    // 2. If TV show episode is not found on page 1, check subsequent offsets (e.g. offset 2, 3, 4)
    if (isTV && (!bestLink || bestScore < 10)) {
      for (let offset = 2; offset <= 4; offset++) {
        const pageRes = await fetchTopCinemaHtml(`/search/?query=${encodeURIComponent(title)}&type=all&offset=${offset}`);
        if (pageRes) {
          scanLinks(cheerio.load(pageRes.data), pageRes.domain);
          if (bestLink && bestScore >= 50) break;
        }
      }
    }

    // 3. If TV show still not found, search with Season term directly (e.g. "The Wire الموسم الاول")
    if (isTV && (!bestLink || bestScore < 10) && season) {
      const sNum = Number(season);
      const seasonTerm = arabicNumbers[sNum]?.[2] || arabicNumbers[sNum]?.[0] || sNum;
      const targetedQuery = `${title} الموسم ${seasonTerm}`;
      const targetedRes = await fetchTopCinemaHtml(`/search/?query=${encodeURIComponent(targetedQuery)}&type=all`);
      if (targetedRes) {
        scanLinks(cheerio.load(targetedRes.data), targetedRes.domain);
      }
    }

    if (!bestLink || bestScore < 10) {
      console.log(`TopCinema: No good match found for ${title} (Best score: ${bestScore})`);
      return null;
    }

    console.log(`TopCinema: Found best match: ${bestLink} (Score: ${bestScore})`);

    // TopCinema often has a /download/ subpage
    const downloadPageUrl = bestLink.endsWith("/") ? `${bestLink}download/` : `${bestLink}/download/`;
    const dlRes = (await fetchTopCinemaHtml(downloadPageUrl)) || (await fetchTopCinemaHtml(bestLink));
    if (!dlRes) return null;

    const $dl = cheerio.load(dlRes.data);
    const servers = [];
    const seenUrls = new Set();
    
    $dl("a").each((_, el) => {
      const $el = $dl(el);
      const url = $el.attr("href");
      const text = $el.text().toLowerCase();
      
      const hosts = [
        "1fichier", "mixdrop", "dood", "uptobox", "nitroflare", "ddownload",
        "mdiaload", "updown", "vidtube", "videotube", "tube", "cloudfile", "bowfile",
        "giga", "drive.google", "mega.nz", "audinifer", "minochinos", "streamhg", "earnvids"
      ];
      if (url && url.startsWith("http") && !seenUrls.has(url)) {
        const matchedHost = hosts.find(h => url.includes(h) || text.includes(h));
        if (matchedHost) {
          seenUrls.add(url);
          const providerName = detectProvider(url, matchedHost);
          let rawName = $el.text().replace(/\s+/g, ' ').trim();
          if (rawName.toLowerCase().includes("videotube") || rawName.toLowerCase().includes("vidtube")) {
            rawName = "VidTube متعدد الجودات";
          }
          
          const quality = text.includes("1080") ? "1080p" : text.includes("720") ? "720p" : text.includes("480") ? "480p" : "HD";
          const inferredType = inferScrapedSourceType(url, providerName);
          
          // Push as a download server
          servers.push({
            name: rawName || `${providerName} ${quality}`,
            provider: providerName,
            url,
            type: "download",
            language: "AR",
            quality
          });
          
          // If it's playable, also push it as an embed server so it shows in "Watch now" / External servers
          if (inferredType === "embed" || inferredType === "mp4" || inferredType === "hls") {
             servers.push({
               name: rawName || `${providerName} ${quality}`,
               provider: providerName,
               url,
               type: inferredType,
               language: "AR",
               quality
             });
          }
        }
      }
    });

    return servers.length > 0 ? { provider: "TopCinema", servers } : null;
  } catch (err) {
    console.error("TopCinema Scraper Error:", err.message);
    return null;
  }
};

exports.getLinks = async (req, res) => {
  const { title, year, mediaType, season, episode, tmdbId } = req.query;

  if (!title) {
    return res.status(400).json({ success: false, message: "Title is required" });
  }

  const isTV = mediaType === "tv" || !!season || !!episode;
  const sNum = season ? parseInt(season, 10) : null;
  const eNum = episode ? parseInt(episode, 10) : null;
  const yNum = year ? parseInt(year, 10) : null;

  const titlesToSearch = new Set(buildTitleVariants(title, yNum, isTV));

  if (tmdbId && process.env.TMDB_API_KEY) {
    try {
      const type = mediaType === "tv" ? "tv" : "movie";
      const tmdbKey = process.env.TMDB_API_KEY;
      const baseUrl = process.env.TMDB_BASE_URL || "https://api.themoviedb.org/3";
      
      const transUrl = `${baseUrl}/${type}/${tmdbId}/translations?api_key=${tmdbKey}`;
      const altUrl = `${baseUrl}/${type}/${tmdbId}/alternative_titles?api_key=${tmdbKey}`;
      
      const [transRes, altRes] = await Promise.all([
        axios.get(transUrl, { timeout: 3000 }).catch(() => null),
        axios.get(altUrl, { timeout: 3000 }).catch(() => null)
      ]);
      
      if (transRes && transRes.data && transRes.data.translations) {
        const arTrans = transRes.data.translations.find(t => t.iso_639_1 === "ar");
        if (arTrans && arTrans.data) {
          buildTitleVariants(arTrans.data.name, yNum, isTV).forEach(candidate => titlesToSearch.add(candidate));
          buildTitleVariants(arTrans.data.title, yNum, isTV).forEach(candidate => titlesToSearch.add(candidate));
        }
      }
      
      if (altRes && altRes.data) {
        const titlesList = altRes.data.results || altRes.data.titles || [];
        titlesList.slice(0, 3).forEach(t => {
          buildTitleVariants(t.title, yNum, isTV).forEach(candidate => titlesToSearch.add(candidate));
        });
      }
    } catch (tmdbErr) {
      console.error("Scraper TMDB alternative titles fetch error:", tmdbErr.message);
    }
  }

  // FlareSolverr launches Chromium and the free Render instance has 512 MB RAM.
  // TV requests use one primary title to avoid launching several browsers at once.
  // Movies can still use title variants because they do not need the nested TV flow.
  const uniqueTitles = Array.from(titlesToSearch).slice(0, isTV ? 1 : 3);
  console.log(`Scraper querying EgyDead & TopCinema for titles: ${JSON.stringify(uniqueTitles)}`);

  const scrapePromises = [];
  uniqueTitles.forEach(t => {
    scrapePromises.push(scrapeEgyDead(t, yNum, isTV, sNum, eNum));
    scrapePromises.push(scrapeTopCinema(t, yNum, isTV, sNum, eNum));
    scrapePromises.push(scrapeEgyDeadCA(t, yNum, isTV, sNum, eNum));
  });

  const allScrapedResults = await Promise.all(scrapePromises);

  const combinedEgyDeadServers = [];
  const combinedTopCinemaServers = [];
  const combinedEgyDeadCAServers = [];
  const seenServerKeys = new Set();

  for (let i = 0; i < uniqueTitles.length; i++) {
    const egyIdx = i * 3;
    const topIdx = i * 3 + 1;
    const egyCaIdx = i * 3 + 2;
    
    const egyRes = allScrapedResults[egyIdx];
    const topRes = allScrapedResults[topIdx];
    const egyCaRes = allScrapedResults[egyCaIdx];
    
    let foundMatchForThisTitle = false;

    if (egyRes && egyRes.provider === "CyberFlix") {
      (egyRes.servers || []).forEach(server => {
        const key = `${server.url}-${server.type}`;
        if (server.url && !seenServerKeys.has(key)) {
          seenServerKeys.add(key);
          combinedEgyDeadServers.push(server);
          foundMatchForThisTitle = true;
        }
      });
    }
    
    if (topRes && topRes.provider === "TopCinema") {
      (topRes.servers || []).forEach(server => {
        const key = `${server.url}-${server.type}`;
        if (server.url && !seenServerKeys.has(key)) {
          seenServerKeys.add(key);
          combinedTopCinemaServers.push(server);
          foundMatchForThisTitle = true;
        }
      });
    }

    if (egyCaRes && egyCaRes.provider === "CyberFlix (EgyDeadCA)") {
      (egyCaRes.servers || []).forEach(server => {
        const key = `${server.url}-${server.type}`;
        if (server.url && !seenServerKeys.has(key)) {
          seenServerKeys.add(key);
          combinedEgyDeadCAServers.push(server);
          foundMatchForThisTitle = true;
        }
      });
    }

    // Stop checking further titles if both TopCinema and EgyDead found servers
    if (combinedTopCinemaServers.length > 0 && (combinedEgyDeadServers.length > 0 || combinedEgyDeadCAServers.length > 0)) {
      break;
    }
  }

  const results = [];
  if (combinedTopCinemaServers.length > 0) {
    results.push({ provider: "TopCinema", servers: combinedTopCinemaServers });
  }
  
  // Combine both EgyDead results
  const allEgyDeadServers = [...combinedEgyDeadServers, ...combinedEgyDeadCAServers];
  if (allEgyDeadServers.length > 0) {
    results.push({ provider: "CyberFlix", servers: allEgyDeadServers });
  }

  // Inject 100% reliable free providers (VidLink, VidSrc, etc.) as the ultimate fallback
  const fallbackServers = generateFreeServers(tmdbId, mediaType, season, episode);
  if (fallbackServers && fallbackServers.length > 0) {
    results.push({ provider: "CyberFlix Premium", servers: fallbackServers });
  }

  res.json({
    success: true,
    debugCode: "active_v3",
    results
  });
};

