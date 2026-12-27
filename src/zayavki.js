// Заявките: номера, кой какво е обработил, екип, подписи и връзката с кутията в Exchange.
// Самите писма остават в Microsoft 365. Тук стои само списъкът им: от кого, тема, начало на текста и час.
import { DurableObject } from 'cloudflare:workers';
import { hash, slucheen } from './obshti.js';
import { Graph } from './graph.js';
import { PrimernaPoshta } from './primer.js';
import * as pisma from './pisma.js';
import { pokazhi } from './pokazvane.js';

const MIN = 60_000, CHAS = 60 * MIN, DEN = 24 * CHAS;
export const SESIYA_MS = 12 * CHAS;
export const MAKS_FAYLOVE = 15 * 1024 * 1024;
const NAZAD_DNI = 7, PAZI_MESETSI = 24, NA_STRANITSA = 50;
const CHESTO = 30_000, RYADKO = 2 * MIN, PISHE_MS = 10 * MIN, PRASHTA_MS = 3 * MIN;
const OTVORENI = "sastoyanie != 'priklyuchena'";
const POLETA = 'id,conversationId,subject,from,sender,toRecipients,ccRecipients,replyTo,receivedDateTime,sentDateTime,bodyPreview,hasAttachments,isDraft';
const otkaz = (status, greshka, oshte) => ({ status, greshka, ...oshte });
const NYAMA = otkaz(404, 'Няма такава заявка.');
const poshta = (x) => String(x ?? '').trim().toLowerCase();
const imeylLi = (m) => m.length <= 254 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(m);
const tekst = (x, nay) => String(x ?? '').trim().slice(0, nay);
const edinRed = (x, nay) => tekst(String(x ?? '').replace(/\s+/g, ' '), nay);
const nomerNa = (n) => `CALL-${n + 1000}`;
const chovek = (x) => ({ imeyl: poshta(x?.emailAddress?.address), ime: edinRed(x?.emailAddress?.name, 120) });
const hora = (x) => (x ?? []).map(chovek).filter((y) => y.imeyl);
const kato = (m) => ({ emailAddress: { address: m } });

