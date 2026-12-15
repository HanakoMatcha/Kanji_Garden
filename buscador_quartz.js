// Dibujo a mano y radicales DENTRO del buscador de Quartz (la caja «Search» de la barra lateral).
// El workflow lo inyecta en el <head> de todas las páginas con data-persist, igual que
// catalogo.js, así sobrevive a la navegación SPA de Quartz y se reactiva con "nav".
// Editar aquí, no en deploy.yml.
//
// Al abrir el buscador aparecen dos botones bajo la caja de texto: «✍ Dibujar» (reconocimiento
// de Google Input Tools) y «部 Radicales» (RADKFILE del EDRDG, static/buscador.json). Cada kanji
// que se pulsa se escribe en la caja y se lanza el evento "input": Quartz busca solo.
// Junto al botón «Search» de la barra lateral hay además un atajo (pincel) que abre el buscador ya
// en modo dibujo. La página completa sigue en /buscar/ (buscador.html).
(function () {
  if (window.__kanjiBuscadorQuartz) { window.__kanjiBuscadorQuartz(); return; }

  function base() { return location.pathname.indexOf("/Kanji_Garden") === 0 ? "/Kanji_Garden" : ""; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  // ------------------------------------------------------------------ estilos (una vez)
  var css = [
    // Una fila nueva en la rejilla del buscador, entre la caja de texto y los resultados.
    ".search > .search-container > .search-space { grid-template-areas: 'input' 'kg' 'results'; }",
    ".search > .search-container > .search-space[data-preview=true] { grid-template-areas: 'input input' 'kg kg' 'results preview'; }",
    ".kg-herr { grid-area: kg; margin: 6px 0 4px; padding: 8px 10px; border: 1px solid var(--lightgray); border-radius: 8px; background: var(--light); }",
    ".kg-herr-botones { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }",
    ".kg-herr-botones button, .kg-herr .kg-mini { font: inherit; font-size: 0.85rem; padding: 3px 10px; border-radius: 6px; border: 1px solid var(--lightgray); background: transparent; color: var(--darkgray); cursor: pointer; }",
    ".kg-herr-botones button[aria-pressed=true] { border-color: var(--secondary); color: var(--secondary); font-weight: 700; }",
    ".kg-herr-botones .kg-ayuda { font-size: 0.75rem; color: var(--gray); margin-left: auto; }",
    ".kg-panel { margin-top: 8px; }",
    ".kg-dibujo { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-start; }",
    ".kg-lienzo-caja { display: flex; flex-direction: column; gap: 6px; width: 220px; max-width: 100%; }",
    ".kg-lienzo { width: 100%; aspect-ratio: 1; border: 1px solid var(--lightgray); border-radius: 8px; background: var(--light); touch-action: none; cursor: crosshair; display: block; }",
    ".kg-lienzo-caja .kg-fila { display: flex; gap: 6px; } .kg-lienzo-caja .kg-fila .kg-mini { flex: 1; }",
    ".kg-cands { flex: 1; min-width: 160px; display: flex; flex-wrap: wrap; gap: 4px; align-content: flex-start; }",
    ".kg-cand { font: inherit; font-size: 1.3rem; line-height: 1; min-width: 2em; height: 2em; padding: 0 4px; border-radius: 6px; border: 1px solid var(--lightgray); background: transparent; color: var(--dark); cursor: pointer; }",
    ".kg-cand:hover { border-color: var(--secondary); color: var(--secondary); }",
    ".kg-cand.kg-jardin { border-color: var(--secondary); box-shadow: inset 0 -3px 0 var(--secondary); }",
    ".kg-estado { width: 100%; font-size: 0.78rem; color: var(--gray); }",
    ".kg-estado.kg-error { color: var(--tertiary); }",
    ".kg-rad-tabla { display: flex; flex-wrap: wrap; gap: 2px; max-height: 30vh; overflow-y: auto; }",
    ".kg-num { display: inline-flex; align-items: center; justify-content: center; min-width: 1.7em; height: 1.7em; border-radius: 5px; background: var(--secondary); color: var(--light); font-size: 0.72rem; font-weight: 700; }",
    ".kg-rad { font: inherit; font-size: 1.05rem; line-height: 1; min-width: 1.7em; height: 1.7em; padding: 0 2px; border-radius: 5px; border: 1px solid var(--lightgray); background: transparent; color: var(--dark); cursor: pointer; }",
    ".kg-rad.kg-sel { background: var(--tertiary); border-color: var(--tertiary); color: var(--light); }",
    ".kg-rad:disabled { opacity: 0.22; cursor: default; }",
    ".kg-rad-barra { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 6px; font-size: 0.8rem; color: var(--darkgray); }",
    ".kg-rad-barra label { display: inline-flex; gap: 4px; align-items: center; cursor: pointer; }",
    ".kg-rad-res { display: flex; flex-wrap: wrap; gap: 2px; margin-top: 8px; max-height: 22vh; overflow-y: auto; }",
    ".kg-rad-res .kg-cand { font-size: 1.1rem; min-width: 1.7em; height: 1.7em; }",
    ".kg-rad-res .kg-num { background: var(--gray); }",
    ".kg-atajo { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 6px; margin-left: 4px; border: none; border-radius: 8px; background: none; color: var(--darkgray); cursor: pointer; }",
    ".kg-atajo:hover { color: var(--secondary); }",
    ".search.kg-con-atajo { display: flex; align-items: center; }",
  ].join("\n");
  var estilo = document.createElement("style");
  estilo.setAttribute("data-persist", "");
  estilo.textContent = css;
  (document.head || document.documentElement).appendChild(estilo);

  // ------------------------------------------------------------------ datos compartidos
  var jardin = null;
  function cargarJardin() {
    if (!jardin) jardin = fetch(base() + "/static/analizador.json")
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (d) { return (d && d.k) || {}; })
      .catch(function () { return {}; });
    return jardin;
  }
  var radicales = null;
  function cargarRadicales() {
    if (!radicales) radicales = fetch(base() + "/static/buscador.json")
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) {
        var trazos = new Map(), radsDe = new Map();
        Object.keys(d.t || {}).forEach(function (n) { Array.from(d.t[n]).forEach(function (k) { trazos.set(k, +n); }); });
        var lista = d.r.map(function (x, i) {
          var ks = Array.from(x[3]);
          ks.forEach(function (k) { if (!radsDe.has(k)) radsDe.set(k, []); radsDe.get(k).push(i); });
          return { clave: x[0], trazos: x[1], glifo: x[2], kanjis: ks };
        });
        return { lista: lista, trazos: trazos, radsDe: radsDe };
      })
      .catch(function (e) { radicales = null; throw e; });
    return radicales;
  }

  // ------------------------------------------------------------------ montaje en cada buscador
  function montar(search) {
    var input = search.querySelector(".search-bar");
    var espacio = search.querySelector(".search-space");
    var contenedor = search.querySelector(".search-container");
    var boton = search.querySelector(".search-button");
    if (!input || !espacio || !contenedor || espacio.querySelector(".kg-herr")) return;

    var herr = document.createElement("div");
    herr.className = "kg-herr";
    herr.innerHTML =
      '<div class="kg-herr-botones">' +
        '<button type="button" data-modo="dibujo" aria-pressed="false">✍ Dibujar</button>' +
        '<button type="button" data-modo="radicales" aria-pressed="false">部 Radicales</button>' +
        '<span class="kg-ayuda">Busca un kanji dibujándolo o por sus radicales</span>' +
      "</div>" +
      '<div class="kg-panel" data-panel="dibujo" hidden>' +
        '<div class="kg-dibujo">' +
          '<div class="kg-lienzo-caja"><canvas class="kg-lienzo" aria-label="Dibuja un kanji"></canvas>' +
            '<div class="kg-fila"><button type="button" class="kg-mini" data-acc="deshacer">↶ Trazo</button><button type="button" class="kg-mini" data-acc="limpiar">✕ Limpiar</button></div></div>' +
          '<div class="kg-cands jp" data-cands></div>' +
        "</div>" +
      "</div>" +
      '<div class="kg-panel" data-panel="radicales" hidden>' +
        '<div class="kg-rad-barra"><button type="button" class="kg-mini" data-acc="reiniciar">Reiniciar</button>' +
          '<label><input type="checkbox" data-solo-jardin> Solo kanji del jardín</label><span data-cuenta></span></div>' +
        '<div class="kg-rad-tabla jp" data-tabla></div>' +
        '<div class="kg-rad-res jp" data-res></div>' +
      "</div>";
    var prompt = search.querySelector(".search-prompt");
    if (prompt) prompt.insertBefore(herr, input.nextSibling); else espacio.appendChild(herr);
    var $ = function (sel) { return herr.querySelector(sel); };

    // Escribe el kanji en la caja de Quartz y lanza su búsqueda.
    function escribir(c) {
      input.value += c;
      input.dispatchEvent(new Event("input"));
      input.focus();
    }

    var modo = null;
    function abrirModo(m) {
      modo = modo === m ? null : m;
      Array.prototype.forEach.call(herr.querySelectorAll("[data-modo]"), function (b) { b.setAttribute("aria-pressed", String(b.dataset.modo === modo)); });
      Array.prototype.forEach.call(herr.querySelectorAll("[data-panel]"), function (p) { p.hidden = p.dataset.panel !== modo; });
      try { localStorage.setItem("kg-buscador-modo", modo || ""); } catch (e) {}
      if (modo === "dibujo") ajustar();
      if (modo === "radicales") iniciarRadicales();
    }
    herr.querySelector(".kg-herr-botones").addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-modo]"); if (b) abrirModo(b.dataset.modo);
    });

    // ---------------------------------------------------------------- dibujo
    var lienzo = $(".kg-lienzo"), ctx = lienzo.getContext("2d");
    var trazos = [], actual = null, t0 = 0, peticion = 0;
    function color(v, def) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim() || def; }
    function ajustar() {
      var w = lienzo.clientWidth; if (!w) return;
      var dpr = window.devicePixelRatio || 1;
      lienzo.width = Math.round(w * dpr); lienzo.height = Math.round(w * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      pintar();
    }
    function pintar() {
      var w = lienzo.clientWidth; if (!w) return;
      ctx.clearRect(0, 0, w, w);
      ctx.save(); ctx.strokeStyle = color("--lightgray", "#ccc"); ctx.lineWidth = 1; ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, w); ctx.moveTo(0, w / 2); ctx.lineTo(w, w / 2); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = color("--dark", "#333"); ctx.lineWidth = Math.max(3.5, w / 40); ctx.lineCap = "round"; ctx.lineJoin = "round";
      trazos.concat(actual ? [actual] : []).forEach(function (s) {
        ctx.beginPath();
        for (var i = 0; i < s[0].length; i++) (i ? ctx.lineTo : ctx.moveTo).call(ctx, s[0][i], s[1][i]);
        if (s[0].length === 1) ctx.lineTo(s[0][0] + 0.1, s[1][0]);
        ctx.stroke();
      });
    }
    function punto(ev) { var r = lienzo.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; }
    lienzo.addEventListener("pointerdown", function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      lienzo.setPointerCapture(ev.pointerId);
      if (!trazos.length) t0 = Date.now();
      var p = punto(ev); actual = [[p[0]], [p[1]], [Date.now() - t0]]; pintar();
    });
    lienzo.addEventListener("pointermove", function (ev) {
      if (!actual) return;
      var p = punto(ev); actual[0].push(p[0]); actual[1].push(p[1]); actual[2].push(Date.now() - t0); pintar();
    });
    function fin() { if (!actual) return; trazos.push(actual); actual = null; pintar(); reconocer(); }
    lienzo.addEventListener("pointerup", fin);
    lienzo.addEventListener("pointercancel", fin);

    var cands = $("[data-cands]");
    function estado(msg, error) { cands.innerHTML = '<div class="kg-estado' + (error ? " kg-error" : "") + '">' + esc(msg) + "</div>"; }
    function limpiar() { peticion++; trazos = []; actual = null; pintar(); estado("Dibuja un kanji en el recuadro."); }
    estado("Dibuja un kanji en el recuadro.");
    herr.addEventListener("click", function (ev) {
      var a = ev.target.closest("[data-acc]"); if (!a) return;
      if (a.dataset.acc === "deshacer") { trazos.pop(); pintar(); if (trazos.length) reconocer(); else limpiar(); }
      if (a.dataset.acc === "limpiar") limpiar();
      if (a.dataset.acc === "reiniciar") { seleccion.clear(); if (rad) actualizarRad(); }
    });

    // Sin conexión (o si Google no responde) se usa un reconocedor local, KanjiCanvas, guardado con la app.
    var localCargado = null;
    function reconocerLocal(w) {
      if (!localCargado) localCargado = new Promise(function (ok, mal) {
        var s = document.createElement("script");
        s.src = base() + "/static/kanjicanvas/kg_local.js"; s.onload = ok; s.onerror = function () { localCargado = null; mal(new Error("sin reconocedor local")); };
        document.head.appendChild(s);
      });
      return localCargado.then(function () { return window.KGReconocerLocal(trazos, w); });
    }
    function pedirGoogle(w) {
      if (navigator.onLine === false) return Promise.reject(new Error("sin conexión"));
      return fetch("https://inputtools.google.com/request?ime=handwriting&app=jsapi&cs=1&oe=UTF-8", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ options: "enable_pre_space", requests: [{
          writing_guide: { writing_area_width: w, writing_area_height: w },
          ink: trazos, language: "ja", max_num_results: 16, max_completions: 0,
        }] }),
      })
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(function (d) {
          if (d[0] !== "SUCCESS") throw new Error("respuesta inesperada");
          return (d[1] && d[1][0] && d[1][0][1]) || [];
        });
    }
    function reconocer() {
      var id = ++peticion, w = lienzo.clientWidth, local = false;
      pedirGoogle(w)
        .catch(function () { local = true; return reconocerLocal(w); })
        .then(function (lista) {
          lista = lista.filter(function (c) { return Array.from(c).length === 1; });
          return cargarJardin().then(function (j) {
            if (id !== peticion) return;
            if (!lista.length) { estado("Sigue dibujando…"); return; }
            cands.innerHTML = lista.map(function (c) {
              return '<button type="button" class="kg-cand' + (j[c] ? " kg-jardin" : "") + '" data-c="' + esc(c) + '" title="' + (j[c] ? "Tiene ficha en el jardín" : "") + '">' + esc(c) + "</button>";
            }).join("") + (local ? '<div class="kg-estado">Sin conexión: reconocedor local (unos 2 200 kanji comunes). Para los demás, usa los radicales.</div>' : "");
          });
        })
        .catch(function (e) { if (id === peticion) estado("No se pudo reconocer el dibujo (" + e.message + "). Usa los radicales, que funcionan sin conexión.", true); });
    }
    cands.addEventListener("click", function (ev) {
      var b = ev.target.closest(".kg-cand"); if (!b) return;
      escribir(b.dataset.c); limpiar();
    });

    // ---------------------------------------------------------------- radicales
    var rad = null, seleccion = new Set(), jard = {};
    var tabla = $("[data-tabla]"), res = $("[data-res]"), cuenta = $("[data-cuenta]"), solo = $("[data-solo-jardin]");
    function iniciarRadicales() {
      if (rad) return;
      cuenta.textContent = "Cargando radicales…";
      Promise.all([cargarRadicales(), cargarJardin()]).then(function (x) {
        rad = x[0]; jard = x[1];
        var html = [], ultimo = -1;
        rad.lista.forEach(function (r, i) {
          if (r.trazos !== ultimo) { html.push('<span class="kg-num">' + r.trazos + "</span>"); ultimo = r.trazos; }
          html.push('<button type="button" class="kg-rad" data-i="' + i + '" title="' + esc(r.glifo) + '">' + esc(r.glifo) + "</button>");
        });
        tabla.innerHTML = html.join("");
        actualizarRad();
      }).catch(function (e) { cuenta.textContent = "No se pudieron cargar los radicales (" + e.message + ")."; });
    }
    function actualizarRad() {
      var cand = null;
      if (seleccion.size) {
        var orden = Array.from(seleccion).sort(function (a, b) { return rad.lista[a].kanjis.length - rad.lista[b].kanjis.length; });
        var otros = orden.slice(1).map(function (i) { return new Set(rad.lista[i].kanjis); });
        cand = rad.lista[orden[0]].kanjis.filter(function (k) { return otros.every(function (s) { return s.has(k); }); });
        if (solo.checked) cand = cand.filter(function (k) { return jard[k]; });
      }
      var posibles = null, fuente = cand || (solo.checked ? Object.keys(jard) : null);
      if (fuente) { posibles = new Set(); fuente.forEach(function (k) { (rad.radsDe.get(k) || []).forEach(function (i) { posibles.add(i); }); }); }
      Array.prototype.forEach.call(tabla.querySelectorAll(".kg-rad"), function (b) {
        var i = +b.dataset.i, sel = seleccion.has(i);
        b.classList.toggle("kg-sel", sel);
        b.disabled = !sel && posibles !== null && !posibles.has(i);
      });
      if (!cand) { res.innerHTML = ""; cuenta.textContent = "Elige uno o varios radicales."; return; }
      var tz = rad.trazos;
      cand.sort(function (a, b) { return ((tz.get(a) || 99) - (tz.get(b) || 99)) || ((jard[b] ? 1 : 0) - (jard[a] ? 1 : 0)); });
      var html = [], ultimo = null;
      cand.forEach(function (k) {
        var n = tz.get(k) || "?";
        if (n !== ultimo) { html.push('<span class="kg-num">' + n + "</span>"); ultimo = n; }
        html.push('<button type="button" class="kg-cand' + (jard[k] ? " kg-jardin" : "") + '" data-c="' + esc(k) + '">' + esc(k) + "</button>");
      });
      res.innerHTML = html.join("");
      cuenta.textContent = cand.length + " kanji";
    }
    tabla.addEventListener("click", function (ev) {
      var b = ev.target.closest(".kg-rad"); if (!b || b.disabled) return;
      var i = +b.dataset.i;
      if (seleccion.has(i)) seleccion.delete(i); else seleccion.add(i);
      actualizarRad();
    });
    res.addEventListener("click", function (ev) { var b = ev.target.closest(".kg-cand"); if (b) escribir(b.dataset.c); });
    solo.addEventListener("change", function () { if (rad) actualizarRad(); });

    // Al abrir el buscador, recupera el último modo usado (y reajusta el lienzo).
    new MutationObserver(function () {
      if (!contenedor.classList.contains("active")) return;
      var m = null;
      try { m = localStorage.getItem("kg-buscador-modo"); } catch (e) {}
      if (m && modo !== m) abrirModo(m); else if (modo === "dibujo") ajustar();
    }).observe(contenedor, { attributes: true, attributeFilter: ["class"] });

    // Atajo (pincel) junto al botón «Search»: abre el buscador directamente en modo dibujo.
    if (boton && !search.querySelector(".kg-atajo")) {
      var atajo = document.createElement("button");
      atajo.type = "button"; atajo.className = "kg-atajo";
      atajo.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 3 13.4 10.6"/><path d="m11.6 9.6 2.8 2.8"/><path d="M11.4 11.7C9 10.6 6.6 12 6.1 14.6c-.4 2.3-1.4 4.2-3.1 5.9 3.1.5 6.6-.2 8.7-2.4 1.6-1.7 1.6-4.4-.3-6.4z"/></svg>';
      atajo.title = "Buscar kanji dibujándolo o por radicales";
      atajo.setAttribute("aria-label", atajo.title);
      atajo.addEventListener("click", function (ev) {
        ev.stopPropagation();
        try { localStorage.setItem("kg-buscador-modo", modo || "dibujo"); } catch (e) {}
        boton.click();
      });
      boton.insertAdjacentElement("afterend", atajo);
      search.classList.add("kg-con-atajo");
    }
  }

  function iniciar() { Array.prototype.forEach.call(document.querySelectorAll(".search"), montar); }

  window.__kanjiBuscadorQuartz = iniciar;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar);
  else iniciar();
  document.addEventListener("nav", iniciar);
})();
