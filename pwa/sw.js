// Kanji Garden sin conexión: service worker.
//
// Cachés:
//   kg-paquetes  lo descargado desde el panel «Sin conexión» (offline.js). Se mantiene al día
//                con las listas de public/offline/ (cada archivo con su huella).
//   kg-visitas   las páginas y archivos del sitio que se han visitado.
//   kg-externos  lo de otros sitios que no cambia: jsDelivr (trazos de Hanzi Writer, imágenes,
//                librerías), Google Fonts…
//
// Las páginas se guardan con una clave sin «.html» ni «index», para que «kanji/日»,
// «kanji/日.html» y la petición de Quartz al navegar sean la misma.
const VERSION = "kg-sw-6";
const PAQUETES = "kg-paquetes";
const VISITAS = "kg-visitas";
const EXTERNOS = "kg-externos";
const BASE = new URL("./", self.location).pathname; // /Kanji_Garden/

// Nunca a la caché: datos en vivo (Supabase, contador de visitas) y las listas de paquetes.
const SOLO_RED = [/supabase\.co$/, /goatcounter\.com$/, /^gc\.zgo\.at$/];
const EXTERNOS_OK = [/^cdn\.jsdelivr\.net$/, /^fonts\.(googleapis|gstatic)\.com$/, /^unpkg\.com$/, /^cdnjs\.cloudflare\.com$/];

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (ev) => ev.waitUntil(self.clients.claim()));

// Clave canónica de una ruta del sitio: sin «.html», «index» ni parámetros.
function clave(url) {
  const u = new URL(url, self.location);
  let ruta = decodeURIComponent(u.pathname).normalize("NFC");
  if (ruta.endsWith(".html")) ruta = ruta.slice(0, -5);
  if (ruta.endsWith("/index")) ruta = ruta.slice(0, -5);
  return u.origin + ruta;
}
self.claveOffline = clave;

async function buscarGuardado(url) {
  const k = clave(url);
  const c = await caches.open(PAQUETES);
  return (await c.match(k)) || (await (await caches.open(VISITAS)).match(k));
}

// El código y los estilos del sitio: primero la red (así llegan los arreglos al momento) y, si no
// hay red o tarda más de 4 s, lo guardado. La página del analizador también es código (va en su
// paquete para usarla sin conexión, pero con red debe ser siempre la versión al día).
const CODIGO = /\/(static\/kg\/[^/]+\.js|estilos(-[0-9a-f]+)?\.css|manifest\.webmanifest|analizador\/(index(\.html)?)?)$/;
async function primeroRed(req, k) {
  const guardado = async () => (await (await caches.open(PAQUETES)).match(k)) || (await (await caches.open(VISITAS)).match(k));
  try {
    let res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error("lento")), 4000))]);
    // Páginas guardadas antes de que la hoja se llamara siempre «estilos.css» piden la de nombre
    // con huella, que ya no existe: se les da la actual.
    if (res.status === 404 && /\/estilos-[0-9a-f]+\.css$/.test(new URL(req.url).pathname)) {
      const actual = self.location.origin + BASE + "estilos.css";
      return (await caches.match(actual)) || fetch(actual);
    }
    if (!res.ok) { const g = await guardado(); if (g) return g; }
    if (res.ok && res.type === "basic" && !res.redirected) {
      const copia = res.clone();
      (await caches.open((await (await caches.open(PAQUETES)).match(k)) ? PAQUETES : VISITAS)).put(k, copia);
    }
    return res;
  } catch (e) {
    const g = await guardado();
    if (g) return g;
    throw e;
  }
}

