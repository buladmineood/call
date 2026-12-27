// Екранът на служителите: списък със заявки, една заявка, ново писмо, подпис и настройки.
import { cheti, forma, prati } from './obshto/api.js';
import { $, h } from './obshto/html.js';

const ekran = $('#ekran'), ZONA = 'Europe/Sofia', OBNOVI_MS = 30_000, MAKS_FAYLOVE = 15 * 1024 * 1024;
const POGLEDI = { novi: 'Нови', moi: 'Мои', otvoreni: 'Всички отворени', priklyucheni: 'Приключени' };
const DRUGI = { novo: 'Ново писмо', podpis: 'Моят подпис' };
const SASTOYANIYA = { nova: 'нова', raboti: 'в работа', chaka: 'чака клиента', priklyuchena: 'приключена' };
let az, broy = {}, obnovyavane = 0, otvarya = 0, filtar = { q: '', sluzhitel: '' };

const data = (ms, kak) => new Date(ms).toLocaleString('bg-BG', { timeZone: ZONA, hourCycle: 'h23', ...kak });
const koga = (ms) => (data(ms, { dateStyle: 'short' }) === data(Date.now(), { dateStyle: 'short' }) ? `днес, ${data(ms, { hour: '2-digit', minute: '2-digit' }).replace(/ ч\.$/, '')}` : data(ms, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(/ ч\.$/, ''));
const razmer = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);
const chovek = (x) => (x.ime && x.ime !== x.imeyl ? `${x.ime} (${x.imeyl})` : x.imeyl);

function menyu(sega) {
  const vsichki = { ...POGLEDI, ...DRUGI, ...(az.rolya === 'upravitel' && { nastroyki: 'Настройки' }) };
  $('#menyu').innerHTML = Object.entries(vsichki).map(([k, ime]) => h`<a href="#${k}" aria-current="${k === sega ? 'page' : 'false'}">${ime}${broy[k] > 0 && h` <b>${broy[k]}</b>`}</a>`).join('');
  document.title = `${broy.novi ? `(${broy.novi}) ` : ''}Обща поща | БУЛАДМИН`;
}
const greshkata = (g) => { if (g.status === 401) return location.reload(); ekran.innerHTML = h`<h1>Не се отвори</h1><p class="greshka" role="alert">${g.message}</p><p><a href="#novi">Към новите заявки</a></p>`; };
const izbor = (hora, sega, prazno) => h`<option value="">${prazno}</option>${hora.map((x) => h`<option value="${x.imeyl}" ${x.imeyl === sega ? 'selected' : ''}>${x.ime}</option>`)}`;

// ---- списък
const red = (z) => h`<li class="${z.neprochetena || z.sastoyanie === 'nova' ? 'nova' : ''}"><a href="#z=${z.n}"><span class="nomer">${z.nomer}</span><span class="sredata"><span class="tema">${z.tema}</span><span class="s otkas">${z.ime}${z.otkas && `: ${z.otkas}`}</span></span><span class="kray"><span class="znak ${z.sastoyanie}">${SASTOYANIYA[z.sastoyanie]}</span><span>${z.sastoyanie === 'priklyuchena' && z.priklyuchil ? `приключи ${z.priklyuchil}` : z.poel ? `пое ${z.poel}` : z.otgovoril ? `отговори ${z.otgovoril}` : 'свободна'}</span><span>${koga(z.posledno)}</span></span></a></li>`;
const zaSpisak = (pogled, predi = '') => cheti(`spisak?${new URLSearchParams({ pogled, q: filtar.q, sluzhitel: filtar.sluzhitel, predi })}`);
const PRAZNO = { novi: 'Няма нови заявки.', moi: 'Нямате отворени заявки.', otvoreni: 'Няма отворени заявки.', priklyucheni: 'Още няма приключени заявки.' };
const sastoyanieNaPoshtata = (x) => (x.greshka ? h`<p class="saobshtenie vnimanie" role="status">Пощата не се обновява от ${x.procheteno ? koga(x.procheteno) : 'началото'}. Microsoft 365 не отговаря${[401, 403].includes(x.greshka.kod) ? ' или няма дадени права за кутията' : ''}. Опитваме отново сами.</p>` : '');

