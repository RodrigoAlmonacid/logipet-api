// Seed de DEMO: deja pedidos en cada bandeja de trabajo y una hoja de ruta despachada,
// para poder mostrar el circuito completo cambiando de usuario:
//   vendedor → administración → depósito → ruteo → chofer
//
// Uso (desde logipet-api, después de seed.ts y seed-proyeccion.ts):
//   npx ts-node prisma/seed-demo.ts
//   DEMO_FECHA=2026-12-09 npx ts-node prisma/seed-demo.ts   (fecha de la hoja de ruta; por defecto, hoy)
//
// No escribe estados a mano: usa PedidoService y PlanRutaService, así que pasa por las mismas
// reglas que la app (transiciones, stock, optimizador con OSRM, despacho).
// Necesita OSRM levantado. Pensado para correr sobre una base recién seedeada (no es idempotente).
import 'dotenv/config';
// La hoja de ruta de la demo es del mismo día: se apaga la validación de corte y de fechas solo en este proceso.
process.env.RUTEO_VALIDAR_CORTE = 'false';

import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { PlanRutaModule } from '../src/plan-ruta/plan-ruta.module';
import { PlanRutaService } from '../src/plan-ruta/plan-ruta.service';
import { PedidoService } from '../src/pedido/pedido.service';
import { USUARIOS_DEMO } from './demo-usuarios';

const prisma = new PrismaClient();

// Cuántos pedidos quedan en cada etapa
const CANTIDAD = { enRuta: 6, preparado: 5, pendientePreparacion: 4, pendiente: 4, borrador: 2, rechazado: 1 };

// Solo comercios de Neuquén capital (el mapa de OSRM y la demo se centran ahí)
const ZONA = { latMin: -38.99, latMax: -38.90, lngMin: -68.16, lngMax: -67.99 };

async function usuario(rol: string) {
  const email = USUARIOS_DEMO.find((u) => u.rol === rol)!.email;
  return prisma.empleado.findUniqueOrThrow({ where: { email } });
}

async function main() {
  const fecha = process.env.DEMO_FECHA ?? new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const inicioDia = new Date(`${fecha}T00:00:00.000-03:00`);

  const yaHay = await prisma.planRuta.count({ where: { fecha: inicioDia, estado: 'DESPACHADO' } });
  if (yaHay > 0) {
    console.log(`Ya hay una hoja de ruta despachada para ${fecha}: se omite el seed de demo.`);
    return;
  }

  const app = await NestFactory.createApplicationContext(PlanRutaModule, { logger: ['error', 'warn'] });
  const pedidos = app.get(PedidoService, { strict: false });
  const planes = app.get(PlanRutaService);

  const [vendedor, admin, deposito, ruteo, chofer, ayudante] = await Promise.all(
    ['vendedor', 'administracion', 'deposito', 'ruteo', 'chofer', 'ayudante'].map(usuario),
  );

  const comercios = await prisma.comercio.findMany({
    where: {
      activo: true,
      cliente: { activo: true },
      latitud: { gte: ZONA.latMin, lte: ZONA.latMax },
      longitud: { gte: ZONA.lngMin, lte: ZONA.lngMax },
    },
    orderBy: { id: 'asc' },
  });
  const articulos = await prisma.articulo.findMany({
    where: { deletedAt: null, stock: { gte: 15 }, pesoGramos: { not: null } },
    orderBy: { stock: 'desc' },
    take: 40,
  });
  const total = Object.values(CANTIDAD).reduce((a, b) => a + b, 0);
  if (comercios.length < CANTIDAD.enRuta || articulos.length < 10) {
    throw new Error('Faltan comercios o artículos con stock: corré primero seed.ts.');
  }

  // Generador determinista (misma demo en cada corrida)
  let s = 2026;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const entre = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));

  let iComercio = 0;
  const nuevoPedido = async () => {
    const comercio = comercios[iComercio++ % comercios.length];
    const items = [...articulos]
      .sort(() => rnd() - 0.5)
      .slice(0, entre(2, 4))
      .map((a) => ({ articuloId: a.id, cantidad: entre(1, 4), descuentoPorcentaje: [0, 0, 5, 10][entre(0, 3)] }));
    const { pedido } = await pedidos.create({ clienteId: comercio.clienteId, comercioId: comercio.id, items }, vendedor.id);
    return pedido.id as number;
  };

  const confirmado = async () => { const id = await nuevoPedido(); await pedidos.confirmar(id, vendedor.id); return id; };
  const aprobado = async () => { const id = await confirmado(); await pedidos.aprobar(id, admin.id); return id; };
  const preparado = async () => {
    const id = await aprobado();
    await pedidos.tomar(id, deposito.id);
    const lineas = await prisma.detallePedido.findMany({ where: { pedidoId: id }, include: { articulo: true } });
    for (const l of lineas) {
      await pedidos.verificarLinea(id, l.articuloId, { codigo: l.articulo.codigo, cantidad: l.cantidad }, deposito.id);
    }
    await pedidos.preparado(id, deposito.id);
    return id;
  };
  const repetir = async (n: number, paso: () => Promise<number>) => { for (let i = 0; i < n; i++) await paso(); };

  // 1. Hoja de ruta del día, despachada al chofer y ayudante de demo (antes que el resto, para que
  //    el optimizador tome solo estos pedidos).
  console.log(`Armando la hoja de ruta del ${fecha}...`);
  await repetir(CANTIDAD.enRuta, preparado);
  const camion = await prisma.camion.findFirstOrThrow({ where: { deletedAt: null, disponible: true }, orderBy: { interno: 'asc' } });
  const plan = await planes.create({
    fecha: inicioDia.toISOString(),
    horaLimite: new Date(`${fecha}T18:00:00.000-03:00`).toISOString(),
    camionIds: [camion.id],
  });
  const resultado = await planes.optimize(plan.id);
  const optimizado = await planes.findOne(plan.id);
  await planes.despachar(
    plan.id,
    { asignaciones: optimizado.envios.map((e, i) => ({ envioId: e.id, empleadoIds: i === 0 ? [chofer.id, ayudante.id] : [] })) },
    ruteo.id,
  );
  // Las dos primeras paradas ya se entregaron: así "Mi ruta" muestra el avance.
  const paradas = optimizado.envios[0].pedidos.sort((a, b) => (a.ordenRuta ?? 0) - (b.ordenRuta ?? 0));
  for (const p of paradas.slice(0, 2)) await pedidos.entregar(p.id, chofer.id);
  console.log(`  Plan #${plan.id}: ${resultado.pedidosAsignados} pedidos en ${resultado.enviosCreados} camión(es), 2 ya entregados`);

  // 2. Bandejas de cada rol
  await repetir(CANTIDAD.preparado, preparado); // ruteo: cola para la próxima hoja
  await repetir(CANTIDAD.pendientePreparacion, aprobado); // depósito
  await repetir(CANTIDAD.pendiente, confirmado); // administración: por aprobar
  await repetir(CANTIDAD.borrador, nuevoPedido); // vendedor: borradores
  for (let i = 0; i < CANTIDAD.rechazado; i++) {
    const id = await confirmado();
    await pedidos.rechazar(id, 'El cliente tiene saldo pendiente: confirmar forma de pago antes de reenviar.', admin.id);
  }

  console.log(`Demo lista: ${total} pedidos nuevos repartidos en todas las bandejas.`);
  await app.close();
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
