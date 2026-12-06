import { forwardAdmin } from "../../../../../lib/bff";

type Ctx = { params: Promise<{ path: string[] }> };

export async function GET(req: Request, ctx: Ctx) {
  return forwardAdmin(req, "GET", (await ctx.params).path);
}

export async function POST(req: Request, ctx: Ctx) {
  return forwardAdmin(req, "POST", (await ctx.params).path);
}
