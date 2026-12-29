
const FEEDS = [
  {
    name: "Google News Top Stories",
    url: "https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en"
  },
  {
    name: "Google News World",
    category: "World",
    url: "https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-US&gl=US&ceid=US:en"
  },
  {
    name: "Google News U.S.",
    url: "https://news.google.com/rss/headlines/section/topic/NATION?hl=en-US&gl=US&ceid=US:en"
  },
  {
    name: "Google News Business",
    category: "Business",
    url: "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en"
  },
  {
    name: "Google News Tech",
    category: "Tech",
    url: "https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-US&gl=US&ceid=US:en"
  },
  {
    name: "Google News Health",
    category: "Health",
    url: "https://news.google.com/rss/headlines/section/topic/HEALTH?hl=en-US&gl=US&ceid=US:en"
  },
  {
    name: "BBC News",
    url: "https://feeds.bbci.co.uk/news/world/rss.xml"
  },
  {
    name: "NPR",
    url: "https://feeds.npr.org/1001/rss.xml"
  },
  {
    name: "CBS News",
    url: "https://www.cbsnews.com/latest/rss/main"
  },
  {
    name: "The Guardian",
    url: "https://www.theguardian.com/world/rss"
  },
  {
    name: "CNN",
    url: "https://rss.cnn.com/rss/edition_world.rss"
  },
  {
    name: "Fox News",
    url: "https://moxie.foxnews.com/google-publisher/latest.xml"
  },
  {
    name: "Al Jazeera",
    url: "https://www.aljazeera.com/xml/rss/all.xml"
  },
  {
    name: "Reuters",
    url: "https://feeds.reuters.com/reuters/worldNews"
  },
  {
    name: "AP News",
    url: "https://apnews.com/hub/ap-top-news?output=rss"
  }
];

const MAX_ARTICLES = 100;
const MAX_PER_FEED = 20;
const RSS_TIMEOUT = 5000;

/* MAIN NEWS API */

export async function onRequest(context) {
  try {
    const results = await Promise.allSettled(
      FEEDS.map(feed => fetchRSS(feed))
    );

    const articles = results
      .filter(result => result.status === "fulfilled")
      .flatMap(result => result.value)
      .filter(article => article.title && article.link);

    // Sort before limiting results.
    articles.sort((a, b) => {
      return (
        (Date.parse(b.pubDate) || 0) -
        (Date.parse(a.pubDate) || 0)
      );
    });

    const uniqueArticles = removeDuplicates(articles);

    const finalArticles = uniqueArticles.slice(
      0,
      MAX_ARTICLES
    );

    console.log(
      "News API:",
      finalArticles.length,
      "unique articles"
    );

    if (!finalArticles.length) {
      return new Response(
        JSON.stringify({ error: "News temporarily unavailable" }),
        {
          status: 503,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store"
          }
        }
      );
    }

    // Keep news available even if archive storage is temporarily unavailable.
    if (context.env.DB) {
      context.waitUntil(saveCoverageArchive(context.env.DB, finalArticles)
        .catch(error => console.warn("Archive save failed:", error.message)));
    }

    return new Response(
      JSON.stringify(finalArticles),
      {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=300",
          "X-Content-Type-Options": "nosniff"
        }
      }
    );

  } catch (error) {
    console.error("News API error:", error);

    return new Response(
      JSON.stringify({
        error: "News temporarily unavailable"
      }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store"
        }
      }
    );
  }
}

/* FETCH RSS FEEDS */

async function fetchRSS(feed) {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    RSS_TIMEOUT
  );

  try {
    const response = await fetch(feed.url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "GoodBadNews/2.0",
        "Accept": "application/rss+xml, application/xml, text/xml, */*"
      }
    });

    if (!response.ok) {
      console.warn(
        "Feed unavailable:",
        feed.name,
        response.status
      );

      return [];
    }

    const xml = await response.text();

    const items = [
      ...xml.matchAll(
        /<item\b[^>]*>[\s\S]*?<\/item>/gi
      )
    ].slice(0, MAX_PER_FEED);

    return items
      .map(match => parseArticle(match[0], feed))
      .filter(article => article.title && article.link);

  } catch (error) {
    console.warn(
      "Feed error:",
      feed.name,
      error.message
    );

    return [];

  } finally {
    clearTimeout(timeout);
  }
}

/* PARSE ARTICLE */

