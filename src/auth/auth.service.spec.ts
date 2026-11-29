import { jest } from '@jest/globals';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

describe('AuthService', () => {
  let service: AuthService;
  let prisma: any;
  let jwt: { signAsync: jest.Mock<any> };
  let mail: { send: jest.Mock<any> };

  const empleado = async (extra: Record<string, unknown> = {}) => ({
    id: 7,
    nombre: 'Martina',
    apellido: 'Sosa',
    email: 'vendedor@logipet.com',
    activo: true,
    pass: await bcrypt.hash('Logipet2026', 4),
    roles: [
      { nombre: 'vendedor', permisos: [{ codigo: 'pedido:view' }, { codigo: 'pedido:create' }] },
      { nombre: 'deposito', permisos: [{ codigo: 'pedido:view' }] },
    ],
    ...extra,
  });

  beforeEach(async () => {
    prisma = {
      empleado: { findUnique: jest.fn(), update: jest.fn() },
      passReset: { create: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn() },
      $transaction: jest.fn(async () => []),
    };
    jwt = { signAsync: jest.fn(async () => 'token-firmado') };
    mail = { send: jest.fn(async () => true) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwt },
        { provide: MailService, useValue: mail },
      ],
    }).compile();
    service = module.get(AuthService);
  });

  describe('login()', () => {
    it('rechaza un email que no existe con un mensaje genérico', async () => {
      prisma.empleado.findUnique.mockResolvedValue(null);
      await expect(service.login({ email: 'nadie@logipet.com', pass: 'x' })).rejects.toThrow(
        new UnauthorizedException('Credenciales inválidas'),
      );
    });

    it('rechaza a un empleado inactivo aunque la contraseña sea correcta', async () => {
      prisma.empleado.findUnique.mockResolvedValue(await empleado({ activo: false }));
      await expect(service.login({ email: 'vendedor@logipet.com', pass: 'Logipet2026' })).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rechaza una contraseña incorrecta con el mismo mensaje que un email inexistente', async () => {
      prisma.empleado.findUnique.mockResolvedValue(await empleado());
      await expect(service.login({ email: 'vendedor@logipet.com', pass: 'otra' })).rejects.toThrow(
        new UnauthorizedException('Credenciales inválidas'),
      );
      expect(jwt.signAsync).not.toHaveBeenCalled();
    });

    it('devuelve el token y los permisos de todos sus roles, sin repetir y sin la contraseña', async () => {
      prisma.empleado.findUnique.mockResolvedValue(await empleado());
      const r = await service.login({ email: 'vendedor@logipet.com', pass: 'Logipet2026' });

      expect(r.access_token).toBe('token-firmado');
      expect(r.user.permisos).toEqual(['pedido:view', 'pedido:create']);
      expect(r.user.roles).toEqual(['vendedor', 'deposito']);
      expect(r.user).not.toHaveProperty('pass');
      expect(jwt.signAsync).toHaveBeenCalledWith(expect.objectContaining({ sub: 7, permisos: ['pedido:view', 'pedido:create'] }));
    });
  });

  describe('forgotPassword()', () => {
    it('responde lo mismo si el email no existe, sin mandar mail (no revela qué cuentas hay)', async () => {
      prisma.empleado.findUnique.mockResolvedValue(null);
      const desconocido = await service.forgotPassword({ email: 'nadie@logipet.com' });

      prisma.empleado.findUnique.mockResolvedValue(await empleado());
      const conocido = await service.forgotPassword({ email: 'vendedor@logipet.com' });

      expect(desconocido).toEqual(conocido);
      expect(mail.send).toHaveBeenCalledTimes(1);
    });

    it('guarda solo el hash del token, vence en 15 minutos y manda el token original por mail', async () => {
      prisma.empleado.findUnique.mockResolvedValue(await empleado());
      const antes = Date.now();
      await service.forgotPassword({ email: 'vendedor@logipet.com' });

      const { data } = prisma.passReset.create.mock.calls[0][0];
      const html = mail.send.mock.calls[0][2] as string;
      const token = html.match(/token=([0-9a-f]{64})/)![1];

      expect(data.tokenHash).toBe(sha256(token));
      expect(data.tokenHash).not.toBe(token);
      expect(data.fechaExpira.getTime() - antes).toBeGreaterThanOrEqual(15 * 60 * 1000 - 1000);
      expect(data.fechaExpira.getTime() - antes).toBeLessThanOrEqual(15 * 60 * 1000 + 1000);
    });
  });

  describe('resetPassword()', () => {
    const vigente = { empleadoId: 7, usado: false, fechaExpira: new Date(Date.now() + 60_000) };

    it.each([
      ['inexistente', null],
      ['ya usado', { ...vigente, usado: true }],
      ['vencido', { ...vigente, fechaExpira: new Date(Date.now() - 1000) }],
    ])('rechaza un token %s', async (_caso, registro) => {
      prisma.passReset.findUnique.mockResolvedValue(registro);
      await expect(service.resetPassword({ token: 'abc', newPassword: 'nueva123' })).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('con un token válido guarda la contraseña hasheada e invalida los demás links del empleado', async () => {
      prisma.passReset.findUnique.mockResolvedValue(vigente);
      await service.resetPassword({ token: 'abc', newPassword: 'nueva123' });

      expect(prisma.passReset.findUnique).toHaveBeenCalledWith({ where: { tokenHash: sha256('abc') } });
      const nuevaPass = prisma.empleado.update.mock.calls[0][0].data.pass;
      expect(nuevaPass).not.toBe('nueva123');
      expect(await bcrypt.compare('nueva123', nuevaPass)).toBe(true);
      expect(prisma.passReset.updateMany).toHaveBeenCalledWith({ where: { empleadoId: 7, usado: false }, data: { usado: true } });
    });
  });
});
