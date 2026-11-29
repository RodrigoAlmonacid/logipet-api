// Proyección — núcleo de cálculo PURO (sin Prisma, sin Nest, sin IA).
//
// Acá se hacen TODAS las cuentas. La IA nunca calcula: recibe estos resultados
// y los explica. Así cada número se puede reproducir y medir contra la realidad.
//
// Modelos candidatos (se elige el que mejor predijo las últimas semanas):
//   - promedio:          promedio de las últimas semanas (línea plana). Es el piso a superar.
//   - holt:              suavizado exponencial con tendencia amortiguada.
//   - holt_estacional:   lo mismo, sobre la serie sin estacionalidad mensual (necesita >= 52 semanas).
import { etiquetaSemana, inicioSemanaLocal } from '../dashboard/ventas-semanales';

export type ModeloId = 'promedio' | 'holt' | 'holt_estacional';

export const NOMBRE_MODELO: Record<ModeloId, string> = {
  promedio: 'Promedio de las últimas semanas',
  holt: 'Suavizado exponencial con tendencia',
  holt_estacional: 'Suavizado exponencial con tendencia y estacionalidad mensual',
};

const SEMANA_MS = 7 * 24 * 3600 * 1000;
/** z para un intervalo de 80 % (P10–P90). */
const Z80 = 1.2816;
/**
 * Los errores de semanas vecinas están correlacionados: sumarlos como independientes (exponente 0,5)
 * da un intervalo demasiado angosto y como totalmente correlacionados (1,0) demasiado ancho.
 * Se usa un punto intermedio, documentado como supuesto.
 */
const EXPONENTE_TOTAL = 0.75;

// ---------- series ----------

export interface RegistroUso {
  fecha: Date; // fechaEntrega del envío
  camionId: number;
  metros: number;
  segundos: number;
}
export interface SerieSemanalUso {
  semanas: string[]; // lunes "YYYY-MM-DD", sin huecos
  km: number[];
  horas: number[];
}

/**
 * Agrega registros por semana (lunes a domingo, hora Argentina). Las semanas sin actividad quedan en 0
 * (un hueco es información: el camión no salió). La semana en curso se excluye porque está incompleta y
 * sesgaría el modelo hacia abajo.
 */
export function armarSerieUso(registros: RegistroUso[], ahora: Date): SerieSemanalUso {
  const actual = inicioSemanaLocal(ahora).getTime();
  const validos = registros.filter((r) => inicioSemanaLocal(r.fecha).getTime() < actual && r.metros >= 0);
  if (validos.length === 0) return { semanas: [], km: [], horas: [] };
  const primera = Math.min(...validos.map((r) => inicioSemanaLocal(r.fecha).getTime()));
  const n = Math.round((actual - primera) / SEMANA_MS);
  const km = new Array<number>(n).fill(0);
  const horas = new Array<number>(n).fill(0);
  for (const r of validos) {
    const i = Math.round((inicioSemanaLocal(r.fecha).getTime() - primera) / SEMANA_MS);
    km[i] += r.metros / 1000;
    horas[i] += r.segundos / 3600;
  }
  const semanas = Array.from({ length: n }, (_, i) => etiquetaSemana(new Date(primera + i * SEMANA_MS)));
  return { semanas, km: km.map(redondear1), horas: horas.map(redondear1) };
}

/** Etiquetas (lunes) de las `h` semanas siguientes a la última de `semanas`. */
export function semanasFuturas(ultima: string, h: number): string[] {
  const base = Date.parse(`${ultima}T00:00:00Z`);
  return Array.from({ length: h }, (_, i) => new Date(base + (i + 1) * SEMANA_MS).toISOString().slice(0, 10));
}

// ---------- estadística básica ----------

const suma = (a: number[]) => a.reduce((s, x) => s + x, 0);
const media = (a: number[]) => (a.length ? suma(a) / a.length : 0);
export const redondear1 = (x: number) => Math.round(x * 10) / 10;
const rmse = (e: number[]) => Math.sqrt(media(e.map((x) => x * x)));

// ---------- estacionalidad mensual ----------

/**
 * Factor multiplicativo por mes (índice 0 = enero). Se calcula como "valor real / tendencia lineal" promediado por mes.
 * Devuelve null si no hay datos suficientes (menos de 52 semanas o algún mes con menos de 2 observaciones):
 * con menos de un año completo no se puede distinguir estacionalidad de ruido.
 */
