# Kanji Garden · Lógica del sistema (diciembre 2026)

Documentación en diagramas Mermaid de cómo funciona Kanji Garden. Sustituye a los diagramas
antiguos (`arquitectura_build_flow`, `arquitectura_build_modulos.md` y
`Kanji Joyo JLPT Content Generation Pipeline-2026-10-29-170846.mmd`), que describían la
versión que leía los datos de Google Sheets.

Hoy los datos viven en **Supabase**, un workflow de **GitHub Actions** los convierte en
Markdown con `build_test.js`, **Quartz** compila el sitio y se publica en **GitHub Pages**.
En el navegador, varios scripts inyectados añaden práctica de trazo, filtros, notas, blog en
vivo, buscador por dibujo/radicales y contador de visitas.

Índice:

1. [Arquitectura general](#1-arquitectura-general)
2. [Workflow de despliegue (`deploy.yml`)](#2-workflow-de-despliegue-deployyml)
3. [Generación de contenido (`build_test.js`)](#3-generación-de-contenido-build_testjs)
4. [Funciones auxiliares de `build_test.js`](#4-funciones-auxiliares-de-build_testjs)
5. [Archivos generados y qué los consume](#5-archivos-generados-y-qué-los-consume)
6. [Scripts del navegador](#6-scripts-del-navegador)
7. [Notas, blog en vivo, corazones y buzón](#7-notas-blog-en-vivo-corazones-y-buzón)
8. [Editor de tablas (`/editor/`)](#8-editor-de-tablas-editor)
9. [Buscador (`/buscar/`) y analizador de frases (`/analizador/`)](#9-buscador-buscar-y-analizador-de-frases-analizador)
10. [Workflow «Glyph origin desde Wiktionary»](#10-workflow-glyph-origin-desde-wiktionary)
11. [Modelo de datos en Supabase](#11-modelo-de-datos-en-supabase)

---

## 1. Arquitectura general

```mermaid
flowchart LR
    subgraph Admin["Administradora"]
        ED["/editor/<br/>editor.html"]
        SQL["Panel de Supabase<br/>SQL Editor / Table Editor"]
    end

    subgraph SB["Supabase"]
        direction TB
        TM[("Tablas maestras<br/>kanji · vocabulario · gramatica")]
        TU[("Tablas de usuarios<br/>notas · posts · corazones<br/>sugerencias · admins")]
        ST[("Storage<br/>bucket blog")]
        AUTH["Auth<br/>cuentas y sesiones"]
        RPC["Funciones RPC<br/>huella_maestra · es_admin<br/>corazones_total · post_publicado"]
    end

    subgraph GHA["GitHub Actions"]
        DEP["deploy.yml<br/>Actualizar y Desplegar Jardín<br/>cron diario 04:00 UTC + manual"]
        GLI["glifos.yml<br/>Glyph origin desde Wiktionary<br/>solo manual"]
    end

    subgraph EXT["Fuentes externas"]
        ASSETS["Repo kanjium-assets<br/>imágenes por carácter"]
        QZ["Quartz<br/>commit fijado QUARTZ_REF"]
        EDRDG["EDRDG / jmdict-simplified<br/>RADKFILE + KANJIDIC2"]
        WIKT["Wiktionary en inglés"]
        KURO["npm kuromoji + IPADIC"]
    end

    subgraph WEB["GitHub Pages · HanakoMatcha.github.io/Kanji_Garden"]
        SITE["Sitio Quartz<br/>kanji · componentes · vocab<br/>gramatica · colecciones · blog"]
        PAG["Páginas independientes<br/>/buscar/ · /analizador/ · /editor/"]
        STATIC["static/<br/>catalogos · analizador.json<br/>buscador.json · kuromoji"]
    end

    subgraph NAV["Navegador del visitante"]
        JS["Scripts inyectados<br/>practicador · catalogo · visitas<br/>notas · buscador_quartz"]
        CDN["CDNs<br/>HanziWriter · jsDelivr · supabase-js"]
        GOOG["Google Input Tools<br/>Google Translate"]
        GC["GoatCounter"]
    end

    ED -->|"lee/escribe con sesión admin (RLS)"| TM
    ED --> TU
    ED --> ST
    SQL --> SB

    DEP -->|"clave secreta service_role"| RPC
    DEP -->|"lee tablas"| TM
    DEP -->|"lee posts publicados"| TU
    DEP --> ASSETS
    DEP --> QZ
    DEP --> EDRDG
    DEP --> KURO
    DEP -->|"publica"| WEB

    GLI --> WIKT
    GLI -->|"PATCH Glyph origin (Wikt)"| TM

    WEB --> NAV
    JS -->|"clave anon + RLS"| TU
    JS --> AUTH
    JS --> STATIC
    JS --> CDN
    JS --> GOOG
    JS --> GC
    SITE -->|"imágenes"| ASSETS
```

---

## 2. Workflow de despliegue (`deploy.yml`)

Tres jobs: `revisar` decide si hace falta reconstruir, `construir` genera el sitio y
`desplegar` lo publica y deja una marca en la caché para no repetir trabajo.

```mermaid
flowchart TD
    T1(["cron '0 4 * * *'"]) --> R0
    T2(["workflow_dispatch<br/>input forzar"]) --> R0

    subgraph REV["Job 1 · revisar"]
        R0["checkout"] --> R1["POST rpc/huella_maestra<br/>filas + última edición de<br/>kanji, vocabulario, gramatica, posts"]
        R1 --> R2["sha256 de la huella de datos<br/>+ hashFiles de los archivos de código"]
        R2 --> R3["clave = publicado-codigo-HASH-hojas-HUELLA"]
        R3 --> R4{"¿forzar?"}
        R4 -- "no" --> R5["cache/restore lookup-only<br/>.marca-publicado con esa clave"]
        R4 -- "sí" --> R6
        R5 --> R6{"¿cache-hit?"}
    end

    R6 -- "sí: nada cambió" --> FIN0(["Se omite la reconstrucción"])
    R6 -- "no" --> C0

    subgraph CON["Job 2 · construir (timeout 130 min)"]
        C0["checkout + Node 22"] --> C1["Si falta package.json:<br/>clonar Quartz en QUARTZ_REF<br/>conservando build_test.js y favicon.png"]
        C1 --> C2["Caché de ~/.npm<br/>npm ci + kuromoji@0.1.2"]
        C2 --> C3["Limpiar content/, catalogos/,<br/>analizador_datos.json, public/, .quartz-cache"]
        C3 --> C4["node build_test.js<br/>(ver diagrama 3)"]
        C4 --> C5["Parchear quartz.config.default.yaml con sed:<br/>baseUrl, pageTitle, paleta clara/oscura,<br/>graph en carpetas/etiquetas, sin og-image,<br/>opciones del graph local y global"]
        C5 --> C6["favicon.png → icon.png"]
        C6 --> C7["Inyectar estilos en custom.scss"]
        C7 --> C8["Quitar Explorer y popovers"]
        C8 --> C9["npx quartz build → public/"]
        C9 --> C10["Copiar catalogos/*.json<br/>→ public/static/catalogos/"]
        C10 --> C11["Publicar /analizador/ y /editor/<br/>analizador_datos.json → static/analizador.json<br/>kuromoji.js + dict → static/kuromoji/"]
        C11 --> C12{"¿buscador.json del EDRDG<br/>en caché de este mes?"}
        C12 -- "sí" --> C15
        C12 -- "no" --> C13["1º gh release download<br/>scriptin/jmdict-simplified"]
        C13 -- "falla" --> C14["2º respaldo: servidor del EDRDG<br/>kradzip.zip + kanjidic2.xml.gz"]
        C13 -- "ok" --> C13b["node buscador_datos.cjs"]
        C14 --> C13b
        C13b --> C13c["Guardar .edrdg-cache en caché"]
        C13c --> C15["Publicar /buscar/<br/>+ static/buscador.json"]
        C15 --> C16["Recorrer public/**/*.html e inyectar en head:<br/>HanziWriter CDN + practicador.js + catalogo.js<br/>+ visitas.js + notas.js + buscador_quartz.js<br/>y firma en el pie"]
        C16 --> C17["Optimizar contentIndex.json:<br/>borrar el texto completo,<br/>poner texto corto de busqueda_vocab.json,<br/>añadir entradas gemelas carpeta/index para el graph"]
        C17 --> C18["upload-pages-artifact ./public"]
    end

    C18 --> D0

    subgraph DES["Job 3 · desplegar"]
        D0["deploy-pages"] --> D1["Crear .marca-publicado"]
        D1 --> D2["cache/save con la clave de revisar"]
    end

    D2 --> FIN1(["Sitio publicado en GitHub Pages"])
```

---

## 3. Generación de contenido (`build_test.js`)

`main()` lee Supabase con la clave secreta (paginando de 1000 en 1000) y escribe Markdown en
`./content`. Si `kanji` o `vocabulario` fallan o vienen vacías, el build se detiene para que la web
publicada no se quede sin datos. Gramática y blog, en cambio, solo avisan si fallan.

```mermaid
flowchart TD
    START(["main()"]) --> IMG["cargarIndiceImagenes()<br/>GitHub Trees API de kanjium-assets<br/>→ Map codepoint → imágenes"]
    IMG --> K0

    subgraph E1["1 · Kanji"]
        K0["leerTabla('kanji')"] --> K1["mapaSignificados<br/>kanjiConFicha"]
        K1 --> K2["Por cada fila: getValor() de lecturas,<br/>significado, componentes, kyūjitai,<br/>etimología, glifo, radical, trazos, JLPT"]
        K2 --> K3["Etiquetas: kanji, joyo, jinmeiyo,<br/>hyougaiji, kyuujitai, jlpt-nX<br/>+ solo para filtros: rad-N, trazos-N"]
        K3 --> K4["Repartir en colecciones<br/>joyo · jinmeiyo · kyuujitai · hyougaiji · jlpt-n5…n1"]
        K4 --> K5["filtrarComponentesValidos()<br/>→ componentesGlobales"]
        K5 --> K6["datosAnalizador.k"]
        K6 --> K7["Ficha .md: frontmatter, datos,<br/>Origen del glifo con enlaces a kanji,<br/>limpiarEtimologiaWiktionary(),<br/>seccionPracticadorKanji(), seccionImagenes()"]
        K7 --> K8["escribirSiCambio content/kanji/X.md"]
        K8 --> K9["menuRadicales: glifo más frecuente<br/>de cada radical"]
        K9 --> K10["generarCatalogoPaginado /kanji<br/>con filtros + menús Radical y Trazos"]
    end

    K10 --> CP0

    subgraph E2["2 · Componentes"]
        CP0["Por cada componente de componentesGlobales"] --> CP1["Significado desde mapaSignificados<br/>o 'Componente estructural / radical'"]
        CP1 --> CP2["content/componentes/X.md<br/>+ seccionImagenes()"]
        CP2 --> CP3["datosAnalizador.c"]
        CP3 --> CP4["generarCatalogoPaginado /componentes<br/>sin filtros"]
    end

    CP4 --> V0

    subgraph E3["3 · Vocabulario"]
        V0["leerTabla('vocabulario')"] --> V1["Por palabra: kana, ES, EN, FR, DE,<br/>繁體, 简体, pinyin, JLPT"]
        V1 --> V2["extraerKanjis() → enlaces a kanji/"]
        V2 --> V3["content/vocab/X.md"]
        V3 --> V4["busquedaVocab: kana + ES + EN<br/>con copia sin tildes"]
        V4 --> V5["datosAnalizador.v"]
        V5 --> V6["busqueda_vocab.json"]
        V6 --> V7["generarCatalogoPaginado /vocab<br/>con filtros JLPT"]
    end

    V7 --> G0

    subgraph E4["4 · Gramática (try/catch: no tumba el build)"]
        G0["leerTabla('gramatica')"] --> G1["Limpiar restos de scraping<br/>del punto gramatical"]
        G1 --> G2["Slug único sin pisar index / pagina-N"]
        G2 --> G3["Etiquetas gramatica, jlpt-nX, gtipo-*<br/>tipo traducido con TIPOS_GRAMATICA_ES"]
        G3 --> G4["Enlaces solo a kanji y vocab que existen"]
        G4 --> G5["Ejemplos: 1ª línea japonés, resto traducción"]
        G5 --> G6["content/gramatica/slug.md<br/>+ datosAnalizador.g"]
        G6 --> G7["Catálogo /gramatica ordenado N5→N1<br/>con chips de Tipo"]
        G7 --> G8["colecciones/gramatica-n5…n1"]
    end

    G8 --> COL

    subgraph E5["5 · Colecciones de kanji"]
        COL["generarCatalogoPaginado por cada colección no vacía<br/>content/colecciones/clave/"]
    end

    COL --> B0

    subgraph E6["6 · Blog (opcional)"]
        B0["leerSupabase('posts', publicado=is.true)"] --> B1["Ordenar por fecha desc"]
        B1 --> B2["content/blog/slug.md<br/>etiquetas normalizadas"]
        B2 --> B3["content/blog/index.md<br/>lista manual de posts"]
    end

    B3 --> P0

    subgraph E7["7 · Portada y datos finales"]
        P0["content/index.md<br/>enlaces a catálogos, niveles y colecciones"] --> P1["analizador_datos.json<br/>k · c · v · g"]
    end

    P1 --> FIN(["Fin"])
```

### Cómo se genera un catálogo paginado

```mermaid
flowchart TD
    A["generarCatalogoPaginado({directorio, rutaBase,<br/>titulo, items, porPagina=50, render, filtrosHtml})"] --> B{"¿tiene filtrosHtml?"}
    B -- "sí" --> C["Exportar el universo completo<br/>catalogos/ID.json = {porPagina, items:[[tags, html]]}"]
    C --> D["Marcar el contenedor de filtros<br/>con data-catalogo y data-por-pagina"]
    B -- "no" --> E
    D --> E["Trocear items de 50 en 50"]
    E --> F["Por página: barra de paginación,<br/>rejilla de tarjetas,<br/>enlaces ocultos [[carpeta/X|X]] para el graph"]
    F --> G["index.md para la página 1,<br/>pagina-N.md para el resto"]
    G --> H["escribirSiCambio()"]
```

---

## 4. Funciones auxiliares de `build_test.js`

```mermaid
flowchart LR
    subgraph Datos["Lectura de datos"]
        LS["leerSupabase(tabla, filtro)<br/>paginado con Range"]
        LT["leerTabla(tabla)<br/>falla si vacía o sin clave"]
        GV["getValor(row, nombres)<br/>acepta varios nombres de columna"]
        EV["esVerdadero()"]
        LT --> LS
    end

    subgraph Texto["Limpieza y formato"]
        NS["nombreSeguro()"]
        YS["yamlStr()"]
        EH["escaparHtml() · escaparMd()"]
        SS["slugSimple()"]
        LTG["limpiarTextoGramatica()"]
        TB["textoBusqueda()<br/>añade copia sin tildes"]
        SB["significadoBreve()"]
    end

    subgraph Kanji["Kanji y componentes"]
        EK["extraerKanjis()"]
        FC["filtrarComponentesValidos()"]
        EJ["etiquetaJlpt()"]
        NT["numeroTrazos() · etiquetaTrazos()<br/>trazosDeRadical()"]
    end

    subgraph Etim["Etimología Wiktionary"]
        LEW["limpiarEtimologiaWiktionary()"]
        RPW["renderPlantillaWiktionary()<br/>inh, der, bor, cog, m…"]
        TCI["traducirCodigosIdioma()<br/>idiomas_wiktionary.json"]
        DCS["decidirCodigoSuelto()"]
        LEW --> RPW
        LEW --> TCI
        TCI --> DCS
    end

    subgraph UI["Bloques de HTML/Markdown"]
        RBP["renderBarraPaginacion()"]
        RFC["renderFiltrosCatalogo()<br/>chips JLPT / taxonomía / extra"]
        RMR["renderMenusRadicalTrazos()"]
        SPK["seccionPracticadorKanji()"]
        SI["seccionImagenes()<br/>orden: origin, tensho, gyosho, sousho, kso_images"]
        GCP["generarCatalogoPaginado()"]
        GCP --> RBP
    end

    subgraph Salida["Escritura"]
        ESC["escribirSiCambio()<br/>solo escribe si el contenido cambió"]
    end

    GCP --> ESC
    SI -->|"usa"| IDX[("indiceImagenes<br/>cargarIndiceImagenes()")]
```

---

## 5. Archivos generados y qué los consume

```mermaid
flowchart LR
    BT["build_test.js"] --> CONTENT["content/**/*.md"]
    BT --> CATS["catalogos/*.json"]
    BT --> BV["busqueda_vocab.json"]
    BT --> AD["analizador_datos.json"]
    BD["buscador_datos.cjs"] --> BJ[".edrdg-cache/buscador.json"]

    CONTENT -->|"npx quartz build"| HTML["public/**/*.html<br/>+ static/contentIndex.json"]
    BV -->|"paso Optimizar"| HTML
    CATS -->|"copia"| SCATS["public/static/catalogos/"]
    AD -->|"copia"| SAN["public/static/analizador.json"]
    BJ -->|"copia"| SBU["public/static/buscador.json"]

    SCATS --> CJ["catalogo.js<br/>filtros de catálogos"]
    SAN --> AN["/analizador/"]
    SAN --> BU["/buscar/"]
    SAN --> BQ["buscador_quartz.js"]
    SBU --> BU
    SBU --> BQ
    HTML --> SEARCH["Buscador de Quartz"]
```

---

## 6. Scripts del navegador

Todos se inyectan en el `<head>` de cada página con `data-persist`, así sobreviven a la
navegación SPA de Quartz y se reactivan con el evento `nav`.

```mermaid
flowchart TD
    LOAD(["Carga de página / evento nav de Quartz"]) --> P
    LOAD --> C
    LOAD --> V
    LOAD --> N
    LOAD --> Q

    subgraph P["practicador.js"]
        P1["Busca .kanji-quiz-container"] --> P2["Espera a HanziWriter"]
        P2 --> P3["HanziWriter.create con paleta clara/oscura"]
        P3 --> P4["Botones: Trazar (quiz) · Ver orden · Limpiar"]
        P5["MutationObserver del tema"] --> P3
    end

    subgraph C["catalogo.js"]
        C1["Lee ?f=etiquetas&p=página de la URL"] --> C2{"¿hay chips activos?"}
        C2 -- "no" --> C3["Muestra las 50 tarjetas estáticas"]
        C2 -- "sí" --> C4["fetch static/catalogos/ID.json"]
        C4 --> C5["Filtra el universo completo:<br/>mismo grupo = O, grupos distintos = Y"]
        C5 --> C6["Repagina de 50 en 50 y añade la base del sitio a los enlaces"]
        C4 -- "falla" --> C7["Respaldo: filtra solo la página actual"]
    end

    subgraph V["visitas.js"]
        V1["Carga GoatCounter sin conteo automático"] --> V2["count({path}) en cada navegación"]
        V2 --> V3["Muestra el total bajo la búsqueda"]
    end

    subgraph N["notas.js"]
        N1["Cliente Supabase con clave anon"] --> N2["Sesión, caja lateral, modales"]
        N2 --> N3["Panel de notas en la página"]
        N2 --> N4["Corazones y blog en vivo"]
        N2 --> N5["Buzón de sugerencias en el pie"]
        N2 --> N6["Cierre por inactividad (1 h)"]
    end

    subgraph Q["buscador_quartz.js"]
        Q1["Al abrir el Search de Quartz añade:<br/>✍ Dibujar · 部 Radicales"] --> Q2["Dibujo → Google Input Tools"]
        Q1 --> Q3["Radicales → static/buscador.json"]
        Q2 --> Q4["Escribe el kanji en la caja<br/>y dispara input: Quartz busca"]
        Q3 --> Q4
    end
```

---

## 7. Notas, blog en vivo, corazones y buzón

La seguridad la aplica Postgres con RLS; el JavaScript solo pinta la interfaz.

```mermaid
sequenceDiagram
    autonumber
    actor U as Visitante
    participant N as notas.js
    participant A as Supabase Auth
    participant DB as Supabase (RLS)

    U->>N: Abre una página (evento nav)
    N->>A: getSession()
    alt Con sesión
        N->>DB: rpc es_admin()
        N->>DB: select notas propias del slug
    end
    N->>DB: select notas públicas de admins del slug
    DB-->>N: Nota de la autora (visible para todos)
    N-->>U: Panel de notas

    U->>N: Guarda una nota
    N->>DB: upsert notas (user_id, slug)
    Note over DB: Solo admins pueden marcar publica = true

    opt Página del blog
        N->>DB: select posts publicados
        alt Versión más nueva que la compilada o sin página
            N-->>U: Muestra la versión de Supabase
        else Despublicado o borrado
            N-->>U: Avisa de que ya no está
        end
        N->>DB: rpc corazones_total(slug)
        U->>N: Pulsa ❤ (requiere cuenta)
        N->>DB: insert/delete corazones
    end

    U->>N: Enviar sugerencia (con o sin cuenta)
    N->>DB: insert sugerencias
    Note over DB: Solo admins las leen

    loop Cada actividad
        N->>N: Actualiza la marca de actividad (compartida con Vorágine)
    end
    N->>A: signOut tras 1 h sin actividad
```

---

## 8. Editor de tablas (`/editor/`)

```mermaid
flowchart TD
    E0(["/editor/"]) --> E1["supabase-js desde jsDelivr"]
    E1 --> E2{"¿sesión iniciada?"}
    E2 -- "no" --> E3["Formulario de acceso"]
    E3 --> E2
    E2 -- "sí" --> E4{"rpc es_admin()"}
    E4 -- "no" --> E5["Acceso denegado"]
    E4 -- "sí" --> E6["Pestañas: vocabulario · kanji ·<br/>gramatica · blog · sugerencias<br/>con recuento de filas"]
    E6 --> E7["Buscar en las columnas definidas en TABLAS"]
    E7 --> E8["Ficha de edición"]
    E8 --> E9["Aviso de duplicados por valor principal"]
    E8 --> E10["Vocabulario: autocompletar<br/>kuromoji (lectura) + Google Translate<br/>(EN, FR, DE, 繁體, 简体, pinyin)"]
    E8 --> E11["Blog: slug automático desde el título<br/>e imágenes reducidas a WebP ≤1200 px<br/>→ Storage bucket blog"]
    E9 --> E12["Guardar → insert/update en Supabase"]
    E10 --> E12
    E11 --> E12
    E12 --> E13(["El cron diario detecta el cambio<br/>con huella_maestra y reconstruye"])
    E8 -.-> E14["Sesión caducada con cambios sin guardar:<br/>pide la contraseña sin perder lo escrito"]
```

---

## 9. Buscador (`/buscar/`) y analizador de frases (`/analizador/`)

```mermaid
flowchart TD
    subgraph BUS["/buscar/ · buscador.html"]
        B0["Carga static/analizador.json"] --> B1["Caja de búsqueda"]
        B1 --> B2{"¿un único kanji con ficha?"}
        B2 -- "sí" --> B3["Ir a /kanji/X"]
        B2 -- "no" --> B4["Ir a /analizador/ con la frase"]
        B5["Pestaña Dibujo:<br/>lienzo con guías en cruz"] --> B6["POST Google Input Tools<br/>handwriting"]
        B6 --> B7["Candidatos: primero caracteres sueltos"]
        B8["Pestaña Radicales:<br/>static/buscador.json"] --> B9["Intersección de kanji<br/>por radicales elegidos"]
        B9 --> B10["Solo se habilitan radicales posibles<br/>(como jisho) · orden por trazos"]
        B7 --> B1
        B10 --> B1
    end

    subgraph ANA["/analizador/ · analizador.html"]
        A0["Carga kuromoji + diccionario IPADIC<br/>desde static/kuromoji/"] --> A2
        A1["Carga static/analizador.json"] --> A2["Tokenizar la frase"]
        A2 --> A3["Detectar patrones gramaticales<br/>sobre los tokens"]
        A3 --> A4["Agrupar en bloques tipo 文節"]
        A4 --> A5["Enlazar con kanji, componentes,<br/>vocabulario y gramática del jardín"]
        A5 --> A6["Dibujar árbol SVG + furigana<br/>+ tarjetas por bloque"]
    end
```

---

## 10. Workflow «Glyph origin desde Wiktionary»

```mermaid
flowchart TD
    S0(["workflow_dispatch<br/>modo: faltantes | todos · limite"]) --> S1["node scripts/glifos_wiktionary.mjs"]
    S1 --> S2["GET rest/v1/kanji con la clave secreta"]
    S2 --> S3{"modo"}
    S3 -- "faltantes" --> S4["Solo filas con Glyph origin (Wikt) NULL"]
    S3 -- "todos" --> S5["Todas las filas"]
    S4 --> S6["Aplicar --limite"]
    S5 --> S6
    S6 --> S7["Lotes de 50: action=query wikitexto<br/>¿tiene sección Glyph origin?<br/>(Translingual, Chinese, Japanese)"]
    S7 --> S8["Lotes de 40: action=parse<br/>con marcas KGMARCA y sondas KGOC<br/>para la lectura en chino antiguo"]
    S8 --> S9["wikt_html.mjs: separarLote() + htmlATexto()"]
    S9 --> S10["PATCH rest/v1/kanji?id=eq.N<br/>'' si no hay sección"]
    S7 -.-> S11["Pausa 1,5 s entre peticiones,<br/>maxlag y Retry-After, hasta 8 intentos"]
    S10 --> S12(["El siguiente deploy muestra<br/>«Origen del glifo» en cada ficha"])
```

---

## 11. Modelo de datos en Supabase

Las tablas maestras conservan los nombres de columna de las antiguas hojas de Google Sheets
(todas de texto), por eso `getValor()` acepta varios nombres por campo. Aquí se muestran
abreviados.

```mermaid
erDiagram
    AUTH_USERS ||--o| ADMINS : "puede ser"
    AUTH_USERS ||--o{ NOTAS : "escribe"
    AUTH_USERS ||--o{ CORAZONES : "da"
    AUTH_USERS |o--o{ SUGERENCIAS : "envía"
    POSTS ||--o{ CORAZONES : "recibe (post_slug)"

    ADMINS {
        uuid user_id PK
    }
    NOTAS {
        bigint id PK
        uuid user_id FK
        text slug "página del jardín"
        text titulo
        text texto
        boolean publica "solo admins"
        timestamptz actualizada
    }
    POSTS {
        bigint id PK
        text titulo
        text slug UK
        date fecha
        text resumen
        text texto
        text etiquetas
        boolean publicado
        timestamptz actualizada
    }
    CORAZONES {
        text post_slug PK
        uuid user_id PK
        timestamptz creado
    }
    SUGERENCIAS {
        bigint id PK
        text pagina
        text texto
        text contacto
        uuid user_id FK
        boolean resuelta
        timestamptz creada
    }
    KANJI {
        bigint id PK
        text Kanji
        text Significado
        text Onyomi_Kunyomi
        text Componentes
        text Etimologia
        text Glyph_origin_Wikt
        text Joyo_Jinmeiyo_Kyujitai_Hyougaiji
        text JLPT
        text Radical_y_trazos_Wikt
        timestamptz actualizada
    }
    VOCABULARIO {
        bigint id PK
        text Nihongo "日本語"
        text Kana
        text Espanol_English_Francais_Deutsch
        text Chino_tradicional_simplificado_Pinyin
        text JLPT
        timestamptz actualizada
    }
    GRAMATICA {
        bigint id PK
        text Grammar_point
        text Reading
        text JLPT_Level
        text Type
        text Meaning
        text Explanation
        text Examples
        timestamptz actualizada
    }
```

### Quién puede hacer qué

```mermaid
flowchart LR
    ANON["Visitante sin cuenta<br/>(clave anon)"]
    USER["Usuaria con cuenta"]
    ADM["Admin<br/>(fila en admins)"]
    SR["Build de GitHub<br/>(service_role, salta RLS)"]

    ANON -->|"lee"| NP["notas públicas de admins"]
    ANON -->|"lee"| PP["posts publicados"]
    ANON -->|"rpc"| CT["corazones_total"]
    ANON -->|"inserta"| SUG["sugerencias"]

    USER -->|"CRUD propias"| NOT["notas privadas"]
    USER -->|"da/quita"| COR["corazones"]

    ADM -->|"CRUD"| MAE["kanji · vocabulario · gramatica"]
    ADM -->|"CRUD + borradores"| POS["posts"]
    ADM -->|"lee/resuelve/borra"| SUG
    ADM -->|"sube/borra"| STO["Storage blog"]
    ADM -->|"marca"| NP

    SR -->|"lee"| MAE
    SR -->|"lee publicados"| POS
    SR -->|"rpc"| HM["huella_maestra"]
    SR -->|"PATCH Glyph origin"| MAE
```
