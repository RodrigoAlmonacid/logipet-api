import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AnalisisIaService } from './analisis-ia.service';
import { ReabastecimientoController } from './reabastecimiento.controller';
import { ReabastecimientoService } from './reabastecimiento.service';
import { ReabastecimientoReporteService } from './reabastecimiento-reporte.service';

@Module({
  controllers: [ReabastecimientoController],
  providers: [ReabastecimientoService, AnalisisIaService, ReabastecimientoReporteService, PrismaService],
  exports: [ReabastecimientoService], // el dashboard usa el mismo cálculo de stock crítico
})
export class ReabastecimientoModule {}
