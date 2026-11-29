// Base común de los PDF (presupuesto, reabastecimiento, informe ejecutivo): fuentes, logo, estilos,
// encabezado, pie con numeración y helpers de formato. Cada reporte arma solo su contenido.
import { readFileSync } from 'fs';
import * as path from 'path';
import pdfmake from 'pdfmake';
import type { Content, ContentTable, StyleDictionary, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';

const FUENTES = {
  Roboto: {
    normal: path.resolve('node_modules/roboto-font/fonts/Roboto/roboto-regular-webfont.ttf'),
    bold: path.resolve('node_modules/roboto-font/fonts/Roboto/roboto-bold-webfont.ttf'),
    italics: path.resolve('node_modules/roboto-font/fonts/Roboto/roboto-italic-webfont.ttf'),
    bolditalics: path.resolve('node_modules/roboto-font/fonts/Roboto/roboto-bolditalic-webfont.ttf'),
  },
};

export const LOGO = `data:image/png;base64,${readFileSync(path.resolve('assets/favicon.png')).toString('base64')}`;

/** Paleta de los reportes (la misma idea de colores que la app). */
export const COLOR = {
  primario: '#10b981',
  texto: '#1f2937',
  suave: '#6b7280',
  borde: '#e5e7eb',
  fondo: '#f3f4f6',
  rojo: '#dc2626',
  naranja: '#ea580c',
  azul: '#2563eb',
  gris: '#9ca3af',
};

export const ESTILOS: StyleDictionary = {
  titulo: { fontSize: 18, bold: true, color: COLOR.texto },
  subtitulo: { fontSize: 9, color: COLOR.suave },
  seccion: { fontSize: 13, bold: true, color: COLOR.texto, margin: [0, 14, 0, 6] },
  parrafo: { fontSize: 9.5, lineHeight: 1.3, color: COLOR.texto },
  chico: { fontSize: 8, color: COLOR.suave },
  th: { fontSize: 8, bold: true, color: COLOR.suave, fillColor: COLOR.fondo },
  td: { fontSize: 8.5, color: COLOR.texto },
  kpiValor: { fontSize: 15, bold: true, color: COLOR.texto },
  kpiEtiqueta: { fontSize: 7.5, color: COLOR.suave },
};

export const pesos = (n: number) =>
  n.toLocaleString('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
export const numero = (n: number, dec = 0) => n.toLocaleString('es-AR', { maximumFractionDigits: dec });
export const fechaLarga = (d = new Date()) =>
  d.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' });
/** "2026-11-23" -> "23/11/2026" */
export const fechaCorta = (ymd: string) => ymd.split('-').reverse().join('/');

/** Encabezado con logo, título y una línea de contexto. */
export function encabezado(titulo: string, subtitulo: string): Content {
  return {
    columns: [
      { image: LOGO, width: 42 },
      {
        stack: [
          { text: titulo, style: 'titulo' },
          { text: subtitulo, style: 'subtitulo', margin: [0, 2, 0, 0] },
        ],
        margin: [10, 4, 0, 0],
      },
      { text: fechaLarga(), style: 'subtitulo', alignment: 'right', width: 'auto', margin: [0, 8, 0, 0] },
    ],
    margin: [0, 0, 0, 14],
  };
}

/** Fila de indicadores: cada uno es un recuadro con valor grande, etiqueta y detalle. */
export function indicadores(items: { etiqueta: string; valor: string; detalle?: string; color?: string }[]): Content {
  return {
    table: {
      widths: items.map(() => '*'),
      body: [
        items.map((k) => ({
          stack: [
            { text: k.etiqueta.toUpperCase(), style: 'kpiEtiqueta' },
            { text: k.valor, style: 'kpiValor', color: k.color ?? COLOR.texto, margin: [0, 2, 0, 1] },
            ...(k.detalle ? [{ text: k.detalle, style: 'kpiEtiqueta' }] : []),
          ],
          margin: [6, 6, 6, 6],
        })),
      ],
    },
    layout: {
      hLineColor: () => COLOR.borde,
      vLineColor: () => COLOR.borde,
      fillColor: () => '#fafafa',
    },
    margin: [0, 0, 0, 6],
  };
}

/** Tabla con el estilo de los reportes. `columnas` define encabezado, ancho y alineación. */
export function tabla(
  columnas: { titulo: string; ancho?: string | number; derecha?: boolean }[],
  filas: (string | Content)[][],
): ContentTable {
  return {
    table: {
      headerRows: 1,
      widths: columnas.map((c) => c.ancho ?? 'auto'),
      body: [
        columnas.map((c): TableCell => ({ text: c.titulo, style: 'th', alignment: c.derecha ? 'right' : 'left' })),
        ...filas.map((f) =>
          f.map((celda, i): TableCell =>
            typeof celda === 'string'
              ? { text: celda, style: 'td', alignment: columnas[i].derecha ? 'right' : 'left' }
              : (celda as TableCell),
          ),
        ),
      ] as TableCell[][],
    },
    layout: {
      hLineWidth: (i) => (i === 1 ? 0.8 : 0.4),
      vLineWidth: () => 0,
      hLineColor: () => COLOR.borde,
      paddingTop: () => 4,
      paddingBottom: () => 4,
    },
  };
}

/** Etiqueta de color (prioridad, urgencia) para una celda. */
export function etiqueta(texto: string, color: string): Content {
  return { text: texto.toUpperCase(), fontSize: 7, bold: true, color };
}

/** Recuadro gris para textos destacados (resumen de la IA, mensajes clave). */
export function recuadro(contenido: Content[], titulo?: string): Content {
  return {
    table: {
      widths: ['*'],
      body: [[{ stack: [...(titulo ? [{ text: titulo, bold: true, fontSize: 9, margin: [0, 0, 0, 3] }] : []), ...contenido], margin: [8, 6, 8, 6] }]],
    },
    layout: { hLineWidth: () => 0, vLineWidth: (i) => (i === 0 ? 3 : 0), vLineColor: () => COLOR.primario, fillColor: () => COLOR.fondo },
    margin: [0, 4, 0, 8],
  } as Content;
}

/** Arma el documento con márgenes, pie numerado y estilos comunes, y devuelve el PDF. */
export async function generarPdf(
  contenido: Content[],
  opciones: { pie: string; horizontal?: boolean; estilos?: StyleDictionary },
): Promise<Buffer> {
  pdfmake.addFonts(FUENTES);
  const doc: TDocumentDefinitions = {
    pageSize: 'A4',
    pageOrientation: opciones.horizontal ? 'landscape' : 'portrait',
    pageMargins: [36, 36, 36, 42],
    content: contenido,
    footer: (pagina, total) => ({
      columns: [
        { text: opciones.pie, style: 'chico' },
        { text: `${pagina} / ${total}`, style: 'chico', alignment: 'right', width: 'auto' },
      ],
      margin: [36, 12, 36, 0],
    }),
    styles: { ...ESTILOS, ...opciones.estilos },
    defaultStyle: { font: 'Roboto', fontSize: 9 },
    info: { title: opciones.pie, author: 'LogiPet' },
  };
  return pdfmake.createPdf(doc).getBuffer();
}
