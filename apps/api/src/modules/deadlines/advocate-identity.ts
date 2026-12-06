import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

/**
 * Identidade do advogado monitorado por HMAC-SHA-256 com chave derivada POR TENANT (HKDF). A OAB tem espaço de busca
 * pequeno; um hash simples permitiria enumeração. Aqui, sem a chave mestra, o valor armazenado não é enumerável e o mesmo
 * número gera valores diferentes em escritórios diferentes. A OAB nunca é persistida, registrada em log nem devolvida.
 *
 * Chaveiro (variável `ADVOCATE_ID_KEYRING`, JSON): { "active": "k2", "keys": { "k1": "<base64>", "k2": "<base64>" }, "revoked": ["k1"] }
 *  - cada chave tem >= 32 bytes; o segredo vem do ambiente/gerenciador de segredos, NUNCA do repositório; não reutiliza SESSION_SECRET;
 *  - rotação: a chave nova vira `active`; as anteriores continuam válidas só para COMPARAR; quando uma publicação casa com uma
 *    linha de chave antiga, a linha é regravada com a chave ativa (o número vem da publicação, nunca é guardado);
 *  - perda/comprometimento: chave em `revoked` (ou ausente) não casa mais; as linhas dela deixam de identificar e exigem recadastro.
 * Sem chaveiro válido o recurso fica indisponível (falha fechada): a classificação resulta em "identidade não configurada".
 */
export const CANON_VERSION = 1;
const HKDF_INFO = Buffer.from("orion/advocate-id/v1");
const KEY_ID = /^[A-Za-z0-9_-]{1,32}$/;

export function normalizeUf(uf: unknown): string | null {
  if (typeof uf !== "string") return null;
  const u = uf.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(u) ? u : null;
}

/** Maiúsculas, sem pontuação e sem zeros à esquerda; aceita até 7 dígitos e um sufixo de letra. */
export function normalizeOab(oab: unknown): string | null {
  if (typeof oab !== "string" && typeof oab !== "number") return null;
  const raw = String(oab).toUpperCase().replace(/[^0-9A-Z]/g, "");
  const m = /^(\d{1,7})([A-Z]?)$/.exec(raw);
  if (!m) return null;
  const digits = m[1]!.replace(/^0+(?=\d)/, "");
  return digits === "0" ? null : `${digits}${m[2]}`;
}

export const oabHint = (normalizedOab: string): string => normalizedOab.slice(-3);

export class AdvocateKeyring {
  private constructor(
    private readonly keys: ReadonlyMap<string, Buffer>,
    readonly activeKeyId: string,
    private readonly revoked: ReadonlySet<string>,
  ) {}

  static create(keys: Record<string, Buffer>, activeKeyId: string, revoked: string[] = []): AdvocateKeyring {
    const map = new Map<string, Buffer>();
    for (const [id, key] of Object.entries(keys)) {
      if (!KEY_ID.test(id)) throw new Error("KEY_ID_INVALID");
      if (key.length < 32) throw new Error("KEY_TOO_SHORT");
      map.set(id, key);
    }
    const rev = new Set(revoked);
    if (!map.has(activeKeyId) || rev.has(activeKeyId)) throw new Error("ACTIVE_KEY_UNUSABLE");
    return new AdvocateKeyring(map, activeKeyId, rev);
  }

  isUsable(keyId: string): boolean {
    return this.keys.has(keyId) && !this.revoked.has(keyId);
  }

  /** HMAC-SHA-256 (hex) de `v1|UF|OAB` com a chave do tenant derivada da chave mestra `keyId`. */
  identity(tenantId: string, keyId: string, uf: string, normalizedOab: string): string {
    const master = this.keys.get(keyId);
    if (!master || this.revoked.has(keyId)) throw new Error("KEY_UNUSABLE");
    const tenantKey = Buffer.from(hkdfSync("sha256", master, Buffer.from(tenantId), HKDF_INFO, 32));
    return createHmac("sha256", tenantKey).update(`v${CANON_VERSION}|${uf}|${normalizedOab}`).digest("hex");
  }

  /** Chave derivada (HKDF) para um propósito específico de OUTRO módulo (ex.: identidade global e cifra da OAB no cadastro). A chave mestra nunca sai desta classe. */
  derive(keyId: string, purpose: string): Buffer {
    const master = this.keys.get(keyId);
    if (!master || this.revoked.has(keyId)) throw new Error("KEY_UNUSABLE");
    return Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), Buffer.from(purpose), 32));
  }
}

export function identitiesEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/** Aviso operacional (sem segredo): quando a gestão de vínculos está ligada mas o chaveiro não pode ser usado. */
export function keyringProblem(load: KeyringLoad, linksEnabled: boolean): { code: string; message: string } | null {
  if (!linksEnabled || load.status === "OK") return null;
  return load.status === "ABSENT"
    ? { code: "ADVOCATE_KEYRING_ABSENT", message: "PRAZOS_LINKS_ENABLED ligada sem ADVOCATE_ID_KEYRING: cadastro de advogado indisponível e identidade não configurada." }
    : { code: "ADVOCATE_KEYRING_INVALID", message: "ADVOCATE_ID_KEYRING inválido (formato, tamanho da chave ou chave ativa): recurso desligado. O conteúdo não é registrado." };
}

export type KeyringLoad = { keyring: AdvocateKeyring | null; status: "ABSENT" | "INVALID" | "OK" };

/** Nunca lança nem registra o segredo: configuração ausente ou inválida desliga o recurso (falha fechada). */
export function loadAdvocateKeyring(source: NodeJS.ProcessEnv = process.env): KeyringLoad {
  const raw = source.ADVOCATE_ID_KEYRING;
  if (!raw || !raw.trim()) return { keyring: null, status: "ABSENT" };
  try {
    const parsed = JSON.parse(raw) as { active?: unknown; keys?: Record<string, unknown>; revoked?: unknown };
    if (typeof parsed.active !== "string" || !parsed.keys || typeof parsed.keys !== "object") return { keyring: null, status: "INVALID" };
    const keys: Record<string, Buffer> = {};
    for (const [id, v] of Object.entries(parsed.keys)) {
      if (typeof v !== "string") return { keyring: null, status: "INVALID" };
      keys[id] = Buffer.from(v, "base64");
    }
    const revoked = Array.isArray(parsed.revoked) ? parsed.revoked.filter((x): x is string => typeof x === "string") : [];
    return { keyring: AdvocateKeyring.create(keys, parsed.active, revoked), status: "OK" };
  } catch {
    return { keyring: null, status: "INVALID" };
  }
}
