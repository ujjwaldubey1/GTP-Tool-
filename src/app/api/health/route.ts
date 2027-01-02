import { getStore } from "../../../lib/db";
import { handleHealthRequest } from "../../../lib/production/http";
import { applyActiveWorkspaceFromCookie } from "../../../lib/workspace/context";

export async function GET(request: Request) {
  // Reading the request keeps this route dynamic.
  void request.headers;
  getStore();
  await applyActiveWorkspaceFromCookie();
  return handleHealthRequest();
}
