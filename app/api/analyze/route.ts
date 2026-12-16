import { getCase } from '@/lib/catalog';
import { runPipeline } from '@/lib/pipeline';
import type { Doc, PipelineEvent } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// 4 model calls in sequence. Vercel Fluid compute allows up to 300s on all plans.
export const maxDuration = 300;

export async function POST(req: Request) {
  const body = (await req.json()) as { clientId: string; caseId?: string; documents?: Doc[]; liveCnpj?: string };
  const caseFile = body.caseId ? getCase(body.caseId) : undefined;

  const stream = new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder();
      const emit = (e: PipelineEvent) => controller.enqueue(enc.encode(JSON.stringify(e) + '\n'));
      try {
        await runPipeline(
          { clientId: body.clientId, caseFile, documents: body.documents, liveCnpj: body.liveCnpj?.trim() || undefined },
          emit
        );
      } catch (e) {
        emit({ type: 'error', message: (e as Error).message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
  });
}

export async function GET() {
  return Response.json({ ok: true, mock: !process.env.ANTHROPIC_API_KEY, model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5' });
}
