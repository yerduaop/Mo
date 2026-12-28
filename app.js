'use strict';
/* Mon argent — tout se passe dans le téléphone : données en IndexedDB, calculs en JavaScript,
   seuls les appels à l'API Powens (lecture seule) sortent de l'appareil. */

// ───────────────────────────── utilitaires
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const nf0 = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 0});
const nf2 = new Intl.NumberFormat('fr-FR', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const eur = (x, sign) => { const r = Math.round(x) || 0; return (sign && r > 0 ? '+' : '') + nf0.format(r) + ' €'; };
const eur2 = x => nf2.format(x) + ' €';
const pct = x => Math.round(x * 100) + ' %';
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const JOURS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const nomMois = mo => `${MOIS[+mo.slice(5, 7) - 1]} ${mo.slice(0, 4)}`;
const joursDansMois = mo => new Date(Date.UTC(+mo.slice(0, 4), +mo.slice(5, 7), 0)).getUTCDate();
const jourSemaine = d => (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7;      // 0 = lundi
const dateFr = d => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
const sum = a => a.reduce((x, y) => x + y, 0);
let toastTimer;
function toast(msg, ms = 3500) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, ms); }

// ───────────────────────────── stockage local (IndexedDB)
const idb = new Promise((res, rej) => {
  const r = indexedDB.open('moneytrack', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const kv = {
  get: k => idb.then(d => new Promise((res, rej) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); })),
  del: k => idb.then(d => new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = res; t.onerror = () => rej(t.error); })),
  set: (k, v) => idb.then(d => new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); })),
};
const VIDE = () => ({tx: [], accounts: [], fixes: {}, mrules: {}, budgets: {}, cfg: {}, source: null, lastSync: null});
let S = VIDE();

// ───────────────────────────── code de verrouillage : les données sont chiffrées (AES-256-GCM)
// avec une clé dérivée du code (PBKDF2). Sans le code, le contenu stocké est illisible.
let KEY = null, SALT = null, LOCKED = false, tryUnlock = null;
const ITER = 600000;
async function deriveKey(code, salt, iter = ITER) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256'}, base, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
}
async function save() {
  if (!KEY) return kv.set('state', S);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, KEY, new TextEncoder().encode(JSON.stringify(S)));
  return kv.set('state', {locked: true, salt: SALT, iv, ct, iter: ITER});
}
function unlockScreen(raw) {
  LOCKED = true; document.body.classList.add('locked');
  $('#view').innerHTML = `<div class="card empty"><h2>🔒 Mon argent</h2>
    <label for="code">Code de verrouillage</label><input id="code" type="password" autocomplete="off" autofocus>
    <button class="btn" data-act="unlock">Déverrouiller</button>
    <button class="btn danger" data-act="forgot">Code oublié ? Tout effacer</button></div>`;
  return new Promise(resolve => {
    tryUnlock = async code => {
      let state;
      try {
        const key = await deriveKey(code, raw.salt, raw.iter);
        state = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv: raw.iv}, key, raw.ct)));
        KEY = key; SALT = raw.salt;
      } catch (e) { $('#code').value = ''; throw new Error('Code incorrect.'); }
      LOCKED = false; tryUnlock = null; document.body.classList.remove('locked'); resolve(state);
    };
  });
}
let hiddenAt = 0;                       // re-verrouillage après 2 minutes en arrière-plan
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now(); else if (KEY && hiddenAt && Date.now() - hiddenAt > 120000) location.reload();
});

