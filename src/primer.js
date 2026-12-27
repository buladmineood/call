// Измислена поща за локална работа. Отговаря като Microsoft Graph, но нищо не излиза от компютъра.
import { GreshkaGraph } from './graph.js';

const adres = (m, ime) => ({ emailAddress: { address: m, name: ime } });
const PISMA = [
  [26, 'Искане на данъчна оценка', 'elena@example.com', 'Елена Тодорова', '<p>Здравейте,</p><p>Трябва ми данъчна оценка за апартамент в Плевен. Какви документи са нужни и колко време отнема?</p><p>Поздрави,<br>Елена Тодорова</p>'],
  [5, 'Смяна на управител', 'ivan@stroy.example.com', 'Иван Колев', '<p>Добър ден,</p><p>Искаме да сменим управителя на дружеството. Прилагам последния договор.</p><p><img src="https://example.com/logo.png" alt=""></p><p>Иван Колев</p>', true],
  [2, 'Въпрос за удостоверение', 'petar@example.org', 'Петър Маринов', 'Здравейте,\n\nможе ли удостоверението да се изпрати по куриер?\n\nПетър Маринов'],
  [0.4, 'Пълномощно от чужбина', 'maria.k@example.net', 'Мария Кръстева', '<p>Живея в Германия и искам майка ми да получи документи вместо мен. Как да направя пълномощното?</p>'],
];

// Кутията е последна в реда; без нея писмото е в общата поща.
PISMA.push([3, 'Искане за достъп до данните ми', 'nikola@example.com', 'Никола Стоев', '<p>Моля да ми изпратите какви лични данни пазите за мен.</p>', false, 'dpo'], [1, 'Преместване на час', 'ani@example.com', 'Ани Василева', '<p>Може ли часът ми да е следобед?</p>', false, 'booking']);

export class PrimernaPoshta {
  constructor(env) {
    this.env = env; this.broyach = 0;
    this.pisma = new Map(PISMA.map(([chasa, subject, m, ime, content, fayl, chia], i) => {
      const id = `primer-${i + 1}`, koga = new Date(Date.now() - chasa * 3_600_000).toISOString(), contentType = content.startsWith('<') ? 'html' : 'text';
      return [id, { id, kutiya: chia ? `${chia}@${env.KUTIYA.split('@')[1]}` : env.KUTIYA, papka: 'inbox', conversationId: `r-${i + 1}`, subject, from: adres(m, ime), sender: adres(m, ime), toRecipients: [adres(env.KUTIYA, 'БУЛАДМИН')], ccRecipients: [], replyTo: [], receivedDateTime: koga, sentDateTime: koga, body: { contentType, content }, uniqueBody: { contentType, content }, bodyPreview: content.replace(/<[^>]+>/g, ' ').trim(), hasAttachments: Boolean(fayl), isDraft: false, categories: [], faylove: fayl ? [{ id: 'f1', name: 'Договор.txt', contentType: 'text/plain', size: 24, isInline: false, danni: 'Примерен договор.' }] : [] }];
    }));
  }
  async zayavka(metod, pat, telo) {
    const u = new URL(pat, 'https://primer'), chasti = u.pathname.split('/').map(decodeURIComponent);
    const papka = /mailFolders\/(\w+)\/messages\/delta/.exec(u.pathname)?.[1];
    if (papka) return { value: [...this.pisma.values()].filter((m) => m.papka === papka && m.kutiya === chasti[2]), '@odata.deltaLink': pat };
    if (u.pathname.endsWith('/sendMail')) { console.log(`Писмо, което локално не се изпраща: ${telo.message.subject}: ${telo.message.body.content.replace(/<[^>]+>/g, ' ')}`); return null; }
    const id = chasti[4], m = this.pisma.get(id), deystvie = chasti[5];
    if (metod === 'POST' && !id) return this.#nova({ ...telo, kutiya: chasti[2], conversationId: `n-${++this.broyach}` });
    if (!m) throw new GreshkaGraph(404, 'ErrorItemNotFound', 'примерна поща');
    if (deystvie === 'createReply') return this.#nova({ kutiya: m.kutiya, conversationId: m.conversationId, body: { contentType: 'html', content: `<html><body><hr><p><b>От:</b> ${m.from.emailAddress.name}</p>${m.body.content}</body></html>` } });
    if (deystvie === 'send') { const koga = new Date().toISOString(); Object.assign(m, { papka: 'sentitems', isDraft: false, sentDateTime: koga, receivedDateTime: koga, uniqueBody: m.body }); return null; }
    if (deystvie === 'attachments') {
      if (metod === 'POST') { m.faylove.push({ id: `f${m.faylove.length + 1}`, name: telo.name, contentType: telo.contentType, size: atob(telo.contentBytes).length, isInline: false, danni: Uint8Array.fromBase64(telo.contentBytes) }); m.hasAttachments = true; return {}; }
      return chasti[6] ? m.faylove.find((f) => f.id === chasti[6]) : { value: m.faylove };
    }
    if (metod === 'PATCH') Object.assign(m, telo);
    if (metod === 'DELETE') { this.pisma.delete(id); return null; }
    return m;
  }
  #nova(x) {
    const id = `chernova-${crypto.randomUUID()}`, m = { id, papka: 'drafts', from: adres(this.env.KUTIYA, 'БУЛАДМИН'), sender: adres(this.env.KUTIYA, 'БУЛАДМИН'), toRecipients: [], ccRecipients: [], replyTo: [], isDraft: true, categories: [], faylove: [], hasAttachments: false, ...x };
    this.pisma.set(id, m);
    return m;
  }
  async fayl(pat) { const c = pat.split('/').map(decodeURIComponent); return new Response(this.pisma.get(c[4]).faylove.find((f) => f.id === c[6]).danni).body; }
  async kachi(pat, f) { await this.zayavka('POST', pat, { name: f.ime, contentType: f.vid, contentBytes: f.baytove.toBase64() }); }
}
