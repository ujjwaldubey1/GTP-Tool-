import { after } from "next/server";
import { handleInboundRequest } from "../../../lib/inbound/http";

export async function POST(request: Request) {
  return handleInboundRequest(request, (task) => after(task));
}
