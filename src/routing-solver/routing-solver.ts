import {
  FirstSolutionStrategy,
  LocalSearchMetaheuristic,
  RoutingIndexManager,
  RoutingModel,
  RoutingSearchStatus,
  type Assignment,
} from 'routing-wasm';
import {
  SolveVrpInput,
  SolveVrpOutput,
  SolverInputError,
  SolverInfeasibleError,
} from './routing-solver.types';

// Ruteo de vehículos con capacidad y ventanas horarias (CVRPTW) usando Google OR-Tools (routing-wasm).
// Función pura: no toca la base ni OSRM. Toma un SolveVrpInput y devuelve un SolveVrpOutput.
// Referencia: https://github.com/Axelwickm/or-tools-wasm

const DEFAULT_TIME_LIMIT_MS = 5_000;
const DROP_PENALTY = 10_000_000; // penalidad enorme — dropear es último recurso
const SECONDS_PER_DAY = 86_400;

/**
 * Resuelve un problema de CVRPTW.
 *
 * @throws SolverInputError si el input no valida.
 * @throws SolverInfeasibleError si OR-Tools no encuentra solución factible.
 */
export async function solve(input: SolveVrpInput): Promise<SolveVrpOutput> {
  validateInput(input);

  const numNodes = input.timeMatrix.length;
  const { numVehicles, depot } = input;

  const manager = new RoutingIndexManager(numNodes, numVehicles, depot);
  const routing = new RoutingModel(manager);

  // Registrar UN solo transit callback que incluya service time del origen.
  //    Esto es el patrón estándar en OR-Tools: el "tiempo de tránsito" de A→B
  //    = travel_time(A,B) + service_time(A). Así, el cumulVar en B incluye
  //    el tiempo de viaje desde A + el service time que pasaste en A.
  //    IMPORTANTE: OR-Tools exige integers (internamente usa int64). OSRM
  //    devuelve durations como floats (p. ej. 1094.5 segundos). Sin el
  //    Math.round, routing-wasm llama a toInt64() que rechaza cualquier
  //    valor con parte fraccional: "integer must be a safe integer or
  //    bigint, got 1094.5".
  const transitIndex = routing.registerTransitCallback((fromIdx, toIdx) => {
    const from = manager.indexToNode(fromIdx);
    const to = manager.indexToNode(toIdx);
    return Math.round(input.timeMatrix[from][to] + input.serviceTimes[from]);
  });

  // El costo del arco = tiempo de viaje + service time.
  routing.setArcCostEvaluatorOfAllVehicles(transitIndex);

  // Dimensión de CAPACIDAD
  const demandCallbackIndex = routing.registerUnaryTransitCallback((idx) => {
    const node = manager.indexToNode(idx);
    return Math.round(input.demands[node]);
  });

  routing.addDimensionWithVehicleCapacity(
    demandCallbackIndex,
    0,                                  // slackMax: 0 — no se puede "esperar" demanda
    input.vehicleCapacities,            // capacidades por vehículo
    true,                               // fixStartCumulToZero: arrancar en 0 carga
    'Capacity',
  );

  // Dimensión de TIEMPO con el MISMO transit callback
  //    - slackMax = SECONDS_PER_DAY: permite esperar si llegás antes al nodo
  //      (vendedor llega a las 10:00 pero el comercio abre a las 10:30 →
  //      espera 30 min = slack).
  //    - fixStartCumulToZero = false: queremos horarios absolutos (08:00 = 28800s),
  //      no relativos al arranque del vehículo.
  routing.addDimension(
    transitIndex,
    SECONDS_PER_DAY,
    SECONDS_PER_DAY,
    false,
    'Time',
  );

  const timeDimension = routing.getDimensionOrDie('Time');

  // Time windows por nodo
  //    Para el depósito, aplicamos la ventana a CADA start/end de vehículo
  //    para que arranquen y terminen dentro del horario operativo.
  for (let node = 0; node < numNodes; node++) {
    const [earliest, latest] = input.timeWindows[node];
    if (node === depot) {
      // Aplicar la ventana del depósito a cada vehículo (start y end)
      for (let v = 0; v < numVehicles; v++) {
        const startIdx = routing.start(v);
        const endIdx = routing.end(v);
        timeDimension.cumulVar(startIdx).setRange(BigInt(earliest), BigInt(latest));
        timeDimension.cumulVar(endIdx).setRange(BigInt(earliest), BigInt(latest));
      }
    } else {
      const idx = manager.nodeToIndex(node);
      timeDimension.cumulVar(idx).setRange(BigInt(earliest), BigInt(latest));
    }
  }

  // Penalidades por drop — permite que OR-Tools omita un nodo si es
  //    infactible en vez de declarar el problema sin solución. El caller
  //    decide qué hacer con los nodos dropeados.
  for (let node = 0; node < numNodes; node++) {
    if (node === depot) continue;
    routing.addDisjunction([manager.nodeToIndex(node)], BigInt(DROP_PENALTY));
  }

  const timeLimitMs = input.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS;
  const timeLimitSeconds = Math.floor(timeLimitMs / 1000);
  const timeLimitNanos = (timeLimitMs % 1000) * 1_000_000;

  const result = await routing.solve({
    executor: 'direct', // Node.js usa direct; 'worker' es para browser
    firstSolutionStrategy: FirstSolutionStrategy.PATH_CHEAPEST_ARC,
    localSearchMetaheuristic: LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH,
    timeLimit: { seconds: timeLimitSeconds, nanos: timeLimitNanos },
  });

  const status = mapStatus(result.status);

  if (!result.assignment) {
    if (status === 'INFEASIBLE' || status === 'FAIL' || status === 'FAIL_TIMEOUT') {
      throw new SolverInfeasibleError(
        `OR-Tools no encontró solución (status=${status}). ` +
          `Verificá que las ventanas de tiempo y capacidades sean consistentes.`,
      );
    }
    throw new SolverInfeasibleError(
      `OR-Tools no devolvió asignación (status=${status}).`,
    );
  }

  const { routes, arrivals, dropped } = extractRoutesAndArrivals(
    routing,
    manager,
    result.assignment,
    numVehicles,
    depot,
  );

  const objectiveValue = Number(result.assignment.objectiveValue());

  return {
    routes,
    arrivals,
    dropped,
    status,
    objectiveValue,
  };
}

