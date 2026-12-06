import { serveRoomFunction } from '../_shared/edge-entry.ts';
import { submitAction } from '../_shared/room-service.ts';

Deno.serve(serveRoomFunction(submitAction));
