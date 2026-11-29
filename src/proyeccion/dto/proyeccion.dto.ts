import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsInt, IsNumber, IsOptional, Max, Min, ValidateIf } from 'class-validator';

export class ProyeccionQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(4) @Max(52)
  horizonte?: number;
  /** multiplicador de demanda: 1 = sin cambio */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.5) @Max(2)
  demanda?: number;
  /** multiplicador del precio del combustible */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.5) @Max(3)
  precio?: number;
}

export class AnalizarDto {
  @IsOptional() @IsInt() @Min(4) @Max(52)
  horizonte?: number;
  @IsOptional() @IsNumber() @Min(0.5) @Max(2)
  demanda?: number;
  @IsOptional() @IsNumber() @Min(0.5) @Max(3)
  precio?: number;
  /** true = ignorar el caché y volver a consultar a la IA */
  @IsOptional() @IsBoolean()
  forzar?: boolean;
}

export class GuardarParametrosDto {
  @IsOptional() @IsNumber() @Min(1) @Max(1_000_000)
  precioLitro?: number;
  @IsOptional() @IsNumber() @Min(1) @Max(24)
  horasJornada?: number;
  @IsOptional() @IsInt() @Min(1) @Max(7)
  diasHabiles?: number;
  @IsOptional() @IsNumber() @Min(0.3) @Max(1)
  umbralCapacidad?: number;
}

export class ActualizarCamionProyeccionDto {
  @IsOptional() @IsNumber() @Min(0) @Max(100)
  rendimientoKmL?: number;
  @IsOptional() @IsInt() @Min(0) @Max(200_000)
  intervaloServiceKm?: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString()
  ultimoServiceAt?: string | null;
  @IsOptional() @IsNumber() @Min(0) @Max(200_000)
  kmPreviosService?: number;
}
