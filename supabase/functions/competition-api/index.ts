import { serveCompetitionFunction } from '../_shared/edge-entry.ts';
import { handleCompetitionRequest } from '../_shared/competition-service.ts';

Deno.serve(serveCompetitionFunction(handleCompetitionRequest));
