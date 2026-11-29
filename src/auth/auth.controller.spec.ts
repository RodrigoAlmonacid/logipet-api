import { jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController', () => {
  let controller: AuthController;
  const authService = {
    login: jest.fn(async () => ({ access_token: 't', user: {} })),
    forgotPassword: jest.fn(async () => ({ message: 'ok' })),
    resetPassword: jest.fn(async () => ({ message: 'ok' })),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();
    controller = module.get(AuthController);
  });

  it('delega el login en AuthService con lo que recibe', async () => {
    const dto = { email: 'vendedor@logipet.com', pass: 'Logipet2026' };
    await expect(controller.login(dto)).resolves.toEqual({ access_token: 't', user: {} });
    expect(authService.login).toHaveBeenCalledWith(dto);
  });
});
