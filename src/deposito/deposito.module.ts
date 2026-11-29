import { Module } from '@nestjs/common';
import { DepositoController } from './deposito.controller';
import { DepositoService } from './deposito.service';
import { PrismaService } from '../prisma/prisma.service';

@Module({
  controllers: [DepositoController],
  providers: [DepositoService, PrismaService],
  exports: [DepositoService],
})
export class DepositoModule {}
