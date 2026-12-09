import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { demoraCache } from '../IA/cliente-ia';
import { ProyeccionIaService } from './proyeccion-ia.service';
import {
  CamionDatos, EntradaProyeccion, ParametrosCosto, calcularBase, evaluar, HORIZONTE_MAX, HORIZONTE_MIN,
} from './proyeccion-flota';
import { ESCENARIO_BASE, Escenario } from './modelo';

// Claves de la tabla ParametroProyeccion y sus valores por defecto.
export const PARAMETROS_DEFECTO = {
  precio_litro: 1300, // $ por litro de gasoil; gerencia lo actualiza
  horas_jornada: 8,
  dias_habiles: 5,
  umbral_capacidad: 0.85,
} as const;
export type ClaveParametro = keyof typeof PARAMETROS_DEFECTO;

const CACHE_MS = 6 * 60 * 60 * 1000; // 6 h, igual que reabastecimiento

@Injectable()
export class ProyeccionService {
  // El análisis de IA cuesta plata: se guarda 10 minutos por combinación de parámetros.
  private cache = new Map<string, { hasta: number; valor: unknown }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ia: ProyeccionIaService,
  ) {}

  async parametros(): Promise<Record<ClaveParametro, number>> {
    const filas = await this.prisma.parametroProyeccion.findMany();
    const out: Record<string, number> = { ...PARAMETROS_DEFECTO };
    for (const f of filas) if (f.clave in out) out[f.clave] = f.valor;
    return out as Record<ClaveParametro, number>;
  }

  async guardarParametros(datos: Partial<Record<ClaveParametro, number>>) {
    const reglas: Record<ClaveParametro, [number, number]> = {
      precio_litro: [1, 1_000_000],
      horas_jornada: [1, 24],
      dias_habiles: [1, 7],
      umbral_capacidad: [0.3, 1],
    };
    for (const [k, v] of Object.entries(datos)) {
      if (!(k in reglas)) throw new BadRequestException(`Parámetro desconocido: ${k}`);
      const [min, max] = reglas[k as ClaveParametro];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
        throw new BadRequestException(`${k} debe estar entre ${min} y ${max}`);
      }
    }
    await this.prisma.$transaction(
      Object.entries(datos).map(([clave, valor]) =>
        this.prisma.parametroProyeccion.upsert({ where: { clave }, update: { valor: valor as number }, create: { clave, valor: valor as number } }),
      ),
    );
    this.cache.clear();
    return this.parametros();
  }

  async actualizarCamion(id: number, d: { rendimientoKmL?: number; intervaloServiceKm?: number; ultimoServiceAt?: string | null; kmPreviosService?: number }) {
    const camion = await this.prisma.camion.findFirst({ where: { id, deletedAt: null } });
    if (!camion) throw new NotFoundException('Camión inexistente');
    const data: Record<string, unknown> = {};
    if (d.rendimientoKmL !== undefined) data.rendimientoKmL = d.rendimientoKmL;
    if (d.intervaloServiceKm !== undefined) data.intervaloServiceKm = d.intervaloServiceKm;
    if (d.kmPreviosService !== undefined) data.kmPreviosService = d.kmPreviosService;
    if (d.ultimoServiceAt !== undefined) data.ultimoServiceAt = d.ultimoServiceAt === null ? null : new Date(d.ultimoServiceAt);
    this.cache.clear();
    return this.prisma.camion.update({
      where: { id },
      data,
      select: { id: true, interno: true, rendimientoKmL: true, intervaloServiceKm: true, ultimoServiceAt: true, kmPreviosService: true },
    });
  }

  async camiones() {
    return this.prisma.camion.findMany({
      where: { deletedAt: null },
      orderBy: { interno: 'asc' },
      select: { id: true, interno: true, marca: true, modelo: true, rendimientoKmL: true, intervaloServiceKm: true, ultimoServiceAt: true, kmPreviosService: true },
    });
  }

  /** Arma los datos que consume el cálculo. NO trae `rutaOptima` (es un JSON pesado y acá no hace falta). */
  async cargarEntrada(ahora: Date): Promise<EntradaProyeccion> {
    const [camiones, envios, p] = await Promise.all([
      this.prisma.camion.findMany({ where: { deletedAt: null }, orderBy: { interno: 'asc' } }),
      this.prisma.envio.findMany({
        where: {
          fechaEntrega: { lte: ahora },
          distanciaMetros: { not: null },
          // solo planes que se despacharon o cerraron: un plan descartado o sin ejecutar no es uso real
          planRuta: { estado: { in: ['DESPACHADO', 'FINALIZADO'] } },
        },
        select: { fechaEntrega: true, camionId: true, distanciaMetros: true, duracionSegundos: true },
      }),
      this.parametros(),
    ]);
    const parametros: ParametrosCosto = {
      precioLitro: p.precio_litro,
      horasJornada: p.horas_jornada,
      diasHabiles: p.dias_habiles,
      umbralCapacidad: p.umbral_capacidad,
    };
    const datosCamiones: CamionDatos[] = camiones.map((c) => ({
      id: c.id,
      interno: c.interno,
      marca: c.marca,
      modelo: c.modelo,
      rendimientoKmL: c.rendimientoKmL,
      intervaloServiceKm: c.intervaloServiceKm,
      ultimoServiceAt: c.ultimoServiceAt,
      kmPreviosService: c.kmPreviosService,
    }));
    return {
      camiones: datosCamiones,
      registros: envios.map((e) => ({ fecha: e.fechaEntrega, camionId: e.camionId, metros: e.distanciaMetros ?? 0, segundos: e.duracionSegundos ?? 0 })),
      parametros,
      ahora,
    };
  }

  // ---------- casos de uso ----------

  private async base(horizonte: number, ahora: Date) {
    if (!Number.isInteger(horizonte) || horizonte < HORIZONTE_MIN || horizonte > HORIZONTE_MAX) {
      throw new BadRequestException(`horizonte debe ser un entero entre ${HORIZONTE_MIN} y ${HORIZONTE_MAX} semanas`);
    }
    const entrada = await this.cargarEntrada(ahora);
    if (entrada.camiones.length === 0) throw new UnprocessableEntityException('No hay camiones activos.');
    try {
      return calcularBase(entrada, horizonte);
    } catch (e) {
      throw new UnprocessableEntityException((e as Error).message);
    }
  }

  /** Cálculo puro (sin IA). Es barato: se puede llamar cada vez que gerencia mueve un parámetro. */
  async proyectar(horizonte: number, escenario: Escenario = ESCENARIO_BASE, ahora = new Date()) {
    const base = await this.base(horizonte, ahora);
    let ev;
    try {
      ev = evaluar(base, escenario);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    return {
      generadoAt: ahora.toISOString(),
      ...ev,
      modelo: {
        elegido: base.km.elegido,
        motivo: base.km.motivo,
        backtests: base.km.backtests.map((b) => ({ modelo: b.modelo, errorPct: Math.round(b.wape * 1000) / 10, sesgoPct: Math.round(b.sesgo * 1000) / 10, semanas: b.semanasEvaluadas, puntos: b.puntos })),
      },
      advertencias: base.advertencias,
      parametros: base.entrada.parametros,
    };
  }

  /** Cálculo + análisis de IA. El escenario del usuario es la base del análisis; la IA agrega los suyos. */
  /**
   * @param forzar true = ignora el caché y vuelve a llamar a la IA ("Volver a generar").
   * Solo se cachea lo que realmente generó la IA: si cayó al análisis por reglas (error, cuota, respuesta inválida)
   * NO se guarda, así el siguiente intento vuelve a probar con la IA en vez de repetir el fallo durante 6 horas.
   */
  async analizar(horizonte: number, escenario: Escenario = ESCENARIO_BASE, ahora = new Date(), forzar = false) {
    const clave = JSON.stringify([horizonte, escenario, ahora.toISOString().slice(0, 10)]); // por día (antes por hora)
    const previo = this.cache.get(clave);
    if (!forzar && previo && previo.hasta > Date.now()) {
      await demoraCache();
      return previo.valor;
    }

    const base = await this.base(horizonte, ahora);
    let ev;
    try {
      ev = evaluar(base, escenario);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const analisis = await this.ia.analizar(base, ev);
    const valor = { generadoAt: ahora.toISOString(), analisis };
    if (analisis.origen === 'ia') this.cache.set(clave, { hasta: Date.now() + CACHE_MS, valor });
    else this.cache.delete(clave); // un respaldo previo o un resultado viejo no debe quedar
    return valor;
  }
}