export function factoresMensuales(semanas: string[], valores: number[]): number[] | null {
  return ajusteEstacional(semanas, valores)?.factores ?? null;
}

interface AjusteEstacional { factores: number[]; ord: number; pend: number }

function ajusteEstacional(semanas: string[], valores: number[]): AjusteEstacional | null {
  const n = valores.length;
  if (n < 52) return null;
  const meses = semanas.map(mesDe);
  const cuenta = new Array<number>(12).fill(0);
  meses.forEach((m) => cuenta[m]++);
  if (cuenta.some((c) => c < 2)) return null;

  // Descomposición iterativa: (1) tendencia lineal sobre la serie sin estacionalidad, (2) factores = promedio mensual de
  // valor/tendencia, (3) repetir. Ajustar la tendencia sobre la serie cruda la sesga si el pico cae cerca de un extremo.
  let f = new Array<number>(12).fill(1);
  let tend = { ord: 0, pend: 0 };
  for (let it = 0; it < 6; it++) {
    const des = valores.map((v, i) => v / f[meses[i]]);
    tend = regresionLineal(des);
    const ratios: number[][] = Array.from({ length: 12 }, () => []);
    valores.forEach((v, i) => {
      const t = tend.ord + tend.pend * i;
      if (t > 0) ratios[meses[i]].push(v / t);
    });
    if (ratios.some((r) => r.length < 2)) return null;
    const crudos = ratios.map(media);
    const norm = media(crudos);
    if (!(norm > 0)) return null;
    f = crudos.map((x) => x / norm);
  }
  return { factores: f.map((x) => Math.min(1.5, Math.max(0.5, x))), ord: tend.ord, pend: tend.pend };
}

/**
 * ¿Hay estacionalidad mensual estadísticamente significativa? Se compara el ajuste con y sin factores mensuales
 * (prueba F de modelos anidados, 11 parámetros extra). Con F > 3 la probabilidad de verla por puro azar es menor a 0,1 %.
 * El backtesting de pocas semanas no alcanza para detectarla: si las semanas evaluadas caen fuera del pico
 * (ej. setiembre–noviembre), el promedio plano parece "igual de bueno" aunque diciembre sea muy distinto.
 */
export function pruebaEstacionalidad(semanas: string[], y: number[]): { significativa: boolean; F: number } | null {
  const aj = ajusteEstacional(semanas, y);
  if (!aj) return null;
  const n = y.length;
  const { ord, pend } = regresionLineal(y);
  const sse0 = suma(y.map((v, i) => (v - (ord + pend * i)) ** 2));
  const sse1 = suma(y.map((v, i) => (v - (aj.ord + aj.pend * i) * aj.factores[mesDe(semanas[i])]) ** 2));
  if (!(sse1 > 0) || n - 14 <= 0) return null;
  const F = (Math.max(0, sse0 - sse1) / 11) / (sse1 / (n - 14));
  return { significativa: F > 3, F: Math.round(F * 10) / 10 };
}

function regresionLineal(y: number[]): { ord: number; pend: number } {
  const n = y.length;
  const mx = (n - 1) / 2;
  const my = media(y);
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (i - mx) * (y[i] - my);
    sxx += (i - mx) ** 2;
  }
  const pend = sxx === 0 ? 0 : sxy / sxx;
  return { ord: my - pend * mx, pend };
}
const mesDe = (semana: string) => parseInt(semana.slice(5, 7), 10) - 1;

// ---------- Holt con tendencia amortiguada ----------

interface AjusteHolt {
  alpha: number;
  beta: number;
  phi: number;
  nivel: number;
  tendencia: number;
  sigma: number; // desvío de los errores a un paso (en la serie ajustada)
}

function correrHolt(y: number[], alpha: number, beta: number, phi: number) {
  const k = Math.min(4, Math.floor(y.length / 2));
  let nivel = media(y.slice(0, k));
  let tend = y.length >= 8 ? (media(y.slice(k, 2 * k)) - media(y.slice(0, k))) / k : 0;
  const errores: number[] = [];
  for (let t = k; t < y.length; t++) {
    const pred = nivel + phi * tend;
    errores.push(y[t] - pred);
    const nuevoNivel = alpha * y[t] + (1 - alpha) * pred;
    tend = beta * (nuevoNivel - nivel) + (1 - beta) * phi * tend;
    nivel = nuevoNivel;
  }
  return { nivel, tend, errores };
}

