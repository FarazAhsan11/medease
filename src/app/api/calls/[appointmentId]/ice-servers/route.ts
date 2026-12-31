import { getCallIceServers } from "@/features/video-call/data/call-ice-servers";

// CALL-03. A route rather than a Server Action: those run one at a time, so a
// stalled request would hold up the next, and the browser couldn't cancel it.
export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/calls/[appointmentId]/ice-servers">,
) {
  const { appointmentId } = await params;
  return Response.json(await getCallIceServers(appointmentId), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
