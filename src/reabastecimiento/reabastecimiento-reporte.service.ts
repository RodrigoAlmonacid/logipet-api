// Informe PDF de reabastecimiento: lo que el gerente se lleva a la reunión de compras.
// Usa exactamente el mismo cálculo y el mismo análisis que la pantalla (el análisis queda en caché).
import { Injectable } from '@nestjs/common';
import type { Content } from 'pdfmake/interfaces';
import { barrasHorizontales } from '../reportes/graficos-svg';
import { COLOR, encabezado, etiqueta, generarPdf, indicadores, numero, pesos, recuadro, tabla } from '../reportes/pdf';
import { AnalisisIaService } from './analisis-ia.service';
import { ReabastecimientoService } from './reabastecimiento.service';

const MAX_CRITICOS = 20;
const COLOR_PRIORIDAD = { alta: COLOR.rojo, media: COLOR.naranja, baja: COLOR.suave } as const;
const TEXTO_PRIORIDAD = { alta: 'Alta', media: 'Media', baja: 'Baja' } as const;
const criticosAfuera = (n: number) => (n === 1 ? '1 crítico queda afuera' : `${n} críticos quedan afuera`);

@Injectable()
export class ReabastecimientoReporteService {
  constructor(
    private readonly reabastecimiento: ReabastecimientoService,
    private readonly analisisIa: AnalisisIaService,
  ) {}

  async generar(presupuesto: number | null): Promise<Buffer> {
    const [r, a] = await Promise.all([
      this.reabastecimiento.resumen(new Date(), presupuesto),
      this.analisisIa.analizar(presupuesto),
    ]);
    const c = r.compra;
    const criticos = r.items.filter((i) => i.urgencia === 'critico');
    const urgentes = r.items.filter((i) => i.urgencia === 'urgente').length;
    const recPorMarca = new Map(a.marcas.map((m) => [m.marca, m]));
    const prioPorId = new Map(a.prioridades.map((p) => [p.id, p]));

    const contenido: Content[] = [
      encabezado(
        'Informe de reabastecimiento',
        `Compra sugerida por proveedor · ${presupuesto === null ? 'sin tope de presupuesto' : `presupuesto ${pesos(presupuesto)}`}`,
      ),
      indicadores([
        { etiqueta: 'Críticos', valor: String(criticos.length), detalle: 'se agotan antes de reponer', color: COLOR.rojo },
        { etiqueta: 'Urgentes', valor: String(urgentes), detalle: 'bajo el punto de reposición', color: COLOR.naranja },
        { etiqueta: 'Compra sugerida', valor: pesos(c.total), detalle: `${pesos(c.totalCriticos)} en críticos` },
        c.presupuesto === null
          ? { etiqueta: 'Órdenes', valor: String(c.marcas.length), detalle: `${c.lineas.length} artículos` }
          : {
              etiqueta: 'Entra en presupuesto',
              valor: `${c.total ? Math.round((c.enPresupuesto / c.total) * 100) : 100} %`,
              detalle: c.criticosPostergados ? criticosAfuera(c.criticosPostergados) : 'cubre todos los críticos',
              color: c.criticosPostergados ? COLOR.rojo : COLOR.primario,
            },
      ]),
      recuadro(
        [{ text: a.resumen, style: 'parrafo' }],
        a.origen === 'ia' ? 'Análisis (generado con IA a partir de los cálculos del sistema)' : 'Análisis (estadístico)',
      ),

      { text: 'Compra por proveedor', style: 'seccion' },
      {
        svg: barrasHorizontales(
          c.marcas.map((m) => ({ etiqueta: m.marca, a: m.montoEnPresupuesto, b: m.monto - m.montoEnPresupuesto })),
          { ancho: 523, leyendaA: 'Entra en el presupuesto', leyendaB: 'Se posterga' },
        ),
        width: 523,
      },
      {
        ...tabla(
          [
            { titulo: 'Marca', ancho: 62 },
            { titulo: 'Artículos', derecha: true },
            { titulo: 'Críticos', derecha: true },
            { titulo: 'Monto', derecha: true },
            ...(c.presupuesto !== null ? [{ titulo: 'Entra', derecha: true }] : []),
            { titulo: 'Prioridad' },
            { titulo: 'Recomendación', ancho: '*' },
          ],
          c.marcas.map((m) => {
            const rec = recPorMarca.get(m.marca);
            return [
              { text: m.marca, style: 'td', bold: true },
              String(m.articulos),
              m.criticos ? { text: String(m.criticos), style: 'td', color: COLOR.rojo, bold: true, alignment: 'right' } : '—',
              pesos(m.monto),
              ...(c.presupuesto !== null ? [pesos(m.montoEnPresupuesto)] : []),
              rec ? etiqueta(TEXTO_PRIORIDAD[rec.prioridad], COLOR_PRIORIDAD[rec.prioridad]) : '—',
              rec?.recomendacion ?? '',
            ];
          }),
        ),
        margin: [0, 6, 0, 0],
      },

      { text: `Artículos críticos (${Math.min(criticos.length, MAX_CRITICOS)} de ${criticos.length})`, style: 'seccion', pageBreak: 'before' },
      { text: 'Se agotan antes de que llegue una compra nueva. Ordenados por prioridad: clase A y menor cobertura primero.', style: 'chico', margin: [0, 0, 0, 6] },
      tabla(
        [
          { titulo: 'Producto', ancho: '*' },
          { titulo: 'Marca' },
          { titulo: 'ABC' },
          { titulo: 'Stock', derecha: true },
          { titulo: 'Venta/sem.', derecha: true },
          { titulo: 'Cobertura', derecha: true },
          { titulo: 'Comprar', derecha: true },
          { titulo: 'Monto', derecha: true },
        ],
        criticos.slice(0, MAX_CRITICOS).map((i) => {
          const p = prioPorId.get(i.id);
          return [
            {
              stack: [
                { text: `${i.nombre} (${i.presentacion})`, style: 'td' },
                ...(p ? [{ text: p.sugerencia || p.motivo, fontSize: 7, color: COLOR.suave }] : []),
              ],
            },
            i.marca ?? '—',
            i.abc,
            String(i.stock),
            numero(i.demandaSemanal, 1),
            i.coberturaSemanas === null ? '—' : `${numero(i.coberturaSemanas, 1)} sem.`,
            { text: String(i.cantidadSugerida), style: 'td', bold: true, alignment: 'right' },
            pesos(i.cantidadSugerida * i.precio),
          ];
        }),
      ),

      { text: 'Cómo se calcula', style: 'seccion' },
      {
        ul: [
          `Pronóstico por artículo con las ventas entregadas de los últimos 24 meses, ajustado por estacionalidad de cada especie.`,
          `Entrega del proveedor: ${r.parametros.leadSemanas} semanas · cada compra cubre ${r.parametros.cicloSemanas} semanas · nivel de servicio ${r.parametros.nivelServicio * 100} % (stock de seguridad).`,
          `Crítico: el stock no alcanza para la demanda hasta que llegue la compra. Urgente: está por debajo del punto de reposición.`,
          `Montos a precio de lista sin IVA (el sistema no registra el costo de compra al proveedor): sirven como orden de magnitud.`,
          a.origen === 'ia'
            ? `El análisis lo redactó un modelo de IA (${a.modelo}) a partir de estos cálculos: no modifica ninguna cifra.`
            : 'El análisis se armó con reglas a partir de estos cálculos (la IA no estaba disponible).',
        ],
        style: 'parrafo',
      },
    ];

    return generarPdf(contenido, { pie: 'LogiPet · Informe de reabastecimiento' });
  }
}
