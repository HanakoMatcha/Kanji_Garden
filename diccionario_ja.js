// Definiciones en japonés (国語辞典) para las herramientas de la admin: buscador y analizador.
// Fuente: ウィクショナリー日本語版 (API abierta, CC BY-SA). Si no tiene la palabra, el resumen
// de Wikipedia en japonés. Se pide desde el navegador (ambas APIs permiten CORS con origin=*).
// No se guarda ni se publica nada: solo se muestra para leerlo. Se carga bajo demanda.
(function () {
  if (window.KGDiccionario) return;

  var WIKT = "https://ja.wiktionary.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&origin=*&titles=";
  var WP = "https://ja.wikipedia.org/api/rest_v1/page/summary/";
  var KANA = "[ぁ-ゖァ-ヺー]+";
  var cache = {};

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  // Solo la sección «== 日本語 ==» (la página puede tener también chino, coreano…).
  function seccionJapones(t) {
    var i = t.search(/^== *日本語 *==\s*$/m);
    if (i < 0) return /^== /m.test(t) ? "" : t.trim();
    var resto = t.slice(i).replace(/^== *日本語 *==\s*\n?/, "");
    var fin = resto.search(/^== [^=]/m);
    return (fin < 0 ? resto : resto.slice(0, fin)).trim();
  }

  function wiktionary(palabra) {
    return fetch(WIKT + encodeURIComponent(palabra))
      .then(function (r) { if (!r.ok) throw new Error("ウィクショナリー " + r.status); return r.json(); })
      .then(function (d) {
        var pg = d && d.query && d.query.pages, p = pg && pg[Object.keys(pg)[0]];
        if (!p || p.missing !== undefined) return null;
        var texto = seccionJapones(p.extract || "");
        return texto ? { titulo: p.title, texto: texto } : null;
      });
  }

  function wikipedia(palabra) {
    return fetch(WP + encodeURIComponent(palabra))
      .then(function (r) { if (r.status === 404) return null; if (!r.ok) throw new Error("Wikipedia " + r.status); return r.json(); })
      .then(function (d) {
        if (!d || d.type === "disambiguation" || !d.extract) return null;
        return { titulo: d.title, texto: d.extract, wp: true };
      });
  }

  // Busca la palabra; si la entrada solo remite a otra («こもれびを参照», «たべるの漢字表記»),
  // trae también esa (un salto). Sin entrada en ウィクショナリー, prueba Wikipedia.
  function buscar(palabra) {
    if (cache[palabra]) return cache[palabra];
    var p = wiktionary(palabra).then(function (e) {
      if (!e) return wikipedia(palabra).then(function (w) { return w ? [w] : []; });
      var cuerpo = e.texto.replace(/^=+.*=+$/gm, "").trim();
      var m = cuerpo.length < 80 && (new RegExp("(" + KANA + "?)\\s*(?:\\)|）)?\\s*(?:を)?参照").exec(cuerpo) || new RegExp("(" + KANA + ")の漢字表記").exec(cuerpo));
      if (!m || m[1] === palabra) return [e];
      return wiktionary(m[1]).then(function (e2) { return e2 ? [e, e2] : [e]; }, function () { return [e]; });
    });
    p.catch(function () { delete cache[palabra]; });
    cache[palabra] = p;
    return p;
  }

  function html(entradas) {
    return entradas.map(function (e) {
      var url = (e.wp ? "https://ja.wikipedia.org/wiki/" : "https://ja.wiktionary.org/wiki/") + encodeURIComponent(e.titulo);
      var cuerpo = e.texto.split("\n").map(function (l) {
        l = l.trim();
        if (!l) return "";
        var h = /^(=+)\s*(.*?)\s*=+$/.exec(l);
        return h ? '<div class="kg-dj-h">' + esc(h[2]) + "</div>" : "<p>" + esc(l) + "</p>";
      }).join("");
      return '<div class="kg-dj-entrada" lang="ja"><div class="kg-dj-tit">' + esc(e.titulo) + "</div>" + cuerpo +
        '<div class="kg-dj-fuente">出典: <a href="' + url + '" target="_blank" rel="noopener">' + (e.wp ? "ウィキペディア日本語版" : "ウィクショナリー日本語版") + " ↗</a>（CC BY-SA）</div></div>";
    }).join("");
  }

  var CSS = ".kg-dj { max-height: 40vh; overflow-y: auto; padding: 8px 10px; border: 1px solid var(--lightgray); border-radius: 8px; font-size: 0.92rem; line-height: 1.6; color: var(--dark); width: 100%; box-sizing: border-box; }" +
    ".kg-dj p { margin: 0 0 4px; }" +
    ".kg-dj-tit { font-size: 1.15rem; font-weight: 700; margin-bottom: 2px; }" +
    ".kg-dj-h { font-size: 0.78rem; font-weight: 700; color: var(--secondary); margin: 8px 0 2px; }" +
    ".kg-dj-entrada + .kg-dj-entrada { margin-top: 10px; padding-top: 8px; border-top: 1px dashed var(--lightgray); }" +
    ".kg-dj-fuente { font-size: 0.72rem; color: var(--gray); margin-top: 6px; }" +
    ".kg-dj .kg-dj-fuente a { color: inherit; border: none; padding: 0; min-height: 0; display: inline; font-size: inherit; text-decoration: underline dotted; }" +
    ".kg-dj-nota { font-size: 0.8rem; color: var(--gray); }";

  // Pinta en «caja» la definición de «palabra». «vigente» dice si la caja sigue esperando esa palabra.
  function pintar(caja, palabra, vigente) {
    if (!document.getElementById("kg-dj-css")) {
      var st = document.createElement("style"); st.id = "kg-dj-css"; st.setAttribute("data-persist", ""); st.textContent = CSS;
      document.head.appendChild(st);
    }
    caja.classList.add("kg-dj");
    if (navigator.onLine === false) { caja.innerHTML = '<span class="kg-dj-nota">Sin conexión: el diccionario japonés necesita internet.</span>'; return; }
    caja.innerHTML = '<span class="kg-dj-nota">Buscando en el diccionario japonés…</span>';
    buscar(palabra).then(function (ents) {
      if (vigente && !vigente()) return;
      caja.innerHTML = ents.length ? html(ents) : '<span class="kg-dj-nota">«' + esc(palabra) + "» no está en ウィクショナリー ni en Wikipedia. Prueba con la forma de diccionario o en kana, o abre コトバンク.</span>";
    }).catch(function (e) {
      if (vigente && !vigente()) return;
      caja.innerHTML = '<span class="kg-dj-nota">No se pudo consultar el diccionario (' + esc(e.message) + ").</span>";
    });
  }

  window.KGDiccionario = { buscar: buscar, pintar: pintar };
})();