function parseArticle(item, feed) {
  let title = clean(getTag(item, "title"));

  const description = getTag(item, "description");

  const link = safeUrl(
    clean(getTag(item, "link"))
  );

  const publisher = clean(
    getTag(item, "source")
  );

  const source = publisher || feed.name;

  const isGoogleNews =
    feed.name.startsWith("Google News");

  // Remove publisher suffix from Google headlines.
  if (
    isGoogleNews &&
    publisher &&
    title.endsWith(" - " + publisher)
  ) {
    title = title
      .slice(0, -(publisher.length + 3))
      .trim();
  }

  const rawDate = clean(
    getTag(item, "pubDate") ||
    getTag(item, "dc:date")
  );

  const timestamp = Date.parse(rawDate);

  const pubDate = Number.isFinite(timestamp)
    ? new Date(timestamp).toISOString()
    : "";

  // Google News descriptions often contain
  // repeated headlines rather than useful summaries.
  const summary = isGoogleNews
    ? ""
    : clean(description).slice(0, 600);

  return {
    title,
    link,
    pubDate,
    source,
    feedName: feed.name,
    category: feed.category || guessCategory(title),
    summary,
    summarySource: summary ? source : "",
    summaryType: summary ? "publisher-description" : "",
    image: getImage(item, description)
  };
}

/* REMOVE DUPLICATE ARTICLES */

function removeDuplicates(articles) {
  const seenUrls = new Map();
  const seenHeadlines = new Map();
  const output = [];

  for (const article of articles) {
    const urlKey = normalizeUrl(article.link);

    const headlineKey =
      normalizeText(article.title) +
      "|" +
      normalizeText(article.source);

    const existing =
      seenUrls.get(urlKey) ||
      seenHeadlines.get(headlineKey);

    if (existing) {
      if (!existing.image && article.image) {
        existing.image = article.image;
      }

      if (!existing.summary && article.summary) {
        existing.summary = article.summary;
        existing.summarySource = article.summarySource;
        existing.summaryType = article.summaryType;
      }

      // Prefer a direct publisher link over
      // a Google News redirect when available.
      if (
        isGoogleNewsUrl(existing.link) &&
        !isGoogleNewsUrl(article.link)
      ) {
        existing.link = article.link;
      }

      seenUrls.set(urlKey, existing);
      seenHeadlines.set(headlineKey, existing);
      continue;
    }

    seenUrls.set(urlKey, article);
    seenHeadlines.set(headlineKey, article);
    output.push(article);
  }

  return output;
}

