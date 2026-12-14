-- Columna «Fuentes» para kanji, vocabulario y gramática (la rellenas en el editor).
-- build_test.js la pinta al final de cada ficha en letra pequeña y gris.
-- Los permisos ya existentes (por tabla) cubren la columna nueva.
alter table public.kanji       add column if not exists "Fuentes" text;
alter table public.vocabulario add column if not exists "Fuentes" text;
alter table public.gramatica   add column if not exists "Fuentes" text;
