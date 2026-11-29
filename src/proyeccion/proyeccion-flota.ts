// Proyección de la flota — lógica PURA (sin Prisma ni Nest): recibe datos, devuelve resultados.
//
// Decisión de diseño importante: el optimizador de rutas reparte la carga entre camiones, así que la serie de km
// de UN camión es mucho más ruidosa que la de la flota completa (un día lo usa a full y otro casi nada según
// cómo cierre el plan). Por eso:
//   1) se proyecta la flota completa (señal estable),
//   2) se reparte entre camiones según su participación en las últimas semanas,
//   3) con eso se calculan combustible y fecha de service de cada camión.
import {
  Capacidad, EventoService, Pronostico, RegistroUso, Seleccion,
  armarSerieUso, calendarioServices, capacidadFlota, combustibleDe, escalar, proyectarSerie, redondear1,
  semanasFuturas, totalConIntervalo, Combustible, Escenario, ESCENARIO_BASE, NOMBRE_MODELO,
} from './modelo';
import { inicioSemanaLocal } from '../dashboard/ventas-semanales';

export const SEMANAS_PARTICIPACION = 12;
export const HORIZONTE_MIN = 4;
export const HORIZONTE_MAX = 52;
/** Límites razonables para escenarios (evita que alguien —o la IA— pida un 1000 % de demanda). */
export const LIMITES_ESCENARIO = { demanda: [0.5, 2], precioCombustible: [0.5, 3] } as const;

export interface CamionDatos {
  id: number;
  interno: number;
  marca: string;
  modelo: string | null;
  /** km por litro; 0 = sin dato cargado. */
  rendimientoKmL: number;
  /** cada cuántos km se hace service; 0 = sin dato. */
  intervaloServiceKm: number;
  ultimoServiceAt: Date | null;
  /**
   * Solo se usa si NO hay `ultimoServiceAt`: km que el camión ya llevaba desde su último service antes de que el
   * sistema empezara a registrar envíos (carga manual). Con fecha de service, se cuentan los km posteriores a ella.
   */
  kmPreviosService: number;
}
export interface ParametrosCosto {
  precioLitro: number;
  horasJornada: number;
  diasHabiles: number;
  umbralCapacidad: number; // 0..1
}
export interface EntradaProyeccion {
  camiones: CamionDatos[];
  registros: RegistroUso[];
  parametros: ParametrosCosto;
  ahora: Date;
}

export interface BaseProyeccion {
  horizonte: number;
  historia: { semanas: string[]; km: number[]; horas: number[] };
  futuras: string[];
  km: Seleccion;
  horas: Seleccion;
  participacion: { camionId: number; pct: number; kmDesdeService: number }[];
  entrada: EntradaProyeccion;
  advertencias: string[];
}

const SEMANA_MS = 7 * 24 * 3600 * 1000;

export function calcularBase(entrada: EntradaProyeccion, horizonte: number): BaseProyeccion {
  if (!Number.isInteger(horizonte) || horizonte < HORIZONTE_MIN || horizonte > HORIZONTE_MAX) {
    throw new Error(`El horizonte debe ser un entero entre ${HORIZONTE_MIN} y ${HORIZONTE_MAX} semanas.`);
  }
  const serie = armarSerieUso(entrada.registros, entrada.ahora);
  if (serie.semanas.length < 8) {
    throw new Error('No hay historia suficiente: se necesitan al menos 8 semanas con envíos optimizados.');
  }
  const km = proyectarSerie(serie.semanas, serie.km, horizonte);
  const horas = proyectarSerie(serie.semanas, serie.horas, horizonte);
  const futuras = semanasFuturas(serie.semanas[serie.semanas.length - 1], horizonte);

  // Participación de cada camión en las últimas semanas (solo registros de semanas completas, igual que la serie).
  const actual = inicioSemanaLocal(entrada.ahora).getTime();
  const desde = actual - SEMANAS_PARTICIPACION * SEMANA_MS;
  const kmReciente = new Map<number, number>();
  for (const r of entrada.registros) {
    const ini = inicioSemanaLocal(r.fecha).getTime();
    if (ini >= desde && ini < actual) kmReciente.set(r.camionId, (kmReciente.get(r.camionId) ?? 0) + r.metros / 1000);
  }
  const totalReciente = [...kmReciente.values()].reduce((a, b) => a + b, 0);

  const participacion = entrada.camiones.map((c) => {
    const pct = totalReciente > 0 ? (kmReciente.get(c.id) ?? 0) / totalReciente : 0;
    // km desde el último service (solo semanas completas, como la serie):
    //   con fecha de service -> lo recorrido después de esa fecha; sin fecha -> lo cargado a mano + todo lo registrado.
    const corte = c.ultimoServiceAt ? c.ultimoServiceAt.getTime() : -Infinity;
    const despues = entrada.registros
      .filter((r) => r.camionId === c.id && r.fecha.getTime() > corte && inicioSemanaLocal(r.fecha).getTime() < actual)
      .reduce((s, r) => s + r.metros / 1000, 0);
    return { camionId: c.id, pct, kmDesdeService: redondear1((c.ultimoServiceAt ? 0 : c.kmPreviosService) + despues) };
  });

  const advertencias = [
    'Los kilómetros son los planificados por el ruteo (OSRM), no lecturas de odómetro.',
    ...km.advertencias,
  ];
  return { horizonte, historia: { semanas: serie.semanas, km: serie.km, horas: serie.horas }, futuras, km, horas, participacion, entrada, advertencias };
}

