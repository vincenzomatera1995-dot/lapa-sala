/* Sala di controllo Lapa 3D - lettura dei file del repository.
   Solo funzioni pure: nessuna rete, nessun segreto. Usato dal browser
   (window.LapaDati) e dai test con Node (module.exports). */
(function (root) {
  'use strict';

  var STATI = ['DA FARE', 'IN CORSO', 'DA VERIFICARE', 'FATTO', 'BLOCCATO'];

  // Destinatari della sezione "Dai un ordine": nome breve -> nome usato
  // in "Assegnato a" (lo leggono le sentinelle).
  var DESTINATARI = [
    { id: 'franco', breve: 'Franco', nome: 'Franco' },
    { id: 'amministrazione', breve: 'Amministrazione', nome: 'Claude Amministrazione' },
    { id: 'preventivi', breve: 'Preventivi', nome: 'Preventivi Stampa' },
    { id: 'produzione', breve: 'Produzione', nome: 'Claude Produzione' },
    { id: 'officina', breve: 'Officina', nome: 'Claude Officina' },
    { id: 'gemini', breve: 'Gemini', nome: 'Gemini' },
    { id: 'notebooklm', breve: 'NotebookLM', nome: 'NotebookLM' }
  ];

  var TIPI = ['ordine di lavoro', 'file dal computer', 'prodotto o progetto', 'ricerca', 'altro'];

  function pulisci(s) {
    return String(s == null ? '' : s).replace(/\*\*/g, '').replace(/`/g, '').trim();
  }

  // Legge un campo "- **Nome:** valore" (anche su piu' righe indentate).
  function campo(md, nome) {
    var re = new RegExp('^[ \\t]*[-*]?[ \\t]*(?:\\*\\*)?' + nome + '(?:\\*\\*)?[ \\t]*:[ \\t]*(?:\\*\\*)?[ \\t]*(.*)$', 'im');
    var m = re.exec(md);
    if (!m) return '';
    var righe = md.slice(m.index).split(/\r?\n/);
    var val = m[1];
    for (var i = 1; i < righe.length; i++) {
      if (/^\s{2,}\S/.test(righe[i]) && !/^\s*[-*]\s/.test(righe[i])) val += ' ' + righe[i].trim();
      else break;
    }
    return pulisci(val);
  }

  function statoNormale(testo) {
    var t = pulisci(testo).toUpperCase();
    for (var i = 0; i < STATI.length; i++) {
      if (t.indexOf(STATI[i]) === 0) return STATI[i];
    }
    for (i = 0; i < STATI.length; i++) {
      if (t.indexOf(STATI[i]) >= 0) return STATI[i];
    }
    return 'SCONOSCIUTO';
  }

  // Sezione "## Titolo" fino alla prossima "## ".
  function sezione(md, titolo) {
    var righe = md.split(/\r?\n/);
    var dentro = false, out = [];
    var re = new RegExp('^##\\s+' + titolo, 'i');
    for (var i = 0; i < righe.length; i++) {
      if (/^##\s/.test(righe[i])) {
        if (dentro) break;
        if (re.test(righe[i])) { dentro = true; continue; }
      }
      if (dentro) out.push(righe[i]);
    }
    return out.join('\n').trim();
  }

  function contaCaselle(md) {
    var fatte = (md.match(/^\s*[-*]\s*\[[xX]\]/gm) || []).length;
    var tutte = (md.match(/^\s*[-*]\s*\[[ xX]\]/gm) || []).length;
    return { fatte: fatte, tutte: tutte };
  }

  function parseCompito(percorso, md) {
    var titolo = (md.match(/^#\s+(.+)$/m) || [, percorso])[1];
    titolo = pulisci(titolo).replace(/^Compito:\s*/i, '');
    var statoTesto = campo(md, 'Stato');
    var assegnato = campo(md, 'Assegnato a');
    var nomeFile = percorso.split('/').pop();
    var data = (nomeFile.match(/^(\d{4}-\d{2}-\d{2})/) || [, ''])[1];
    var c = contaCaselle(sezione(md, 'Criteri di prova') || md);
    return {
      percorso: percorso,
      file: nomeFile,
      titolo: titolo,
      codice: campo(md, 'Codice') || nomeFile.replace(/\.md$/, ''),
      assegnato: assegnato,
      primo: assegnato.split(/[,(]| con | via /)[0].trim(),
      stato: statoNormale(statoTesto),
      statoTesto: statoTesto,
      motivo: statoNormale(statoTesto) === 'BLOCCATO' ? statoTesto.replace(/^BLOCCATO\s*:?\s*/i, '') : '',
      data: data,
      scadenza: campo(md, 'Scadenza'),
      scrittoDa: campo(md, 'Scritto da'),
      tipo: campo(md, 'Tipo'),
      daSala: /^\s*[-*]?\s*\*\*Origine:\*\*\s*sala di controllo/im.test(md),
      richiesta: sezione(md, 'Richiesta'),
      risposta: sezione(md, 'Risposta'),
      criteri: c
    };
  }

  // Stato di un ordine dato dalla sala, in parole semplici.
  function statoOrdine(stato) {
    switch (stato) {
      case 'DA FARE': return 'in attesa';
      case 'IN CORSO': return 'in corso';
      case 'DA VERIFICARE': return 'fatto';
      case 'FATTO': return 'fatto';
      case 'BLOCCATO': return 'bloccato';
      default: return 'in attesa';
    }
  }

  // Tabelle markdown: [{titolo, intestazioni, righe:[[celle]], riga0}]
  function tabelle(md) {
    var righe = md.split(/\r?\n/), out = [], titolo = '';
    for (var i = 0; i < righe.length; i++) {
      var r = righe[i];
      if (/^#+\s/.test(r)) titolo = pulisci(r.replace(/^#+\s*/, ''));
      if (/^\s*\|/.test(r) && i + 1 < righe.length && /^\s*\|[\s:|-]+\|\s*$/.test(righe[i + 1])) {
        var t = { titolo: titolo, intestazioni: celle(r), righe: [], riga0: i };
        i += 2;
        while (i < righe.length && /^\s*\|/.test(righe[i])) { t.righe.push(celle(righe[i])); i++; }
        i--;
        out.push(t);
      }
    }
    return out;
  }

  function celle(riga) {
    var s = riga.trim().replace(/^\|/, '').replace(/\|$/, '');
    return s.split('|').map(function (x) { return x.trim(); });
  }

  function rigaVuota(r) {
    return r.every(function (c) { return !pulisci(c) || /^[—-]$/.test(pulisci(c)) || /^\(nessun/i.test(pulisci(c)); });
  }

  // Decisioni che aspettano Vincenzo: colonna "Approvato" diversa da "si".
  function decisioniInAttesa(md) {
    var out = [];
    var tab = tabelle(md);
    var gia = approvateDallaSala(md);
    tab.forEach(function (t) {
      var iApp = indice(t.intestazioni, /approvat/i);
      var iDec = indice(t.intestazioni, /decisione/i);
      if (iApp < 0 || iDec < 0) return;
      t.righe.forEach(function (r) {
        var app = pulisci(r[iApp]).toLowerCase();
        if (/^s[iì](?![a-z])/.test(app)) return;
        if (!/attesa|confermare|proposto|consigliato/.test(app)) return;
        var id = idDecisione(r[0], r[iDec]);
        if (gia[id]) return;
        out.push({
          id: id,
          tipo: 'decisione',
          data: pulisci(r[0]),
          testo: pulisci(r[iDec]),
          perche: pulisci(r[indice(t.intestazioni, /perch/i)] || ''),
          stato: pulisci(r[iApp])
        });
      });
    });
    // Tabella "In attesa": cose che servono a Vincenzo (solo informazione).
    tab.forEach(function (t) {
      if (!/in attesa/i.test(t.titolo)) return;
      var iDa = indice(t.intestazioni, /da chi/i);
      t.righe.forEach(function (r) {
        if (rigaVuota(r)) return;
        if (iDa >= 0 && !/^\W*vincenzo/i.test(r[iDa])) return;
        out.push({ id: idDecisione('attesa', r[0]), tipo: 'attesa', testo: pulisci(r[0]), perche: 'Blocca: ' + pulisci(r[2] || ''), stato: 'serve un dato di Vincenzo' });
      });
    });
    return out;
  }

  function indice(intest, re) {
    for (var i = 0; i < intest.length; i++) if (re.test(intest[i])) return i;
    return -1;
  }

  // Identificativo stabile di una decisione: data + prime parole.
  function idDecisione(data, testo) {
    var t = pulisci(data) + ' ' + pulisci(testo);
    var h = 0;
    for (var i = 0; i < t.length; i++) { h = ((h << 5) - h + t.charCodeAt(i)) | 0; }
    return 'D' + (h >>> 0).toString(36);
  }

  var TITOLO_SALA = '## Approvazioni dalla sala di controllo';

  // Decisioni gia' approvate o rifiutate dalla sala (per non riproporle).
  function approvateDallaSala(md) {
    var out = {};
    var s = sezione(md, 'Approvazioni dalla sala di controllo');
    var re = /\[(D[0-9a-z]+)\]/g, m;
    while ((m = re.exec(s))) out[m[1]] = true;
    return out;
  }

  function dataIt(d) {
    function due(n) { return (n < 10 ? '0' : '') + n; }
    return due(d.getDate()) + '/' + due(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + due(d.getHours()) + ':' + due(d.getMinutes());
  }

  function cellaSicura(s) {
    return String(s || '').replace(/\r?\n/g, ' ').replace(/\|/g, '/').trim();
  }

  // Aggiunge in fondo a decisioni.md la voce datata. Non tocca le righe esistenti.
  function aggiungiApprovazione(md, voce) {
    var testo = md.replace(/\s*$/, '');
    if (testo.indexOf(TITOLO_SALA) < 0) {
      testo += '\n\n' + TITOLO_SALA + '\n' +
        'Voci scritte dalla sala di controllo quando Vincenzo tocca Approva o Rifiuta. ' +
        'Claude Amministrazione riporta poi l\'esito nella tabella sopra.\n\n' +
        '| Data e ora | Decisione | Esito di Vincenzo | Nota |\n|---|---|---|---|';
    }
    var esito = voce.approvato ? 'sì, approvato dalla sala' : 'no, rifiutato dalla sala';
    testo += '\n| ' + dataIt(voce.quando) + ' | ' + cellaSicura(voce.testo) + ' [' + voce.id + '] | ' + esito + ' | ' + cellaSicura(voce.nota || '—') + ' |';
    return testo + '\n';
  }

  function slug(s) {
    var t = String(s).toLowerCase()
      .replace(/[àáâä]/g, 'a').replace(/[èéêë]/g, 'e').replace(/[ìíîï]/g, 'i')
      .replace(/[òóôö]/g, 'o').replace(/[ùúûü]/g, 'u')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return t.split('-').slice(0, 5).join('-') || 'ordine';
  }

  // Un ordine di Vincenzo diventa un compito in compiti/ nel formato
  // che le sentinelle riconoscono (Assegnato a + Stato: DA FARE).
  function creaOrdine(o) {
    var d = o.quando || new Date();
    function due(n) { return (n < 10 ? '0' : '') + n; }
    var giorno = d.getFullYear() + '-' + due(d.getMonth() + 1) + '-' + due(d.getDate());
    var ora = due(d.getHours()) + due(d.getMinutes()) + due(d.getSeconds());
    var dest = DESTINATARI.filter(function (x) { return x.id === o.destinatario; })[0];
    if (!dest) throw new Error('Destinatario sconosciuto');
    var tipo = TIPI.indexOf(o.tipo) >= 0 ? o.tipo : 'altro';
    var testo = String(o.testo || '').replace(/\r\n/g, '\n').trim();
    if (testo.length < 3) throw new Error('Scrivi cosa ti serve');
    var prime = testo.split(/\s+/).slice(0, 8).join(' ');
    var codice = giorno + '_ordine-' + ora + '-' + slug(prime);
    var percorso = 'compiti/' + codice + '.md';
    var md = [
      '# Compito: ordine di Vincenzo - ' + prime.replace(/[#\r\n]/g, ' '),
      '',
      '- **Codice:** ' + codice,
      '- **Scritto da:** Vincenzo, dalla sala di controllo · **Data:** ' + giorno,
      '- **Assegnato a:** ' + dest.nome,
      '- **Stato:** DA FARE',
      '- **Tipo:** ' + tipo,
      '- **Origine:** sala di controllo',
      '- **Limite tentativi:** 3',
      '',
      '## Richiesta',
      testo.split('\n').map(function (r) { return r.replace(/^#/, '\\#'); }).join('\n'),
      '',
      '## Regole',
      'Valgono REGOLE.md, CLAUDE.md ed errori.md. Niente pubblicazioni, vendite, spese',
      'o contatti con clienti senza approvazione di Vincenzo in decisioni.md.',
      'Se serve lavoro fisico o un\'approvazione: stato DA VERIFICARE con cosa serve.',
      '',
      '## Criteri di prova',
      '- [ ] Richiesta eseguita, oppure motivo del blocco scritto sotto',
      '- [ ] Risposta e percorsi dei file scritti nella sezione Risposta',
      '- [ ] Stato aggiornato, commit e push',
      '',
      '## Risposta',
      '(scrive qui chi esegue: risultato in parole semplici e percorsi dei file nel repository;',
      'la sala di controllo mostra questa sezione a Vincenzo)',
      ''
    ].join('\n');
    return { percorso: percorso, codice: codice, contenuto: md, destinatario: dest.nome };
  }

  // Coda di stampa: righe con codice e stato.
  function coda(md) {
    var t = tabelle(md || '')[0];
    if (!t) return [];
    var iCod = indice(t.intestazioni, /codice/i), iProd = indice(t.intestazioni, /prodotto/i), iSt = indice(t.intestazioni, /stato/i);
    return t.righe.filter(function (r) { return !rigaVuota(r); }).map(function (r) {
      return { codice: pulisci(r[iCod]), prodotto: pulisci(r[iProd]), stato: pulisci(r[iSt]) };
    });
  }

  // "Serve te": solo cio' che richiede Vincenzo.
  // f = { compiti, decisioniMd, codaMd, ordiniMd }
  function serveTe(f) {
    var decMd = f.decisioniMd || '';
    var gia = approvateDallaSala(decMd);
    var out = decisioniInAttesa(decMd);
    function nuovo(x) { if (!gia[x.id]) out.push(x); }
    (f.compiti || []).forEach(function (c) {
      if (c.file.charAt(0) === '_') return;
      if (c.stato === 'BLOCCATO') {
        out.push({ id: c.percorso, tipo: 'blocco', testo: c.titolo, perche: c.motivo || c.statoTesto, stato: 'bloccato · ' + c.primo, percorso: c.percorso, chi: c.primo });
      } else if (c.stato === 'DA VERIFICARE') {
        nuovo({ id: idDecisione(c.percorso, c.statoTesto), tipo: 'verifica', testo: 'Compito ' + c.codice + ': ' + c.titolo,
          perche: c.statoTesto.replace(/^DA VERIFICARE\s*/i, '').replace(/^[(:\s]+|\)$/g, '') || 'da controllare',
          stato: 'da verificare · ' + c.primo, percorso: c.percorso, chi: c.primo });
      }
    });
    coda(f.codaMd).forEach(function (p) {
      var s = p.stato.toUpperCase();
      if (/^STAMPATO/.test(s) && !/SUPERATO/.test(s)) {
        nuovo({ id: idDecisione('pezzo ' + p.codice, p.stato), tipo: 'pezzo', testo: 'Pezzo pronto ' + p.codice + ': ' + p.prodotto, perche: p.stato, stato: 'pezzo finito · coda di stampa', percorso: 'coda_stampa/coda.md' });
      } else if (/^ERRORE/.test(s)) {
        out.push({ id: 'err-' + p.codice, tipo: 'blocco', testo: 'Errore di stampa ' + p.codice + ': ' + p.prodotto, perche: p.stato, stato: 'errore · coda di stampa', percorso: 'coda_stampa/coda.md', chi: 'Claude Produzione' });
      }
    });
    var ord = righeVere(f.ordiniMd || '');
    var iSt = indice(ord.intestazioni, /stato/i), iCod = indice(ord.intestazioni, /codice/i), iProd = indice(ord.intestazioni, /prodotto/i);
    ord.righe.forEach(function (r) {
      var st = pulisci(r[iSt]).toLowerCase();
      if (/spedit|consegnat|chius|annullat|reso/.test(st)) return;
      out.push({ id: 'ord-' + pulisci(r[iCod]), tipo: 'ordine', testo: 'Ordine ' + pulisci(r[iCod]) + ': ' + pulisci(r[iProd]), perche: 'Stato: ' + (pulisci(r[iSt]) || 'nuovo'), stato: 'ordine cliente', percorso: 'amministrazione/ordini.md' });
    });
    var peso = { blocco: 0, ordine: 1, decisione: 2, verifica: 3, pezzo: 4, attesa: 5 };
    out.sort(function (a, b) { return peso[a.tipo] - peso[b.tipo]; });
    return out;
  }

  // Chi ha fatto un commit, dal messaggio ("Claude Officina: ...", "Compito Franco ...").
  function autoreCommit(messaggio) {
    var p = String(messaggio || '').split('\n')[0].split(':')[0].toLowerCase();
    if (/^compito franco|^franco/.test(p)) return 'franco';
    if (/officina/.test(p)) return 'officina';
    if (/produzione/.test(p)) return 'produzione';
    if (/amministrazione|direzione/.test(p)) return 'amministrazione';
    if (/preventiv/.test(p)) return 'preventivi';
    if (/gemini|antigravity/.test(p)) return 'gemini';
    if (/notebooklm/.test(p)) return 'notebooklm';
    if (/sala di controllo|vincenzo/.test(p)) return 'vincenzo';
    return '';
  }

  // CSV dell'inventario (separatore ; e virgolette doppie).
  function parseCSV(testo, sep) {
    sep = sep || ';';
    var righe = [], riga = [], cella = '', q = false;
    for (var i = 0; i < testo.length; i++) {
      var ch = testo.charAt(i);
      if (q) {
        if (ch === '"') { if (testo.charAt(i + 1) === '"') { cella += '"'; i++; } else q = false; }
        else cella += ch;
      } else if (ch === '"') q = true;
      else if (ch === sep) { riga.push(cella); cella = ''; }
      else if (ch === '\n') { riga.push(cella.replace(/\r$/, '')); righe.push(riga); riga = []; cella = ''; }
      else cella += ch;
    }
    if (cella || riga.length) { riga.push(cella.replace(/\r$/, '')); righe.push(riga); }
    var intest = righe.shift() || [];
    return righe.filter(function (r) { return r.length > 1; }).map(function (r) {
      var o = {};
      intest.forEach(function (h, k) { o[h] = r[k] || ''; });
      return o;
    });
  }

  // Semaforo licenze, stessa logica dell'analisi di Franco:
  // rosso = segnale di rischio sul soggetto; verde = licenza "nostra" senza rischio;
  // giallo = tutto il resto (file altrui o licenza da verificare).
  function semaforo(p) {
    var rischio = pulisci(p.rischio).toLowerCase();
    var nostro = /^nostra\b/i.test(pulisci(p.licenza));
    if (rischio && rischio !== 'nessuno') return 'rosso';
    if (nostro) return 'verde';
    return 'giallo';
  }

  function progetti(csvTesto) {
    return parseCSV(csvTesto).map(function (p) {
      return {
        nome: p.progetto,
        soggetto: p.soggetto,
        licenza: p.licenza,
        autore: p.autore,
        rischio: p.rischio,
        filamento: p.filamento,
        grammi: p.grammi_totali,
        ore: p.tempo_ore,
        dimensioni: p.dimensioni_mm,
        dati: p['dati(reali/stimati/DA SLICARE)'] || '',
        semaforo: semaforo(p)
      };
    });
  }

  // Errori e lezioni: voci "### data · agente · titolo".
  function errori(md) {
    var out = [];
    md.split(/\n(?=### )/).forEach(function (blocco) {
      var m = /^### (.+)/.exec(blocco);
      if (!m) return;
      var parti = m[1].split('·').map(pulisci);
      var regola = (/\*\*Regola:\*\*\s*([\s\S]*?)(?=\n- \*\*|\n#|$)/.exec(blocco) || [, ''])[1];
      out.push({ data: parti[0] || '', agente: parti[1] || '', titolo: parti.slice(2).join(' · ') || parti[0], regola: pulisci(regola.replace(/\s+/g, ' ')) });
    });
    return out.reverse();
  }

  // Piano: "### Tappa N — nome (entro data)" con caselle.
  function piano(md) {
    var out = [];
    md.split(/\n(?=### )/).forEach(function (blocco) {
      var m = /^### (Tappa[^\n]*)/.exec(blocco);
      if (!m) return;
      var t = pulisci(m[1]);
      var entro = (/\(entro ([^)]+)\)/.exec(t) || [, ''])[1];
      var voci = [];
      var re = /^[ \t]*[-*][ \t]*\[([ xX])\][ \t]*([\s\S]*?)(?=\n[ \t]*[-*][ \t]*\[|\n[ \t]*\n|\n#|(?![\s\S]))/gm, v;
      while ((v = re.exec(blocco))) voci.push({ fatto: v[1] !== ' ', testo: pulisci(v[2].replace(/\s+/g, ' ')) });
      out.push({ titolo: t.replace(/\s*\(entro[^)]+\)/, ''), entro: entro, voci: voci });
    });
    return out;
  }

  // Soldi: righe vere (non segnaposto) dei registri.
  function righeVere(md) {
    var t = tabelle(md)[0];
    if (!t) return { intestazioni: [], righe: [] };
    return { intestazioni: t.intestazioni, righe: t.righe.filter(function (r) { return !rigaVuota(r); }) };
  }

  function totaleRiga(md, etichetta) {
    var m = new RegExp('\\*\\*' + etichetta + ':\\*\\*\\s*([^·\\n]+)', 'i').exec(md);
    return m ? pulisci(m[1]) : '';
  }

  function magazzino(md) {
    var t = tabelle(md)[0];
    if (!t) return [];
    var iMat = indice(t.intestazioni, /materiale/i), iCol = indice(t.intestazioni, /colore/i),
      iRim = indice(t.intestazioni, /rimasti/i), iNote = indice(t.intestazioni, /note/i);
    return t.righe.filter(function (r) { return pulisci(r[iMat]); }).map(function (r) {
      var g = parseFloat(String(r[iRim] || '').replace(',', '.'));
      return { materiale: pulisci(r[iMat]), colore: pulisci(r[iCol]), grammi: isNaN(g) ? null : g, sotto: !isNaN(g) && g < 200, note: pulisci(r[iNote]) };
    });
  }

  var api = {
    STATI: STATI, DESTINATARI: DESTINATARI, TIPI: TIPI,
    campo: campo, sezione: sezione, parseCompito: parseCompito, statoOrdine: statoOrdine,
    tabelle: tabelle, decisioniInAttesa: decisioniInAttesa, aggiungiApprovazione: aggiungiApprovazione,
    idDecisione: idDecisione, creaOrdine: creaOrdine, serveTe: serveTe, parseCSV: parseCSV,
    semaforo: semaforo, progetti: progetti, errori: errori, piano: piano, righeVere: righeVere,
    totaleRiga: totaleRiga, magazzino: magazzino, pulisci: pulisci, coda: coda, autoreCommit: autoreCommit
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LapaDati = api;
})(this);
