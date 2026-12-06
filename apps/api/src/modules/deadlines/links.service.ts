import { ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import type { Pole } from "@juridico-ia/domain";
import type { Principal } from "@juridico-ia/security";
import type pg from "pg";
import { withTenantTx } from "../../database/pool";
import { insertAudit } from "../platform/audit/audit.repository";
import { AdvocateKeyring, CANON_VERSION, identitiesEqual, normalizeOab, normalizeUf, oabHint } from "./advocate-identity";
import { maskProcessNumber } from "./deadlines.service";

/**
 * Vínculos de prazos: advogado monitorado (identidade por HMAC, sem OAB) e polo representado (declaração HUMANA).
 * Nada aqui confirma prazos, comprova habilitação ou concede leitura de processos. A auditoria registra só ids, polo, UF
 * e a máscara do processo; nunca OAB nem número completo (D-021/D-022).
 */
export type AdvocateView = { id: string; uf: string; oabHint: string; status: "ACTIVE" | "INACTIVE"; origem: "HUMAN"; criadoEm: string };
export type RepresentationView = {
  id: string; processo: { mascara: string }; advogadoId: string; polo: Pole; status: "ACTIVE" | "SUPERSEDED" | "WITHDRAWN"; origem: "HUMAN";
  /** Sempre false: declaração humana não comprova habilitação nem representação nos autos. */
  comprovaHabilitacao: false; declaradoEm: string;
};

type AdvRow = { id: string; uf: string; oab_hint: string; status: "ACTIVE" | "INACTIVE"; created_at: Date; identity_hmac: string; key_id: string };
type RepRow = { id: string; process_number: string; advocate_id: string; pole: Pole; status: "ACTIVE" | "SUPERSEDED" | "WITHDRAWN"; declared_at: Date };

const advView = (r: AdvRow): AdvocateView => ({ id: r.id, uf: r.uf, oabHint: `••${r.oab_hint}`, status: r.status, origem: "HUMAN", criadoEm: r.created_at.toISOString() });
const repView = (r: RepRow): RepresentationView => ({ id: r.id, processo: { mascara: maskProcessNumber(r.process_number) }, advogadoId: r.advocate_id, polo: r.pole, status: r.status, origem: "HUMAN", comprovaHabilitacao: false, declaradoEm: r.declared_at.toISOString() });

export type PublicationResolution = { matched: boolean | null; declaredPole: Pole | null; poleConflict: boolean; rekeyed: number; matchedAdvocateIds: string[] };

export class AdvocateLinksService {
  constructor(private readonly pool: pg.Pool, private readonly keyring: AdvocateKeyring | null) {}

  /** Chave ausente/inválida: o recurso não funciona (falha fechada) e a classificação cai em "identidade não configurada". */
  private requireKeyring(): AdvocateKeyring {
    if (!this.keyring) throw new ServiceUnavailableException({ code: "IDENTITY_KEY_UNAVAILABLE", message: "Chaveiro de identidade não configurado: cadastro de advogado indisponível." });
    return this.keyring;
  }

  async declareAdvocate(principal: Principal, input: { uf: string; numeroOab: string }): Promise<AdvocateView> {
    const keyring = this.requireKeyring();
    const uf = normalizeUf(input.uf);
    const oab = normalizeOab(input.numeroOab);
    if (!uf || !oab) throw new ConflictException({ code: "VALIDATION_ERROR", message: "UF ou OAB inválida." });
    const hmac = keyring.identity(principal.tenantId, keyring.activeKeyId, uf, oab);
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const ins = await client.query<AdvRow>(
        `INSERT INTO monitored_advocates (tenant_id, uf, identity_hmac, key_id, canon_version, oab_hint, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING
         RETURNING id, uf, oab_hint, status, created_at, identity_hmac, key_id`,
        [principal.tenantId, uf, hmac, keyring.activeKeyId, CANON_VERSION, oabHint(oab), principal.userId],
      );
      const row = ins.rows[0];
      if (!row) throw new ConflictException({ code: "ALREADY_EXISTS", message: "Este advogado já está cadastrado e ativo." });
      await this.audit(client, principal, "deadline.link.advocate_declared", "monitored_advocate", { advogadoId: row.id, uf });
      return advView(row);
    });
  }

  async listAdvocates(principal: Principal): Promise<{ itens: AdvocateView[] }> {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const r = await client.query<AdvRow>(`SELECT id, uf, oab_hint, status, created_at, identity_hmac, key_id FROM monitored_advocates WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100`, [principal.tenantId]);
      return { itens: r.rows.map(advView) };
    });
  }

  async deactivateAdvocate(principal: Principal, id: string, reason: "SUBSTITUIDO" | "CADASTRO_INCORRETO" | "NAO_MONITORADO_MAIS"): Promise<AdvocateView> {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const cur = (await client.query<AdvRow>(`SELECT id, uf, oab_hint, status, created_at, identity_hmac, key_id FROM monitored_advocates WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, principal.tenantId])).rows[0];
      if (!cur) throw this.notFound();
      if (cur.status !== "ACTIVE") throw new ConflictException({ code: "ALREADY_INACTIVE", message: "Advogado já desativado." });
      const upd = await client.query<AdvRow>(
        `UPDATE monitored_advocates SET status='INACTIVE', deactivated_by=$3, deactivated_at=now(), deactivation_reason=$4 WHERE id=$1 AND tenant_id=$2
         RETURNING id, uf, oab_hint, status, created_at, identity_hmac, key_id`,
        [id, principal.tenantId, principal.userId, reason],
      );
      // Vínculos ativos deste advogado são encerrados (histórico preservado): sem evidência de vínculo, nada é classificado por ele.
      const ended = await client.query(
        `UPDATE process_representations SET status='WITHDRAWN', ended_by=$3, ended_at=now(), end_reason='ADVOGADO_DESATIVADO' WHERE advocate_id=$1 AND tenant_id=$2 AND status='ACTIVE'`,
        [id, principal.tenantId, principal.userId],
      );
      await this.audit(client, principal, "deadline.link.advocate_deactivated", "monitored_advocate", { advogadoId: id, motivo: reason, vinculosEncerrados: ended.rowCount ?? 0 });
      return advView(upd.rows[0]!);
    });
  }

  async declareRepresentation(principal: Principal, input: { numeroProcesso: string; advogadoId: string; polo: Pole }): Promise<RepresentationView> {
    await this.denyIfRestricted(principal, input.numeroProcesso);
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const adv = (await client.query<{ status: string }>(`SELECT status FROM monitored_advocates WHERE id=$1 AND tenant_id=$2`, [input.advogadoId, principal.tenantId])).rows[0];
      if (!adv) throw this.notFound();
      if (adv.status !== "ACTIVE") throw new ConflictException({ code: "ADVOCATE_INACTIVE", message: "Advogado desativado: cadastre-o novamente." });
      const ins = await client.query<RepRow>(
        `INSERT INTO process_representations (tenant_id, process_number, advocate_id, pole, declared_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING
         RETURNING id, process_number, advocate_id, pole, status, declared_at`,
        [principal.tenantId, input.numeroProcesso, input.advogadoId, input.polo, principal.userId],
      );
      const row = ins.rows[0];
      if (!row) throw new ConflictException({ code: "ALREADY_EXISTS", message: "Já existe um vínculo ativo para este processo e advogado; use a correção." });
      await this.audit(client, principal, "deadline.link.representation_declared", "process_representation", { vinculoId: row.id, polo: row.pole, processo: maskProcessNumber(row.process_number) });
      return repView(row);
    });
  }

  async correctRepresentation(principal: Principal, id: string, polo: Pole): Promise<RepresentationView> {
    const target = await withTenantTx(this.pool, principal.tenantId, async (c) => (await c.query<{ process_number: string }>(`SELECT process_number FROM process_representations WHERE id=$1 AND tenant_id=$2`, [id, principal.tenantId])).rows[0]);
    if (target) await this.denyIfRestricted(principal, target.process_number);
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const cur = (await client.query<RepRow>(`SELECT id, process_number, advocate_id, pole, status, declared_at FROM process_representations WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, principal.tenantId])).rows[0];
      if (!cur) throw this.notFound();
      if (cur.status !== "ACTIVE") throw new ConflictException({ code: "ALREADY_ENDED", message: "Vínculo já encerrado." });
      if (cur.pole === polo) throw new ConflictException({ code: "NO_CHANGE", message: "O polo informado é o mesmo do vínculo atual." });
      await client.query(`UPDATE process_representations SET status='SUPERSEDED', ended_by=$3, ended_at=now(), end_reason='CORRIGIDO' WHERE id=$1 AND tenant_id=$2`, [id, principal.tenantId, principal.userId]);
      const ins = await client.query<RepRow>(
        `INSERT INTO process_representations (tenant_id, process_number, advocate_id, pole, declared_by, supersedes_id) VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING id, process_number, advocate_id, pole, status, declared_at`,
        [principal.tenantId, cur.process_number, cur.advocate_id, polo, principal.userId, id],
      );
      await this.audit(client, principal, "deadline.link.representation_corrected", "process_representation", { vinculoId: ins.rows[0]!.id, substituiu: id, de: cur.pole, para: polo, processo: maskProcessNumber(cur.process_number) });
      return repView(ins.rows[0]!);
    });
  }

  async withdrawRepresentation(principal: Principal, id: string, reason: "DECLARACAO_INCORRETA" | "REPRESENTACAO_ENCERRADA"): Promise<RepresentationView> {
    // RF09 (minimização): retirar é PERMITIDO mesmo com o processo sob sigilo. Retirar só reduz o processamento; travar
    // congelaria um vínculo declarado antes de o sigilo ser conhecido, que continuaria marcando as publicações sigilosas
    // como do escritório (a única saída seria desativar o advogado inteiro). Declarar/corrigir/reclassificar seguem negados.
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const cur = (await client.query<RepRow>(`SELECT id, process_number, advocate_id, pole, status, declared_at FROM process_representations WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, principal.tenantId])).rows[0];
      if (!cur) throw this.notFound();
      if (cur.status !== "ACTIVE") throw new ConflictException({ code: "ALREADY_ENDED", message: "Vínculo já encerrado." });
      const sig = (await client.query<{ sigilo_level: number | null }>(`SELECT sigilo_level FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2`, [principal.tenantId, cur.process_number])).rows[0]?.sigilo_level;
      const upd = await client.query<RepRow>(
        `UPDATE process_representations SET status='WITHDRAWN', ended_by=$3, ended_at=now(), end_reason=$4 WHERE id=$1 AND tenant_id=$2 RETURNING id, process_number, advocate_id, pole, status, declared_at`,
        [id, principal.tenantId, principal.userId, reason],
      );
      await this.audit(client, principal, "deadline.link.representation_withdrawn", "process_representation", { vinculoId: id, motivo: reason, processo: maskProcessNumber(cur.process_number), sigilo: typeof sig === "number" && sig > 0 });
      return repView(upd.rows[0]!);
    });
  }

  async listRepresentations(principal: Principal, filter: { processo?: string }): Promise<{ itens: RepresentationView[] }> {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const r = await client.query<RepRow>(
        `SELECT id, process_number, advocate_id, pole, status, declared_at FROM process_representations WHERE tenant_id=$1 AND ($2::text IS NULL OR process_number=$2) ORDER BY declared_at DESC LIMIT 100`,
        [principal.tenantId, filter.processo ?? null],
      );
      return { itens: r.rows.map(repView) };
    });
  }

  /**
   * Usado na ingestão (mesma transação). Compara cada advogado da publicação com as identidades ATIVAS do tenant. O número da
   * OAB vem da publicação, é usado só em memória e nunca é persistido. `matched: null` = identidade não configurada.
   * Linha com chave antiga que casa é re-chaveada com a chave ativa (rotação sem guardar a OAB).
   */
  async resolveForPublication(client: pg.PoolClient, tenantId: string, processNumber: string, advocates: { uf: string; oab: string }[]): Promise<PublicationResolution> {
    if (!this.keyring) return { matched: null, declaredPole: null, poleConflict: false, rekeyed: 0, matchedAdvocateIds: [] };
    const keyring = this.keyring;
    const rows = (await client.query<AdvRow>(`SELECT id, uf, oab_hint, status, created_at, identity_hmac, key_id FROM monitored_advocates WHERE tenant_id=$1 AND status='ACTIVE'`, [tenantId])).rows;
    const usable = rows.filter((r) => keyring.isUsable(r.key_id));
    if (usable.length === 0) return { matched: null, declaredPole: null, poleConflict: false, rekeyed: 0, matchedAdvocateIds: [] };
    const candidates = advocates.map((a) => ({ uf: normalizeUf(a.uf), oab: normalizeOab(a.oab) })).filter((a): a is { uf: string; oab: string } => a.uf !== null && a.oab !== null);
    const matchedIds: string[] = [];
    let rekeyed = 0;
    for (const row of usable) {
      for (const c of candidates) {
        if (c.uf !== row.uf) continue;
        if (!identitiesEqual(keyring.identity(tenantId, row.key_id, c.uf, c.oab), row.identity_hmac)) continue;
        matchedIds.push(row.id);
        if (row.key_id !== keyring.activeKeyId) {
          await client.query(`UPDATE monitored_advocates SET identity_hmac=$3, key_id=$4, canon_version=$5, rekeyed_at=now() WHERE id=$1 AND tenant_id=$2`, [row.id, tenantId, keyring.identity(tenantId, keyring.activeKeyId, c.uf, c.oab), keyring.activeKeyId, CANON_VERSION]);
          await insertAudit(client, { tenantId, actorUserId: null, action: "deadline.link.advocate_rekeyed", entity: "monitored_advocate", result: "SUCCESS", origin: "system", metadata: { advogadoId: row.id, deChave: row.key_id, paraChave: keyring.activeKeyId } });
          rekeyed += 1;
        }
        break;
      }
    }
    if (matchedIds.length === 0) return { matched: false, declaredPole: null, poleConflict: false, rekeyed, matchedAdvocateIds: [] };
    const reps = (await client.query<{ pole: Pole }>(`SELECT pole FROM process_representations WHERE tenant_id=$1 AND process_number=$2 AND status='ACTIVE' AND advocate_id = ANY($3::uuid[])`, [tenantId, processNumber, matchedIds])).rows;
    const poles = [...new Set(reps.map((r) => r.pole))];
    return { matched: true, declaredPole: poles.length === 1 ? poles[0]! : null, poleConflict: poles.length > 1, rekeyed, matchedAdvocateIds: matchedIds };
  }

  /** Número do processo de um vínculo do próprio tenant (404 se não existir ou for de outro tenant). Uso interno da reclassificação. */
  async processOfRepresentation(principal: Principal, id: string): Promise<string> {
    const r = await withTenantTx(this.pool, principal.tenantId, async (c) => (await c.query<{ process_number: string }>(`SELECT process_number FROM process_representations WHERE id=$1 AND tenant_id=$2`, [id, principal.tenantId])).rows[0]);
    if (!r) throw this.notFound();
    return r.process_number;
  }

  /** Em transação PRÓPRIA: a negação é auditada e confirmada antes do erro (um rollback não pode apagar a trilha). */
  private async denyIfRestricted(principal: Principal, processNumber: string): Promise<void> {
    const restricted = await withTenantTx(this.pool, principal.tenantId, async (client) => {
      const r = await client.query<{ sigilo_level: number | null }>(`SELECT sigilo_level FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2`, [principal.tenantId, processNumber]);
      const level = r.rows[0]?.sigilo_level;
      if (level === undefined || level === null || level <= 0) return false;
      await insertAudit(client, { tenantId: principal.tenantId, actorUserId: principal.userId, action: "deadline.link.denied_sigilo", entity: "process_representation", result: "DENIED", origin: "api", metadata: {} });
      return true;
    });
    if (restricted) throw new ForbiddenException({ code: "SIGILO_RESTRICTED", message: "Processo sob segredo de justiça: vínculo não permitido (RF09)." });
  }

  private notFound() {
    return new NotFoundException({ code: "NOT_FOUND", message: "Registro não encontrado." });
  }

  private audit(client: pg.PoolClient, principal: Principal, action: string, entity: string, metadata: Record<string, unknown>): Promise<unknown> {
    return insertAudit(client, { tenantId: principal.tenantId, actorUserId: principal.userId, action, entity, result: "SUCCESS", origin: "api", metadata });
  }
}
