// Gráficos simples en SVG para los PDF (pdfmake los dibuja como vectores: se ven nítidos al imprimir).
// Funciones puras: reciben datos, devuelven el texto SVG. Pocos elementos, etiquetas directas, sin adornos.
import { COLOR } from './pdf';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FUENTE = 'font-family="Helvetica" ';

/** Escala "linda" para el eje: redondea el máximo a 1, 2 o 5 × 10^n. */
function maximoEje(max: number): number {
  if (max <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  const m = max / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/** Formato corto para ejes y etiquetas: 1,2 M · 350 k. */
export function corto(n: number, prefijo = ''): string {
  const abs = Math.abs(n);
  if (abs >= 1e6) return `${prefijo}${(n / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`;
  if (abs >= 1e3) return `${prefijo}${(n / 1e3).toLocaleString('es-AR', { maximumFractionDigits: 0 })} k`;
  return `${prefijo}${Math.round(n).toLocaleString('es-AR')}`;
}

/**
 * Barras horizontales apiladas: `a` (color fuerte) + `b` (color suave). Ej.: monto que entra en el presupuesto
 * y monto que se posterga, por marca. Si todos los `b` son 0 se ve como barra simple.
 */
export function barrasHorizontales(
  filas: { etiqueta: string; a: number; b: number }[],
  o: { ancho?: number; leyendaA?: string; leyendaB?: string; formato?: (n: number) => string } = {},
): string {
  const ancho = o.ancho ?? 520;
  const fmt = o.formato ?? ((n: number) => corto(n, '$ '));
  const alto = 26;
  const izq = 100;
  const der = 70;
  const conLeyenda = !!(o.leyendaA && filas.some((f) => f.b > 0));
  const top = conLeyenda ? 18 : 4;
  const max = Math.max(...filas.map((f) => f.a + f.b), 1);
  const util = ancho - izq - der;
  const h = top + filas.length * alto + 4;

  const barras = filas
    .map((f, i) => {
      const y = top + i * alto;
      const wa = (f.a / max) * util;
      const wb = (f.b / max) * util;
      return [
        `<text x="${izq - 8}" y="${y + 15}" text-anchor="end" font-size="9" ${FUENTE}fill="${COLOR.texto}">${esc(f.etiqueta)}</text>`,
        `<rect x="${izq}" y="${y + 5}" width="${Math.max(wa, 0.5)}" height="14" rx="2" fill="${COLOR.primario}"/>`,
        wb > 0 ? `<rect x="${izq + wa}" y="${y + 5}" width="${wb}" height="14" rx="2" fill="${COLOR.borde}"/>` : '',
        `<text x="${izq + wa + wb + 5}" y="${y + 15}" font-size="8.5" ${FUENTE}fill="${COLOR.suave}">${esc(fmt(f.a + f.b))}</text>`,
      ].join('');
    })
    .join('');

  const leyenda = conLeyenda
    ? `<rect x="${izq}" y="2" width="9" height="9" fill="${COLOR.primario}"/><text x="${izq + 13}" y="10" font-size="8" ${FUENTE}fill="${COLOR.suave}">${esc(o.leyendaA!)}</text>` +
      `<rect x="${izq + 150}" y="2" width="9" height="9" fill="${COLOR.borde}"/><text x="${izq + 163}" y="10" font-size="8" ${FUENTE}fill="${COLOR.suave}">${esc(o.leyendaB ?? '')}</text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${h}" viewBox="0 0 ${ancho} ${h}">${leyenda}${barras}</svg>`;
}

/**
 * Línea de historia + proyección con banda de incertidumbre (P10–P90).
 * `etiquetas` cubre historia y futuro; se marcan unas pocas en el eje X.
 */
export function lineaConProyeccion(d: {
  etiquetas: string[];
  historia: number[];
  central: number[];
  bajo: number[];
  alto: number[];
  ancho?: number;
  alto_px?: number;
  unidad?: string;
}): string {
  const ancho = d.ancho ?? 520;
  const altoPx = d.alto_px ?? 190;
  const m = { izq: 44, der: 10, sup: 20, inf: 24 };
  const n = d.historia.length + d.central.length;
  const max = maximoEje(Math.max(...d.historia, ...d.alto, 1));
  const x = (i: number) => m.izq + (i / Math.max(n - 1, 1)) * (ancho - m.izq - m.der);
  const y = (v: number) => m.sup + (1 - v / max) * (altoPx - m.sup - m.inf);
  const h0 = d.historia.length;

  const grilla = [0, 0.5, 1]
    .map((f) => {
      const v = max * f;
      return `<line x1="${m.izq}" x2="${ancho - m.der}" y1="${y(v)}" y2="${y(v)}" stroke="${COLOR.borde}" stroke-width="0.6"/>` +
        `<text x="${m.izq - 5}" y="${y(v) + 3}" text-anchor="end" font-size="7.5" ${FUENTE}fill="${COLOR.suave}">${esc(corto(v))}</text>`;
    })
    .join('');

  // la proyección arranca en el último punto real para que la línea sea continua
  const ultimo = d.historia[h0 - 1] ?? 0;
  const banda =
    d.alto.map((v, i) => `${x(h0 + i)},${y(v)}`).join(' ') +
    ' ' +
    [...d.bajo].reverse().map((v, i) => `${x(h0 + d.bajo.length - 1 - i)},${y(v)}`).join(' ') +
    ` ${x(h0 - 1)},${y(ultimo)}`;
  const historia = d.historia.map((v, i) => `${x(i)},${y(v)}`).join(' ');
  const proyeccion = [`${x(h0 - 1)},${y(ultimo)}`, ...d.central.map((v, i) => `${x(h0 + i)},${y(v)}`)].join(' ');

  const paso = Math.max(1, Math.round(n / 6));
  const ejeX = d.etiquetas
    .map((e, i) => (i % paso === 0 ? `<text x="${x(i)}" y="${altoPx - 8}" text-anchor="middle" font-size="7.5" ${FUENTE}fill="${COLOR.suave}">${esc(e)}</text>` : ''))
    .join('');

  const hoy = `<line x1="${x(h0 - 1)}" x2="${x(h0 - 1)}" y1="${m.sup}" y2="${altoPx - m.inf}" stroke="${COLOR.gris}" stroke-width="0.6" stroke-dasharray="2,2"/>` +
    `<text x="${x(h0 - 1) + 3}" y="${m.sup + 7}" font-size="7.5" ${FUENTE}fill="${COLOR.suave}">hoy</text>`;

  const leyenda =
    `<line x1="${m.izq}" x2="${m.izq + 16}" y1="7" y2="7" stroke="${COLOR.texto}" stroke-width="1.5"/><text x="${m.izq + 20}" y="10" font-size="8" ${FUENTE}fill="${COLOR.suave}">Real${d.unidad ? ` (${esc(d.unidad)})` : ''}</text>` +
    `<line x1="${m.izq + 140}" x2="${m.izq + 156}" y1="7" y2="7" stroke="${COLOR.primario}" stroke-width="1.8"/><text x="${m.izq + 160}" y="10" font-size="8" ${FUENTE}fill="${COLOR.suave}">Proyección</text>` +
    `<rect x="${m.izq + 230}" y="2" width="12" height="9" fill="${COLOR.primario}" fill-opacity="0.18"/><text x="${m.izq + 246}" y="10" font-size="8" ${FUENTE}fill="${COLOR.suave}">Rango probable (80 %)</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${altoPx}" viewBox="0 0 ${ancho} ${altoPx}">` +
    grilla + leyenda +
    `<polygon points="${banda}" fill="${COLOR.primario}" fill-opacity="0.18" stroke="none"/>` +
    `<polyline points="${historia}" fill="none" stroke="${COLOR.texto}" stroke-width="1.3"/>` +
    `<polyline points="${proyeccion}" fill="none" stroke="${COLOR.primario}" stroke-width="1.8"/>` +
    hoy + ejeX + `</svg>`;
}

/** Columnas agrupadas: período actual (color fuerte) vs. mismo período del año anterior (gris). */
export function columnasComparadas(d: {
  etiquetas: string[];
  actual: number[];
  anterior: number[];
  leyendaActual: string;
  leyendaAnterior: string;
  ancho?: number;
  alto_px?: number;
}): string {
  const ancho = d.ancho ?? 520;
  const altoPx = d.alto_px ?? 180;
  const m = { izq: 44, der: 6, sup: 20, inf: 20 };
  const max = maximoEje(Math.max(...d.actual, ...d.anterior, 1));
  const y = (v: number) => m.sup + (1 - v / max) * (altoPx - m.sup - m.inf);
  const grupo = (ancho - m.izq - m.der) / d.etiquetas.length;
  const barra = Math.min(12, grupo * 0.35);

  const grilla = [0, 0.5, 1]
    .map((f) => {
      const v = max * f;
      return `<line x1="${m.izq}" x2="${ancho - m.der}" y1="${y(v)}" y2="${y(v)}" stroke="${COLOR.borde}" stroke-width="0.6"/>` +
        `<text x="${m.izq - 5}" y="${y(v) + 3}" text-anchor="end" font-size="7.5" ${FUENTE}fill="${COLOR.suave}">${esc(corto(v, '$ '))}</text>`;
    })
    .join('');

  const columnas = d.etiquetas
    .map((e, i) => {
      const cx = m.izq + grupo * i + grupo / 2;
      const ant = d.anterior[i] ?? 0;
      const act = d.actual[i] ?? 0;
      return `<rect x="${cx - barra - 1}" y="${y(ant)}" width="${barra}" height="${y(0) - y(ant)}" fill="${COLOR.borde}"/>` +
        `<rect x="${cx + 1}" y="${y(act)}" width="${barra}" height="${y(0) - y(act)}" fill="${COLOR.primario}"/>` +
        `<text x="${cx}" y="${altoPx - 7}" text-anchor="middle" font-size="7.5" ${FUENTE}fill="${COLOR.suave}">${esc(e)}</text>`;
    })
    .join('');

  const leyenda =
    `<rect x="${m.izq}" y="2" width="9" height="9" fill="${COLOR.primario}"/><text x="${m.izq + 13}" y="10" font-size="8" ${FUENTE}fill="${COLOR.suave}">${esc(d.leyendaActual)}</text>` +
    `<rect x="${m.izq + 130}" y="2" width="9" height="9" fill="${COLOR.borde}"/><text x="${m.izq + 143}" y="10" font-size="8" ${FUENTE}fill="${COLOR.suave}">${esc(d.leyendaAnterior)}</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${altoPx}" viewBox="0 0 ${ancho} ${altoPx}">${grilla}${leyenda}${columnas}</svg>`;
}
