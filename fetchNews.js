
let newsLoading = false;

function safeNewsUrl(value) {
  try {
    const url = new URL(value);

    if (url.protocol === "https:" || url.protocol === "http:") {
      return url.href;
    }
  } catch (error) {
    return "";
  }

  return "";
}

function getRelativeTime(date) {
  const timestamp = Date.parse(date);

  if (!Number.isFinite(timestamp)) {
    return "Unknown time";
  }

  const minutes = Math.max(
    0,
    Math.floor((Date.now() - timestamp) / 60000)
  );

  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} minutes ago`;

  const hours = Math.floor(minutes / 60);

  if (hours < 24) {
    return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }

  const days = Math.floor(hours / 24);

  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

async function loadRealNews() {
  if (newsLoading) return;

  newsLoading = true;

  try {
    const response = await fetch("/api/news");

    if (!response.ok) {
      throw new Error("Failed to fetch news");
    }

    const articlesFromApi = await response.json();

    if (!Array.isArray(articlesFromApi)) {
      throw new Error("Invalid news response");
    }

    const seenUrls = new Set();

    const allArticles = articlesFromApi
      .filter(article => article && typeof article === "object")
      .map(article => {
        const title = String(article.title || "").trim();

        return {
          title,
          source: String(article.source || "Unknown source"),
          category: String(article.category || "World"),
          pubDate: article.pubDate || "",
          time: getRelativeTime(article.pubDate),
          url: safeNewsUrl(article.link || article.url),
          image: safeNewsUrl(
            article.image ||
            article.thumbnail ||
            article.media
          ),
          keywords: title.toLowerCase().split(" ").slice(0, 5),
          summary: String(article.summary || "").trim()
        };
      })
      .filter(article => article.title && article.url)
      .sort((a, b) => {
        return (
          (Date.parse(b.pubDate) || 0) -
          (Date.parse(a.pubDate) || 0)
        );
      })
      .filter(article => {
        if (seenUrls.has(article.url)) {
          return false;
        }

        seenUrls.add(article.url);
        return true;
      });

    window.rawArticles = allArticles;

    window.allStories =
      groupArticlesIntoStories(allArticles);

    renderTopStory(window.allStories);
    renderTrending(window.allStories);
    renderTalkingAbout(window.allStories);
    renderFeed(window.allStories);

    await loadAllCommunityVotes();

    console.log(
      "Good / Bad News loaded:",
      allArticles.length,
      "articles"
    );

  } catch (error) {
    console.error("News loading failed:", error);

    if (!window.allStories?.length) {
      const message = `
        <div class="loading-box">
          News is temporarily unavailable.
          Please try again shortly.
          <br><br>
          <button
            class="back-button"
            onclick="loadRealNews()"
          >
            Try Again
          </button>
        </div>
      `;

      [
        "top-story-container",
        "trending-container",
        "talkingAboutContainer",
        "feed-container"
      ].forEach(id => {
        const container = document.getElementById(id);

        if (container) {
          container.innerHTML = message;
        }
      });
    }

  } finally {
    newsLoading = false;
  }
}

document.addEventListener("DOMContentLoaded", loadRealNews);
