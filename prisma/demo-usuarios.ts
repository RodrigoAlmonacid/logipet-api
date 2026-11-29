// Usuarios de demo: uno por rol, todos con la misma contraseña.
// Cada uno se hashea por separado, así que en la base los hashes quedan distintos (bcrypt usa una sal aleatoria).
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

export const DEMO_PASS = 'Logipet2026';
const SALT = 10;

export interface UsuarioDemo {
  email: string;
  nombre: string;
  apellido: string;
  legajo: string;
  cuil: string;
  rol: string;
}

export const USUARIOS_DEMO: UsuarioDemo[] = [
  { email: 'vendedor@logipet.com', nombre: 'Martina', apellido: 'Sosa', legajo: 'LP-1001', cuil: '27-30111222-4', rol: 'vendedor' },
  { email: 'administracion@logipet.com', nombre: 'Carolina', apellido: 'Ibáñez', legajo: 'LP-1002', cuil: '27-29333444-1', rol: 'administracion' },
  { email: 'deposito@logipet.com', nombre: 'Julián', apellido: 'Paredes', legajo: 'LP-1003', cuil: '20-33555666-7', rol: 'deposito' },
  { email: 'ruteo@logipet.com', nombre: 'Sebastián', apellido: 'Quiroga', legajo: 'LP-1004', cuil: '20-31777888-3', rol: 'ruteo' },
  { email: 'chofer@logipet.com', nombre: 'Diego', apellido: 'Villalba', legajo: 'LP-1005', cuil: '20-28999000-5', rol: 'chofer' },
  { email: 'ayudante@logipet.com', nombre: 'Tomás', apellido: 'Benítez', legajo: 'LP-1006', cuil: '20-40123456-8', rol: 'ayudante' },
  { email: 'stock@logipet.com', nombre: 'Valeria', apellido: 'Correa', legajo: 'LP-1007', cuil: '27-32654987-2', rol: 'controlStock' },
  { email: 'gerencia@logipet.com', nombre: 'Gabriel', apellido: 'Montero', legajo: 'LP-1008', cuil: '20-25147258-6', rol: 'gerencia' },
];

/**
 * Crea o actualiza los usuarios de demo de los roles indicados (el rol ya tiene que existir).
 * En el update también resetea la contraseña y el rol, para que la demo siempre arranque igual.
 */
export async function seedUsuariosDemo(prisma: PrismaClient, roles: string[]) {
  for (const u of USUARIOS_DEMO.filter((x) => roles.includes(x.rol))) {
    const { rol: nombreRol, ...datos } = u;
    const rol = await prisma.rol.findUniqueOrThrow({ where: { nombre: nombreRol } });
    const pass = await bcrypt.hash(DEMO_PASS, SALT);
    await prisma.empleado.upsert({
      where: { email: datos.email },
      update: { ...datos, pass, activo: true, deletedAt: null, roles: { set: [{ id: rol.id }] } },
      create: { ...datos, pass, activo: true, roles: { connect: [{ id: rol.id }] } },
    });
  }
}
