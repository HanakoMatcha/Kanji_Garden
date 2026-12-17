// Notas de usuario con Supabase (cuentas, notas privadas por página y notas públicas de la autora).
// Se inyecta en el <head> de todas las páginas desde deploy.yml, igual que visitas.js.
// El esquema de la base de datos y los permisos están en supabase/esquema.sql.
(function () {
  if (window.__kanjiNotas) return;
  window.__kanjiNotas = true;

  // Datos públicos del proyecto (Supabase → Project Settings → API).
  // La clave "anon" está pensada para ir en el navegador: lo que protege
  // las notas son las políticas RLS del esquema, no ocultar esta clave.
  var SUPABASE_URL = "https://hkobulaglbllhosujlqz.supabase.co";
  var SUPABASE_ANON_KEY = "sb_publishable_d0cqVe9TfmyatIiJI4I6ZQ_5ICIs5d9";
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return;

  var SDK = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.js";
  var BASE = location.pathname.indexOf("/Kanji_Garden") === 0 ? "/Kanji_Garden" : "";
  var SECCIONES = /^(kanji|vocab|componentes|gramatica)\/(?!index$|pagina-\d+$)[^/]+$/;

  var sb = null;
  var usuario = null;
  var esAdmin = false;
  var tieneLab = false; // superusuario (tabla lectores_lab) o admin: ver supabase/laboratorio.sql
  var turno = 0; // invalida pintados viejos si se navega a mitad de una petición

  // ------------------------------------------------------------- utilidades
  function el(tag, attrs, hijos) {
    var n = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === "texto") n.textContent = attrs[k];
      else if (k.indexOf("on") === 0) n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    }
    (hijos || []).forEach(function (h) { if (h) n.appendChild(h); });
    return n;
  }

  function slugActual() {
    var s = (document.body && document.body.dataset.slug) || "";
    try { s = decodeURIComponent(s); } catch (e) {}
    return s.normalize("NFC");
  }

  function tituloActual() {
    var h1 = document.querySelector("article h1, h1.article-title");
    return ((h1 && h1.textContent) || document.title || "").trim().slice(0, 300);
  }

  function cargarSdk() {
    return new Promise(function (ok, mal) {
      if (window.supabase && window.supabase.createClient) return ok();
      var s = document.createElement("script");
      s.src = SDK;
      s.onload = ok;
      s.onerror = mal;
      document.head.appendChild(s);
    });
  }

  // ------------------------------------------------------------- sesión
  function refrescarSesion(sesion) {
    usuario = sesion ? sesion.user : null;
    // El buscador (buscador_quartz.js) escucha "kg-admin" para mostrar sus herramientas de admin.
    function avisar() { window.__kgAdmin = esAdmin; document.dispatchEvent(new Event("kg-admin")); }
    if (!usuario) { esAdmin = tieneLab = false; avisar(); return Promise.resolve(); }
    return sb.rpc("mi_nivel").then(function (r) {
      if (r.error) return sb.rpc("es_admin").then(function (x) { return x.data === true ? "admin" : "publico"; });
      return r.data;
    }).then(function (n) { esAdmin = n === "admin"; tieneLab = esAdmin || n === "laboratorio"; avisar(); });
  }

  // ------------------------------------------------------------- caja lateral
  function cajaLateral() {
    var lateral = document.querySelector(".left.sidebar") || document.querySelector(".sidebar.left");
    if (!lateral) return;
    var caja = document.getElementById("kg-cuenta");
    if (caja && !lateral.contains(caja)) { caja.remove(); caja = null; }
    if (!caja) {
      caja = el("div", { id: "kg-cuenta" });
      var ancla = document.getElementById("kg-visitas") || lateral.querySelector(".search");
      while (ancla && ancla.parentElement !== lateral) ancla = ancla.parentElement;
      if (ancla && ancla.nextSibling) lateral.insertBefore(caja, ancla.nextSibling);
      else lateral.appendChild(caja);
    }
    caja.innerHTML = "";
    if (!usuario) {
      caja.appendChild(el("button", { type: "button", class: "kg-btn", texto: "Entrar", onclick: abrirLogin }));
      return;
    }
    caja.appendChild(el("span", { class: "kg-cuenta-quien", title: usuario.email, texto: (esAdmin ? "✿ " : "") + usuario.email }));
    // Nivel: admin (todo), superusuario (Laboratorio, sin escribir en el corpus) o usuario.
    if (tieneLab) caja.appendChild(el("span", { class: "kg-cuenta-nivel", texto: esAdmin ? "Admin" : "★ Superusuario" }));
    caja.appendChild(el("div", { class: "kg-cuenta-botones" }, [
      el("button", { type: "button", class: "kg-btn", texto: "Mis notas", onclick: abrirMisNotas }),
      esAdmin ? el("a", { class: "kg-btn", href: BASE + "/editor/", "data-router-ignore": "", texto: "Editor" }) : null,
      tieneLab ? el("a", { class: "kg-btn", href: BASE + "/laboratorio/", "data-router-ignore": "", texto: "🧪 Laboratorio" }) : null,
      el("button", { type: "button", class: "kg-btn kg-btn-sec", texto: "Salir", onclick: function () { sb.auth.signOut(); } })
    ]));
  }

  // ------------------------------------------------------------- modales
  function modal(titulo, cuerpo) {
    cerrarModal();
    var fondo = el("div", { id: "kg-modal", onclick: function (e) { if (e.target === fondo) cerrarModal(); } }, [
      el("div", { class: "kg-modal-caja", role: "dialog", "aria-modal": "true", "aria-label": titulo }, [
        el("div", { class: "kg-modal-cabecera" }, [
          el("h3", { texto: titulo }),
          el("button", { type: "button", class: "kg-modal-x", "aria-label": "Cerrar", texto: "×", onclick: cerrarModal })
        ]),
        cuerpo
      ])
    ]);
    document.body.appendChild(fondo);
    var primero = fondo.querySelector("input, textarea, button.kg-btn");
    if (primero) primero.focus();
  }

  function cerrarModal() {
    var m = document.getElementById("kg-modal");
    if (m) m.remove();
  }

  document.addEventListener("keydown", function (e) { if (e.key === "Escape") cerrarModal(); });

  // ------------------------------------------------------------- revisar el correo al registrarse
  // 1) Errores de dedo en dominios comunes (hotmail.con → hotmail.com).
  // 2) Pregunta al DNS público si el dominio existe y recibe correo (solo se envía el dominio).
  var DOMINIOS = ["gmail.com", "hotmail.com", "hotmail.es", "hotmail.com.mx", "outlook.com", "outlook.es",
    "live.com", "live.com.mx", "msn.com", "yahoo.com", "yahoo.com.mx", "yahoo.es", "icloud.com", "me.com",
    "proton.me", "protonmail.com", "protonmail.ch", "pm.me", "aol.com", "gmx.com", "zoho.com"];
  var TLD_MAL = { con: "com", cmo: "com", ocm: "com", cpm: "com", vom: "com", xom: "com", comm: "com", co: "com", cm: "com", om: "com" };

  function distancia(a, b) {
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) { d[i] = [i]; }
    for (j = 0; j <= b.length; j++) d[0][j] = j;
    for (i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
    return d[a.length][b.length];
  }

  function sugerirDominio(dom) {
    if (DOMINIOS.indexOf(dom) >= 0) return null;
    var mejor = null, dMin = 3;
    DOMINIOS.forEach(function (k) { var x = distancia(dom, k); if (x < dMin) { dMin = x; mejor = k; } });
    if (mejor && dMin <= (dom.length > 9 ? 2 : 1)) return mejor;
    var partes = dom.split("."), ult = partes[partes.length - 1];
    if (TLD_MAL[ult] && partes.length > 1 && !(ult === "co" && partes.length > 2)) {
      partes[partes.length - 1] = TLD_MAL[ult];
      var arreglado = partes.join(".");
      if (ult !== "co" || DOMINIOS.indexOf(arreglado) >= 0) return arreglado;
    }
    return null;
  }

  function preguntarDNS(nombre, tipo) {
    var ctl = window.AbortController ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) ctl.abort(); }, 4000);
    return fetch("https://dns.google/resolve?name=" + encodeURIComponent(nombre) + "&type=" + tipo, ctl ? { signal: ctl.signal } : {})
      .then(function (r) { clearTimeout(t); if (!r.ok) throw new Error("dns"); return r.json(); });
  }

  // Devuelve null si parece bien (o no se pudo comprobar), o { texto, sugerencia?, bloquea }.
  // Si el dominio no existe, bloquea. Si existe pero parece error de dedo, solo avisa una vez.
  function dominioRecibe(dom) {
    return preguntarDNS(dom, "MX").then(function (r) {
      if (r.Status === 3) return false;                          // NXDOMAIN: el dominio no existe
      var mx = (r.Answer || []).filter(function (a) { return a.type === 15; });
      if (mx.length) return !mx.every(function (a) { return /^0\s+\.?$/.test(a.data); }); // "MX 0 ." = no acepta correo
      if (r.Status !== 0) return true;                           // respuesta rara: no bloquear
      return preguntarDNS(dom, "A").then(function (a) {          // sin MX, el correo puede ir a la dirección A
        return (a.Answer || []).some(function (x) { return x.type === 1; });
      });
    }).catch(function () { return true; });                     // sin red o DNS caído: no bloquear
  }

  function revisarCorreo(correo) {
    var m = /^[^\s@]+@([^\s@]+\.[^\s@.]{2,})$/.exec(correo);
    if (!m) return Promise.resolve({ bloquea: true, texto: "Ese correo no tiene un formato válido (algo como nombre@dominio.com)." });
    var dom = m[1].toLowerCase(), sug = sugerirDominio(dom);
    var conSug = sug ? correo.slice(0, correo.lastIndexOf("@") + 1) + sug : null;
    if (DOMINIOS.indexOf(dom) >= 0) return Promise.resolve(null);
    var comprobar = navigator.onLine === false ? Promise.resolve(true) : dominioRecibe(dom);
    return comprobar.then(function (ok) {
      if (!ok) return { bloquea: true, sugerencia: conSug, texto: "El dominio «" + dom + "» no existe o no recibe correo." + (conSug ? " ¿Quisiste decir " : " Revisa cómo escribiste tu email.") };
      if (conSug) return { bloquea: false, sugerencia: conSug, texto: "¿Seguro que es «" + dom + "»? Si no, ¿quisiste decir " };
      return null;
    });
  }

  var ICONO_GOOGLE = '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';

  function abrirLogin() {
    var email = el("input", { type: "email", placeholder: "email", autocomplete: "email", required: "" });
    var clave = el("input", { type: "password", placeholder: "contraseña (mín. 6)", autocomplete: "current-password", required: "", minlength: "6" });
    var aviso = el("p", { class: "kg-aviso" });
    var avisado = null;

    function enviar(registro) {
      return function (e) {
        e.preventDefault();
        if (!email.value || clave.value.length < 6) { aviso.textContent = "Escribe un email y una contraseña de al menos 6 caracteres."; return; }
        aviso.textContent = "…";
        var datos = { email: email.value.trim(), password: clave.value };
        var p = registro
          ? revisarCorreo(datos.email).then(function (mal) {
              if (mal && !mal.bloquea && avisado === datos.email) mal = null; // ya se le avisó: lo deja pasar
              if (!mal) return sb.auth.signUp({ email: datos.email, password: datos.password, options: { emailRedirectTo: location.origin + BASE + "/" } });
              avisado = datos.email;
              aviso.textContent = mal.texto;
              if (mal.sugerencia) {
                aviso.appendChild(el("button", { type: "button", class: "kg-enlace", texto: mal.sugerencia, onclick: function () {
                  email.value = mal.sugerencia; aviso.textContent = "Listo, corregido. Pulsa «Crear cuenta» otra vez."; email.focus();
                } }));
                aviso.appendChild(document.createTextNode("?" + (mal.bloquea ? "" : " Si tu correo sí es así, pulsa «Crear cuenta» otra vez.")));
              }
              return null;
            })
          : sb.auth.signInWithPassword(datos);
        p.then(function (r) {
          if (!r) return;
          if (r.error) { aviso.textContent = r.error.message; return; }
          if (registro && !r.data.session) { aviso.textContent = "Te he enviado un email para confirmar la cuenta. Ábrelo y luego entra aquí."; return; }
          marcarActividadAhora();
          cerrarModal();
        });
      };
    }

    // Entrar con Google: Supabase manda a Google y vuelve a esta misma página con la sesión.
    // Si el correo de Google ya tenía cuenta (y estaba confirmado), es la misma cuenta.
    var conGoogle = el("button", { type: "button", class: "kg-google", onclick: function () {
      conGoogle.disabled = true;
      aviso.textContent = "Abriendo Google…";
      marcarActividadAhora(); // si no, al volver podría contar como sesión inactiva y cerrarse
      sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } })
        .then(function (r) { if (r.error) { conGoogle.disabled = false; aviso.textContent = r.error.message; } });
    } });
    conGoogle.innerHTML = ICONO_GOOGLE + "<span>Entrar con Google</span>";

    var form = el("form", { class: "kg-form", onsubmit: enviar(false) }, [
      conGoogle,
      el("div", { class: "kg-separador", texto: "o con tu email" }),
      email, clave,
      el("div", { class: "kg-cuenta-botones" }, [
        el("button", { type: "submit", class: "kg-btn", texto: "Entrar" }),
        el("button", { type: "button", class: "kg-btn kg-btn-sec", texto: "Crear cuenta", onclick: enviar(true) })
      ]),
      el("button", {
        type: "button", class: "kg-enlace", texto: "He olvidado la contraseña",
        onclick: function () {
          if (!email.value) { aviso.textContent = "Escribe primero tu email."; return; }
          sb.auth.resetPasswordForEmail(email.value.trim(), { redirectTo: location.origin + BASE + "/" })
            .then(function (r) { aviso.textContent = r.error ? r.error.message : "Revisa tu email para cambiar la contraseña."; });
        }
      }),
      aviso
    ]);
    modal("Tu cuenta de Kanji Garden", form);
  }

  function abrirMisNotas() {
    var lista = el("div", { class: "kg-lista", texto: "Cargando…" });
    modal("Mis notas", lista);
    sb.from("notas").select("slug,titulo,texto,publica,actualizada")
      .eq("user_id", usuario.id).order("actualizada", { ascending: false }).limit(500)
      .then(function (r) {
        lista.textContent = "";
        if (r.error) { lista.textContent = r.error.message; return; }
        var notas = (r.data || []).filter(function (n) { return n.texto.trim(); });
        if (!notas.length) { lista.textContent = "Todavía no tienes notas. Abre un kanji o una palabra y escribe en «Mis notas»."; return; }
        notas.forEach(function (n) {
          var ruta = BASE + "/" + n.slug.split("/").map(encodeURIComponent).join("/");
          lista.appendChild(el("a", { class: "kg-lista-item", href: ruta, onclick: cerrarModal }, [
            el("span", { class: "kg-lista-titulo", texto: (n.titulo || n.slug) + (n.publica ? "  · pública" : "") }),
            el("span", { class: "kg-lista-texto", texto: n.texto.slice(0, 160) }),
            el("span", { class: "kg-lista-fecha", texto: new Date(n.actualizada).toLocaleDateString() })
          ]));
        });
      });
  }

  // ------------------------------------------------------------- panel en la página
  function panelPagina() {
    var mio = ++turno;
    var viejo = document.getElementById("kg-notas");
    if (viejo) viejo.remove();

    var slug = slugActual();
    if (!SECCIONES.test(slug)) return;
    var articulo = document.querySelector("article");
    if (!articulo) return;

    var panel = el("section", { id: "kg-notas" });
    articulo.appendChild(panel);

    // Notas públicas de la autora (las ve todo el mundo). La propia, si eres admin, se edita abajo.
    var publicas = sb.from("notas").select("texto,user_id").eq("slug", slug).eq("publica", true);
    var propia = usuario
      ? sb.from("notas").select("texto,publica").eq("slug", slug).eq("user_id", usuario.id).maybeSingle()
      : Promise.resolve({ data: null });

    Promise.all([publicas, propia]).then(function (res) {
      if (mio !== turno) return;
      (res[0].data || []).forEach(function (n) {
        if (!n.texto.trim() || (usuario && n.user_id === usuario.id)) return;
        // Con formato: citas con cinta washi, recuadros como notas adhesivas, colores (cuaderno.css
        // y formato.css). Mientras carga marked, o si no carga, se ve como texto simple.
        var cuerpo = el("div", { class: "kg-nota-cuerpo" }, [el("p", { class: "kg-nota-plano", texto: n.texto })]);
        panel.appendChild(el("div", { class: "kg-nota-autora" }, [el("h3", { texto: "Nota de la autora" }), cuerpo]));
        cargarMarkdown().then(function () {
          if (mio !== turno) return;
          cuerpo.innerHTML = window.DOMPurify.sanitize(window.marked.parse(marcarRecuadros(wikilinks(n.texto))), { ADD_ATTR: ["target"] });
          decorarRecuadros(cuerpo);
        }).catch(function () {});
      });

      var sugerir = el("p", { class: "kg-nota-invita" }, [
        document.createTextNode("¿Ves un error en esta ficha? "),
        el("button", { type: "button", class: "kg-enlace", texto: "Sugerir corrección", onclick: abrirSugerencia })
      ]);

      if (!usuario) {
        panel.appendChild(el("p", { class: "kg-nota-invita" }, [
          el("button", { type: "button", class: "kg-enlace", texto: "Entra", onclick: abrirLogin }),
          document.createTextNode(" para guardar tus propias notas en esta página.")
        ]));
        panel.appendChild(sugerir);
        return;
      }

      panel.appendChild(miAvance(slug, mio));

      var actual = res[1].data || { texto: "", publica: false };
      var area = el("textarea", { rows: "4", placeholder: "Mnemotecnia, dudas, frases de ejemplo…" });
      area.value = actual.texto;
      var estado = el("span", { class: "kg-estado" });
      var publica = null;
      var guardarTimer = null;

      function guardar() {
        clearTimeout(guardarTimer);
        estado.textContent = "Guardando…";
        var fila = { user_id: usuario.id, slug: slug, titulo: tituloActual(), texto: area.value };
        if (publica) fila.publica = publica.checked;
        sb.from("notas").upsert(fila, { onConflict: "user_id,slug" }).then(function (r) {
          estado.textContent = r.error ? "No se pudo guardar: " + r.error.message : "✓ Guardado";
        });
      }

      area.addEventListener("input", function () {
        estado.textContent = "Sin guardar…";
        clearTimeout(guardarTimer);
        guardarTimer = setTimeout(guardar, 900);
      });
      area.addEventListener("blur", function () { if (guardarTimer) guardar(); });

      var botonGuardar = el("button", { type: "button", class: "kg-btn", texto: "Guardar", onclick: guardar });
      var pie = [botonGuardar, estado];
      if (esAdmin) {
        publica = el("input", { type: "checkbox" });
        publica.checked = !!actual.publica;
        publica.addEventListener("change", guardar);
        pie.unshift(el("label", { class: "kg-publica" }, [publica, document.createTextNode(" Pública: la ven todos como «Nota de la autora»")]));
      }

      panel.appendChild(el("div", { class: "kg-nota-mia" }, [
        el("h3", { texto: "Mis notas" }),
        area,
        el("div", { class: "kg-nota-pie" }, pie)
      ]));
      // La autora escribe con la misma barra que el blog (cintas, recuadros, colores, vista en vivo ◧).
      if (esAdmin) {
        area.placeholder = "Mnemotecnia, dudas, frases de ejemplo… Usa la barra para citas con cinta, recuadros y colores.";
        Promise.all([cargarScript(BASE + "/static/herramientas_md.js", function () { return !!window.HerramientasMD; }), cargarMarkdown()])
          .then(function () { if (mio === turno && area.isConnected) HerramientasMD.montar(area, { clave: "kg-nota-vivo", apilado: true }); })
          .catch(function () {});
      }
      panel.appendChild(sugerir);
    });
  }

  // ------------------------------------------------------------- mi avance (cualquier cuenta)
  // Tabla progreso (supabase/laboratorio.sql): clave v:palabra, k:kanji o g:slug; sin fila = nuevo.
  // El Laboratorio usa las mismas claves para marcar en los libros lo que aún no sabes.
  function claveAvance(slug) {
    var m = /^(vocab|kanji|gramatica)\/(.+)$/.exec(slug);
    return m ? { vocab: "v:", kanji: "k:", gramatica: "g:" }[m[1]] + m[2] : null;
  }
  function miAvance(slug, mio) {
    var clave = claveAvance(slug);
    var caja = el("div", { class: "kg-avance" });
    if (!clave) return caja;
    var estado = 0, ocupado = false;
    var nota = el("span", { class: "kg-estado" });
    var botones = [[0, "🌱 Nuevo"], [1, "🌿 Aprendiendo"], [2, "🌸 Lo sé"]].map(function (x) {
      return el("button", { type: "button", class: "kg-btn", "aria-pressed": "false", texto: x[1], onclick: function () { poner(x[0]); } });
    });
    function pintar() { botones.forEach(function (b, k) { b.setAttribute("aria-pressed", String(k === estado)); }); }
    function poner(e) {
      if (ocupado || e === estado) return;
      ocupado = true; var antes = estado; estado = e; pintar(); nota.textContent = "";
      var q = e ? sb.from("progreso").upsert({ user_id: usuario.id, clave: clave, estado: e }, { onConflict: "user_id,clave" })
        : sb.from("progreso").delete().eq("user_id", usuario.id).eq("clave", clave);
      q.then(function (r) {
        ocupado = false;
        if (r.error) { estado = antes; pintar(); nota.textContent = "No se pudo guardar"; }
      });
    }
    caja.appendChild(el("h3", { texto: "Mi avance" }));
    caja.appendChild(el("div", { class: "kg-avance-botones" }, botones.concat([nota])));
    pintar();
    sb.from("progreso").select("estado").eq("user_id", usuario.id).eq("clave", clave).maybeSingle().then(function (r) {
      if (mio !== turno || ocupado) return;
      if (r.error) { caja.remove(); return; } // tabla aún no creada
      estado = (r.data && r.data.estado) || 0; pintar();
    });
    return caja;
  }

  // ------------------------------------------------------------- corazones del blog
  // El build pone <div class="kg-corazon" data-post="slug"> al final de cada post.
  function corazones() {
    var caja = document.querySelector(".kg-corazon[data-post]");
    if (!caja) return;
    var slug = caja.getAttribute("data-post");
    var mio = turno;
    var dado = false, total = 0, ocupado = false;
    var boton = el("button", { type: "button", class: "kg-corazon-btn", "aria-pressed": "false" });
    var nota = el("span", { class: "kg-corazon-nota" });
    caja.innerHTML = "";
    caja.appendChild(boton);
    caja.appendChild(nota);

    function pintar() {
      boton.textContent = (dado ? "♥ " : "♡ ") + total;
      boton.setAttribute("aria-pressed", String(dado));
      boton.setAttribute("aria-label", (dado ? "Quitar corazón" : "Dar corazón") + " (" + total + ")");
      boton.classList.toggle("dado", dado);
    }

    var cuenta = sb.rpc("corazones_total", { s: slug });
    var propio = usuario
      ? sb.from("corazones").select("post_slug").eq("post_slug", slug).eq("user_id", usuario.id).maybeSingle()
      : Promise.resolve({ data: null });
    Promise.all([cuenta, propio]).then(function (r) {
      if (mio !== turno) return;
      total = r[0].data || 0;
      dado = !!r[1].data;
      pintar();
    });

    boton.addEventListener("click", function () {
      if (!usuario) {
        nota.textContent = "";
        nota.appendChild(el("button", { type: "button", class: "kg-enlace", texto: "Entra", onclick: abrirLogin }));
        nota.appendChild(document.createTextNode(" para dar corazón."));
        return;
      }
      if (ocupado) return;
      ocupado = true;
      var antes = { dado: dado, total: total };
      dado = !dado;
      total += dado ? 1 : -1;
      pintar();
      var op = dado
        ? sb.from("corazones").insert({ post_slug: slug, user_id: usuario.id })
        : sb.from("corazones").delete().eq("post_slug", slug).eq("user_id", usuario.id);
      op.then(function (res) {
        ocupado = false;
        if (res.error) { dado = antes.dado; total = antes.total; pintar(); nota.textContent = "No se pudo guardar."; }
      });
    });
  }

  // ------------------------------------------------------------- blog en vivo
  // Los posts se leen de Supabase al abrir la página. Si hay una versión más nueva que
  // la compilada (o el post aún no tiene página), se muestra esa. La compilación diaria
  // vuelve a leer Supabase, así que nada se pierde: solo se adelanta lo que ya verás mañana.
  var MARKED = "https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js";
  var PURIFY = "https://cdn.jsdelivr.net/npm/dompurify@3.1.6/dist/purify.min.js";
  var turnoBlog = 0;

  function cargarScript(src, listo) {
    return new Promise(function (ok, mal) {
      if (listo()) return ok();
      var s = document.createElement("script");
      s.src = src;
      s.onload = ok;
      s.onerror = mal;
      document.head.appendChild(s);
    });
  }
  function cargarMarkdown() {
    return Promise.all([
      cargarScript(MARKED, function () { return !!window.marked; }),
      cargarScript(PURIFY, function () { return !!window.DOMPurify; })
    ]);
  }
  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fechaLarga(f) {
    var d = new Date(f + "T12:00:00Z");
    return isNaN(d) ? String(f) : d.toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  }
  function rutaBlog() {
    // En la página 404 el slug del body es "404": la ruta real está en la URL.
    var p = location.pathname.slice(BASE.length).replace(/^\/+/, "").replace(/\.html$/, "").replace(/\/$/, "");
    try { p = decodeURIComponent(p); } catch (e) {}
    var m = /^blog(?:\/(index)?|\/([a-z0-9]+(?:-[a-z0-9]+)*))?$/.exec(p);
    if (!m) return null;
    return m[2] ? { post: m[2] } : { indice: true };
  }
  // [[destino|texto]] de Quartz → enlace normal (la compilación los resuelve mejor).
  function wikilinks(md) {
    return String(md || "").replace(/!?\[\[([^\]|#]+)(#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, function (_, destino, ancla, texto) {
      var href = BASE + "/" + destino.trim().replace(/\.md$/, "").split("/").map(function (s) { return encodeURIComponent(s.replace(/ /g, "-")); }).join("/") + (ancla || "");
      return "[" + (texto || destino).replace(/[\[\]]/g, "") + "](" + href + ")";
    });
  }
  // Citas y recuadros > [!tipo] Título, como los compila Quartz (blockquote.callout[data-callout]),
  // para que cuaderno.css les ponga su cinta washi o su nota adhesiva también en la vista en vivo.
  // El \u200b evita que marked lea la marca como bloque HTML (se tragaría la línea siguiente).
  function marcarRecuadros(md) {
    return String(md || "").split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$)/m).map(function (parte, i) {
      return i % 2 ? parte : parte
        .replace(/^(>\s*)\[!([\w-]+)\][+-]?[ \t]*(.*)$/gm, function (_, pre, tipo, t) {
          return pre + '\u200b<span data-recuadro="' + escHtml(tipo.toLowerCase()) + '" data-titulo="' + escHtml(t || tipo) + '"></span>';
        })
        .replace(/==([^=\n]+)==/g, "<mark>$1</mark>");
    }).join("");
  }
  function decorarRecuadros(raiz) {
    raiz.querySelectorAll("span[data-recuadro]").forEach(function (m) {
      var bq = m.closest("blockquote");
      var tipo = m.getAttribute("data-recuadro"), titulo = m.getAttribute("data-titulo");
      var ant = m.previousSibling, sig = m.nextSibling;
      if (ant && ant.nodeType === 3) ant.textContent = ant.textContent.replace(/\u200b$/, "");
      m.remove();
      if (sig && sig.nodeType === 3) sig.textContent = sig.textContent.replace(/^\s+/, "");
      else if (sig && sig.nodeName === "BR") sig.remove();
      if (!bq || bq.classList.contains("callout")) return;
      bq.classList.add("callout", tipo);
      bq.setAttribute("data-callout", tipo);
      var contenido = document.createElement("div");
      contenido.className = "callout-content";
      while (bq.firstChild) contenido.appendChild(bq.firstChild);
      var p0 = contenido.firstElementChild;
      if (p0 && p0.tagName === "P" && !p0.textContent.trim() && !p0.querySelector("img")) p0.remove();
      var cab = document.createElement("div");
      cab.className = "callout-title";
      cab.innerHTML = '<div class="callout-icon"></div><div class="callout-title-inner"><p></p></div>';
      cab.querySelector("p").textContent = titulo;
      bq.appendChild(cab);
      bq.appendChild(contenido);
    });
  }
  function htmlPost(p) {
    var cuerpo = window.DOMPurify.sanitize(window.marked.parse(marcarRecuadros(wikilinks(p.texto))), { ADD_ATTR: ["target"] });
    return '<p class="blog-fecha">' + escHtml(fechaLarga(p.fecha)) + "</p>" +
      (p.resumen ? '<p class="blog-resumen">' + escHtml(p.resumen) + "</p>" : "") +
      cuerpo +
      '<div class="kg-corazon" data-post="' + escHtml(p.slug) + '" data-actualizada="' + escHtml(p.actualizada) + '"></div>';
  }
  function articulo() {
    return document.querySelector(".center article") || document.querySelector("article");
  }

  function blogVivo() {
    var ruta = rutaBlog();
    if (!ruta) return;
    var mio = ++turnoBlog;
    if (ruta.indice) {
      var lista = document.querySelector(".kg-blog-lista");
      if (!lista) return;
      sb.from("posts").select("slug,titulo,fecha,resumen").eq("publicado", true)
        .order("fecha", { ascending: false }).order("titulo").then(function (r) {
          if (mio !== turnoBlog || r.error || !r.data) return;
          lista.innerHTML = r.data.map(function (p) {
            return '<li><strong><a href="' + BASE + "/blog/" + escHtml(p.slug) + '">' + escHtml(p.titulo || p.slug) +
              "</a></strong> · " + escHtml(fechaLarga(p.fecha)) + (p.resumen ? "<br>" + escHtml(p.resumen) : "") + "</li>";
          }).join("");
        });
      return;
    }
    var caja = document.querySelector(".kg-corazon[data-post]");
    var compilada = caja ? caja.getAttribute("data-actualizada") || "" : null; // null: no hay página compilada
    sb.from("posts").select("slug,titulo,fecha,resumen,texto,actualizada").eq("slug", ruta.post).eq("publicado", true)
      .maybeSingle().then(function (r) {
        if (mio !== turnoBlog || r.error) return;
        var p = r.data;
        var art = articulo();
        if (!art) return;
        if (!p) {
          // Lo despublicaste o lo borraste después de compilar.
          if (compilada !== null) art.innerHTML = '<p class="blog-fecha">Este post ya no está disponible.</p>';
          return;
        }
        if (compilada !== null && compilada === p.actualizada) return; // la página compilada ya está al día
        return cargarMarkdown().then(function () {
          if (mio !== turnoBlog) return;
          art.innerHTML = htmlPost(p);
          decorarRecuadros(art);
          var h1 = document.querySelector("h1.article-title");
          if (h1) h1.textContent = p.titulo || p.slug;
          else art.insertAdjacentHTML("afterbegin", '<h1 class="article-title">' + escHtml(p.titulo || p.slug) + "</h1>");
          document.title = p.titulo || p.slug;
          corazones();
        });
      });
  }

  // ------------------------------------------------------------- buzón de sugerencias
  function abrirSugerencia() {
    var pagina = slugActual() || "index";
    var texto = el("textarea", { rows: "5", maxlength: "4000", placeholder: "¿Qué hay que corregir o aclarar? Por ejemplo: «la lectura kun de este kanji está incompleta»." });
    var contacto = el("input", { type: "text", maxlength: "200", placeholder: "Tu email (opcional, por si necesito preguntarte)" });
    if (usuario) contacto.value = usuario.email || "";
    var aviso = el("p", { class: "kg-aviso" });
    var enviar = el("button", { type: "submit", class: "kg-btn", texto: "Enviar" });
    var form = el("form", {
      class: "kg-form",
      onsubmit: function (e) {
        e.preventDefault();
        var t = texto.value.trim();
        if (t.length < 3) { aviso.textContent = "Escribe un poco más."; return; }
        enviar.disabled = true;
        aviso.textContent = "Enviando…";
        var fila = { pagina: pagina, texto: t, contacto: contacto.value.trim() || null };
        if (usuario) fila.user_id = usuario.id;
        sb.from("sugerencias").insert(fila).then(function (r) {
          enviar.disabled = false;
          if (r.error) { aviso.textContent = "No se pudo enviar: " + r.error.message; return; }
          form.innerHTML = "";
          form.appendChild(el("p", { texto: "¡Gracias! Lo reviso en cuanto pueda." }));
        });
      }
    }, [
      el("p", { class: "kg-aviso", texto: "Página: " + pagina }),
      texto, contacto,
      el("div", { class: "kg-cuenta-botones" }, [enviar]),
      aviso
    ]);
    modal("Sugerir una corrección", form);
  }

  // Enlace al buzón en el pie de todas las páginas.
  function enlacePie() {
    var pie = document.querySelector("footer");
    if (!pie || pie.querySelector(".kg-sugerir-pie")) return;
    var p = el("p", { class: "kg-sugerir-pie" }, [
      el("button", { type: "button", class: "kg-enlace", texto: "Sugerir una corrección", onclick: abrirSugerencia })
    ]);
    pie.appendChild(p);
  }

  // ------------------------------------------------------------- cierre por inactividad
  // Tras 1 hora sin actividad se cierra la sesión. Kanji Garden y Vorágine comparten
  // dominio y sesión, y también este registro: la actividad en cualquiera cuenta para ambos.
  // En los editores, si hay cambios sin guardar, se pide la contraseña en vez de echar.
  var ACTIVIDAD = "kg-ultima-actividad", INACTIVIDAD_MAX = 60 * 60 * 1000;
  function marcarActividadAhora() { try { localStorage.setItem(ACTIVIDAD, String(Date.now())); } catch (e) {} }
  function vigilarInactividad(sb, op) {
    if (window.__kgVigilando) return;
    window.__kgVigilando = true;
    op = op || {};
    var escrito = 0, cerrando = false;
    function ultima() { try { return +localStorage.getItem(ACTIVIDAD) || 0; } catch (e) { return 0; } }
    function caducada() { var u = ultima(); return u > 0 && Date.now() - u >= INACTIVIDAD_MAX; }
    function comprobar() {
      if (cerrando || !caducada()) return;
      cerrando = true;
      sb.auth.getSession().then(function (r) {
        if (!r.data.session) { cerrando = false; return; }
        if (op.hayCambios && op.hayCambios() && op.pedirClave) {
          op.pedirClave(function () { cerrando = false; marcarActividadAhora(); });
          return;
        }
        sb.auth.signOut({ scope: "local" }).then(function () {
          cerrando = false;
          if (op.alCerrar) op.alCerrar();
        });
      });
    }
    function actividad() {
      if (cerrando) return;
      if (caducada()) return comprobar(); // no «revive» una sesión ya caducada
      var ahora = Date.now();
      if (ahora - escrito < 15000) return;
      escrito = ahora;
      marcarActividadAhora();
    }
    if (!ultima()) marcarActividadAhora();
    comprobar();
    ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"].forEach(function (ev) {
      window.addEventListener(ev, actividad, { passive: true, capture: true });
    });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) comprobar(); });
    setInterval(comprobar, 60000);
  }

  // ------------------------------------------------------------- estilos
  var css = document.createElement("style");
  // data-persist: Quartz cambia el <head> al navegar y quitaría estos estilos.
  css.setAttribute("data-persist", "");
  css.textContent =
    "#kg-cuenta{margin-top:.6rem;max-width:min(186px,100%);min-width:0;font-size:.8rem;display:flex;flex-direction:column;gap:6px}" +
    // En teléfonos el encabezado de Quartz es una sola fila: con la cuenta dentro, era ~70 px más
    // ancho que la pantalla y toda la página (y el panel sin conexión) se movía a los lados.
    "@media (max-width:800px){.left.sidebar{flex-wrap:wrap;max-width:100%;min-width:0}#kg-cuenta{flex:1 1 100%;max-width:100%;margin-top:.2rem}}" +
    "#kg-cuenta .kg-cuenta-nivel{color:var(--secondary);font-size:.72rem;font-weight:700;letter-spacing:.5px;text-transform:uppercase;margin-top:-4px}" +
    "#kg-cuenta .kg-cuenta-quien{color:var(--gray);min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".kg-cuenta-botones{display:flex;gap:6px;flex-wrap:wrap}" +
    ".kg-btn{font:inherit;font-size:.8rem;padding:5px 12px;border-radius:8px;cursor:pointer;" +
    "border:1px solid var(--secondary);background:transparent;color:var(--secondary);transition:box-shadow .2s}" +
    ".kg-btn{text-decoration:none!important;display:inline-block}" +
    ".kg-btn:hover{box-shadow:0 0 8px rgba(93,255,154,.3)}" +
    ".kg-btn-sec{border-color:var(--lightgray);color:var(--gray)}" +
    ".kg-enlace{font:inherit;background:none;border:none;padding:0;color:var(--secondary);cursor:pointer;text-decoration:underline}" +
    "#kg-modal{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;padding:16px}" +
    ".kg-modal-caja{background:var(--light);color:var(--dark);border:1px solid var(--lightgray);border-radius:12px;" +
    "padding:18px 20px;width:min(460px,100%);max-height:85vh;overflow:auto;box-sizing:border-box}" +
    ".kg-modal-cabecera{display:flex;align-items:center;justify-content:space-between;gap:8px}" +
    ".kg-modal-cabecera h3{margin:0}" +
    ".kg-modal-x{font-size:1.5rem;line-height:1;background:none;border:none;color:var(--gray);cursor:pointer}" +
    ".kg-form{display:flex;flex-direction:column;gap:10px;margin-top:12px}" +
    ".kg-form input,#kg-notas textarea{font:inherit;padding:8px 10px;border-radius:8px;border:1px solid var(--lightgray);" +
    "background:rgba(255,255,255,.03);color:var(--dark);box-sizing:border-box;width:100%}" +
    ".kg-form .kg-enlace{align-self:flex-start;font-size:.8rem}" +
    ".kg-google{display:flex;align-items:center;justify-content:center;gap:10px;min-height:44px;padding:0 14px;border-radius:8px;border:1px solid #dadce0;background:#fff;color:#1f1f1f;font:inherit;font-weight:600;cursor:pointer}" +
    ".kg-google:hover{background:#f7f8f8}.kg-google:disabled{opacity:.6;cursor:default}" +
    ".kg-separador{display:flex;align-items:center;gap:10px;font-size:.78rem;color:var(--gray)}" +
    ".kg-separador::before,.kg-separador::after{content:'';flex:1;border-top:1px solid var(--lightgray)}" +
    ".kg-aviso{margin:0;font-size:.85rem;color:var(--gray);min-height:1em}" +
    ".kg-lista{display:flex;flex-direction:column;gap:8px;margin-top:12px}" +
    ".kg-lista-item{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:1px solid var(--lightgray);" +
    "border-radius:8px;text-decoration:none!important}" +
    ".kg-lista-item:hover{border-color:var(--secondary)}" +
    ".kg-lista-titulo{font-weight:600;color:var(--secondary)}" +
    ".kg-lista-texto{font-size:.85rem;color:var(--dark);white-space:pre-wrap}" +
    ".kg-lista-fecha{font-size:.7rem;color:var(--gray)}" +
    "#kg-notas{margin-top:2rem;display:flex;flex-direction:column;gap:14px}" +
    "#kg-notas h3{margin:0 0 6px 0;font-size:1rem}" +
    ".kg-avance-botones{display:flex;gap:6px;flex-wrap:wrap;align-items:center}" +
    ".kg-avance-botones .kg-btn{min-height:40px}" +
    ".kg-avance-botones .kg-btn[aria-pressed=true]{background:var(--secondary);border-color:var(--secondary);color:var(--light);font-weight:700}" +
    ".kg-nota-autora{border-left:3px solid var(--tertiary);padding:8px 14px;border-radius:0 8px 8px 0;background:rgba(255,255,255,.02)}" +
    ".kg-nota-autora p{margin:.4rem 0}.kg-nota-autora .kg-nota-plano{margin:0;white-space:pre-wrap}" +
    ".kg-nota-autora .kg-nota-cuerpo>:first-child{margin-top:0}.kg-nota-autora .kg-nota-cuerpo>:last-child{margin-bottom:0}" +
    ".kg-nota-autora img{max-width:100%;height:auto}" +
    ".kg-nota-mia textarea{resize:vertical;min-height:90px}" +
    ".kg-nota-pie{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;font-size:.8rem;color:var(--gray)}" +
    ".kg-estado{margin-left:auto}" +
    ".kg-nota-invita{font-size:.85rem;color:var(--gray);margin:0}" +
    ".kg-form textarea{font:inherit;padding:8px 10px;border-radius:8px;border:1px solid var(--lightgray);" +
    "background:rgba(255,255,255,.03);color:var(--dark);box-sizing:border-box;width:100%;resize:vertical}" +
    ".kg-corazon{display:flex;align-items:center;gap:10px;margin:2rem 0 1rem;flex-wrap:wrap}" +
    ".kg-corazon-btn{font:inherit;font-size:1.1rem;padding:6px 16px;border-radius:999px;cursor:pointer;" +
    "border:1px solid var(--lightgray);background:transparent;color:var(--gray);transition:all .2s}" +
    ".kg-corazon-btn:hover{border-color:var(--tertiary);color:var(--tertiary)}" +
    ".kg-corazon-btn.dado{border-color:var(--tertiary);color:var(--tertiary);background:rgba(255,79,216,.08)}" +
    ".kg-corazon-nota{font-size:.85rem;color:var(--gray)}" +
    ".blog-fecha{color:var(--gray);font-size:.9rem;margin-top:0}" +
    ".blog-resumen{font-size:1.1rem;color:var(--darkgray);border-left:3px solid var(--secondary);padding-left:12px}" +
    ".kg-blog-lista li{margin:.6rem 0}" +
    ".kg-sugerir-pie{font-size:.85rem;margin:.4rem 0 0}" +
    ".fuente-glifo{font-size:.8rem;color:var(--gray)}" +
    ".kg-azar-pie{margin:2rem 0 1rem;text-align:center}" +
    ".kg-azar{font:inherit;font-size:.95rem;padding:.45rem .95rem;border:1px solid var(--secondary);border-radius:999px;background:transparent;color:var(--secondary);cursor:pointer;transition:background .15s,color .15s}" +
    ".kg-azar:hover{background:var(--secondary);color:var(--light)}.kg-azar:disabled{opacity:.6;cursor:wait}" +
    ":root[saved-theme=dark] .kg-azar{box-shadow:0 0 10px color-mix(in srgb,var(--secondary) 45%,transparent)}";
  document.head.appendChild(css);

  // ------------------------------------------------------------- blog: un texto al azar
  // En el índice del blog y al final de cada post: botón que abre otro post publicado al azar.
  function azarBlog() {
    var ruta = rutaBlog();
    if (!ruta || document.querySelector(".kg-azar-pie")) return;
    var ancla = ruta.indice ? document.querySelector(".kg-blog-lista") : articulo();
    if (!ancla) return;
    var caja = el("div", { class: "kg-azar-pie" });
    var boton = el("button", { type: "button", class: "kg-azar", title: "Abre un texto del blog al azar",
      texto: ruta.indice ? "🎲 Llévame a un texto al azar" : "🎲 Llévame a otro texto al azar" });
    boton.addEventListener("click", function () {
      boton.disabled = true;
      sb.from("posts").select("slug").eq("publicado", true).then(function (r) {
        boton.disabled = false;
        var otros = (r.data || []).filter(function (p) { return p.slug !== ruta.post; });
        if (!otros.length) return;
        var url = BASE + "/blog/" + otros[Math.floor(Math.random() * otros.length)].slug;
        if (typeof window.spaNavigate === "function") window.spaNavigate(new URL(url, location.href));
        else location.href = url;
      });
    });
    caja.appendChild(boton);
    ancla.insertAdjacentElement("afterend", caja);
  }

  // ------------------------------------------------------------- arranque
  function alNavegar() {
    if (!sb) return;
    cajaLateral();
    panelPagina();
    corazones();
    blogVivo();
    azarBlog();
    enlacePie();
  }

  cargarSdk().then(function () {
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    sb.auth.onAuthStateChange(function (evento, sesion) {
      // Tras pulsar el enlace de "olvidé la contraseña", Supabase abre la web con esta sesión especial.
      if (evento === "PASSWORD_RECOVERY") {
        var nueva = prompt("Escribe tu nueva contraseña (mín. 6 caracteres):");
        if (nueva && nueva.length >= 6) sb.auth.updateUser({ password: nueva });
      }
      // Fuera del callback: Supabase recomienda no llamar a la API dentro de él.
      setTimeout(function () {
        if (sesion) vigilarInactividad(sb); // al cerrar, onAuthStateChange repinta sin sesión
        refrescarSesion(sesion).then(alNavegar);
      }, 0);
    });
  }).catch(function () { /* sin conexión con el CDN: el sitio funciona igual, sin notas */ });

  document.addEventListener("nav", alNavegar);
})();
