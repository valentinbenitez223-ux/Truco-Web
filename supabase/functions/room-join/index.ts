import { serveRoomFunction } from '../_shared/edge-entry.ts';
import { joinRoom } from '../_shared/room-service.ts';

Deno.serve(serveRoomFunction(joinRoom));
