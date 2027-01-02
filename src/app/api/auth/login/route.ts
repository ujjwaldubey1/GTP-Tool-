import { handleLoginRequest } from "../../../../lib/auth/http";

export async function POST(request: Request) {
  return handleLoginRequest(request);
}
