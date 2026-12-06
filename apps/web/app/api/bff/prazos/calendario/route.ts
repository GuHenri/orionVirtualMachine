import { forwardPrazosGet } from "../forward";

export async function GET(req: Request) {
  return forwardPrazosGet(req, "/calendario");
}
