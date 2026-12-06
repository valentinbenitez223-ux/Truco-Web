import { serveRoomFunction } from '../_shared/edge-entry.ts';
import { leaveRoom } from '../_shared/room-service.ts';

Deno.serve(serveRoomFunction(leaveRoom));