async function spisak(pogled) {
  const moy = ++otvarya, x = await zaSpisak(pogled);
  if (moy !== otvarya) return;
  broy = x.broy; menyu(pogled);
  ekran.innerHTML = h`<div class="glava"><h1>${POGLEDI[pogled]}</h1><a class="buton" href="#novo">Ново писмо</a></div><div id="poshtata">${sastoyanieNaPoshtata(x)}</div>
    <form class="lenta" role="search"><label>Търсене във всички заявки<input name="q" type="search" maxlength="100" placeholder="Номер, тема, име или имейл" value="${filtar.q}"></label><label class="kratko">Обработил<select name="sluzhitel">${izbor(x.hora, filtar.sluzhitel, 'Всички')}</select></label><button class="buton vtori">Търсете</button></form>
    <div id="redove" aria-live="polite"></div>`;
  let redove = x.zayavki, oshte = x.oshte;
  const pokazhi = () => {
    $('#redove').innerHTML = redove.length ? h`<ul class="spisak">${redove.map(red)}</ul>${oshte && h`<p class="pod"><button type="button" class="buton vtori" id="oshte">Още</button></p>`}` : h`<p>${filtar.q || filtar.sluzhitel ? 'Няма такива заявки.' : PRAZNO[pogled]}</p>`;
    $('#oshte')?.addEventListener('click', async (e) => { e.target.disabled = true; try { const y = await zaSpisak(pogled, oshte); redove = [...redove, ...y.zayavki]; oshte = y.oshte; pokazhi(); } catch (g) { greshkata(g); } });
  };
  pokazhi();
  const f = $('.lenta');
  f.addEventListener('submit', (e) => { e.preventDefault(); const d = new FormData(f); filtar = { q: d.get('q').trim(), sluzhitel: d.get('sluzhitel') }; spisak(pogled).catch(greshkata); });
  f.sluzhitel.addEventListener('change', () => f.requestSubmit());
  // Новите писма се появяват сами, без да се губи написаното в търсенето.
  nachaso(async () => {
    const y = await zaSpisak(pogled);
    if (moy !== otvarya) return;
    broy = y.broy; menyu(pogled); $('#poshtata').innerHTML = String(sastoyanieNaPoshtata(y));
    if (redove.length > 50) return; // човекът е отворил по-стари; не му местим списъка
    if (JSON.stringify(y.zayavki) !== JSON.stringify(redove)) { const fokus = document.activeElement?.getAttribute('href'); redove = y.zayavki; oshte = y.oshte; pokazhi(); if (fokus) $(`#redove a[href="${fokus}"]`)?.focus(); }
  });
}
function nachaso(rabota) { clearInterval(obnovyavane); obnovyavane = setInterval(() => { if (!document.hidden) rabota().catch((g) => { if (g.status === 401) location.reload(); }); }, OBNOVI_MS); }

