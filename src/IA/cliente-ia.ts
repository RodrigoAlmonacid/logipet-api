// Configuración común de la IA (reabastecimiento y proyecciones).
// Soporta dos proveedores con la MISMA forma de API (POST /chat/completions):
//   - 'openai'      -> https://api.openai.com        (OPENAI_API_KEY, OPENAI_MODEL)
//   - 'openrouter'  -> https://openrouter.ai         (OPENROUTER_API_KEY, OPENROUTER_MODEL)
// Cuál se usa:
//   1) IA_PROVEEDOR=openai | openrouter  (si está definida, manda)
//   2) si no, 'openai' cuando existe OPENAI_API_KEY; si no, 'openrouter'.
// Las variables se leen al usarlas (no al importar el archivo), así el .env ya está cargado.

export type ProveedorIa = 'openai' | 'openrouter';
export interface MensajeIa { role: 'system' | 'user'; content: string }

export interface ConfigIa {
  proveedor: ProveedorIa;
  etiqueta: string;
  url: string;
  apiKey: string | undefined;
  variableClave: string;
  modelo: string;
  timeoutMs: number;
  headers: Record<string, string>;
  /** Arma el cuerpo del pedido. `maxTokens` es el tope de la respuesta (en modelos que razonan incluye el razonamiento). */
  cuerpo(mensajes: MensajeIa[], maxTokens: number): Record<string, unknown>;
}

// Modelo por defecto de OpenAI: chico y barato, con modo JSON. Los modelos cambian seguido: si querés otro,
// definí OPENAI_MODEL (los nombres vigentes están en https://platform.openai.com/docs/models).
const MODELO_OPENAI = 'gpt-4o-mini';
// 'openrouter/free' elige solo un modelo gratuito disponible. Para fijar uno: 'proveedor/modelo:free'.
const MODELO_OPENROUTER = 'openrouter/free';

/**
 * Pausa antes de devolver un análisis que sale de la caché, para que en pantalla se vea la consulta
 * (spinner) como si fuera en vivo. IA_DEMORA_CACHE_MS en el .env (por defecto 5000; 0 la desactiva).
 */
export function demoraCache(): Promise<void> {
  const ms = Number(process.env.IA_DEMORA_CACHE_MS ?? 5000);
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

export function proveedorActivo(): ProveedorIa {
  const pedido = (process.env.IA_PROVEEDOR ?? '').trim().toLowerCase();
  if (pedido === 'openai' || pedido === 'openrouter') return pedido;
  return process.env.OPENAI_API_KEY ? 'openai' : 'openrouter';
}

export function configIa(): ConfigIa {
  const proveedor = proveedorActivo();
  const timeoutMs = Number(process.env.IA_TIMEOUT_MS ?? process.env.OPENROUTER_TIMEOUT_MS ?? 60_000);
  // json_object: la API devuelve siempre un JSON válido (exige que el prompt mencione "JSON", y los nuestros lo hacen).
  // Si el modelo elegido no lo admite (error 400), desactivalo con IA_JSON_MODE=false.
  // En OpenRouter, los modelos que no lo soportan simplemente lo ignoran.
  const jsonMode = (process.env.IA_JSON_MODE ?? 'true').toLowerCase() !== 'false';
  const formatoJson = jsonMode ? { response_format: { type: 'json_object' } } : {};

  if (proveedor === 'openai') {
    const modelo = process.env.OPENAI_MODEL ?? MODELO_OPENAI;
    const apiKey = process.env.OPENAI_API_KEY;
    // temperature: solo en la familia gpt-4*; los modelos que razonan (o1, o3, gpt-5…) rechazan valores distintos del default.
    const admiteTemperature = /^gpt-4/.test(modelo);
    return {
      proveedor,
      etiqueta: 'OpenAI',
      url: 'https://api.openai.com/v1/chat/completions',
      apiKey,
      variableClave: 'OPENAI_API_KEY',
      modelo,
      timeoutMs,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      cuerpo: (mensajes, maxTokens) => ({
        model: modelo,
        messages: mensajes,
        // max_tokens está deprecado y los modelos o-series lo rechazan: se usa max_completion_tokens.
        max_completion_tokens: maxTokens,
        ...(admiteTemperature ? { temperature: 0.3 } : {}),
        ...formatoJson,
      }),
    };
  }

  // Admite varios modelos separados por coma: OpenRouter prueba el primero y, si está caído o
  // limitado (pasa seguido con los gratuitos), sigue con el próximo de la lista.
  const modelos = (process.env.OPENROUTER_MODEL ?? MODELO_OPENROUTER).split(',').map((m) => m.trim()).filter(Boolean);
  const modelo = modelos.join(', ');
  const apiKey = process.env.OPENROUTER_API_KEY;
  return {
    proveedor,
    etiqueta: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    apiKey,
    variableClave: 'OPENROUTER_API_KEY',
    modelo,
    timeoutMs,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'LogiPet' },
    cuerpo: (mensajes, maxTokens) => ({
      ...(modelos.length > 1 ? { models: modelos } : { model: modelos[0] }),
      temperature: 0.3,
      max_tokens: maxTokens,
      // Los modelos gratuitos suelen "razonar" antes de responder y eso consume el tope de tokens:
      // con esfuerzo bajo responden más rápido y no se quedan sin lugar para el JSON.
      reasoning: { effort: 'low' },
      ...formatoJson,
      messages: mensajes,
    }),
  };
}
