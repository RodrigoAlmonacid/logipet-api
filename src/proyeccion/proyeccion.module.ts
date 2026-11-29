import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProyeccionController } from './proyeccion.controller';
import { ProyeccionIaService } from './proyeccion-ia.service';
import { ProyeccionService } from './proyeccion.service';
import { ProyeccionReporteService } from './proyeccion-reporte.service';

@Module({
  controllers: [ProyeccionController],
  providers: [ProyeccionService, ProyeccionIaService, ProyeccionReporteService, PrismaService],
})
export class ProyeccionModule {}
