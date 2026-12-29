/* Good / Bad News — reliable news loader */
(() => {
  const CACHE_KEY = "goodbad-news-cache-v1";
  const CACHE_MAX_AGE = 6 * 60 * 60 * 1000;
  const REQUEST_TIMEOUT = 12000;
  const MAX_ATTEMPTS = 3;
  let loading = false;
  let displayedAt = 0;
  let voteRequest = null;
  let pendingVoteRefresh = false;

  function textValue(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function webUrl(value) {
    try {
      const url = new URL(textValue(value));
      return ["http:", "https:"].includes(url.protocol) ? url.href : "";
    } catch {
      return "";
    }
  }

  function relativeTime(value) {
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) return "Time unavailable";
    const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
    if (minutes < 1) return "Just now";
    if (minutes < 60) return minutes + (minutes === 1 ? " minute ago" : " minutes ago");
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + (hours === 1 ? " hour ago" : " hours ago");
    const days = Math.floor(hours / 24);
    return days + (days === 1 ? " day ago" : " days ago");
  }

  function normalizeNews(data) {
    if (!Array.isArray(data)) throw new Error("Expected a news article array");
    const seen = new Set();
    const articles = [];
    for (const item of data) {
      if (!item || typeof item !== "object") continue;
      const title = textValue(item.title);
      const url = webUrl(item.link || item.url);
      if (!title || !url || seen.has(url)) continue;
      seen.add(url);
      const pubDate = textValue(item.pubDate || item.time);
      articles.push({
        title,
        source: textValue(item.source) || "Unknown source",
        category: textValue(item.category) || "World",
        pubDate,
        time: relativeTime(pubDate),
        url,
        image: webUrl(item.image || item.thumbnail || item.media),
        keywords: title.toLowerCase().split(/\s+/).slice(0, 5),
        summary: textValue(item.summary)
      });
    }
    articles.sort((a, b) => (Date.parse(b.pubDate) || 0) - (Date.parse(a.pubDate) || 0));
    if (!articles.length) throw new Error("No usable news articles returned");
    return articles.slice(0, 150);
  }

  function readNewsCache() {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (!cached || !Number.isFinite(cached.savedAt)) return null;
      const age = Date.now() - cached.savedAt;
      if (age < 0 || age > CACHE_MAX_AGE) return null;
      return { articles: normalizeNews(cached.articles), savedAt: cached.savedAt };
    } catch {
      // Storage may be unavailable or contain outdated data.
      return null;
    }
  }

  function saveNewsCache(articles, savedAt) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ articles, savedAt }));
    } catch {
      // A full or blocked browser cache must not stop live news.
    }
  }

  function status(message, canRetry = false) {
    const page = document.getElementById("feed-page");
    if (!page) return;
    let notice = document.getElementById("news-load-status");
    if (!notice) {
      notice = document.createElement("div");
      notice.id = "news-load-status";
      notice.setAttribute("role", "status");
      notice.style.cssText = "margin:14px 0;padding:12px 16px;border:1px solid #444;border-radius:12px;color:#ffd400;background:#111;font-size:14px;line-height:1.5;";
      const grid = page.querySelector(".grid");
      if (grid) grid.before(notice);
      else page.prepend(notice);
    }
    notice.hidden = !message;
    notice.textContent = message;
    if (canRetry) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "back-button";
      button.style.marginLeft = "12px";
      button.textContent = "Try again";
      button.addEventListener("click", () => window.loadRealNews());
      notice.appendChild(button);
    }
  }

  function cachedLabel(timestamp) {
    return "Showing news last retrieved " + new Date(timestamp).toLocaleString() + ".";
  }

  function showUnavailable() {
    window.rawArticles = [];
    window.allStories = [];
    for (const id of ["top-story-container", "trending-container", "talkingAboutContainer", "feed-container"]) {
      const element = document.getElementById(id);
      if (element) {
        element.textContent = "Waiting for news.";
        element.onclick = null;
      }
    }
    status("News is temporarily unavailable. Please try again shortly.", true);
  }

  function renderNews(articles, retrievedAt) {
    const stories = groupArticlesIntoStories(articles);
    if (!Array.isArray(stories) || !stories.length) throw new Error("No stories could be grouped");
    const previousArticles = window.rawArticles;
    const previousStories = window.allStories;
    window.rawArticles = articles;
    window.allStories = stories;
    try {
      // Keep the existing category or search selection on refresh.
      const query = document.querySelector(".search")?.value.trim();
      const active = document.querySelector(".nav button.active")?.textContent.trim();
      if (query && typeof searchStories === "function") {
        searchStories(query);
      } else if (["Good", "Bad"].includes(active) && typeof filterBy === "function") {
        filterBy(active, document.querySelector(".nav button.active"));
      } else if (["World", "Tech", "Business"].includes(active) && typeof filterByCategory === "function") {
        filterByCategory(active, document.querySelector(".nav button.active"));
      } else {
        renderTopStory(stories);
        renderTrending(stories);
        renderTalkingAbout(stories);
        renderFeed(stories);
      }
    } catch (error) {
      window.rawArticles = previousArticles;
      window.allStories = previousStories;
      throw error;
    }
    displayedAt = retrievedAt;
  }

  // Votes load independently: a voting error must not replace the news feed.
  function refreshVotes() {
    if (typeof loadAllCommunityVotes !== "function") return;
    if (voteRequest) {
      pendingVoteRefresh = true;
      return;
    }
    voteRequest = Promise.resolve()
      .then(() => loadAllCommunityVotes())
      .catch(error => console.warn("Community votes could not be refreshed:", error))
      .finally(() => {
        voteRequest = null;
        if (pendingVoteRefresh) {
          pendingVoteRefresh = false;
          refreshVotes();
        }
      });
  }

  async function requestNews(attempt) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    try {
      const response = await fetch("/api/news", {
        signal: controller.signal,
        cache: attempt === 1 ? "default" : "reload",
        headers: { Accept: "application/json" }
      });
      if (!response.ok) throw new Error("News API returned HTTP " + response.status);
      return normalizeNews(await response.json());
    } finally {
      clearTimeout(timer);
    }
  }

  window.loadRealNews = async function loadRealNews() {
    if (loading) return;
    loading = true;
    try {
      if (!displayedAt) {
        const cached = readNewsCache();
        if (cached) {
          try {
            renderNews(cached.articles, cached.savedAt);
          } catch (error) {
            console.warn("Cached news could not be displayed:", error);
          }
        }
      }

      status(displayedAt
        ? cachedLabel(displayedAt) + " Checking for updates..."
        : "Loading live news...");

      let lastError;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        let articles;
        try {
          articles = await requestNews(attempt);
        } catch (error) {
          lastError = error;
          console.warn("News request attempt " + attempt + " failed:", error);
          if (attempt < MAX_ATTEMPTS) {
            status(displayedAt
              ? cachedLabel(displayedAt) + " Reconnecting..."
              : "Reconnecting to the news feed...");
            await new Promise(resolve => setTimeout(resolve, attempt * 1000));
          }
          continue;
        }

        // Do not interrupt a reader who opened a story during a refresh.
        if (displayedAt && typeof currentOpenStoryId !== "undefined" && currentOpenStoryId) {
          status(cachedLabel(displayedAt) + " New stories will appear on the next refresh.");
          saveNewsCache(articles, Date.now());
          refreshVotes();
          return;
        }

        const savedAt = Date.now();
        renderNews(articles, savedAt);
        saveNewsCache(articles, savedAt);
        status("");
        refreshVotes();
        console.info("Loaded news from /api/news:", articles.length);
        return;
      }

      throw lastError || new Error("News request failed");
    } catch (error) {
      console.error("News loading failed:", error);
      if (displayedAt) {
        status(cachedLabel(displayedAt) + " Live news is temporarily unavailable.", true);
        refreshVotes();
      } else {
        showUnavailable();
      }
    } finally {
      loading = false;
    }
  };

  function start() {
    // Start after the index page's own DOMContentLoaded setup.
    setTimeout(() => window.loadRealNews(), 0);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }

  window.addEventListener("online", () => {
    if (!document.hidden && !(typeof currentOpenStoryId !== "undefined" && currentOpenStoryId)) {
      window.loadRealNews();
    }
  });
})();