import { NextRequest, NextResponse } from 'next/server';
import { validateTwilioSignature, sendWhatsAppMessage } from '@/lib/twilio';
import { runAgent } from '@/lib/agent';
import { TwilioInboundWebhook } from '@/types';

export async function POST(req: NextRequest) {
  let body: TwilioInboundWebhook;
  try {
    const formData = await req.formData();
    body = Object.fromEntries(formData.entries()) as unknown as TwilioInboundWebhook;
  } catch {
    return new NextResponse('Bad Request', { status: 400 });
  }

  const { MessageSid, From, To, Body: messageBody, MediaUrl0 } = body;
  console.log(`[WHATSAPP] IN sid=${MessageSid} from=${From} body="${messageBody?.slice(0, 80)}"`);

  const signature = req.headers.get('x-twilio-signature') ?? '';
  const webhookUrl = process.env.TWILIO_WEBHOOK_URL!;
  const allParams = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, String(v)]));

  if (!validateTwilioSignature(signature, webhookUrl, allParams)) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  const customerPhone = From.replace('whatsapp:', '');

  try {
    const output = await runAgent({
      customerPhone,
      inboundNumber: To,
      messageSid: MessageSid,
      messageBody: messageBody ?? '',
      mediaUrl: MediaUrl0,
    });

    if (output.reply) {
      await sendWhatsAppMessage(From, To, output.reply);
      console.log(`[WHATSAPP] OUT handover=${output.handoverTriggered} priority=${output.priority}`);
    }
  } catch (err) {
    console.error('[WHATSAPP] Error:', err);
    const fallback = "Sorry, we're having a technical issue. Please try again in a moment. 🙏";
    try {
      await sendWhatsAppMessage(From, To, fallback);
    } catch {}
  }

  return new NextResponse('', { status: 200 });
}

export const runtime = 'nodejs';
