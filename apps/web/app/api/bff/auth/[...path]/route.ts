import { forwardAuth } from "../../../../../lib/bff";

type Ctx = { params: Promise<{ path: string[] }> };

export async function GET(req: Request, ctx: Ctx) {
  return forwardAuth(req, "GET", (await ctx.params).path.join("/"));
}

export async function POST(req: Request, ctx: Ctx) {
  return forwardAuth(req, "POST", (await ctx.params).path.join("/"));
}
