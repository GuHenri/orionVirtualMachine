import { forwardLabGet } from "../forward";

export async function GET(req: Request) {
  return forwardLabGet(req, "explorador");
}