async function delSitio(req) {
  const k = clave(req.url);
  if (CODIGO.test(new URL(req.url).pathname)) return primeroRed(req, k);
  // 1) Lo descargado en paquetes: al instante y sin red (se actualiza con la sincronización).
  const enPaquete = await (await caches.open(PAQUETES)).match(k);
  if (enPaquete) return enPaquete;
  // 2) Lo demás: red primero; si no hay red, lo visitado.
  try {
    const res = await fetch(req);
    // Una respuesta que vino de una redirección no sirve luego para navegar: no se guarda.
    if (res.ok && res.type === "basic" && !res.redirected) (await caches.open(VISITAS)).put(k, res.clone());
    return res;
  } catch (e) {
    const guardado = await (await caches.open(VISITAS)).match(k);
    if (guardado) return guardado;
    // «kanji» sin barra: si está guardada «kanji/», redirige (los enlaces relativos lo necesitan).
    if (req.mode === "navigate" && !k.endsWith("/")) {
      const conBarra = await buscarGuardado(k + "/");
      if (conBarra) return Response.redirect(new URL(req.url).pathname + "/", 302);
    }
    if (req.mode === "navigate") {
      const inicio = await buscarGuardado(self.location.origin + BASE);
      if (inicio) return inicio;
    }
    return new Response("Sin conexión: esta página aún no está guardada.", {
      status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

async function externo(req) {
  const c = await caches.open(EXTERNOS);
  const guardado = await c.match(req);
  if (guardado) return guardado;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") c.put(req, res.clone());
  return res;
}

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (SOLO_RED.some((r) => r.test(u.hostname))) return;
  if (u.origin === self.location.origin) {
    if (!u.pathname.startsWith(BASE)) return;
    // Listas de paquetes y peticiones de la sincronización: siempre a la red.
    if (u.pathname.startsWith(BASE + "offline/") || u.searchParams.has("kg-sync")) return;
    if (u.pathname.startsWith(BASE + "editor/")) return;
    ev.respondWith(delSitio(req));
  } else if (EXTERNOS_OK.some((r) => r.test(u.hostname))) {
    ev.respondWith(externo(req));
  }
});

// ---------------------------------------------------------------- descargas en segundo plano
// offline.js lanza las descargas grandes con Background Fetch (Chrome, Edge): el navegador las
// baja aunque se cierre la página. Al terminar, aquí se guarda cada archivo en su caché y se
// apunta en la lista de lo bajado del paquete (la misma que lee offline.js).
// Id de cada descarga: «kg|<paquete>|<sello>|<tanda>».
let candadoMeta = Promise.resolve();
function conCandado(fn) { candadoMeta = candadoMeta.then(fn, fn); return candadoMeta; }

async function apuntarEnMeta(id, hechos) {
  if (!Object.keys(hechos).length) return;
  await conCandado(async () => {
    const c = await caches.open("kg-meta");
    const k = self.location.origin + BASE + "meta/" + id;
    const r = await c.match(k);
    const meta = r ? await r.json() : {};
    Object.assign(meta, hechos);
    await c.put(k, new Response(JSON.stringify(meta), { headers: { "Content-Type": "application/json" } }));
  });
}

async function guardarSegundoPlano(reg) {
  const paq = await caches.open(PAQUETES), ext = await caches.open(EXTERNOS), cm = await caches.open("kg-meta");
  // Mapa archivo → paquete que dejó offline.js al lanzar la tanda.
  const kMapa = self.location.origin + BASE + "sp/" + reg.id;
  const rm = await cm.match(kMapa);
  const mapa = rm ? await rm.json() : {};
  const registros = await reg.matchAll();
  let hechos = {}, cuenta = 0, fallos = 0;
  const apuntar = async () => {
    for (const id of Object.keys(hechos)) await apuntarEnMeta(id, hechos[id]);
    hechos = {}; cuenta = 0;
  };
  for (const rec of registros) {
    let res;
    try { res = await rec.responseReady; } catch (e) { fallos++; continue; }
    if (!res || !res.ok) { fallos++; continue; }
    const u = new URL(rec.request.url);
    try {
      let k, v;
      if (u.origin === self.location.origin) {
        k = decodeURIComponent(u.pathname.slice(BASE.length)); v = u.searchParams.get("kg-sync");
        const tipo = res.headers.get("Content-Type") || "";
        await paq.put(clave(u.href), new Response(await res.blob(), { headers: { "Content-Type": tipo } }));
      } else {
        k = "@" + rec.request.url; v = "x";
        await ext.put(rec.request.url, res);
      }
      const id = mapa[k];
      if (id) { (hechos[id] = hechos[id] || {})[k] = v; cuenta++; }
    } catch (e) { fallos++; }
    // Se apunta por tandas, para no perder lo hecho si el navegador corta el trabajo.
    if (cuenta >= 500) await apuntar();
  }
  await apuntar();
  await cm.delete(kMapa);
  return fallos;
}

// Chrome no deja lanzar descargas en segundo plano desde aquí: las tandas que quedan en la cola
// las lanza offline.js la próxima vez que se abre el sitio.
async function quedanEnCola() { return !!(await caches.match(self.location.origin + BASE + "sp-cola")); }
self.addEventListener("backgroundfetchsuccess", (ev) => {
  if (!ev.registration.id.startsWith("kg|")) return;
  ev.waitUntil(guardarSegundoPlano(ev.registration).then(async () => {
    const activas = (await self.registration.backgroundFetch.getIds()).filter((i) => i.startsWith("kg|") && i !== ev.registration.id).length;
    const cola = await quedanEnCola();
    await ev.updateUI({ title: !cola && !activas ? "Kanji Garden: listo sin conexión"
      : activas ? "Kanji Garden: tanda lista, siguen las demás" : "Kanji Garden: tanda lista; abre el sitio para seguir con la siguiente" });
  }));
});
self.addEventListener("backgroundfetchfail", (ev) => {
  if (!ev.registration.id.startsWith("kg|")) return;
  // Lo que sí bajó se guarda; lo que falló se completa al abrir el sitio.
  ev.waitUntil(guardarSegundoPlano(ev.registration).then(() =>
    ev.updateUI({ title: "Kanji Garden: faltaron archivos; se completan al abrir el sitio" })));
});
self.addEventListener("backgroundfetchabort", (ev) => {
  if (!ev.registration.id.startsWith("kg|")) return;
  // Cancelada desde la notificación: se cancela todo lo que quedaba en la cola.
  ev.waitUntil(caches.open("kg-meta").then(async (cm) => {
    // Si la página pidió seguir ella misma ("sp-pasar"), no es una cancelación.
    const pasar = await cm.match(self.location.origin + BASE + "sp-pasar");
    await Promise.all([
      cm.delete(self.location.origin + BASE + "sp-cola"),
      cm.delete(self.location.origin + BASE + "sp/" + ev.registration.id),
      // Aviso para offline.js: no seguir la descarga desde la página.
      pasar ? null : cm.put(self.location.origin + BASE + "sp-cancelada", new Response("1")),
    ]);
  }));
});
self.addEventListener("backgroundfetchclick", (ev) => {
  ev.waitUntil(self.clients.openWindow(BASE));
});
