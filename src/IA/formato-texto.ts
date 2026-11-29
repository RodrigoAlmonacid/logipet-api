// Los modelos copian las cifras del contexto tal como vienen en JSON ("4541463", "31810.2", "2027-01-18").
// Antes de mostrarlas se pasan a formato argentino. Solo cambia la PRESENTACIÓN, nunca el valor.

const YA_FORMATEADO = /^\d{1,3}(\.\d{3})+(,\d+)?$/; // 150.000.000 · 4.147.332,5
const NUMERO_JSON = /^\d+(\.\d+)?$/; // 4541463 · 31810.2 · 0.85
const esAnio = (n: number) => Number.isInteger(n) && n >= 1990 && n <= 2100;

function formatearNumero(token: string): string {
  if (YA_FORMATEADO.test(token) || !NUMERO_JSON.test(token)) return token;
  const n = Number(token);
  if (esAnio(n) || (Number.isInteger(n) && n < 1000)) return token;
  return n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
}

export function formatearCifras(texto: string): string {
  return texto
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, a, m, d) => `${d}/${m}/${a}`) // fechas ISO -> dd/mm/aaaa
    .replace(/\d[\d.,]*\d|\d/g, formatearNumero); // cada número entero (con sus puntos/comas) se evalúa junto
}