/** Busca los parámetros (en una grilla chica) que minimizan el error cuadrático a un paso. */
export function ajustarHolt(y: number[]): AjusteHolt {
  let mejor: AjusteHolt | null = null;
  let mejorSse = Infinity;
  for (const alpha of [0.1, 0.2, 0.3, 0.5, 0.7]) {
    for (const beta of [0.02, 0.05, 0.1, 0.2]) {
      for (const phi of [0.8, 0.9, 0.98]) {
        const { nivel, tend, errores } = correrHolt(y, alpha, beta, phi);
        const sse = suma(errores.map((e) => e * e));
        if (sse < mejorSse) {
          mejorSse = sse;
          mejor = { alpha, beta, phi, nivel, tendencia: tend, sigma: rmse(errores) };
        }
      }
    }
  }
  return mejor!;
}

function pronosticarHolt(a: AjusteHolt, h: number): number[] {
  const out: number[] = [];
  let acum = 0;
  let potencia = 1;
  for (let i = 1; i <= h; i++) {
    potencia *= a.phi;
    acum += potencia;
    out.push(a.nivel + acum * a.tendencia);
  }
  return out;
}

// ---------- pronóstico por modelo ----------

export interface Pronostico {
  modelo: ModeloId;
  central: number[];
  bajo: number[]; // P10
  alto: number[]; // P90
  sigma: number;
}

/** Pronóstico central de un modelo, sin intervalo (para poder usarlo también en el backtesting). */
function centralDe(modelo: ModeloId, semanas: string[], y: number[], h: number): { central: number[]; sigma: number[] } {
  const futuras = semanasFuturas(semanas[semanas.length - 1], h);
  if (modelo === 'promedio') {
    const ult = y.slice(-8);
    const m = media(ult);
    return { central: new Array(h).fill(m), sigma: new Array(h).fill(rmse(ult.map((v) => v - m))) };
  }
  if (modelo === 'holt') {
    const a = ajustarHolt(y);
    return { central: pronosticarHolt(a, h), sigma: new Array(h).fill(a.sigma) };
  }
  const f = factoresMensuales(semanas, y);
  if (!f) throw new Error('sin datos suficientes para estacionalidad');
  const desest = y.map((v, i) => v / f[mesDe(semanas[i])]);
  const a = ajustarHolt(desest);
  const base = pronosticarHolt(a, h);
  // La estacionalidad es multiplicativa: el desvío también se escala con el factor del mes que se proyecta.
  return {
    central: base.map((v, i) => v * f[mesDe(futuras[i])]),
    sigma: base.map((_, i) => a.sigma * f[mesDe(futuras[i])]),
  };
}

export interface Backtest {
  modelo: ModeloId;
  /** Error porcentual absoluto ponderado: Σ|real-pred| / Σreal. 0,10 = se equivoca ~10 %. */
  wape: number;
  /** Sesgo: (Σpred - Σreal) / Σreal. Positivo = el modelo tiende a sobreestimar. */
  sesgo: number;
  rmse: number;
  semanasEvaluadas: number;
  puntos: { semana: string; real: number; pred: number }[];
}

export const semanasDeEvaluacion = (n: number) => Math.min(12, Math.floor(n / 4));

/**
 * Backtesting: se "esconden" las últimas k semanas, se proyectan usando solo lo anterior y se comparan con lo que
 * pasó de verdad. Es lo que demuestra que la proyección tiene sentido.
 */
export function backtest(modelo: ModeloId, semanas: string[], y: number[]): Backtest | null {
  const n = y.length;
  const k = semanasDeEvaluacion(n);
  if (k < 4 || n - k < 8) return null;
  const entrenoY = y.slice(0, n - k);
  const entrenoS = semanas.slice(0, n - k);
  let central: number[];
  try {
    central = centralDe(modelo, entrenoS, entrenoY, k).central;
  } catch {
    return null;
  }
  const real = y.slice(n - k);
  const sr = suma(real);
  const err = real.map((v, i) => central[i] - v);
  return {
    modelo,
    wape: sr > 0 ? suma(err.map(Math.abs)) / sr : 0,
    sesgo: sr > 0 ? suma(err) / sr : 0,
    rmse: rmse(err),
    semanasEvaluadas: k,
    puntos: real.map((v, i) => ({ semana: semanas[n - k + i], real: redondear1(v), pred: redondear1(Math.max(0, central[i])) })),
  };
}

export interface Seleccion {
  elegido: ModeloId;
  pronostico: Pronostico;
  backtests: Backtest[];
  /** Por qué se eligió ese modelo (texto para mostrar). */
  motivo: string;
  /** Advertencias de calidad de datos que gerencia debería ver. */
  advertencias: string[];
}