// ---------- evaluación de un escenario ----------

export interface Intervalo { central: number; bajo: number; alto: number }

export interface ResultadoCamion {
  id: number;
  interno: number;
  nombre: string;
  participacionPct: number;
  km: Intervalo;
  combustible: Combustible | null;
  kmDesdeService: number;
  intervaloServiceKm: number;
  services: EventoService[];
  /** Por qué no se pudo calcular algo de este camión. */
  notas: string[];
}

export interface Evaluacion {
  escenario: Escenario;
  horizonte: number;
  semanas: { historia: string[]; futuras: string[] };
  serieKm: { historia: number[]; central: number[]; bajo: number[]; alto: number[] };
  km: Intervalo;
  litros: Intervalo | null;
  costo: Intervalo | null;
  /** % de los km proyectados que corresponden a camiones con rendimiento cargado (el resto no entra en litros/costo). */
  coberturaCombustiblePct: number;
  capacidad: Capacidad;
  camiones: ResultadoCamion[];
  serviciosEnHorizonte: number;
}

const escalarPron = (p: Pronostico, k: number): Pronostico => ({
  modelo: p.modelo,
  sigma: redondear1(p.sigma * k),
  central: p.central.map((v) => redondear1(v * k)),
  bajo: p.bajo.map((v) => redondear1(v * k)),
  alto: p.alto.map((v) => redondear1(v * k)),
});

export function validarEscenario(e: Escenario): Escenario {
  const [dMin, dMax] = LIMITES_ESCENARIO.demanda;
  const [pMin, pMax] = LIMITES_ESCENARIO.precioCombustible;
  if (!(e.demanda >= dMin && e.demanda <= dMax)) throw new Error(`demanda debe estar entre ${dMin} y ${dMax}`);
  if (!(e.precioCombustible >= pMin && e.precioCombustible <= pMax)) throw new Error(`precioCombustible debe estar entre ${pMin} y ${pMax}`);
  return e;
}

