import { Injectable } from '@nestjs/common';
import { encabezado, generarPdf, pesos, recuadro, tabla } from '../reportes/pdf';

@Injectable()
export class PresupuestoPdfService {
  async generar(pedido: any): Promise<Buffer> {
    const filas = pedido.lineas.map((l: any) => [
      l.nombre,
      String(l.cantidad),
      pesos(l.precioVenta),
      l.descuentoPorcentaje ? `${l.descuentoPorcentaje}%` : '—',
      pesos(l.importeIva),
      pesos(l.importeFinal),
    ]);

    return generarPdf(
      [
        encabezado(
          'Presupuesto',
          `Cliente: ${pedido.cliente.apellido}, ${pedido.cliente.nombre} (${pedido.comercio.nombre}) · Vendedor: ${pedido.empleado.nombre} ${pedido.empleado.apellido}`,
        ),
        tabla(
          [
            { titulo: 'Producto', ancho: '*' },
            { titulo: 'Cant.', derecha: true },
            { titulo: 'Precio', derecha: true },
            { titulo: 'Desc.', derecha: true },
            { titulo: 'IVA', derecha: true },
            { titulo: 'Final', derecha: true },
          ],
          filas,
        ),
        { text: `Neto: ${pesos(pedido.totales.neto)}   ·   IVA: ${pesos(pedido.totales.iva)}`, alignment: 'right', margin: [0, 10, 0, 2] },
        { text: `Total: ${pesos(pedido.totales.final)}`, fontSize: 14, bold: true, alignment: 'right' },
        recuadro([{ text: 'Este documento es un presupuesto, no un comprobante fiscal.', style: 'chico' }]),
      ],
      { pie: 'LogiPet · Presupuesto' },
    );
  }
}