/**
 * Entrena los modelos posibles, elige el de menor error en el backtesting y arma el pronóstico final
 * con el modelo reentrenado sobre TODA la serie. El intervalo usa el mayor entre el error dentro de la muestra
 * y el error del backtesting, para no ser optimista.
 */
export function proyectarSerie(semanas: string[], y: number[], horizonte: number): Seleccion {
  const advertencias: string[] = [];
  if (y.length < 8) {
    throw new Error('Se necesitan al menos 8 semanas de historia para proyectar.');
  }
  if (y.length < 26) advertencias.push(`Hay solo ${y.length} semanas de historia: la incertidumbre es alta.`);
  if (y.length < 52) advertencias.push('Con menos de un año de datos no se puede medir estacionalidad.');
  if (y.filter((v) => v === 0).length / y.length > 0.4) advertencias.push('Más del 40 % de las semanas no tuvo actividad: el pronóstico es poco confiable.');

  const candidatos: ModeloId[] = ['promedio', 'holt', 'holt_estacional'];
  const backtests = candidatos.map((m) => backtest(m, semanas, y)).filter((b): b is Backtest => b !== null);

  let elegido: ModeloId = 'promedio';
  let motivo = 'Historia insuficiente para comparar modelos: se usa el promedio reciente.';
  if (backtests.length > 0) {
    // Recorrido de simple a complejo: un modelo más complejo solo gana si mejora más de 2 puntos de error.
    const orden: ModeloId[] = ['promedio', 'holt', 'holt_estacional'];
    let ganador = backtests.find((b) => b.modelo === orden[0]) ?? backtests[0];
    for (const m of orden.slice(1)) {
      const b = backtests.find((x) => x.modelo === m);
      if (b && b.wape < ganador.wape - 0.02) ganador = b;
    }
    elegido = ganador.modelo;
    motivo =
      `Se evaluaron ${backtests.length} modelo(s) sobre las últimas ${ganador.semanasEvaluadas} semanas. ` +
      `${NOMBRE_MODELO[elegido]} tuvo un error de ${(ganador.wape * 100).toFixed(1)} %` +
      (elegido === 'promedio' ? '; ningún modelo más complejo lo mejoró en más de 2 puntos.' : '.');
  }

  // La estacionalidad se decide además por significancia estadística (ver pruebaEstacionalidad): el backtesting corto
  // no la ve si el período evaluado no incluye el pico. Se la usa salvo que el backtesting la contradiga con claridad.
  const prueba = pruebaEstacionalidad(semanas, y);
  if (prueba?.significativa && elegido !== 'holt_estacional') {
    const btEst = backtests.find((b) => b.modelo === 'holt_estacional');
    const btActual = backtests.find((b) => b.modelo === elegido);
    const contradice = btEst && btActual && btEst.wape > btActual.wape + 0.03;
    if (!contradice) {
      elegido = 'holt_estacional';
      motivo =
        `Se detectó estacionalidad mensual estadísticamente significativa (F = ${prueba.F}; con F > 3 hay menos de 0,1 % de chance de que sea azar)` +
        (btEst ? `. En el backtesting tuvo un error de ${(btEst.wape * 100).toFixed(1)} %.` : '. No pudo validarse con backtesting por falta de historia.');
      if (!btEst) advertencias.push('La estacionalidad no pudo validarse con backtesting (poca historia).');
    }
  }

  const { central, sigma: sigmasInternos } = centralDe(elegido, semanas, y, horizonte);
  const bt = backtests.find((b) => b.modelo === elegido);
  // por semana: el mayor entre el error dentro de la muestra y el del backtesting (para no ser optimista)
  const sigmas = sigmasInternos.map((s) => Math.max(s, bt?.rmse ?? 0));
  const sigma = media(sigmas);
  const ancho = (h: number) => Z80 * sigmas[h - 1] * Math.sqrt(1 + 0.05 * h);
  const clamp = (v: number) => Math.max(0, redondear1(v));
  return {
    elegido,
    backtests,
    motivo,
    advertencias,
    pronostico: {
      modelo: elegido,
      sigma: redondear1(sigma),
      central: central.map(clamp),
      bajo: central.map((v, i) => clamp(v - ancho(i + 1))),
      alto: central.map((v, i) => clamp(v + ancho(i + 1))),
    },
  };
}