export class Zayavki extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS nastroyki (ime TEXT PRIMARY KEY, stoynost TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS zayavki (n INTEGER PRIMARY KEY AUTOINCREMENT, tema TEXT NOT NULL, imeyl TEXT NOT NULL, ime TEXT NOT NULL, sastoyanie TEXT NOT NULL, poel TEXT, otgovoril TEXT, priklyuchil TEXT, neprochetena INTEGER NOT NULL DEFAULT 0, sazdadena INTEGER NOT NULL, posledno INTEGER NOT NULL, prashta INTEGER NOT NULL DEFAULT 0, tarsi TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS zayavki_posledno ON zayavki (posledno);
      CREATE INDEX IF NOT EXISTS zayavki_imeyl ON zayavki (imeyl);
      CREATE TABLE IF NOT EXISTS pisma (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, zayavka INTEGER NOT NULL, razgovor TEXT NOT NULL, vhod INTEGER NOT NULL, ot TEXT NOT NULL, otIme TEXT NOT NULL, do TEXT NOT NULL, kopie TEXT NOT NULL, otgovorNa TEXT NOT NULL, tema TEXT NOT NULL, otkas TEXT NOT NULL, koga INTEGER NOT NULL, koy TEXT, faylove INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS pisma_zayavka ON pisma (zayavka, koga);
      CREATE INDEX IF NOT EXISTS pisma_razgovor ON pisma (razgovor);
      CREATE TABLE IF NOT EXISTS prashtani (id TEXT PRIMARY KEY, danni TEXT NOT NULL, do INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS zhurnal (n INTEGER PRIMARY KEY AUTOINCREMENT, zayavka INTEGER NOT NULL, koga INTEGER NOT NULL, koy TEXT NOT NULL, imeyl TEXT, vid TEXT NOT NULL, kakvo TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS zhurnal_zayavka ON zhurnal (zayavka, n);
      CREATE TABLE IF NOT EXISTS chernovi (zayavka INTEGER NOT NULL, imeyl TEXT NOT NULL, tekst TEXT NOT NULL, promenena INTEGER NOT NULL, PRIMARY KEY (zayavka, imeyl));
      CREATE TABLE IF NOT EXISTS opashka (n INTEGER PRIMARY KEY AUTOINCREMENT, vid TEXT NOT NULL, zayavka INTEGER NOT NULL, opit INTEGER NOT NULL DEFAULT 0, sled INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ekip (imeyl TEXT PRIMARY KEY, ime TEXT NOT NULL DEFAULT '', dlazhnost TEXT NOT NULL DEFAULT '', telefon TEXT NOT NULL DEFAULT '', dostap INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS sesii (hash TEXT PRIMARY KEY, profil TEXT NOT NULL, imeyl TEXT NOT NULL, ime TEXT NOT NULL, sKod INTEGER NOT NULL, do INTEGER NOT NULL, kod TEXT, kodDo INTEGER NOT NULL DEFAULT 0, opiti INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS chakashti (hash TEXT PRIMARY KEY, danni TEXT NOT NULL, do INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS granitsi (klyuch TEXT PRIMARY KEY, broy INTEGER NOT NULL, do INTEGER NOT NULL);
    `);
    this.graf = env.PRIMER ? new PrimernaPoshta(env) : new Graph(env);
    this.kutiya = `/users/${encodeURIComponent(env.KUTIYA)}`;
    this.aktivno = 0; // кога за последно някой е гледал списъка
    this.chete = null;
  }

  // ---- дребни
  #edin(q, ...a) { return this.sql.exec(q, ...a).toArray()[0] ?? null; }
  #vsichki(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  #nastroyka(ime) { const r = this.#edin('SELECT stoynost FROM nastroyki WHERE ime = ?', ime); return r ? JSON.parse(r.stoynost) : null; }
  #zapazi(ime, x) { this.sql.exec('INSERT OR REPLACE INTO nastroyki VALUES (?, ?)', ime, JSON.stringify(x)); }
  #otbelezhi(zayavka, koy, vid, kakvo) { this.sql.exec('INSERT INTO zhurnal (zayavka, koga, koy, imeyl, vid, kakvo) VALUES (?, ?, ?, ?, ?, ?)', zayavka, Date.now(), koy.ime, koy.imeyl ?? null, vid, kakvo); }
  /** true, докато броят за срока не е надхвърлен. */
  #dopuska(klyuch, nay, srok) {
    const sega = Date.now(), r = this.#edin('SELECT broy FROM granitsi WHERE klyuch = ? AND do > ?', klyuch, sega);
    if (r && r.broy >= nay) return false;
    if (r) this.sql.exec('UPDATE granitsi SET broy = broy + 1 WHERE klyuch = ?', klyuch);
    else this.sql.exec('INSERT OR REPLACE INTO granitsi VALUES (?, 1, ?)', klyuch, sega + srok);
    return true;
  }
  #nov(vid, zayavka) { this.sql.exec('INSERT INTO opashka (vid, zayavka, sled) VALUES (?, ?, ?)', vid, zayavka, Date.now()); }
  #otmeti(n) { if (!this.#edin("SELECT 1 AS x FROM opashka WHERE vid = 'otmetka' AND zayavka = ?", n)) this.#nov('otmetka', n); }

  // ---- влизане
  async zapomni(danni, ms) { const t = slucheen(); this.sql.exec('INSERT INTO chakashti VALUES (?, ?, ?)', await hash(t), JSON.stringify(danni), Date.now() + ms); return t; }
  async vzemi(t) {
    const r = this.#edin('DELETE FROM chakashti WHERE hash = ? RETURNING danni, do', await hash(t));
    return r && r.do > Date.now() ? JSON.parse(r.danni) : null;
  }
  async novaSesiya({ profil, imeyl, ime, sKod }) {
    const t = slucheen();
    this.sql.exec('INSERT INTO sesii (hash, profil, imeyl, ime, sKod, do) VALUES (?, ?, ?, ?, ?, ?)', await hash(t), profil, imeyl, ime, sKod ? 1 : 0, Date.now() + SESIYA_MS);
    return t;
  }
  async izlez(t) { this.sql.exec('DELETE FROM sesii WHERE hash = ?', await hash(t)); }
  #upraviteli() { return poshta(this.env.ADMINI).split(/[\s,;]+/).filter(Boolean); }
  #eEkip(imeyl) { return this.#upraviteli().includes(imeyl) || Boolean(this.#edin('SELECT 1 AS x FROM ekip WHERE imeyl = ? AND dostap = 1', imeyl)); }
  /** Влезлият служител, или null. Правото се проверява при всяка заявка, за да важи махането веднага. */
  async koy(t) {
    const s = this.#edin('SELECT profil, imeyl, ime, sKod FROM sesii WHERE hash = ? AND do > ?', await hash(t), Date.now());
    if (!s) return null;
    if (!this.#eEkip(s.imeyl)) return { ...s, rolya: null };
    const p = this.#podpisNa(s.imeyl);
    return { ...s, ime: p.ime || s.ime || s.imeyl, sKod: Boolean(s.sKod), rolya: this.#upraviteli().includes(s.imeyl) ? 'upravitel' : 'sluzhitel' };
  }
  /** Код по имейл за служител, който е влязъл без код от телефона. Копие в „Изпратени“ не остава: кутията я четат и други. */
  async pratiKod(t, { profil, imeyl }) {
    if (!this.#dopuska(`kod|${profil}`, 5, CHAS)) return otkaz(429, 'Поискахте твърде много кодове. Опитайте след час.');
    const kod = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0'), h = await hash(t);
    this.sql.exec('UPDATE sesii SET kod = ?, kodDo = ?, opiti = 0 WHERE hash = ?', await hash(h + kod), Date.now() + 10 * MIN, h);
    try {
      await this.graf.zayavka('POST', `${this.kutiya}/sendMail`, { message: { subject: 'Код за вход в call.buladmin.eu', body: { contentType: 'HTML', content: pisma.kodZaVhod(kod) }, toRecipients: [kato(imeyl)] }, saveToSentItems: false });
    } catch (g) { console.error('Код за вход:', g?.message); return otkaz(502, 'Писмото с кода не тръгна. Опитайте пак.'); }
    return { ok: true };
  }
  async proveriKod(t, kod) {
    const h = await hash(t), dadenKod = await hash(h + String(kod ?? '').replace(/\s/g, ''));
    const s = this.#edin('UPDATE sesii SET opiti = opiti + 1 WHERE hash = ? AND kod IS NOT NULL AND kodDo > ? AND opiti < 5 RETURNING kod', h, Date.now());
    if (!s) return otkaz(410, 'Кодът вече не важи. Поискайте нов.');
    if (s.kod !== dadenKod) return otkaz(422, 'Кодът не е верен.');
    this.sql.exec('UPDATE sesii SET sKod = 1, kod = NULL WHERE hash = ?', h);
    return { ok: true };
  }

  // ---- кутията в Exchange
  /** Чете новото в „Входящи“ и „Изпратени“. Едновременните извиквания чакат едно и също четене. */
  sinhronizirai() { return (this.chete ??= this.#procheti().finally(() => { this.chete = null; })); }
  async #procheti() {
    try {
      const novi = [];
      for (const [papka, vhod] of [['inbox', true], ['sentitems', false]]) novi.push({ ...(await this.#novoto(papka)), papka, vhod });
      // По реда на часа: така отговор от Outlook затваря писмото преди него, а не обратното.
      const vsichki = novi.flatMap(({ redove, vhod }) => redove.map((m) => ({ m, vhod, koga: Date.parse(vhod ? m.receivedDateTime : m.sentDateTime) || Date.now() }))).sort((a, b) => a.koga - b.koga);
      this.ctx.storage.transactionSync(() => {
        for (const { m, vhod, koga } of vsichki) { if (vhod) this.#vhodyashto(m, koga); else this.#izhodyashto(m, koga); }
        for (const { papka, sled } of novi) this.#zapazi(`delta_${papka}`, sled);
        this.#zapazi('procheteno', Date.now()); this.#zapazi('greshka', null);
      });
    } catch (g) {
      console.error('Четене на кутията:', g?.message);
      this.#zapazi('greshka', { koga: Date.now(), kod: g?.status ?? 0 });
    }
  }
  async #novoto(papka) {
    if (!this.#nastroyka('nachalo')) this.#zapazi('nachalo', Date.now() - NAZAD_DNI * DEN);
    const otNachalo = () => {
      const ot = Math.max(this.#nastroyka('nachalo'), (this.#nastroyka('procheteno') ?? 0) - DEN);
      return `${this.kutiya}/mailFolders/${papka}/messages/delta?changeType=created&$select=${POLETA}&$filter=${encodeURIComponent(`receivedDateTime ge ${new Date(ot).toISOString().slice(0, 19)}Z`)}`;
    };
    const zapazen = this.#nastroyka(`delta_${papka}`), redove = [];
    let pat = zapazen ?? otNachalo(), nanovo = !zapazen;
    for (;;) {
      let x;
      try { x = await this.graf.zayavka('GET', pat); } catch (g) {
        // Microsoft помни докъде сме стигнали само за известно време. После се чете от последния ден; познатите писма не се повтарят.
        if (nanovo || !(g.status === 410 || /syncState/i.test(g.kod ?? ''))) throw g;
        nanovo = true; redove.length = 0; pat = otNachalo();
        continue;
      }
      redove.push(...x.value.filter((m) => !m['@removed'] && !m.isDraft));
      if (x['@odata.deltaLink']) return { redove, sled: x['@odata.deltaLink'] };
      pat = x['@odata.nextLink'];
    }
  }
  /** Заявката на писмото. Номерът в темата важи само за човек, който вече участва в нея: иначе всеки би се вмъкнал в чужда заявка. */
  #kamZayavka(m, drugi) {
    const poRazgovor = m.conversationId && this.#edin('SELECT zayavka FROM pisma WHERE razgovor = ? ORDER BY n DESC LIMIT 1', m.conversationId);
    if (poRazgovor) return poRazgovor.zayavka;
    for (const [, nomer] of String(m.subject ?? '').matchAll(pisma.NOMER_V_TEMA)) {
      const n = Number(nomer) - 1000;
      if (this.#uchastnitsi(n).some((u) => drugi.includes(u))) return n;
    }
    return null;
  }
  #uchastnitsi(n) {
    const u = this.#vsichki('SELECT ot, do, kopie, otgovorNa FROM pisma WHERE zayavka = ?', n).flatMap((p) => [p.ot, ...['do', 'kopie', 'otgovorNa'].flatMap((k) => JSON.parse(p[k]).map((x) => x.imeyl))]);
    return [...new Set(u)].filter((x) => x && x !== this.env.KUTIYA);
  }
  #vpishi(m, zayavka, { vhod, koga, koy }) {
    const ot = chovek(m.from ?? m.sender);
    this.sql.exec('INSERT INTO pisma (id, zayavka, razgovor, vhod, ot, otIme, do, kopie, otgovorNa, tema, otkas, koga, koy, faylove) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      m.id, zayavka, m.conversationId ?? '', vhod ? 1 : 0, ot.imeyl, ot.ime, JSON.stringify(hora(m.toRecipients)), JSON.stringify(hora(m.ccRecipients)), JSON.stringify(hora(m.replyTo)), edinRed(m.subject, 300), edinRed(m.bodyPreview, 255), koga, koy ?? null, m.hasAttachments ? 1 : 0);
  }
  #novaZayavka({ tema, imeyl, ime, sastoyanie, poel = null, koga }) {
    const chista = edinRed(String(tema ?? '').replace(pisma.NOMER_V_TEMA, ''), 300) || 'Без тема';
    const { n } = this.#edin('INSERT INTO zayavki (tema, imeyl, ime, sastoyanie, poel, sazdadena, posledno, tarsi) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING n', chista, imeyl, ime, sastoyanie, poel, koga, koga, '');
    this.sql.exec('UPDATE zayavki SET tarsi = ? WHERE n = ?', `${nomerNa(n)} ${chista} ${ime} ${imeyl}`.toLowerCase(), n);
    return n;
  }
  #poznato(id) { return Boolean(this.#edin('SELECT 1 AS x FROM pisma WHERE id = ?', id)); }
  #vhodyashto(m, koga) {
    if (this.#poznato(m.id)) return;
    const ot = chovek(m.from ?? m.sender);
    let n = this.#kamZayavka(m, [ot.imeyl]);
    const z = n && this.#edin('SELECT * FROM zayavki WHERE n = ?', n);
    if (z) {
      const sastoyanie = z.poel ? 'raboti' : 'nova';
      this.sql.exec('UPDATE zayavki SET sastoyanie = ?, neprochetena = 1, posledno = MAX(posledno, ?) WHERE n = ?', sastoyanie, koga, n);
      this.#dobaviZaTarsene(n, `${ot.ime} ${ot.imeyl}`);
      if (z.sastoyanie === 'priklyuchena') this.#otbelezhi(n, { ime: 'Системата' }, 'otvori', 'Отворена отново след ново писмо');
    } else {
      n = this.#novaZayavka({ tema: m.subject, ...ot, ime: ot.ime || ot.imeyl, sastoyanie: 'nova', koga });
      this.sql.exec('UPDATE zayavki SET neprochetena = 1 WHERE n = ?', n);
      const ot_ = this.#nastroyka('potvarzhdenie');
      if (ot_ && koga >= ot_) this.#nov('potvarzhdenie', n);
    }
    this.#vpishi(m, n, { vhod: true, koga });
  }
  #dobaviZaTarsene(n, x) { this.sql.exec('UPDATE zayavki SET tarsi = tarsi || ? WHERE n = ? AND instr(tarsi, ?) = 0', ` ${x.toLowerCase()}`, n, x.toLowerCase()); }
  /** Писмо от „Изпратени“: или наше, чийто отговор от Microsoft не е дошъл, или пратено направо от Outlook. */
  #izhodyashto(m, koga) {
    const nashe = this.#edin('SELECT danni FROM prashtani WHERE id = ?', m.id);
    if (nashe) return this.#izprateno(m.id, { ...JSON.parse(nashe.danni), pismo: m, koga });
    if (this.#poznato(m.id)) return void this.sql.exec('UPDATE pisma SET razgovor = ? WHERE id = ?', m.conversationId ?? '', m.id);
    const n = this.#kamZayavka(m, [...hora(m.toRecipients), ...hora(m.ccRecipients)].map((x) => x.imeyl));
    if (!n || !this.#edin('SELECT 1 AS x FROM zayavki WHERE n = ?', n)) return;
    const praten = chovek(m.sender), ime = praten.imeyl && praten.imeyl !== this.env.KUTIYA ? praten.ime || praten.imeyl : 'Outlook';
    this.#vpishi(m, n, { vhod: false, koga, koy: ime });
    this.#sledOtgovor(n, { ime, imeyl: praten.imeyl }, koga, 'Отговори от Outlook');
  }
  #sledOtgovor(n, koy, koga, kakvo) {
    this.sql.exec('UPDATE zayavki SET otgovoril = ?, posledno = MAX(posledno, ?), prashta = 0 WHERE n = ?', koy.ime, koga, n);
    // Ако клиентът е писал след този отговор, заявката още чака нас.
    if (!this.#edin('SELECT 1 AS x FROM pisma WHERE zayavka = ? AND vhod = 1 AND koga > ?', n, koga)) this.sql.exec("UPDATE zayavki SET sastoyanie = 'chaka', neprochetena = 0 WHERE n = ?", n);
    this.#otbelezhi(n, koy, 'otgovor', kakvo);
    this.#otmeti(n);
  }
  /** Вписва изпратено от нас писмо. Може да се извика два пъти за едно и също писмо. */
  #izprateno(id, { zayavka, koy, avtomatichno, pismo, koga = Date.now() }) {
    this.sql.exec('DELETE FROM prashtani WHERE id = ?', id);
    if (this.#poznato(id)) return;
    this.#vpishi({ ...pismo, id }, zayavka, { vhod: false, koga, koy: koy.ime });
    if (avtomatichno) { this.#otbelezhi(zayavka, koy, 'otgovor', 'Изпратено е потвърждение с номера'); return; }
    this.sql.exec('DELETE FROM chernovi WHERE zayavka = ? AND imeyl = ?', zayavka, koy.imeyl);
    // Който отговори на свободна заявка, я поема.
    this.sql.exec('UPDATE zayavki SET poel = COALESCE(poel, ?) WHERE n = ?', koy.imeyl, zayavka);
    this.#sledOtgovor(zayavka, koy, koga, 'Изпрати писмо');
  }

  /** Чернова в кутията, файловете към нея, изпращане. Копието остава в „Изпратени“. */
  async #izprati({ zayavka, koy, osnova, tema, do_, kopie, tekst: otkas = '', novo, faylove = [], avtomatichno }) {
    const poluchateli = { toRecipients: do_.map(kato), ccRecipients: kopie.map(kato) };
    let ch = null;
    if (osnova) try { ch = await this.graf.zayavka('POST', `${this.kutiya}/messages/${encodeURIComponent(osnova)}/createReply`, {}); } catch (g) { if (g.status !== 404) throw g; } // изтрито от кутията: тръгва като ново
    const body = { contentType: 'HTML', content: pisma.sTsitat(novo, ch?.body?.content) };
    const pismo = ch
      ? await this.graf.zayavka('PATCH', `${this.kutiya}/messages/${encodeURIComponent(ch.id)}`, { subject: tema, body, ...poluchateli })
      : await this.graf.zayavka('POST', `${this.kutiya}/messages`, { subject: tema, body, ...poluchateli, ...(avtomatichno && { internetMessageHeaders: [{ name: 'X-Auto-Response-Suppress', value: 'All' }] }) });
    const id = pismo.id, pat = `${this.kutiya}/messages/${encodeURIComponent(id)}`;
    const opisanie = { id, conversationId: pismo.conversationId, subject: tema, from: { emailAddress: { address: this.env.KUTIYA, name: 'БУЛАДМИН' } }, ...poluchateli, bodyPreview: otkas, hasAttachments: faylove.length > 0 };
    const danni = { zayavka, koy, avtomatichno, pismo: opisanie };
    try {
      for (const f of faylove) {
        if (f.baytove.length < 3 * 1024 * 1024) await this.graf.zayavka('POST', `${pat}/attachments`, { '@odata.type': '#microsoft.graph.fileAttachment', name: f.ime, contentType: f.vid, contentBytes: f.baytove.toBase64() });
        else await this.graf.kachi(`${pat}/attachments`, f);
      }
    } catch (g) { await this.graf.zayavka('DELETE', pat).catch(() => {}); throw g; }
    // Записва се преди изпращането: ако отговорът се загуби, писмото се разпознава в „Изпратени“.
    this.sql.exec('INSERT OR REPLACE INTO prashtani VALUES (?, ?, ?)', id, JSON.stringify(danni), Date.now() + 7 * DEN);
    try { await this.graf.zayavka('POST', `${pat}/send`, undefined, { vednazh: true }); } catch (g) {
      if (g.status >= 400 && g.status < 500) { // сигурен отказ
        this.sql.exec('DELETE FROM prashtani WHERE id = ?', id);
        await this.graf.zayavka('DELETE', pat).catch(() => {});
        throw g;
      }
      const sega = await this.graf.zayavka('GET', `${pat}?$select=isDraft`).catch(() => null);
      if (sega?.isDraft !== false) throw Object.assign(g, { neyasno: true });
    }
    this.#izprateno(id, danni);
    return id;
  }

  // ---- какво правят служителите
  #podpisNa(imeyl) { return this.#edin('SELECT imeyl, ime, dlazhnost, telefon FROM ekip WHERE imeyl = ?', imeyl) ?? { imeyl, ime: '', dlazhnost: '', telefon: '' }; }
  #hora() { return [...new Set([...this.#upraviteli(), ...this.#vsichki('SELECT imeyl FROM ekip WHERE dostap = 1').map((e) => e.imeyl)])].map((m) => ({ imeyl: m, ime: this.#podpisNa(m).ime || m })).sort((a, b) => a.ime.localeCompare(b.ime, 'bg')); }
  #imeNa(imeyl) { return imeyl ? this.#podpisNa(imeyl).ime || imeyl : null; }
  #zaSpisak = (z) => ({ n: z.n, nomer: nomerNa(z.n), tema: z.tema, ime: z.ime, imeyl: z.imeyl, sastoyanie: z.sastoyanie, poel: this.#imeNa(z.poel), otgovoril: z.otgovoril, priklyuchil: z.priklyuchil, neprochetena: z.neprochetena === 1, posledno: z.posledno, otkas: this.#edin('SELECT otkas FROM pisma WHERE zayavka = ? AND vhod = 1 ORDER BY koga DESC, n DESC LIMIT 1', z.n)?.otkas ?? '' });

  async spisak(az, { pogled, tarsi, predi, sluzhitel }) {
    const sega = Date.now();
    this.aktivno = sega;
    const chakane = await this.ctx.storage.getAlarm();
    if (chakane === null || chakane > sega + CHESTO) await this.ctx.storage.setAlarm((this.#nastroyka('procheteno') ?? 0) + CHESTO < sega ? sega : sega + CHESTO);
    const uslovie = [], a = [];
    const q = tekst(tarsi, 100).toLowerCase();
    if (q) for (const duma of q.split(/\s+/).slice(0, 6)) { uslovie.push('instr(tarsi, ?) > 0'); a.push(duma); }
    else if (pogled === 'moi') { uslovie.push(`poel = ? AND ${OTVORENI}`); a.push(az.imeyl); } else if (pogled === 'otvoreni') uslovie.push(OTVORENI);
    else if (pogled === 'priklyucheni') uslovie.push("sastoyanie = 'priklyuchena'");
    else uslovie.push("sastoyanie = 'nova'");
    if (sluzhitel) { uslovie.push('(poel = ? OR n IN (SELECT zayavka FROM zhurnal WHERE imeyl = ? AND vid IN (\'otgovor\', \'priklyuchi\')))'); a.push(poshta(sluzhitel), poshta(sluzhitel)); }
    const [posledno, n] = String(predi ?? '').split('.').map(Number);
    if (posledno && n) { uslovie.push('(posledno, n) < (?, ?)'); a.push(posledno, n); }
    const r = this.#vsichki(`SELECT * FROM zayavki WHERE ${uslovie.join(' AND ')} ORDER BY posledno DESC, n DESC LIMIT ${NA_STRANITSA + 1}`, ...a);
    const vidimi = r.slice(0, NA_STRANITSA), kraen = vidimi.at(-1);
    return {
      zayavki: vidimi.map(this.#zaSpisak), oshte: r.length > NA_STRANITSA ? `${kraen.posledno}.${kraen.n}` : null, hora: this.#hora(),
      broy: this.broy(az),
      procheteno: this.#nastroyka('procheteno'), greshka: this.#nastroyka('greshka'),
    };
  }
  /** Числата в менюто. „Мои“ брои само тези, по които се чака служителят. */
  broy(az) {
    const broy = (q, ...a) => this.#edin(`SELECT COUNT(*) AS x FROM zayavki WHERE ${q}`, ...a).x;
    return { novi: broy("sastoyanie = 'nova'"), moi: broy("poel = ? AND sastoyanie = 'raboti'", az.imeyl), otvoreni: broy(OTVORENI) };
  }
  zayavka(az, n) {
    const z = this.#edin('SELECT * FROM zayavki WHERE n = ?', Number(n) || 0);
    if (!z) return NYAMA;
    const sega = Date.now();
    // Отварянето се вписва веднъж на час: вижда се кой е чел личните данни, без да се пълни историята.
    if (!this.#edin("SELECT 1 AS x FROM zhurnal WHERE zayavka = ? AND imeyl = ? AND vid = 'vidya' AND koga > ?", z.n, az.imeyl, sega - CHAS)) this.#otbelezhi(z.n, az, 'vidya', 'Отвори заявката');
    if (z.poel === az.imeyl) this.sql.exec('UPDATE zayavki SET neprochetena = 0 WHERE n = ?', z.n);
    const p = this.#vsichki('SELECT * FROM pisma WHERE zayavka = ? ORDER BY koga, n', z.n);
    return {
      ...this.#zaSpisak(z), moya: z.poel === az.imeyl, poelImeyl: z.poel, sazdadena: z.sazdadena, hora: this.#hora(), poslednoPismo: Math.max(0, ...p.map((x) => x.n)),
      pisma: p.map((x) => ({ n: x.n, vhod: x.vhod === 1, ot: x.ot, otIme: x.otIme, do: JSON.parse(x.do), kopie: JSON.parse(x.kopie), tema: x.tema, otkas: x.otkas, koga: x.koga, koy: x.koy, faylove: x.faylove === 1 })),
      hod: this.#vsichki('SELECT koga, koy, vid, kakvo FROM zhurnal WHERE zayavka = ? ORDER BY n DESC LIMIT 200', z.n),
      pishat: this.#vsichki('SELECT imeyl FROM chernovi WHERE zayavka = ? AND imeyl != ? AND promenena > ?', z.n, az.imeyl, sega - PISHE_MS).map((x) => this.#imeNa(x.imeyl)),
      chernova: this.#edin('SELECT tekst FROM chernovi WHERE zayavka = ? AND imeyl = ?', z.n, az.imeyl)?.tekst ?? '',
      kam: this.#kamKogo(z), broy: this.broy(az), podpis: Boolean(this.#podpisNa(az.imeyl).ime),
    };
  }
  /** До кого отива отговорът: последният, който ни е писал, или адресът му за отговор. */
  #kamKogo(z) {
    const p = this.#edin('SELECT ot, otgovorNa FROM pisma WHERE zayavka = ? AND vhod = 1 ORDER BY koga DESC, n DESC LIMIT 1', z.n);
    const otgovorNa = p ? JSON.parse(p.otgovorNa).map((x) => x.imeyl).filter((x) => x !== this.env.KUTIYA) : [];
    return otgovorNa.length ? otgovorNa : [p?.ot || z.imeyl].filter(Boolean);
  }
  async pismo(n, tsyaloto) {
    const p = this.#edin('SELECT id FROM pisma WHERE n = ?', Number(n) || 0);
    if (!p) return otkaz(404, 'Няма такова писмо.');
    const pat = `${this.kutiya}/messages/${encodeURIComponent(p.id)}`;
    try {
      const x = await this.graf.zayavka('GET', `${pat}?$select=body,uniqueBody`), t = !tsyaloto && x.uniqueBody?.content ? x.uniqueBody : x.body;
      const vatreshni = {};
      if (/cid:/i.test(t.content)) for (const f of await this.#faylove(pat, true)) if (f.contentId) vatreshni[f.contentId.replace(/^<|>$/g, '')] = `/api/prilozhenie/${Number(n)}/${encodeURIComponent(f.id)}`;
      return { html: pokazhi({ vid: t.contentType, tekst: t.content, vatreshni }) };
    } catch (g) { return this.#otMicrosoft(g, 'Писмото вече не е в кутията.'); }
  }
  async #faylove(pat, sId) {
    const x = await this.graf.zayavka('GET', `${pat}/attachments?$select=id,name,contentType,size,isInline${sId ? ',microsoft.graph.fileAttachment/contentId' : ''}`);
    return x.value;
  }
  async faylovete(n) {
    const p = this.#edin('SELECT id FROM pisma WHERE n = ?', Number(n) || 0);
    if (!p) return otkaz(404, 'Няма такова писмо.');
    try { return { faylove: (await this.#faylove(`${this.kutiya}/messages/${encodeURIComponent(p.id)}`)).filter((f) => !f.isInline).map((f) => ({ id: f.id, ime: f.name, razmer: f.size })) }; } catch (g) { return this.#otMicrosoft(g, 'Писмото вече не е в кутията.'); }
  }
  async prilozhenie(n, id) {
    const p = this.#edin('SELECT id FROM pisma WHERE n = ?', Number(n) || 0);
    if (!p) return otkaz(404, 'Няма такъв файл.');
    const pat = `${this.kutiya}/messages/${encodeURIComponent(p.id)}/attachments/${encodeURIComponent(id)}`;
    try {
      const f = await this.graf.zayavka('GET', `${pat}?$select=name,contentType`), pismoLi = f['@odata.type'] === '#microsoft.graph.itemAttachment';
      return { ime: pismoLi ? `${f.name}.eml` : f.name, vid: f.contentType ?? '', telo: await this.graf.fayl(`${pat}/$value`) };
    } catch (g) { return this.#otMicrosoft(g, 'Файлът вече не е в кутията.'); }
  }
  #otMicrosoft(g, nyama) {
    console.error('Microsoft 365:', g?.message);
    return g?.status === 404 ? otkaz(404, nyama) : otkaz(502, 'Microsoft 365 не отговори. Опитайте пак след малко.');
  }
  /** Как ще изглежда писмото, от запазената чернова. */
  pregled(az, n) {
    const t = this.#edin('SELECT tekst FROM chernovi WHERE zayavka = ? AND imeyl = ?', Number(n) || 0, az.imeyl)?.tekst ?? '';
    return pokazhi({ vid: 'html', tekst: this.#oformi(az, Number(n) ? nomerNa(Number(n)) : 'CALL-0000', t) });
  }
  #oformi(az, nomer, t) { return pisma.list({ nomer, tyalo: pisma.tekstKamHtml(t), podpisat: pisma.podpis(this.env, { ...this.#podpisNa(az.imeyl), ime: this.#podpisNa(az.imeyl).ime || az.ime }) }); }

  /** Чисти въведеното за изпращане, или връща { greshka }. */
  #zaPrashtane(az, t) {
    const adresi = (x) => [...new Set(poshta(Array.isArray(x) ? x.join(',') : x).split(/[\s,;]+/).filter(Boolean))];
    const do_ = adresi(t.do), kopie = adresi(t.kopie).filter((m) => !do_.includes(m)), losh = [...do_, ...kopie].find((m) => !imeylLi(m));
    if (losh) return otkaz(422, `Проверете адреса ${losh}.`);
    if (!do_.length) return otkaz(422, 'Въведете до кого е писмото.');
    if ([...do_, ...kopie].includes(this.env.KUTIYA)) return otkaz(422, `Писмото не може да е до ${this.env.KUTIYA}.`);
    if (do_.length + kopie.length > 20) return otkaz(422, 'Получателите може да са най-много 20.');
    const novo = tekst(t.tekst, 50_000);
    if (!novo) return otkaz(422, 'Напишете текста на писмото.');
    if (!this.#podpisNa(az.imeyl).ime) return otkaz(422, 'Първо попълнете подписа си.', { podpis: true });
    let faylove;
    try { faylove = (Array.isArray(t.faylove) ? t.faylove : []).slice(0, 20).map((f) => ({ ime: edinRed(f.ime, 200).replace(/[\\/:*?"<>|]/g, '_') || 'файл', vid: /^[\w.+-]+\/[\w.+-]+$/.test(f.vid) ? f.vid : 'application/octet-stream', baytove: Uint8Array.fromBase64(String(f.danni)) })); } catch { return otkaz(422, 'Файл не се прочете. Прикачете го отново.'); }
    if (faylove.some((f) => !f.baytove.length)) return otkaz(422, 'Има празен файл. Махнете го и опитайте пак.');
    if (faylove.reduce((s, f) => s + f.baytove.length, 0) > MAKS_FAYLOVE) return otkaz(413, 'Файловете са над 15 MB общо.');
    return { do_, kopie, tekst: novo, faylove };
  }
  #neTragna(g) {
    console.error('Изпращане:', g?.message);
    if (g?.neyasno) return otkaz(502, 'Microsoft 365 не потвърди изпращането. Изчакайте минута и отворете заявката отново: ако писмото е тръгнало, ще е в нея. Не го пращайте втори път преди това.', { neyasno: true });
    return otkaz(502, 'Писмото не тръгна. Текстът е запазен. Опитайте пак след малко.');
  }
  async otgovor(az, t) {
    const n = Number(t.n) || 0, z = this.#edin('SELECT * FROM zayavki WHERE n = ?', n);
    if (!z) return NYAMA;
    const x = this.#zaPrashtane(az, t);
    if (x.greshka) return x;
    const kraen = this.#edin("SELECT MAX(n) AS x FROM pisma WHERE zayavka = ? AND COALESCE(koy, '') != 'Системата'", n).x ?? 0;
    if (kraen > (Number(t.posledno) || 0)) return otkaz(409, 'Докато пишехте, в заявката има ново писмо. Прочетете го и изпратете пак. Текстът е запазен.', { novo: true });
    if (z.poel && z.poel !== az.imeyl && t.vaprekiTova !== true) return otkaz(409, `Заявката е поета от ${this.#imeNa(z.poel)}. Да изпратим ли отговора въпреки това?`, { potvardi: true });
    if (z.prashta > Date.now()) return otkaz(409, 'По заявката в момента се изпраща друго писмо. Опитайте след малко.');
    this.sql.exec('UPDATE zayavki SET prashta = ? WHERE n = ?', Date.now() + PRASHTA_MS, n);
    const osnova = this.#edin('SELECT id FROM pisma WHERE zayavka = ? ORDER BY vhod DESC, koga DESC, n DESC LIMIT 1', n)?.id;
    try {
      await this.#izprati({ zayavka: n, koy: { ime: az.ime, imeyl: az.imeyl }, osnova, tema: pisma.temaS(nomerNa(n), z.tema, true), ...x, novo: this.#oformi(az, nomerNa(n), x.tekst) });
      if (t.priklyuchi === true) await this.priklyuchi(az, n);
      return { ok: true };
    } catch (g) { return this.#neTragna(g); } finally { this.sql.exec('UPDATE zayavki SET prashta = 0 WHERE n = ?', n); await this.#nasrochi(); }
  }
  /** Ново писмо, което започваме ние. И то получава номер. */
  async novo(az, t) {
    const x = this.#zaPrashtane(az, t), tema = edinRed(t.tema, 200);
    if (x.greshka) return x;
    if (!tema) return otkaz(422, 'Въведете тема.');
    const n = this.#novaZayavka({ tema, imeyl: x.do_[0], ime: x.do_[0], sastoyanie: 'raboti', poel: az.imeyl, koga: Date.now() });
    try {
      await this.#izprati({ zayavka: n, koy: { ime: az.ime, imeyl: az.imeyl }, tema: pisma.temaS(nomerNa(n), tema, false), ...x, novo: this.#oformi(az, nomerNa(n), x.tekst) });
      this.sql.exec('DELETE FROM chernovi WHERE zayavka = 0 AND imeyl = ?', az.imeyl);
      return { n };
    } catch (g) {
      if (!g?.neyasno) this.sql.exec('DELETE FROM zayavki WHERE n = ?', n);
      return { ...this.#neTragna(g), ...(g?.neyasno && { n }) };
    } finally { await this.#nasrochi(); }
  }
  async #promeni(n, rabota) {
    const z = this.#edin('SELECT * FROM zayavki WHERE n = ?', Number(n) || 0);
    if (!z) return NYAMA;
    const r = rabota(z);
    if (r?.greshka) return r;
    this.#otmeti(z.n);
    await this.#nasrochi();
    return { ok: true };
  }
  poemi(az, n, vmesto) {
    return this.#promeni(n, (z) => {
      if (z.poel === az.imeyl) return null;
      // Двама натискат едновременно: вторият вижда кой го е изпреварил.
      if (z.poel && z.poel !== poshta(vmesto)) return otkaz(409, `Заявката вече е поета от ${this.#imeNa(z.poel)}.`, { zaeta: true });
      this.sql.exec("UPDATE zayavki SET poel = ?, sastoyanie = CASE sastoyanie WHEN 'nova' THEN 'raboti' ELSE sastoyanie END, neprochetena = 0 WHERE n = ?", az.imeyl, z.n);
      this.#otbelezhi(z.n, az, 'poe', z.poel ? `Пое заявката от ${this.#imeNa(z.poel)}` : 'Пое заявката');
    });
  }
  vazlozhi(az, n, komu) {
    const m = poshta(komu);
    return this.#promeni(n, (z) => {
      if (m && !this.#eEkip(m)) return otkaz(422, 'Този служител няма достъп.');
      if ((z.poel ?? '') === m) return null;
      if (m) this.sql.exec("UPDATE zayavki SET poel = ?, neprochetena = 1, sastoyanie = CASE sastoyanie WHEN 'nova' THEN 'raboti' ELSE sastoyanie END WHERE n = ?", m, z.n);
      else this.sql.exec("UPDATE zayavki SET poel = NULL, sastoyanie = CASE sastoyanie WHEN 'raboti' THEN 'nova' ELSE sastoyanie END WHERE n = ?", z.n);
      this.#otbelezhi(z.n, az, 'poe', m ? `Възложи заявката на ${this.#imeNa(m)}` : 'Освободи заявката');
    });
  }
  priklyuchi(az, n) {
    return this.#promeni(n, (z) => {
      if (z.sastoyanie === 'priklyuchena') return null;
      this.sql.exec("UPDATE zayavki SET sastoyanie = 'priklyuchena', priklyuchil = ?, neprochetena = 0 WHERE n = ?", az.ime, z.n);
      this.#otbelezhi(z.n, az, 'priklyuchi', 'Приключи заявката');
    });
  }
  otvori(az, n) {
    return this.#promeni(n, (z) => {
      if (z.sastoyanie !== 'priklyuchena') return null;
      this.sql.exec('UPDATE zayavki SET sastoyanie = ?, priklyuchil = NULL WHERE n = ?', z.poel ? 'raboti' : 'nova', z.n);
      this.#otbelezhi(z.n, az, 'otvori', 'Отвори отново заявката');
    });
  }
  belezhka(az, n, t) {
    const x = tekst(t, 2000);
    if (!x) return otkaz(422, 'Напишете бележката.');
    if (!this.#edin('SELECT 1 AS x FROM zayavki WHERE n = ?', Number(n) || 0)) return NYAMA;
    this.#otbelezhi(Number(n), az, 'belezhka', x);
    return { ok: true };
  }
  chernova(az, n, t) {
    const x = String(t ?? '').slice(0, 50_000), z = Number(n) || 0;
    if (z && !this.#edin('SELECT 1 AS x FROM zayavki WHERE n = ?', z)) return NYAMA;
    if (x.trim()) this.sql.exec('INSERT OR REPLACE INTO chernovi VALUES (?, ?, ?, ?)', z, az.imeyl, x, Date.now());
    else this.sql.exec('DELETE FROM chernovi WHERE zayavka = ? AND imeyl = ?', z, az.imeyl);
    return { ok: true };
  }
  novata(az) { return { chernova: this.#edin('SELECT tekst FROM chernovi WHERE zayavka = 0 AND imeyl = ?', az.imeyl)?.tekst ?? '', podpis: Boolean(this.#podpisNa(az.imeyl).ime) }; }

  // ---- подпис, екип и настройки
  podpisat(az) { const p = this.#podpisNa(az.imeyl); return { ...p, ime: p.ime || (az.ime === az.imeyl ? '' : az.ime), gotov: Boolean(p.ime) }; }
  zapaziPodpis(az, t) {
    const ime = edinRed(t.ime, 80), dlazhnost = edinRed(t.dlazhnost, 80), telefon = edinRed(t.telefon, 30);
    if (!ime) return otkaz(422, 'Въведете името си.');
    if (telefon && !/^\+?[\d ()/-]{5,30}$/.test(telefon)) return otkaz(422, 'Проверете телефона. Пример: +359 88 123 4567.');
    // Управителите имат достъп от настройките на сървъра, затова подписът сам не дава достъп.
    this.sql.exec('INSERT INTO ekip (imeyl, ime, dlazhnost, telefon, dostap) VALUES (?, ?, ?, ?, 0) ON CONFLICT (imeyl) DO UPDATE SET ime = excluded.ime, dlazhnost = excluded.dlazhnost, telefon = excluded.telefon', az.imeyl, ime, dlazhnost, telefon);
    return { ok: true };
  }
  nastroyki() { return { potvarzhdenie: Boolean(this.#nastroyka('potvarzhdenie')), ekip: this.#vsichki('SELECT imeyl, ime, dlazhnost FROM ekip WHERE dostap = 1 ORDER BY imeyl'), upraviteli: this.#upraviteli(), kutiya: this.env.KUTIYA }; }
  zapaziNastroyki(t) {
    const veche = this.#nastroyka('potvarzhdenie');
    this.#zapazi('potvarzhdenie', t.potvarzhdenie === true ? veche || Date.now() : null); // важи за писма след включването
    return { ok: true };
  }
  dobavi(t) {
    const m = poshta(t.imeyl);
    if (!imeylLi(m)) return otkaz(422, 'Въведете имейл като ime@buladmin.eu.');
    if (this.#upraviteli().includes(m)) return otkaz(422, 'Този човек е управител и вече има достъп.');
    this.sql.exec('INSERT INTO ekip (imeyl) VALUES (?) ON CONFLICT (imeyl) DO UPDATE SET dostap = 1', m);
    return { ok: true };
  }
  /** Подписът и името остават за историята; заявките му се връщат при новите. */
  async izvadi(az, t) {
    const m = poshta(t.imeyl);
    this.sql.exec('UPDATE ekip SET dostap = 0 WHERE imeyl = ?', m);
    this.sql.exec('DELETE FROM sesii WHERE imeyl = ?', m);
    this.sql.exec('DELETE FROM chernovi WHERE imeyl = ?', m);
    if (!this.#eEkip(m)) for (const { n } of this.#vsichki(`SELECT n FROM zayavki WHERE poel = ? AND ${OTVORENI}`, m)) await this.vazlozhi(az, n, '');
    return { ok: true };
  }

  // ---- на заден план
  async #nasrochi() {
    const sega = Date.now(), pismo = this.#edin('SELECT MIN(sled) AS x FROM opashka').x ?? Infinity;
    const chetene = (this.#nastroyka('procheteno') ?? 0) + (sega - this.aktivno < 5 * MIN ? CHESTO : RYADKO);
    // При грешка „прочетено“ не мърда, затова следващият опит е най-рано след половин минута.
    const g = this.#nastroyka('greshka');
    await this.ctx.storage.setAlarm(Math.max(sega + 1000, Math.min(pismo, g ? Math.max(chetene, g.koga + CHESTO) : chetene)));
  }
  /** Никога не хвърля: след няколко грешки Cloudflare спира да вика обекта и пощата би замлъкнала. */
  async alarm() {
    try {
      await this.sinhronizirai();
      for (const p of this.#vsichki('SELECT * FROM opashka WHERE sled <= ? ORDER BY n LIMIT 20', Date.now())) {
        try { await (p.vid === 'potvarzhdenie' ? this.#potvardi(p.zayavka) : this.#otmetka(p.zayavka)); this.sql.exec('DELETE FROM opashka WHERE n = ?', p.n); } catch (g) {
          console.error(`Задача „${p.vid}“, опит ${p.opit + 1}:`, g?.message);
          // Неясно изпратено потвърждение не се повтаря: по-добре без него, отколкото две.
          if (p.opit >= 7 || g?.status === 404 || g?.neyasno) this.sql.exec('DELETE FROM opashka WHERE n = ?', p.n);
          else this.sql.exec('UPDATE opashka SET opit = opit + 1, sled = ? WHERE n = ?', Date.now() + Math.min(15 * MIN, 20_000 * 2 ** p.opit), p.n);
        }
      }
      if ((this.#nastroyka('chisteno') ?? 0) + DEN <= Date.now()) this.#chisti(Date.now());
    } catch (g) { console.error('Задачи на заден план:', g?.message); }
    await this.#nasrochi();
  }
  /** Кой е поел заявката се вижда и в Outlook, като категории на писмото. Чуждите категории остават. */
  async #otmetka(n) {
    const z = this.#edin('SELECT * FROM zayavki WHERE n = ?', n), p = z && this.#edin('SELECT id FROM pisma WHERE zayavka = ? AND vhod = 1 ORDER BY koga DESC, n DESC LIMIT 1', n);
    if (!p) return;
    const pat = `${this.kutiya}/messages/${encodeURIComponent(p.id)}`, { categories = [] } = await this.graf.zayavka('GET', `${pat}?$select=categories`);
    const nashi = [nomerNa(n), ...(z.poel ? [`Поел: ${this.#imeNa(z.poel)}`] : []), ...(z.sastoyanie === 'priklyuchena' ? ['Приключена'] : [])];
    await this.graf.zayavka('PATCH', pat, { categories: [...categories.filter((c) => !/^(CALL-\d+$|Поел: |Приключена$)/.test(c)), ...nashi], ...(['chaka', 'priklyuchena'].includes(z.sastoyanie) && { isRead: true }) });
  }
  /** Потвърждение с номера. На бюлетини, автоматични писма и свои адреси не се отговаря, за да не си пишат две машини. */
  async #potvardi(n) {
    const z = this.#edin('SELECT * FROM zayavki WHERE n = ?', n), p = z && this.#edin('SELECT id, ot FROM pisma WHERE zayavka = ? AND vhod = 1 ORDER BY koga, n LIMIT 1', n);
    if (!p || !imeylLi(p.ot) || !this.#nastroyka('potvarzhdenie') || this.#edin('SELECT 1 AS x FROM pisma WHERE zayavka = ? AND vhod = 0', n)) return;
    if (p.ot.endsWith(`@${this.env.KUTIYA.split('@')[1]}`) || /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|newsletter|notifications?)\b/.test(p.ot)) return;
    const { internetMessageHeaders = [] } = await this.graf.zayavka('GET', `${this.kutiya}/messages/${encodeURIComponent(p.id)}?$select=internetMessageHeaders`);
    const zagl = Object.fromEntries(internetMessageHeaders.map((x) => [x.name.toLowerCase(), x.value.toLowerCase()]));
    if ((zagl['auto-submitted'] && zagl['auto-submitted'] !== 'no') || zagl['list-id'] || zagl['list-unsubscribe'] || /bulk|list|junk/.test(zagl.precedence ?? '') || /all|autoreply|oof/.test(zagl['x-auto-response-suppress'] ?? '')) return;
    if (!this.#dopuska(`potvarzhdenie|${p.ot}`, 3, DEN)) return;
    await this.#izprati({ zayavka: n, koy: { ime: 'Системата' }, tema: pisma.temaS(nomerNa(n), z.tema, true), do_: [p.ot], kopie: [], tekst: 'Автоматично потвърждение с номера на заявката', novo: pisma.potvarzhdenie(nomerNa(n)), avtomatichno: true });
  }
  #chisti(sega) {
    const d = new Date(sega);
    d.setUTCMonth(d.getUTCMonth() - PAZI_MESETSI);
    this.ctx.storage.transactionSync(() => {
      const stari = `SELECT n FROM zayavki WHERE sastoyanie IN ('priklyuchena', 'chaka') AND posledno < ${d.getTime()}`;
      for (const t of ['pisma', 'zhurnal', 'chernovi', 'opashka']) this.sql.exec(`DELETE FROM ${t} WHERE zayavka IN (${stari})`);
      this.sql.exec(`DELETE FROM zayavki WHERE n IN (${stari})`);
      for (const t of ['sesii', 'chakashti', 'granitsi', 'prashtani']) this.sql.exec(`DELETE FROM ${t} WHERE do < ?`, sega);
      this.sql.exec('DELETE FROM chernovi WHERE promenena < ?', sega - 30 * DEN);
      this.#zapazi('chisteno', sega);
    });
  }

  // ---- справката за длъжностното лице в id
  obrabotvane({ imeyl }) {
    const m = poshta(imeyl), koga = (ms) => new Date(ms).toISOString();
    const moi = m ? this.#vsichki('SELECT * FROM zayavki WHERE imeyl = ?1 OR n IN (SELECT zayavka FROM pisma WHERE ot = ?1) ORDER BY n DESC', m) : [];
    return {
      nameren: moi.length > 0, nepalno: [], belezhki: ['Самите писма са в кутията call@buladmin.eu в Microsoft 365 и се търсят там.'],
      pravila: { zashto: 'За отговор на писма до БУЛАДМИН.', koy: 'Служителите на БУЛАДМИН с достъп до общата поща.', srok: `Списъкът се пази ${PAZI_MESETSI} месеца след последното писмо.` },
      danni: moi.map((z) => ({ ime: `Заявка ${nomerNa(z.n)}`, redove: [['Име', z.ime], ['Имейл', z.imeyl], ['Тема', z.tema], ['Писма', String(this.#edin('SELECT COUNT(*) AS x FROM pisma WHERE zayavka = ?', z.n).x)], ...this.#vsichki("SELECT kakvo FROM zhurnal WHERE zayavka = ? AND vid = 'belezhka'", z.n).map((b) => ['Вътрешна бележка', b.kakvo])] })),
      zapisi: moi.flatMap((z) => this.#vsichki('SELECT * FROM zhurnal WHERE zayavka = ?', z.n).map((x) => ({ koga: koga(x.koga), kade: `Заявка ${nomerNa(z.n)}`, koy: x.koy, kakvo: x.vid === 'belezhka' ? 'Написа бележка' : x.kakvo, ekip: x.koy !== 'Системата' }))),
    };
  }
}
