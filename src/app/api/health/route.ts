import { handleHealthRequest } from "../../../lib/production/http";

export async function GET(request: Request) {
  // Reading the request keeps this route dynamic.
  void request.headers;
  return handleHealthRequest();
}
