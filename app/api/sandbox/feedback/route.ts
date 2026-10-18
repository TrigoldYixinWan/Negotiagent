import { getBindings } from '@/db/bindings';
import { authorizeSandbox } from '@/lib/sandbox/access';
import { toOptimizerFeedback } from '@/lib/sandbox/feedback';
import { D1ResearchStore } from '@/lib/sandbox/d1-store';

export const runtime = 'edge';
export async function GET(request: Request) {
  const { db, runtime } = getBindings();
  const denied = await authorizeSandbox(request, runtime, 'optimizer');
  if (denied) return denied;
  const id = new URL(request.url).searchParams.get('runId');
  if (!id)
    return Response.json({ error: 'Run ID is required.' }, { status: 400 });
  try {
    const mode =
      new URL(request.url).searchParams.get('mode') === 'final-evaluation'
        ? 'final-evaluation'
        : 'development';
    const run = await new D1ResearchStore(db).getRun(id, mode);
    if (!run)
      return Response.json({ error: 'Run not found.' }, { status: 404 });
    return Response.json(toOptimizerFeedback(run.report), {
      headers: { 'cache-control': 'no-store' },
    });
  } catch {
    return Response.json(
      { error: 'This run requires explicit final-evaluation mode.' },
      { status: 403 },
    );
  }
}
