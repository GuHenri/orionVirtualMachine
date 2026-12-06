import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AdvocateKeyring, identitiesEqual, keyringProblem, loadAdvocateKeyring, normalizeOab, normalizeUf, oabHint } from "./advocate-identity";

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const k = () => randomBytes(32);

describe("normalização de UF e OAB", () => {
  it("UF: 2 letras, maiúsculas; o resto é inválido", () => {
    expect(normalizeUf(" df ")).toBe("DF");
    for (const v of ["D", "DFX", "1F", "", null, undefined, 5]) expect(normalizeUf(v as never), String(v)).toBeNull();
  });

  it("OAB: sem pontuação, maiúsculas, sem zeros à esquerda, até 7 dígitos e sufixo de letra opcional; consistente entre cadastro e comparação", () => {
    expect(normalizeOab("0021.461")).toBe("21461");
    expect(normalizeOab("21461")).toBe("21461");
    expect(normalizeOab(21461)).toBe("21461");
    expect(normalizeOab("12345a")).toBe("12345A");
    for (const v of ["", "abc", "00000", "12345678", "12-34-A-B", null, undefined, {}]) expect(normalizeOab(v as never), String(v)).toBeNull();
    expect(oabHint("7654321")).toBe("321");
  });
});

describe("HMAC da identidade", () => {
  const ring = AdvocateKeyring.create({ k1: k(), k2: k() }, "k1");

  it("é determinístico, hexadecimal de 64 caracteres e depende de tenant, chave, UF e OAB", () => {
    const base = ring.identity(T1, "k1", "DF", "21461");
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(ring.identity(T1, "k1", "DF", "21461")).toBe(base);
    expect(ring.identity(T2, "k1", "DF", "21461")).not.toBe(base); // isolamento por tenant
    expect(ring.identity(T1, "k2", "DF", "21461")).not.toBe(base); // versão de chave
    expect(ring.identity(T1, "k1", "SP", "21461")).not.toBe(base); // a UF faz parte da identidade
    expect(ring.identity(T1, "k1", "DF", "21462")).not.toBe(base);
  });

  it("não é o hash simples enumerável: sem a chave, o espaço de 1 a 7 dígitos não pode ser varrido para reverter o valor", () => {
    const target = ring.identity(T1, "k1", "DF", "21461");
    const plain = createHash("sha256").update(`${T1}|DF|21461`).digest("hex");
    expect(target).not.toBe(plain);
    // um atacante com o banco mas sem a chave tenta a fórmula simples sobre todo um espaço de OABs e não encontra o valor
    let found = false;
    for (let n = 1; n <= 30_000 && !found; n += 1) found = createHash("sha256").update(`${T1}|DF|${n}`).digest("hex") === target;
    expect(found).toBe(false);
  });

  it("comparação em tempo constante rejeita tamanhos diferentes e valores vazios", () => {
    const a = ring.identity(T1, "k1", "DF", "21461");
    expect(identitiesEqual(a, a)).toBe(true);
    expect(identitiesEqual(a, ring.identity(T1, "k1", "DF", "21462"))).toBe(false);
    expect(identitiesEqual(a, a.slice(2))).toBe(false);
    expect(identitiesEqual("", "")).toBe(false);
  });
});

describe("chaveiro: validação, revogação e falha fechada", () => {
  it("exige chaves de pelo menos 32 bytes, ids válidos e chave ativa utilizável", () => {
    expect(() => AdvocateKeyring.create({ k1: Buffer.alloc(31) }, "k1")).toThrow("KEY_TOO_SHORT");
    expect(() => AdvocateKeyring.create({ "k 1": k() }, "k 1")).toThrow("KEY_ID_INVALID");
    expect(() => AdvocateKeyring.create({ k1: k() }, "k9")).toThrow("ACTIVE_KEY_UNUSABLE");
    expect(() => AdvocateKeyring.create({ k1: k() }, "k1", ["k1"])).toThrow("ACTIVE_KEY_UNUSABLE");
  });

  it("chave revogada não é utilizável nem gera identidade; a ativa continua", () => {
    const ring = AdvocateKeyring.create({ k1: k(), k2: k() }, "k2", ["k1"]);
    expect(ring.isUsable("k1")).toBe(false);
    expect(ring.isUsable("k2")).toBe(true);
    expect(ring.isUsable("k3")).toBe(false);
    expect(() => ring.identity(T1, "k1", "DF", "1")).toThrow("KEY_UNUSABLE");
  });

  it("o objeto do chaveiro não expõe os bytes da chave ao ser serializado", () => {
    const key = k();
    const ring = AdvocateKeyring.create({ k1: key }, "k1");
    const dump = JSON.stringify(ring) + String(ring) + JSON.stringify(Object.getOwnPropertyNames(ring));
    expect(dump).not.toContain(key.toString("base64"));
    expect(dump).not.toContain(key.toString("hex"));
  });

  it("carregamento a partir do ambiente: ausente/ inválido desligam o recurso (nunca lançam nem registram o segredo)", () => {
    expect(loadAdvocateKeyring({})).toEqual({ keyring: null, status: "ABSENT" });
    expect(loadAdvocateKeyring({ ADVOCATE_ID_KEYRING: "   " })).toEqual({ keyring: null, status: "ABSENT" });
    for (const bad of ["{", "[]", "{\"active\":\"k1\"}", "{\"active\":\"k1\",\"keys\":{\"k1\":5}}", JSON.stringify({ active: "k1", keys: { k1: Buffer.alloc(8).toString("base64") } }), JSON.stringify({ active: "x", keys: { k1: k().toString("base64") } })]) {
      expect(loadAdvocateKeyring({ ADVOCATE_ID_KEYRING: bad }), bad).toEqual({ keyring: null, status: "INVALID" });
    }
    const ok = loadAdvocateKeyring({ ADVOCATE_ID_KEYRING: JSON.stringify({ active: "k2", keys: { k1: k().toString("base64"), k2: k().toString("base64") }, revoked: ["k1"] }) });
    expect(ok.status).toBe("OK");
    expect(ok.keyring!.activeKeyId).toBe("k2");
    expect(ok.keyring!.isUsable("k1")).toBe(false);
  });

  it("aviso operacional quando os vínculos estão ligados e o chaveiro está ausente ou inválido; sem aviso se desligados ou ok; o aviso nunca contém o conteúdo configurado", () => {
    const marker = "SEGREDO_MARCADOR_NAO_VAZAR";
    const bad = loadAdvocateKeyring({ ADVOCATE_ID_KEYRING: JSON.stringify({ active: "k1", keys: { k1: marker } }) });
    expect(keyringProblem(bad, true)).toMatchObject({ code: "ADVOCATE_KEYRING_INVALID" });
    expect(JSON.stringify(keyringProblem(bad, true))).not.toContain(marker);
    expect(keyringProblem(loadAdvocateKeyring({}), true)).toMatchObject({ code: "ADVOCATE_KEYRING_ABSENT" });
    expect(keyringProblem(bad, false)).toBeNull();
    expect(keyringProblem(loadAdvocateKeyring({ ADVOCATE_ID_KEYRING: JSON.stringify({ active: "k1", keys: { k1: k().toString("base64") } }) }), true)).toBeNull();
  });

  it("não reaproveita SESSION_SECRET: o chaveiro só lê a própria variável", () => {
    expect(loadAdvocateKeyring({ SESSION_SECRET: "x".repeat(64) } as NodeJS.ProcessEnv)).toEqual({ keyring: null, status: "ABSENT" });
  });
});
