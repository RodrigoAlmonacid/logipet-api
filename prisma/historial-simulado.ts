// Historial SIMULADO de uso de la flota (para la demo de proyecciones).
//
// Genera envíos diarios con tendencia, estacionalidad mensual y ruido, de lunes a viernes.
// Es una función pura y determinista (misma semilla = mismos datos) para poder testearla.
// Los datos NO son reales: el seed los marca con hojaRuta = 'SIMULADO-PROY'.

export interface EnvioSimulado {
  fecha: Date; // mediodía hora Argentina del día
  camionIdx: number; // 0..nCamiones-1
  metros: number;
  segundos: number;
}

// Factor por mes (enero = 0): fin de año alto (fiestas/reposición), verano y vacaciones bajos.
const FACTOR_MES = [0.85, 0.82, 0.95, 1.0, 1.0, 1.05, 1.1, 1.0, 1.0, 1.02, 1.12, 1.35];

function rng(semilla: number) {
  let s = semilla >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/**
 * @param hasta   no se generan días a partir de esta fecha (exclusive)
 * @param desde   primer lunes del historial (por defecto 2025-01-06)
 * @param kmSemanaBase km semanales de toda la flota al inicio
 */
export function generarHistorial(hasta: Date, nCamiones: number, semilla = 2026, desde = new Date(Date.UTC(2025, 0, 6)), kmSemanaBase = 1000): EnvioSimulado[] {
  const rnd = rng(semilla);
  const out: EnvioSimulado[] = [];
  const DIA = 864e5;
  for (let dia = desde.getTime(); dia + 15 * 3600e3 < hasta.getTime(); dia += DIA) {
    const f = new Date(dia);
    const dow = f.getUTCDay();
    if (dow === 0 || dow === 6) continue; // solo lunes a viernes
    const mm = f.getUTCMonth(), dd = f.getUTCDate();
    if ((mm === 11 && dd === 25) || (mm === 0 && dd === 1) || rnd() < 0.03) continue; // feriados y días sin reparto
    const semanasDesde = Math.floor((dia - desde.getTime()) / (7 * DIA));
    const kmDia = ((kmSemanaBase * (1 + 0.003 * semanasDesde) * FACTOR_MES[mm]) / 5) * (0.94 + rnd() * 0.12);
    // 2 o 3 camiones salen ese día; el optimizador reparte de forma desigual
    let activos = Array.from({ length: nCamiones }, (_, k) => k).filter(() => rnd() < 0.8);
    // salen al menos 2 camiones (si hay): un solo camión no carga todo el reparto del día
    for (let k = 0; activos.length < Math.min(2, nCamiones); k++) if (!activos.includes(k)) activos.push(k);
    activos = activos.sort((x, y) => x - y);
    const pesos = activos.map(() => 0.5 + rnd());
    const total = pesos.reduce((a, b) => a + b, 0);
    activos.forEach((k, j) => {
      const km = Math.max(15, (kmDia * pesos[j]) / total);
      out.push({
        fecha: new Date(dia + 15 * 3600e3), // 12:00 hora Argentina
        camionIdx: k,
        metros: Math.round(km * 1000),
        segundos: Math.round((km / 24 + 1.2) * 3600), // marcha + paradas de entrega
      });
    });
  }
  return out;
}
