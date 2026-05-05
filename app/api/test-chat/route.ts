import { NextRequest, NextResponse } from 'next/server';
import { runAgent } from '@/lib/agent';

export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    return new NextResponse('Not Found', { status: 404 });
  }

  const { phone, message } = await req.json() as { phone: string; message: string };

  if (!phone || !message) {
    return NextResponse.json({ error: 'phone and message required' }, { status: 400 });
  }

  try {
    const output = await runAgent({
      customerPhone: phone,
      inboundNumber: 'whatsapp:+27103001234',
      messageSid: `TEST_${Date.now()}`,
      messageBody: message,
    });

    return NextResponse.json({
      reply: output.reply,
      handoverTriggered: output.handoverTriggered,
      priority: output.priority,
      debug: output.debugMeta,
    });
  } catch (err) {
    console.error('[TEST-CHAT] Error:', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
