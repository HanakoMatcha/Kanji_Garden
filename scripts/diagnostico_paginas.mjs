// Desglose del peso de las páginas publicadas: qué parte de cada HTML es de Quartz (íconos,
// estilos, grafo, explorador…) y qué parte es contenido de la ficha.
// Uso: node scripts/diagnostico_paginas.mjs public [carpeta=kanji] [muestra=400]
import fs from "node:fs";
import path from "node:path";

const raiz = process.argv[2] || "public";
const carpeta = process.argv[3] || "kanji";
const muestra = Number(process.argv[4] || 400);

const dir = path.join(raiz, carpeta);
const todos = fs.readdirSync(dir).filter((f) => f.endsWith(".html") && !/\.enlaces-\d+\.html$/.test(f)).map((f) => path.join(dir, f));
// Muestra repartida a lo largo de la lista (determinista), más las 10 páginas más pesadas.
const paso = Math.max(1, Math.floor(todos.length / muestra));
const elegidos = todos.filter((_, i) => i % paso === 0).slice(0, muestra);
const tam = (p) => fs.statSync(p).size;
const pesadas = [...todos].sort((a, b) => tam(b) - tam(a)).slice(0, 10);

const bytes = (s) => Buffer.byteLength(s, "utf8");

// Extrae el elemento completo (con anidación) que empieza en la posición i.
function elementoDesde(html, i) {
  const tag = /^<([a-zA-Z0-9-]+)/.exec(html.slice(i))[1];
  const re = new RegExp(`<${tag}\\b|</${tag}>`, "g");
  re.lastIndex = i;
  let prof = 0, m;
  while ((m = re.exec(html))) {
    prof += m[0].startsWith("</") ? -1 : 1;
    if (prof === 0) return html.slice(i, m.index + m[0].length);
  }
  return html.slice(i);
}

// Secciones de Quartz que se miden por separado (selector aproximado por clase o etiqueta).
const SECCIONES = [
  ["grafo", /<div class="graph\b/],
  ["backlinks", /<div class="backlinks\b/],
  ["índice (toc)", /<div class="toc\b/],
  ["explorador", /<div class="explorer\b/],
  ["buscador", /<div class="search\b/],
  ["migas (breadcrumbs)", /<nav class="breadcrumb-container\b/],
  ["pie (footer)", /<footer\b/],
  ["etiquetas (tags)", /<ul class="tags\b/],
];

function desglose(html) {
  const r = {};
  const sumar = (k, s) => { r[k] = (r[k] || 0) + bytes(s); };
  let resto = html;
  for (const [nombre, re] of SECCIONES) {
    const m = re.exec(resto);
    if (!m) continue;
    const el = elementoDesde(resto, m.index);
    sumar(nombre, el);
    resto = resto.replace(el, "");
  }
  const art = /<article\b/.exec(resto);
  if (art) { const el = elementoDesde(resto, art.index); sumar("contenido (article)", el); resto = resto.replace(el, ""); }
  for (const [nombre, re] of [
    ["<script>", /<script\b[\s\S]*?<\/script>/g],
    ["<link> (css, fuentes)", /<link\b[^>]*>/g],
    ["<meta>", /<meta\b[^>]*>/g],
    ["svg sueltos", /<svg\b[\s\S]*?<\/svg>/g],
    ["<template>", /<template\b[\s\S]*?<\/template>/g],
  ]) {
    resto = resto.replace(re, (s) => { sumar(nombre, s); return ""; });
  }
  sumar("resto del html", resto);
  return r;
}

const total = {};
let bytesMuestra = 0;
for (const p of elegidos) {
  const html = fs.readFileSync(p, "utf8");
  bytesMuestra += bytes(html);
  for (const [k, v] of Object.entries(desglose(html))) total[k] = (total[k] || 0) + v;
}
const n = elegidos.length;
const kb = (b) => (b / 1024).toFixed(1).padStart(6) + " KB";
console.log(`Páginas de ${carpeta}/: ${todos.length} · muestra de ${n} · promedio ${kb(bytesMuestra / n)}`);
for (const [k, v] of Object.entries(total).sort((a, b) => b[1] - a[1])) {
  const prom = v / n;
  console.log(`  ${kb(prom)}  ${((v * 100) / bytesMuestra).toFixed(1).padStart(5)} %  ${k}  (~${Math.round((prom * todos.length) / 1048576)} MB en total)`);
}

// Íconos SVG repetidos en todas las páginas (los más pesados).
const ejemplo = fs.readFileSync(elegidos[0], "utf8");
const svgs = [...ejemplo.matchAll(/<svg\b[\s\S]*?<\/svg>/g)].map((m) => m[0]);
console.log(`Íconos SVG en una página: ${svgs.length}, ${kb(svgs.reduce((a, s) => a + bytes(s), 0))}`);
for (const s of svgs.sort((a, b) => bytes(b) - bytes(a)).slice(0, 6)) {
  console.log(`  ${kb(bytes(s))}  ${s.slice(0, 110).replace(/\s+/g, " ")}`);
}
const links = [...ejemplo.matchAll(/<link\b[^>]*>/g)].length;
console.log(`Etiquetas <link> en una página: ${links}`);
const cfg = /data-cfg="([^"]*)"/.exec(ejemplo);
if (cfg) console.log(`Configuración del grafo (data-cfg) por página: ${kb(bytes(cfg[0]))}`);

console.log("Páginas más pesadas:");
for (const p of pesadas) {
  const d = desglose(fs.readFileSync(p, "utf8"));
  const top = Object.entries(d).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${kb(v).trim()}`).join(", ");
  console.log(`  ${kb(tam(p))}  ${path.basename(p)}  → ${top}`);
}