function normalizeText(text = "") {
  return String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrl(value) {
  try {
    const url = new URL(value);

    url.hash = "";

    const trackingParameters = [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_content",
      "utm_term",
      "fbclid",
      "gclid"
    ];

    trackingParameters.forEach(parameter => {
      url.searchParams.delete(parameter);
    });

    url.searchParams.sort();

    return url.href;

  } catch {
    return value;
  }
}

function isGoogleNewsUrl(value) {
  try {
    return new URL(value).hostname === "news.google.com";
  } catch {
    return false;
  }
}

/* IMAGE EXTRACTION */

function getImage(item, description = "") {
  const mediaTags = [
    ...item.matchAll(
      /<(?:media:content|media:thumbnail|enclosure)\b[^>]*>/gi
    )
  ];

  for (const match of mediaTags) {
    const tag = match[0];

    const url = getAttribute(tag, "url");

    const type = getAttribute(tag, "type");

    const medium = getAttribute(tag, "medium");

    const isThumbnail =
      /^<media:thumbnail\b/i.test(tag);

    const isImage =
      isThumbnail ||
      medium.toLowerCase() === "image" ||
      type.toLowerCase().startsWith("image/") ||
      /\.(jpg|jpeg|png|webp|gif)(?:[?#]|$)/i.test(url);

    if (isImage) {
      const image = safeUrl(decodeEntities(url));

      if (image) return image;
    }
  }

  const decodedDescription = decodeEntities(
    description
  );

  const imgMatch = decodedDescription.match(
    /<img\b[^>]*>/i
  );

  if (imgMatch) {
    return safeUrl(
      decodeEntities(
        getAttribute(imgMatch[0], "src")
      )
    );
  }

  return "";
}

/* XML HELPERS */

function getTag(xml, tag) {
  const pattern = new RegExp(
    `<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}\\s*>`,
    "i"
  );

  const match = xml.match(pattern);

  return match ? match[1] : "";
}

function getAttribute(tag, attribute) {
  const pattern = new RegExp(
    `\\s${attribute}\\s*=\\s*["']([^"']*)["']`,
    "i"
  );

  const match = tag.match(pattern);

  return match ? match[1] : "";
}

function decodeEntities(value = "") {
  const named = {
    amp: "&",
    quot: '"',
    apos: "'",
    lt: "<",
    gt: ">",
    nbsp: " ",
    ndash: "–",
    mdash: "—",
    rsquo: "’",
    lsquo: "‘",
    rdquo: "”",
    ldquo: "“",
    hellip: "…"
  };

  return String(value).replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, entity) => {
      if (entity.startsWith("#")) {
        const hex = entity[1].toLowerCase() === "x";

        const number = parseInt(
          entity.slice(hex ? 2 : 1),
          hex ? 16 : 10
        );

        if (
          Number.isFinite(number) &&
          number >= 0 &&
          number <= 0x10FFFF &&
          !(number >= 0xD800 && number <= 0xDFFF)
        ) {
          return String.fromCodePoint(number);
        }

        return match;
      }

      return Object.prototype.hasOwnProperty.call(
        named,
        entity.toLowerCase()
      )
        ? named[entity.toLowerCase()]
        : match;
    }
  );
}

function clean(value = "") {
  return decodeEntities(
    String(value)
      .replace(/<!\[CDATA\[/g, "")
      .replace(/\]\]>/g, "")
  )
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function safeUrl(value = "") {
  try {
    const url = new URL(String(value).trim());

    if (
      url.protocol !== "https:" &&
      url.protocol !== "http:"
    ) {
      return "";
    }

    return url.href;

  } catch {
    return "";
  }
}

/* NEUTRAL NEWS CATEGORIZATION */

function guessCategory(title = "") {
  const text = title.toLowerCase();

  if (
    /\b(health|hospital|medicine|medical|vaccine|virus|disease|cancer|outbreak|healthcare)\b/.test(text)
  ) {
    return "Health";
  }

  if (
    /\b(ai|artificial intelligence|technology|tech|software|cybersecurity|semiconductor|smartphone|openai|google|apple|microsoft)\b/.test(text)
  ) {
    return "Tech";
  }

  if (
    /\b(stock|stocks|market|markets|economy|economic|inflation|interest rates|business|recession|earnings|tariffs)\b/.test(text)
  ) {
    return "Business";
  }

  if (
    /\b(war|ukraine|israel|gaza|military|ceasefire|nato|conflict)\b/.test(text)
  ) {
    return "World";
  }

  if (
    /\b(trump|biden|election|elections|congress|senate|president|government|parliament|legislation|governor)\b/.test(text)
  ) {
    return "Politics";
  }

  return "World";
}


/* COVERAGE ARCHIVE — trusted RSS data only, never visitor-submitted content. */
function archiveNormalize(value) {
  return String(value || "").toLowerCase().replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ").trim();
}
const ARCHIVE_STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "but", "if", "then", "than", "to", "for",
  "of", "in", "on", "at", "by", "with", "from", "into", "after", "before",
  "over", "under", "as", "is", "are", "was", "were", "be", "been", "being",
  "this", "that", "these", "those", "it", "its", "their", "his", "her",
  "new", "says", "say", "amid", "during"
]);
function archiveWords(title) {
  return new Set(archiveNormalize(title).split(" ")
    .filter(w => w.length > 2 && !ARCHIVE_STOP_WORDS.has(w)));
}
function archiveMatches(a, b) {
  const ta = archiveNormalize(a.title), tb = archiveNormalize(b.title);
  if (ta && ta === tb) return true;
  const aa = archiveWords(ta), bb = archiveWords(tb);
  const overlap = [...aa].filter(w => bb.has(w)).length;
  const union = new Set([...aa, ...bb]).size;
  return overlap >= 4 && union > 0 && overlap / union >= 0.5;
}
function archiveHeadlineScore(article) {
  return Math.min(article.title.toLowerCase().split(/\s+/).length, 5)
    + (article.title.length > 40 ? 1 : 0);
}
async function archiveId(title) {
  const normalized = title.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(bytes)).map(n => n.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
async function saveCoverageArchive(db, reports) {
  const groups = [];
  for (const report of reports) {
    const group = groups.find(g => g.every(existing => archiveMatches(report, existing)));
    if (group) group.push(report);
    else groups.push([report]);
  }
  const rows = await Promise.all(groups.map(async group => {
    const headline = [...group].sort((a,b) => archiveHeadlineScore(b) - archiveHeadlineScore(a))[0].title;
    const voteId = archiveNormalize(headline).replace(/\s+/g, "-").slice(0, 80);
    if (!voteId) return null;
    const sources = group.slice(0, 20).map(a => ({
      name: String(a.source || "Unknown source").slice(0, 200),
      headline: String(a.title).slice(0, 500),
      url: safeUrl(a.link)
    })).filter(a => a.url);
    if (!sources.length) return null;
    return [await archiveId(headline), voteId, headline.slice(0, 500),
      group[0].category || "World", group[0].pubDate || "", JSON.stringify(sources)];
  }));
  const validRows = rows.filter(Boolean);
  const statements = [];
  // Six parameters per row; stay below the 100-parameter D1 statement limit.
  for (let i = 0; i < validRows.length; i += 15) {
    const batch = validRows.slice(i, i + 15);
    statements.push(db.prepare(
      "INSERT OR IGNORE INTO coverage_archive (id, vote_id, title, category, published_at, sources_json) VALUES "
      + batch.map(() => "(?,?,?,?,?,?)").join(",")
    ).bind(...batch.flat()));
  }
  if (statements.length) await db.batch(statements);
}