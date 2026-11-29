/**
 * Input del solver: un problema de ruteo capacitado con ventanas
 * de tiempo (CVRPTW).
 * Todos los tiempos están en SEGUNDOS.
 */
export interface SolveVrpInput {
  /**
   * Matriz N×N de tiempos de viaje en SEGUNDOS.
   * timeMatrix[i][j] = tiempo de viaje desde el nodo i hasta el nodo j.
   * ASIMÉTRICA: timeMatrix[i][j] ≠ timeMatrix[j][i] por calles de sentido único.
   * Índice 0 = depósito. Índices 1..N-1 = puntos de entrega.
   */
  timeMatrix: number[][];

  /**
   * Demanda en cada nodo. Mismo largo que timeMatrix.
   * demands[0] = 0 (el depósito no demanda nada).
   * demands[i] = suma de pesoGramos de los Pedidos que van al comercio i.
   */
  demands: number[];

  /**
   * Capacidad máxima de cada vehículo. Mismo largo que numVehicles.
   */
  vehicleCapacities: number[];

  /**
   * Ventana de tiempo por nodo, en SEGUNDOS desde medianoche (00:00:00).
   * timeWindows[i] = [earliest, latest] — llegada permitida entre esos dos.
   * timeWindows[0] = ventana del depósito (horario de operación del día).
   */
  timeWindows: [number, number][];

  /**
   * Tiempo de servicio (descarga + firma) en cada nodo, en SEGUNDOS.
   * serviceTimes[0] = 0 (no hay descarga en el depósito).
   * serviceTimes[i] = Comercio.tiempoServicioMin * 60 * (pedidos en esa parada).
   */
  serviceTimes: number[];

  /**
   * Cantidad de vehículos disponibles para este PlanRuta.
   */
  numVehicles: number;

  /**
   * Índice del depósito en timeMatrix. Siempre 0 en nuestro setup
   */
  depot: 0;

  /**
   * Tiempo máximo que el solver puede pasar buscando, en milisegundos.
   * Default: 5000ms. Para problemas grandes (>50 paradas) conviene 10000-30000.
   */
  timeLimitMs?: number;
}

export interface SolveVrpOutput {
  /**
   * Para cada vehículo v (0..numVehicles-1), una lista ORDENADA de índices de
   * nodos que visita.
   * Vehículos sin asignación: routes[v] = [0, 0] (depósito a depósito, vacío).
   */
  routes: number[][];

  /**
   * Para cada vehículo v, el tiempo acumulado de llegada a cada nodo en routes[v].
   * arrivals[v][k] = tiempo (segundos desde medianoche) en que el vehículo v
   * llega al nodo routes[v][k].
   */
  arrivals: number[][];

  /**
   * Índices de nodos que el solver NO pudo asignar a ningún vehículo
   * (capacidad excedida o ventana de tiempo imposible).
   */
  dropped: number[];

  /**
   * Status de la solución reportado por OR-Tools.
   * - SUCCESS: encontró una solución óptima o subóptima factible
   * - PARTIAL_SUCCESS_LOCAL_OPTIMUM_NOT_REACHED: encontró solución pero no óptima
   * - FAIL_TIMEOUT: no encontró solución en timeLimitMs
   * - INFEASIBLE: el problema no tiene solución (constraints contradictorias)
   * - FAIL: error genérico
   */
  status:
    | 'SUCCESS'
    | 'PARTIAL_SUCCESS_LOCAL_OPTIMUM_NOT_REACHED'
    | 'FAIL_TIMEOUT'
    | 'INFEASIBLE'
    | 'FAIL'
    | 'ROUTING_NOT_SOLVED';

  objectiveValue: number;
}

export class SolverInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SolverInputError';
  }
}

export class SolverInfeasibleError extends Error {
  readonly dropped: number[];

  constructor(message: string, dropped: number[] = []) {
    super(message);
    this.name = 'SolverInfeasibleError';
    this.dropped = dropped;
  }
}
