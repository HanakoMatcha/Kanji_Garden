#!/usr/bin/env python3
"""Importa un libro de 青空文庫 al Laboratorio (tabla lab_libros de Supabase).

Uso: SUPABASE_SECRET_KEY=… python3 scripts/importar_aozora.py https://www.aozora.gr.jp/cards/000879/card92.html
     (con --seco solo imprime el resumen y escribe libro.json, sin tocar Supabase)

Formato de «contenido»: {"parrafos": [...]} donde cada elemento es
  {"h": "一"}                        título de capítulo
  {"p": [seg, seg, …]}               párrafo; cada seg es
      "texto"                        texto llano
      ["漢字", "かんじ"]              ruby (furigana)
      {"g": "https://…png", "alt": "※(…)"}   外字 (carácter que 青空文庫 guarda como imagen)
"""
import json
import re
import sys
import urllib.parse
import urllib.request
from html.parser import HTMLParser

SUPABASE_URL = "https://hkobulaglbllhosujlqz.supabase.co"
UA = "KanjiGarden-Laboratorio/1.0 (personal Aozora Bunko reader)"


def gaiji_unicode(alt):
    """«※(「…」、第3水準1-87-71)» → el carácter Unicode (JIS X 0213), o None si no se puede."""
    m = re.search(r"第[34]水準(\d)-(\d+)-(\d+)", alt or "")
    if not m:
        m2 = re.search(r"U\+([0-9A-Fa-f]{4,6})", alt or "")
        return chr(int(m2.group(1), 16)) if m2 else None
    men, ku, ten = (int(x) for x in m.groups())
    b = bytes([0xA0 + ku, 0xA0 + ten])
    if men == 2:
        b = b"\x8f" + b
    try:
        c = b.decode("euc_jis_2004")
        return c if c and "\ufffd" not in c else None
    except UnicodeDecodeError:
        return None


def bajar(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=60) as r:
        return r.read()


class Lector(HTMLParser):
    def __init__(self, base):
        super().__init__(convert_charrefs=True)
        self.base = base
        self.prof = 0            # profundidad dentro de div.main_text
        self.biblio = 0          # dentro de div.bibliographical_information
        self.parrafos = []
        self.actual = []
        self.ruby = None         # {"rb": "", "rt": ""} mientras se lee un <ruby>
        self.en = None           # "rb" | "rt" | "rp"
        self.notas = 0           # dentro de span.notes (［＃…］): se descarta
        self.titulo_cap = None   # texto de un h3/h4 de capítulo
        self.titulo = ""
        self.autor = ""
        self.cab = None          # "title" | "author"
        self.creditos = []

    # --- utilidades
    def texto(self, t):
        if not t:
            return
        if self.actual and isinstance(self.actual[-1], str):
            self.actual[-1] += t
        else:
            self.actual.append(t)

    def cerrar_parrafo(self):
        segs = [s for s in self.actual if not (isinstance(s, str) and not s.strip())]
        if segs:
            if isinstance(segs[0], str):
                segs[0] = segs[0].lstrip("\r\n")
            self.parrafos.append({"p": segs})
        self.actual = []

    # --- HTMLParser
    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        clase = a.get("class", "")
        if tag == "h1" and "title" in clase:
            self.cab = "title"
        if tag == "h2" and "author" in clase:
            self.cab = "author"
        if tag == "div" and "bibliographical_information" in clase:
            self.biblio = 1
            return
        if self.biblio:
            if tag == "div":
                self.biblio += 1
            if tag == "br":
                self.creditos.append("\n")
            return
        if tag == "div" and "main_text" in clase:
            self.prof = 1
            return
        if not self.prof:
            return
        if tag == "div":
            self.prof += 1
        elif tag == "br":
            self.cerrar_parrafo()
        elif tag in ("h3", "h4", "h5"):
            self.cerrar_parrafo()
            self.titulo_cap = ""
        elif tag == "span" and "notes" in clase:
            self.notas += 1
        elif tag == "span" and self.notas:
            self.notas += 1
        elif tag == "ruby":
            self.ruby = {"rb": "", "rt": ""}
        elif tag in ("rb", "rt", "rp") and self.ruby is not None:
            self.en = tag
        elif tag == "img" and "gaiji" in clase:
            # 外字: si es un carácter de JIS X 0213 se pasa a Unicode (así se puede analizar);
            # si no, se conserva la imagen de 青空文庫.
            c = gaiji_unicode(a.get("alt", ""))
            seg = {"g": urllib.parse.urljoin(self.base, a.get("src", "")), "alt": a.get("alt", "")}
            if self.ruby is not None and self.en in ("rb", None):
                self.ruby["rb"] += c or a.get("alt", "※")
            elif self.titulo_cap is not None:
                self.titulo_cap += c or "※"
            elif c:
                self.texto(c)
            else:
                self.actual.append(seg)

    def handle_endtag(self, tag):
        if tag in ("h1", "h2"):
            self.cab = None
        if self.biblio:
            if tag == "div":
                self.biblio -= 1
            return
        if not self.prof:
            return
        if tag == "div":
            self.prof -= 1
            if self.prof == 0:
                self.cerrar_parrafo()
        elif tag in ("h3", "h4", "h5") and self.titulo_cap is not None:
            if self.titulo_cap.strip():
                self.parrafos.append({"h": self.titulo_cap.strip()})
            self.titulo_cap = None
        elif tag == "span" and self.notas:
            self.notas -= 1
        elif tag == "ruby" and self.ruby is not None:
            r = self.ruby
            self.ruby = None
            self.en = None
            if self.titulo_cap is not None:
                self.titulo_cap += r["rb"]
            elif r["rt"]:
                self.actual.append([r["rb"], r["rt"]])
            else:
                self.texto(r["rb"])
        elif tag in ("rb", "rt", "rp"):
            self.en = None

    def handle_data(self, data):
        if self.cab == "title":
            self.titulo += data
        elif self.cab == "author":
            self.autor += data
        if self.biblio:
            self.creditos.append(data)
            return
        if not self.prof or self.notas:
            return
        data = data.replace("\r", "").replace("\n", "")
        if self.ruby is not None:
            if self.en in ("rb", "rt"):
                self.ruby[self.en] += data
            elif self.en is None:
                self.ruby["rb"] += data
            return
        if self.titulo_cap is not None:
            self.titulo_cap += data
            return
        self.texto(data)


