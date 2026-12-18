// שירות קטן ל־Cloudflare Workers: מקבל שם שיר ומבצע, ומחזיר קישור ישיר לדף האקורדים
// ב־Tab4u או ב־Ultimate Guitar. אם לא נמצא דף מתאים, מחזיר את דף החיפוש של האתר.
// שימוש: https://<השם-שלך>.workers.dev/?site=tab4u&title=Wonderwall&artist=Oasis

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

function norm(s) {
  return String(s || '')
    .replace(/&#39;|&#039;|&apos;/g, "'").replace(/&amp;/g, '&')
    .toLowerCase()
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\b(feat|ft)\.?\s.*$/, ' ')
    .replace(/['’`"״׳]/g, '')
    .replace(/[^0-9a-z\u05D0-\u05EA]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
function songOk(found, t) { return found === t || (found.length > 2 && (found.includes(t) || t.includes(found))); }
function artistOk(found, a) {
  if (!a || !found) return false;
  return found === a || found.includes(a) || a.includes(found) ||
    a.split(' ').some(w => w.length > 2 && found.split(' ').includes(w));
}

function tab4uPick(html, title, artist) {
  const seen = new Set(), list = [];
  const re = /tabs\/songs\/(\d+)_([^"'\s<>]+?)\.html/g;
  let m;
  while ((m = re.exec(html))) {
    const path = 'tabs/songs/' + m[1] + '_' + m[2] + '.html';
    if (seen.has(path)) continue; seen.add(path);
    let raw = m[2]; try { raw = decodeURIComponent(raw); } catch (e) {}
    raw = raw.replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    const i = raw.indexOf('_-_');
    if (i < 0) continue;
    list.push({ url: 'https://www.tab4u.com/' + path, artist: norm(raw.slice(0, i).replace(/_/g, ' ')), song: norm(raw.slice(i + 3).replace(/_/g, ' ')) });
  }
  const t = norm(title), a = norm(artist);
  if (!t) return null;
  const hit = list.find(x => songOk(x.song, t) && artistOk(x.artist, a)) || (!a && list.find(x => x.song === t));
  return hit ? hit.url : null;
}

function ugPick(html, title, artist) {
  const m = html.match(/class="js-store"\s+data-content="([^"]*)"/);
  if (!m) return null;
  const txt = m[1].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  let data; try { data = JSON.parse(txt); } catch (e) { return null; }
  const res = (((data.store || {}).page || {}).data || {}).results || [];
  const t = norm(title), a = norm(artist);
  const ok = res.filter(r => r && r.tab_url && /^chords$/i.test(String(r.type || '')) &&
    songOk(norm(r.song_name), t) && artistOk(norm(r.artist_name), a));
  if (!ok.length) return null;
  ok.sort((x, y) => (Number(y.votes) || 0) - (Number(x.votes) || 0) || (Number(y.rating) || 0) - (Number(x.rating) || 0));
  const u = String(ok[0].tab_url);
  return /^https:\/\/tabs\.ultimate-guitar\.com\//.test(u) ? u : null;
}

let LOG = null;
async function getHtml(url) {
  let r;
  try {
    r = await fetch(url, { headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'he-IL,he;q=0.9,en;q=0.8'
    }, redirect: 'follow' });
  } catch (e) { if (LOG) LOG.push({ url, error: String(e) }); return ''; }
  const buf = await r.arrayBuffer();
  const ct = r.headers.get('content-type') || '';
  let cs = (ct.match(/charset=([\w-]+)/i) || [])[1] || 'utf-8';
  let txt;
  try { txt = new TextDecoder(cs).decode(buf); } catch (e) { txt = new TextDecoder('utf-8').decode(buf); }
  if (LOG) LOG.push({ url, status: r.status, type: ct, length: txt.length,
    title: (txt.match(/<title[^>]*>([^<]*)/i) || [])[1] || '',
    tab4uLinks: (txt.match(/tabs\/songs\/\d+_/g) || []).length,
    jsStore: /class="js-store"/.test(txt), ddgLinks: (txt.match(/uddg=/g) || []).length,
    start: txt.slice(0, 300) });
  return r.ok ? txt : '';
}

// גיבוי: חיפוש ב־DuckDuckGo (גרסת HTML) כשהאתר עצמו לא עונה לשירות
async function ddgUrls(q) {
  const html = await getHtml('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q));
  const out = [];
  const re = /uddg=([^&"']+)/g; let m;
  while ((m = re.exec(html))) { try { out.push(decodeURIComponent(m[1])); } catch (e) {} }
  const re2 = /href="(https:\/\/(?:www\.tab4u\.com|tabs\.ultimate-guitar\.com)\/[^"]+)"/g;
  while ((m = re2.exec(html))) out.push(m[1].replace(/&amp;/g, '&'));
  return out;
}
function ugPickUrls(urls, title, artist) {
  const t = norm(title), a = norm(artist);
  for (const u of urls) {
    const m = u.match(/^https:\/\/tabs\.ultimate-guitar\.com\/tab\/([^\/?#]+)\/([^\/?#]+)-chords-(\d+)/);
    if (!m) continue;
    if (songOk(norm(m[2].replace(/-/g, ' ')), t) && artistOk(norm(m[1].replace(/-/g, ' ')), a)) return u.split(/[?#]/)[0];
  }
  return null;
}

async function find(site, title, artist) {
  if (site === 'ug') {
    const q = (artist + ' ' + title).trim();
    const search = 'https://www.ultimate-guitar.com/search.php?search_type=title&value=' + encodeURIComponent(q);
    let url = null;
    try { url = ugPick(await getHtml(search), title, artist); } catch (e) {}
    if (!url) try { url = ugPickUrls(await ddgUrls('site:tabs.ultimate-guitar.com ' + q + ' chords'), title, artist); } catch (e) {}
    return { url: url || search, direct: !!url };
  }
  const base = 'https://www.tab4u.com/resultsSimple?tab=songs&type=song&q=';
  const search = base + encodeURIComponent(title);
  let url = null;
  try { url = tab4uPick(await getHtml(search), title, artist); } catch (e) {}
  if (!url && artist) try { url = tab4uPick(await getHtml(base + encodeURIComponent(artist + ' ' + title)), title, artist); } catch (e) {}
  if (!url) try { url = tab4uPick((await ddgUrls('site:tab4u.com ' + title + ' ' + artist)).join('\n'), title, artist); } catch (e) {}
  return { url: url || search, direct: !!url };
}

export default {
  async fetch(request) {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET', 'Cache-Control': 'public, max-age=3600' };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    const p = new URL(request.url).searchParams;
    const title = (p.get('title') || '').slice(0, 200), artist = (p.get('artist') || '').slice(0, 200);
    if (!title) return new Response(JSON.stringify({ ok: true, service: 'chord-links', version: 2 }), { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
    if (p.get('debug') === '1') LOG = []; else LOG = null;
    const out = await find(p.get('site') === 'ug' ? 'ug' : 'tab4u', title, artist);
    if (LOG) out.debug = LOG;
    if (p.get('go') === '1') return Response.redirect(out.url, 302);
    return new Response(JSON.stringify(out), { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
  }
};
