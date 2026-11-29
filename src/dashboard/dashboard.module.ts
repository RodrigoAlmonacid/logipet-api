import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { VentasSemanalesService } from './ventas-semanales.service';
import { ReabastecimientoModule } from '../reabastecimiento/reabastecimiento.module';

@Module({
  imports: [ReabastecimientoModule],
  controllers: [DashboardController],
  providers: [DashboardService, VentasSemanalesService, PrismaService],
})
export class DashboardModule {}
