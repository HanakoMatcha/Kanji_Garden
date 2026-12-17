// Barra de formato del editor del blog (la misma que el editor de Vorágine Literaria):
// negrita, colores, títulos, citas con cinta washi (❝), recuadros (▣), listas, notas al pie,
// enlaces, vista en vivo lado a lado (◧) y vista previa (👁).
// Uso: HerramientasMD.montar(textarea, { subirImagen: function (f, area, aviso) {…}, clave, apilado }).
//   clave: nombre en localStorage para recordar la vista en vivo; apilado: la vista va debajo
//   del texto, no al lado (para cajas angostas, como las notas de la autora en las fichas).
// Las cintas y notas adhesivas se ven con cuaderno.css; los colores, con formato.css
// (deploy.yml los copia junto al editor y los añade al sitio, solo para el blog).
// Necesita marked y DOMPurify (los carga el editor).
(function () {
  function el(tag, attrs, hijos) {
    var n = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === "texto") n.textContent = attrs[k];
      else if (k.indexOf("on") === 0) n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) n.setAttribute(k, attrs[k]);
    }
    (hijos || []).forEach(function (h) { if (h) n.appendChild(typeof h === "string" ? document.createTextNode(h) : h); });
    return n;
  }

  function envolver(area, antes, despues, ejemplo) {
    var ini = area.selectionStart, fin = area.selectionEnd, v = area.value;
    if (v.slice(ini - antes.length, ini) === antes && v.slice(fin, fin + despues.length) === despues) {
      area.setRangeText(v.slice(ini, fin), ini - antes.length, fin + despues.length, "select");
    } else if (v.slice(ini, fin).indexOf(antes) === 0 && v.slice(ini, fin).slice(-despues.length) === despues && fin - ini >= antes.length + despues.length) {
      area.setRangeText(v.slice(ini + antes.length, fin - despues.length), ini, fin, "select");
    } else {
      var sel = v.slice(ini, fin) || ejemplo;
      area.setRangeText(antes + sel + despues, ini, fin, "end");
      area.setSelectionRange(ini + antes.length, ini + antes.length + sel.length);
    }
    area.focus();
  }

  // Como envolver(), pero si la selección abarca varias líneas marca cada una por separado
  // y deja fuera los prefijos de Markdown (### , > , - , 1. ). Así un resaltado sobre un
  // título queda «### ==26 de febrero==» y no «==### …» (que no funciona).
  var PREFIJO_MD = /^(\s*(?:#{1,6}\s+|>\s*(?:\[![^\]]*\][+-]?\s*)?|[-*+]\s+|\d+[.)]\s+)*)/;
  function envolverLineas(area, antes, despues, ejemplo) {
    var ini = area.selectionStart, fin = area.selectionEnd, v = area.value;
    var sel = v.slice(ini, fin);
    if (sel.indexOf("\n") === -1) {
      // Una sola línea: si la selección incluye el prefijo (p. ej. «### Título»), se salta.
      var m = PREFIJO_MD.exec(sel)[0];
      if (m && m.length < sel.length && (ini === 0 || v[ini - 1] === "\n")) area.setSelectionRange(ini + m.length, fin);
      return envolver(area, antes, despues, ejemplo);
    }
    var ls = sel.split("\n");
    var marcadas = ls.every(function (x) {
      var r = x.slice(PREFIJO_MD.exec(x)[0].length).trim();
      return !r || (r.indexOf(antes) === 0 && r.slice(-despues.length) === despues);
    });
    var nuevo = ls.map(function (x) {
      var p = PREFIJO_MD.exec(x)[0], r = x.slice(p.length);
      var esp = /\s*$/.exec(r)[0], cuerpo = r.slice(0, r.length - esp.length);
      if (!cuerpo.trim() || /^(-{3,}|\*{3,})$/.test(cuerpo.trim())) return x;
      if (marcadas) return p + cuerpo.slice(antes.length, cuerpo.length - despues.length) + esp;
      return p + antes + cuerpo + despues + esp;
    }).join("\n");
    area.setRangeText(nuevo, ini, fin, "select");
    area.focus();
  }

  // Resaltado o color de letra con clase: <mark class="hl-rosa">…</mark>, <span class="tx-rosa">…</span>.
  // Mismos nombres que formato.css: pastel en modo claro, neón en modo oscuro.
  var COLORES = ["amarillo", "naranja", "rojo", "rosa", "morado", "azul", "turquesa", "verde"];
  var TIPOS = {
    hl:  { etiqueta: "mark", ejemplo: "texto resaltado" },
    tx:  { etiqueta: "span", ejemplo: "texto en color" },
    sub: { etiqueta: "u",    ejemplo: "texto subrayado" }
  };
  // color: nombre, "" (sin color: ==resaltado== o <u>subrayado</u>) o null (quitar).
  function colorear(area, tipo, color) {
    var etiqueta = TIPOS[tipo].etiqueta;
    var ini = area.selectionStart, fin = area.selectionEnd, v = area.value;
    var abre = new RegExp("<" + etiqueta + ' class="' + tipo + '-[a-z]+">$'), cierra = "</" + etiqueta + ">";
    var antes = v.slice(Math.max(0, ini - 40), ini), m = abre.exec(antes);
    // Ya tiene un color de ese tipo: se cambia o, con «Quitar», se quita.
    if (m && v.slice(fin, fin + cierra.length) === cierra) {
      var a = ini - m[0].length;
      if (!color) { area.setRangeText(v.slice(ini, fin), a, fin + cierra.length, "select"); area.focus(); return; }
      area.setRangeText("<" + etiqueta + ' class="' + tipo + "-" + color + '">', a, ini, "end");
      area.setSelectionRange(a + ("<" + etiqueta + ' class="' + tipo + "-" + color + '">').length, a + ("<" + etiqueta + ' class="' + tipo + "-" + color + '">').length + (fin - ini));
      area.focus();
      return;
    }
    if (color === null) {
      // Quitar formas sin clase: ==…== o <u>…</u>
      if (tipo === "hl" && v.slice(ini - 2, ini) === "==" && v.slice(fin, fin + 2) === "==") return envolver(area, "==", "==", "");
      if (tipo === "sub" && v.slice(ini - 3, ini) === "<u>" && v.slice(fin, fin + 4) === "</u>") return envolver(area, "<u>", "</u>", "");
      return;
    }
    if (color === "") {
      if (tipo === "hl") return envolverLineas(area, "==", "==", TIPOS.hl.ejemplo);
      if (tipo === "sub") return envolverLineas(area, "<u>", "</u>", TIPOS.sub.ejemplo);
      return;
    }
    envolverLineas(area, "<" + etiqueta + ' class="' + tipo + "-" + color + '">', cierra, TIPOS[tipo].ejemplo);
  }
  function menuColores(area, tipo, icono, titulo) {
    var paleta = el("div", { class: "paleta", role: "menu" });
    var abrir = el("button", { type: "button", title: titulo, "aria-label": titulo, "aria-haspopup": "true" }, [icono]);
    function cerrar() { paleta.classList.remove("abierta"); }
    abrir.addEventListener("mousedown", function (e) { e.preventDefault(); }); // no perder la selección del texto
    abrir.addEventListener("click", function () {
      document.querySelectorAll(".paleta.abierta").forEach(function (p) { if (p !== paleta) p.classList.remove("abierta"); });
      paleta.classList.toggle("abierta");
    });
    var muestras = el("div", { class: "muestras" });
    COLORES.forEach(function (c) {
      // La muestra usa la misma clase que el texto: se ve pastel o neón según el modo.
      var ej = TIPOS[tipo].etiqueta === "span" ? el("span", { class: "tx-" + c, texto: "A", style: "font-weight:700" })
        : el(TIPOS[tipo].etiqueta, { class: tipo + "-" + c, texto: "Aa" });
      var b = el("button", { type: "button", title: c, "aria-label": c }, [ej]);
      b.addEventListener("mousedown", function (e) { e.preventDefault(); });
      b.addEventListener("click", function () { colorear(area, tipo, c); cerrar(); area.dispatchEvent(new Event("input", { bubbles: true })); });
      muestras.appendChild(b);
    });
    if (tipo !== "tx") {
      var normal = el("button", { type: "button", class: "opcion", texto: tipo === "hl" ? "Amarillo rápido (==texto==)" : "Subrayado sin color" });
      normal.addEventListener("mousedown", function (e) { e.preventDefault(); });
      normal.addEventListener("click", function () { colorear(area, tipo, ""); cerrar(); area.dispatchEvent(new Event("input", { bubbles: true })); });
    }
    var quitar = el("button", { type: "button", class: "opcion", texto: "Quitar " + (tipo === "hl" ? "resaltado" : tipo === "sub" ? "subrayado" : "color") });
    quitar.addEventListener("mousedown", function (e) { e.preventDefault(); });
    quitar.addEventListener("click", function () { colorear(area, tipo, null); cerrar(); area.dispatchEvent(new Event("input", { bubbles: true })); });
    paleta.appendChild(el("div", { class: "titulo-paleta", texto: titulo }));
    paleta.appendChild(muestras);
    if (normal) paleta.appendChild(normal);
    paleta.appendChild(quitar);
    document.addEventListener("click", function (e) { if (!e.target.closest || !e.target.closest(".menu-fmt")) cerrar(); });
    return el("span", { class: "menu-fmt" }, [abrir, paleta]);
  }

  // Recuadros (callouts de Quartz/Obsidian): > [!tipo] Título
  // Citas con cinta washi (cuaderno.css). «Al azar» es la cita normal (> texto): el sitio
  // le pone una de las cinco cintas. Las demás se escriben como > [!cita-tipo].
  var CINTAS = [
    ["rayas", "Rayas rosas", "repeating-linear-gradient(90deg, transparent 0 6px, rgba(255,255,255,.45) 6px 9px), rgba(214,88,156,.45)"],
    ["lunares", "Lunares lavanda", "radial-gradient(circle, rgba(255,255,255,.6) 2px, transparent 2.5px) 0 0 / 9px 9px, rgba(143,98,217,.42)"],
    ["cuadros", "Cuadros salvia", "linear-gradient(90deg, rgba(255,255,255,.5) 50%, transparent 50%) 0 0 / 10px 10px, linear-gradient(rgba(255,255,255,.5) 50%, transparent 50%) 0 0 / 10px 10px, rgba(63,157,87,.4)"],
    ["lisa", "Lisa mostaza", "rgba(212,160,23,.45)"],
    ["diagonales", "Diagonales azules", "repeating-linear-gradient(45deg, transparent 0 5px, rgba(255,255,255,.45) 5px 8px), rgba(79,127,224,.4)"],
    ["sin", "Sin cinta", "none"]
  ];
  // Lo seleccionado o, sin selección, el párrafo del cursor; si está dentro de una cita o un
  // recuadro (> …), el bloque completo. Devuelve sus líneas sin «>» ni cabeceras [!tipo], para
  // convertirlo en otra cita o recuadro sin anidar uno dentro de otro.
  function bloqueDelCursor(area) {
    var l = area.selectionStart !== area.selectionEnd ? lineas(area) : parrafo(area);
    if (!l.texto.trim()) return { vacio: true };
    var v = area.value, ini = l.ini, fin = l.fin;
    if (/^\s*>/.test(l.texto)) {
      while (ini > 0) { var a = v.lastIndexOf("\n", ini - 2) + 1; if (!/^\s*>/.test(v.slice(a, ini - 1))) break; ini = a; }
      while (fin < v.length) { var b = v.indexOf("\n", fin + 1); if (b === -1) b = v.length; if (!/^\s*>/.test(v.slice(fin + 1, b))) break; fin = b; }
    }
    var etiquetas = RECUADROS.map(function (r) { return r[1].replace(/^\S+\s/, ""); }).concat(["Cita destacada"]);
    var cuerpo = [];
    v.slice(ini, fin).split("\n").forEach(function (x, i) {
      x = x.replace(/^(\s*>\s?)+/, "");          // fuera los > (también los de citas anidadas)
      var cab = x.match(/^\[!([\w-]+)\][+-]?[ \t]*(.*)$/);
      if (cab) {                                   // [!cita-…], [!quote] Cita destacada, [!tip] Idea…
        var t = cab[2].trim();
        if (!t || (i === 0 && !/^cita/i.test(cab[1]) && etiquetas.indexOf(t) >= 0)) return;
        x = /^cita/i.test(cab[1]) || i > 0 ? t : "**" + t + "**";
      }
      cuerpo.push(x);
    });
    while (cuerpo.length && !cuerpo[0].trim()) cuerpo.shift();
    while (cuerpo.length && !cuerpo[cuerpo.length - 1].trim()) cuerpo.pop();
    if (!cuerpo.length) return { vacio: true };
    return { ini: ini, fin: fin, cuerpo: cuerpo };
  }
  function menuCitas(area) {
    var paleta = el("div", { class: "paleta paleta-cintas", role: "menu" });
    var abrir = el("button", { type: "button", title: "Cita (con cinta washi)", "aria-label": "Cita", "aria-haspopup": "true" }, ["❝"]);
    abrir.addEventListener("mousedown", function (e) { e.preventDefault(); });
    abrir.addEventListener("click", function () {
      document.querySelectorAll(".paleta.abierta").forEach(function (p) { if (p !== paleta) p.classList.remove("abierta"); });
      paleta.classList.toggle("abierta");
    });
    function opcion(etiqueta, muestra, fn) {
      var chip = el("span", { class: "muestra-cinta" });
      if (muestra) chip.style.background = muestra; else chip.classList.add("sin");
      var b = el("button", { type: "button", class: "opcion" }, [chip, etiqueta]);
      b.addEventListener("mousedown", function (e) { e.preventDefault(); });
      b.addEventListener("click", function () { paleta.classList.remove("abierta"); fn(); area.dispatchEvent(new Event("input", { bubbles: true })); });
      paleta.appendChild(b);
    }
    paleta.appendChild(el("div", { class: "titulo-paleta", texto: "Cita" }));
    // Convierte en cita lo seleccionado o, sin selección, el párrafo donde está el cursor.
    // Si ya era cita, solo le cambia la cinta (sin duplicar la línea [!cita-…]).
    // En una línea vacía, inserta una cita de ejemplo.
    function citar(cinta) {
      var b = bloqueDelCursor(area);
      if (b.vacio) { insertarBloque(area, (cinta ? "> [!cita-" + cinta + "]\n" : "") + "> Escribe aquí la cita."); return; }
      var md = (cinta ? "> [!cita-" + cinta + "]\n" : "") + b.cuerpo.map(function (x) { return x ? "> " + x : ">"; }).join("\n");
      area.setRangeText(md, b.ini, b.fin, "select");
      area.focus();
    }
    opcion("Cinta al azar", "conic-gradient(rgba(214,88,156,.5) 0 25%, rgba(143,98,217,.5) 0 50%, rgba(63,157,87,.45) 0 75%, rgba(79,127,224,.45) 0)", function () { citar(null); });
    CINTAS.forEach(function (c) {
      opcion(c[1], c[2] === "none" ? null : c[2], function () { citar(c[0]); });
    });
    paleta.appendChild(el("div", { class: "ayuda", texto: "Convierte en cita el párrafo donde está el cursor (o lo seleccionado). Si ya es cita, le cambia la cinta." }));
    document.addEventListener("click", function (e) { if (!e.target.closest || !e.target.closest(".menu-fmt")) paleta.classList.remove("abierta"); });
    return el("span", { class: "menu-fmt" }, [abrir, paleta]);
  }

  var RECUADROS = [
    ["note", "📝 Nota"], ["tip", "💡 Idea"], ["info", "ℹ️ Información"],
    ["question", "❓ Pregunta"], ["example", "📎 Ejemplo"], ["warning", "⚠️ Advertencia"], ["danger", "🔥 Importante"]
  ];
  function menuRecuadros(area) {
    var paleta = el("div", { class: "paleta", role: "menu" });
    var abrir = el("button", { type: "button", title: "Recuadro (nota, idea, advertencia…)", "aria-label": "Recuadro", "aria-haspopup": "true" }, ["▣"]);
    abrir.addEventListener("mousedown", function (e) { e.preventDefault(); });
    abrir.addEventListener("click", function () {
      document.querySelectorAll(".paleta.abierta").forEach(function (p) { if (p !== paleta) p.classList.remove("abierta"); });
      paleta.classList.toggle("abierta");
    });
    paleta.appendChild(el("div", { class: "titulo-paleta", texto: "Recuadro" }));
    RECUADROS.forEach(function (r) {
      var b = el("button", { type: "button", class: "opcion", texto: r[1] });
      b.addEventListener("mousedown", function (e) { e.preventDefault(); });
      b.addEventListener("click", function () {
        paleta.classList.remove("abierta");
        // Igual que ❝: convierte lo seleccionado o el párrafo/bloque del cursor, sin anidar.
        var b = bloqueDelCursor(area);
        var titulo = r[1].replace(/^\S+\s/, "");
        var cuerpo = b.vacio ? ["Escribe aquí el contenido."] : b.cuerpo;
        var md = "> [!" + r[0] + "] " + titulo + "\n" + cuerpo.map(function (x) { return x ? "> " + x : ">"; }).join("\n");
        if (b.vacio) insertarBloque(area, md);
        else { area.setRangeText(md, b.ini, b.fin, "select"); area.focus(); }
        area.dispatchEvent(new Event("input", { bubbles: true }));
      });
      paleta.appendChild(b);
    });
    paleta.appendChild(el("div", { class: "ayuda", texto: "Convierte en recuadro el párrafo donde está el cursor (o lo seleccionado); puedes cambiar el título." }));
    document.addEventListener("click", function (e) { if (!e.target.closest || !e.target.closest(".menu-fmt")) paleta.classList.remove("abierta"); });
    return el("span", { class: "menu-fmt" }, [abrir, paleta]);
  }

  function numerar(area) {
    var l = lineas(area);
    var ls = l.texto.split("\n");
    var todas = ls.every(function (x) { return !x.trim() || /^\d+\.\s/.test(x); });
    var n = 0;
    area.setRangeText(ls.map(function (x) {
      if (!x.trim()) return x;
      return todas ? x.replace(/^\d+\.\s/, "") : (++n) + ". " + x.replace(/^[-*+]\s+/, "");
    }).join("\n"), l.ini, l.fin, "select");
    area.focus();
  }

  // Centrar: rodea los párrafos con <div class="centrado"> (las líneas en blanco dejan
  // que el Markdown de dentro siga funcionando). Si ya lo están, lo quita.
  function centrar(area) {
    var v = area.value;
    // Párrafo completo: desde la línea en blanco anterior hasta la siguiente.
    var ini = area.selectionStart, fin = area.selectionEnd;
    var a = v.lastIndexOf("\n\n", Math.max(0, ini - 1)); a = a === -1 ? 0 : a + 2;
    var b = v.indexOf("\n\n", fin); b = b === -1 ? v.length : b;
    var parrafo = v.slice(a, b);
    var A = '<div class="centrado">', C = "</div>";
    var antes = v.slice(0, a).replace(/\s*$/, ""), despues = v.slice(b).replace(/^\s*/, "");
    if (antes.slice(-A.length) === A && despues.indexOf(C) === 0) {
      var a2 = antes.length - A.length, b2 = v.length - despues.length + C.length;
      area.setRangeText(parrafo, a2, b2, "select");
    } else {
      area.setRangeText(A + "\n\n" + parrafo + "\n\n" + C + (b < v.length ? "" : "\n"), a, b, "select");
    }
    area.focus();
  }

  // Nota al pie: [^n] donde está el cursor y «[^n]: » al final del texto, listo para escribir.
  function notaAlPie(area) {
    var v = area.value, n = 1;
    while (v.indexOf("[^" + n + "]") !== -1) n++;
    var pos = area.selectionEnd;
    var marca = "[^" + n + "]";
    var resto = v.slice(0, pos) + marca + v.slice(pos);
    var final = resto.replace(/\s*$/, "") + (/\n\[\^\d+\]: /.test(resto) ? "\n" : "\n\n") + marca + ": ";
    area.value = final;
    area.setSelectionRange(final.length, final.length);
    area.focus();
  }

  // Líneas tocadas por la selección.
  // Párrafo (líneas seguidas sin línea en blanco) donde está el cursor.
  function parrafo(area) {
    var ls = area.value.split("\n"), pos = 0, i = 0;
    while (i < ls.length - 1 && pos + ls[i].length < area.selectionStart) { pos += ls[i].length + 1; i++; }
    if (!ls[i].trim()) return { ini: pos, fin: pos + ls[i].length, texto: ls[i] };
    var a = i, b = i;
    while (a > 0 && ls[a - 1].trim()) a--;
    while (b < ls.length - 1 && ls[b + 1].trim()) b++;
    var ini = ls.slice(0, a).join("\n").length + (a ? 1 : 0);
    var texto = ls.slice(a, b + 1).join("\n");
    return { ini: ini, fin: ini + texto.length, texto: texto };
  }
  function lineas(area) {
    var v = area.value;
    var ini = v.lastIndexOf("\n", area.selectionStart - 1) + 1;
    var fin = v.indexOf("\n", area.selectionEnd);
    if (fin === -1) fin = v.length;
    return { ini: ini, fin: fin, texto: v.slice(ini, fin) };
  }

  // A+ / A−: texto normal ↔ ### ↔ ## ↔ #
  function cambiarTitulo(area, dir) {
    var l = lineas(area);
    var nuevo = l.texto.split("\n").map(function (linea) {
      var m = /^(#{1,6})\s+/.exec(linea);
      var nivel = m ? m[1].length : 0, resto = m ? linea.slice(m[0].length) : linea;
      if (dir > 0) nivel = nivel === 0 ? 3 : Math.max(1, nivel - 1);
      else nivel = nivel === 0 ? 0 : (nivel >= 3 ? 0 : nivel + 1);
      return nivel ? "#".repeat(nivel) + " " + resto : resto;
    }).join("\n");
    area.setRangeText(nuevo, l.ini, l.fin, "select");
    area.focus();
  }

  function prefijo(area, p) {
    var l = lineas(area);
    var ls = l.texto.split("\n");
    var todas = ls.every(function (x) { return x.indexOf(p) === 0; });
    area.setRangeText(ls.map(function (x) { return todas ? x.slice(p.length) : p + x; }).join("\n"), l.ini, l.fin, "select");
    area.focus();
  }

  function enlace(area) {
    var ini = area.selectionStart, fin = area.selectionEnd;
    var url = prompt("Dirección del enlace (https://…) o ficha del jardín (p. ej. kanji/日):", "https://");
    if (!url || url === "https://") return;
    var txt = area.value.slice(ini, fin) || "texto del enlace";
    var md = /^https?:\/\//.test(url) ? "[" + txt + "](" + url + ")" : "[[" + url + (area.value.slice(ini, fin) ? "|" + txt : "") + "]]";
    area.setRangeText(md, ini, fin, "end");
    area.focus();
  }

  function insertarBloque(area, md) {
    var ini = area.selectionStart, fin = area.selectionEnd, antes = area.value.slice(0, ini);
    var pre = antes && !/\n\n$/.test(antes) ? (/\n$/.test(antes) ? "\n" : "\n\n") : "";
    area.setRangeText(pre + md + "\n\n", ini, fin, "end");
    area.dispatchEvent(new Event("input", { bubbles: true }));
    area.focus();
  }

  // Aplica fn solo fuera de los bloques de código ``` (p. ej. un diagrama Mermaid con «==>»).
  function fueraDeCodigo(md, fn) {
    return String(md).split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$)/m).map(function (parte, i) { return i % 2 ? parte : fn(parte); }).join("");
  }
  // Vista previa: las citas y recuadros > [!tipo] toman la forma de los de Quartz
  // (blockquote.callout[data-callout]) para que cuaderno.css les ponga su cinta o su nota adhesiva.
  function decorarRecuadros(vista) {
    vista.querySelectorAll("[data-recuadro]").forEach(function (m) {
      var bq = m.closest("blockquote");
      if (!bq || bq.classList.contains("callout")) return;
      var tipo = m.getAttribute("data-recuadro");
      bq.classList.add("callout", tipo);
      bq.setAttribute("data-callout", tipo);
      if (/^cita/.test(tipo)) {
        // El \u200b evita que marked lea la marca como bloque HTML (se tragaría la línea siguiente).
        var ant = m.previousSibling, sig = m.nextSibling;
        if (ant && ant.nodeType === 3) ant.textContent = ant.textContent.replace(/\u200b$/, "");
        m.remove();
        if (sig && sig.nodeType === 3) sig.textContent = sig.textContent.replace(/^\s+/, "");
        else if (sig && sig.nodeName === "BR") sig.remove();
      }
    });
  }
  function previsualizar(md) {
    var html = window.marked ? marked.parse(fueraDeCodigo(md, function (md) { return md
      .replace(/^(>\s*)\[!([\w-]+)\][+-]?[ \t]*(.*)$/gm, function (_, p, tipo, t) { return /^cita(-|$)/i.test(tipo) ? p + '\u200b<span data-recuadro="' + tipo.toLowerCase() + '"></span>' : p + '<span class="callout-tipo" data-recuadro="' + tipo.toLowerCase() + '">' + (t || tipo) + "</span>"; })
      .replace(/\[\^(\d+)\](?!:)/g, "<sup>$1</sup>")
      .replace(/^\[\^(\d+)\]:\s*/gm, "<sup>$1</sup> ")
      .replace(/==([^=\n]+)==/g, "<mark>$1</mark>")
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '<span class="wikilink">$2</span>')
      .replace(/\[\[([^\]]+)\]\]/g, '<span class="wikilink">$1</span>'); })) : "<pre>" + md.replace(/</g, "&lt;") + "</pre>";
    return window.DOMPurify ? DOMPurify.sanitize(html) : html.replace(/<script[\s\S]*?<\/script>/gi, "");
  }


  // Misma versión que usa Quartz al compilar (y cuenta.js en la vista en vivo).
  var MERMAID = "https://cdnjs.cloudflare.com/ajax/libs/mermaid/11.4.0/mermaid.esm.min.mjs", mermaidMod = null;
  function dibujarMermaid(cont) {
    var bloques = cont.querySelectorAll("pre > code.language-mermaid");
    if (!bloques.length) return;
    var nodos = Array.prototype.map.call(bloques, function (code) {
      var div = document.createElement("div");
      div.className = "mermaid";
      div.textContent = code.textContent;
      code.parentNode.replaceWith(div);
      return div;
    });
    (mermaidMod || (mermaidMod = import(MERMAID))).then(function (m) {
      var oscuro = document.documentElement.getAttribute("data-theme") === "dark";
      m.default.initialize({ startOnLoad: false, securityLevel: "strict", theme: oscuro ? "dark" : "default" });
      return m.default.run({ nodes: nodos });
    }).catch(function (e) {
      mermaidMod = null;
      nodos.forEach(function (n) {
        if (n.querySelector("svg")) return;
        var aviso = document.createElement("p");
        aviso.className = "estado mal";
        aviso.textContent = "No se pudo dibujar el diagrama: " + String((e && e.message) || e).slice(0, 200);
        n.insertAdjacentElement("afterend", aviso);
      });
    });
  }


  // ------------------------------------------------------------- montaje
  var CSS = `
  .herramientas { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; margin: 14px 0 6px; padding: 6px; border: 1px solid var(--lightgray); border-radius: 8px; position: sticky; top: 0; background: var(--light); z-index: 2; }
  .herramientas button { font: inherit; font-size: .95rem; min-width: 34px; height: 32px; padding: 0 8px; border-radius: 6px; border: 1px solid transparent; background: transparent; color: var(--darkgray); cursor: pointer; }
  .herramientas button:hover { border-color: var(--lightgray); background: var(--highlight); }
  .herramientas button[aria-pressed="true"] { border-color: var(--secondary); color: var(--secondary); }
  .herramientas .sep { width: 1px; height: 22px; background: var(--lightgray); margin: 0 4px; }
  .herramientas .estado { margin-left: auto; }
  .vista { min-height: 55vh; border: 1px solid var(--lightgray); border-radius: 8px; padding: 6px 18px; background: var(--light); overflow-wrap: anywhere; }
  .vista h1, .vista h2, .vista h3, .vista h4 { font-family: "EB Garamond", Garamond, Georgia, serif; color: var(--dark); }
  .vista img { max-width: 100%; height: auto; }
  body.modo-vivo .envoltorio { max-width: 1640px; }
  @media (min-width: 861px) { body.modo-vivo .rejilla { grid-template-columns: 250px minmax(0, 1fr); } }
  .edicion.en-vivo { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px; align-items: start; }
  .edicion.en-vivo .md-texto, .edicion.en-vivo .vista { height: 75vh; min-height: 0; resize: none; overflow-y: auto; }
  .edicion.en-vivo .vista { padding-top: 1.2rem; }
  .vista blockquote { border-left: 3px solid var(--secondary); margin-left: 0; padding-left: 12px; }
  .vista .callout-tipo { font-weight: 600; color: var(--secondary); }
  .vista .callout { --color: #448aff; }
  .vista .callout.info, .vista .callout.todo, .vista .callout.abstract { --color: #00b8d4; }
  .vista .callout.tip, .vista .callout.success { --color: #00bfa5; }
  .vista .callout.question, .vista .callout.warning { --color: #ff9100; }
  .vista .callout.danger, .vista .callout.failure, .vista .callout.bug { --color: #ff5252; }
  .vista .callout.example { --color: #7c4dff; }
  .vista .callout.quote { --color: #9e9e9e; }
  .vista .callout > :first-child { margin-top: 0; }
  .vista .callout > :last-child { margin-bottom: 0; }
  .vista .callout .callout-tipo { display: block; color: var(--color); margin-bottom: .2rem; }
  .muestra-cinta { display: inline-block; width: 2.2em; height: .9em; margin-right: .5em; vertical-align: -.1em; border-radius: 2px; }
  .muestra-cinta.sin { border: 1px dashed var(--gray); }
  .paleta-cintas { min-width: 13.5rem; }
  .paleta-cintas .opcion { white-space: nowrap; }
  .menu-fmt { position: relative; display: inline-block; }
  .paleta { position: absolute; top: 36px; left: 0; z-index: 5; display: none; background: var(--light); border: 1px solid var(--lightgray);
    border-radius: 8px; padding: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.18); min-width: 170px; }
  .paleta.abierta { display: block; }
  .paleta .titulo-paleta { font-size: .8rem; color: var(--gray); margin: 2px 4px 4px; }
  .paleta .ayuda { font-size: .78rem; color: var(--gray); margin: 6px 4px 2px; max-width: 15rem; line-height: 1.35; }
  .paleta .muestras { display: grid; grid-template-columns: repeat(4, 30px); gap: 4px; margin-bottom: 6px; }
  .herramientas .paleta .muestras button { min-width: 30px; width: 30px; height: 26px; padding: 0; border: 1px solid var(--lightgray); }
  .herramientas .paleta .opcion { display: block; width: 100%; text-align: left; height: auto; padding: 5px 8px; }
  .vista blockquote { border-left: 3px solid var(--secondary); margin-left: 0; padding-left: 14px; }
  .vista .wikilink { color: var(--secondary); border-bottom: 1px dotted var(--secondary); }
  .md-texto { font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; font-size: .9rem; line-height: 1.55; min-height: 50vh; }
  .vista { color: var(--dark); }
  .vista h1, .vista h2, .vista h3, .vista h4 { font-family: inherit; }
  .vista .mermaid { text-align: center; }
  @media (max-width: 860px) {
    .edicion.en-vivo { grid-template-columns: minmax(0, 1fr); }
    .edicion.en-vivo .md-texto { height: 45vh; }
    .edicion.en-vivo .vista { height: auto; max-height: 60vh; }
  }
  body.modo-vivo .ficha { position: static; max-height: none; overflow: visible; }
  .edicion.apilado.en-vivo { grid-template-columns: minmax(0, 1fr); }
  .edicion.apilado .md-texto { min-height: 8rem; }
  .edicion.apilado.en-vivo .md-texto { height: auto; min-height: 8rem; resize: vertical; }
  .edicion.apilado.en-vivo .vista, .edicion.apilado .vista { height: auto; min-height: 4rem; max-height: 60vh; }
`;
  function estilos() {
    if (document.getElementById("herramientas-md-css")) return;
    var s = document.createElement("style");
    s.id = "herramientas-md-css";
    s.setAttribute("data-persist", ""); // que sobreviva a la navegación de Quartz
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function montar(texto, op) {
    op = op || {};
    estilos();
    var CLAVE_VIVO = op.clave || "kg-editor-vivo";
    texto.classList.add("md-texto");
    texto.setAttribute("spellcheck", "true");
    var vista = el("article", { class: "vista", hidden: "" });
    var estado = el("span", { class: "estado" });
    var btnVista, btnVivo;
    function boton(etq, titulo, fn) { return el("button", { type: "button", title: titulo, "aria-label": titulo, onclick: function () { fn(); texto.dispatchEvent(new Event("input", { bubbles: true })); } }, [etq]); }
    var archivoImg = el("input", { type: "file", accept: "image/*", hidden: "" });
    archivoImg.addEventListener("change", function () {
      var f = archivoImg.files && archivoImg.files[0];
      archivoImg.value = "";
      if (f && op.subirImagen) op.subirImagen(f, texto, estado);
    });
    var barra = el("div", { class: "herramientas", role: "toolbar", "aria-label": "Formato" }, [
      boton(el("b", { texto: "N" }), "Negrita (Ctrl+B)", function () { envolverLineas(texto, "**", "**", "texto en negrita"); }),
      boton(el("i", { texto: "C" }), "Cursiva (Ctrl+I)", function () { envolverLineas(texto, "*", "*", "texto en cursiva"); }),
      boton(el("s", { texto: "T" }), "Tachado", function () { envolverLineas(texto, "~~", "~~", "texto tachado"); }),
      menuColores(texto, "hl", el("mark", { class: "hl-amarillo", texto: "R" }), "Resaltado"),
      menuColores(texto, "tx", el("span", { class: "tx-rosa", texto: "A", style: "font-weight: 700;" }), "Color de la letra"),
      menuColores(texto, "sub", el("u", { class: "sub-turquesa", texto: "S" }), "Subrayado"),
      boton(el("span", { texto: "x²" }), "Superíndice", function () { envolver(texto, "<sup>", "</sup>", "1"); }),
      el("span", { class: "sep" }),
      boton("A+", "Más grande (sube el nivel de título)", function () { cambiarTitulo(texto, +1); }),
      boton("A−", "Más chico (baja el nivel de título)", function () { cambiarTitulo(texto, -1); }),
      el("span", { class: "sep" }),
      menuCitas(texto),
      menuRecuadros(texto),
      boton("•", "Lista", function () { prefijo(texto, "- "); }),
      boton("1.", "Lista numerada", function () { numerar(texto); }),
      boton("≡", "Centrar el párrafo", function () { centrar(texto); }),
      boton(el("span", { texto: "¹" }), "Nota al pie", function () { notaAlPie(texto); }),
      boton("🔗", "Enlace", function () { enlace(texto); }),
      boton("―", "Separador", function () { insertarBloque(texto, "---"); }),
      el("span", { class: "sep" }),
      op.subirImagen ? el("button", { type: "button", title: "Subir imagen (se reduce antes de subirla)", "aria-label": "Subir imagen", onclick: function () { archivoImg.click(); } }, ["📷"]) : null,
      op.subirImagen ? archivoImg : null,
      btnVivo = el("button", { type: "button", title: "Lado a lado: escribe y ve cómo queda al mismo tiempo", "aria-label": "Vista en vivo lado a lado", "aria-pressed": "false", onclick: function () { alternarVivo(); } }, ["◧"]),
      btnVista = el("button", { type: "button", title: "Vista previa (solo la página)", "aria-pressed": "false", onclick: function () { alternarVista(); } }, ["👁"]),
      estado
    ]);
    texto.addEventListener("keydown", function (e) {
      if (!(e.ctrlKey || e.metaKey)) return;
      var k = e.key.toLowerCase();
      if (k === "b") { e.preventDefault(); envolverLineas(texto, "**", "**", "texto en negrita"); texto.dispatchEvent(new Event("input", { bubbles: true })); }
      else if (k === "i") { e.preventDefault(); envolverLineas(texto, "*", "*", "texto en cursiva"); texto.dispatchEvent(new Event("input", { bubbles: true })); }
    });
    var edicion = el("div", { class: "edicion" + (op.apilado ? " apilado" : "") });
    texto.parentNode.insertBefore(barra, texto);
    texto.parentNode.insertBefore(edicion, texto);
    edicion.appendChild(texto);
    edicion.appendChild(vista);

    function pintarVista() {
      var y = vista.scrollTop;
      vista.innerHTML = previsualizar(texto.value); decorarRecuadros(vista); dibujarMermaid(vista);
      vista.scrollTop = y;
    }
    function alternarVista() {
      if (edicion.classList.contains("en-vivo")) alternarVivo();
      var ver = vista.hidden;
      if (ver) pintarVista();
      vista.hidden = !ver;
      texto.hidden = ver;
      btnVista.setAttribute("aria-pressed", String(ver));
    }
    // Vista en vivo lado a lado (en pantallas angostas, debajo): se actualiza mientras escribes.
    // La preferencia se recuerda en este navegador.
    var espera = null, ultimo = null;
    function refrescarVivo() {
      if (!edicion.classList.contains("en-vivo")) return;
      clearTimeout(espera);
      espera = setTimeout(function () { if (texto.value !== ultimo) { ultimo = texto.value; pintarVista(); } }, 250);
    }
    function alternarVivo(forzar) {
      var on = forzar != null ? forzar : !edicion.classList.contains("en-vivo");
      if (on && texto.hidden) { texto.hidden = false; btnVista.setAttribute("aria-pressed", "false"); }
      edicion.classList.toggle("en-vivo", on);
      if (!op.apilado) document.body.classList.toggle("modo-vivo", on);
      btnVivo.setAttribute("aria-pressed", String(on));
      vista.hidden = !on;
      ultimo = null;
      if (on) { ultimo = texto.value; pintarVista(); }
      try { localStorage.setItem(CLAVE_VIVO, on ? "1" : "0"); } catch (e) {}
    }
    texto.addEventListener("input", refrescarVivo);
    barra.addEventListener("click", function () { setTimeout(refrescarVivo, 0); });
    texto.addEventListener("scroll", function () {
      if (!edicion.classList.contains("en-vivo")) return;
      var r = texto.scrollTop / Math.max(1, texto.scrollHeight - texto.clientHeight);
      vista.scrollTop = r * (vista.scrollHeight - vista.clientHeight);
    });
    try { if (localStorage.getItem(CLAVE_VIVO) === "1") alternarVivo(true); } catch (e) {}
    return { barra: barra, vista: vista, apagar: function () { document.body.classList.remove("modo-vivo"); } };
  }

  window.HerramientasMD = { montar: montar, previsualizar: previsualizar, decorarRecuadros: decorarRecuadros };
})();
