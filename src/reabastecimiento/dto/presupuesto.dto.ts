import { Type } from 'class-transformer';
import { IsNumber, IsOptional, Max, Min } from 'class-validator';

/** Presupuesto opcional (en pesos) para ajustar la compra sugerida. Sin presupuesto = sin tope. */
export class PresupuestoDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'El presupuesto tiene que ser un número' })
  @Min(0, { message: 'El presupuesto no puede ser negativo' })
  @Max(1e12, { message: 'El presupuesto es demasiado grande' })
  presupuesto?: number;
}
