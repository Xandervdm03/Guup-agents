const TWILIO_ACCOUNT_SID = process.env.TWILIO_ACCOUNT_SID!;
const TWILIO_AUTH_TOKEN  = process.env.TWILIO_AUTH_TOKEN!;

export async function sendWhatsAppMessage(
  to: string,
  from: string,
  body: string
): Promise<{ sid: string }> {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`;

  const params = new URLSearchParams();
  params.append('To',   to.startsWith('whatsapp:') ? to   : `whatsapp:${to}`);
  params.append('From', from.startsWith('whatsapp:') ? from : `whatsapp:${from}`);
  params.append('Body', body);

  const credentials = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString('base64');

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Authorization': `Basic ${credentials}`,
    },
    body: params.toString(),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Twilio send failed (${res.status}): ${err}`);
  }

  const json = await res.json() as { sid: string };
  console.log(`[TWILIO] Sent to=${to} sid=${json.sid}`);
  return { sid: json.sid };
}

export function validateTwilioSignature(
  signature: string,
  url: string,
  params: Record<string, string>
): boolean {
  if (process.env.SKIP_TWILIO_VALIDATION === 'true') {
    console.warn('[TWILIO] Signature validation SKIPPED (dev mode)');
    return true;
  }

  const sortedKeys = Object.keys(params).sort();
  const toSign = url + sortedKeys.map((k) => `${k}${params[k]}`).join('');

  const crypto = require('crypto') as typeof import('crypto');
  const expectedSig = crypto
    .createHmac('sha1', TWILIO_AUTH_TOKEN)
    .update(toSign)
    .digest('base64');

  return expectedSig === signature;
}
