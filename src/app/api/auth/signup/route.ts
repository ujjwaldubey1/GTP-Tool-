import { handleSignupRequest } from "../../../../lib/auth/http";

export async function POST(request: Request) {
  return handleSignupRequest(request);
}
