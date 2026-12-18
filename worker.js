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
// שלד עיצורים, כדי להשוות שם בעברית לשם באותיות לועזיות (אסף אמדורסקי ~ Assaf Amdursky)
const HEB = { 'ב':'b','ג':'g','ד':'d','ו':'','ז':'z','ח':'','ט':'t','י':'','כ':'k','ך':'k','ל':'l','מ':'m','ם':'m','נ':'n','ן':'n','ס':'s','ע':'','פ':'p','ף':'p','צ':'c','ץ':'c','ק':'k','ר':'r','ש':'s','ת':'t','א':'','ה':'' };
function skel(s) {
  s = norm(s).replace(/ /g, '');
  if (/[\u05D0-\u05EA]/.test(s)) s = [...s].map(c => HEB[c] !== undefined ? HEB[c] : (/[0-9]/.test(c) ? c : '')).join('');
  else s = s.replace(/ph/g, 'p').replace(/sh/g, 's').replace(/ch|kh/g, '').replace(/tz|ts/g, 'c').replace(/ck/g, 'k')
    .replace(/[cq]/g, 'k').replace(/x/g, 'ks').replace(/j/g, 'g').replace(/w/g, 'v').replace(/h/g, '')
    .replace(/[aeiouy]/g, '').replace(/f/g, 'p').replace(/v/g, 'b');
  return s.replace(/v/g, 'b').replace(/f/g, 'p').replace(/(.)\1+/g, '$1');
}
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function skelOk(x, y) {
  const a = skel(x), b = skel(y);
  if (a.length < 2 || b.length < 2) return false;
  if (a === b) return true;
  const tol = Math.max(a.length, b.length) >= 5 ? 1 : 0;
  return lev(a, b) <= tol;
}
const heb = s => /[\u05D0-\u05EA]/.test(s), lat = s => /[a-z]/.test(s);
const crossScript = (x, y) => (heb(x) && !heb(y) && lat(y)) || (heb(y) && !heb(x) && lat(x));
function songOk(found, t) {
  if (!found || !t) return false;
  if (found === t || (found.length > 2 && (found.includes(t) || t.includes(found)))) return true;
  return crossScript(found, t) && skelOk(found, t);
}
// הזמר חייב להתאים: שם זהה, שם שמוכל בשם המלא (למשל בהופעה משותפת), או אותו שם באותיות אחרות
function artistOk(found, a) {
  if (!a || !found) return false;
  if (found === a) return true;
  const parts = a.split(/ (?:and|x|with|vs) | ו(?=[\u05D0-\u05EA])/).concat([a]).map(x => x.trim()).filter(x => x.length > 1);
  for (const p of parts) {
    if (found === p) return true;
    const fw = found.split(' '), pw = p.split(' ');
    if (pw.length >= 2 && pw.every(w => fw.includes(w))) return true;          // כל המילים של השם נמצאות
    if (pw.length === 1 && p.length > 3 && fw.includes(p)) return true;         // שם במה של מילה אחת
    if (crossScript(found, p)) {
      if (skelOk(found, p)) return true;
      // שם מלא בתוך שם ארוך יותר (אסף אמדורסקי ותערובת אסקוט)
      const n = pw.length;
      for (let i = 0; i + n <= fw.length; i++) if (skelOk(fw.slice(i, i + n).join(' '), p)) return true;
    }
  }
  return false;
}

function tab4uPick(html, title, artist) {
  const seen = new Set(), list = [];
  const re = /tabs\/songs\/(\d+)_([^"'\s<>]+?)\.html/g;
  let m;
  while ((m = re.exec(html))) {
    const path = 'tabs/songs/' + m[1] + '_' + m[2].replace(/[^\x00-\x7F]+/g, encodeURIComponent) + '.html';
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

// גיבוי: מנועי חיפוש, כשהאתר עצמו לא עונה לשירות (Tab4u מחזיר לשירות דף ריק)
const sleep = ms => new Promise(r => setTimeout(r, ms));
function linksFrom(html) {
  const out = [];
  let m;
  const re = /uddg=([^&"']+)/g;                                   // DuckDuckGo
  while ((m = re.exec(html))) { try { out.push(decodeURIComponent(m[1])); } catch (e) {} }
  const reB = /bing\.com\/ck\/a\?[^"']*?[?&;]u=a1([A-Za-z0-9_-]+)/g;   // Bing (קישור עטוף)
  while ((m = reB.exec(html))) {
    try { let b = m[1].replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '=';
      out.push(new TextDecoder().decode(Uint8Array.from(atob(b), c => c.charCodeAt(0)))); } catch (e) {}
  }
  const reL = /<link>\s*(https?:\/\/[^<\s]+)\s*<\/link>/g;               // RSS
  while ((m = reL.exec(html))) out.push(m[1].replace(/&amp;/g, '&'));
  const re2 = /(https?:)?\/\/(www\.tab4u\.com\/tabs\/songs\/[^"'\s<>&]+|tabs\.ultimate-guitar\.com\/tab\/[^"'\s<>&]+)/g;  // קישור ישיר
  while ((m = re2.exec(html))) out.push('https://' + m[2]);
  return out;
}
async function viaSearch(q, pick) {
  const engines = [
    'https://www.bing.com/search?format=rss&count=20&q=' + encodeURIComponent(q),   // RSS של Bing: קישורים נקיים
    'https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(q),
    'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q),
    'https://www.bing.com/search?setlang=he&q=' + encodeURIComponent(q)
  ];
  for (const u of engines) {
    for (let tryN = 0; tryN < 2; tryN++) {
      const html = await getHtml(u);
      if (html) {
        const links = linksFrom(html), hit = pick(links);
        if (LOG) LOG.push({ engine: u.slice(0, 40), links: links.filter(x => /tab4u|ultimate-guitar/.test(x)).slice(0, 12), picked: hit });
        if (hit) return hit;
        break;
      }
      await sleep(400);
    }
  }
  return null;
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
    if (!url) try { url = await viaSearch('site:tabs.ultimate-guitar.com ' + q + ' chords', l => ugPickUrls(l, title, artist)); } catch (e) {}
    return { url: url || search, direct: !!url };
  }
  const base = 'https://www.tab4u.com/resultsSimple?tab=songs&type=song&q=';
  const search = base + encodeURIComponent(/[\u05D0-\u05EA]/.test(artist) ? (artist + ' ' + title).trim() : title);
  let url = null;
  let first = '';
  try { first = await getHtml(search); url = tab4uPick(first, title, artist); } catch (e) {}
  if (!url && artist && first) try { url = tab4uPick(await getHtml(base + encodeURIComponent(artist + ' ' + title)), title, artist); } catch (e) {}
  if (!url) try { url = await viaSearch('site:tab4u.com ' + title + ' ' + artist, l => tab4uPick(l.join('\n'), title, artist)); } catch (e) {}
  return { url: url || search, direct: !!url };
}

export default {
  async fetch(request) {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET', 'Cache-Control': 'public, max-age=3600' };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    const p = new URL(request.url).searchParams;
    const title = (p.get('title') || '').slice(0, 200), artist = (p.get('artist') || '').slice(0, 200);
    if (!title) return new Response(JSON.stringify({ ok: true, service: 'chord-links', version: 5 }), { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
    if (p.get('debug') === '1') LOG = []; else LOG = null;
    const out = await find(p.get('site') === 'ug' ? 'ug' : 'tab4u', title, artist);
    if (LOG) { out.debug = LOG; cors['Cache-Control'] = 'no-store'; }
    if (p.get('go') === '1') return Response.redirect(out.url, 302);
    return new Response(JSON.stringify(out), { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
  }
};
