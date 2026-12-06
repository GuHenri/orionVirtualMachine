import { forwardLab } from "../forward";

export async function POST(req: Request) {
  return forwardLab(req, "jurisprudencia/pesquisa");
}
