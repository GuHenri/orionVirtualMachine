import type pg from "pg";

/**
 * Sonda de conexões emprestadas do pool (uso exclusivo de teste). Mede quantas conexões estão fora do pool ao mesmo
 * tempo (`peak`) e quantas estão fora num instante (`active`). Serve para provar que uma requisição não segura duas
 * conexões ao mesmo tempo (exaustão do pool) nem prende conexão durante chamada externa.
 * Cobre as duas formas de `connect`: promessa (`withTenantTx`) e callback (usada por `pool.query`).
 */
export function probePool(pool: pg.Pool) {
  type Done = (err: Error | undefined, client?: pg.PoolClient, release?: (err?: Error | boolean) => void) => void;
  const original = pool.connect.bind(pool) as (cb?: Done) => Promise<pg.PoolClient> | void;
  const state = { active: 0, peak: 0 };
  const track = (client: pg.PoolClient) => {
    state.active += 1;
    state.peak = Math.max(state.peak, state.active);
    const release = client.release.bind(client);
    let released = false;
    client.release = ((err?: Error | boolean) => {
      if (!released) {
        released = true;
        state.active -= 1;
      }
      return release(err);
    }) as typeof client.release;
    return client;
  };
  (pool as unknown as { connect: (cb?: Done) => Promise<pg.PoolClient> | void }).connect = (cb?: Done) => {
    if (cb) {
      original((err, client) => {
        if (err || !client) return cb(err);
        const tracked = track(client);
        cb(undefined, tracked, (e?: Error | boolean) => tracked.release(e));
      });
      return;
    }
    return (original() as Promise<pg.PoolClient>).then(track);
  };
  return {
    get active() {
      return state.active;
    },
    get peak() {
      return state.peak;
    },
    reset() {
      state.peak = state.active;
    },
    restore() {
      (pool as unknown as { connect: typeof original }).connect = original;
    },
  };
}
