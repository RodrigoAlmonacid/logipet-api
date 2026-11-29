// Compra sugerida agrupada por marca (una orden por proveedor) y ajustada a un presupuesto.
// Función PURA: recibe los artículos ya pronosticados y ordenados por prioridad, devuelve el plan.
// Regla de presupuesto (simple y explicable): se recorren las líneas en orden de prioridad
// (críticos primero, después clase A, después menor cobertura) y se incluye cada una que todavía
// entre en el presupuesto. Las que no entran quedan "postergadas" para la próxima compra.
// Los montos se valorizan al precio de lista neto (sin IVA) del catálogo: el sistema no guarda
// el costo de compra al proveedor, así que es una referencia del orden de magnitud.
import { Urgencia } from './estadistica';

export interface ArticuloParaCompra {
  id: number;
  nombre: string;
  presentacion: string;
  marca: string | null;
  urgencia: Urgencia;
  abc: 'A' | 'B' | 'C';
  coberturaSemanas: number | null;
  cantidadSugerida: number;
  precio: number;
}

export interface LineaCompra {
  id: number;
  nombre: string;
  marca: string;
  urgencia: Urgencia;
  abc: 'A' | 'B' | 'C';
  cantidad: number;
  monto: number;
  /** false = no entra en el presupuesto: se posterga. */
  entra: boolean;
}

export interface OrdenMarca {
  marca: string;
  articulos: number;
  unidades: number;
  monto: number;
  criticos: number;
  /** Monto de esta marca que entra en el presupuesto (igual a `monto` si no hay tope). */
  montoEnPresupuesto: number;
  articulosPostergados: number;
}

export interface PlanCompra {
  presupuesto: number | null;
  total: number;
  totalCriticos: number;
  enPresupuesto: number;
  postergado: number;
  /** Críticos que no entran en el presupuesto: es la alerta principal para el gerente. */
  criticosPostergados: number;
  marcas: OrdenMarca[];
  lineas: LineaCompra[];
}

const SIN_MARCA = 'Sin marca';
const REQUIEREN_COMPRA: Urgencia[] = ['critico', 'urgente'];
const redondear = (n: number) => Math.round(n * 100) / 100;

/** `articulos` tiene que venir ordenado por prioridad (como lo devuelve ReabastecimientoService). */
export function armarCompra(articulos: ArticuloParaCompra[], presupuesto: number | null = null): PlanCompra {
  let acumulado = 0;
  const lineas: LineaCompra[] = articulos
    .filter((a) => REQUIEREN_COMPRA.includes(a.urgencia) && a.cantidadSugerida > 0)
    .map((a) => {
      const monto = redondear(a.cantidadSugerida * a.precio);
      const entra = presupuesto === null || acumulado + monto <= presupuesto;
      if (entra) acumulado += monto;
      return {
        id: a.id,
        nombre: `${a.nombre} (${a.presentacion})`,
        marca: a.marca ?? SIN_MARCA,
        urgencia: a.urgencia,
        abc: a.abc,
        cantidad: a.cantidadSugerida,
        monto,
        entra,
      };
    });

  const porMarca = new Map<string, OrdenMarca>();
  for (const l of lineas) {
    const o = porMarca.get(l.marca) ?? {
      marca: l.marca, articulos: 0, unidades: 0, monto: 0, criticos: 0, montoEnPresupuesto: 0, articulosPostergados: 0,
    };
    o.articulos++;
    o.unidades += l.cantidad;
    o.monto = redondear(o.monto + l.monto);
    if (l.urgencia === 'critico') o.criticos++;
    if (l.entra) o.montoEnPresupuesto = redondear(o.montoEnPresupuesto + l.monto);
    else o.articulosPostergados++;
    porMarca.set(l.marca, o);
  }

  const suma = (xs: LineaCompra[]) => redondear(xs.reduce((acc, l) => acc + l.monto, 0));
  const total = suma(lineas);
  const enPresupuesto = suma(lineas.filter((l) => l.entra));

  return {
    presupuesto,
    total,
    totalCriticos: suma(lineas.filter((l) => l.urgencia === 'critico')),
    enPresupuesto,
    postergado: redondear(total - enPresupuesto),
    criticosPostergados: lineas.filter((l) => l.urgencia === 'critico' && !l.entra).length,
    // la marca con más críticos primero; a igualdad, la de mayor monto
    marcas: [...porMarca.values()].sort((a, b) => b.criticos - a.criticos || b.monto - a.monto),
    lineas,
  };
}
