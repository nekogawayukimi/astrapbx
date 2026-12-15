import type { Pbx } from './asterisk/pbx.js';
import type { Server as IoServer } from 'socket.io';
export interface AppContext { pbx: Pbx; io?: IoServer }
