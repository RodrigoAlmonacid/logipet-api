// Informe ejecutivo PDF (gerencia): para presentar en una reunión de dirección.
// Todas las cifras salen del cálculo; la IA solo aporta el texto de resumen, hallazgos y recomendaciones.
import { Injectable } from '@nestjs/common';
import type { Content } from 'pdfmake/interfaces';
import { PrismaService } from '../prisma/prisma.service';
import { formatearCifras } from '../IA/formato-texto';
import {
  columnasComparadas,
  corto,
  lineaConProyeccion,
} from '../reportes/graficos-svg';
import {
  COLOR,
  encabezado,
  etiqueta,
  fechaCorta,
  generarPdf,
  indicadores,
  numero,
  pesos,
  recuadro,
  tabla,
} from '../reportes/pdf';
import { Escenario } from './modelo';
import { AnalisisIa } from './proyeccion-ia.service';
import { ProyeccionService } from './proyeccion.service';

const MESES = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];
const SEMANAS_HISTORIA_GRAFICO = 52;
const OFFSET_AR_MS = -3 * 3600 * 1000;
const COLOR_PRIORIDAD = {
  alta: COLOR.rojo,
  media: COLOR.naranja,
  baja: COLOR.suave,
} as const;

export interface VentasMensuales {
  etiquetas: string[];
  actual: number[];
  anterior: number[];
  total12: number;
  totalAnterior12: number;
  pedidos12: number;
  variacionPct: number | null;
  mejorMes: { etiqueta: string; importe: number };
}

/**
 * Facturación de los últimos 12 meses COMPLETOS contra los mismos meses del año anterior (hora Argentina).
 * Función pura: recibe los pedidos entregados (importe + fecha), devuelve las series.
 */
export function ventasMensuales(
  pedidos: { importe: number; createdAt: Date }[],
  ahora: Date,
): VentasMensuales {
  const local = (d: Date) => new Date(d.getTime() + OFFSET_AR_MS);
  const hoy = local(ahora);
  const clave = (anio: number, mes: number) => anio * 12 + mes;
  const ultimo = clave(hoy.getUTCFullYear(), hoy.getUTCMonth()) - 1; // el mes en curso está incompleto
  const importe = new Map<number, number>();
  const cantidad = new Map<number, number>();
  for (const p of pedidos) {
    const f = local(p.createdAt);
    const k = clave(f.getUTCFullYear(), f.getUTCMonth());
    importe.set(k, (importe.get(k) ?? 0) + p.importe);
    cantidad.set(k, (cantidad.get(k) ?? 0) + 1);
  }
  const claves = Array.from({ length: 12 }, (_, i) => ultimo - 11 + i);
  const actual = claves.map((k) => Math.round(importe.get(k) ?? 0));
  const anterior = claves.map((k) => Math.round(importe.get(k - 12) ?? 0));
  const etiquetas = claves.map(
    (k) => `${MESES[k % 12]} ${String(Math.floor(k / 12)).slice(2)}`,
  );
  const total12 = actual.reduce((a, b) => a + b, 0);
  const totalAnterior12 = anterior.reduce((a, b) => a + b, 0);
  const iMejor = actual.indexOf(Math.max(...actual));
  return {
    etiquetas,
    actual,
    anterior,
    total12,
    totalAnterior12,
    pedidos12: claves.reduce((a, k) => a + (cantidad.get(k) ?? 0), 0),
    variacionPct:
      totalAnterior12 > 0
        ? Math.round(((total12 - totalAnterior12) / totalAnterior12) * 1000) /
          10
        : null,
    mejorMes: { etiqueta: etiquetas[iMejor], importe: actual[iMejor] },
  };
}

const signo = (n: number) => `${n > 0 ? '+' : ''}${numero(n, 1)} %`;
const rango = (
  i: { central: number; bajo: number; alto: number },
  f: (n: number) => string,
) => `${f(i.central)} (entre ${f(i.bajo)} y ${f(i.alto)})`;

