/* Save as functions/archive.js. Public, read-only archived coverage. */
const SITE = "https://thegoodbadnews.com";
const PAGE_SIZE = 24;
const ID_PATTERN = /^[a-f0-9]{32}$/;
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function webUrl(value) {
  try {
    const u = new URL(value);
    return ["http:", "https:"].includes(u.protocol) ? u.href : "";
  } catch { return ""; }
}
function dateLabel(value) {
  const d = new Date(typeof value === "string" ? value.replace(" ", "T") : value);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0,10) : "Date unavailable";
}
function response(title, description, body, code = 200, canonical = SITE + "/archive") {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} | Good / Bad News</title>
<meta name="description" content="${escapeHtml(description)}">
<meta name="robots" content="noindex,follow">
<link rel="canonical" href="${escapeHtml(canonical)}">
<meta property="og:type" content="website"><meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}"><meta property="og:url" content="${escapeHtml(canonical)}">
<style>
*{box-sizing:border-box}body{margin:0;background:#000;color:#fff;font:16px/1.65 Arial,sans-serif}
header{border-bottom:2px solid #ffd400;background:#000}nav{max-width:1120px;margin:auto;padding:15px 20px;display:flex;gap:18px;align-items:center;flex-wrap:wrap}
.logo{font-size:26px;font-weight:800;color:white;text-decoration:none;margin-right:auto}.logo span{color:#ffd400}
a{color:#ffd400}main{max-width:1120px;margin:auto;padding:30px 20px 65px}
h1{font-size:clamp(28px,5vw,43px);line-height:1.12;margin:12px 0 20px}h2{font-size:20px;line-height:1.4}
p{color:#d0d0d0}.muted{color:#999;font-size:14px}.tag{color:#ffd400;font-weight:700;text-transform:uppercase;font-size:13px;letter-spacing:.07em}
.panel,.entry{border:1px solid #62602d;background:#101010;border-radius:18px;padding:20px}
.layout{display:grid;grid-template-columns:1.1fr .9fr;gap:18px}.list{display:grid;grid-template-columns:1fr 1fr;gap:14px}.entry h2{margin:8px 0}.entry a{text-decoration:none}
.entry a:hover{text-decoration:underline}.sources{display:grid;gap:12px}.sources .entry{padding:15px}.sources h3{margin:4px 0;font-size:17px}
button,.button{display:inline-block;background:#111;border:1px solid #ffd400;border-radius:999px;font:700 14px Arial;color:#ffd400;padding:11px 15px;cursor:pointer;text-decoration:none}
button:hover,.button:hover,button[aria-pressed=true]{background:#ffd400;color:#000}button:disabled{opacity:.6;cursor:wait}
.actions,.pagination{display:flex;gap:10px;flex-wrap:wrap;margin:18px 0}
.vote-row{display:flex;justify-content:space-between;color:#ddd;font-size:14px}.bar{height:8px;border-radius:99px;background:#252525;overflow:hidden;margin:6px 0 12px}.bar span{display:block;height:100%}
#good-bar{background:#63e07b}#mixed-bar{background:#ffd400}#bad-bar{background:#ff6b6b}
footer{border-top:1px solid #333;padding:25px;text-align:center;color:#999;font-size:14px}footer a{margin:0 9px}
@media(max-width:750px){.layout,.list{grid-template-columns:1fr}main{padding:24px 15px 50px}}
</style></head><body><header><nav><a href="/" class="logo">Good / <span>Bad</span> News</a><a href="/">Live feed</a><a href="/archive">Archive</a><a href="/about.html">About us</a></nav></header>
<main>${body}</main><footer><a href="/about.html">About Us</a><a href="/editorial-policy.html">Editorial Standards</a><a href="/privacy.html">Privacy Policy</a><a href="/contact.html">Contact Us</a></footer></body></html>`, {
    status: code, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, follow" }
  });
}
function errorPage(message, status) {
  return response("Coverage unavailable", message, `<h1>Coverage unavailable</h1><p>${escapeHtml(message)}</p><a class="button" href="/">Return to live news</a>`, status);
}
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const id = url.searchParams.get("story");
  const check = url.searchParams.get("check") === "1";
  if (!env.DB) return errorPage("Archive is not connected yet.", 503);
  try {
    if (id !== null) {
      if (!ID_PATTERN.test(id)) return errorPage("Invalid story link.", 400);
      const row = await env.DB.prepare("SELECT * FROM coverage_archive WHERE id = ?").bind(id).first();
      if (check) return Response.json({ available: Boolean(row) }, { status: row ? 200 : 404,
        headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
      if (!row) return errorPage("This story has not been archived yet.", 404);
      return storyPage(row);
    }
    const rawPage = Number(url.searchParams.get("page") || 1);
    const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? Math.min(rawPage, 1000) : 1;
    const { results = [] } = await env.DB.prepare(`SELECT id,title,category,published_at,created_at FROM coverage_archive
      ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).bind(PAGE_SIZE + 1, (page - 1) * PAGE_SIZE).all();
    const cards = results.slice(0, PAGE_SIZE).map(row => `<article class="entry"><div class="tag">${escapeHtml(row.category)}</div>
      <h2><a href="/archive?story=${escapeHtml(row.id)}">${escapeHtml(row.title)}</a></h2><div class="muted">Archived ${escapeHtml(dateLabel(row.created_at + "Z"))}</div></article>`).join("");
    const pagination = `<div class="pagination">${page > 1 ? `<a class="button" href="/archive?page=${page-1}">← Previous</a>` : ""}
      ${results.length > PAGE_SIZE ? `<a class="button" href="/archive?page=${page+1}">Next →</a>` : ""}</div>`;
    return response("News archive","Browse previously captured news coverage and community polls.",
      `<div class="tag">Previous coverage</div><h1>News archive</h1><p>Browse automatically saved snapshots of linked reporting. Each story retains its original community poll.</p>
      <div class="list">${cards}</div>${cards ? "" : '<p>No archived stories on this page yet. Open the live news feed and check again shortly.</p>'}${pagination}`,
      200, SITE + "/archive" + (page > 1 ? "?page=" + page : ""));
  } catch (error) {
    console.error("Archive read failed:", error);
    return errorPage("The archive is temporarily unavailable. Please try again shortly.", 503);
  }
}
function storyPage(row) {
  const canonical = SITE + "/archive?story=" + encodeURIComponent(row.id);
  let sources = [];
  try { sources = JSON.parse(row.sources_json); } catch {}
  if (!Array.isArray(sources)) sources = [];
  const sourceCards = sources.map(source => {
    const link = webUrl(source.url);
    return link ? `<article class="entry"><div class="tag">${escapeHtml(source.name)}</div><h3>${escapeHtml(source.headline)}</h3><a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Read original report →</a></article>` : "";
  }).join("");
  return response(row.title,"Compare linked reporting and view community votes on this archived story.",
    `<a href="/archive">← News archive</a><div class="layout" style="margin-top:18px">
<article class="panel" id="archived-story" data-vote-id="${escapeHtml(row.vote_id)}">
<div class="tag">${escapeHtml(row.category)} · Archived coverage</div><h1>${escapeHtml(row.title)}</h1>
<p class="muted">Saved ${escapeHtml(dateLabel(row.created_at + "Z"))}${row.published_at ? " · First report " + escapeHtml(dateLabel(row.published_at)) : ""}</p>
<p>This snapshot links to publisher reporting collected when the story was first archived. It may not reflect later developments.</p>
<div class="actions"><button id="share">Share story</button><button id="copy">Copy link</button></div><p id="share-status" role="status"></p>
<section aria-label="Community voting"><h2>How do readers see this story?</h2>
${["good","mixed","bad"].map(v=>`<div class="vote-row"><span>${v[0].toUpperCase()+v.slice(1)}</span><strong id="${v}-percent">—</strong></div><div class="bar"><span id="${v}-bar" style="width:0"></span></div>`).join("")}
<p id="vote-status" class="muted" role="status">Loading votes…</p>
<div class="actions">${["good","mixed","bad"].map(v=>`<button data-vote="${v}" aria-pressed="false">${v[0].toUpperCase()+v.slice(1)}</button>`).join("")}</div></section></article>
<aside><h2>Linked reporting</h2><div class="sources">${sourceCards || "<p>No linked reports available.</p>"}</div></aside></div>
<script>
(function(){
const storyId=document.getElementById("archived-story").dataset.voteId;
const buttons=[...document.querySelectorAll("[data-vote]")];
const status=document.getElementById("vote-status");
const shareStatus=document.getElementById("share-status");
const link=${JSON.stringify(canonical)};
let busy=false, revision=0;
function display(data){
  const total=Number(data.total)||0;
  let selected="";
  try {selected=localStorage.getItem("my-vote-"+storyId)||"";}catch{}
  for(const vote of ["good","mixed","bad"]){
    const pct=total?Math.round((Number(data[vote])||0)*100/total):0;
    document.getElementById(vote+"-percent").textContent=pct+"%";
    document.getElementById(vote+"-bar").style.width=pct+"%";
  }
  for(const button of buttons)button.setAttribute("aria-pressed",String(button.dataset.vote===selected));
  status.textContent=total+" community "+(total===1?"vote":"votes");
}
const version=revision;
fetch("/api/votes?storyId="+encodeURIComponent(storyId),{cache:"no-store"})
.then(r=>{if(!r.ok)throw Error();return r.json()})
.then(data=>{if(revision===version)display(data)})
.catch(()=>{if(revision===version)status.textContent="Votes temporarily unavailable."});
for(const button of buttons)button.addEventListener("click",async()=>{
  if(busy)return;
  busy=true;revision++;buttons.forEach(b=>b.disabled=true);
  try{
    let voterId=localStorage.getItem("goodbad-voter-id");
    if(!voterId){voterId=crypto.randomUUID();localStorage.setItem("goodbad-voter-id",voterId);}
    const r=await fetch("/api/votes",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({storyId,voterId,voteType:button.dataset.vote})});
    if(!r.ok)throw Error();const data=await r.json();
    localStorage.setItem("my-vote-"+storyId,button.dataset.vote);display(data);
  }catch{status.textContent="Vote could not be saved. Please try again.";}
  finally{busy=false;buttons.forEach(b=>b.disabled=false);}
});
async function copy(){try{await navigator.clipboard.writeText(link);shareStatus.textContent="Link copied.";}catch{shareStatus.textContent=link;}}
document.getElementById("copy").addEventListener("click",copy);
document.getElementById("share").addEventListener("click",async()=>{if(navigator.share){try{await navigator.share({title:document.title,url:link});}catch(e){if(e.name!=="AbortError")await copy();}}else await copy();});
})();
</script>`,200,canonical);
}