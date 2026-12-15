// Reconocimiento de escritura sin conexión para Kanji Garden, con KanjiCanvas
// (https://github.com/asdfjkl/kanjicanvas, MIT, © Dominik Klein y Seth Clydesdale).
// Recibe los trazos en el formato de Google Input Tools ([[xs], [ys], [tiempos]]) y el ancho del
// lienzo; devuelve una promesa con la lista de candidatos (unos 2 200 kanji comunes).
(function () {
  "use strict";
  var aqui = document.currentScript ? document.currentScript.src.replace(/[^/]*$/, "") : "";
  function cargar(src) {
    return new Promise(function (ok, mal) {
      var s = document.createElement("script");
      s.src = src; s.onload = ok; s.onerror = function () { mal(new Error("no se pudo cargar " + src)); };
      document.head.appendChild(s);
    });
  }
  var listo = null;
  window.KGReconocerLocal = function (trazos, ancho) {
    if (!listo) listo = cargar(aqui + "kanji-canvas.min.js").then(function () { return cargar(aqui + "patrones.js"); });
    listo.catch(function () { listo = null; });
    return listo.then(function () {
      var K = window.KanjiCanvas, f = 256 / (ancho || 256);
      K.recordedPattern_kg = trazos.map(function (s) {
        return s[0].map(function (x, i) { return [x * f, s[1][i] * f]; });
      });
      var mn = K.momentNormalize("kg"), rasgos = K.extractFeatures(mn, 20.);
      var lista = K.fineClassification(rasgos, K.coarseClassification(rasgos));
      return String(lista || "").trim().split(/\s+/).filter(Boolean);
    });
  };
})();