@Injectable()
export class ProyeccionReporteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly proyeccion: ProyeccionService,
  ) {}

  async generar(horizonte: number, escenario: Escenario): Promise<Buffer> {
    const ahora = new Date();
    const desde = new Date(ahora.getTime() - 25 * 31 * 86_400_000);
    const [p, an, entregados] = await Promise.all([
      this.proyeccion.proyectar(horizonte, escenario, ahora),
      this.proyeccion.analizar(horizonte, escenario, ahora) as Promise<{
        analisis: AnalisisIa;
      }>,
      this.prisma.pedido.findMany({
        where: {
          createdAt: { gte: desde },
          historialEstados: {
            some: { fechaFin: null, estado: { nombre: 'entregado' } },
          },
        },
        select: { importe: true, createdAt: true },
      }),
    ]);
    const a = an.analisis;
    const v = ventasMensuales(entregados, ahora);
    const elegido = p.modelo.backtests.find(
      (b) => b.modelo === p.modelo.elegido,
    );
    const errorPct = elegido?.errorPct ?? null;

    const kmUlt8 = p.serieKm.historia.slice(-8);
    const kmSemanalReciente =
      kmUlt8.reduce((s, x) => s + x, 0) / Math.max(kmUlt8.length, 1);
    const kmSemanalProyectado = p.km.central / p.horizonte;
    const variacionKm =
      kmSemanalReciente > 0
        ? ((kmSemanalProyectado - kmSemanalReciente) / kmSemanalReciente) * 100
        : 0;
    const proximosServices = p.camiones
      .filter((c) => c.services[0])
      .sort((x, y) => x.services[0].semana.localeCompare(y.services[0].semana));
    const escenarioMasCaro = [...a.escenarios].sort(
      (x, y) =>
        (y.resultado.costoPesos?.central ?? 0) -
        (x.resultado.costoPesos?.central ?? 0),
    )[0];
    const recomendacionesTop = [...a.recomendaciones]
      .sort(
        (x, y) =>
          ['alta', 'media', 'baja'].indexOf(x.prioridad) -
          ['alta', 'media', 'baja'].indexOf(y.prioridad),
      )
      .slice(0, 3);
    const tendenciaVentas =
      v.variacionPct === null
        ? 'sin año anterior para comparar'
        : `${signo(v.variacionPct)} contra los 12 meses anteriores`;

    const histSemanas = p.semanas.historia.slice(-SEMANAS_HISTORIA_GRAFICO);
    const histKm = p.serieKm.historia.slice(-SEMANAS_HISTORIA_GRAFICO);
    const etiquetasKm = [...histSemanas, ...p.semanas.futuras].map((s) =>
      fechaCorta(s).slice(0, 5),
    );

    const contenido: Content[] = [
      encabezado(
        'Informe ejecutivo',
        `Operación y flota · proyección a ${p.horizonte} semanas`,
      ),
      indicadores([
        {
          etiqueta: 'Facturación 12 meses',
          valor: corto(v.total12, '$ '),
          detalle: tendenciaVentas,
          color: (v.variacionPct ?? 0) >= 0 ? COLOR.primario : COLOR.rojo,
        },
        {
          etiqueta: 'Pedidos entregados',
          valor: numero(v.pedidos12),
          detalle: `ticket promedio ${pesos(v.pedidos12 ? v.total12 / v.pedidos12 : 0)}`,
        },
        {
          etiqueta: `Km próximas ${p.horizonte} sem.`,
          valor: numero(p.km.central),
          detalle: `entre ${numero(p.km.bajo)} y ${numero(p.km.alto)}`,
        },
        {
          etiqueta: 'Combustible proyectado',
          valor: p.costo ? corto(p.costo.central, '$ ') : 's/d',
          detalle: p.litros
            ? `${numero(p.litros.central)} litros`
            : 'falta rendimiento',
        },
        {
          etiqueta: 'Uso de la flota',
          valor: `${numero(p.capacidad.usoMedioPct, 1)} %`,
          detalle: `${p.capacidad.semanasSobreUmbral.length} semanas sobre ${Math.round(p.capacidad.umbral * 100)} %`,
        },
      ]),
      recuadro(
        [{ text: a.resumen, style: 'parrafo' }],
        a.origen === 'ia'
          ? 'Resumen ejecutivo (redactado con IA a partir de los cálculos)'
          : 'Resumen ejecutivo',
      ),

      { text: '1. Dónde estamos: facturación', style: 'seccion' },
      {
        text:
          `En los últimos 12 meses completos se facturaron ${pesos(v.total12)} en ${numero(v.pedidos12)} pedidos entregados ` +
          `(${tendenciaVentas}). El mejor mes fue ${v.mejorMes.etiqueta}, con ${pesos(v.mejorMes.importe)}. ` +
          'Los importes están en pesos corrientes (sin ajustar por inflación): parte de la variación es aumento de precios.',
        style: 'parrafo',
        margin: [0, 0, 0, 6],
      },
      {
        svg: columnasComparadas({
          etiquetas: v.etiquetas,
          actual: v.actual,
          anterior: v.anterior,
          leyendaActual: 'Últimos 12 meses',
          leyendaAnterior: 'Mismo mes, año anterior',
          ancho: 523,
          alto_px: 170,
        }),
        width: 523,
      },

      {
        // título, texto y gráfico juntos: si no entran en la página, pasan enteros a la siguiente
        unbreakable: true,
        stack: [
          { text: '2. Hacia dónde vamos: uso de la flota', style: 'seccion' },
          {
            text:
              `La flota recorrió en promedio ${numero(kmSemanalReciente)} km por semana en las últimas 8 semanas. ` +
              `Para las próximas ${p.horizonte} semanas se proyectan ${rango(p.km, numero)} km, ` +
              `unos ${numero(kmSemanalProyectado)} km por semana (${signo(variacionKm)})` +
              (p.costo
                ? `, con un costo de combustible de ${rango(p.costo, pesos)}.`
                : '.') +
              ` Modelo usado: ${formatearCifras(p.modelo.motivo)}`,
            style: 'parrafo',
            margin: [0, 0, 0, 6],
          },
          {
            svg: lineaConProyeccion({
              etiquetas: etiquetasKm,
              historia: histKm,
              central: p.serieKm.central,
              bajo: p.serieKm.bajo,
              alto: p.serieKm.alto,
              unidad: 'km por semana',
              ancho: 523,
              alto_px: 190,
            }),
            width: 523,
          },
        ],
      },

      { text: '3. Qué puede cambiar: escenarios', style: 'seccion' },
      {
        text: 'Cada escenario se recalcula con el mismo modelo. Sirve para dimensionar el impacto antes de que pase.',
        style: 'chico',
        margin: [0, 0, 0, 4],
      },
      tabla(
        [
          { titulo: 'Escenario', ancho: '*' },
          { titulo: 'Km', derecha: true },
          { titulo: 'Combustible', derecha: true },
          { titulo: 'Uso flota', derecha: true },
          { titulo: 'Services', derecha: true },
        ],
        [
          [
            { text: 'Base (situación actual)', style: 'td', bold: true },
            numero(p.km.central),
            p.costo ? pesos(p.costo.central) : 's/d',
            `${numero(p.capacidad.usoMedioPct, 1)} %`,
            String(p.serviciosEnHorizonte),
          ],
          ...a.escenarios.map((e) => [
            {
              stack: [
                { text: e.nombre, style: 'td' },
                ...(e.justificacion
                  ? [{ text: e.justificacion, fontSize: 7, color: COLOR.suave }]
                  : []),
              ],
            },
            numero(e.resultado.km.central),
            e.resultado.costoPesos
              ? pesos(e.resultado.costoPesos.central)
              : 's/d',
            `${numero(e.resultado.usoMedioFlotaPct, 1)} %`,
            String(e.resultado.servicios),
          ]),
        ],
      ),

      { text: '4. Qué proponemos', style: 'seccion' },
      tabla(
        [
          { titulo: 'Prioridad' },
          { titulo: 'Acción', ancho: '*' },
          { titulo: 'Por qué', ancho: '*' },
        ],
        a.recomendaciones.map((r) => [
          etiqueta(r.prioridad, COLOR_PRIORIDAD[r.prioridad]),
          r.accion,
          r.motivo,
        ]),
      ),
      ...(a.hallazgos.length
        ? [
            { text: 'Hallazgos', bold: true, margin: [0, 10, 0, 3] } as Content,
            // copia: pdfmake modifica el array en el lugar y si no, corrompe el análisis guardado en caché
            { ul: [...a.hallazgos], style: 'parrafo' } as Content,
          ]
        : []),
      { text: 'Flota y próximos services', bold: true, margin: [0, 10, 0, 3] },
      tabla(
        [
          { titulo: 'Camión', ancho: '*' },
          { titulo: 'Participación', derecha: true },
          { titulo: 'Km proyectados', derecha: true },
          { titulo: 'Combustible', derecha: true },
          { titulo: 'Próximo service' },
        ],
        p.camiones.map((c) => [
          c.nombre,
          `${numero(c.participacionPct, 0)} %`,
          numero(c.km.central),
          c.combustible ? pesos(c.combustible.costo.central) : 's/d',
          c.services[0]
            ? `semana del ${fechaCorta(c.services[0].semana)}`
            : 'fuera del horizonte',
        ]),
      ),

      { text: '5. Qué tan confiable es', style: 'seccion' },
      {
        ul: [
          errorPct !== null
            ? `Probado contra lo que efectivamente pasó (backtesting): el modelo se equivocó en promedio un ${numero(errorPct, 1)} % por semana.`
            : 'Todavía no hay historia suficiente para medir el error del modelo.',
          `Historia usada: ${p.semanas.historia.length} semanas. El rango probable cubre el 80 % de los resultados esperados.`,
          'La facturación está en pesos corrientes: para comparar volumen real conviene mirar pedidos y unidades.',
          // los riesgos de la IA ya incluyen las advertencias del modelo; sin IA se muestran las advertencias tal cual
          ...(a.riesgos.length ? a.riesgos : p.advertencias),
        ],
        style: 'parrafo',
      },

      // ---------------- guía de presentación ----------------
      {
        text: 'Guía para presentar este informe (15 minutos)',
        style: 'seccion',
        pageBreak: 'before',
      },
      {
        text: 'Una propuesta de recorrido para la reunión: qué decir, qué mostrar y qué pedirle a la mesa en cada bloque.',
        style: 'chico',
        margin: [0, 0, 0, 6],
      },
      tabla(
        [
          { titulo: 'Bloque' },
          { titulo: 'Min.', derecha: true },
          { titulo: 'Mensaje clave', ancho: '*' },
          { titulo: 'Qué mostrar', ancho: 90 },
          { titulo: 'Qué pedir / decidir', ancho: 110 },
        ],
        [
          [
            { text: 'Apertura', style: 'td', bold: true },
            '1',
            'Objetivo: revisar cómo venimos y qué tenemos que decidir para las próximas semanas.',
            'Indicadores de la página 1',
            recomendacionesTop[0]
              ? `Adelantar la decisión principal: ${recomendacionesTop[0].accion}`
              : 'Acordar el objetivo.',
          ],
          [
            { text: '1. Dónde estamos', style: 'td', bold: true },
            '3',
            `Facturamos ${corto(v.total12, '$ ')} en 12 meses (${tendenciaVentas}); el mejor mes fue ${v.mejorMes.etiqueta}.`,
            'Gráfico de facturación',
            '¿El ritmo de ventas coincide con lo que ve el área comercial?',
          ],
          [
            { text: '2. Hacia dónde vamos', style: 'td', bold: true },
            '4',
            `Se proyectan ${numero(p.km.central)} km en ${p.horizonte} semanas (${signo(variacionKm)} por semana)` +
              (p.costo
                ? ` y ${corto(p.costo.central, '$ ')} de combustible.`
                : '.') +
              (errorPct !== null
                ? ` El modelo se equivoca en torno al ${numero(errorPct, 1)} %.`
                : ''),
            'Gráfico de km con el rango probable',
            'Validar que la flota actual alcanza para ese nivel de uso.',
          ],
          [
            { text: '3. Qué puede cambiar', style: 'td', bold: true },
            '3',
            escenarioMasCaro?.resultado.costoPesos
              ? `En el peor escenario (${escenarioMasCaro.nombre}) el combustible llega a ${corto(escenarioMasCaro.resultado.costoPesos.central, '$ ')}.`
              : 'Revisar el impacto de una suba de demanda o de combustible.',
            'Tabla de escenarios',
            '¿Necesitamos un plan para ese escenario (presupuesto, otro camión)?',
          ],
          [
            { text: '4. Decisiones', style: 'td', bold: true },
            '4',
            recomendacionesTop.length
              ? recomendacionesTop
                  .map((r, i) => `${i + 1}) ${r.accion}`)
                  .join(' ')
              : 'Sin recomendaciones pendientes.',
            'Tabla “Qué proponemos” y calendario de services',
            proximosServices[0]
              ? `Aprobar las acciones y agendar el service de ${proximosServices[0].nombre} (semana del ${fechaCorta(proximosServices[0].services[0].semana)}).`
              : 'Aprobar las acciones y asignar responsables.',
          ],
        ],
      ),
      {
        text: 'Preguntas que pueden surgir',
        bold: true,
        margin: [0, 12, 0, 4],
      },
      tabla(
        [
          { titulo: 'Pregunta', ancho: 150 },
          { titulo: 'Respuesta preparada', ancho: '*' },
        ],
        [
          [
            '¿De dónde salen estos números?',
            'Los calcula el sistema con los pedidos entregados y las hojas de ruta optimizadas. La IA solo redacta el resumen y las recomendaciones a partir de esos cálculos: no inventa ni cambia cifras.',
          ],
          [
            '¿Qué tan confiable es la proyección?',
            errorPct !== null
              ? `Se probó contra el pasado: con los datos de ese momento, se hubiera equivocado un ${numero(errorPct, 1)} % en promedio. Por eso se informa un rango y no un número exacto.`
              : 'Todavía hay poca historia: tomarla como orientación y revisarla en unas semanas.',
          ],
          [
            '¿Y si sube el combustible o la demanda?',
            escenarioMasCaro
              ? `Está calculado: con "${escenarioMasCaro.nombre}" serían ${numero(escenarioMasCaro.resultado.km.central)} km` +
                (escenarioMasCaro.resultado.costoPesos
                  ? ` y ${pesos(escenarioMasCaro.resultado.costoPesos.central)} de combustible.`
                  : '.')
              : 'Se puede simular desde la pantalla de Proyecciones moviendo los parámetros del escenario.',
          ],
          [
            `¿Crecimos un ${v.variacionPct !== null ? signo(v.variacionPct) : '—'} de verdad?`,
            'Es la variación en pesos corrientes: incluye el aumento de precios. Para ver crecimiento real hay que comparar pedidos y unidades, o descontar la inflación.',
          ],
          [
            '¿Los km son reales?',
            'Son los km planificados por el optimizador de rutas sobre el mapa de calles (OSRM), no lecturas de odómetro. Para controlarlos conviene cargar el odómetro en cada service.',
          ],
        ],
      ),
    ];

    return generarPdf(contenido, { pie: 'LogiPet · Informe ejecutivo' });
  }
}
