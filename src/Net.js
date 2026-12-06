// Online play: one room per code on the Cloudflare room server (server/index.ts).
// The host's browser runs the game; friends send inputs and draw the host's snapshots.
import PartySocket from 'partysocket';

// Room server address: ?server=host:port overrides; dev uses the local wrangler dev server
// (npm run server:dev), builds use the deployed one (npm run server:deploy).
const LIVE_SERVER = 'fling-frog-rooms.fling-frog-frenzy.workers.dev';
const DEFAULT_SERVER = import.meta.env.VITE_ROOM_SERVER || (import.meta.env.DEV ? `${location.hostname}:1999` : LIVE_SERVER);

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I/L mix-ups

export function makeRoomCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}

export function cleanRoomCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export class Net {
  constructor() {
    this.socket = null;
    this.role = 'offline'; // 'offline' | 'host' | 'client'
    this.seat = -1;
    this.code = '';
    this.players = [];
    this.handlers = {}; // type -> fn(msg, fromSeat)
  }

  get online() { return this.role !== 'offline'; }

  on(type, fn) { this.handlers[type] = fn; return this; }

  _emit(type, msg, from) { this.handlers[type]?.(msg, from); }

  /** Join (or create, if empty) room `code`. Resolves once the server gives us a seat. */
  connect(code, name = 'Frog') {
    const host = new URLSearchParams(location.search).get('server') || DEFAULT_SERVER;
    if (!host) return Promise.reject(new Error('No room server configured'));
    this.code = code;
    return new Promise((resolve, reject) => {
      const socket = this.socket = new PartySocket({
        host, party: 'room', room: code.toLowerCase(), query: { name },
        maxRetries: 2,
      });
      const fail = setTimeout(() => { reject(new Error("Can't reach the room server")); this.leave(); }, 8000);
      socket.addEventListener('message', (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.from !== undefined) { this._emit(msg.m?.t, msg.m, msg.from); return; } // player -> host
        switch (msg.t) {
          case 'welcome':
            clearTimeout(fail);
            this.seat = msg.seat;
            this.role = msg.host ? 'host' : 'client';
            resolve(this);
            break;
          case 'full':
            clearTimeout(fail);
            reject(new Error('That room is full'));
            this.leave();
            break;
          case 'roster':
            this.players = msg.players;
            this._emit('roster', msg);
            break;
          default:
            this._emit(msg.t, msg);
        }
      });
      socket.addEventListener('close', () => { if (this.role !== 'offline') this._emit('disconnect', {}); });
    });
  }

  /** Host -> everyone, or player -> host (the server routes by seat). */
  send(msg) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(msg));
  }

  leave() {
    const s = this.socket;
    this.socket = null;
    this.role = 'offline';
    this.seat = -1;
    s?.close();
  }
}
