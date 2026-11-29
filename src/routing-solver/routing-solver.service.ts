import { Injectable } from '@nestjs/common';
import { solve as solveFn } from './routing-solver';
import { SolveVrpInput, SolveVrpOutput } from './routing-solver.types';

// Envoltorio inyectable de solve(): permite mockear el solver en los tests de PlanRutaService
// (jest.unstable_mockModule no funciona con Jest 30 + ESM).

@Injectable()
export class RoutingSolverService {
  solve(input: SolveVrpInput): Promise<SolveVrpOutput> {
    return solveFn(input);
  }
}
