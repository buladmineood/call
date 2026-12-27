// Входната точка: проверява заявката и сесията и препраща. Правилата са в Zayavki.
import { WorkerEntrypoint } from 'cloudflare:workers';
import { MAKS_FAYLOVE, SESIYA_MS, Zayavki } from './zayavki.js';
import { obekt } from './obekti.js';
import { zaglavki } from './pokazvane.js';
import * as vlizane from './vlizane.js';
export { Zayavki };

const MAKS_TYALO = 256 * 1024, MAKS_S_FAYLOVE = Math.ceil(MAKS_FAYLOVE * 1.4), VHOD_MS = 10 * 60_000;
const KARTINKI = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp'];
const otgovor = (x, status = 200) => Response.json(x, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' } });
const otkaz = (status, greshka) => otgovor({ greshka }, status);
const kato = (r) => { if (!r.greshka) return otgovor(r); const { status, ...x } = r; return otgovor(x, status ?? 400); };
const IME = { sesiya: '__Host-call_sesiya', vhod: '__Host-call_vhod' };
const otBiskvitka = (req, ime) => new RegExp(`(?:^|;\\s*)${IME[ime]}=([0-9a-f]{64})(?:;|$)`).exec(req.headers.get('Cookie') ?? '')?.[1] ?? null;
const biskvitka = (ime, token, ms) => `${IME[ime]}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ms / 1000}`;
const kam = (adres, ...b) => { const r = new Response(null, { status: 302, headers: { Location: adres, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } }); for (const x of b) r.headers.append('Set-Cookie', x); return r; };
const dannite = (exports) => obekt(exports, 'Zayavki', 'zayavki');

// Само за id.buladmin.eu, през вътрешна връзка между двата Worker-а. По интернет няма адрес, който да води тук.
export class LichniDanni extends WorkerEntrypoint {
  obrabotvane(chovek) { return dannite(this.ctx.exports).obrabotvane(chovek); }
}

/** За клиентите, на публичния сайт: страницата за оценка и логото в писмата. call.buladmin.eu е само за екипа и там това не се отваря. */
const OTSENKA = '/otsenka/';
async function otsenka(req, env, ctx, url) {
  const kakvo = url.origin === env.VANSHEN && url.pathname.startsWith(OTSENKA) ? url.pathname.slice(OTSENKA.length) : null;
  if (req.method === 'POST' && kakvo === 'zapis') {
    const origin = req.headers.get('Origin');
    if ((origin && origin !== url.origin) || !req.headers.get('Content-Type')?.startsWith('application/json')) return otkaz(403, 'Заявката не идва от сайта на БУЛАДМИН.');
    const tekst = await req.text();
    if (tekst.length > 10_000) return otkaz(413, 'Коментарът е твърде дълъг.');
    let t; try { t = JSON.parse(tekst); } catch { t = null; }
    return t && typeof t === 'object' ? kato(await dannite(ctx.exports).otseni(t)) : otkaz(400, 'Заявката не може да се прочете.');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return otkaz(405, 'Непозволен метод.');
  const fayl = kakvo === '' || kakvo === 'otsenka.js' ? url.pathname : /^(obshto\/(call\.css|api\.js|html\.js)|brand\/[\w./-]+)$/.test(kakvo) ? `/${kakvo}` : '/nyama-takava';
  const r = await env.STRANITSI.fetch(new Request(url.origin + fayl, { method: req.method, headers: req.headers })), s = new Response(r.body, r);
  if (url.origin !== env.OSNOVA) s.headers.delete('Strict-Transport-Security'); // правилото за сайта се решава в него
  return s;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), put = url.pathname, pishe = req.method === 'POST';
    if (!env.PRIMER && url.protocol === 'http:') { url.protocol = 'https:'; return new Response(null, { status: 301, headers: { Location: url.href } }); }
    if (put.startsWith(OTSENKA) || url.origin !== env.OSNOVA) return otsenka(req, env, ctx, url);
    if (!put.startsWith('/api/')) return env.STRANITSI.fetch(req);
    if (!pishe && req.method !== 'GET') return otkaz(405, 'Непозволен метод.');
    if (!env.PRIMER && !env.OTVOREN) return otkaz(503, 'Системата още не е отворена.');
    const danni = dannite(ctx.exports), token = otBiskvitka(req, 'sesiya'), q = url.searchParams, deystvie = `${req.method} ${put.slice(5)}`;

    // ---- вход през id: адреси, които браузърът отваря сам
    switch (deystvie) {
      case 'GET auth/buladmin/start': {
        const { kam: adres, ...x } = await vlizane.nachalo(env, env.OSNOVA);
        return kam(adres, biskvitka('vhod', await danni.zapomni(x, VHOD_MS), VHOD_MS));
      }
      case 'GET auth/buladmin/callback': {
        const kray = biskvitka('vhod', '', 0), t = otBiskvitka(req, 'vhod'), x = t && (await danni.vzemi(t));
        if (!x || x.state !== q.get('state') || !q.get('code')) return kam('/?greshka=vhod', kray);
        try { return kam('/', kray, biskvitka('sesiya', await danni.novaSesiya(await vlizane.kray(env, env.OSNOVA, q.get('code'), x)), SESIYA_MS)); } catch (g) { console.error('Влизане през id:', g?.message); return kam('/?greshka=vhod', kray); }
      }
      // Само локално: вход без id, за да се видят екраните.
      case 'GET primer/vlez': {
        if (!env.PRIMER) break;
        const m = q.get('kato') ?? 'maria@firma.example.com';
        return kam('/', biskvitka('sesiya', await danni.novaSesiya({ profil: `primer-${m}`, imeyl: m, ime: m.startsWith('maria') ? 'Мария Петрова' : 'Георги Иванов', sKod: !q.has('bezkod') }), SESIYA_MS));
      }
    }

    let t = {};
    if (pishe) {
      // Чужд сайт не може да прати JSON от името на влезлия човек.
      const origin = req.headers.get('Origin');
      if ((origin && origin !== url.origin) || !req.headers.get('Content-Type')?.startsWith('application/json')) return otkaz(403, 'Заявката не идва от call.buladmin.eu.');
      if (deystvie === 'POST izlez') {
        if (token) await danni.izlez(token);
        const r = otgovor({ kam: `${env.ID_ADRES}/izhod/?ot=call` }); r.headers.append('Set-Cookie', biskvitka('sesiya', '', 0)); return r;
      }
    }
    const az = token ? await danni.koy(token) : null;
    if (!az) return otkaz(401, 'Влезте отново.');
    if (!az.rolya) return otkaz(403, 'Този профил няма достъп до общата поща. Управител може да го добави от „Настройки“.');
    if (pishe) {
      const maks = ['POST otgovor', 'POST novo'].includes(deystvie) ? MAKS_S_FAYLOVE : MAKS_TYALO;
      if (Number(req.headers.get('Content-Length')) > maks) return otkaz(413, 'Файловете са над 15 MB общо.');
      const tekst = await req.text();
      if (tekst.length > maks) return otkaz(413, 'Файловете са над 15 MB общо.');
      try { t = JSON.parse(tekst); } catch { t = null; }
      if (!t || typeof t !== 'object') return otkaz(400, 'Заявката не може да се прочете.');
    }

    if (deystvie === 'GET az') return otgovor({ ime: az.ime, imeyl: az.imeyl, rolya: az.rolya, kod: !az.sKod, ...(az.sKod && { broy: await danni.broy(az) }) });
    if (!az.sKod) {
      if (deystvie === 'POST kod') return kato(await danni.pratiKod(token, az));
      if (deystvie === 'POST proverikod') return kato(await danni.proveriKod(token, t.kod));
      return otgovor({ greshka: 'Въведете кода от имейла.', kod: true }, 401);
    }

    // ---- писмата в рамка и файловете към тях
    const fayl = !pishe && /^\/api\/prilozhenie\/(\d+)\/([^/]+)$/.exec(put);
    if (fayl) {
      const r = await danni.prilozhenie(az, fayl[1], decodeURIComponent(fayl[2]));
      if (r.greshka) return kato(r);
      const vid = r.vid.toLowerCase().split(';')[0], kartinka = KARTINKI.includes(vid);
      return new Response(r.telo, { headers: { 'Content-Type': kartinka ? vid : 'application/octet-stream', 'Content-Disposition': `${kartinka ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(r.ime ?? 'fayl').replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" } });
    }
    const n = q.get('n');
    switch (deystvie) {
      case 'GET pismo': {
        const r = await danni.pismo(az, n, q.has('tsyaloto'));
        if (r.greshka) return new Response(`<!DOCTYPE html><meta charset="utf-8"><p style="font:16px sans-serif">${r.greshka}</p>`, { status: r.status, headers: zaglavki(url.origin, false) });
        return new Response(r.html, { headers: zaglavki(url.origin, q.has('kartinki'), env.VANSHEN) });
      }
      case 'GET pregled': return new Response(await danni.pregled(az, n, q.has('chas'), q.get('ot')), { headers: zaglavki(url.origin, false, env.VANSHEN) });
      case 'GET spisak': return kato(await danni.spisak(az, { pogled: q.get('pogled'), tarsi: q.get('q'), predi: q.get('predi'), sluzhitel: q.get('sluzhitel'), etiket: q.get('etiket'), kutiya: q.get('kutiya') }));
      case 'GET zayavka': return kato(await danni.zayavka(az, n));
      case 'GET faylove': return kato(await danni.faylovete(az, n));
      case 'GET novo': return kato(await danni.novata(az));
      case 'GET podpis': return kato(await danni.podpisat(az));
      case 'POST podpis': return kato(await danni.zapaziPodpis(az, t));
      case 'POST poemi': return kato(await danni.poemi(az, t.n, t.vmesto));
      case 'POST vazlozhi': return kato(await danni.vazlozhi(az, t.n, t.komu));
      case 'POST priklyuchi': return kato(await danni.priklyuchi(az, t.n));
      case 'POST otvori': return kato(await danni.otvori(az, t.n));
      case 'POST belezhka': return kato(await danni.belezhka(az, t.n, t.tekst));
      case 'POST chernova': return kato(await danni.chernova(az, t.n, t.tekst));
      case 'POST otgovor': return kato(await danni.otgovor(az, t));
      case 'POST novo': return kato(await danni.novo(az, t));
      case 'POST napomni': return kato(await danni.napomni(az, t.n, t.dni));
      case 'POST etiket': return kato(await danni.etiket(az, t.n, t.etiket));
      case 'GET shabloni': return kato(await danni.shabloni(az));
      case 'POST shabloni': return kato(await danni.zapaziShablon(az, t));
      case 'POST shabloni/iztriy': return kato(await danni.iztriyShablon(az, t.n));
      case 'GET izvestiya': return kato(await danni.klyuchZaIzvestiya());
      case 'POST ustroystvo': return kato(await danni.ustroystvo(az, t));
      case 'POST ustroystvo/mahni': return kato(await danni.mahniUstroystvo(az, t));
    }
    const zaUpravitel = {
      'GET nastroyki': () => danni.nastroyki(), 'POST nastroyki': () => danni.zapaziNastroyki(t), 'POST ekip': () => danni.dobavi(t), 'POST izvadi': () => danni.izvadi(az, t),
      'POST etiketi': () => danni.zapaziEtiket(t), 'POST etiketi/iztriy': () => danni.iztriyEtiket(t.n), 'GET otchet': () => danni.otchet(az, q.get('period'), q.get('kutiya')), 'POST kutii': () => danni.zapaziKutiya(az, t),
      'POST razpredeli': () => danni.razpredeli(t), 'POST razpredeli/mahni': () => danni.mahniAdres(t),
    };
    if (Object.hasOwn(zaUpravitel, deystvie)) return az.rolya === 'upravitel' ? kato(await zaUpravitel[deystvie]()) : otkaz(403, 'Това може само управител.');
    return otkaz(404, 'Няма такъв адрес.');
  },
};
