// Kanji Garden sin conexión: registra el service worker (pwa/sw.js), pone un botón (disquete) junto
// al de modo oscuro y abre el panel para descargar paquetes y mantenerlos al día.
// Se inyecta en el <head> de todas las páginas desde deploy.yml, como los demás scripts.
//
// Paquetes: public/offline/indice.json y public/offline/<id>.json (los escribe
// scripts/paquetes_offline.mjs en cada compilación, con la huella de cada archivo).
// Al sincronizar solo se baja lo que cambió y se borra lo que ya no existe.
// Partes que el adelgazador (scripts/adelgazar_paginas.mjs) sacó de cada página para no
// repetirlas ~28 000 veces. Van fuera del bloque de abajo: se necesitan aunque no haya service worker.
(function () {
  if (window.__kgAdelgazado) return;
  window.__kgAdelgazado = true;

  // Configuración del grafo, igual en todas las páginas. La pone aquí el adelgazador.
  var CFG_GRAFO = /*KG_GRAFO_CFG*/null;
  function ponerGrafo() {
    if (!CFG_GRAFO) return;
    [["graph-container", 0], ["global-graph-container", 1]].forEach(function (par) {
      var els = document.getElementsByClassName(par[0]);
      for (var i = 0; i < els.length; i++) if (!els[i].getAttribute("data-cfg")) els[i].setAttribute("data-cfg", CFG_GRAFO[par[1]]);
    });
  }
  // Este script va en el <head>: su «nav» corre antes que el del grafo de Quartz.
  document.addEventListener("nav", ponerGrafo);
  document.addEventListener("DOMContentLoaded", ponerGrafo);

  // Backlinks largos: el resto va en archivos de 500 («<página>.enlaces-N.html»); cada clic baja uno.
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("button[data-kg-enlaces]");
    if (!b || b.disabled) return;
    var li = b.parentNode;
    var parte = +b.getAttribute("data-parte"), partes = +b.getAttribute("data-partes"), quedan = +b.getAttribute("data-quedan");
    var texto = b.textContent;
    b.disabled = true;
    b.textContent = "Cargando…";
    fetch(new URL(encodeURIComponent(b.getAttribute("data-kg-enlaces") + "-" + parte + ".html"), location.href))
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
      .then(function (html) {
        li.insertAdjacentHTML("beforebegin", html);
        quedan -= (html.match(/<li>/g) || []).length;
        if (parte >= partes || quedan <= 0) { li.remove(); return; }
        b.setAttribute("data-parte", parte + 1);
        b.setAttribute("data-quedan", quedan);
        b.textContent = quedan > 500 ? "Ver 500 más (quedan " + quedan.toLocaleString("es-MX") + ")" : "Ver " + quedan.toLocaleString("es-MX") + " más";
        b.disabled = false;
      })
      .catch(function () { b.disabled = false; b.textContent = "No se pudieron cargar. Reintentar"; });
  });
})();

