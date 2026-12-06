import { BadRequestException, Controller, ForbiddenException, Get, Inject, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import type pg from "pg";
import { z } from "zod";
import type { AuthGuard } from "../auth/auth-guard";
import { denyIfUnauthorized } from "../authorization/authorization.service";
import { searchTerms, type ProcessSearchService, type SearchScope } from "./search.service";

/** Quais fontes estão ligadas neste ambiente (os mesmos interruptores dos módulos de origem). */
export type SearchSources = SearchScope;

const query = z.object({ q: z.string().trim().min(2).max(120) });

/**
 * Pesquisa em processos (somente leitura). O tenant sai SEMPRE da sessão. Cada fonte respeita o interruptor do módulo de
 * origem e a capability que já a protege: prazos (`deadline:create`) e análises (`ai:generate`). O termo pesquisado não é logado.
 */
@Controller("pesquisa")
export class SearchController {
  constructor(
    @Inject("AUTH_GUARD") private readonly guard: AuthGuard,
    @Inject("PG_POOL") private readonly pool: pg.Pool,
    @Inject("SEARCH_SOURCES") private readonly sources: SearchSources,
    @Inject("SEARCH_SERVICE") private readonly service: ProcessSearchService,
  ) {}

  @Get()
  async search(@Query() raw: unknown, @Req() req: Request) {
    const { principal } = await this.guard.tenant(req);
    if (!this.sources.prazos && !this.sources.analises) {
      throw new ForbiddenException({ code: "SEARCH_DISABLED", message: "Pesquisa indisponível: os módulos de prazos e de análise estão desligados neste ambiente." });
    }
    const scope: SearchScope = {
      prazos: this.sources.prazos && principal.capabilities.includes("deadline:create"),
      analises: this.sources.analises && principal.capabilities.includes("ai:generate"),
    };
    if (!scope.prazos && !scope.analises) await denyIfUnauthorized(this.pool, principal, this.sources.prazos ? "deadline:create" : "ai:generate", "process_search");
    const parsed = query.safeParse(raw);
    const terms = parsed.success ? searchTerms(parsed.data.q) : [];
    if (terms.length === 0) throw new BadRequestException({ code: "VALIDATION_ERROR", message: "Digite ao menos 2 caracteres (máximo 120)." });
    return this.service.search(principal, terms, scope);
  }
}
