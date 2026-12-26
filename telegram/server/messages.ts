import { makeBrake, take } from "./desk";
import { desk, version } from "./live";

/** POST /api/messages: "tell me when this money is there". Answers with a number and no words. */
const isAllowed = makeBrake();

export async function POST(request: Request): Promise<Response> {
  return new Response(null, { status: await take(await request.text(), desk(), isAllowed) });
}

/** Which version is live. An older one asks before every look. */
export const GET = (): Response => new Response(version);