// ───────────────────────────── catégorisation (équivalent de la couche "silver")
const norm = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const NOISE = /\b(carte|cb|prlv|prelevement|sepa|europeen|vir|virement|inst|recu|emis|paiement|achat|facture|de|du|le|la|ref|mandat|id|motif|x\d{3,4}|\d{1,2}\/\d{1,2}(\/\d{2,4})?|\d{2}h\d{2}|[a-z]*\d[a-z\d]*)\b|[\/*:.,#-]/g;
const merchant = label => (norm(label).replace(NOISE, ' ').split(/\s+/).filter(Boolean).slice(0, 3).join(' ').toUpperCase()) || String(label || '').toUpperCase();
const GROUPE = Object.fromEntries(CATS.map(c => [c.n, c.g])); GROUPE[A_CLASSER] = 'envies'; GROUPE[AUTRES_REVENUS] = 'revenus';
const TOUTES_CATS = Object.keys(GROUPE).sort((a, b) => a.localeCompare(b, 'fr'));
function categorize(label, amt) {
  const t = ` ${norm(label)} `;
  for (const c of CATS) {
    if (c.s === 'credit' && amt < 0) continue;
    if (c.k.some(k => t.includes(k))) return c.n;
  }
  return amt > 0 ? AUTRES_REVENUS : A_CLASSER;
}
// Transaction Powens -> ligne compacte
function fromPowens(p) {
  const label = p.simplified_wording || p.wording || p.original_wording || '';
  return {id: p.id, acc: p.id_account, d: String(p.rdate || p.date).slice(0, 10), amt: Number(p.value),
          label, raw: p.original_wording || label, coming: !!p.coming};
}

// ───────────────────────────── agrégats (équivalent de la couche "gold")
let D = {};
function derive() {
  const tx = S.tx.map(t => {
    const m = merchant(t.label);
    const cat = S.fixes[t.id] || S.mrules[m] || categorize(t.raw || t.label, t.amt);
    return {...t, m, cat, grp: GROUPE[cat] || 'envies', mo: t.d.slice(0, 7)};
  }).sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : a.amt - b.amt);
  const months = {};
  for (const t of tx) {
    if (t.coming || t.grp === 'neutre') continue;
    const M = months[t.mo] ??= {rev: 0, besoins: 0, envies: 0, epargne: 0, cats: {}, days: {}};
    if (t.grp === 'revenus') M.rev += t.amt;
    else {
      M[t.grp] -= t.amt;
      M.cats[t.cat] = (M.cats[t.cat] || 0) - t.amt;
      if (t.grp !== 'epargne') M.days[t.d] = (M.days[t.d] || 0) - t.amt;
    }
  }
  for (const M of Object.values(months)) { M.dep = M.besoins + M.envies; M.reste = M.rev - M.dep; M.taux = M.rev > 0 ? M.reste / M.rev : null; }
  const list = Object.keys(months).sort();
  const last = tx.length ? tx.filter(t => !t.coming).reduce((m, t) => t.d > m ? t.d : m, '') : '';
  const partiel = last && +last.slice(8, 10) < joursDansMois(last.slice(0, 7)) ? last.slice(0, 7) : null;
  // dépenses récurrentes : même marchand, un seul paiement par mois, >= 3 mois, montant stable
  const byM = {};
  for (const t of tx) {
    if (t.coming || t.amt >= 0 || !['besoins', 'envies'].includes(t.grp)) continue;
    const r = byM[t.m] ??= {m: t.m, cat: t.cat, grp: t.grp, mois: {}};
    const x = r.mois[t.mo] ??= {s: 0, n: 0}; x.s -= t.amt; x.n++;
  }
  const avant = list[list.length - 2] || list[list.length - 1];
  const subs = Object.values(byM).map(r => {
    const ks = Object.keys(r.mois), v = ks.map(k => r.mois[k].s), med = median(v);
    return {...r, nb: ks.length, mens: med, an: med * 12, ok: ks.length >= 3 && ks.every(k => r.mois[k].n === 1) &&
            Math.max(...v) - Math.min(...v) <= 0.15 * med + 1 && ks.sort().pop() >= avant};
  }).filter(r => r.ok).sort((a, b) => b.an - a.an);
  D = {tx, months, list, last, partiel, subs};
  if (!list.includes(UI.mo)) UI.mo = list[list.length - 1] || null;
}
// moyenne par catégorie sur un ensemble de mois
function moyenne(mois) {
  const out = {};
  for (const mo of mois) for (const [c, v] of Object.entries(D.months[mo].cats)) out[c] = (out[c] || 0) + v / mois.length;
  return out;
}
const precedents = (mo, n = 3) => { const i = D.list.indexOf(mo); return D.list.slice(Math.max(0, i - n), i); };
const moisComplets = () => D.list.filter(m => m !== D.partiel).slice(-3);

// ───────────────────────────── vues
const UI = {tab: 'home', mo: null, plan: null};
const stack = parts => `<div class="stack">${parts.filter(p => p[1] > 0.005).map(([c, v]) => `<i class="${c}" style="flex:${v}">${v >= 0.08 ? pct(v) : ''}</i>`).join('')}</div>`;
const LEGENDE = `<div class="legend"><span><i class="bes"></i>Besoins</span><span><i class="env"></i>Envies</span><span><i class="epa"></i>Épargne possible</span></div>`;

function render() {
  derive();
  const v = $('#view');
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === UI.tab));
  if (!D.list.length) {
    $('#mois').textContent = 'Mon argent'; $('#prev').disabled = $('#next').disabled = true;
    v.innerHTML = `<div class="card empty"><h2>Bienvenue 👋</h2>
      <p>Cette appli te montre où part ton argent, jour par jour et thème par thème, puis t'aide à le répartir autrement.</p>
      <p class="mut">Tout reste dans ton téléphone.</p>
      <button class="btn" data-act="demo">Essayer avec des données fictives</button>
      <button class="btn sec" data-act="settings">Relier ma banque</button></div>`;
    return;
  }
  const i = D.list.indexOf(UI.mo);
  $('#mois').textContent = nomMois(UI.mo); $('#prev').disabled = i <= 0; $('#next').disabled = i >= D.list.length - 1;
  v.innerHTML = (S.source === 'demo' ? `<div class="warn">Données <b>fictives</b> de démonstration. Relie ta banque dans ⚙︎.</div>` : '') +
    ({home: vHome, days: vDays, cats: vCats, subs: vSubs, plan: vPlan}[UI.tab])();
  if (UI.tab === 'plan') majPlan();
}

function vHome() {
  const mo = UI.mo, M = D.months[mo], prec = D.months[D.list[D.list.indexOf(mo) - 1]], hist = precedents(mo), part = mo === D.partiel;
  const notes = [];
  if (M.rev > 0) {
    if (M.reste < 0) notes.push(`🔴 Tu as dépensé <b>${eur(-M.reste)} de plus</b> que tes revenus : la différence sort de ton épargne ou creuse ton découvert.`);
    else if (M.taux >= 0.2) notes.push(`🟢 Tu as gardé <b>${pct(M.taux)}</b> de tes revenus, au-dessus du repère de 20 %.`);
    else notes.push(`🟠 Tu as gardé <b>${pct(M.taux)}</b> de tes revenus. Pour atteindre 20 %, il faudrait libérer <b>${eur(0.2 * M.rev - M.reste)}</b> par mois (onglet Budget).`);
  }
  const envies = Object.entries(M.cats).filter(([c]) => GROUPE[c] === 'envies').sort((a, b) => b[1] - a[1]);
  if (envies.length && M.dep > 0) notes.push(`Ta première dépense « plaisir » : <b>${esc(envies[0][0])}</b>, ${eur(envies[0][1])} (${pct(envies[0][1] / M.dep)} de tes dépenses).`);
  if (hist.length && !part) {
    const moy = moyenne(hist);
    const h = Object.entries(M.cats).filter(([c]) => GROUPE[c] !== 'epargne').map(([c, v]) => [c, v - (moy[c] || 0), moy[c] || 0]).sort((a, b) => b[1] - a[1])[0];
    if (h && h[1] > 30) notes.push(`📈 <b>${esc(h[0])}</b> : ${eur(h[1], true)} par rapport à ta moyenne des ${hist.length} mois précédents (${eur(h[2])}).`);
  }
  if (D.subs.length) notes.push(`🔁 ${D.subs.length} dépenses récurrentes = <b>${eur(sum(D.subs.map(s => s.mens)))}/mois</b> engagés d'avance, dont ${eur(sum(D.subs.filter(s => s.grp === 'envies').map(s => s.an)))}/an d'abonnements « plaisir ».`);
  const nAC = D.tx.filter(t => t.mo === mo && t.cat === A_CLASSER).length;
  if (nAC) notes.push(`❓ ${nAC} opérations non classées ce mois-ci — touche-les dans l'onglet Thèmes pour les ranger.`);

  const delta = (a, b, inv) => b == null ? '' : `<small class="${(a - b > 0) !== !!inv ? 'pos' : 'neg'}">${eur(a - b, true)} vs mois préc.</small>`;
  let h = `<div class="kpis">
    <div class="kpi"><small>Revenus</small><b>${eur(M.rev)}</b>${delta(M.rev, prec?.rev)}</div>
    <div class="kpi"><small>Dépenses</small><b>${eur(M.dep)}</b>${delta(M.dep, prec?.dep, true)}</div>
    <div class="kpi"><small>Reste</small><b class="${M.reste < 0 ? 'neg' : 'pos'}">${eur(M.reste, true)}</b></div>
    <div class="kpi"><small>Taux d'épargne</small><b>${M.taux == null ? '—' : pct(M.taux)}</b><small>repère : 20 %</small></div></div>`;
  if (part) h += `<p class="mut">⏳ Mois en cours (données jusqu'au ${dateFr(D.last)}) : chiffres partiels.</p>`;
  h += `<div class="card"><h2>À retenir</h2><ul class="notes">${notes.map(n => `<li>${n}</li>`).join('')}</ul></div>`;
  if (M.rev > 0) h += `<div class="card"><h2>Règle 50 / 30 / 20</h2><div class="small">Toi</div>
    ${stack([['bes', M.besoins / M.rev], ['env', M.envies / M.rev], ['epa', Math.max(M.reste, 0) / M.rev]])}
    <div class="small">Repère</div>${stack([['bes', .5], ['env', .3], ['epa', .2]])}${LEGENDE}
    <p class="mut">Repère classique : 50 % besoins (loyer, courses…), 30 % envies, 20 % mis de côté. Un point de comparaison, pas une obligation.</p></div>`;
  const B = Object.entries(S.budgets).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (B.length) {
    const jour = +D.last.slice(8, 10), nj = joursDansMois(mo);
    h += `<div class="card"><h2>Suivi de ton budget</h2>` + B.map(([c, b]) => {
      const d = M.cats[c] || 0, r = d / b, proj = part ? d / jour * nj : 0;
      return `<div class="row"><div class="top"><span>${r > 1 ? '🔴' : r > .85 ? '🟠' : '🟢'} ${esc(c)}</span><b>${eur(d)} / ${eur(b)}</b></div>
        <div class="bar"><i class="${r > 1 ? 'env' : 'epa'}" style="width:${Math.min(r, 1) * 100}%"></i></div>
        ${proj > b ? `<div class="mut">À ce rythme : ${eur(proj)} en fin de mois</div>` : ''}</div>`;
    }).join('') + `</div>`;
  }
  const max = Math.max(...D.list.map(m => Math.max(D.months[m].dep, D.months[m].rev)), 1);
  h += `<div class="card"><h2>Mois après mois</h2>` + D.list.slice(-12).reverse().map(m => { const X = D.months[m];
    return `<button class="row ${m === mo ? 'sel' : ''}" data-mo="${m}"><div class="top"><span>${nomMois(m)}</span><b class="${X.reste < 0 ? 'neg' : ''}">${eur(X.dep)}</b></div>
      <div class="bar"><i class="bes" style="width:${X.besoins / max * 100}%"></i><i class="env" style="left:${X.besoins / max * 100}%;width:${X.envies / max * 100}%;border-radius:0 5px 5px 0"></i><u style="left:${X.rev / max * 100}%"></u></div></button>`;
  }).join('') + `<p class="mut">Trait noir = tes revenus. Quand la barre le dépasse, tu dépenses plus que tu ne gagnes.</p></div>`;
  if (S.accounts.length) h += `<div class="card"><h2>Mes comptes</h2>` + S.accounts.map(a => `<div class="row"><div class="top"><span>${esc(a.name)}</span><b>${eur2(a.balance)}</b></div></div>`).join('') + `</div>`;
  return h;
}

function vDays() {
  const mo = UI.mo, M = D.months[mo], n = mo === D.partiel ? +D.last.slice(8, 10) : joursDansMois(mo);
  const jours = Array.from({length: n}, (_, k) => { const d = `${mo}-${String(k + 1).padStart(2, '0')}`; return [d, Math.max(M.days[d] || 0, 0)]; });
  const max = Math.max(...jours.map(j => j[1]), 1), pic = jours.reduce((a, b) => b[1] > a[1] ? b : a);
  let h = `<div class="kpis"><div class="kpi"><small>Moyenne par jour</small><b>${eur(sum(jours.map(j => j[1])) / n)}</b></div>
    <div class="kpi"><small>Jour le plus cher</small><b>${eur(pic[1])}</b><small>le ${dateFr(pic[0])}</small></div></div>
    <div class="card"><h2>Dépenses jour par jour</h2><div class="cols">` +
    jours.map(([d, v]) => `<button data-day="${d}" class="${jourSemaine(d) > 4 ? 'we' : ''}" aria-label="${dateFr(d)} ${eur(v)}"><i style="height:${v / max * 100}%"></i></button>`).join('') +
    `</div><div class="axis"><span>1</span><span>${Math.ceil(n / 2)}</span><span>${n}</span></div>
    <p class="mut">Touche une barre pour voir le détail du jour. ${jours.filter(j => j[1] <= 0).length} jours sans dépense ce mois-ci. Les pics de début de mois sont souvent les prélèvements fixes.</p></div>`;
  h += `<div class="card"><h2>Les jours les plus chers</h2>` + [...jours].sort((a, b) => b[1] - a[1]).slice(0, 5).filter(j => j[1] > 0).map(([d, v]) =>
    `<button class="row" data-day="${d}"><div class="top"><span>${JOURS[jourSemaine(d)]} ${dateFr(d)}</span><b>${eur(v)}</b></div></button>`).join('') + `</div>`;
  const sem = Array(7).fill(0); let d0 = D.last, d1 = D.last;
  for (const t of D.tx) { if (t.d < d0) d0 = t.d; if (t.grp === 'envies' && t.amt < 0 && !t.coming) sem[jourSemaine(t.d)] -= t.amt; }
  const nbSem = Math.max((new Date(d1) - new Date(d0)) / 6048e5, 1), mx = Math.max(...sem, 1);
  h += `<div class="card"><h2>Quel jour de la semaine ?</h2>` + sem.map((v, k) =>
    `<div class="row"><div class="top"><span>${JOURS[k]}</span><b>${eur(v / nbSem)}</b></div><div class="bar"><i class="env" style="width:${v / mx * 100}%"></i></div></div>`).join('') +
    `<p class="mut">Dépenses « envies » moyennes par jour de semaine, sur tout ton historique.</p></div>`;
  return h;
}

function vCats() {
  const mo = UI.mo, M = D.months[mo], moy = moyenne(precedents(mo));
  const rows = Object.entries(M.cats).filter(([c]) => GROUPE[c] !== 'epargne').sort((a, b) => b[1] - a[1]);
  const max = Math.max(...rows.map(([c, v]) => Math.max(v, moy[c] || 0)), 1);
  let h = `<div class="card"><h2>Où est parti l'argent</h2>` + rows.map(([c, v]) =>
    `<button class="row" data-cat="${esc(c)}"><div class="top"><span>${esc(c)}</span><b>${eur(v)}</b></div>
     <div class="bar"><i class="${GROUPE[c] === 'besoins' ? 'bes' : 'env'}" style="width:${Math.max(v, 0) / max * 100}%"></i>${moy[c] ? `<u style="left:${moy[c] / max * 100}%"></u>` : ''}</div></button>`).join('') +
    `<div class="legend" style="margin-top:10px"><span><i class="bes"></i>Besoins</span><span><i class="env"></i>Envies</span><span>▏ta moyenne habituelle</span></div>
     <p class="mut">Touche un thème pour voir ses opérations et les reclasser.</p></div>`;
  if (M.epargne > 0) h += `<div class="card"><button class="row" data-cat="Épargne &amp; placements"><div class="top"><span>💰 Épargne versée ce mois-ci</span><b>${eur(M.epargne)}</b></div></button></div>`;
  h += `<button class="btn sec" data-act="all">Toutes les opérations de ${nomMois(mo)}</button>`;
  return h;
}

function vSubs() {
  if (!D.subs.length) return `<div class="card empty">Il faut au moins 3 mois d'historique pour repérer les dépenses récurrentes.</div>`;
  const mens = sum(D.subs.map(s => s.mens)), revs = D.list.map(m => D.months[m].rev).filter(r => r > 0), rev = revs.length ? sum(revs) / revs.length : 0;
  return `<div class="kpis"><div class="kpi"><small>Engagé chaque mois</small><b>${eur(mens)}</b>${rev ? `<small>${pct(mens / rev)} de tes revenus</small>` : ''}</div>
    <div class="kpi"><small>Soit par an</small><b>${eur(mens * 12)}</b></div></div>
    <div class="card"><h2>Ce qui part tout seul</h2>` + D.subs.map(s =>
    `<div class="row"><div class="top"><span>${esc(s.m)}</span><b>${eur2(s.mens)}/mois</b></div>
     <div class="top mut"><span>${esc(s.cat)} · ${s.grp}</span><span>${eur(s.an)}/an</span></div></div>`).join('') +
    `<p class="mut">Regarde le montant par an : 13 € par mois semble anodin, 160 € par an un peu moins. Pour chaque ligne « envies » : est-ce que je m'en sers encore ?</p></div>`;
}

function vPlan() {
  const ref = moisComplets(); if (!ref.length) return `<div class="card empty">Il faut au moins un mois complet pour simuler un budget.</div>`;
  const moy = moyenne(ref);
  const cats = Object.keys(moy).filter(c => GROUPE[c] !== 'epargne').sort((a, b) => (GROUPE[a] > GROUPE[b] ? -1 : GROUPE[a] < GROUPE[b] ? 1 : moy[b] - moy[a]));
  UI.plan ??= Object.fromEntries(cats.map(c => [c, S.budgets[c] ?? Math.round(moy[c])]));
  UI.planRef = {moy, cats, rev: sum(ref.map(m => D.months[m].rev)) / ref.length};
  return `<div class="card sticky" id="plan-sum"></div>
    <div class="card"><h2>Et si je répartissais autrement ?</h2>
    <p class="mut">Point de départ : ta moyenne sur ${ref.map(nomMois).join(', ')}. Baisse une cible : l'argent retiré devient disponible pour autre chose.</p>` +
    cats.map(c => `<div class="row"><div class="top"><span>${esc(c)}<br><span class="mut">${GROUPE[c]} · aujourd'hui ${eur(moy[c])}</span></span>
      <span class="step"><button data-step="-10" data-c="${esc(c)}">−</button><input inputmode="numeric" data-plan="${esc(c)}" value="${Math.round(UI.plan[c] ?? moy[c])}"><button data-step="10" data-c="${esc(c)}">+</button></span></div></div>`).join('') +
    `<button class="btn" data-act="savePlan">Enregistrer comme mon budget</button>
     <button class="btn sec" data-act="resetPlan">Revenir à mes dépenses actuelles</button></div>`;
}
function majPlan() {
  const {moy, cats, rev} = UI.planRef, g = k => sum(cats.filter(c => GROUPE[c] === k).map(c => UI.plan[c] ?? 0));
  const actuel = sum(cats.map(c => Math.round(moy[c]))), cible = sum(cats.map(c => UI.plan[c] ?? 0)), lib = actuel - cible, reste = rev - cible;
  $('#plan-sum').innerHTML = `<div class="top" style="display:flex;justify-content:space-between"><span>Argent libéré</span><b class="${lib > 0 ? 'pos' : lib < 0 ? 'neg' : ''}">${eur(lib, true)}/mois · ${eur(lib * 12, true)}/an</b></div>
    ${rev > 0 ? stack([['bes', g('besoins') / rev], ['env', g('envies') / rev], ['epa', Math.max(reste, 0) / rev]]) +
      `<div class="small">${reste >= 0 ? `Disponible après dépenses : <b>${eur(reste)}/mois</b> (${pct(reste / rev)} de tes revenus) → ${eur(reste * 12)} en 1 an, ${eur(reste * 60)} en 5 ans.`
        : `<span class="neg">Il manque encore ${eur(-reste)} par mois pour équilibrer.</span>`}</div>` : ''}`;
}

// ───────────────────────────── feuilles (détail, édition, réglages)
function sheet(html) { $('#sheet-body').innerHTML = html; $('#sheet').hidden = false; $('#sheet-body').scrollTop = 0; }
const closeSheet = () => { $('#sheet').hidden = true; };
const ligneTx = t => `<button class="row" data-tx="${esc(t.id)}"><div class="top"><span>${esc(t.label)}</span><b class="${t.amt > 0 ? 'pos' : ''}">${eur2(t.amt)}</b></div>
  <div class="top mut"><span>${dateFr(t.d)} · ${esc(t.cat)}</span></div></button>`;
function openList(titre, txs, search) {
  UI.liste = {titre, ids: txs.map(t => t.id), search};
  sheet(`<h2>${esc(titre)}</h2><p class="mut">${txs.length} opérations · ${eur2(sum(txs.map(t => t.amt)))}</p>
    ${search ? `<input id="q" type="search" placeholder="Rechercher un libellé">` : ''}<div id="liste">${txs.map(ligneTx).join('') || '<p class="mut">Aucune opération.</p>'}</div>
    <button class="btn sec" data-act="close">Fermer</button>`);
}
function openTx(id) {
  const t = D.tx.find(x => String(x.id) === String(id)); if (!t) return;
  sheet(`<h2>${esc(t.label)}</h2><p class="mut">${dateFr(t.d)}/${t.d.slice(0, 4)} · ${esc(t.raw)}</p>
    <div class="kpi" style="padding:0 0 10px"><b class="${t.amt > 0 ? 'pos' : ''}">${eur2(t.amt)}</b></div>
    <label>Thème</label><select id="cat">${TOUTES_CATS.map(c => `<option ${c === t.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <label class="chk"><input type="checkbox" id="tous"> Appliquer à toutes les opérations « ${esc(t.m)} »</label>
    <button class="btn" data-act="saveTx" data-id="${esc(t.id)}">Enregistrer</button><button class="btn sec" data-act="back">Retour</button>`);
}
function openSettings() {
  const c = S.cfg, uri = location.origin + location.pathname, reel = S.source === 'powens';
  sheet(`<h2>Réglages</h2>
    <p class="mut">${S.tx.length} opérations${S.source === 'demo' ? ' (fictives)' : ''}${S.lastSync ? ` · dernière synchro le ${new Date(S.lastSync).toLocaleString('fr-FR', {dateStyle: 'short', timeStyle: 'short'})}` : ''}</p>
    ${c.token ? `<button class="btn" data-act="sync">🔄 Synchroniser ma banque</button>
      <button class="btn sec" data-act="link">Ajouter une banque</button>
      <button class="btn sec" data-act="manage">Gérer / re-valider mes connexions</button>
      <p class="mut">Relié au domaine <code>${esc(c.domain)}</code>.</p>`
    : `<h2 style="margin-top:14px">Relier ma banque (Powens)</h2>
      <p class="mut">Identifiants de ton application dans la console Powens. Dans cette console, déclare l'URL de retour : <code>${esc(uri)}</code></p>
      <label>Domaine</label><input id="dom" autocapitalize="off" autocorrect="off" placeholder="monapp-sandbox" value="${esc(c.domain || '')}">
      <label>Client ID</label><input id="cid" inputmode="numeric" autocomplete="off" value="${esc(c.clientId || '')}">
      <label>Client secret</label><input id="sec" type="password" autocomplete="off">
      <p class="mut">Le secret sert une seule fois à créer ton jeton d'accès (lecture seule) ; il n'est pas conservé.</p>
      <button class="btn" data-act="link">Relier ma banque</button>`}
    <h2 style="margin-top:18px">Sécurité</h2>
    ${KEY ? `<p class="mut">🔒 Tes données sont chiffrées avec ton code.</p>
      <button class="btn sec" data-act="lock">Verrouiller maintenant</button>
      <button class="btn sec" data-act="setCode">Changer le code</button>
      <button class="btn danger" data-act="noCode">Retirer le code</button>`
    : `<button class="btn sec" data-act="setCode">🔒 Protéger par un code</button>`}
    <h2 style="margin-top:18px">Mes données</h2>
    ${reel ? '' : `<button class="btn sec" data-act="demo">Charger des données fictives</button>`}
    <button class="btn sec" data-act="export">Exporter une sauvegarde</button>
    <button class="btn sec" data-act="import">Restaurer une sauvegarde</button><input type="file" id="file" accept="application/json,.json" hidden>
    <button class="btn danger" data-act="wipe">Tout effacer de ce téléphone</button>
    <p class="mut">Tes données ne quittent pas ce téléphone. Si tu supprimes l'appli de l'écran d'accueil, elles sont effacées : pense à la sauvegarde.</p>
    <button class="btn sec" data-act="close">Fermer</button>`);
}

// ───────────────────────────── Powens (lecture seule)
function domaine(d) { d = String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''); if (d && !d.includes('.')) d += '.biapi.pro'; return d; }
async function api(path, opts = {}) {
  const host = S.cfg.domain;
  if (!/^[a-z0-9-]+\.biapi\.pro$/.test(host || '')) throw new Error('Domaine Powens invalide (attendu : xxx.biapi.pro).');
  let url = path.startsWith('http') ? path : path.startsWith('/2.0/') ? `https://${host}${path}` : `https://${host}/2.0${path}`;
  if (new URL(url).host !== host) throw new Error('Lien de pagination inattendu.');
  let r;
  try { r = await fetch(url, {...opts, headers: {...(opts.headers || {}), ...(S.cfg.token ? {Authorization: `Bearer ${S.cfg.token}`} : {})}}); }
  catch (e) { throw new Error('Impossible de joindre Powens (pas de réseau, ou appel bloqué par le navigateur).'); }
  if (!r.ok) throw new Error(r.status === 401 ? 'Accès refusé par Powens : identifiants ou jeton invalides.' : `Powens a répondu ${r.status}.`);
  return r.json();
}
async function webview(flow) {
  const {code} = await api('/auth/token/code');
  S.cfg.state = crypto.randomUUID(); await save();
  location.href = `https://webview.powens.com/fr/${flow}?` + new URLSearchParams({domain: S.cfg.domain, client_id: S.cfg.clientId,
    redirect_uri: location.origin + location.pathname, code, state: S.cfg.state});
}
async function link() {
  if (!S.cfg.token) {
    const dom = domaine($('#dom').value), clientId = $('#cid').value.trim(), secret = $('#sec').value.trim();
    if (!dom || !clientId || !secret) throw new Error('Renseigne le domaine, le client ID et le secret.');
    S.cfg = {domain: dom, clientId};
    const r = await api('/auth/init', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({client_id: clientId, client_secret: secret})});
    if (r.type && r.type !== 'permanent') throw new Error('Powens n\'a pas délivré de jeton permanent : vérifie le client ID et le secret.');
    S.cfg.token = r.auth_token; await save();
  }
  await webview('connect');
}
async function sync() {
  if (!S.cfg.token) throw new Error('Relie d\'abord ta banque dans les réglages.');
  // incrémental : on repart 30 jours avant la dernière opération connue (une opération récente peut encore changer)
  const reel = S.source === 'powens' && S.tx.length;
  let min = null;
  if (reel) { const d = new Date(S.tx.reduce((m, t) => t.d > m ? t.d : m, '') + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 30); min = d.toISOString().slice(0, 10); }
  const acc = (await api('/users/me/accounts')).accounts || [];
  const all = []; let url = '/users/me/transactions?limit=1000' + (min ? `&min_date=${min}&filter=date` : ''), pages = 0;
  while (url && pages++ < 200) {
    const r = await api(url); all.push(...(r.transactions || []));
    const n = r._links && r._links.next; url = n ? (typeof n === 'string' ? n : n.href) : null;
  }
  const map = new Map((reel ? S.tx : []).map(t => [t.id, t]));           // la démo disparaît à la première vraie synchro
  for (const p of all) { if (p.deleted || p.value == null) map.delete(p.id); else map.set(p.id, fromPowens(p)); }
  S.tx = [...map.values()];
  S.accounts = acc.filter(a => !a.deleted).map(a => ({id: a.id, name: a.name || a.original_name || 'Compte', balance: Number(a.balance) || 0}));
  if (S.source !== 'powens') { S.fixes = {}; UI.plan = null; }
  S.source = 'powens'; S.lastSync = Date.now(); await save();
  return all.length;
}

// ───────────────────────────── données fictives (même format que Powens)
function demo() {
  let seed = 42; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const FIX = [[2, 'VIR SEPA RECU /DE ACME SAS /MOTIF SALAIRE', 2650], [4, 'PRLV SEPA FONCIA LOYER REF 88213', -890], [5, 'PRLV SEPA EDF CLIENTS PARTICULIERS', -64],
    [6, 'PRLV SEPA FREE MOBILE', -19.99], [6, 'PRLV SEPA FREE TELECOM FREEBOX', -39.99], [7, 'PRLV SEPA MAIF ASSURANCE HABITATION', -18.4], [3, 'VIR EUROPEEN EMIS VERS LIVRET A', -200],
    [8, 'CARTE X4821 NETFLIX.COM', -13.49], [9, 'CARTE X4821 SPOTIFY P1A2B3', -11.12], [10, 'PRLV SEPA BASIC FIT', -29.99], [1, 'PRLV SEPA NAVIGO IDF MOBILITES', -88.8], [12, 'COTISATION JAZZ', -8.9]];
  const VAR = [['CARREFOUR CITY', 12, 65, 7], ['MONOPRIX', 8, 55, 4], ['PICARD', 15, 40, 1], ['BOULANGERIE PAUL', 3, 12, 6], ['DELIVEROO', 16, 38, 4], ['UBER EATS', 14, 35, 3],
    ['RESTAURANT LE PETIT ZINC', 22, 70, 3], ['STARBUCKS', 4, 9, 4], ['BAR LE COMPTOIR', 8, 35, 3], ['AMAZON PAYMENTS', 9, 120, 3], ['ZARA', 25, 110, 1], ['FNAC', 15, 90, 1], ['VINTED', 6, 40, 1],
    ['UBER TRIP', 8, 28, 2], ['SNCF INTERNET', 35, 120, 1], ['PHARMACIE DU CENTRE', 5, 30, 1], ['UGC CINE CITE', 9, 24, 1], ['RETRAIT DAB SG PARIS', 20, 60, 1], ['SUMUP *MARCHE BIO', 6, 30, 2]];
  const now = new Date(), today = new Date(now.getTime() - now.getTimezoneOffset() * 6e4).toISOString().slice(0, 10), out = []; let id = 1;
  const add = (d, label, value) => { if (d <= today) out.push({id: id++, id_account: 1, date: d, rdate: d, value: Math.round(value * 100) / 100, original_wording: label, simplified_wording: label, coming: false, deleted: null}); };
  for (let k = 5; k >= 0; k--) {
    const dt = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 - k, 1)), mo = dt.toISOString().slice(0, 7), nj = joursDansMois(mo), day = n => `${mo}-${String(n).padStart(2, '0')}`;
    for (const [j, l, v] of FIX) add(day(j), l, v);
    for (const [l, lo, hi, n] of VAR) for (let x = Math.max(0, n + [-1, 0, 0, 1][Math.floor(rnd() * 4)]); x > 0; x--) {
      const j = 1 + Math.floor(rnd() * nj); add(day(j), (l.includes('RETRAIT') ? '' : `CARTE X4821 ${String(j).padStart(2, '0')}/${mo.slice(5)} `) + l, -(lo + rnd() * (hi - lo)));
    }
    if (k % 3 === 1) { add(day(18), 'CARTE X4821 AIRBNB * HMXYZ', -(180 + rnd() * 240)); add(day(22), 'VIR SEPA RECU /DE CPAM REMBOURSEMENT', 15 + rnd() * 30); }
  }
  S.tx = out.map(fromPowens); S.accounts = [{id: 1, name: 'Compte courant (démo)', balance: 1843.27}]; S.source = 'demo'; S.fixes = {}; UI.plan = null;
}

// ───────────────────────────── sauvegarde
async function exporter() {
  const {cfg, ...data} = S;                                    // le jeton Powens n'est jamais exporté
  const blob = new Blob([JSON.stringify({app: 'moneytrack', v: 1, ...data})], {type: 'application/json'});
  const nom = `mon-argent-${new Date().toISOString().slice(0, 10)}.json`, file = new File([blob], nom, {type: 'application/json'});
  if (navigator.canShare && navigator.canShare({files: [file]})) { try { await navigator.share({files: [file]}); } catch (e) {} return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nom; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function importer(file) {
  const j = JSON.parse(await file.text());
  if (j.app !== 'moneytrack' || !Array.isArray(j.tx)) throw new Error('Ce fichier n\'est pas une sauvegarde de l\'appli.');
  const tx = j.tx.filter(t => t && /^\d{4}-\d{2}-\d{2}$/.test(t.d) && Number.isFinite(t.amt)).map(t => ({id: t.id, acc: t.acc, d: t.d, amt: t.amt, label: String(t.label || ''), raw: String(t.raw || ''), coming: !!t.coming}));
  const obj = o => (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  S = {...VIDE(), tx, accounts: (Array.isArray(j.accounts) ? j.accounts : []).map(a => ({id: a.id, name: String(a.name || ''), balance: Number(a.balance) || 0})),
       fixes: obj(j.fixes), mrules: obj(j.mrules), budgets: obj(j.budgets), source: j.source === 'powens' ? 'powens' : 'demo', lastSync: j.lastSync || null, cfg: S.cfg};
  UI.plan = null; await save();
}

// ───────────────────────────── interactions
async function act(name, el) {
  switch (name) {
    case 'close': closeSheet(); break;
    case 'back': UI.liste ? openList(UI.liste.titre, D.tx.filter(t => UI.liste.ids.includes(t.id)), UI.liste.search) : closeSheet(); break;
    case 'settings': openSettings(); break;
    case 'demo': demo(); await save(); closeSheet(); UI.tab = 'home'; render(); break;
    case 'all': openList(`Opérations de ${nomMois(UI.mo)}`, D.tx.filter(t => t.mo === UI.mo), true); break;
    case 'saveTx': {
      const t = D.tx.find(x => String(x.id) === el.dataset.id), cat = $('#cat').value;
      if ($('#tous').checked) { S.mrules[t.m] = cat; for (const x of D.tx) if (x.m === t.m) delete S.fixes[x.id]; } else S.fixes[t.id] = cat;
      await save(); render(); toast('Thème enregistré');
      UI.liste ? openList(UI.liste.titre, D.tx.filter(x => UI.liste.ids.includes(x.id)), UI.liste.search) : closeSheet(); break;
    }
    case 'savePlan': S.budgets = {...UI.plan}; await save(); toast('Budget enregistré : son suivi est sur l\'accueil'); break;
    case 'resetPlan': UI.plan = Object.fromEntries(UI.planRef.cats.map(c => [c, Math.round(UI.planRef.moy[c])])); render(); break;
    case 'link': el.disabled = true; try { await link(); } finally { el.disabled = false; } break;
    case 'manage': await webview('manage'); break;
    case 'sync': { el.disabled = true; el.textContent = 'Synchronisation…';
      try { const n = await sync(); closeSheet(); render(); toast(`${n} opérations récupérées`); } finally { el.disabled = false; el.textContent = '🔄 Synchroniser ma banque'; } break; }
    case 'unlock': el.disabled = true; try { await tryUnlock($('#code').value); } finally { el.disabled = false; } break;
    case 'forgot': if (confirm('Effacer définitivement toutes les données de ce téléphone ? Sans sauvegarde, elles seront perdues.')) { await kv.del('state'); location.reload(); } break;
    case 'lock': location.reload(); break;
    case 'setCode': sheet(`<h2>Code de verrouillage</h2>
      <p class="mut">Il sera demandé à chaque ouverture et sert à chiffrer tes données. 6 caractères minimum ; plus il est long, plus il protège.
      <b>Code oublié = données perdues</b> (sauf sauvegarde exportée).</p>
      <label for="c1">Nouveau code</label><input id="c1" type="password" autocomplete="new-password">
      <label for="c2">Confirmer</label><input id="c2" type="password" autocomplete="new-password">
      <button class="btn" data-act="saveCode">Activer</button><button class="btn sec" data-act="settings">Annuler</button>`); break;
    case 'saveCode': {
      const c1 = $('#c1').value, c2 = $('#c2').value;
      if (c1.length < 6) throw new Error('Choisis au moins 6 caractères.');
      if (c1 !== c2) throw new Error('Les deux codes ne correspondent pas.');
      el.disabled = true; SALT = crypto.getRandomValues(new Uint8Array(16)); KEY = await deriveKey(c1, SALT);
      await save(); closeSheet(); toast('Code activé : tes données sont chiffrées'); break;
    }
    case 'noCode': if (confirm('Retirer le code ? Tes données ne seront plus chiffrées par l\'appli.')) { KEY = SALT = null; await save(); openSettings(); } break;
    case 'export': await exporter(); break;
    case 'import': $('#file').click(); break;
    case 'wipe': if (confirm('Effacer toutes les données et la liaison bancaire de ce téléphone ?')) { S = VIDE(); KEY = SALT = null; UI.plan = null; await save(); closeSheet(); render(); } break;
  }
}
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) { if (e.target.id === 'sheet-bg') closeSheet(); return; }
  const d = b.dataset;
  if (LOCKED && !['unlock', 'forgot'].includes(d.act)) return;
  const run = p => Promise.resolve(p).catch(err => toast(err.message || String(err), 6000));
  if (b.id === 'prev' || b.id === 'next') { UI.mo = D.list[D.list.indexOf(UI.mo) + (b.id === 'next' ? 1 : -1)] || UI.mo; render(); }
  else if (b.id === 'gear') openSettings();
  else if (d.tab) { UI.tab = d.tab; render(); scrollTo(0, 0); }
  else if (d.mo) { UI.mo = d.mo; render(); scrollTo(0, 0); }
  else if (d.day) { UI.liste = null; openList(`${JOURS[jourSemaine(d.day)]} ${dateFr(d.day)}`, D.tx.filter(t => t.d === d.day && t.grp !== 'neutre')); }
  else if (d.cat) openList(d.cat, D.tx.filter(t => t.mo === UI.mo && t.cat === d.cat));
  else if (d.tx) openTx(d.tx);
  else if (d.step) { const c = d.c; UI.plan[c] = Math.max(0, (UI.plan[c] || 0) + +d.step); document.querySelector(`input[data-plan="${CSS.escape(c)}"]`).value = UI.plan[c]; majPlan(); }
  else if (d.act) run(act(d.act, b));
});
document.addEventListener('input', e => {
  if (e.target.dataset.plan) { UI.plan[e.target.dataset.plan] = Math.max(0, parseFloat(e.target.value.replace(',', '.')) || 0); majPlan(); }
  if (e.target.id === 'q') { const q = norm(e.target.value); $('#liste').innerHTML = D.tx.filter(t => UI.liste.ids.includes(t.id) && norm(t.label).includes(q)).map(ligneTx).join(''); }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'code') $('[data-act="unlock"]').click(); });
document.addEventListener('change', e => { if (e.target.id === 'file' && e.target.files[0]) importer(e.target.files[0]).then(() => { closeSheet(); render(); toast('Sauvegarde restaurée'); }).catch(err => toast(err.message, 6000)); });

// ───────────────────────────── démarrage
(async () => {
  let raw = await kv.get('state');
  if (raw && raw.locked) raw = await unlockScreen(raw);          // attend le bon code
  S = {...VIDE(), ...(raw || {})};
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  // retour de la page Powens après validation dans l'appli bancaire
  const q = new URLSearchParams(location.search);
  if (q.has('connection_id') || q.has('connection_ids') || q.has('error') || q.has('state')) {
    history.replaceState(null, '', location.pathname);
    if (!S.cfg.token) {            // sur iPhone, le retour peut s'ouvrir dans Safari et non dans l'appli installée
      $('#view').innerHTML = `<div class="card empty"><h2>${q.has('error') ? 'Connexion annulée' : 'Banque reliée ✅'}</h2><p>Retourne dans l'appli <b>Mon argent</b> sur ton écran d'accueil, puis ⚙︎ → Synchroniser.</p></div>`;
      return;
    }
    if (q.get('state') !== S.cfg.state) toast('Retour Powens ignoré (session inconnue).');
    else if (q.has('error')) toast('Connexion annulée ou refusée par la banque.', 6000);
    else { render(); toast('Banque reliée, synchronisation…'); try { const n = await sync(); toast(`${n} opérations récupérées`); } catch (e) { toast(e.message, 6000); } }
  }
  render();
})();
