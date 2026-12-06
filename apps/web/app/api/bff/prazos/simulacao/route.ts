import { forwardPrazosPost } from "../forward";

export async function POST(req: Request) {
  return forwardPrazosPost(req, "/simulacao");
}
