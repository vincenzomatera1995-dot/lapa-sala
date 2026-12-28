/* Sala di controllo Lapa 3D - interfaccia.
   Legge il repository (fonte unica), mostra, raccoglie approvazioni e ordini.
   Nessun segreto nel codice; nessuna AI; nessun servizio a consumo. */
(function () {
  'use strict';
  const D = window.LapaDati, G = window.LapaGitHub;
  const $ = (id) => document.getElementById(id);
  const h = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CACHE_LS = 'lapa-sala-cache', VISTI_LS = 'lapa-sala-visti';
  const OGNI_MS = 60000;

  const FILE_FISSI = ['decisioni.md', 'errori.md', 'pagine/piano-lapa-3d.md', 'coda_stampa/coda.md',
    'amministrazione/ordini.md', 'amministrazione/vendite.md', 'amministrazione/costi.md',
    'amministrazione/magazzino-filamenti.md', 'inventario/inventario_pc.csv'];

  const S = {
    client: null, locale: false, albero: [], perPercorso: {}, testi: {}, firma: '',
    compiti: [], serve: [], progetti: [], commit: [], vista: 'serve',
    dest: 'franco', tipo: D.TIPI[0], filtro: 'verde', cerca: '', mostra: 40, primoGiro: true, timer: null
  };

  // ---------- avvio e accesso ----------
  async function avvio() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    collegaEventi();
    S.locale = await rilevaLocale();
    if (S.locale) {
      S.client = new G.Client(location.pathname.replace(/[^/]*$/, '') + 'api', null);
      entra();
      return;
    }
    mostra('accesso');
    if (G.Cassaforte.presente()) { $('accesso-pin').classList.remove('nascosto'); $('in-pin').focus(); }
    else $('accesso-nuovo').classList.remove('nascosto');
  }

  async function rilevaLocale() {
    if (!/^(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname)) return false;
    try {
      const r = await fetch('api/prova-locale', { cache: 'no-store' });
      return r.ok && (await r.json()).locale === true;
    } catch (e) { return false; }
  }

  function mostra(cosa) {
    $('accesso').classList.toggle('nascosto', cosa !== 'accesso');
    $('sala').classList.toggle('nascosto', cosa !== 'sala');
    $('barra-sotto').classList.toggle('nascosto', cosa !== 'sala');
  }

  async function salvaChiave() {
    const t = $('in-token').value.trim(), p1 = $('in-pin1').value, p2 = $('in-pin2').value;
    const err = $('accesso-errore');
    if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(t)) { err.textContent = 'La chiave non sembra una chiave GitHub.'; return; }
    if (!/^\d{6,}$/.test(p1)) { err.textContent = 'Il PIN deve avere almeno 6 cifre.'; return; }
    if (p1 !== p2) { err.textContent = 'I due PIN non coincidono.'; return; }
    err.textContent = 'Controllo la chiave...';
    const c = new G.Client('https://api.github.com', t);
    try { await c.albero(); } catch (e) { err.textContent = e.message; return; }
    await G.Cassaforte.salva(t, p1);
    $('in-token').value = $('in-pin1').value = $('in-pin2').value = '';
    err.textContent = '';
    S.client = c;
    entra();
  }

  async function apriPin() {
    const err = $('accesso-errore');
    try {
      const t = await G.Cassaforte.apri($('in-pin').value);
      $('in-pin').value = '';
      err.textContent = '';
      S.client = new G.Client('https://api.github.com', t);
      entra();
    } catch (e) { err.textContent = e.message; }
  }

  function esci() {
    if (!confirm('Uscire e cancellare la chiave da questo telefono?')) return;
    G.Cassaforte.cancella();
    localStorage.removeItem(CACHE_LS);
    localStorage.removeItem(VISTI_LS);
    location.reload();
  }

  function entra() {
    mostra('sala');
    $('stato-sync').textContent = S.locale ? 'PROVA LOCALE · copia temporanea, niente su GitHub' : 'sala di controllo · collegata';
    disegnaScelte();
    aggiorna();
    clearInterval(S.timer);
    S.timer = setInterval(() => { if (!document.hidden) aggiorna(); }, OGNI_MS);
  }

  // ---------- lettura del repository ----------
  async function aggiorna() {
    const st = $('stato-sync');
    st.classList.remove('male');
    try {
      const albero = await S.client.albero();
      const per = {};
      albero.forEach((f) => { per[f.path] = f; });
      S.albero = albero; S.perPercorso = per;
      const servono = FILE_FISSI.filter((p) => per[p])
        .concat(albero.filter((f) => /^compiti\/[^/]+\.md$/.test(f.path)).map((f) => f.path));
      const firma = servono.map((p) => per[p].sha).join(',');
      const [commit] = await Promise.all([S.client.commit().catch(() => S.commit), caricaTesti(servono)]);
      S.commit = commit;
      const cambiato = firma !== S.firma;
      if (cambiato) { S.firma = firma; calcola(); }
      disegnaSquadra();
      // si ridisegna solo se i dati sono cambiati: non si perde cio' che Vincenzo sta scrivendo
      if (cambiato) disegna();
      avvisi();
      S.primoGiro = false;
      const ora = new Date();
      st.textContent = (S.locale ? 'PROVA LOCALE · ' : 'collegata · ') + 'aggiornata alle ' + ora.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      st.textContent = 'non collegata: ' + e.message;
      st.classList.add('male');
      if (e.codice === 401) clearInterval(S.timer);
    }
  }

  async function caricaTesti(percorsi) {
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(CACHE_LS) || '{}'); } catch (e) { cache = {}; }
    const nuova = {};
    const coda = percorsi.slice();
    async function lavoratore() {
      while (coda.length) {
        const p = coda.shift();
        const sha = S.perPercorso[p].sha;
        let t = cache[sha];
        if (t == null) t = await S.client.blob(sha);
        nuova[sha] = t;
        S.testi[p] = t;
      }
    }
    await Promise.all([lavoratore(), lavoratore(), lavoratore(), lavoratore()]);
    try { localStorage.setItem(CACHE_LS, JSON.stringify(nuova)); } catch (e) { /* spazio pieno: si riscarica */ }
  }

  function calcola() {
    const t = S.testi;
    S.compiti = Object.keys(t).filter((p) => /^compiti\//.test(p)).map((p) => D.parseCompito(p, t[p]));
    S.serve = D.serveTe({ compiti: S.compiti, decisioniMd: t['decisioni.md'], codaMd: t['coda_stampa/coda.md'], ordiniMd: t['amministrazione/ordini.md'] });
    S.progetti = t['inventario/inventario_pc.csv'] ? D.progetti(t['inventario/inventario_pc.csv']) : [];
  }

  // ---------- avvisi: solo eventi importanti ----------
  function chiaviImportanti() {
    const k = S.serve.map((x) => x.tipo + ':' + x.id);
    S.compiti.filter((c) => c.daSala).forEach((c) => k.push('ordine:' + c.percorso + ':' + D.statoOrdine(c.stato)));
    S.compiti.filter((c) => /errore grave/i.test(c.statoTesto)).forEach((c) => k.push('grave:' + c.percorso));
    return k;
  }

  function avvisi() {
    const ora = chiaviImportanti();
    let visti = null;
    try { visti = JSON.parse(localStorage.getItem(VISTI_LS) || 'null'); } catch (e) { visti = null; }
    localStorage.setItem(VISTI_LS, JSON.stringify(ora));
    const n = S.serve.filter((x) => x.tipo !== 'attesa').length;
    $('conta-serve').textContent = n ? String(n) : '';
    if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
    if (!visti) return; // primo avvio: niente rumore
    const vecchi = new Set(visti);
    const nuovi = ora.filter((k) => !vecchi.has(k) && !/^ordine:.*:in attesa$/.test(k));
    if (!nuovi.length || !('Notification' in window) || Notification.permission !== 'granted') return;
    const testo = nuovi.length === 1 ? descriviChiave(nuovi[0]) : nuovi.length + ' novità che ti riguardano';
    const opz = { body: testo, icon: 'icona-192.png', badge: 'icona-192.png', tag: 'lapa-sala' };
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready.then((reg) => reg.showNotification('Lapa 3D', opz)).catch(() => {});
    } else {
      try { new Notification('Lapa 3D', opz); } catch (e) { /* telefono senza avvisi da pagina */ }
    }
  }

  function descriviChiave(k) {
    const id = k.slice(k.indexOf(':') + 1);
    const x = S.serve.find((s) => s.id === id);
    if (x) return x.stato + ': ' + x.testo;
    if (k.startsWith('ordine:')) return 'Il tuo ordine è ' + k.split(':').pop();
    return 'Novità in sala di controllo';
  }

  // ---------- disegno ----------
  function disegna() {
    disegnaServe(); disegnaOrdini(); disegnaCompiti(); disegnaProgetti(); disegnaSoldi(); disegnaErrori(); disegnaPiano();
  }

  function vai(v) {
    S.vista = v;
    document.querySelectorAll('.barra-sotto button').forEach((b) => b.classList.toggle('attiva', b.dataset.vai === v));
    document.querySelectorAll('.vista').forEach((s) => s.classList.toggle('nascosto', s.id !== 'v-' + v));
    window.scrollTo(0, 0);
  }

  function disegnaSquadra() {
    const ultimo = {};
    S.commit.forEach((c) => {
      const a = D.autoreCommit(c.messaggio);
      if (a && !ultimo[a]) ultimo[a] = new Date(c.data);
    });
    const ora = Date.now();
    $('squadra').innerHTML = D.DESTINATARI.map((d) => {
      const t = ultimo[d.id];
      const min = t ? Math.round((ora - t) / 60000) : null;
      const cl = min != null && min < 60 ? 'on' : (min != null && min < 1440 ? 'oggi' : '');
      const quando = min == null ? 'nessun lavoro recente' : (min < 60 ? min + ' min fa' : (min < 1440 ? Math.round(min / 60) + ' h fa' : Math.round(min / 1440) + ' g fa'));
      return `<button class="contatto" data-dest="${d.id}" title="Ultimo lavoro: ${h(quando)}"><div class="avatar">${h(d.breve.slice(0, 2).toUpperCase())}</div><span class="punto ${cl}"></span><div class="chi">${h(d.breve)}</div><div>${h(quando)}</div></button>`;
    }).join('');
  }

  const DA_CHI = { decisione: 'Decisione da approvare', verifica: 'Da verificare', pezzo: 'Pezzo finito', blocco: 'BLOCCO', ordine: 'Nuovo ordine cliente', attesa: 'Serve un tuo dato' };

  // Cruscotto: indicatori toccabili, ognuno porta alla sua sezione.
  function disegnaCruscotto() {
    const c = S.compiti.filter((x) => x.file.charAt(0) !== '_');
    const quanti = (s) => c.filter((x) => x.stato === s).length;
    const ordini = c.filter((x) => x.daSala && (x.stato === 'DA FARE' || x.stato === 'IN CORSO')).length;
    const ven = D.righeVere(S.testi['amministrazione/vendite.md'] || '').righe.length;
    const incasso = D.totaleRiga(S.testi['amministrazione/vendite.md'] || '', 'Incasso') || '0 €';
    const tappe = D.piano(S.testi['pagine/piano-lapa-3d.md'] || '');
    const tappa = tappe.find((t) => t.voci.some((v) => !v.fatto)) || tappe[tappe.length - 1];
    const lezioni = D.errori(S.testi['errori.md'] || '').length;
    const verdi = S.progetti.filter((p) => p.semaforo === 'verde').length;
    const n = S.serve.filter((x) => x.tipo !== 'attesa').length;
    const tile = (vai, v, e, cl, extra) => `<button class="indicatore ${cl || ''}" data-vai="${vai}" ${extra || ''}><span class="v">${h(v)}</span><span class="e">${h(e)}</span></button>`;
    $('cruscotto').innerHTML =
      tile('serve', n, 'servono a te', n ? 'miele' : '') +
      tile('compiti', quanti('BLOCCATO'), 'bloccati', quanti('BLOCCATO') ? 'rosso' : '', 'data-fcomp="BLOCCATO"') +
      tile('compiti', quanti('IN CORSO') + quanti('DA FARE'), 'compiti aperti', '', 'data-fcomp="aperti"') +
      tile('ordine', ordini, 'tuoi ordini in corso') +
      tile('soldi', ven + ' · ' + incasso, 'vendite · incasso') +
      tile('progetti', verdi, 'progetti verdi') +
      (tappa ? tile('piano', tappa.voci.filter((v) => v.fatto).length + '/' + tappa.voci.length, tappa.titolo.replace(/\s+—.*/, '') + ' · entro ' + tappa.entro) : '') +
      tile('errori', lezioni, 'lezioni imparate');
    $('conta-ordini').textContent = ordini ? String(ordini) : '';
    $('conta-blocchi').textContent = quanti('BLOCCATO') ? String(quanti('BLOCCATO')) : '';
  }

  function disegnaServe() {
    disegnaCruscotto();
    const v = $('lista-serve');
    const lista = S.serve;
    if (!lista.length) { v.innerHTML = '<div class="vuoto-msg">Niente in attesa. Tutto sotto controllo.</div>'; return; }
    v.innerHTML = '<h2 class="gruppo-titolo">Serve te <span class="nerd">// ' + lista.length + '</span></h2>' + lista.map((x, i) => {
      const colore = x.tipo === 'blocco' ? 'rosso' : (x.tipo === 'attesa' || x.tipo === 'ordine' ? 'giallo' : '');
      const decidibile = ['decisione', 'verifica', 'pezzo'].indexOf(x.tipo) >= 0;
      let az = '';
      if (decidibile) {
        az = `<textarea placeholder="Nota per la squadra (facoltativa)" data-nota="${i}" rows="2"></textarea>
          <div class="azioni"><button class="tasto" data-approva="${i}">✔ APPROVA</button><button class="tasto no" data-rifiuta="${i}">✖ RIFIUTA</button></div>`;
      } else {
        az = `<div class="azioni"><button class="tasto vuoto" data-rispondi="${i}">RISPONDI</button>${x.percorso ? `<button class="tasto vuoto" data-apri="${h(x.percorso)}">APRI</button>` : ''}</div>`;
      }
      if (decidibile && x.percorso) az += `<button class="tasto-link" data-apri="${h(x.percorso)}">apri il dettaglio</button>`;
      return `<div class="msg ${colore}"><div class="da">${h(DA_CHI[x.tipo] || x.tipo)} · ${h(x.stato)}${x.data ? ' · ' + h(x.data) : ''}</div>
        <div class="testo">${h(x.testo)}</div>${x.perche ? `<div class="perche">${h(x.perche)}</div>` : ''}${az}<p class="nota" data-esito="${i}"></p></div>`;
    }).join('');
  }

  async function decidi(i, approvato) {
    const x = S.serve[i];
    if (!x) return;
    const nota = (document.querySelector(`[data-nota="${i}"]`) || {}).value || '';
    if (!approvato && !nota.trim() && !confirm('Rifiutare senza scrivere il motivo?')) return;
    const esito = document.querySelector(`[data-esito="${i}"]`);
    document.querySelectorAll(`[data-approva="${i}"],[data-rifiuta="${i}"]`).forEach((b) => { b.disabled = true; });
    esito.textContent = 'Registro in decisioni.md...';
    try {
      await S.client.modifica('decisioni.md', (md) => D.aggiungiApprovazione(md, { id: x.id, testo: x.testo, approvato, nota, quando: new Date() }),
        'Sala di controllo: Vincenzo ' + (approvato ? 'approva' : 'rifiuta') + ' - ' + x.testo.slice(0, 70));
      // Per un compito da verificare si avvisa chi lo segue, con un compito nuovo che la sua sentinella vede.
      const dest = x.tipo === 'verifica' && D.DESTINATARI.find((d) => d.nome === x.chi);
      if (dest) {
        const o = D.creaOrdine({
          destinatario: dest.id, tipo: 'ordine di lavoro', quando: new Date(),
          testo: 'Vincenzo ha ' + (approvato ? 'APPROVATO' : 'RIFIUTATO') + ' dalla sala di controllo quanto chiesto nel compito ' + x.percorso + '.\n' +
            (nota.trim() ? 'Nota di Vincenzo: ' + nota.trim() + '\n' : '') +
            'Riprendi quel compito secondo REGOLE.md, aggiorna il suo stato e scrivi qui sotto in Risposta cosa hai fatto.'
        });
        await S.client.scrivi(o.percorso, o.contenuto, 'Sala di controllo: esito verifica per ' + dest.nome);
      }
      esito.textContent = '✔ Registrato. ' + (dest ? 'Avvisato ' + dest.breve + '.' : '');
      S.firma = '';
      setTimeout(aggiorna, 1500);
    } catch (e) {
      esito.textContent = '✖ ' + e.message;
      document.querySelectorAll(`[data-approva="${i}"],[data-rifiuta="${i}"]`).forEach((b) => { b.disabled = false; });
    }
  }

  function rispondi(i) {
    const x = S.serve[i];
    const d = D.DESTINATARI.find((d) => d.nome === x.chi) || D.DESTINATARI[0];
    S.dest = d.id; S.tipo = 'ordine di lavoro';
    disegnaScelte();
    $('in-ordine').value = 'Riguardo a "' + x.testo + '"' + (x.percorso ? ' (' + x.percorso + ')' : '') + ': ';
    vai('ordine');
    $('in-ordine').focus();
  }

  // ---------- ordini ----------
  function disegnaScelte() {
    $('sc-dest').innerHTML = D.DESTINATARI.map((d) => `<button data-sdest="${d.id}" class="${d.id === S.dest ? 'scelto' : ''}">${h(d.breve)}</button>`).join('');
    $('sc-tipo').innerHTML = D.TIPI.map((t) => `<button data-stipo="${h(t)}" class="${t === S.tipo ? 'scelto' : ''}">${h(t)}</button>`).join('');
  }

  async function inviaOrdine() {
    const esito = $('esito-ordine'), b = $('invia-ordine');
    let o;
    try { o = D.creaOrdine({ testo: $('in-ordine').value, destinatario: S.dest, tipo: S.tipo, quando: new Date() }); }
    catch (e) { esito.textContent = '✖ ' + e.message; return; }
    b.disabled = true; esito.textContent = 'Invio...';
    try {
      await S.client.scrivi(o.percorso, o.contenuto, 'Sala di controllo: ordine di Vincenzo per ' + o.destinatario);
      $('in-ordine').value = '';
      esito.textContent = '✔ Ordine inviato a ' + o.destinatario + '. Diventa il compito ' + o.percorso + '.';
      S.firma = '';
      setTimeout(aggiorna, 1500);
    } catch (e) { esito.textContent = '✖ ' + e.message; }
    b.disabled = false;
  }

  function percorsiNelTesto(t) {
    const out = [];
    const re = /[\w.\-]+(?:\/[\w.\-]+)+\.\w{1,5}/g; let m;
    while ((m = re.exec(t || ''))) { const p = m[0]; if (S.perPercorso[p] && out.indexOf(p) < 0) out.push(p); }
    return out;
  }

  function bottoniFile(lista) {
    return lista.length ? '<div class="file-lista">' + lista.map((p) => `<button class="tasto vuoto" data-apri="${h(p)}">${h(p.split('/').pop())}</button>`).join('') + '</div>' : '';
  }

  function disegnaOrdini() {
    const ordini = S.compiti.filter((c) => c.daSala).sort((a, b) => (a.file < b.file ? 1 : -1));
    if (!ordini.length) { $('lista-ordini').innerHTML = '<div class="vuoto-msg">Nessun ordine dalla sala, per ora.</div>'; return; }
    $('lista-ordini').innerHTML = '<h2 class="gruppo-titolo">&gt; i tuoi ordini</h2>' + ordini.slice(0, 30).map((c) => {
      const so = D.statoOrdine(c.stato);
      const cl = { 'in attesa': 'attesa', 'in corso': 'corso', 'fatto': 'fatto', 'bloccato': 'bloccato' }[so];
      const risposta = c.risposta && !/^\(scrive qui chi esegue/.test(c.risposta) ? c.risposta : '';
      return `<div class="msg mio"><div class="da">Tu → ${h(c.assegnato)} · ${h(c.tipo)} · <span class="badge ${cl}">${h(so)}</span></div><div class="testo">${h(c.richiesta.replace(/\\#/g, '#'))}</div></div>` +
        (risposta || c.stato === 'BLOCCATO' ? `<div class="msg ${c.stato === 'BLOCCATO' ? 'rosso' : ''}"><div class="da">${h(c.primo)}</div><div class="testo">${h(risposta || c.motivo)}</div>${bottoniFile(percorsiNelTesto(risposta))}</div>` : '');
    }).join('');
  }

  // ---------- compiti ----------
  function disegnaCompiti() {
    const ordine = ['BLOCCATO', 'DA VERIFICARE', 'IN CORSO', 'DA FARE', 'FATTO', 'SCONOSCIUTO'];
    const tutti = S.compiti.filter((x) => x.file.charAt(0) !== '_');
    const f = S.filtroCompiti || 'aperti';
    const q = (S.cercaCompiti || '').toLowerCase();
    const c = tutti.filter((x) => (f === 'tutti' || (f === 'aperti' ? x.stato !== 'FATTO' : x.stato === f)) &&
      (!q || (x.titolo + ' ' + x.assegnato).toLowerCase().indexOf(q) >= 0));
    const filtri = [['aperti', 'aperti'], ['BLOCCATO', 'bloccati'], ['DA VERIFICARE', 'da verificare'], ['IN CORSO', 'in corso'], ['DA FARE', 'da fare'], ['FATTO', 'fatti'], ['tutti', 'tutti']];
    $('v-compiti').innerHTML = '<h2 class="gruppo-titolo">Compiti <span class="nerd">// compiti/</span></h2><div class="scelte">' +
      filtri.map(([k, e]) => `<button data-fcomp="${h(k)}" class="${k === f ? 'scelto' : ''}">${h(e)} <small>${k === 'tutti' ? tutti.length : (k === 'aperti' ? tutti.filter((x) => x.stato !== 'FATTO').length : tutti.filter((x) => x.stato === k).length)}</small></button>`).join('') +
      `</div><input id="in-cerca-compiti" type="search" placeholder="cerca compito o responsabile" value="${h(S.cercaCompiti || '')}">` +
      (c.length ? '' : '<div class="vuoto-msg">Nessun compito con questo filtro.</div>') +
      ordine.map((s) => {
        const g = c.filter((x) => x.stato === s).sort((a, b) => (a.file < b.file ? 1 : -1));
        if (!g.length) return '';
        return `<h3 class="gruppo-titolo">${h(s)} (${g.length})</h3>` + g.map((x) =>
          `<button class="riga" data-apri="${h(x.percorso)}"><span class="badge ${h(s.replace(' ', '-'))}">${h(s === 'DA VERIFICARE' ? 'VERIF.' : s)}</span><span class="cosa">${h(x.titolo)}<small>${h(x.primo)} · ${h(x.data)}${x.scadenza ? ' · entro ' + h(x.scadenza) : ''} · prove ${x.criteri.fatte}/${x.criteri.tutte}</small></span></button>`).join('');
      }).join('');
  }

  // ---------- progetti ----------
  function cartelleProgetti() {
    const m = {};
    S.albero.forEach((f) => {
      const p = /^progetti\/([^/]+)\/(.+)$/.exec(f.path);
      if (!p) return;
      (m[p[1]] = m[p[1]] || []).push(f.path);
    });
    return Object.keys(m).sort().map((n) => ({ nome: n, file: m[n] }));
  }

  function disegnaProgetti() {
    const conta = { verde: 0, giallo: 0, rosso: 0 };
    S.progetti.forEach((p) => conta[p.semaforo]++);
    const q = S.cerca.toLowerCase();
    const lista = S.progetti.filter((p) => (S.filtro === 'tutti' || p.semaforo === S.filtro) && (!q || (p.nome + ' ' + p.soggetto).toLowerCase().indexOf(q) >= 0));
    const cart = cartelleProgetti();
    $('v-progetti').innerHTML =
      '<h2 class="gruppo-titolo">&gt; progetti nel repository (' + cart.length + ')</h2>' +
      cart.map((c) => {
        const n3d = c.file.filter((f) => /\.(stl|step|stp|3mf|scad)$/i.test(f)).length, nfoto = c.file.filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).length;
        return `<button class="riga" data-progetto="${h(c.nome)}"><span class="badge">${c.file.length}</span><span class="cosa">${h(c.nome)}<small>${n3d} file 3D · ${nfoto} foto</small></span></button>`;
      }).join('') +
      '<h2 class="gruppo-titolo">&gt; inventario e semaforo licenze (' + S.progetti.length + ')</h2>' +
      `<div class="cifre"><button class="cifra" data-filtro="verde"><div class="v">${conta.verde}</div><div class="e">verdi · vendibili</div></button><button class="cifra giallo" data-filtro="giallo"><div class="v">${conta.giallo}</div><div class="e">gialli · da riprogettare</div></button><button class="cifra rosso" data-filtro="rosso"><div class="v">${conta.rosso}</div><div class="e">rossi · non vendibili</div></button></div>` +
      `<div class="cerca"><input id="in-cerca" type="search" placeholder="cerca progetto" value="${h(S.cerca)}"><button class="tasto vuoto" data-filtro="tutti">tutti</button></div>` +
      `<p class="nota">Filtro: ${h(S.filtro)} · ${lista.length} progetti</p>` +
      lista.slice(0, S.mostra).map((p) => `<button class="riga" data-inv="${h(p.nome)}"><span class="badge ${p.semaforo}">${p.semaforo.toUpperCase()}</span><span class="cosa">${h(p.nome)}<small>${h(p.grammi || '?')} g · ${h(p.ore || '?')} h · ${h(p.filamento)} · ${h(p.dati)}</small></span></button>`).join('') +
      (lista.length > S.mostra ? '<button class="tasto grande vuoto" id="altri">MOSTRA ALTRI</button>' : '');
  }

  function apriProgetto(nome) {
    const c = cartelleProgetti().find((x) => x.nome === nome);
    if (!c) return;
    const testo = c.file.find((f) => /risultati\.md$/i.test(f)) || c.file.find((f) => /readme\.md$/i.test(f));
    const foto = c.file.filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).slice(0, 6);
    foglio(nome, foto.map((f) => `<img class="anteprima" data-img="${h(f)}" alt="${h(f.split('/').pop())}">`).join('') +
      (testo ? `<pre class="md" data-testo="${h(testo)}">carico ${h(testo)}...</pre>` : '') +
      '<h3>File</h3>' + bottoniFile(c.file));
  }

  function apriInventario(nome) {
    const p = S.progetti.find((x) => x.nome === nome);
    if (!p) return;
    const img = 'inventario/anteprime/' + p.nome.replace(/[\\/:*?"<>|]/g, '') + '.jpg';
    const conImg = S.perPercorso[img] ? `<img class="anteprima" data-img="${h(img)}" alt="anteprima">` : '<p class="nota">Nessuna anteprima nel repository.</p>';
    const sem = { verde: 'VERDE: design nostro, vendibile', giallo: 'GIALLO: da riprogettare da zero o verificare la licenza', rosso: 'ROSSO: non vendibile (personaggi, persone reali, marchi o opere altrui)' }[p.semaforo];
    foglio(p.nome, conImg + `<p><span class="badge ${p.semaforo}">${h(sem)}</span></p>
      <pre class="md">${h(['Soggetto: ' + p.soggetto, 'Licenza: ' + p.licenza, 'Autore: ' + p.autore, 'Rischio: ' + p.rischio, 'Dimensioni: ' + p.dimensioni + ' mm', 'Filamento: ' + p.filamento, 'Grammi: ' + p.grammi + ' · Tempo: ' + p.ore + ' h (' + p.dati + ')'].join('\n'))}</pre>`);
  }

  // ---------- soldi ----------
  function disegnaSoldi() {
    const t = S.testi;
    const ord = D.righeVere(t['amministrazione/ordini.md'] || ''), ven = D.righeVere(t['amministrazione/vendite.md'] || ''), cos = D.righeVere(t['amministrazione/costi.md'] || '');
    const mag = D.magazzino(t['amministrazione/magazzino-filamenti.md'] || '');
    const vend = t['amministrazione/vendite.md'] || '';
    const cifra = (v, e, cl) => `<div class="cifra ${cl || ''}"><div class="v">${h(v)}</div><div class="e">${h(e)}</div></div>`;
    $('v-soldi').innerHTML = '<h2 class="gruppo-titolo">&gt; vendite e soldi</h2><div class="cifre">' +
      cifra(ord.righe.length, 'ordini registrati') + cifra(ven.righe.length, 'vendite concluse') +
      cifra(D.totaleRiga(vend, 'Incasso') || '0 €', 'incasso') + cifra(D.totaleRiga(vend, 'Margine') || '0 €', 'margine') +
      cifra(D.totaleRiga(t['amministrazione/costi.md'] || '', 'Totale costi') || '0 €', 'costi registrati') + '</div>' +
      '<p class="nota">Prezzi solo da preventivi approvati. Fonte: amministrazione/.</p>' +
      tabellaSemplice('Ordini', ord) + tabellaSemplice('Vendite', ven) + tabellaSemplice('Costi e abbonamenti', cos) +
      '<h3>Magazzino filamenti (soglia 200 g)</h3>' + mag.map((b) =>
        `<div class="riga"><span class="badge ${b.grammi == null ? 'giallo' : (b.sotto ? 'rosso' : 'verde')}">${b.grammi == null ? 'DA PESARE' : b.grammi + ' g'}</span><span class="cosa">${h(b.materiale)} ${h(b.colore)}<small>${h(b.note)}</small></span></div>`).join('') +
      '<div class="azioni"><button class="tasto vuoto" data-apri="amministrazione/riepilogo.md">RIEPILOGO AMMINISTRAZIONE</button></div>';
  }

  function tabellaSemplice(titolo, tab) {
    if (!tab.righe.length) return `<h3>${h(titolo)}</h3><p class="nota">nessuna riga ancora</p>`;
    return `<h3>${h(titolo)} (${tab.righe.length})</h3>` + tab.righe.slice(-15).reverse().map((r) =>
      `<div class="riga"><span class="cosa">${h(D.pulisci(r.slice(1, 4).join(' · ')))}<small>${h(D.pulisci(r[0]))} · ${h(D.pulisci(r[r.length - 1]))}</small></span></div>`).join('');
  }

  // ---------- errori e piano ----------
  function disegnaErrori() {
    const e = D.errori(S.testi['errori.md'] || '');
    $('v-errori').innerHTML = '<h2 class="gruppo-titolo">&gt; errori e lezioni · nessuna colpa, solo lezioni</h2>' + e.slice(0, 20).map((x) =>
      `<div class="msg giallo"><div class="da">${h(x.data)} · ${h(x.agente)}</div><div class="testo">${h(x.titolo)}</div><div class="perche">Regola: ${h(x.regola)}</div></div>`).join('');
  }

  function disegnaPiano() {
    const p = D.piano(S.testi['pagine/piano-lapa-3d.md'] || '');
    $('v-piano').innerHTML = '<h2 class="gruppo-titolo">&gt; piano in 4 tappe · controllo di Franco il lunedì</h2>' + p.map((t) => {
      const fatte = t.voci.filter((v) => v.fatto).length, perc = t.voci.length ? Math.round(fatte * 100 / t.voci.length) : 0;
      return `<div class="pannello"><h3>${h(t.titolo)}</h3><div class="nota">entro ${h(t.entro)} · ${fatte}/${t.voci.length}</div><div class="barra"><i data-perc="${perc}"></i></div>` +
        t.voci.map((v) => `<div class="voce ${v.fatto ? 'fatta' : ''}">${v.fatto ? '[x]' : '[ ]'} ${h(v.testo)}</div>`).join('') + '</div>';
    }).join('');
    document.querySelectorAll('.barra > i').forEach((i) => { i.style.width = i.dataset.perc + '%'; });
  }

  // ---------- dettaglio e file ----------
  function foglio(titolo, html) {
    $('dettaglio-titolo').textContent = titolo;
    $('dettaglio-corpo').innerHTML = html;
    $('dettaglio').classList.remove('nascosto');
    document.querySelectorAll('#dettaglio-corpo [data-img]').forEach(async (img) => {
      try { img.src = URL.createObjectURL(await S.client.grezzo(img.dataset.img)); } catch (e) { img.alt = 'anteprima non caricata'; }
    });
    document.querySelectorAll('#dettaglio-corpo [data-testo]').forEach(async (pre) => {
      try { pre.textContent = await (await S.client.grezzo(pre.dataset.testo)).text(); } catch (e) { pre.textContent = e.message; }
    });
  }

  async function apri(percorso) {
    if (/\.(md|txt|csv)$/i.test(percorso)) {
      if (S.testi[percorso] != null) { foglio(percorso, `<pre class="md">${h(S.testi[percorso])}</pre>` + bottoniFile(percorsiNelTesto(S.testi[percorso]))); return; }
      foglio(percorso, `<pre class="md" data-testo="${h(percorso)}">carico...</pre>`);
      return;
    }
    if (/\.(jpe?g|png|webp|gif)$/i.test(percorso)) { foglio(percorso, `<img class="anteprima" data-img="${h(percorso)}" alt="">`); return; }
    try {
      const blob = await S.client.grezzo(percorso);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = percorso.split('/').pop();
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    } catch (e) { alert(e.message); }
  }

  // ---------- eventi ----------
  function collegaEventi() {
    $('salva-chiave').addEventListener('click', salvaChiave);
    $('apri-pin').addEventListener('click', apriPin);
    $('in-pin').addEventListener('keydown', (e) => { if (e.key === 'Enter') apriPin(); });
    $('dimentica').addEventListener('click', esci);
    $('esci').addEventListener('click', esci);
    $('aggiorna').addEventListener('click', () => { if (S.client) { S.firma = ''; aggiorna(); } });
    $('invia-ordine').addEventListener('click', inviaOrdine);
    $('chiudi-dettaglio').addEventListener('click', () => { $('dettaglio').classList.add('nascosto'); $('dettaglio-corpo').innerHTML = ''; });
    $('notifiche').addEventListener('click', async () => {
      if (!('Notification' in window)) { alert('Questo telefono non permette gli avvisi da questa pagina. Installa la sala sulla schermata Home e riprova.'); return; }
      const r = await Notification.requestPermission();
      $('notifiche').textContent = r === 'granted' ? 'Avvisi attivi' : 'Avvisi spenti';
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && S.client) aggiorna(); });
    document.body.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const d = b.dataset;
      if (d.fcomp) { S.filtroCompiti = d.fcomp; disegnaCompiti(); }
      if (d.vai) vai(d.vai);
      else if (d.approva != null) decidi(+d.approva, true);
      else if (d.rifiuta != null) decidi(+d.rifiuta, false);
      else if (d.rispondi != null) rispondi(+d.rispondi);
      else if (d.apri) apri(d.apri);
      else if (d.sdest) { S.dest = d.sdest; disegnaScelte(); }
      else if (d.stipo) { S.tipo = d.stipo; disegnaScelte(); }
      else if (d.dest) { S.dest = d.dest; disegnaScelte(); vai('ordine'); }
      else if (d.filtro) { S.filtro = d.filtro; S.mostra = 40; disegnaProgetti(); }
      else if (d.progetto) apriProgetto(d.progetto);
      else if (d.inv) apriInventario(d.inv);
      else if (b.id === 'altri') { S.mostra += 40; disegnaProgetti(); }
    });
    document.body.addEventListener('input', (e) => {
      if (e.target.id === 'in-cerca-compiti') {
        S.cercaCompiti = e.target.value;
        clearTimeout(S.tCercaC);
        S.tCercaC = setTimeout(() => { disegnaCompiti(); const i = $('in-cerca-compiti'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300);
      }
      if (e.target.id === 'in-cerca') {
        S.cerca = e.target.value; S.mostra = 40;
        clearTimeout(S.tCerca);
        S.tCerca = setTimeout(() => { disegnaProgetti(); const i = $('in-cerca'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300);
      }
    });
  }

  avvio();
})();
