#!/usr/bin/env python3
"""Catálogo de 青空文庫 para el Laboratorio (buscador «Elegir del catálogo»).

Lee la lista oficial de obras (list_person_all_extended_utf8.zip, la que 青空文庫 publica
en index_pages/) y escribe un JSON compacto con lo que el Laboratorio puede importar:
obras sin derechos de autor vigentes y con versión XHTML/HTML (el importador lee esa).

Uso:
  python3 scripts/catalogo_aozora.py lista.zip salida.json

Formato de salida:
  {"v": 1, "fecha": "AAAA-MM-DD", "o": [[ficha, título, lectura, subtítulo, autor, lectura_autor, marcas], …],
   "empezar": [índices en "o"]}
  ficha  = "000879/92"  → https://www.aozora.gr.jp/cards/000879/card92.html
  marcas = bit 1: escritura moderna (新字新仮名) · bit 2: infantil (NDC K…)
"""
import csv
import io
import json
import re
import sys
import zipfile
from datetime import date

# «Para empezar»: cuentos cortos y accesibles. Se buscan por autor y título; los que no aparezcan
# en la lista oficial se omiten solos.
EMPEZAR = [
    ("新美南吉", "ごん狐"), ("新美南吉", "手袋を買いに"), ("新美南吉", "でんでんむしのかなしみ"),
    ("宮沢賢治", "注文の多い料理店"), ("宮沢賢治", "よだかの星"), ("宮沢賢治", "セロ弾きのゴーシュ"),
    ("芥川竜之介", "蜘蛛の糸"), ("芥川竜之介", "杜子春"), ("芥川竜之介", "トロッコ"), ("芥川竜之介", "鼻"),
    ("小川未明", "赤いろうそくと人魚"), ("太宰治", "走れメロス"), ("夏目漱石", "夢十夜"),
    ("江戸川乱歩", "二銭銅貨"), ("林芙美子", "風琴と魚の町"),
]


def leer_csv(ruta):
    with zipfile.ZipFile(ruta) as z:
        nombre = next(n for n in z.namelist() if n.lower().endswith(".csv"))
        datos = z.read(nombre).decode("utf-8-sig")
    return list(csv.DictReader(io.StringIO(datos)))


def kata_a_hira(s):
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s or "")


def main(entrada, salida):
    filas = leer_csv(entrada)
    if not filas:
        sys.exit("lista vacía")
    col = filas[0].keys()
    for c in ("作品ID", "作品名", "図書カードURL", "XHTML/HTMLファイルURL", "作品著作権フラグ", "文字遣い種別", "姓", "名", "役割フラグ"):
        if c not in col:
            sys.exit("falta la columna " + c)

    obras = {}
    for f in filas:
        if f["作品著作権フラグ"].strip() == "あり" or not f["XHTML/HTMLファイルURL"].strip():
            continue
        m = re.search(r"/cards/(\d+)/card(\d+)\.html", f["図書カードURL"])
        if not m:
            continue
        o = obras.setdefault(f["作品ID"], {
            "ficha": m.group(1) + "/" + m.group(2),
            "titulo": f["作品名"].strip(),
            "lectura": kata_a_hira(f.get("作品名読み", "")).strip(),
            "sub": f.get("副題", "").strip(),
            "autores": [], "lect_aut": [], "otros": [],
            "moderno": f["文字遣い種別"].strip() == "新字新仮名",
            "infantil": "K" in f.get("分類番号", ""),
        })
        persona = (f["姓"] + f["名"]).strip()
        lect = kata_a_hira(f.get("姓読み", "") + f.get("名読み", "")).strip()
        if f["役割フラグ"].strip() == "著者":
            if persona not in o["autores"]:
                o["autores"].append(persona)
                o["lect_aut"].append(lect)
        elif persona not in o["otros"]:
            o["otros"].append(persona)

    lista = []
    for o in obras.values():
        autor = "・".join(o["autores"] or o["otros"])
        lista.append([o["ficha"], o["titulo"], o["lectura"], o["sub"], autor, "・".join(o["lect_aut"]),
                      (1 if o["moderno"] else 0) | (2 if o["infantil"] else 0)])
    lista.sort(key=lambda x: (x[5] or x[4], x[2] or x[1], -(x[6] & 1)))

    # «Para empezar»: la versión moderna si hay varias.
    empezar = []
    for autor, titulo in EMPEZAR:
        cand = [i for i, x in enumerate(lista) if x[1] == titulo and autor in x[4].replace(" ", "")]
        cand.sort(key=lambda i: -(lista[i][6] & 1))
        if cand:
            empezar.append(cand[0])

    with open(salida, "w", encoding="utf-8") as s:
        json.dump({"v": 1, "fecha": date.today().isoformat(), "o": lista, "empezar": empezar},
                  s, ensure_ascii=False, separators=(",", ":"))
    modernas = sum(1 for x in lista if x[6] & 1)
    print(f"Catálogo de 青空文庫: {len(lista)} obras ({modernas} con escritura moderna), "
          f"{len(empezar)}/{len(EMPEZAR)} para empezar")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