export function evaluar(base: BaseProyeccion, escenario: Escenario = ESCENARIO_BASE): Evaluacion {
  validarEscenario(escenario);
  const { entrada, futuras } = base;
  const kmFlota = escalarPron(base.km.pronostico, escenario.demanda);
  const horasFlota = escalarPron(base.horas.pronostico, escenario.demanda);
  const kmTotal = totalConIntervalo(kmFlota);
  const precio = entrada.parametros.precioLitro * escenario.precioCombustible;

  const camiones: ResultadoCamion[] = entrada.camiones.map((c) => {
    const part = base.participacion.find((p) => p.camionId === c.id)!;
    const notas: string[] = [];
    const pron = escalarPron(kmFlota, part.pct);
    const km = totalConIntervalo(pron);
    let combustible: Combustible | null = null;
    if (part.pct === 0) notas.push('Sin actividad en las últimas semanas: no se proyecta.');
    else if (!(c.rendimientoKmL > 0)) notas.push('Falta cargar el rendimiento (km/l): no se calcula combustible.');
    else combustible = combustibleDe(km, c.rendimientoKmL, precio);
    let services: EventoService[] = [];
    if (part.pct > 0) {
      if (!(c.intervaloServiceKm > 0)) notas.push('Falta el intervalo de service (km): no se calcula el calendario.');
      else services = calendarioServices(pron, futuras, part.kmDesdeService, c.intervaloServiceKm);
    }
    return {
      id: c.id,
      interno: c.interno,
      nombre: `Interno ${c.interno} · ${c.marca}${c.modelo ? ' ' + c.modelo : ''}`,
      participacionPct: Math.round(part.pct * 1000) / 10,
      km,
      combustible,
      kmDesdeService: part.kmDesdeService,
      intervaloServiceKm: c.intervaloServiceKm,
      services,
      notas,
    };
  });

  const conComb = camiones.filter((c) => c.combustible);
  const sumaInt = (f: (c: ResultadoCamion) => Intervalo) => ({
    central: redondear1(conComb.reduce((s, c) => s + f(c).central, 0)),
    bajo: redondear1(conComb.reduce((s, c) => s + f(c).bajo, 0)),
    alto: redondear1(conComb.reduce((s, c) => s + f(c).alto, 0)),
  });
  const kmCubierto = conComb.reduce((s, c) => s + c.km.central, 0);

  const horasDisponibles = entrada.camiones.length * entrada.parametros.horasJornada * entrada.parametros.diasHabiles;
  return {
    escenario,
    horizonte: base.horizonte,
    semanas: { historia: base.historia.semanas, futuras },
    serieKm: { historia: base.historia.km, central: kmFlota.central, bajo: kmFlota.bajo, alto: kmFlota.alto },
    km: kmTotal,
    litros: conComb.length ? sumaInt((c) => c.combustible!.litros) : null,
    costo: conComb.length ? sumaInt((c) => c.combustible!.costo) : null,
    coberturaCombustiblePct: kmTotal.central > 0 ? Math.round((kmCubierto / kmTotal.central) * 100) : 0,
    capacidad: capacidadFlota(horasFlota, futuras, horasDisponibles, entrada.parametros.umbralCapacidad),
    camiones,
    serviciosEnHorizonte: camiones.reduce((s, c) => s + c.services.length, 0),
  };
}

// ---------- resumen compacto para la IA ----------

/** Lo que la IA ve de la historia y del modelo. Son estadísticas, no la serie cruda completa. */
export function resumenParaIa(base: BaseProyeccion, ev: Evaluacion) {
  const k = base.historia.km;
  const prom = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  const bt = base.km.backtests.map((b) => ({ modelo: NOMBRE_MODELO[b.modelo], errorPct: Math.round(b.wape * 1000) / 10, sesgoPct: Math.round(b.sesgo * 1000) / 10 }));
  return {
    horizonteSemanas: base.horizonte,
    historia: {
      semanas: k.length,
      desde: base.historia.semanas[0],
      hasta: base.historia.semanas[k.length - 1],
      kmSemanalPromedio: redondear1(prom(k)),
      kmSemanalUltimas8: redondear1(prom(k.slice(-8))),
      kmSemanalPrimeras8: redondear1(prom(k.slice(0, 8))),
      kmSemanalMaximo: redondear1(Math.max(...k)),
      horasSemanalUltimas8: redondear1(prom(base.historia.horas.slice(-8))),
    },
    modelo: { elegido: NOMBRE_MODELO[base.km.elegido], motivo: base.km.motivo, backtest: bt },
    advertencias: base.advertencias,
    parametros: base.entrada.parametros,
    base: {
      km: ev.km, litros: ev.litros, costoPesos: ev.costo, coberturaCombustiblePct: ev.coberturaCombustiblePct,
      capacidad: { horasDisponiblesPorSemana: ev.capacidad.horasDisponibles, usoMedioPct: ev.capacidad.usoMedioPct, semanasSobreUmbral: ev.capacidad.semanasSobreUmbral.length },
      serviciosEnHorizonte: ev.serviciosEnHorizonte,
    },
    camiones: ev.camiones.map((c) => ({
      id: c.id, nombre: c.nombre, participacionPct: c.participacionPct, kmProyectados: c.km.central,
      kmDesdeService: c.kmDesdeService, intervaloServiceKm: c.intervaloServiceKm,
      proximoService: c.services[0]?.semana ?? null, notas: c.notas,
    })),
  };
}

export { escalar };
