import { serveRoomFunction } from '../_shared/edge-entry.ts';
import { manageRoomBots } from '../_shared/room-service.ts';

Deno.serve(serveRoomFunction(manageRoomBots));
