# Trocea las fuentes Jigmo (CC0, de Koichi Kamichi) en woff2 de 256 caracteres como máximo y
# escribe jigmo.css con un @font-face por trozo y su unicode-range. Así el navegador baja solo
# los trozos de los caracteres que aparecen en la página, y solo si su sistema no los tiene
# (Jigmo va al final de la lista de fuentes).
#
# Solo los bloques que los sistemas no suelen traer: extensiones A a J, ideogramas de
# compatibilidad del plano 2, suplemento de radicales, trazos y los últimos del bloque
# unificado. Los kanji comunes siguen saliendo con la fuente del sistema.
#
# Uso: python3 scripts/fuentes_jigmo.py <carpeta con Jigmo*.ttf> <carpeta de salida>
import os
import sys
from concurrent.futures import ProcessPoolExecutor

from fontTools import subset
from fontTools.ttLib import TTFont

RANGOS = [
    (0x2E80, 0x2EFF),    # suplemento de radicales
    (0x2FFC, 0x2FFF),    # descriptores IDS nuevos (Unicode 15.1)
    (0x31C0, 0x31EF),    # trazos
    (0x3400, 0x4DBF),    # extensión A
    (0x9FA6, 0x9FFF),    # últimos del bloque unificado (Unicode 4.1 en adelante)
    (0x20000, 0x3FFFF),  # extensiones B a J y compatibilidad del plano 2
]
FUENTES = ["Jigmo.ttf", "Jigmo2.ttf", "Jigmo3.ttf"]


def en_rango(c):
    return any(a <= c <= b for a, b in RANGOS)


def trozo(args):
    ruta, nombre, cps, salida = args
    opciones = subset.Options()
    opciones.flavor = "woff2"
    opciones.layout_features = []
    opciones.hinting = False
    opciones.notdef_outline = True
    opciones.name_IDs = [0, 1, 2]
    opciones.drop_tables += ["FFTM"]
    fuente = TTFont(ruta)
    sub = subset.Subsetter(opciones)
    sub.populate(unicodes=cps)
    sub.subset(fuente)
    fuente.flavor = "woff2"
    fuente.save(os.path.join(salida, nombre))
    return nombre, os.path.getsize(os.path.join(salida, nombre))


def main():
    origen, salida = sys.argv[1], sys.argv[2]
    os.makedirs(salida, exist_ok=True)
    vistos = set()
    tareas, reglas = [], []
    for f in FUENTES:
        ruta = os.path.join(origen, f)
        cps = sorted(c for c in TTFont(ruta, lazy=True).getBestCmap() if en_rango(c) and c not in vistos)
        vistos.update(cps)
        grupos = {}
        for c in cps:
            grupos.setdefault(c >> 8, []).append(c)
        for bloque, lista in sorted(grupos.items()):
            nombre = f"j{bloque:04x}.woff2"
            tareas.append((ruta, nombre, lista, salida))
            reglas.append((nombre, lista[0], lista[-1]))
        print(f"{f}: {len(cps)} caracteres en {len(grupos)} trozos")
    total = 0
    with ProcessPoolExecutor() as ex:
        for _, tam in ex.map(trozo, tareas, chunksize=4):
            total += tam
    css = "".join(
        f'@font-face{{font-family:Jigmo;src:url("{n}") format("woff2");font-display:swap;'
        f"unicode-range:U+{a:X}-{b:X}}}\n"
        for n, a, b in reglas
    )
    with open(os.path.join(salida, "jigmo.css"), "w") as fh:
        fh.write("/* Jigmo, de Koichi Kamichi (CC0 1.0): https://kamichikoichi.github.io/jigmo/ */\n" + css)
    print(f"{len(vistos)} caracteres, {len(reglas)} trozos, {total / 1048576:.1f} MB")


if __name__ == "__main__":
    main()