// ---- писмо в рамка
/** Рамката е без скриптове. Височината се мери оттук. */
function visochina(ramka, nay = 1200) {
  const meri = () => { try { ramka.style.height = `${Math.min(nay, Math.max(80, ramka.contentDocument.documentElement.scrollHeight + 4))}px`; } catch { /* още се зарежда */ } };
  ramka.addEventListener('load', () => { ramka.style.height = '80px'; meri(); setTimeout(meri, 600); });
}
async function otvoriPismo(d) {
  if (d.dataset.gotovo) return;
  d.dataset.gotovo = '1';
  const n = d.dataset.pismo, v = $('.vatre', d), ramka = $('iframe', d), sluzhi = { tsyaloto: false, kartinki: false };
  visochina(ramka);
  // Бутонът за картинките излиза само когато в писмото има спрени.
  const kartinki = $('[data-pokazhi=kartinki]', v);
  ramka.addEventListener('load', () => { kartinki.hidden = sluzhi.kartinki || ![...ramka.contentDocument.querySelectorAll('img, [background], [style*="url("], style')].some((e) => /^https?:/i.test(e.getAttribute('src') ?? e.getAttribute('background') ?? '') && !e.src?.startsWith(location.origin) || /url\(\s*["']?https?:/i.test(e.getAttribute('style') ?? (e.localName === 'style' ? e.textContent : ''))); });
  const zaredi = () => { ramka.src = `/api/pismo?n=${n}${sluzhi.tsyaloto ? '&tsyaloto' : ''}${sluzhi.kartinki ? '&kartinki' : ''}`; };
  zaredi();
  for (const b of v.querySelectorAll('[data-pokazhi]')) b.addEventListener('click', () => { sluzhi[b.dataset.pokazhi] = true; b.hidden = true; zaredi(); });
  if (d.dataset.faylove) try {
    const { faylove } = await cheti(`faylove?n=${n}`);
    $('.faylove', v).innerHTML = faylove.map((f) => h`<li><a href="/api/prilozhenie/${n}/${encodeURIComponent(f.id)}" target="_blank" rel="noopener">${f.ime}</a> <span class="s">${razmer(f.razmer)}</span></li>`).join('');
  } catch (g) { $('.faylove', v).innerHTML = h`<li>${g.message}</li>`; }
}
const pismo = (p, otvoreno) => h`<details class="pismo ${p.vhod ? '' : 'nashe'}" data-pismo="${p.n}" ${otvoreno ? 'open' : ''} ${p.faylove ? 'data-faylove=1' : ''}><summary><b>${p.vhod ? chovek({ ime: p.otIme, imeyl: p.ot }) : `БУЛАДМИН, ${p.koy}`}</b><span class="s">${p.faylove ? 'с файлове, ' : ''}${koga(p.koga)}</span><span class="s otkas">${p.otkas}</span></summary>
  <div class="vatre"><p class="s">До: ${p.do.map(chovek).join(', ')}${p.kopie.length > 0 && h`<br>Копие: ${p.kopie.map(chovek).join(', ')}`}</p>${p.faylove && h`<ul class="faylove"><li>Файловете се зареждат…</li></ul>`}<iframe title="Текст на писмото" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe><p class="butoni"><button type="button" class="link" data-pokazhi="tsyaloto">Покажете и цитираното</button><button type="button" class="link" data-pokazhi="kartinki" hidden>Покажете картинките от интернет</button></p></div></details>`;

// ---- писане: файлове, чернова и преглед, еднакви за отговор и за ново писмо
const poleta = (x) => h`<label>Текст<small>Подписът и видът на писмото се добавят сами. **Две звездички** правят текста удебелен, а ред с „- “ става точка от списък.</small><textarea name="tekst" maxlength="50000" required>${x.chernova}</textarea></label>
  <div><input type="file" id="fayl" multiple hidden><ul class="faylove" id="izbrani"></ul><button type="button" class="link" id="prilozhi">Прикачете файлове</button></div>
  ${!x.podpis && h`<p class="saobshtenie vnimanie">Още нямате подпис. <a href="#podpis">Попълнете го</a>, за да изпращате писма. Текстът се пази.</p>`}<p class="greshka" role="alert"></p>`;
function pisane(f, n) {
  let faylove = [], chaka = 0, zapazeno = f.tekst.value;
  const zapazi = async () => { clearTimeout(chaka); if (f.tekst.value === zapazeno) return; const t = f.tekst.value; await prati('chernova', { n, tekst: t }); zapazeno = t; };
  f.tekst.addEventListener('input', () => { clearTimeout(chaka); chaka = setTimeout(() => zapazi().catch(() => {}), 1500); });
  const pokazhi = () => {
    $('#izbrani', f).innerHTML = faylove.map((x, i) => h`<li>${x.name} <span class="s">${razmer(x.size)}</span><button type="button" data-mahni="${i}" aria-label="Махнете ${x.name}">×</button></li>`).join('');
    for (const b of f.querySelectorAll('[data-mahni]')) b.addEventListener('click', () => { faylove.splice(Number(b.dataset.mahni), 1); pokazhi(); $('#prilozhi', f).focus(); });
  };
  $('#prilozhi', f).addEventListener('click', () => $('#fayl', f).click());
  $('#fayl', f).addEventListener('change', (e) => {
    const vsichki = [...faylove, ...e.target.files];
    $('.greshka', f).textContent = vsichki.reduce((s, x) => s + x.size, 0) > MAKS_FAYLOVE ? 'Файловете са над 15 MB общо.' : '';
    if (!$('.greshka', f).textContent) faylove = vsichki;
    e.target.value = ''; pokazhi();
  });
  $('#pregled', f).addEventListener('click', async () => {
    try { await zapazi(); } catch (g) { $('.greshka', f).textContent = g.message; return; }
    $('#pregledat', f).innerHTML = h`<iframe class="pregled" title="Как ще изглежда писмото" sandbox="allow-same-origin" src="/api/pregled?n=${n}&t=${Date.now()}"></iframe>`;
  });
  return {
    zapazi, spri: () => clearTimeout(chaka),
    faylove: () => Promise.all(faylove.map((x) => new Promise((da, ne) => { const r = new FileReader(); r.onload = () => da({ ime: x.name, vid: x.type, danni: r.result.slice(r.result.indexOf(',') + 1) }); r.onerror = () => ne(new Error(`Файлът ${x.name} не се прочете.`)); r.readAsDataURL(x); }))),
    promeneno: () => f.tekst.value !== zapazeno || faylove.length > 0,
  };
}

// ---- една заявка
async function edna(n, saobshtenie = '') {
  const moy = ++otvarya, z = await cheti(`zayavka?n=${n}`);
  if (moy !== otvarya) return;
  const priklyuchena = z.sastoyanie === 'priklyuchena';
  broy = z.broy; menyu('');
  ekran.innerHTML = h`<div><p><a href="#${pogledSega}">Към „${POGLEDI[pogledSega]}“</a></p><h1>${z.tema}</h1><p>${z.nomer}, от ${chovek(z)} <span class="znak ${z.sastoyanie}">${SASTOYANIYA[z.sastoyanie]}</span></p></div>
    <p class="saobshtenie" role="status" id="izvestie">${saobshtenie || (z.pishat.length ? `${z.pishat.join(', ')} пише отговор в момента.` : '')}</p>
    <div class="zayavka"><div class="stek">
      ${z.pisma.map((p, i) => pismo(p, i === z.pisma.length - 1))}
      <form class="karta" id="f-otgovor"><h2>Отговор</h2><div class="tri"><label>До<input name="do" value="${z.kam.join(', ')}" required></label><label>Копие<input name="kopie"></label></div>${poleta(z)}
        <div class="butoni"><button class="buton">Изпратете</button><button class="buton vtori" name="priklyuchi" value="1">Изпратете и приключете</button><button type="button" class="link" id="pregled">Вижте как ще изглежда</button></div><div id="pregledat"></div></form>
    </div><aside class="strani">
      <section class="karta kolona"><h2>${z.poel ? (z.moya ? 'Поели сте заявката' : `Пое ${z.poel}`) : 'Свободна заявка'}</h2>
        ${!z.moya && h`<button type="button" class="buton" id="poemi">${z.poel ? 'Поемете я Вие' : 'Поемете'}</button>`}
        <button type="button" class="buton vtori" id="sastoyanie">${priklyuchena ? 'Отворете отново' : 'Приключете'}</button>
        <label>Възложена на<select id="vazlozhi">${izbor(z.hora, z.poelImeyl, 'никого')}</select></label><p class="greshka" role="alert" id="g-strani"></p></section>
      <section class="karta"><h2>Кой какво е направил</h2><ul class="hod">${z.hod.map((x) => h`<li class="${x.vid === 'belezhka' ? 'belezhka' : ''}">${x.kakvo}<small>${x.koy}, ${koga(x.koga)}</small></li>`)}</ul></section>
      <form class="karta" id="f-belezhka"><label>Вътрешна бележка<small>Вижда я само екипът.</small><textarea name="tekst" maxlength="2000" required></textarea></label><p class="greshka" role="alert"></p><button class="buton vtori">Запишете</button></form>
    </aside></div>`;
  for (const d of ekran.querySelectorAll('.pismo')) { if (d.open) otvoriPismo(d); d.addEventListener('toggle', () => { if (d.open) otvoriPismo(d); }); }
  const f = $('#f-otgovor'), pero = pisane(f, z.n), nanovo = async (t) => { await pero.zapazi().catch(() => {}); await edna(n, t); };
  const napravi = async (pat, telo, t) => { try { await prati(pat, { n: z.n, ...telo }); await nanovo(t); } catch (g) { $('#g-strani').textContent = g.message; } };
  $('#poemi')?.addEventListener('click', () => { if (!z.poel || confirm(`Заявката е поета от ${z.poel}. Да я поемете ли Вие?`)) napravi('poemi', { vmesto: z.poelImeyl }, 'Поехте заявката.'); });
  $('#sastoyanie').addEventListener('click', () => napravi(priklyuchena ? 'otvori' : 'priklyuchi', {}, priklyuchena ? 'Заявката е отворена отново.' : 'Заявката е приключена.'));
  $('#vazlozhi').addEventListener('change', (e) => napravi('vazlozhi', { komu: e.target.value }, e.target.value ? 'Заявката е възложена.' : 'Заявката е свободна.'));
  forma($('#f-belezhka'), async (d) => { await prati('belezhka', { n: z.n, tekst: d.get('tekst') }); await nanovo('Бележката е записана.'); });
  forma(f, async (d, buton) => {
    pero.spri();
    const telo = { n: z.n, do: d.get('do'), kopie: d.get('kopie'), tekst: d.get('tekst'), posledno: z.poslednoPismo, priklyuchi: buton?.name === 'priklyuchi', faylove: await pero.faylove() };
    try { await prati('otgovor', telo); } catch (g) {
      if (!g.potvardi) { pero.zapazi().catch(() => {}); throw g; }
      if (!confirm(g.message)) return;
      await prati('otgovor', { ...telo, vaprekiTova: true });
    }
    await edna(n, telo.priklyuchi ? 'Писмото е изпратено и заявката е приключена.' : 'Писмото е изпратено.');
    scrollTo(0, 0);
  });
  nachaso(async () => {
    const y = await cheti(`zayavka?n=${n}`);
    if (moy !== otvarya) return;
    const novo = y.poslednoPismo !== z.poslednoPismo, smyana = y.poel !== z.poel || y.sastoyanie !== z.sastoyanie;
    if ((novo || smyana) && !pero.promeneno() && !f.tekst.value) return edna(n, novo ? 'Има ново писмо.' : '');
    $('#izvestie').textContent = [novo && 'В заявката има ново писмо. Презаредете страницата, за да го видите; текстът се пази.', y.poel && y.poel !== z.poel && `Заявката вече е поета от ${y.poel}.`, y.pishat.length && `${y.pishat.join(', ')} пише отговор в момента.`].filter(Boolean).join(' ');
  });
}

// ---- останалите екрани
async function novo() {
  const x = await cheti('novo');
  ekran.innerHTML = h`<div><h1>Ново писмо</h1><p>Излиза от call@buladmin.eu и получава номер на заявка. Заявката остава при Вас.</p></div><form class="karta" id="f-novo"><div class="tri"><label>До<input name="do" required></label><label>Копие<input name="kopie"></label></div><label>Тема<input name="tema" maxlength="200" required></label>${poleta(x)}<div class="butoni"><button class="buton">Изпратете</button><button type="button" class="link" id="pregled">Вижте как ще изглежда</button></div><div id="pregledat"></div></form>`;
  const f = $('#f-novo'), pero = pisane(f, 0);
  forma(f, async (d) => {
    pero.spri();
    const { n } = await prati('novo', { do: d.get('do'), kopie: d.get('kopie'), tema: d.get('tema'), tekst: d.get('tekst'), faylove: await pero.faylove() });
    location.hash = `z=${n}`;
  });
}
async function podpis(saobshtenie = '') {
  const x = await cheti('podpis');
  ekran.innerHTML = h`<div><h1>Моят подпис</h1><p>Стои под всяко писмо, което изпращате оттук.</p></div><p class="saobshtenie" role="status">${saobshtenie}</p><form class="karta" id="f-podpis"><div class="tri"><label>Име и фамилия<input name="ime" maxlength="80" value="${x.ime}" autocomplete="name" required></label><label>Длъжност<input name="dlazhnost" maxlength="80" value="${x.dlazhnost}"></label><label>Телефон<input name="telefon" type="tel" maxlength="30" value="${x.telefon}" placeholder="+359 88 123 4567"></label></div><p class="greshka" role="alert"></p><div class="butoni"><button class="buton">Запазете</button></div></form>${x.gotov && h`<section><h2>Така изглежда</h2><iframe class="pregled" title="Подписът в писмо" sandbox="allow-same-origin" src="/api/pregled?n=0&t=${Date.now()}"></iframe></section>`}`;
  forma($('#f-podpis'), async (d) => { await prati('podpis', Object.fromEntries(d)); $('#koy').textContent = d.get('ime'); await podpis('Подписът е запазен.'); });
}
async function nastroyki(saobshtenie = '') {
  const x = await cheti('nastroyki');
  ekran.innerHTML = h`<h1>Настройки</h1><p class="saobshtenie" role="status">${saobshtenie}</p>
    <form class="karta" id="f-potvarzhdenie"><h2>Потвърждение до клиента</h2><label class="otmetka"><input type="checkbox" name="da" ${x.potvarzhdenie ? 'checked' : ''}>При ново писмо изпращай автоматично номера на заявката</label><p class="s">Не се изпраща на бюлетини, автоматични писма и колеги.</p><p class="greshka" role="alert"></p><div class="butoni"><button class="buton">Запазете</button></div></form>
    <section class="karta"><h2>Служители с достъп</h2><p class="s">Влизат с профила си в БУЛАДМИН и виждат цялата поща на ${x.kutiya}. Управители: ${x.upraviteli.join(', ')}. Те се сменят в настройките на сървъра.</p>${x.ekip.map((e) => h`<div class="red"><p>${e.ime ? `${e.ime}, ${e.imeyl}` : e.imeyl}${!e.ime && h`<br><span class="s">още няма подпис</span>`}</p><button type="button" class="link" data-izvadi="${e.imeyl}">Махнете</button></div>`)}<form id="f-ekip" class="pod"><label>Имейл на служител<input type="email" name="imeyl" maxlength="254" required></label><p class="greshka" role="alert"></p><div class="butoni"><button class="buton vtori">Добавете</button></div></form></section>`;
  forma($('#f-potvarzhdenie'), async (d) => { await prati('nastroyki', { potvarzhdenie: d.has('da') }); await nastroyki('Запазено.'); });
  forma($('#f-ekip'), async (d) => { await prati('ekip', { imeyl: d.get('imeyl') }); await nastroyki('Служителят е добавен.'); });
  for (const b of ekran.querySelectorAll('[data-izvadi]')) b.addEventListener('click', () => { if (confirm(`Да махнем ли достъпа на ${b.dataset.izvadi}? Отворените заявки стават свободни.`)) prati('izvadi', { imeyl: b.dataset.izvadi }).then(() => nastroyki('Служителят вече няма достъп.')).catch(greshkata); });
}

// ---- начало
let pogledSega = 'novi';
async function pokazhi() {
  clearInterval(obnovyavane); ++otvarya;
  const kade = location.hash.slice(1), n = /^z=(\d+)$/.exec(kade)?.[1];
  try {
    if (n) { menyu(''); await edna(n); } else if (kade === 'novo') { menyu(kade); await novo(); } else if (kade === 'podpis') { menyu(kade); await podpis(); } else if (kade === 'nastroyki') { menyu(kade); await nastroyki(); } else {
      const nov = Object.hasOwn(POGLEDI, kade) ? kade : 'novi';
      if (nov !== pogledSega) filtar = { q: '', sluzhitel: '' };
      pogledSega = nov; menyu(nov); await spisak(nov);
    }
    ekran.focus({ preventScroll: true }); scrollTo(0, 0);
  } catch (g) { greshkata(g); }
}
function kod() {
  ekran.innerHTML = h`<div class="karta"><h1>Код за вход</h1><p>Влязохте без код от телефона. Ще изпратим код на ${az.imeyl}.</p><p class="s">За да не го правите всеки път, включете код от телефона в профила си в БУЛАДМИН.</p><p class="greshka" id="g-kod" role="alert"></p><p class="pod"><button type="button" class="buton" id="prati">Изпратете код</button></p><form id="f-kod" class="pod" hidden><label>Код от писмото<input name="kod" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></label><p class="greshka" role="alert"></p><div><button class="buton">Влезте</button></div></form></div>`;
  $('#prati').addEventListener('click', async (e) => { e.target.disabled = true; $('#g-kod').textContent = ''; try { await prati('kod'); $('#f-kod').hidden = false; $('#f-kod').kod.focus(); e.target.textContent = 'Изпратете нов код'; } catch (g) { $('#g-kod').textContent = g.message; } e.target.disabled = false; });
  forma($('#f-kod'), async (d) => { await prati('proverikod', { kod: d.get('kod') }); location.reload(); });
}
$('#izlez').addEventListener('click', async () => { try { location.assign((await prati('izlez')).kam); } catch { location.reload(); } });
try {
  az = await cheti('az'); broy = az.broy ?? {};
  $('#koy').textContent = az.ime;
  if (az.kod) kod(); else { addEventListener('hashchange', pokazhi); await pokazhi(); }
} catch (g) {
  $('.dolu').hidden = g.status !== 403;
  const greshka = new URLSearchParams(location.search).has('greshka');
  ekran.innerHTML = g.status === 401 ? h`<h1>Обща поща</h1>${greshka && h`<p class="greshka" role="alert">Влизането не успя. Опитайте отново.</p>`}<p>Влезте със служебния си профил в БУЛАДМИН.</p><p><a class="buton" href="/api/auth/buladmin/start">Влезте</a></p>` : h`<h1>Няма достъп</h1><p role="alert">${g.message}</p>`;
}
