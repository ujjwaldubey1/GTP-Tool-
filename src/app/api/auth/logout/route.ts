import { handleLogoutRequest } from "../../../../lib/auth/http";

export async function POST() {
  return handleLogoutRequest();
}
