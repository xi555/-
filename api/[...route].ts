import type { IncomingMessage, ServerResponse } from 'http';
import { vercelApiHandler } from './_handler.ts';

export default function handler(
  req: IncomingMessage & { url?: string },
  res: ServerResponse
): Promise<void> {
  return vercelApiHandler(req, res);
}