function validateInput(input: SolveVrpInput): void {
  const n = input.timeMatrix.length;

  if (n === 0) {
    throw new SolverInputError('timeMatrix no puede estar vacía.');
  }

  for (let i = 0; i < n; i++) {
    if (input.timeMatrix[i].length !== n) {
      throw new SolverInputError(
        `timeMatrix debe ser cuadrada. Fila ${i} tiene ${input.timeMatrix[i].length} columnas, esperadas ${n}.`,
      );
    }
  }

  if (input.demands.length !== n) {
    throw new SolverInputError(
      `demands debe tener ${n} elementos (uno por nodo), tiene ${input.demands.length}.`,
    );
  }

  if (input.timeWindows.length !== n) {
    throw new SolverInputError(
      `timeWindows debe tener ${n} elementos, tiene ${input.timeWindows.length}.`,
    );
  }

  if (input.serviceTimes.length !== n) {
    throw new SolverInputError(
      `serviceTimes debe tener ${n} elementos, tiene ${input.serviceTimes.length}.`,
    );
  }

  if (input.vehicleCapacities.length !== input.numVehicles) {
    throw new SolverInputError(
      `vehicleCapacities debe tener ${input.numVehicles} elementos (uno por vehículo), ` +
        `tiene ${input.vehicleCapacities.length}.`,
    );
  }

  if (input.depot !== 0) {
    throw new SolverInputError(
      `depot debe ser 0 (por convención: el depósito siempre va primero en la matriz).`,
    );
  }

  if (input.numVehicles < 1) {
    throw new SolverInputError('numVehicles debe ser ≥ 1.');
  }

  for (let i = 0; i < n; i++) {
    if (input.timeMatrix[i][i] !== 0) {
      throw new SolverInputError(
        `timeMatrix[${i}][${i}] debe ser 0 (tiempo de i a i es 0), es ${input.timeMatrix[i][i]}.`,
      );
    }
  }

  if (input.demands[0] !== 0) {
    throw new SolverInputError(
      `demands[0] (depósito) debe ser 0, es ${input.demands[0]}.`,
    );
  }

  for (let i = 0; i < n; i++) {
    const [earliest, latest] = input.timeWindows[i];
    if (earliest < 0 || latest < 0 || earliest > latest) {
      throw new SolverInputError(
        `timeWindows[${i}] inválido: [${earliest}, ${latest}]. earliest debe ser ≥ 0 y ≤ latest.`,
      );
    }
  }
}

