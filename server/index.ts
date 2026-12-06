// Fling Frog Frenzy room server (Cloudflare Worker + Durable Objects via PartyServer).
// It runs no game logic: the host's browser is authoritative. The room only
//  - admits up to MAX_PLAYERS (the first to connect is the host),
//  - forwards host -> everyone (snapshots, events) and player -> host (inputs),
//  - tells everyone when someone joins or leaves.
// Each room code is its own Durable Object, so rooms never share state.
import { Server, routePartykitRequest, type Connection, type ConnectionContext } from 'partyserver';

type Env = { Room: DurableObjectNamespace; ALLOWED_ORIGINS?: string };

const MAX_PLAYERS = 5; // host + 4 friends (one per rival slot)

type Meta = { seat: number; name: string };

export class Room extends Server<Env> {
  static options = { hibernate: true }; // empty rooms cost nothing

  private hostId: string | null = null;

  private seats(): Map<string, Meta> {
    const m = new Map<string, Meta>();
    for (const c of this.getConnections<Meta>()) if (c.state) m.set(c.id, c.state);
    return m;
  }

  private roster() {
    return [...this.seats()].map(([id, m]) => ({ id, ...m })).sort((a, b) => a.seat - b.seat);
  }

  onConnect(conn: Connection<Meta>, ctx: ConnectionContext) {
    const name = (new URL(ctx.request.url).searchParams.get('name') || 'Frog').slice(0, 16);
    const taken = new Set([...this.seats().values()].map(m => m.seat));
    let seat = 0;
    while (taken.has(seat)) seat++;
    if (seat >= MAX_PLAYERS) {
      conn.send(JSON.stringify({ t: 'full' }));
      conn.close(4001, 'Room full');
      return;
    }
    // Hibernation drops instance fields: rebuild the host from seat 0.
    if (!this.hostId) this.hostId = this.roster().find(p => p.seat === 0)?.id ?? null;
    if (seat === 0) this.hostId = conn.id;
    conn.setState({ seat, name });
    conn.send(JSON.stringify({ t: 'welcome', id: conn.id, seat, host: seat === 0 }));
    this.broadcast(JSON.stringify({ t: 'roster', players: this.roster() }));
  }

  onMessage(conn: Connection<Meta>, raw: string | ArrayBuffer | ArrayBufferView) {
    if (typeof raw !== 'string' || raw.length > 64_000) return;
    const seat = conn.state?.seat;
    if (seat === undefined) return;
    if (seat === 0) {
      // Host -> everyone else.
      this.broadcast(raw, [conn.id]);
    } else {
      // Player -> host only, stamped with who sent it.
      const host = [...this.getConnections<Meta>()].find(c => c.state?.seat === 0);
      host?.send(`{"from":${seat},"m":${raw}}`);
    }
  }

  onClose(conn: Connection<Meta>) {
    if (conn.state?.seat === 0) {
      this.hostId = null;
      this.broadcast(JSON.stringify({ t: 'hostLeft' }), [conn.id]);
      return;
    }
    this.broadcast(JSON.stringify({ t: 'roster', players: this.roster().filter(p => p.id !== conn.id) }), [conn.id]);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Only the game's own pages may open rooms (set ALLOWED_ORIGINS in wrangler.jsonc).
    const origin = request.headers.get('Origin');
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (origin && allowed.length && !allowed.includes(origin)) return new Response('Forbidden', { status: 403 });
    return (await routePartykitRequest(request, env)) || new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
