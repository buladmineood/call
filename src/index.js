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

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), put = url.pathname, pishe = req.method === 'POST';
    if (!env.PRIMER && url.protocol === 'http:') { url.protocol = 'https:'; return new Response(null, { status: 301, headers: { Location: url.href } }); }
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
      const r = await danni.prilozhenie(fayl[1], decodeURIComponent(fayl[2]));
      if (r.greshka) return kato(r);
      const vid = r.vid.toLowerCase().split(';')[0], kartinka = KARTINKI.includes(vid);
      return new Response(r.telo, { headers: { 'Content-Type': kartinka ? vid : 'application/octet-stream', 'Content-Disposition': `${kartinka ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(r.ime ?? 'fayl').replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" } });
    }
    const n = q.get('n');
    switch (deystvie) {
      case 'GET pismo': {
        const r = await danni.pismo(n, q.has('tsyaloto'));
        if (r.greshka) return new Response(`<!DOCTYPE html><meta charset="utf-8"><p style="font:16px sans-serif">${r.greshka}</p>`, { status: r.status, headers: zaglavki(url.origin, false) });
        return new Response(r.html, { headers: zaglavki(url.origin, q.has('kartinki')) });
      }
      case 'GET pregled': return new Response(await danni.pregled(az, n), { headers: zaglavki(url.origin, false) });
      case 'GET spisak': return kato(await danni.spisak(az, { pogled: q.get('pogled'), tarsi: q.get('q'), predi: q.get('predi'), sluzhitel: q.get('sluzhitel') }));
      case 'GET zayavka': return kato(await danni.zayavka(az, n));
      case 'GET faylove': return kato(await danni.faylovete(n));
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
    }
    if (['GET nastroyki', 'POST nastroyki', 'POST ekip', 'POST izvadi'].includes(deystvie)) {
      if (az.rolya !== 'upravitel') return otkaz(403, 'Това може само управител.');
      if (deystvie === 'GET nastroyki') return kato(await danni.nastroyki());
      return kato(await (deystvie === 'POST nastroyki' ? danni.zapaziNastroyki(t) : deystvie === 'POST ekip' ? danni.dobavi(t) : danni.izvadi(az, t)));
    }
    return otkaz(404, 'Няма такъв адрес.');
  },
};