def importar(card_url):
    if not re.match(r"^https?://www\.aozora\.gr\.jp/cards/\d+/card\d+\.html$", card_url):
        sys.exit("URL no válida: debe ser la ficha de 青空文庫 (…/cards/000879/card92.html)")
    ficha = bajar(card_url).decode("utf-8", "replace")
    m = re.search(r'href="(\./files/[^"]+\.html)"', ficha)
    if not m:
        sys.exit("La ficha no tiene versión XHTML para leer en línea.")
    url_libro = urllib.parse.urljoin(card_url, m.group(1))
    crudo = bajar(url_libro)
    texto = crudo.decode("cp932", "replace")
    lector = Lector(url_libro)
    lector.feed(texto)
    creditos = re.sub(r"\n\s*\n+", "\n", "".join(lector.creditos)).strip()
    return {
        "fuente_url": card_url,
        "tipo": "aozora",
        "compartido": True,
        "titulo": lector.titulo.strip() or "(sin título)",
        "autor": lector.autor.strip(),
        "contenido": {"parrafos": lector.parrafos, "fuente": url_libro},
        "creditos": creditos,
    }


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 1:
        sys.exit(__doc__)
    libro = importar(args[0].strip())
    ps = libro["contenido"]["parrafos"]
    caracteres = sum(len(s if isinstance(s, str) else s[0] if isinstance(s, list) else "x") for p in ps for s in p.get("p", []))
    # Solo un resumen en el registro (los registros de Actions de este repositorio son públicos).
    print(f"{libro['titulo']} / {libro['autor']}: {len(ps)} bloques, "
          f"{sum(1 for p in ps if 'h' in p)} capítulos, ~{caracteres} caracteres, "
          f"{sum(1 for p in ps for s in p.get('p', []) if isinstance(s, list))} rubíes, "
          f"{sum(1 for p in ps for s in p.get('p', []) if isinstance(s, dict))} 外字")
    if "--seco" in sys.argv:
        with open("libro.json", "w", encoding="utf-8") as f:
            json.dump(libro, f, ensure_ascii=False, indent=1)
        return
    import os
    clave = os.environ["SUPABASE_SECRET_KEY"]
    req = urllib.request.Request(
        SUPABASE_URL + "/rest/v1/lab_libros?on_conflict=fuente_url",
        data=json.dumps(libro, ensure_ascii=False).encode("utf-8"),
        method="POST",
        headers={"apikey": clave, "Authorization": "Bearer " + clave, "Content-Type": "application/json",
                 "Prefer": "resolution=merge-duplicates,return=minimal"})
    with urllib.request.urlopen(req, timeout=60) as r:
        print("Guardado en el Laboratorio:", r.status)


if __name__ == "__main__":
    main()