(function () {
  if (window.__kgOffline || !("serviceWorker" in navigator) || !("caches" in window)) return;
  window.__kgOffline = true;

  var guion = document.currentScript && document.currentScript.src;
  var BASE = guion ? guion.replace(/static\/kg\/offline\.js.*$/, "") : location.origin + "/";
  var RUTA_BASE = new URL(BASE).pathname;
  var PAQUETES = "kg-paquetes", EXTERNOS = "kg-externos", META = "kg-meta";
  var HORAS_ENTRE_REVISIONES = 24;
  var SIMULTANEAS = 12;
  var AJUSTES = "kg-offline";

  function ajustes() {
    try { return Object.assign({ paquetes: {}, datosMoviles: false, ultimaRevision: 0 }, JSON.parse(localStorage.getItem(AJUSTES) || "{}")); }
    catch (e) { return { paquetes: {}, datosMoviles: false, ultimaRevision: 0 }; }
  }
  function guardarAjustes(a) { try { localStorage.setItem(AJUSTES, JSON.stringify(a)); } catch (e) {} }

  // La misma clave que usa sw.js: sin «.html», «index» ni parámetros.
  function clave(url) {
    var u = new URL(url, location.href);
    var ruta = decodeURIComponent(u.pathname).normalize("NFC");
    if (ruta.slice(-5) === ".html") ruta = ruta.slice(0, -5);
    if (ruta.slice(-6) === "/index") ruta = ruta.slice(0, -5);
    return u.origin + ruta;
  }
  function urlDe(ruta) { return BASE + ruta.split("/").map(encodeURIComponent).join("/"); }

  // ------------------------------------------------------------------ service worker
  navigator.serviceWorker.register(BASE + "sw.js", { scope: RUTA_BASE }).catch(function (e) {
    console.warn("Kanji Garden: no se pudo registrar el modo sin conexión", e);
  });

  var avisoInstalar = null;
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); avisoInstalar = e; pintarPanel(); });

  // ------------------------------------------------------------------ datos
  var indice = null;
  function leerIndice() {
    return fetch(BASE + "offline/indice.json?kg-sync=" + Date.now(), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) { indice = d; return d; });
  }
  // Lista de lo ya bajado de cada paquete, en una dirección fija (la misma que usa sw.js).
  // Antes la dirección dependía de la página abierta: si no está en la fija, se busca la vieja.
  function claveMeta(id) { return BASE + "meta/" + id; }
  function leerMeta(id) {
    return caches.open(META).then(function (c) {
      return c.match(claveMeta(id)).then(function (r) {
        if (r) return r;
        return c.keys().then(function (ks) {
          var vieja = ks.filter(function (k) { return k.url.slice(-("/meta/" + id).length) === "/meta/" + id; })[0];
          return vieja ? c.match(vieja) : null;
        });
      });
    }).then(function (r) { return r ? r.json() : {}; });
  }
  function guardarMeta(id, meta) {
    return caches.open(META).then(function (c) {
      return c.put(claveMeta(id), new Response(JSON.stringify(meta), { headers: { "Content-Type": "application/json" } }));
    });
  }
  // Velocidad con lo bajado en los últimos ~10 s, y cuánto falta a ese ritmo.
  var muestras = [];
  function velocidad(hecho, total) {
    if (hecho == null || !isFinite(hecho)) return "";
    var ahora = Date.now();
    if (muestras.length && hecho < muestras[muestras.length - 1][1] - 1) muestras = [];
    muestras.push([ahora, hecho]);
    while (muestras.length > 2 && ahora - muestras[0][0] > 10000) muestras.shift();
    var dt = (ahora - muestras[0][0]) / 1000;
    if (dt < 1.5) return "";
    var bps = Math.max(0, (hecho - muestras[0][1]) / dt);
    var v = bps >= 1048576 ? (bps / 1048576).toFixed(2) + " MB/s" : (bps / 1024).toFixed(1) + " KB/s";
    if (bps > 0 && total > hecho) {
      var s = (total - hecho) / bps;
      v += ", faltan ~" + (s < 90 ? Math.ceil(s) + " s" : s < 5400 ? Math.round(s / 60) + " min" : (s / 3600).toFixed(1) + " h");
    }
    return v;
  }
  function mb4(n) { return (n / 1048576).toFixed(4) + " MB"; }
  function mb(n) { return n >= 1048576 ? (n / 1048576).toFixed(n >= 104857600 ? 0 : 1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }
  function haySesionEditor() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (/^sb-.+-auth-token$/.test(k) && localStorage.getItem(k)) return true;
      }
    } catch (e) {}
    return false;
  }
  function enDatosMoviles() { var c = navigator.connection; return !!(c && c.type === "cellular"); }

  // ------------------------------------------------------------------ sincronización
  var trabajando = false, progreso = null;

  // Baja (o pone al día) los paquetes indicados. Si se corta, la próxima vez sigue donde quedó.
  // reanudar: sigue una descarga a mano que se cortó (ya se aceptó, no vuelve a preguntar).
  function sincronizar(ids, silencioso, reanudar) {
    if (trabajando) return Promise.resolve();
    trabajando = true;
    detener = false;
    if (!silencioso) { var ap = ajustes(); ap.pendiente = ids; guardarAjustes(ap); }
    pedirPantalla();
    progreso = { hechos: 0, total: 0, bytes: 0, totalBytes: 0, fallos: 0, texto: "Revisando…", silencioso: !!silencioso };
    pintarProgreso();
    pintarPanel();
    var a = ajustes();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    return leerIndice().then(function (ind) {
      var porId = {};
      ind.paquetes.forEach(function (p) { porId[p.id] = p; });
      var lista = ids.filter(function (id) { return porId[id]; });
      var tareas = [];
      // 1) Qué falta o cambió en cada paquete.
      return lista.reduce(function (cadena, id) {
        return cadena.then(function () {
          return Promise.all([
            fetch(BASE + "offline/" + id + ".json?kg-sync=" + porId[id].huella, { cache: "no-store" }).then(function (r) { return r.json(); }),
            leerMeta(id),
          ]).then(function (par) {
            var paquete = par[0], meta = par[1], nuevo = {};
            paquete.archivos.forEach(function (f) {
              nuevo[f[0]] = f[1];
              if (meta[f[0]] !== f[1]) tareas.push({ id: id, ruta: f[0], huella: f[1], bytes: f[2] || 0 });
            });
            (paquete.externos || []).forEach(function (u) {
              nuevo["@" + u] = "x";
              if (!meta["@" + u]) tareas.push({ id: id, externo: u, bytes: 3000 });
            });
            var borrar = Object.keys(meta).filter(function (k) { return !(k in nuevo) && k.charAt(0) !== "@"; });
            return caches.open(PAQUETES).then(function (c) {
              return Promise.all(borrar.map(function (r) { return c.delete(clave(urlDe(r))); }));
            }).then(function () {
              // Lo que se quedó igual o se borró ya está al día en la meta.
              var meta2 = {};
              Object.keys(meta).forEach(function (k) { if (k in nuevo && meta[k] === nuevo[k]) meta2[k] = meta[k]; });
              metas[id] = meta2;
            });
          });
        });
      }, Promise.resolve()).then(function () {
        progreso.total = tareas.length;
        progreso.totalBytes = tareas.reduce(function (s, t) { return s + t.bytes; }, 0);
        // Con datos móviles, siempre se pregunta antes, con lo que de verdad falta por bajar.
        if (tareas.length && !reanudar && enDatosMoviles() &&
            !confirm("Estás con datos móviles. ¿Seguro que quieres bajar " + mb(progreso.totalBytes) + " (" +
              tareas.length + (tareas.length === 1 ? " archivo" : " archivos") + ") por datos?" + (silencioso ? " Es una actualización de lo que ya descargaste." : ""))) {
          var cancelado = new Error("cancelado"); cancelado.cancelado = true; throw cancelado;
        }
        progreso.texto = tareas.length ? "Descargando…" : "Ya estaba al día.";
        pintarProgreso();
        var enPagina = function () {
          return bajar(tareas).then(function () {
            if (detener) { var d = new Error("detenido"); d.detenido = true; throw d; }
          });
        };
        // Descargas grandes: si el navegador puede (Chrome, Edge), las baja él mismo en segundo
        // plano, con una notificación, aunque se cierre la página. Al volver se termina aquí.
        // Por omisión baja aquí (mucho más rápido, pero con la página abierta y la pantalla encendida).
        if (reanudar || tareas.length < 50 || !ajustes().enSegundoPlano) return enPagina();
        return Promise.all(lista.map(function (id) { return guardarMeta(id, metas[id]); }))
          .then(function () { return lanzarSegundoPlano(tareas, porId); })
          .then(function (lanzado) {
            if (!lanzado) return enPagina();
            var sp = new Error("segundo plano"); sp.segundoPlano = true; throw sp;
          });
      }).then(function () {
        return Promise.all(lista.map(function (id) { return guardarMeta(id, metas[id]); }));
      }).then(function () {
        a = ajustes();
        lista.forEach(function (id) { a.paquetes[id] = { huella: porId[id].huella, fecha: Date.now() }; });
        a.ultimaRevision = Date.now();
        delete a.pendiente;
        guardarAjustes(a);
        seleccion = null; // que el panel vuelva a marcar todo lo ya descargado
        setTimeout(limpiar, 1500);
        progreso.texto = progreso.fallos
          ? "Listo, con " + progreso.fallos + " archivos que no se pudieron bajar (se reintentan en la próxima revisión)."
          : (progreso.total ? "✓ Listo sin conexión." : "✓ Ya estaba al día.");
      });
    }).catch(function (e) {
      if (e && e.segundoPlano) {
        progreso.texto = "Descargando en segundo plano: el avance sale en las notificaciones. Puedes cerrar esta página.";
        vigilarSegundoPlano();
        return;
      }
      if (e && e.detenido) {
        Object.keys(metas).forEach(function (id) { guardarMeta(id, metas[id]); });
        var a3 = ajustes(); delete a3.pendiente; guardarAjustes(a3);
        progreso.texto = "Detenido. Lo que ya bajó se queda; si vuelves a descargar, sigue donde quedó.";
        return;
      }
      if (e && e.cancelado) {
        // No vuelve a preguntar hasta la próxima revisión (o hasta que lo pidas a mano).
        var a2 = ajustes(); a2.ultimaRevision = Date.now(); delete a2.pendiente; guardarAjustes(a2);
        progreso.texto = "Cancelado: no se bajó nada.";
        return;
      }
      progreso.texto = "No se pudo completar: " + e.message + ". Se retomará donde quedó.";
    }).then(function () {
      trabajando = false;
      soltarPantalla();
      pintarProgreso();
      pintarPanel();
    });
  }

  var metas = {};
  var detener = false;
  var esperaVisible = null;
  function esperarVisible() {
    if (!esperaVisible) {
      Object.keys(metas).forEach(function (id) { guardarMeta(id, metas[id]); });
      var antes = progreso.texto;
      progreso.texto = "En pausa: vuelve a esta página para seguir.";
      pintarProgreso();
      esperaVisible = new Promise(function (listo) {
        function mirar() {
          if (document.hidden) return;
          document.removeEventListener("visibilitychange", mirar);
          esperaVisible = null;
          progreso.texto = antes;
          pintarProgreso();
          pedirPantalla();
          listo();
        }
        document.addEventListener("visibilitychange", mirar);
      });
    }
    return esperaVisible;
  }

  // Mientras descarga, que la pantalla no se apague (si el navegador lo permite).
  var candado = null;
  function pedirPantalla() {
    if (!navigator.wakeLock || document.hidden || candado) return;
    navigator.wakeLock.request("screen").then(function (c) {
      candado = c;
      c.addEventListener("release", function () { candado = null; });
    }).catch(function () {});
  }
  function soltarPantalla() { if (candado) { candado.release().catch(function () {}); candado = null; } }

  // ---------------------------------------------------------- segundo plano (Background Fetch)
  var POR_TANDA = 3000, ACTIVAS = 4, segundoPlano = false, vigilando = null, totalSP = 0, yaPintadoSP = false;
  function registroSW() {
    return "serviceWorker" in navigator ? navigator.serviceWorker.getRegistration(RUTA_BASE) : Promise.resolve(null);
  }
  // Descargas en segundo plano: por tandas, para que lo bajado se guarde cada poco y una cancelación
  // no tire todo. Chrome solo deja lanzarlas desde la página y admite pocas a la vez por sitio:
  // se lanzan ACTIVAS a la vez; las demás esperan en una cola (kg-meta, «sp-cola») y se lanzan
  // mientras el sitio esté abierto, o la próxima vez que se abra.
  function lanzarSegundoPlano(tareas, porId) {
    return registroSW().then(function (reg) {
      if (!reg || !reg.backgroundFetch || !reg.active) return false;
      var sello = Date.now(), tandas = [];
      var nombres = Object.keys(tareas.reduce(function (o, t) { o[(porId[t.id] && porId[t.id].nombre) || t.id] = 1; return o; }, {}));
      var titulo = "Kanji Garden · " + (nombres.length === 1 ? nombres[0] : "sin conexión");
      for (var k = 0; k * POR_TANDA < tareas.length; k++) {
        var ts = tareas.slice(k * POR_TANDA, (k + 1) * POR_TANDA), mapa = {};
        tandas.push({
          bytes: ts.reduce(function (n, x) { return n + (x.bytes || 0); }, 0),
          id: "kg|sp|" + sello + "|" + (k + 1),
          titulo: titulo,
          peticiones: ts.map(function (x) {
            mapa[x.externo ? "@" + x.externo : x.ruta] = x.id;
            return x.externo ? [x.externo, 1] : [urlDe(x.ruta) + "?kg-sync=" + x.huella, 0];
          }),
          mapa: mapa
        });
      }
      // Para el avance: bytes de cada tanda y del total (lo terminado = lo que ya no está ni en
      // marcha ni en la cola).
      var cuentas = { total: 0, tandas: {} };
      tandas.forEach(function (t) { cuentas.tandas[t.id] = t.bytes; cuentas.total += t.bytes; });
      try { localStorage.setItem("kg-sp", JSON.stringify(cuentas)); } catch (e) {}
      return caches.open(META).then(function (cm) {
        return cm.put(BASE + "sp-cola", new Response(JSON.stringify({ total: tandas.length, tandas: tandas }), { headers: { "Content-Type": "application/json" } }));
      }).then(function () {
        return lanzarSiguientes(reg);
      }).then(function (lanzadas) {
        if (lanzadas > 0) return true;
        return caches.open(META).then(function (cm) { return cm.delete(BASE + "sp-cola"); }).then(function () { return false; });
      });
    }).catch(function (e) { console.warn("Kanji Garden: sin descarga en segundo plano", e); return false; });
  }
  // Si se canceló desde la notificación de Chrome, no se sigue desde la página.
  function cancelacionSegundoPlano() {
    return caches.open(META).then(function (cm) {
      return cm.match(BASE + "sp-cancelada").then(function (r) {
        if (!r) return false;
        var a = ajustes(); delete a.pendiente; guardarAjustes(a);
        return cm.delete(BASE + "sp-cancelada").then(function () { return true; });
      });
    }).catch(function () { return false; });
  }
  function lanzarSiguientes(reg) {
    return caches.open(META).then(function (cm) {
      return cm.match(BASE + "sp-cola").then(function (r) { return r ? r.json() : null; }).then(function (cola) {
        if (!cola || !cola.tandas.length) return 0;
        return idsSegundoPlano().then(function (ids) {
          var lanzadas = 0;
          function una() {
            if (!cola.tandas.length || ids.length + lanzadas >= ACTIVAS) return Promise.resolve();
            var t = cola.tandas[0], n = cola.total - cola.tandas.length + 1;
            return cm.put(BASE + "sp/" + t.id, new Response(JSON.stringify(t.mapa), { headers: { "Content-Type": "application/json" } }))
              .then(function () {
                return reg.backgroundFetch.fetch(t.id, t.peticiones.map(function (x) { return x[1] ? new Request(x[0], { mode: "cors" }) : x[0]; }), {
                  title: t.titulo + " (" + n + "/" + cola.total + ")",
                  icons: [{ src: BASE + "icon-192.png", sizes: "192x192", type: "image/png" }]
                });
              }).then(function () { cola.tandas.shift(); lanzadas++; return una(); });
          }
          return una().catch(function (e) { console.warn("Kanji Garden: no se pudo lanzar una tanda en segundo plano", e); })
            .then(function () {
              return (cola.tandas.length
                ? cm.put(BASE + "sp-cola", new Response(JSON.stringify(cola), { headers: { "Content-Type": "application/json" } }))
                : cm.delete(BASE + "sp-cola")).then(function () { return lanzadas; });
            });
        });
      });
    });
  }
  function colaSegundoPlano() {
    return caches.open(META).then(function (cm) { return cm.match(BASE + "sp-cola"); })
      .then(function (r) { return r ? r.json() : null; }).catch(function () { return null; });
  }
  function idsSegundoPlano() {
    return registroSW().then(function (reg) {
      if (!reg || !reg.backgroundFetch) return [];
      return reg.backgroundFetch.getIds().then(function (ids) {
        return ids.filter(function (i) { return i.indexOf("kg|") === 0; });
      });
    }).catch(function () { return []; });
  }
  // Mientras haya descargas en segundo plano, muestra su avance; al acabar, termina aquí.
  function vigilarSegundoPlano() {
    if (vigilando) return;
    function mirar() {
      registroSW().then(function (reg) {
        return Promise.all([idsSegundoPlano(), colaSegundoPlano()]).then(function (par) {
          var ids = par[0], cola = par[1], enCola = cola ? cola.tandas.length : 0;
          if (!ids.length && enCola) {
            // Hay tandas esperando y ninguna corriendo: se le pide a sw.js que siga.
            segundoPlano = true;
            return lanzarSiguientes(reg);
          }
          if (!ids.length) {
            clearInterval(vigilando); vigilando = null; segundoPlano = false; totalSP = 0; yaPintadoSP = false;
            if (progreso) delete progreso.pct;
            try { localStorage.removeItem("kg-sp"); } catch (e) {}
            return cancelacionSegundoPlano().then(function (cancelada) {
              if (cancelada) {
                progreso = progreso || { hechos: 0, total: 0, bytes: 0, totalBytes: 0, fallos: 0, silencioso: false };
                progreso.texto = "Descarga cancelada. Lo que ya bajó se queda; si vuelves a descargar, sigue donde quedó.";
                pintarProgreso();
              }
              pintarPanel();
              var a = ajustes();
              if (!cancelada && a.pendiente && a.pendiente.length) sincronizar(a.pendiente, false, true);
            });
          }
          segundoPlano = true;
          if (ids.length < ACTIVAS && enCola) lanzarSiguientes(reg);
          return Promise.all(ids.map(function (i) { return reg.backgroundFetch.get(i); })).then(function (rs) {
            var bajado = 0, total = 0;
            rs.forEach(function (r) { if (r) { bajado += r.downloaded || 0; total += r.downloadTotal || 0; } });
            progreso = progreso || { hechos: 0, total: 0, bytes: 0, totalBytes: 0, fallos: 0, silencioso: false };
            var totalT = Math.max(totalSP, cola ? cola.total : 0, ids.length), hechas = Math.max(0, totalT - enCola - ids.length);
            totalSP = totalT;
            // Avance en bytes sobre el total: tandas terminadas + lo que llevan las que están en marcha.
            var cuentas = null;
            try { cuentas = JSON.parse(localStorage.getItem("kg-sp") || "null"); } catch (e) {}
            var hecho = bajado, totalB = 0;
            if (cuentas) {
              var enColaIds = {};
              (cola ? cola.tandas : []).forEach(function (t) { enColaIds[t.id] = 1; });
              Object.keys(cuentas.tandas).forEach(function (i) {
                if (ids.indexOf(i) === -1 && !enColaIds[i]) hecho += cuentas.tandas[i];
              });
              totalB = cuentas.total;
            } else if (indice) {
              // Descargas lanzadas antes de este cambio: estimar con el peso de los paquetes pendientes.
              var pend = (ajustes().pendiente || []);
              totalB = indice.paquetes.filter(function (p) { return pend.indexOf(p.id) !== -1; }).reduce(function (s, p) { return s + p.bytes; }, 0);
              hecho = totalB * hechas / totalT + bajado;
            }
            // Contar sobre el total de lo elegido (lo que ya estaba guardado antes de lanzar cuenta como hecho).
            if (cuentas && indice) {
              var pend2 = ajustes().pendiente || [];
              var sitio = indice.paquetes.filter(function (p) { return pend2.indexOf(p.id) !== -1; }).reduce(function (s, p) { return s + p.bytes; }, 0);
              if (sitio > totalB) { hecho += sitio - totalB; totalB = sitio; }
            }
            // Los externos se estiman (3 KB c/u): si lo bajado pasa del estimado, el total crece con ello.
            if (totalB && hecho > totalB) totalB = hecho;
            progreso.pct = totalB ? Math.min(99.9999, (hecho / totalB) * 100) : (hechas / totalT) * 100;
            progreso.hechoB = hecho; progreso.totalB = totalB;
            progreso.texto = "En segundo plano: " + progreso.pct.toFixed(4) + " %" + (totalB ? " · " + mb4(hecho) + " de " + mb4(totalB) : "") +
              " · " + (ids.length === 1 ? "tanda " + (hechas + 1) : "tandas " + (hechas + 1) + "–" + (hechas + ids.length)) +
              " de " + totalT + " en marcha, " + hechas + " terminadas. Puedes cerrar esta página.";
            pintarProgreso();
            if (!yaPintadoSP) { yaPintadoSP = true; pintarPanel(); }
          });
        });
      });
    }
    vigilando = setInterval(function () { if (!document.hidden) mirar(); }, 1000);
    mirar();
  }
  function detenerSegundoPlano() {
    return caches.open(META).then(function (cm) { return cm.delete(BASE + "sp-cola"); }).then(registroSW).then(function (reg) {
      return idsSegundoPlano().then(function (ids) {
        return Promise.all(ids.map(function (i) {
          return reg.backgroundFetch.get(i).then(function (r) { return r && r.abort(); });
        }));
      });
    }).catch(function () {});
  }

  // Si una descarga a mano se cortó (página cerrada o recargada), sigue sola al volver. Si la
  // está bajando el navegador en segundo plano, solo se muestra su avance.
  // Limpieza: (1) las páginas guardadas al visitar que ya están en un paquete (quedaban repetidas)
  // y (2) los trazos e imágenes de jsDelivr que ya no usa ningún paquete. Lo demás no se toca.
  var limpiando = false;
  function limpiar() {
    if (limpiando || trabajando || segundoPlano) return Promise.resolve(false);
    limpiando = true;
    return (indice ? Promise.resolve(indice) : leerIndice()).then(function (ind) {
      return caches.open(PAQUETES).then(function (paq) {
        return caches.open("kg-visitas").then(function (vis) {
          return vis.keys().then(function (claves) {
            var n = 0;
            return claves.reduce(function (pr, req) {
              return pr.then(function () {
                return paq.match(req.url).then(function (r) { if (r) { n++; return vis.delete(req); } });
              });
            }, Promise.resolve()).then(function () { return n; });
          });
        });
      }).then(function (repetidas) {
        // Todos los paquetes (no solo los bajados): se borra solo lo que ninguno usa.
        return Promise.all(ind.paquetes.map(function (p) {
          return fetch(BASE + "offline/" + p.id + ".json?kg-sync=" + p.huella, { cache: "no-store" })
            .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
        })).then(function (listas) {
          var usados = {};
          listas.forEach(function (l) { (l.externos || []).forEach(function (u) { usados[u] = 1; }); });
          return caches.open(EXTERNOS).then(function (ext) {
            return ext.keys().then(function (claves) {
              var sobran = claves.filter(function (q) {
                return /^https:\/\/cdn\.jsdelivr\.net\/(npm\/hanzi-writer-data@|gh\/HanakoMatcha\/kanjium-assets)/.test(q.url) && !usados[q.url];
              });
              return Promise.all(sobran.map(function (q) { return ext.delete(q); })).then(function () { return sobran.length; });
            });
          });
        }).then(function (externos) {
          console.info("Kanji Garden: limpieza, " + repetidas + " páginas repetidas y " + externos + " externos sin uso borrados.");
          if (panel && !panel.hidden && !trabajando) pintarPanel();
          return true;
        });
      });
    }).catch(function (e) { console.warn("Kanji Garden: no se pudo limpiar", e); return false; })
      .then(function (r) { limpiando = false; return r; });
  }
  // Cuántos archivos guarda cada caché. Solo cuenta (no lee el contenido, sería muy lento con ~65 000).
  // En «externos» separa los opacos: Chrome les asigna un tamaño inflado al calcular el espacio usado.
  function desglose() {
    // Con decenas de miles de archivos, Chrome no deja ni pedir la lista de claves de una caché
    // («Operation too large»). Entonces se cuenta con las listas de la app (lo que anotó al bajar).
    function contar(nombre) {
      return caches.open(nombre).then(function (c) { return c.keys(); })
        .then(function (k) { return { n: k.length }; }, function () { return null; });
    }
    var ids = indice ? indice.paquetes.map(function (p) { return p.id; }) : [];
    return Promise.all([
      caches.keys(),
      contar(PAQUETES), contar("kg-visitas"), contar(EXTERNOS), contar(META),
      Promise.all(ids.map(function (id) { return leerMeta(id).catch(function () { return {}; }); })),
    ]).then(function (r) {
      var todas = r[0], metas = r[5], enPaq = 0, enExt = 0;
      metas.forEach(function (m) { Object.keys(m || {}).forEach(function (k) { if (k.charAt(0) === "@") enExt++; else enPaq++; }); });
      function fila(nombre, res, estimado) {
        if (res) return nombre + ": " + res.n.toLocaleString();
        return nombre + ": ≈ " + estimado.toLocaleString() + " (según las listas de la app; son demasiados para contarlos directo)";
      }
      var conocidas = [PAQUETES, "kg-visitas", EXTERNOS, META];
      var otras = todas.filter(function (t) { return conocidas.indexOf(t) === -1; });
      return "<b>Archivos guardados por caché</b><br>" + [
        fila("Paquetes descargados", r[1], enPaq),
        fila("Páginas visitadas", r[2], 0),
        fila("Externos (trazos, imágenes, fuentes)", r[3], enExt),
        fila("Listas internas de la app", r[4], ids.length),
      ].join("<br>") + (otras.length ? "<br>Otras cachés: " + otras.map(function (t) { return String(t).replace(/[<>&"]/g, ""); }).join(", ") : "");
    }).catch(function (e) { return "No se pudo contar (" + (e && e.message) + ")."; });
  }
  function reanudarPendiente() {
    var a = ajustes();
    if (trabajando || !a.pendiente || !a.pendiente.length || !navigator.onLine) return;
    Promise.all([idsSegundoPlano(), colaSegundoPlano(), cancelacionSegundoPlano()]).then(function (par) {
      if (par[2]) return;
      if (par[0].length || (par[1] && par[1].tandas.length)) vigilarSegundoPlano();
      else if (!trabajando) sincronizar(a.pendiente, false, true);
    });
  }
  function bajar(tareas) {
    var i = 0, desdeGuardado = 0;
    return caches.open(PAQUETES).then(function (paq) {
      return caches.open(EXTERNOS).then(function (ext) {
        function siguiente() {
          if (i >= tareas.length || detener) return Promise.resolve();
          // Con la página fuera de la pantalla el navegador la congela: se pausa y se guarda lo hecho.
          if (document.hidden) return esperarVisible().then(siguiente);
          var t = tareas[i++];
          var trabajo = t.externo
            ? ext.match(t.externo).then(function (ya) {
                if (ya) return;
                return fetch(t.externo, { mode: "cors" }).then(function (r) { if (r.ok) return ext.put(t.externo, r); throw new Error(r.status); });
              }).then(function () { metas[t.id]["@" + t.externo] = "x"; })
            : fetch(urlDe(t.ruta) + "?kg-sync=" + t.huella, { cache: "no-store" }).then(function (r) {
                if (!r.ok) throw new Error(r.status);
                var tipo = r.headers.get("Content-Type") || "";
                return r.blob().then(function (b) {
                  // Respuesta nueva: sin el rastro de «?kg-sync» ni de redirecciones.
                  return paq.put(clave(urlDe(t.ruta)), new Response(b, { headers: { "Content-Type": tipo } }));
                });
              }).then(function () { metas[t.id][t.ruta] = t.huella; });
          return trabajo.catch(function () { progreso.fallos++; }).then(function () {
            progreso.hechos++;
            progreso.bytes += t.bytes;
            // Cada 100 archivos se guarda lo hecho, para poder seguir si se corta.
            if (++desdeGuardado >= 100) {
              desdeGuardado = 0;
              Object.keys(metas).forEach(function (id) { guardarMeta(id, metas[id]); });
            }
            pintarProgreso();
            return siguiente();
          });
        }
        var hilos = [];
        for (var h = 0; h < SIMULTANEAS; h++) hilos.push(siguiente());
        return Promise.all(hilos);
      });
    });
  }

  // Revisión automática: cada HORAS_ENTRE_REVISIONES, si hay paquetes y conexión. Solo baja lo
  // que cambió desde la última vez. Con datos móviles espera al wifi, salvo que se permita.
  function revisarSolo() {
    var a = ajustes(), ids = Object.keys(a.paquetes);
    if (!ids.length || !navigator.onLine) return;
    if (Date.now() - a.ultimaRevision < HORAS_ENTRE_REVISIONES * 3600000) return;
    if (!a.datosMoviles && enDatosMoviles()) return;
    sincronizar(ids, true);
  }

  function borrarTodo() {
    var a = ajustes();
    a.paquetes = {};
    delete a.pendiente;
    guardarAjustes(a);
    // También lo visitado: así no queda ninguna página vieja; la página se recarga desde la red.
    return detenerSegundoPlano().then(function () {
      return Promise.all([caches.delete(PAQUETES), caches.delete(META), caches.delete("kg-visitas")]);
    }).then(function () { location.reload(); });
  }

  // ------------------------------------------------------------------ interfaz
  var panel = null, aviso = null;

  function colocarBoton() {
    var modo = document.querySelector(".darkmode");
    if (!modo || document.getElementById("kg-offline-btn")) return;
    var b = document.createElement("button");
    b.id = "kg-offline-btn";
    b.type = "button";
    b.title = "Usar sin conexión";
    b.setAttribute("aria-label", "Usar sin conexión");
    b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h11.2L21 7.8V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7.5 3v5h8V3"/><path d="M12.5 5v1"/><rect x="7" y="13" width="10" height="8" rx="1"/></svg>';
    b.addEventListener("click", abrirPanel);
    modo.parentNode.insertBefore(b, modo);
  }

  function abrirPanel() {
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "kg-offline";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-modal", "true");
      panel.setAttribute("data-persist", "");
      panel.addEventListener("click", function (e) { if (e.target === panel) cerrarPanel(); });
      document.body.appendChild(panel);
    }
    panel.hidden = false;
    pintarPanel();
    if (!indice) leerIndice().then(function () { pintarPanel(); }, function () { pintarPanel("No se pudo leer la lista de paquetes (¿sin conexión?)."); });
  }
  function cerrarPanel() { if (panel) panel.hidden = true; }

  var seleccion = null;
  function pintarPanel(error) {
    if (!panel || panel.hidden) return;
    var a = ajustes();
    var h = '<div class="kg-off-caja"><button type="button" class="kg-off-cerrar" aria-label="Cerrar">×</button>' +
      "<h2>📥 Usar sin conexión</h2>" +
      "<p class=\"kg-off-nota\">Lo que descargues se queda en este dispositivo y se pone al día solo cada " + HORAS_ENTRE_REVISIONES +
      " h cuando haya conexión. Lo que visitas también se guarda. Las notas, el editor y el contador necesitan conexión.</p>";
    if (avisoInstalar) h += '<p><button type="button" class="kg-off-btn prim" data-accion="instalar">Instalar como app</button></p>';
    // Acceso al editor: solo si en este dispositivo ya hay una sesión iniciada en él.
    if (haySesionEditor()) h += '<p><a class="kg-off-btn" href="' + BASE + 'editor/">✏️ Abrir el editor</a> <small>(necesita conexión)</small></p>';
    if (typeof error === "string") h += '<p class="kg-off-mal">' + error + "</p>";
    if (!indice) h += "<p>Cargando paquetes…</p>";
    else {
      h += '<ul class="kg-off-lista">';
      // Lo marcado se recuerda mientras el panel se repinta (el avance lo repinta a menudo).
      if (!seleccion) {
        seleccion = {};
        // Marcados: lo ya descargado y lo que se está bajando.
        var pend = a.pendiente || [];
        indice.paquetes.forEach(function (p) { seleccion[p.id] = !!a.paquetes[p.id] || pend.indexOf(p.id) !== -1 || p.id === "base"; });
      }
      var todos = indice.paquetes.every(function (p) { return seleccion[p.id]; });
      indice.paquetes.forEach(function (p) {
        var tiene = a.paquetes[p.id];
        var estado = tiene ? (tiene.huella === p.huella ? "✓ descargado" : "↻ hay cambios") : "";
        h += '<li><label><input type="checkbox" value="' + p.id + '"' + (seleccion[p.id] || p.id === "base" ? " checked" : "") + (p.id === "base" ? " disabled" : "") + ">" +
          "<span><b>" + p.nombre + "</b> · " + mb(p.bytes) + (estado ? ' <span class="kg-off-estado">' + estado + "</span>" : "") +
          "<br><small>" + p.descripcion + "</small></span></label></li>";
      });
      h += "</ul>";
      h += '<label class="kg-off-opcion"><input type="checkbox" data-ajuste="datosMoviles"' + (a.datosMoviles ? " checked" : "") +
        "> Actualizar también con datos móviles <small>(si no, esperan al wifi; con datos siempre te pregunta antes cuántos MB va a bajar)</small></label>";
      h += '<label class="kg-off-opcion"><input type="checkbox" data-ajuste="enSegundoPlano"' + (a.enSegundoPlano ? " checked" : "") +
        "> Bajar en segundo plano <small>(puedes cerrar la página, pero va mucho más lento; si no, baja aquí más rápido con la página abierta y la pantalla encendida)</small></label>";
      h += '<div class="kg-off-acciones">' +
        '<button type="button" class="kg-off-btn prim" data-accion="bajar"' + (trabajando || segundoPlano ? " disabled" : "") + ">Descargar seleccionados</button>" +
        '<button type="button" class="kg-off-btn" data-accion="marcar"' + (trabajando || segundoPlano ? " disabled" : "") + ">" + (todos ? "Desmarcar todo" : "Marcar todo") + "</button>" +
        (segundoPlano ? '<button type="button" class="kg-off-btn prim" data-accion="aqui">⚡ Seguir en esta página (más rápido)</button>' : "") +
        (trabajando || segundoPlano ? '<button type="button" class="kg-off-btn peligro" data-accion="detener">⏹ Detener la descarga</button>' : "") +
        '<button type="button" class="kg-off-btn" data-accion="visitas"' + (trabajando || segundoPlano ? " disabled" : "") + ">Borrar lo visitado</button>" +
        '<button type="button" class="kg-off-btn peligro" data-accion="borrar"' + (trabajando || segundoPlano ? " disabled" : "") + ">Borrar lo descargado</button>" +
        "</div>";
      if (a.ultimaRevision) h += '<p class="kg-off-nota">Última revisión: ' + new Date(a.ultimaRevision).toLocaleString() + "</p>";
    }
    h += '<div class="kg-off-progreso"></div><p class="kg-off-nota kg-off-espacio"></p>' +
      '<p class="kg-off-nota"><button type="button" class="kg-off-btn" data-accion="desglose">Ver desglose por caché</button></p>' +
      '<div class="kg-off-nota kg-off-desglose" style="overflow-wrap:anywhere"></div></div>';
    // Al repintar, la caja conserva por dónde ibas (si no, salta arriba cada vez).
    var cajaVieja = panel.querySelector(".kg-off-caja"), desplazado = cajaVieja ? cajaVieja.scrollTop : 0;
    panel.innerHTML = h;
    if (desplazado) panel.querySelector(".kg-off-caja").scrollTop = desplazado;
    pintarProgreso();
    if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(function (e) {
      var n = panel.querySelector(".kg-off-espacio");
      var completo = indice ? indice.paquetes.reduce(function (s, p) { return s + p.bytes; }, 0) : 0;
      if (n && e.quota) n.textContent = "Espacio usado: " + mb4(e.usage || 0) + (completo ? " · el sitio completo pesa " + mb4(completo) : "") +
        " · tu teléfono deja usar hasta " + mb(e.quota) + ".";
    });
    panel.querySelector(".kg-off-cerrar").onclick = cerrarPanel;
    panel.querySelectorAll(".kg-off-lista input").forEach(function (c) {
      c.onchange = function () { seleccion[c.value] = c.checked; pintarPanel(); };
    });
    panel.querySelectorAll("[data-ajuste]").forEach(function (c) {
      c.onchange = function () { var x = ajustes(); x[c.getAttribute("data-ajuste")] = c.checked; guardarAjustes(x); };
    });
    panel.querySelectorAll("[data-accion]").forEach(function (b) {
      b.onclick = function () {
        var acc = b.getAttribute("data-accion");
        if (acc === "detener") {
          detener = true; b.disabled = true; b.textContent = "Deteniendo…";
          if (segundoPlano) {
            detenerSegundoPlano().then(function () {
              var a = ajustes(); delete a.pendiente; guardarAjustes(a);
              if (vigilando) { clearInterval(vigilando); vigilando = null; }
              segundoPlano = false;
              progreso.texto = "Detenido. Lo que ya bajó se queda; si vuelves a descargar, sigue donde quedó.";
              pintarProgreso(); pintarPanel();
            });
          }
          return;
        }
        if (acc === "aqui") {
          // Cancela las tandas del navegador (sin marcarlo como cancelado) y sigue aquí con lo que falta.
          b.disabled = true; b.textContent = "Pasando a esta página…";
          if (vigilando) { clearInterval(vigilando); vigilando = null; }
          var pendAqui = ajustes().pendiente || [];
          caches.open(META).then(function (cm) { return cm.put(BASE + "sp-pasar", new Response("1")); })
            .then(detenerSegundoPlano)
            .then(function () { return new Promise(function (r) { setTimeout(r, 2000); }); })
            .then(function () { return caches.open(META); })
            .then(function (cm) { return Promise.all([cm.delete(BASE + "sp-cancelada"), cm.delete(BASE + "sp-pasar")]); })
            .then(function () {
              segundoPlano = false; totalSP = 0; yaPintadoSP = false;
              if (progreso) delete progreso.pct;
              try { localStorage.removeItem("kg-sp"); } catch (e) {}
              var a = ajustes(); a.pendiente = pendAqui; a.enSegundoPlano = false; guardarAjustes(a);
              sincronizar(pendAqui, false, true);
            });
          return;
        }
        if (acc === "instalar" && avisoInstalar) { avisoInstalar.prompt(); avisoInstalar = null; return; }
        if (acc === "desglose") {
          b.disabled = true; b.textContent = "Contando…";
          desglose().then(function (html) {
            var d = panel.querySelector(".kg-off-desglose"); if (d) d.innerHTML = html;
            b.disabled = false; b.textContent = "Actualizar desglose";
          });
          return;
        }
        if (acc === "visitas") {
          // Solo la caché de páginas visitadas: no toca lo descargado, ni la sesión, ni las notas (están en Supabase).
          if (!confirm("¿Borrar las páginas visitadas guardadas en este dispositivo? Lo descargado y tus notas no se tocan.")) return;
          b.disabled = true;
          caches.open("kg-visitas").then(function (c) { return c.keys().then(function (k) { return caches.delete("kg-visitas").then(function () { return k.length; }); }); })
            .then(function (n) {
              progreso = { hechos: 0, total: 0, bytes: 0, totalBytes: 0, fallos: 0, silencioso: true,
                texto: "✓ Borradas " + n.toLocaleString() + " páginas visitadas. Lo descargado y tus notas siguen igual." };
              pintarPanel();
            }).catch(function () { b.disabled = false; });
          return;
        }
        if (acc === "borrar") { if (confirm("¿Borrar todo lo descargado de este dispositivo?")) borrarTodo(); return; }
        if (acc === "marcar") {
          var marcar = !indice.paquetes.every(function (p) { return seleccion[p.id]; });
          indice.paquetes.forEach(function (p) { seleccion[p.id] = marcar || p.id === "base"; });
          pintarPanel();
          return;
        }
        var ids = indice.paquetes.filter(function (p) { return seleccion[p.id]; }).map(function (p) { return p.id; });
        if (ids.indexOf("base") === -1) ids.unshift("base");
        var total = indice.paquetes.filter(function (p) { return ids.indexOf(p.id) !== -1; }).reduce(function (s, p) { return s + p.bytes; }, 0);
        var aviso = "Se descargarán hasta " + mb(total) +
          ". En Chrome sigue aunque cierres la página; en otros navegadores, déjala abierta (si se corta, sigue donde quedó). ¿Seguir?";
        // Con datos móviles la pregunta llega después, ya con lo que de verdad falta por bajar.
        if (!enDatosMoviles() && total > 30 * 1048576 && !confirm(aviso)) return;
        sincronizar(ids, false);
      };
    });
  }

  function pintarProgreso() {
    if (!progreso) return;
    var p = progreso;
    var pct = p.pct != null ? p.pct
      : p.totalBytes && trabajando ? Math.min(100, (p.bytes / p.totalBytes) * 100)
      : p.total ? (p.hechos / p.total) * 100 : (trabajando ? 0 : 100);
    // En la página también se cuenta sobre el total de lo elegido (lo ya guardado cuenta como hecho).
    var ya = 0;
    if (trabajando && !segundoPlano && p.totalBytes && indice) {
      var pend = ajustes().pendiente || [];
      var sitio = indice.paquetes.filter(function (q) { return pend.indexOf(q.id) !== -1; }).reduce(function (s, q) { return s + q.bytes; }, 0);
      if (sitio > p.totalBytes) { ya = sitio - p.totalBytes; pct = Math.min(100, ((ya + p.bytes) / sitio) * 100); }
    }
    var txt = p.texto + (p.total && trabajando && !segundoPlano ? " " + pct.toFixed(4) + " % · " + p.hechos.toLocaleString() + " / " + p.total.toLocaleString() + " archivos por bajar · " + mb4(ya + p.bytes) + " de " + mb4(ya + p.totalBytes) : "");
    var vel = velocidad(segundoPlano ? p.hechoB : p.bytes, segundoPlano ? p.totalB : p.totalBytes);
    if (vel && (trabajando || segundoPlano)) {
      var cola = " Puedes cerrar esta página.";
      txt = txt.slice(-cola.length) === cola ? txt.slice(0, -cola.length).replace(/\.$/, "") + " · " + vel + "." + cola : txt + " · " + vel;
    }
    if (panel && !panel.hidden) {
      var caja = panel.querySelector(".kg-off-progreso");
      if (caja) caja.innerHTML = '<div class="kg-off-barra"><span style="width:' + pct + '%"></span></div><p class="kg-off-nota">' + txt + "</p>";
    }
    // Aviso pequeño abajo mientras trabaja con el panel cerrado (no en las revisiones silenciosas sin cambios).
    if (!aviso) {
      aviso = document.createElement("div");
      aviso.id = "kg-offline-aviso";
      aviso.setAttribute("data-persist", "");
      aviso.addEventListener("click", abrirPanel);
      document.body.appendChild(aviso);
    }
    var mostrar = segundoPlano || (trabajando && (!p.silencioso || p.total > 0)) || (!trabajando && !p.silencioso && p.total > 0);
    aviso.hidden = !mostrar || (panel && !panel.hidden);
    aviso.textContent = "📥 " + (trabajando && p.total ? pct.toFixed(4) + " % · " : "") + p.texto + (vel && (trabajando || segundoPlano) ? " · " + vel : "");
    if (!trabajando && !segundoPlano && mostrar) setTimeout(function () { if (!trabajando && !segundoPlano) aviso.hidden = true; }, 8000);
  }

  var css = document.createElement("style");
  css.setAttribute("data-persist", ""); // que sobreviva a la navegación de Quartz
  css.textContent =
    "#kg-atras{position:fixed;left:14px;bottom:calc(14px + env(safe-area-inset-bottom,0px));z-index:60;width:46px;height:46px;border-radius:50%;" +
    "border:1px solid var(--lightgray);background:var(--light);color:var(--darkgray);font-size:1.35rem;line-height:1;cursor:pointer;" +
    "box-shadow:0 2px 10px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center}" +
    "#kg-atras[hidden]{display:none}#kg-atras:hover{border-color:var(--secondary);color:var(--secondary)}" +
    "@media print{#kg-atras{display:none}}" +
    "#kg-offline-btn{background:none;border:none;cursor:pointer;padding:0 6px;height:32px;display:inline-flex;align-items:center;justify-content:center;vertical-align:top;color:var(--darkgray);border-radius:8px}" +
    "#kg-offline-btn:hover{color:var(--secondary)}" +
    "#kg-offline{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:12px}" +
    "#kg-offline[hidden]{display:none}" +
    ".kg-off-caja{position:relative;background:var(--light);color:var(--dark);border:1px solid var(--lightgray);border-radius:12px;padding:18px 20px;max-width:520px;width:100%;max-height:90vh;overflow:auto;overflow-x:hidden;overflow-wrap:anywhere;box-sizing:border-box;box-shadow:0 10px 40px rgba(0,0,0,.3)}" +
    ".kg-off-caja h2{margin:0 0 .4rem;font-size:1.2rem}" +
    ".kg-off-cerrar{position:absolute;top:8px;right:10px;background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--gray)}" +
    ".kg-off-nota{font-size:.82rem;color:var(--gray);margin:.4rem 0}" +
    ".kg-off-mal{color:#d33}" +
    ".kg-off-lista{list-style:none;padding:0;margin:.6rem 0}" +
    ".kg-off-lista li{margin:.35rem 0}" +
    ".kg-off-lista label{display:flex;gap:10px;align-items:flex-start;cursor:pointer}" +
    ".kg-off-lista input{margin-top:.3rem}" +
    ".kg-off-lista small{color:var(--gray)}" +
    ".kg-off-estado{color:var(--secondary);font-size:.8rem}" +
    ".kg-off-opcion{display:flex;gap:8px;align-items:center;font-size:.88rem;margin:.4rem 0}" +
    ".kg-off-acciones{display:flex;gap:8px;flex-wrap:wrap;margin:.6rem 0}" +
    ".kg-off-btn{font:inherit;font-size:.88rem;padding:6px 14px;border-radius:8px;cursor:pointer;display:inline-block;text-decoration:none;border:1px solid var(--lightgray);background:transparent;color:var(--darkgray)}" +
    ".kg-off-btn.prim{border-color:var(--secondary);color:var(--secondary);font-weight:600}" +
    ".kg-off-btn.peligro{color:#d33}" +
    ".kg-off-btn:disabled{opacity:.5;cursor:default}" +
    ".kg-off-barra{height:8px;border-radius:4px;background:var(--lightgray);overflow:hidden;margin-top:.6rem}" +
    ".kg-off-barra span{display:block;height:100%;background:var(--secondary);transition:width .3s}" +
    "#kg-offline-aviso{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:999;max-width:92vw;" +
    "background:var(--light);color:var(--dark);border:1px solid var(--secondary);border-radius:999px;padding:6px 14px;font-size:.82rem;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.2)}" +
    "#kg-offline-aviso[hidden]{display:none}";
  document.head.appendChild(css);

  // Flecha «atrás» en la app instalada: sin barra del navegador no hay cómo volver. Solo aparece
  // en modo app (standalone) y cuando hay a dónde volver.
  var atras = null;
  function enApp() {
    return (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  }
  function ponerAtras() {
    if (!enApp()) return;
    if (!atras) {
      atras = document.createElement("button");
      atras.id = "kg-atras"; atras.type = "button";
      atras.setAttribute("data-persist", "");
      atras.setAttribute("aria-label", "Atrás"); atras.title = "Atrás";
      atras.textContent = "←";
      atras.addEventListener("click", function () { history.back(); });
    }
    if (!atras.isConnected) document.body.appendChild(atras);
    atras.hidden = history.length <= 1;
  }

  function alNavegar() { colocarBoton(); ponerAtras(); }
  document.addEventListener("nav", alNavegar);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", alNavegar);
  else alNavegar();
  window.addEventListener("online", function () { setTimeout(function () { reanudarPendiente(); revisarSolo(); }, 3000); });
  // Al salir o esconder la página, se guarda lo ya bajado para no repetirlo al seguir.
  function guardarAvance() { if (trabajando) Object.keys(metas).forEach(function (id) { guardarMeta(id, metas[id]); }); }
  window.addEventListener("pagehide", guardarAvance);
  document.addEventListener("visibilitychange", function () { if (document.hidden) guardarAvance(); });
  setTimeout(reanudarPendiente, 2000);
  // Una vez por versión de la limpieza: quitar lo repetido o ya sin uso que dejaron descargas anteriores.
  setTimeout(function () {
    try { if (localStorage.getItem("kg-limpieza") === "1") return; } catch (e) { return; }
    if (trabajando || segundoPlano || !Object.keys(ajustes().paquetes).length) return;
    limpiar().then(function (hecho) { if (hecho) try { localStorage.setItem("kg-limpieza", "1"); } catch (e) {} });
  }, 8000);
  setTimeout(revisarSolo, 5000);
})();
