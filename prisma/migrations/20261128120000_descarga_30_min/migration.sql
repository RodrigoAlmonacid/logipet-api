-- La descarga promedio por pedido pasa de 10 a 30 minutos (pedidos grandes y chicos se compensan).
ALTER TABLE "Comercio" ALTER COLUMN "tiempoServicioMin" SET DEFAULT 30;
UPDATE "Comercio" SET "tiempoServicioMin" = 30 WHERE "tiempoServicioMin" = 10;
