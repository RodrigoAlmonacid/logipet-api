import { Body, Controller, Get, Post, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { ReabastecimientoReporteService } from './reabastecimiento-reporte.service';
import { AuthGuard } from '@nestjs/passport';
import { RequirePermissions } from '../auth/decorators/require-permissions.docorator';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { PERMISOS } from '../utils/permisos.constants';
import { AnalisisIaService } from './analisis-ia.service';
import { PresupuestoDto } from './dto/presupuesto.dto';
import { ReabastecimientoService } from './reabastecimiento.service';

@Controller('reabastecimiento')
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
export class ReabastecimientoController {
  constructor(
    private readonly service: ReabastecimientoService,
    private readonly analisis: AnalisisIaService,
    private readonly reporteService: ReabastecimientoReporteService,
  ) {}

  @Get()
  @RequirePermissions(PERMISOS.STOCK_VIEW)
  resumen(@Query() { presupuesto }: PresupuestoDto) {
    return this.service.resumen(new Date(), presupuesto ?? null);
  }

  @Post('analisis')
  @RequirePermissions(PERMISOS.STOCK_ANALYZE)
  analizar(@Body() { presupuesto }: PresupuestoDto) {
    return this.analisis.analizar(presupuesto ?? null);
  }

  /** Informe en PDF con el mismo cálculo y análisis que la pantalla. */
  @Post('reporte')
  @RequirePermissions(PERMISOS.STOCK_ANALYZE)
  async reporte(@Body() { presupuesto }: PresupuestoDto) {
    const pdf = await this.reporteService.generar(presupuesto ?? null);
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="reabastecimiento-${new Date().toISOString().slice(0, 10)}.pdf"`,
    });
  }
}
