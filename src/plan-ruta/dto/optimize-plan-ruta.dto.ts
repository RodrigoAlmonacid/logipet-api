import { IsInt, IsOptional, IsPositive, Min } from 'class-validator';

export class OptimizePlanRutaDto {
  /**
   * Tiempo máximo que el solver puede pasar buscando, en milisegundos.
   * Default: 10_000 (10 segundos). Para problemas grandes (>50 stops)
   * conviene 30_000 o más.
   */
  @IsOptional()
  @IsInt({ message: 'timeLimitMs debe ser un entero' })
  @Min(1000, { message: 'timeLimitMs debe ser ≥ 1000 (1 segundo)' })
  timeLimitMs?: number;
}
