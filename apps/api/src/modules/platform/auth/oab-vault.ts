import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import type { AdvocateKeyring } from "../../deadlines/advocate-identity";

/**
 * Identidade global e cifra temporária da OAB, ambas derivadas (HKDF) do chaveiro existente (ADVOCATE_ID_KEYRING): nenhum
 * segredo novo. O HMAC GLOBAL permite achar a mesma inscrição reivindicada em escritórios diferentes (o HMAC por tenant não
 * permite). A cifra (AES-256-GCM) só existe para o revisor consultar o cadastro oficial e para a descoberta do titular verificado.
 */
const GLOBAL_PURPOSE = "orion/oab-global/v1";
const CIPHER_PURPOSE = "orion/oab-cipher/v1";

export class OabVault {
  constructor(private readonly keyring: AdvocateKeyring) {}

  get activeKeyId(): string {
    return this.keyring.activeKeyId;
  }

  globalHmac(uf: string, oab: string, keyId = this.keyring.activeKeyId): string {
    return createHmac("sha256", this.keyring.derive(keyId, GLOBAL_PURPOSE)).update(`v1|${uf}|${oab}`).digest("hex");
  }

  seal(oab: string): { keyId: string; cipher: string } {
    const keyId = this.keyring.activeKeyId;
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.keyring.derive(keyId, CIPHER_PURPOSE), iv);
    c.setAAD(Buffer.from(keyId));
    const ct = Buffer.concat([c.update(oab, "utf8"), c.final()]);
    return { keyId, cipher: [iv, c.getAuthTag(), ct].map((b) => b.toString("base64url")).join(".") };
  }

  /** Nulo se a chave foi revogada/ausente ou o conteúdo foi adulterado (nunca lança com detalhes). */
  open(keyId: string, cipher: string): string | null {
    try {
      if (!this.keyring.isUsable(keyId)) return null;
      const [iv, tag, ct] = cipher.split(".").map((p) => Buffer.from(p, "base64url"));
      if (!iv || !tag || !ct) return null;
      const d = createDecipheriv("aes-256-gcm", this.keyring.derive(keyId, CIPHER_PURPOSE), iv);
      d.setAAD(Buffer.from(keyId));
      d.setAuthTag(tag);
      return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
    } catch {
      return null;
    }
  }
}
