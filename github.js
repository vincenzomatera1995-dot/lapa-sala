/* Piattaforma Lapa 3D - collegamento al repository GitHub.
   Il token NON e' mai nel codice: lo inserisce Vincenzo sul suo telefono,
   resta cifrato con il suo PIN nel telefono e in chiaro solo in memoria. */
(function (root) {
  'use strict';

  var REPO = { proprietario: 'vincenzomatera1995-dot', nome: 'stampa3d-azienda', ramo: 'main' };

  function b64daTesto(t) {
    var byte = new TextEncoder().encode(t), s = '';
    for (var i = 0; i < byte.length; i += 0x8000) s += String.fromCharCode.apply(null, byte.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function testoDaB64(b) {
    var s = atob(String(b).replace(/\n/g, '')), a = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return new TextDecoder('utf-8').decode(a);
  }
  function percorsoUrl(p) { return p.split('/').map(encodeURIComponent).join('/'); }

  // base: 'https://api.github.com' (vero) oppure '/api' (prova locale sul PC).
  function Client(base, token) {
    this.base = base.replace(/\/$/, '');
    this.token = token;
  }

  Client.prototype.chiama = function (metodo, url, corpo, accetta) {
    var h = { 'Accept': accetta || 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (this.token) h.Authorization = 'Bearer ' + this.token;
    if (corpo) h['Content-Type'] = 'application/json';
    return fetch(this.base + url, { method: metodo, headers: h, body: corpo ? JSON.stringify(corpo) : undefined, cache: 'no-cache' })
      .then(function (r) {
        if (r.status === 401) throw errore('Chiave GitHub non valida o scaduta. Tocca Esci e inseriscine una nuova.', 401);
        if (r.status === 403) throw errore('GitHub ha rifiutato l\'accesso (permessi della chiave o troppe richieste).', 403);
        if (r.status === 404) throw errore('File non trovato nel repository.', 404);
        if (r.status === 409 || r.status === 422) throw errore('Il file e\' cambiato nel frattempo, riprova.', 409);
        if (!r.ok) throw errore('Errore GitHub ' + r.status, r.status);
        return r;
      });
  };

  function errore(msg, codice) { var e = new Error(msg); e.codice = codice; return e; }

  var R = '/repos/' + REPO.proprietario + '/' + REPO.nome;

  // Elenco di tutti i file in una chiamata sola.
  Client.prototype.albero = function (ramo) {
    return this.chiama('GET', R + '/git/trees/' + (ramo || REPO.ramo) + '?recursive=1')
      .then(function (r) { return r.json(); })
      .then(function (j) { return j.tree.filter(function (x) { return x.type === 'blob'; }); });
  };

  // Un livello solo di una cartella: ramo oppure sha. Pesa pochissimo anche se il repository cresce.
  Client.prototype.cartella = function (sha) {
    return this.chiama('GET', R + '/git/trees/' + sha).then(function (r) { return r.json(); }).then(function (j) { return j.tree; });
  };

  // Testi di intere cartelle in UNA richiesta: { sha: testo }. Se non riesce si torna ai singoli file.
  Client.prototype.testi = function (ramo, cartelle) {
    var q = 'query{repository(owner:"' + REPO.proprietario + '",name:"' + REPO.nome + '"){' + cartelle.map(function (c, i) {
      return 'c' + i + ':object(expression:' + JSON.stringify(ramo + ':' + c) + '){...on Tree{entries{object{...on Blob{oid text isTruncated}}}}}';
    }).join(' ') + '}}';
    return this.chiama('POST', '/graphql', { query: q }).then(function (r) { return r.json(); }).then(function (j) {
      var out = {}, rep = (j.data && j.data.repository) || {};
      Object.keys(rep).forEach(function (k) {
        ((rep[k] && rep[k].entries) || []).forEach(function (e) {
          var o = e.object;
          if (o && o.oid && o.text != null && !o.isTruncated) out[o.oid] = o.text;
        });
      });
      return out;
    });
  };

  Client.prototype.leggi = function (percorso, ramo) {
    return this.chiama('GET', R + '/contents/' + percorsoUrl(percorso) + '?ref=' + (ramo || REPO.ramo))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.content == null || j.encoding !== 'base64' || (j.size > 0 && !j.content)) {
          // file oltre 1 MB: si legge grezzo
          return this.grezzo(percorso, ramo).then(function (b) { return b.text(); })
            .then(function (t) { return { testo: t, sha: j.sha }; });
        }
        return { testo: testoDaB64(j.content), sha: j.sha };
      }.bind(this));
  };

  // Contenuto per sha (dall'albero): permette la cache, si scarica solo cio' che cambia.
  Client.prototype.blob = function (sha) {
    return this.chiama('GET', R + '/git/blobs/' + sha)
      .then(function (r) { return r.json(); })
      .then(function (j) { return testoDaB64(j.content); });
  };

  // Ultimi commit: servono per lo stato "ultimo lavoro" della squadra.
  Client.prototype.commit = function () {
    return this.chiama('GET', R + '/commits?sha=' + REPO.ramo + '&per_page=60')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        return j.map(function (c) { return { sha: c.sha, messaggio: c.commit.message, data: c.commit.committer.date }; });
      });
  };

  Client.prototype.grezzo = function (percorso, ramo) {
    return this.chiama('GET', R + '/contents/' + percorsoUrl(percorso) + '?ref=' + (ramo || REPO.ramo), null, 'application/vnd.github.raw')
      .then(function (r) { return r.blob(); });
  };

  Client.prototype.scrivi = function (percorso, testo, messaggio, sha) {
    var corpo = { message: messaggio, content: b64daTesto(testo), branch: REPO.ramo };
    if (sha) corpo.sha = sha;
    return this.chiama('PUT', R + '/contents/' + percorsoUrl(percorso), corpo).then(function (r) { return r.json(); });
  };

  // File nuovo sul ramo della chat (contenuto gia' in base64). Se due scritture si
  // accavallano GitHub risponde 409: si riprova da soli.
  Client.prototype.aggiungi = function (percorso, base64, messaggio, ramo) {
    var self = this, n = 0;
    function giro() {
      n++;
      return self.chiama('PUT', R + '/contents/' + percorsoUrl(percorso), { message: messaggio, content: base64, branch: ramo })
        .then(function (r) { return r.json(); })
        .catch(function (e) {
          if (e.codice === 409 && n < 5) return new Promise(function (ok) { setTimeout(ok, 400 * n); }).then(giro);
          throw e;
        });
    }
    return giro();
  };

  // Lettura + modifica + scrittura con un nuovo tentativo se il file e' cambiato.
  Client.prototype.modifica = function (percorso, cambia, messaggio) {
    var self = this, tentativi = 0;
    function giro() {
      tentativi++;
      return self.leggi(percorso).then(function (f) {
        return self.scrivi(percorso, cambia(f.testo), messaggio, f.sha);
      }).catch(function (e) {
        if (e.codice === 409 && tentativi < 3) return giro();
        throw e;
      });
    }
    return giro();
  };

  // --- Token cifrato col PIN (WebCrypto, PBKDF2 + AES-GCM) ---
  var CHIAVE_LS = 'lapa-sala-chiave';

  function derivaChiave(pin, sale) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey'])
      .then(function (k) {
        return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: sale, iterations: 250000, hash: 'SHA-256' },
          k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      });
  }
  function a64(buf) { return btoa(String.fromCharCode.apply(null, new Uint8Array(buf))); }
  function da64(s) { var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }

  var Cassaforte = {
    presente: function () { return !!localStorage.getItem(CHIAVE_LS); },
    salva: function (token, pin) {
      var sale = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
      return derivaChiave(pin, sale).then(function (k) {
        return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, new TextEncoder().encode(token));
      }).then(function (cifrato) {
        localStorage.setItem(CHIAVE_LS, JSON.stringify({ s: a64(sale), iv: a64(iv), c: a64(cifrato) }));
      });
    },
    apri: function (pin) {
      var d = JSON.parse(localStorage.getItem(CHIAVE_LS) || 'null');
      if (!d) return Promise.reject(new Error('Nessuna chiave salvata'));
      return derivaChiave(pin, da64(d.s)).then(function (k) {
        return crypto.subtle.decrypt({ name: 'AES-GCM', iv: da64(d.iv) }, k, da64(d.c));
      }).then(function (t) { return new TextDecoder().decode(t); })
        .catch(function () { throw new Error('PIN sbagliato'); });
    },
    cancella: function () { localStorage.removeItem(CHIAVE_LS); }
  };

  root.LapaGitHub = { b64: b64daTesto, Client: Client, Cassaforte: Cassaforte, REPO: REPO };
})(this);
