import { serveRoomFunction } from '../_shared/edge-entry.ts';
import { sendSignal } from '../_shared/room-service.ts';

Deno.serve(serveRoomFunction(sendSignal));
