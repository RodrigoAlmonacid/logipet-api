// Seed de proyecciones: rol gerencia, usuario gerente, datos de flota y HISTORIAL SIMULADO de uso.
//
// Uso (desde logipet-api):   npx ts-node prisma/seed-proyeccion.ts
// Es idempotente: se puede correr varias veces; borra y regenera solo los envíos marcados 'SIMULADO-PROY'.
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PERMISOS as P } from '../src/utils/permisos.constants';
import { generarHistorial } from './historial-simulado';
import { seedUsuariosDemo } from './demo-usuarios';

const prisma = new PrismaClient();
const MARCA_SIMULADO = 'SIMULADO-PROY';

// Datos de ejemplo por camión (editables por gerencia desde la pantalla). Fechas de último service escalonadas
// para que el calendario de la demo muestre services en distintos momentos del semestre.
const FLOTA: Record<number, { rendimientoKmL: number; intervaloServiceKm: number; diasDesdeService: number }> = {
  101: { rendimientoKmL: 10, intervaloServiceKm: 10000, diasDesdeService: 120 }, // Sprinter
  102: { rendimientoKmL: 8.5, intervaloServiceKm: 10000, diasDesdeService: 60 }, // Daily
  103: { rendimientoKmL: 9, intervaloServiceKm: 10000, diasDesdeService: 20 }, // Transit
};

async function rolYUsuario() {
  const permisos = [
    P.PROYECCION_VIEW, 
    P.PROYECCION_GENERATE, 
    P.PROYECCION_CONFIG, 
    P.PEDIDO_VIEW_ALL, 
    P.STOCK_VIEW, 
    P.PLANRUTA_VIEW, 
    P.CAMION_VIEW,
    P.STOCK_ANALYZE,
  ];
  for (const codigo of permisos) await prisma.permiso.upsert({ where: { codigo }, update: {}, create: { codigo } });
  const refs = permisos.map((codigo) => ({ codigo }));
  // el superadmin recibe los permisos nuevos (connect es idempotente)
  await prisma.rol.update({ where: { nombre: 'superadmin' }, data: { permisos: { connect: [P.PROYECCION_VIEW, P.PROYECCION_GENERATE, P.PROYECCION_CONFIG].map((codigo) => ({ codigo })) } } });
  const rol = await prisma.rol.upsert({
    where: { nombre: 'gerencia' },
    update: { descripcion: 'Ve métricas, costos y proyecciones de la operación (solo lectura)', permisos: { set: refs } },
    create: { nombre: 'gerencia', descripcion: 'Ve métricas, costos y proyecciones de la operación (solo lectura)', permisos: { connect: refs } },
  });
  await seedUsuariosDemo(prisma, [rol.nombre]);
  console.log('Rol gerencia y usuario gerencia@logipet.com listos');
}

async function parametros() {
  // Precio de ejemplo: gerencia lo actualiza desde la pantalla.
  const defecto = { precio_litro: 1300, horas_jornada: 8, dias_habiles: 5, umbral_capacidad: 0.85 };
  for (const [clave, valor] of Object.entries(defecto)) {
    await prisma.parametroProyeccion.upsert({ where: { clave }, update: {}, create: { clave, valor } });
  }
}

async function historial() {
  const deposito = await prisma.deposito.findFirst({ where: { activo: true }, orderBy: { id: 'asc' } });
  if (!deposito) throw new Error('No hay depósito activo: corré primero el seed principal.');
  const camiones = await prisma.camion.findMany({ where: { deletedAt: null }, orderBy: { interno: 'asc' } });
  if (camiones.length === 0) throw new Error('No hay camiones: corré primero el seed principal.');

  for (const c of camiones) {
    const f = FLOTA[c.interno];
    if (!f) continue;
    await prisma.camion.update({
      where: { id: c.id },
      data: { rendimientoKmL: f.rendimientoKmL, intervaloServiceKm: f.intervaloServiceKm, ultimoServiceAt: new Date(Date.now() - f.diasDesdeService * 864e5) },
    });
  }

  // Limpieza de una corrida anterior
  const viejos = await prisma.envio.findMany({ where: { hojaRuta: MARCA_SIMULADO }, select: { planRutaId: true } });
  await prisma.envio.deleteMany({ where: { hojaRuta: MARCA_SIMULADO } });
  const planesViejos = [...new Set(viejos.map((e) => e.planRutaId).filter((x): x is number => x !== null))];
  if (planesViejos.length) await prisma.planRuta.deleteMany({ where: { id: { in: planesViejos }, envios: { none: {} } } });

  // Igual que la app: el día del plan es la medianoche LOCAL (Argentina, UTC-3), no la de UTC.
  const diaAr = (f: Date) => new Date(f.getTime() - 3 * 3600e3).toISOString().slice(0, 10);
  const medianocheAr = (d: string) => new Date(`${d}T00:00:00.000-03:00`);

  // Generación: historial hasta ayer (hoy lo ocupa la hoja de ruta real de seed-demo)
  const registros = generarHistorial(medianocheAr(diaAr(new Date())), camiones.length);
  const dias = [...new Set(registros.map((r) => diaAr(r.fecha)))];
  console.log(`Generando ${registros.length} envíos simulados en ${dias.length} días...`);

  await prisma.planRuta.createMany({
    data: dias.map((d) => ({
      fecha: medianocheAr(d),
      depositoId: deposito.id,
      horaLimite: new Date(`${d}T21:00:00.000Z`), // 18:00 hora Argentina
      estado: 'FINALIZADO',
    })),
  });
  const desde = medianocheAr(dias[0]);
  const planes = await prisma.planRuta.findMany({ where: { fecha: { gte: desde }, estado: 'FINALIZADO', depositoId: deposito.id }, select: { id: true, fecha: true } });
  const planPorDia = new Map(planes.map((p) => [diaAr(p.fecha), p.id]));

  await prisma.envio.createMany({
    data: registros.map((r) => ({
      fechaEntrega: r.fecha,
      camionId: camiones[r.camionIdx].id,
      planRutaId: planPorDia.get(diaAr(r.fecha))!,
      distanciaMetros: r.metros,
      duracionSegundos: r.segundos,
      optimizadoAt: r.fecha,
      hojaRuta: MARCA_SIMULADO,
    })),
  });
  console.log('Historial simulado cargado (marcado con hojaRuta = "SIMULADO-PROY").');
}

async function main() {
  await rolYUsuario();
  await parametros();
  await historial();
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
