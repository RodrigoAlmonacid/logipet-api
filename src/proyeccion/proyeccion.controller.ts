import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { ProyeccionReporteService } from './proyeccion-reporte.service';
import { AuthGuard } from '@nestjs/passport';
import { RequirePermissions } from '../auth/decorators/require-permissions.docorator';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { PERMISOS } from '../utils/permisos.constants';
import { ActualizarCamionProyeccionDto, AnalizarDto, GuardarParametrosDto, ProyeccionQueryDto } from './dto/proyeccion.dto';
import { ProyeccionService } from './proyeccion.service';

// Rol gerencia: ve costos y proyecciones. El análisis de IA tiene su propio permiso porque cuesta dinero por llamada.
@Controller('proyecciones')
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
export class ProyeccionController {
  constructor(
    private readonly service: ProyeccionService,
    private readonly reporteService: ProyeccionReporteService,
  ) {}

  @Get()
  @RequirePermissions(PERMISOS.PROYECCION_VIEW)
  proyectar(@Query() q: ProyeccionQueryDto) {
    return this.service.proyectar(q.horizonte ?? 26, { demanda: q.demanda ?? 1, precioCombustible: q.precio ?? 1 });
  }

  @Post('analisis')
  @RequirePermissions(PERMISOS.PROYECCION_GENERATE)
  analizar(@Body() dto: AnalizarDto) {
    return this.service.analizar(dto.horizonte ?? 26, { demanda: dto.demanda ?? 1, precioCombustible: dto.precio ?? 1 }, new Date(), dto.forzar ?? false);
  }

  /** Informe ejecutivo en PDF (historia, proyección, escenarios, recomendaciones y guía de presentación). */
  @Post('reporte')
  @RequirePermissions(PERMISOS.PROYECCION_GENERATE)
  async reporte(@Body() dto: AnalizarDto) {
    const pdf = await this.reporteService.generar(dto.horizonte ?? 26, { demanda: dto.demanda ?? 1, precioCombustible: dto.precio ?? 1 });
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="informe-ejecutivo-${new Date().toISOString().slice(0, 10)}.pdf"`,
    });
  }

  @Get('parametros')
  @RequirePermissions(PERMISOS.PROYECCION_VIEW)
  parametros() {
    return this.service.parametros();
  }

  @Patch('parametros')
  @RequirePermissions(PERMISOS.PROYECCION_CONFIG)
  guardarParametros(@Body() dto: GuardarParametrosDto) {
    return this.service.guardarParametros({
      ...(dto.precioLitro !== undefined && { precio_litro: dto.precioLitro }),
      ...(dto.horasJornada !== undefined && { horas_jornada: dto.horasJornada }),
      ...(dto.diasHabiles !== undefined && { dias_habiles: dto.diasHabiles }),
      ...(dto.umbralCapacidad !== undefined && { umbral_capacidad: dto.umbralCapacidad }),
    });
  }

  @Get('camiones')
  @RequirePermissions(PERMISOS.PROYECCION_VIEW)
  camiones() {
    return this.service.camiones();
  }

  // Gerencia carga rendimiento y service sin necesitar el permiso general de editar camiones.
  @Patch('camiones/:id')
  @RequirePermissions(PERMISOS.PROYECCION_CONFIG)
  actualizarCamion(@Param('id', ParseIntPipe) id: number, @Body() dto: ActualizarCamionProyeccionDto) {
    return this.service.actualizarCamion(id, dto);
  }
}
