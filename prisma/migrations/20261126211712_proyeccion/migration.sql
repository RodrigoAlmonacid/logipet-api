-- AlterTable
ALTER TABLE "Camion" ADD COLUMN     "intervaloServiceKm" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "kmPreviosService" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "rendimientoKmL" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "ultimoServiceAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ParametroProyeccion" (
    "clave" TEXT NOT NULL,
    "valor" DOUBLE PRECISION NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ParametroProyeccion_pkey" PRIMARY KEY ("clave")
);

-- CreateIndex
CREATE INDEX "Envio_fechaEntrega_idx" ON "Envio"("fechaEntrega");
