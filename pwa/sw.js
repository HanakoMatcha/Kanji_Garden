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
const VERSION = "kg-sw-1";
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

async function delSitio(req) {
  const k = clave(req.url);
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