/** Total del período con su intervalo (usa el exponente intermedio documentado arriba). */
export function totalConIntervalo(p: Pronostico): { central: number; bajo: number; alto: number } {
  const central = suma(p.central);
  const medio = p.sigma * Math.pow(p.central.length, EXPONENTE_TOTAL) * Z80;
  return {
    central: redondear1(central),
    bajo: redondear1(Math.max(0, central - medio)),
    alto: redondear1(central + medio),
  };
}

// ---------- combustible ----------

export interface Combustible {
  litros: { central: number; bajo: number; alto: number };
  costo: { central: number; bajo: number; alto: number };
}
export function combustibleDe(kmTotal: { central: number; bajo: number; alto: number }, rendimientoKmL: number, precioLitro: number): Combustible | null {
  if (!(rendimientoKmL > 0)) return null; // sin rendimiento cargado no se inventa un consumo
  const l = (k: number) => redondear1(k / rendimientoKmL);
  const c = (k: number) => Math.round((k / rendimientoKmL) * precioLitro);
  return {
    litros: { central: l(kmTotal.central), bajo: l(kmTotal.bajo), alto: l(kmTotal.alto) },
    costo: { central: c(kmTotal.central), bajo: c(kmTotal.bajo), alto: c(kmTotal.alto) },
  };
}

// ---------- services ----------

export interface EventoService {
  numero: number;
  /** Semana en la que se estima que se cumple el intervalo. */
  semana: string;
  /** Si se usa más de lo previsto (P90), se llega antes. */
  semanaTemprana: string;
  /** Si se usa menos (P10), se llega después; null si no llega dentro del horizonte. */
  semanaTardia: string | null;
}

/** Índices de semana en los que el acumulado cruza cada múltiplo del intervalo. */
function cruces(km: number[], kmActual: number, intervalo: number): number[] {
  const out: number[] = [];
  let acum = kmActual;
  for (let i = 0; i < km.length; i++) {
    acum += km[i];
    while (acum >= intervalo) {
      out.push(i);
      acum -= intervalo;
    }
  }
  return out;
}

/**
 * Cuándo toca el service de un camión. `kmActual` son los km desde el último service.
 * Se calcula con tres trayectorias (central, P90 y P10) para dar una ventana y no una fecha falsamente exacta.
 */
export function calendarioServices(p: Pronostico, semanasFut: string[], kmActual: number, intervaloKm: number): EventoService[] {
  if (!(intervaloKm > 0)) return [];
  const c = cruces(p.central, kmActual, intervaloKm);
  const tempr = cruces(p.alto, kmActual, intervaloKm);
  const tard = cruces(p.bajo, kmActual, intervaloKm);
  return c.map((idx, j) => ({
    numero: j + 1,
    semana: semanasFut[idx],
    semanaTemprana: semanasFut[tempr[j] ?? idx],
    semanaTardia: tard[j] !== undefined ? semanasFut[tard[j]] : null,
  }));
}

// ---------- capacidad de flota ----------

export interface Capacidad {
  /** Horas de manejo disponibles por semana (camiones activos × jornada × días hábiles). */
  horasDisponibles: number;
  /** Semanas cuyo uso proyectado (central) supera `umbral` de la capacidad. */
  semanasSobreUmbral: { semana: string; usoPct: number; usoAltoPct: number }[];
  usoMedioPct: number;
  umbral: number;
}
export function capacidadFlota(horas: Pronostico, semanasFut: string[], horasDisponibles: number, umbral = 0.85): Capacidad {
  const pct = (v: number) => Math.round((v / horasDisponibles) * 1000) / 10;
  return {
    horasDisponibles,
    umbral,
    usoMedioPct: pct(media(horas.central)),
    semanasSobreUmbral: horas.central
      .map((v, i) => ({ semana: semanasFut[i], usoPct: pct(v), usoAltoPct: pct(horas.alto[i]) }))
      .filter((s) => s.usoPct >= umbral * 100),
  };
}

// ---------- escenarios ----------

export interface Escenario {
  /** Multiplicador sobre la demanda de km (1,2 = +20 %). */
  demanda: number;
  /** Multiplicador sobre el precio del combustible (1,3 = +30 %). */
  precioCombustible: number;
}
export const ESCENARIO_BASE: Escenario = { demanda: 1, precioCombustible: 1 };

export function escalar(t: { central: number; bajo: number; alto: number }, k: number) {
  return { central: redondear1(t.central * k), bajo: redondear1(t.bajo * k), alto: redondear1(t.alto * k) };
}
