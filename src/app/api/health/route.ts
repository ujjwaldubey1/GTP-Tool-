import { handleHealthRequest } from "../../../lib/production/http";
import { applyActiveWorkspaceFromCookie } from "../../../lib/workspace/context";

export async function GET(request: Request) {
  // Reading the request keeps this route dynamic.
  void request.headers;
  await applyActiveWorkspaceFromCookie();
  return handleHealthRequest();
}
