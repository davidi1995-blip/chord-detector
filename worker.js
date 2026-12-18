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

async function getHtml(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'he,en;q=0.8' }, cf: { cacheTtl: 86400 } });
  if (!r.ok) return '';
  return await r.text();
}

async function find(site, title, artist) {
  if (site === 'ug') {
    const q = (artist + ' ' + title).trim();
    const search = 'https://www.ultimate-guitar.com/search.php?search_type=title&value=' + encodeURIComponent(q);
    let url = null;
    try { url = ugPick(await getHtml(search), title, artist); } catch (e) {}
    if (!url) try { url = ugPick(await getHtml('https://www.ultimate-guitar.com/search.php?search_type=title&value=' + encodeURIComponent(title)), title, artist); } catch (e) {}
    return { url: url || search, direct: !!url };
  }
  const base = 'https://www.tab4u.com/resultsSimple?tab=songs&type=song&q=';
  const search = base + encodeURIComponent(title);
  let url = null;
  try { url = tab4uPick(await getHtml(search), title, artist); } catch (e) {}
  if (!url && artist) try { url = tab4uPick(await getHtml(base + encodeURIComponent(artist + ' ' + title)), title, artist); } catch (e) {}
  return { url: url || search, direct: !!url };
}

export default {
  async fetch(request) {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET', 'Cache-Control': 'public, max-age=3600' };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    const p = new URL(request.url).searchParams;
    const title = (p.get('title') || '').slice(0, 200), artist = (p.get('artist') || '').slice(0, 200);
    if (!title) return new Response(JSON.stringify({ ok: true, service: 'chord-links' }), { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
    const out = await find(p.get('site') === 'ug' ? 'ug' : 'tab4u', title, artist);
    if (p.get('go') === '1') return Response.redirect(out.url, 302);
    return new Response(JSON.stringify(out), { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
  }
};
