import { handleMeRequest } from "../../../../lib/auth/http";

export async function GET() {
  return handleMeRequest();
}
