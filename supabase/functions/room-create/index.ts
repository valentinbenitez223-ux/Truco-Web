import { serveRoomFunction } from '../_shared/edge-entry.ts';
import { createRoom } from '../_shared/room-service.ts';

Deno.serve(serveRoomFunction(createRoom));
