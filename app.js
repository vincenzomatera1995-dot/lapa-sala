/* Piattaforma Lapa 3D: una chat sola, approvazioni e lavori.
   Legge e scrive il repository privato con la chiave di Vincenzo. Nessun segreto nel codice, nessuna AI qui. */
(function () {
  'use strict';
  const D = window.LapaDati, G = window.LapaGitHub;
  const $ = (id) => document.getElementById(id);
  const h = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CACHE = 'lapa-cache-', SOSPESI = 'lapa-sospesi', LETTO = 'lapa-letto';
  const FISSI = ['decisioni.md', 'coda_stampa/coda.md', 'amministrazione/ordini.md', 'amministrazione/preventivi.md'];
  const MAX_MB = 20, MOSTRA = 120;
  const S = {
    client: null, prova: false, messaggi: [], sospesi: [], testi: {}, compiti: {}, decisioni: [], esiti: {},
    vivo: null, vista: 'chat', file: [], firmaChat: '', giorni: {}, firmaMain: '', foto: {}, errore: '', mainAlle: 0, gira: false
  };

  // ---------- accesso ----------
  async function avvio() {
    if ('serviceWorker' in navigator) {
      // Versione nuova dell'app: si ricarica da sola, ma solo prima di entrare (dopo servirebbe di nuovo il PIN).
      const cera = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (cera && !S.client && !$('in-pin').value && !$('in-token').value) location.reload(); });
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    eventi();
    if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
      try { S.prova = (await (await fetch('api/prova-locale')).json()).locale === true; } catch (e) { /* non e' la prova */ }
      if (S.prova) { S.client = new G.Client('api', null); return entra(); }
    }
    $('accesso').hidden = false;
    $(G.Cassaforte.presente() ? 'f-pin' : 'f-nuovo').hidden = false;
  }

  async function primoAccesso(e) {
    e.preventDefault();
    const t = $('in-token').value.trim(), p = $('in-pin1').value, err = $('accesso-errore');
    if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(t)) { err.textContent = 'Questa non sembra una chiave GitHub: inizia con github_pat_.'; return; }
    if (!/^\d{6,}$/.test(p)) { err.textContent = 'Il PIN deve avere almeno 6 cifre.'; return; }
    if (p !== $('in-pin2').value) { err.textContent = 'I due PIN non coincidono.'; return; }
    err.textContent = 'Controllo la chiave…';
    try {
      const c = new G.Client('https://api.github.com', t);
      await c.albero();
      await G.Cassaforte.salva(t, p);
      S.client = c;
      entra();
    } catch (x) { err.textContent = x.message; }
  }

  async function conPin(e) {
    e.preventDefault();
    try {
      S.client = new G.Client('https://api.github.com', await G.Cassaforte.apri($('in-pin').value));
      entra();
    } catch (x) { $('accesso-errore').textContent = x.message; }
  }

  function entra() {
    $('in-token').value = $('in-pin').value = $('in-pin1').value = $('in-pin2').value = '';
    $('accesso').hidden = true;
    $('app').hidden = false;
    S.sospesi = leggiLS(SOSPESI, []);
    subito();
    disegnaChat(true);
    giro();
  }

  function esci() {
    if (!confirm('Uscire e cancellare la chiave da questo telefono?')) return;
    G.Cassaforte.cancella();
    Object.keys(localStorage).filter((k) => k.startsWith('lapa-')).forEach((k) => localStorage.removeItem(k));
    location.reload();
  }

  function leggiLS(k, vuoto) { try { return JSON.parse(localStorage.getItem(k)) || vuoto; } catch (e) { return vuoto; } }
  function scriviLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* spazio pieno: si riscarica */ } }

  // ---------- aggiornamento ----------
  let timer;
  async function giro() {
    clearTimeout(timer);
    if (S.gira) return;
    S.gira = true;
    try {
      await aggiornaChat();
      if (Date.now() - S.mainAlle > 45000) await aggiornaMain();
      S.errore = '';
    } catch (e) { S.errore = e.codice === 401 ? 'Chiave GitHub scaduta: tocca i tre puntini, Esci, e mettine una nuova.' : 'Senza collegamento, riprovo da solo.'; }
    S.gira = false;
    presenza();
    clearTimeout(timer);
    if (!document.hidden) timer = setTimeout(giro, inAttesa() ? 3000 : 12000);
  }

  async function aggiornaChat() {
    let radice = [];
    try { radice = await S.client.cartella('chat'); } catch (e) { if (e.codice !== 404 && e.codice !== 409) throw e; S.senzaChat = true; }
    if (radice.length) S.senzaChat = false;
    S.client.leggi('stato.json', 'chat-vivo').then((f) => { S.vivo = JSON.parse(f.testo); presenza(); }).catch(() => {});
    const cart = radice.find((f) => f.path === 'messaggi');
    if (!cart || cart.sha === S.firmaChat) return;
    // Solo gli ultimi giorni che servono; un giorno gia' visto (stesso sha) non si richiede.
    const giorni = (await S.client.cartella(cart.sha)).filter((f) => f.type === 'tree').sort((x, y) => (x.path < y.path ? 1 : -1));
    let voci = [];
    for (const g of giorni) {
      S.giorni[g.sha] = S.giorni[g.sha] || (await S.client.cartella(g.sha)).filter((f) => /\.json$/.test(f.path))
        .map((f) => ({ path: 'messaggi/' + g.path + '/' + f.path, sha: f.sha }));
      voci = S.giorni[g.sha].concat(voci);
      if (voci.length >= MOSTRA) break;
    }
    voci = voci.sort((x, y) => (nome(x.path) < nome(y.path) ? -1 : 1)).slice(-MOSTRA);
    applicaChat(voci, await scarica(voci, 'chat'));
    S.firmaChat = cart.sha;
    S.mainAlle = 0; // una risposta spesso porta compiti nuovi
  }

  function applicaChat(voci, testi) {
    S.messaggi = voci.map((v) => {
      try { return Object.assign(JSON.parse(testi[v.path]), { id: nome(v.path).replace('.json', '') }); } catch (e) { return null; }
    }).filter(Boolean);
    const ids = new Set(S.messaggi.map((m) => m.id));
    S.sospesi = S.sospesi.filter((m) => !ids.has(m.id));
    scriviLS(SOSPESI, S.sospesi);
    disegnaChat(); disegnaSi();
  }

  async function aggiornaMain() {
    const radice = await S.client.cartella('main'), sha = {};
    S.mainAlle = Date.now();
    radice.forEach((f) => { sha[f.path] = f.sha; });
    const dentro = ['compiti', 'coda_stampa', 'amministrazione'];
    const firma = dentro.concat('decisioni.md').map((p) => sha[p]).join();
    if (firma === S.firmaMain) return;
    const liste = await Promise.all(dentro.map((d) => (sha[d] ? S.client.cartella(sha[d]) : [])));
    const voci = liste.flatMap((l, i) => l.filter((f) => f.type === 'blob').map((f) => ({ path: dentro[i] + '/' + f.path, sha: f.sha })))
      .concat({ path: 'decisioni.md', sha: sha['decisioni.md'] })
      .filter((f) => f.sha && (FISSI.includes(f.path) || /^compiti\/[^_/][^/]*\.md$/.test(f.path)));
    applicaMain(await scarica(voci, 'main'));
    S.firmaMain = firma;
  }

  function applicaMain(testi) {
    S.testi = testi;
    S.compiti = {};
    Object.keys(S.testi).filter((p) => p.startsWith('compiti/')).forEach((p) => { S.compiti[p] = D.parseCompito(p, S.testi[p]); });
    const md = S.testi['decisioni.md'] || '';
    S.decisioni = D.decisioniInAttesa(md);
    S.esiti = {};
    const re = /\[(D[0-9a-z]+)\]\s*\|\s*(\S+?),/g;
    let m;
    while ((m = re.exec(md))) S.esiti[m[1]] = /^s/i.test(m[2]) ? 'sì' : 'no';
    disegnaChat(); disegnaSi(); disegnaLavori();
  }

  // Appena entri vedi subito l'ultima situazione salvata sul telefono, poi arrivano le novita'.
  function subito() {
    ['main', 'chat'].forEach((q) => {
      const c = leggiLS(CACHE + q, {}), voci = c.voci || [], testi = {};
      if (!voci.length || !c.testi) return;
      voci.forEach((v) => { testi[v.path] = c.testi[v.sha]; });
      if (voci.some((v) => testi[v.path] == null)) return;
      if (q === 'main') applicaMain(testi); else applicaChat(voci, testi);
    });
  }

  const nome = (p) => p.split('/').pop();

  // Scarica solo i file cambiati. Se sono tanti, una richiesta sola per tutte le cartelle.
  async function scarica(voci, quale) {
    const vecchia = leggiLS(CACHE + quale, {}).testi || {}, nuova = {}, out = {};
    const mancano = voci.filter((v) => vecchia[v.sha] == null);
    let insieme = {};
    if (mancano.length > 4) {
      const cartelle = [...new Set(mancano.map((v) => v.path.slice(0, Math.max(0, v.path.lastIndexOf('/')))))].slice(0, 20);
      try { insieme = await S.client.testi(quale, cartelle); } catch (e) { if (e.codice === 401) throw e; }
    }
    const coda = voci.slice();
    await Promise.all([0, 1, 2, 3, 4, 5].map(async () => {
      let v;
      while ((v = coda.shift())) {
        const t = vecchia[v.sha] != null ? vecchia[v.sha] : insieme[v.sha] != null ? insieme[v.sha] : await S.client.blob(v.sha);
        nuova[v.sha] = out[v.path] = t;
      }
    }));
    scriviLS(CACHE + quale, { voci, testi: nuova });
    return out;
  }

  // ---------- presenza ----------
  function aspetto() {
    const risposti = new Set(S.messaggi.flatMap((m) => m.risposta_a || []));
    return S.messaggi.concat(S.sospesi).filter((m) => m.da === 'vincenzo' && !risposti.has(m.id) && Date.now() - new Date(m.ora) < 3 * 864e5);
  }
  const inAttesa = () => aspetto().length > 0;

  function presenza() {
    const p = $('presenza'), v = S.vivo;
    let testo = 'Collegamento…', classe = '';
    const eta = v ? (Date.now() - new Date(v.ora)) / 60000 : null;
    if (S.errore) { testo = S.errore; classe = 'male'; }
    else if (S.senzaChat) { testo = 'Coordinatore non ancora avviato sul PC'; classe = 'male'; }
    else if (v && eta > 11) { testo = 'PC spento o senza internet. Ultimo segnale ' + quando(v.ora); classe = 'male'; }
    else if (v && v.problema) { testo = v.problema; classe = 'male'; }
    else if (v) { testo = inAttesa() ? 'Sto preparando la risposta' : 'PC acceso, pronto'; classe = 'ok'; }
    p.className = classe;
    p.lastElementChild.textContent = (S.prova ? 'PROVA · ' : '') + testo;
    const s = $('scrive');
    if (s) s.textContent = classe === 'male' ? 'Messaggio ricevuto: rispondo appena il PC torna disponibile.' :
      (v && (v.leggo || []).some((id) => aspetto().some((m) => m.id === id)) ? 'Sto leggendo e controllando i lavori…' : 'Messaggio in consegna al PC…');
  }

  function quando(iso) {
    const d = new Date(iso), oggi = new Date().toDateString() === d.toDateString();
    return (oggi ? 'alle ' : d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }) + ' alle ') + ora(iso);
  }
  const ora = (iso) => new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });

  // ---------- chat ----------
  function formatta(t) {
    const riga = (s) => h(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    let out = '', lista = false;
    String(t || '').split('\n').forEach((r) => {
      const v = /^\s*(?:[-*•]|\d+[.)])\s+(.*)/.exec(r);
      if (!!v !== lista) { out += v ? '<ul>' : '</ul>'; lista = !!v; }
      if (v) out += '<li>' + riga(v[1]) + '</li>';
      else if (r.trim()) out += '<p>' + riga(r.replace(/^#+\s*/, '')) + '</p>';
    });
    return out + (lista ? '</ul>' : '');
  }

  const ETICHETTE = { 'DA FARE': ['in coda', ''], 'IN CORSO': ['al lavoro', 'corso'], 'DA VERIFICARE': ['aspetta te', 'serve'], BLOCCATO: ['bloccato', 'serve'], FATTO: ['finito', 'fatto'] };
  const agente = (a) => h(String(a || '').replace(/^Claude /, '').replace('Preventivi Stampa', 'Preventivi').split(/[,(]/)[0].trim());

  function rigaLavoro(p, titolo, chi) {
    const c = S.compiti[p], e = ETICHETTE[c ? c.stato : 'DA FARE'] || ['', ''];
    return `<button class="lavoro" data-compito="${h(p)}"><span>${h(titolo || (c && c.titolo) || p)}<small>${agente(chi || (c && c.primo))}</small></span><em class="stato ${e[1]}">${e[0]}</em></button>`;
  }

  const idScelta = (m, testo) => D.idDecisione('chat ' + m.id, testo);

  function bolla(m) {
    const mio = m.da === 'vincenzo';
    let x = formatta(m.testo);
    (m.allegati || []).forEach((a) => { x += vediFile({ percorso: a, nome: nome(a) }, 'chat'); });
    (m.file || []).forEach((f) => { x += vediFile(f, 'main'); });
    (m.compiti || []).forEach((c) => { x += rigaLavoro(c.percorso, c.titolo, c.agente); });
    (m.decisioni || []).forEach((t) => { x += scelta(idScelta(m, t), t); });
    let piede = m.ora ? ora(m.ora) : '';
    if (m.invio === 'invio') piede = 'invio…';
    if (m.invio === 'errore') piede = `<button data-riprova="${h(m.id)}">Non inviato. Tocca per riprovare</button>`;
    return `<article class="msg${mio ? ' mio' : ''}">${x}<time>${piede}</time></article>`;
  }

  function scelta(id, testo) {
    const e = S.esiti[id];
    return `<div class="decidi">${h(testo)}` + (e ? `<p class="tenue">Hai risposto ${e}</p>` :
      `<div class="due"><button class="pieno" data-si="${id}" data-testo="${h(testo)}">Approva</button><button class="bordo" data-no="${id}" data-testo="${h(testo)}">Rifiuta</button></div>`) + '</div>';
  }

  function vediFile(f, ramo) {
    const img = f.anteprima ? { p: f.anteprima, r: 'chat' } : /\.(png|jpe?g|webp|gif)$/i.test(f.nome) ? { p: f.percorso, r: ramo } : null;
    let x = img ? `<img class="foto attesa-foto" data-foto="${h(img.r + ':' + img.p)}" alt="${h(f.nome)}">` : '';
    if (!img || f.anteprima) x += `<button class="file" data-scarica="${h(ramo + ':' + f.percorso)}"><span>${h(f.nome)}<small>Tocca per scaricare</small></span></button>`;
    return x;
  }

  let firmaDisegno = '';
  function disegnaChat(forza) {
    const box = $('messaggi'), tutti = S.messaggi.concat(S.sospesi);
    const attesa = aspetto();
    let x = '', giorno = '';
    tutti.forEach((m) => {
      const g = new Date(m.ora).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
      if (g !== giorno) { x += `<div class="giorno">${g}</div>`; giorno = g; }
      x += bolla(m);
    });
    if (!tutti.length) {
      x = `<div class="vuoto"><h2>Scrivi qui per tutto</h2><p>Progetti, preventivi, ordini e domande: passo io il lavoro a chi serve e ti riporto la risposta.</p>
        ${['A che punto sono i lavori?', 'Cosa aspetta me?', 'Cosa posso stampare oggi?'].map((t) => `<button class="bordo" data-frase="${t}">${t}</button>`).join('')}</div>`;
    } else if (attesa.length) x += '<article class="msg scrive" id="scrive"></article>';
    if (!forza && x === firmaDisegno) return presenza();
    const inFondo = forza || !firmaDisegno || box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    firmaDisegno = x;
    box.innerHTML = x;
    presenza();
    caricaFoto(box);
    if (inFondo) {
      // una risposta nuova si legge dall'inizio, non dalla fine
      const ult = S.messaggi[S.messaggi.length - 1], art = box.querySelector('.msg:last-of-type');
      if (!forza && !attesa.length && ult && ult.da !== 'vincenzo' && art) box.scrollTop = art.offsetTop - box.offsetTop - 60;
      else box.scrollTop = box.scrollHeight;
    }
    nonLetti();
  }

  function nonLetti() {
    const ultimo = S.messaggi.length ? S.messaggi[S.messaggi.length - 1].id : '';
    if (S.vista === 'chat' && !document.hidden && ultimo) localStorage.setItem(LETTO, ultimo);
    const letto = localStorage.getItem(LETTO) || '';
    const n = S.messaggi.filter((m) => m.da !== 'vincenzo' && m.id > letto).length;
    $('n-chat').textContent = n || '';
  }

  const occhio = 'IntersectionObserver' in window ? new IntersectionObserver((v) => v.forEach((e) => { if (e.isIntersecting) { occhio.unobserve(e.target); mostraFoto(e.target); } })) : null;
  function caricaFoto(dove) { dove.querySelectorAll('img[data-foto]').forEach((i) => (S.foto[i.dataset.foto] || !occhio ? mostraFoto(i) : occhio.observe(i))); }
  async function mostraFoto(i) {
    const k = i.dataset.foto, n = k.indexOf(':');
    try {
      S.foto[k] = S.foto[k] || S.client.grezzo(k.slice(n + 1), k.slice(0, n)).then((b) => URL.createObjectURL(b));
      const url = await S.foto[k], box = $('messaggi');
      const fondo = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
      i.onload = () => { i.classList.remove('attesa-foto'); if (fondo && box.contains(i)) box.scrollTop = box.scrollHeight; };
      i.src = url;
    } catch (e) { delete S.foto[k]; i.alt = 'Immagine non disponibile: ' + i.alt; }
  }

  async function scaricaFile(k, b) {
    const n = k.indexOf(':'), sotto = b.querySelector('small');
    sotto.textContent = 'Scarico…';
    try {
      const url = URL.createObjectURL(await S.client.grezzo(k.slice(n + 1), k.slice(0, n)));
      const a = document.createElement('a');
      a.href = url; a.download = nome(k); document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      sotto.textContent = 'Scaricato';
    } catch (e) { sotto.textContent = 'Non riesco a scaricarlo: ' + e.message; }
  }

  // ---------- invio ----------
  const caso = () => Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, '0')).join('');

  async function invia(testo, tipo, file) {
    file = file || [];
    const id = Date.now() + '-v-' + caso();
    const m = { id, da: 'vincenzo', ora: new Date().toISOString(), tipo: tipo || 'messaggio', testo, allegati: [], invio: 'invio' };
    S.sospesi.push(m);
    vai('chat');
    disegnaChat(true);
    m.daCaricare = file;
    await spedisci(m);
  }

  async function spedisci(m) {
    m.invio = 'invio';
    disegnaChat(true);
    try {
      while (m.daCaricare && m.daCaricare.length) {
        const f = m.daCaricare[0];
        const pulito = f.name.normalize('NFD').replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '').slice(-60) || 'file';
        const p = 'allegati/' + m.id + '/' + (m.allegati.length + 1) + '-' + pulito;
        await S.client.aggiungi(p, await inBase64(f), 'Allegato di Vincenzo', 'chat');
        m.allegati.push(p);
        m.daCaricare.shift();
      }
      const giorno = m.ora.slice(0, 10);
      const dati = { da: m.da, ora: m.ora, tipo: m.tipo, testo: m.testo, allegati: m.allegati };
      await S.client.aggiungi('messaggi/' + giorno + '/' + m.id + '.json', G.b64(JSON.stringify(dati)), 'Vincenzo: messaggio', 'chat');
      delete m.invio;
    } catch (e) { m.invio = 'errore'; }
    // i file restano solo in memoria: dopo una chiusura si ripete l'allegato
    scriviLS(SOSPESI, S.sospesi.filter((x) => !(x.daCaricare || []).length).map((x) => Object.assign({}, x, { daCaricare: [] })));
    disegnaChat(true);
    giro();
  }

  function inBase64(f) {
    return new Promise((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
      r.onerror = () => no(new Error('file non leggibile'));
      r.readAsDataURL(f);
    });
  }

  // Le foto grandi si riducono; loghi, PNG piccoli e file 3D restano identici.
  async function prepara(f) {
    if (!/^image\/(jpeg|webp|heic|heif|png)$/.test(f.type) || f.size < 1.5e6) return f;
    try {
      const b = await createImageBitmap(f), k = Math.min(1, 2200 / Math.max(b.width, b.height));
      const c = document.createElement('canvas');
      c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
      c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
      const tipo = f.type === 'image/png' ? 'image/png' : 'image/jpeg';
      const blob = await new Promise((ok) => c.toBlob(ok, tipo, 0.88));
      return new File([blob], f.name.replace(/\.\w+$/, '') + (tipo === 'image/png' ? '.png' : '.jpg'), { type: tipo });
    } catch (e) { return f; }
  }

  async function sceltiFile(lista) {
    for (const f of lista) {
      const g = await prepara(f);
      if (g.size > MAX_MB * 1048576) alert(f.name + ' è troppo grande: il limite è ' + MAX_MB + ' MB.');
      else S.file.push(g);
    }
    $('in-file').value = '';
    disegnaScelti();
  }
  function disegnaScelti() {
    $('scelti').hidden = !S.file.length;
    $('scelti').innerHTML = S.file.map((f, i) => `<button type="button" data-togli="${i}" aria-label="Togli ${h(f.name)}">${h(f.name)} ✕</button>`).join('');
  }

  // ---------- approvazioni ----------
  async function decidi(id, testo, si, b) {
    b.closest('.due').querySelectorAll('button').forEach((x) => { x.disabled = true; });
    b.textContent = 'Registro…';
    try {
      let gia = false;
      await S.client.modifica('decisioni.md', (md) => {
        gia = md.includes('[' + id + ']');
        return gia ? md : D.aggiungiApprovazione(md, { id, testo, approvato: si, quando: new Date() });
      }, 'Piattaforma: Vincenzo ' + (si ? 'approva' : 'rifiuta'));
      S.esiti[id] = si ? 'sì' : 'no';
      S.decisioni = S.decisioni.filter((d) => d.id !== id);
      S.mainAlle = 0;
      disegnaSi();
      if (!gia) await invia((si ? 'Approvo: ' : 'Rifiuto: ') + testo, 'approvazione');
    } catch (e) {
      alert('Non registrato: ' + e.message);
      disegnaSi();
      disegnaChat(true);
    }
  }

  function daApprovare() {
    const chat = S.messaggi.flatMap((m) => (m.decisioni || []).map((t) => ({ id: idScelta(m, t), testo: t }))).filter((d) => !S.esiti[d.id]);
    return chat.concat(S.decisioni.filter((d) => d.tipo === 'decisione'));
  }

  function disegnaSi() {
    const si = daApprovare(), dati = S.decisioni.filter((d) => d.tipo === 'attesa');
    $('n-si').textContent = si.length || '';
    $('v-si').innerHTML = '<h2>Aspettano il tuo sì</h2>' +
      (si.length ? si.map((d) => `<div class="scheda">${scelta(d.id, d.testo)}${d.perche ? `<p class="tenue">${h(d.perche)}</p>` : ''}</div>`).join('') : '<p class="tenue">Niente da approvare.</p>') +
      (dati.length ? '<h2>Mi serve un dato da te</h2>' + dati.map((d) => `<div class="scheda"><p>${h(d.testo)}</p><p class="tenue">${h(d.perche)}</p><button class="testo" data-rispondi="${h(d.testo)}">Rispondi in chat</button></div>`).join('') : '');
  }

  // ---------- lavori ----------
  function disegnaLavori() {
    const tutti = Object.values(S.compiti).sort((a, b) => (a.file < b.file ? 1 : -1));
    const di = (...s) => tutti.filter((c) => s.includes(c.stato));
    const righe = (l) => l.map((c) => rigaLavoro(c.percorso)).join('');
    const gruppo = (t, l) => (l.length ? `<details><summary>${t} (${l.length})</summary>${righe(l)}</details>` : '');
    const corso = di('IN CORSO'), coda = di('DA FARE');
    const stampe = D.coda(S.testi['coda_stampa/coda.md']).filter((p) => !/SUPERATO/i.test(p.stato));
    const prev = D.preventivi(S.testi['amministrazione/preventivi.md']);
    const ord = D.righeVere(S.testi['amministrazione/ordini.md'] || '').righe;
    const card = (a, b) => `<div class="scheda"><p>${h(D.pulisci(a))}</p><p class="tenue">${h(D.pulisci(b))}</p></div>`;
    $('v-lavori').innerHTML = '<h2>Adesso</h2>' + (corso.length || coda.length ? righe(corso.concat(coda)) : '<p class="tenue">Nessuno sta lavorando. Scrivi in chat per avviare qualcosa.</p>') +
      gruppo('Fermi, aspettano te', di('BLOCCATO', 'DA VERIFICARE', 'SCONOSCIUTO')) +
      `<details><summary>Coda di stampa (${stampe.length})</summary>${stampe.map((p) => card(p.prodotto, p.stato)).join('') || '<p class="tenue">Vuota.</p>'}</details>` +
      `<details><summary>Preventivi (${prev.length})</summary>${prev.map((p) => `<div class="scheda"><p>${h(p.titolo)}</p><p class="tenue">${h(p.data)}${p.prezzo ? ' · ' + h(p.prezzo) : ''}</p></div>`).join('') || '<p class="tenue">Ancora nessuno.</p>'}<button class="testo" data-modulo="preventivo">Chiedi un preventivo</button></details>` +
      `<details><summary>Ordini (${ord.length})</summary>${ord.map((r) => card(r[2] || '', [r[1], r[6]].filter(Boolean).join(' · '))).join('') || '<p class="tenue">Ancora nessuno.</p>'}<button class="testo" data-modulo="ordine">Registra un ordine</button></details>` +
      gruppo('Finiti', di('FATTO'));
  }

  // ---------- fogli ----------
  function foglio(x) { $('foglio-dentro').innerHTML = x; if (!$('foglio').open) $('foglio').showModal(); $('foglio').scrollTop = 0; }
  const chiudi = () => $('foglio').close();

  function apriCompito(p) {
    const c = S.compiti[p];
    if (!c) return foglio('<h2>In arrivo</h2><p>Il lavoro è appena partito: tra poco vedrai qui i dettagli.</p><button class="testo" data-chiudi>Chiudi</button>');
    const md = S.testi[p], risposta = c.risposta && !/^\(/.test(c.risposta) ? c.risposta : D.sezione(md, 'Esito');
    foglio(`<h2>${h(c.titolo)}</h2><p>${agente(c.primo)} · <span class="stato ${ETICHETTE[c.stato] ? ETICHETTE[c.stato][1] : ''}">${ETICHETTE[c.stato] ? ETICHETTE[c.stato][0] : h(c.statoTesto)}</span></p>
      ${c.statoTesto.length > c.stato.length ? `<p class="tenue">${h(c.statoTesto.slice(c.stato.length).replace(/^[\s:(]+|\)$/g, ''))}</p>` : ''}
      ${risposta ? `<h3>Risultato</h3><div class="lungo">${h(D.pulisci(risposta))}</div>` : ''}
      ${c.richiesta ? `<h3>Richiesta</h3><div class="lungo">${h(D.pulisci(c.richiesta))}</div>` : ''}
      <button class="pieno" data-rispondi="${h(c.titolo)}">Parlane in chat</button><button class="testo" data-chiudi>Chiudi</button>`);
  }

  const MODULI = {
    preventivo: { titolo: 'Chiedi un preventivo', campi: [['Cliente (solo il nome)', 'text'], ['Cosa serve', 'textarea', 1], ['Quantità', 'number', 1], ['Misure', 'text'], ['Materiale e colori', 'text'], ['Per quando', 'date']], nota: 'Finché non c\'è una stampa misurata, il preventivo resta una bozza.' },
    ordine: { titolo: 'Registra un ordine', campi: [['Cliente (solo il nome)', 'text', 1], ['Prodotto', 'textarea', 1], ['Quantità', 'number', 1], ['Personalizzazione', 'text'], ['Materiale e colori', 'text'], ['Prezzo concordato (€)', 'text'], ['Da dove arriva', 'text'], ['Consegna', 'date']], nota: 'Telefono e indirizzo non servono qui: tienili tu.' }
  };
  function apriModulo(t) {
    const m = MODULI[t];
    foglio(`<h2>${m.titolo}</h2><form id="modulo" data-tipo="${t}">${m.campi.map((c, i) => `<label for="m${i}">${c[0]}${c[2] ? '' : ' · facoltativo'}</label>` +
      (c[1] === 'textarea' ? `<textarea id="m${i}" rows="3" required></textarea>` : `<input id="m${i}" type="${c[1]}"${c[1] === 'number' ? ' min="1" value="1"' : ''}${c[2] ? ' required' : ''}>`)).join('')}
      <label for="m-file">Foto o file · facoltativo</label><input id="m-file" type="file" multiple>
      <p class="tenue">${m.nota}</p></form><button class="pieno" form="modulo">Invia</button><button class="testo" data-chiudi>Annulla</button>`);
  }
  async function inviaModulo(e) {
    e.preventDefault();
    const t = e.target.dataset.tipo, m = MODULI[t];
    const righe = m.campi.map((c, i) => [c[0].replace(' (solo il nome)', ''), $('m' + i).value.trim()]).filter((r) => r[1]);
    const file = [];
    for (const f of $('m-file').files) file.push(await prepara(f));
    if (file.some((f) => f.size > MAX_MB * 1048576)) { alert('Un file supera i ' + MAX_MB + ' MB.'); return; }
    chiudi();
    invia((t === 'ordine' ? 'Nuovo ordine' : 'Richiesta di preventivo') + '\n' + righe.map((r) => '- ' + r[0] + ': ' + r[1]).join('\n'), t, file);
  }

  // ---------- eventi ----------
  function vai(v) {
    S.vista = v;
    ['chat', 'si', 'lavori'].forEach((x) => { $('v-' + x).hidden = x !== v; });
    document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('attivo', b.dataset.vai === v));
    if (v === 'chat') $('messaggi').scrollTop = $('messaggi').scrollHeight;
    nonLetti();
  }
  function scriviIn(t) { if ($('foglio').open) chiudi(); vai('chat'); $('in-testo').value = t; alta(); $('in-testo').focus(); }
  function alta() { const t = $('in-testo'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }

  function eventi() {
    $('f-nuovo').addEventListener('submit', primoAccesso);
    $('f-pin').addEventListener('submit', conPin);
    $('b-perso').addEventListener('click', esci);
    $('scrivi').addEventListener('submit', (e) => {
      e.preventDefault();
      const t = $('in-testo').value.trim();
      if (!t && !S.file.length) return;
      const f = S.file; S.file = [];
      $('in-testo').value = ''; alta(); disegnaScelti();
      invia(t || 'Guarda questo file.', 'messaggio', f);
    });
    $('in-testo').addEventListener('input', alta);
    $('in-testo').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); $('scrivi').requestSubmit(); } });
    $('in-file').addEventListener('change', (e) => sceltiFile([...e.target.files]));
    $('foglio').addEventListener('submit', inviaModulo);
    $('foglio').addEventListener('click', (e) => { if (e.target === $('foglio')) chiudi(); });
    $('b-piu').addEventListener('click', () => foglio(`<h2>Aggiungi</h2><button class="voce" data-allega>Foto o file<small>Logo, foto, STL, 3MF, PDF fino a ${MAX_MB} MB</small></button>
      <button class="voce" data-modulo="preventivo">Chiedi un preventivo</button><button class="voce" data-modulo="ordine">Registra un ordine</button><button class="testo" data-chiudi>Annulla</button>`));
    $('b-menu').addEventListener('click', () => foglio('<h2>Lapa 3D</h2><button class="voce" data-aggiorna>Aggiorna adesso</button><button class="voce" data-esci>Esci<small>Cancella la chiave da questo telefono</small></button><button class="testo" data-chiudi>Chiudi</button>'));
    document.addEventListener('visibilitychange', () => { if (!document.hidden && S.client) { nonLetti(); giro(); } });
    document.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const d = b.dataset;
      if (d.vai) vai(d.vai);
      else if (d.compito) apriCompito(d.compito);
      else if (d.si) decidi(d.si, d.testo, true, b);
      else if (d.no) decidi(d.no, d.testo, false, b);
      else if (d.scarica) scaricaFile(d.scarica, b);
      else if (d.riprova) { const m = S.sospesi.find((x) => x.id === d.riprova); if (m) spedisci(m); }
      else if (d.frase) invia(d.frase);
      else if (d.rispondi) scriviIn('Su «' + d.rispondi + '»: ');
      else if (d.modulo) apriModulo(d.modulo);
      else if (d.togli) { S.file.splice(+d.togli, 1); disegnaScelti(); }
      else if ('allega' in d) { chiudi(); $('in-file').click(); }
      else if ('chiudi' in d) chiudi();
      else if ('aggiorna' in d) { chiudi(); S.mainAlle = 0; giro(); }
      else if ('esci' in d) esci();
    });
  }

  avvio();
})();