function mapStatus(nativeStatus: unknown): SolveVrpOutput['status'] {
  // routing-wasm exporta RoutingSearchStatus como un enum/string-literal
  // union propio. Cubrimos todos los casos posibles: enum values, string
  // literals y numeric fallbacks — funciona sin importar cómo lo exporte
  // la versión específica de routing-wasm instalada.
  switch (nativeStatus) {
    case RoutingSearchStatus.ROUTING_SUCCESS:
    case 'ROUTING_SUCCESS':
    case 'SUCCESS':
    case 1:
      return 'SUCCESS';
    case RoutingSearchStatus.ROUTING_PARTIAL_SUCCESS_LOCAL_OPTIMUM_NOT_REACHED:
    case 'ROUTING_PARTIAL_SUCCESS_LOCAL_OPTIMUM_NOT_REACHED':
    case 'PARTIAL_SUCCESS_LOCAL_OPTIMUM_NOT_REACHED':
    case 2:
      return 'PARTIAL_SUCCESS_LOCAL_OPTIMUM_NOT_REACHED';
    case RoutingSearchStatus.ROUTING_FAIL_TIMEOUT:
    case 'ROUTING_FAIL_TIMEOUT':
    case 'FAIL_TIMEOUT':
    case 3:
      return 'FAIL_TIMEOUT';
    case RoutingSearchStatus.ROUTING_INFEASIBLE:
    case 'ROUTING_INFEASIBLE':
    case 'INFEASIBLE':
    case 4:
      return 'INFEASIBLE';
    case RoutingSearchStatus.ROUTING_FAIL:
    case 'ROUTING_FAIL':
    case 'FAIL':
    case 0:
      return 'FAIL';
    case RoutingSearchStatus.ROUTING_NOT_SOLVED:
    case 'ROUTING_NOT_SOLVED':
    case 'NOT_SOLVED':
    default:
      return 'ROUTING_NOT_SOLVED';
  }
}

/**
 * Camina la cadena nextVar del assignment para extraer la ruta de cada
 * vehículo, y lee los cumulVars de la dimensión Time para los arrival times.
 *
 * IMPORTANTE sobre los arrival times devueltos:
 *   El cumulVar de la dimensión Time incluye el service time acumulado del
 *   nodo anterior (porque el transit callback suma serviceTimes[from]).
 *   Por lo tanto, arrivals[v][k] representa "cuándo llegó el vehículo v al
 *   nodo routes[v][k], contando desde medianoche, incluyendo el service
 *   time del nodo ANTERIOR pero NO el de este nodo".
 */
function extractRoutesAndArrivals(
  routing: RoutingModel,
  manager: RoutingIndexManager,
  assignment: Assignment,
  numVehicles: number,
  depot: number,
): { routes: number[][]; arrivals: number[][]; dropped: number[] } {
  const routes: number[][] = [];
  const arrivals: number[][] = [];
  const visitedNodes = new Set<number>();

  const timeDimension = routing.getDimensionOrDie('Time');

  for (let v = 0; v < numVehicles; v++) {
    const route: number[] = [];
    const times: number[] = [];

    let index = routing.start(v);

    // Si el vehículo arranca y termina en el depósito sin paradas (ruta vacía),
    // nextVar(start) apunta directamente al end. En ese caso, sólo agregamos
    // el depósito inicial y el final.
    while (!routing.isEnd(index)) {
      const node = manager.indexToNode(index);
      route.push(node);
      visitedNodes.add(node);

      const cumulVar = timeDimension.cumulVar(index);
      const arrivalTime = Number(assignment.value(cumulVar));
      times.push(arrivalTime);

      const nextVar = routing.nextVar(index);
      index = assignment.value(nextVar);
    }

    const endIdx = routing.end(v);
    const endNode = manager.indexToNode(endIdx);
    route.push(endNode);
    visitedNodes.add(endNode);

    const endCumulVar = timeDimension.cumulVar(endIdx);
    const endArrivalTime = Number(assignment.value(endCumulVar));
    times.push(endArrivalTime);

    routes.push(route);
    arrivals.push(times);
  }

  // Nodos dropeados: todos los que NO son el depósito y no fueron visitados
  const numNodes = manager.numLocations;
  const dropped: number[] = [];
  for (let node = 0; node < numNodes; node++) {
    if (node === depot) continue;
    if (!visitedNodes.has(node)) {
      dropped.push(node);
    }
  }

  return { routes, arrivals, dropped };
}
