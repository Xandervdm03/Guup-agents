import { generateText, tool } from 'ai';
import { anthropic } from '@ai-sdk/anthropic';
import { z } from 'zod';
import { supabase } from '@/lib/supabase/client';
import {
  getStateSummary,
  getOrCreateActiveDraft,
  getOrCreateGatheringItem,
  updateItemFields,
  resolveProductFields,
  getMissingFields,
  completeAndHandoff,
} from '@/lib/tools';
import { AgentInput, AgentOutput, Language, FlowType } from '@/types';

const PLEASANTRY_PATTERNS = [
  /^(thanks?|thank you|thx|dankie|baie dankie|cheers|ok|okay|oki|cool|got it|perfect|great|awesome|sure|noted)[\s!.]*$/i,
  /^(👍|🙏|✅|😊|🤝)$/,
];

const PRINTING_TRIGGER_PATTERNS = [
  /\b(print|printing|copies|flyers|business cards|banners|stickers|canvas|t-?shirts?|mugs?|laminat|binding|design|logo)\b/i,
  /\b(druk|drukwerk|visitekaartjies?|spandoeke?|plakkate?|doek|ontwerp)\b/i,
];

function isDirectStaffMessage(text: string): boolean {
  // Greeting followed by a known staff name, variant, or initial
  return /^(?:good\s+morning|good\s+day|morning|hi|hello|hey|howzit|goeie\s*m[oô]re|goeie\s*dag|goeiedag|goeiemôre|hallo|haai)\s+(?:jacques|jacque|jacq|jaque|jakes|jackus|surika{1,2}|surica|surrika|j)[\s!.?]*$/i.test(text.trim());
}

function isHumanNeededMessage(text: string): boolean {
  const t = text.trim().toLowerCase();
  return /i'?m?\s+not\s+sure|not\s+sure|i\s+don'?t\s+know|you\s+decide|whatever\s+you\s+recommend|what\s+do\s+you\s+recommend|what\s+size\s+is\s+best|please\s+call\s+me|can\s+someone\s+help|talk\s+to\s+a\s+person|ek\s+is\s+nie\s+seker\s+nie|nie\s+seker\s+nie|weet\s+nie|jy\s+besluit|jy\s+kies|kan\s+iemand\s+my\s+help|bel\s+my\s+asseblief/.test(t);
}

function isPleasantry(text: string): boolean {
  return PLEASANTRY_PATTERNS.some(p => p.test(text.trim()));
}

function isPrintingInquiry(text: string): boolean {
  return PRINTING_TRIGGER_PATTERNS.some(p => p.test(text));
}

function detectLanguage(text: string): Language {
  const afGreetings = /\b(goeie\s*dag|goeiedag|goeie\s*m[oô]re|goeie\s*middag|goeie\s*naand)\b/i;
  const afWords = /\b(ek|jy|ons|hulle|wil|het|is|van|en|die|'n|wat|hoe|wanneer|nodig|soek|benodig|asseblief)\b/i;
  return (afGreetings.test(text) || afWords.test(text)) ? 'af' : 'en';
}

async function ensureConversation(customerPhone: string, language: Language): Promise<string> {
  const { data: existing } = await supabase
    .from('conversations')
    .select('id')
    .eq('customer_phone', customerPhone)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing) return existing.id;

  const { data: created, error } = await supabase
    .from('conversations')
    .insert({ customer_phone: customerPhone, conversation_status: 'new', language, message_count: 0 })
    .select('id')
    .single();

  if (error || !created) throw new Error(`ensureConversation: ${error?.message}`);
  return created.id;
}

async function logMessage(conversationId: string, direction: 'inbound' | 'outbound', content: string) {
  await supabase.from('messages').insert({ conversation_id: conversationId, direction, content });
  await supabase.rpc('increment_message_count', { conv_id: conversationId });
}

async function isAlreadyProcessed(messageSid: string): Promise<boolean> {
  const { data } = await supabase
    .from('processed_messages')
    .select('twilio_message_sid')
    .eq('twilio_message_sid', messageSid)
    .maybeSingle();
  return !!data;
}

async function markProcessed(messageSid: string, conversationId: string) {
  await supabase
    .from('processed_messages')
    .insert({ twilio_message_sid: messageSid, conversation_id: conversationId });
}

export async function runAgent(input: AgentInput): Promise<AgentOutput> {
  const startMs = Date.now();
  const toolsUsed: string[] = [];

  if (await isAlreadyProcessed(input.messageSid)) {
    console.log(`[AGENT] Duplicate sid=${input.messageSid} skipping`);
    return { reply: '', stateUpdated: false, handoverTriggered: false, priority: 'WARM' };
  }

  const language = detectLanguage(input.messageBody);
  const conversationId = await ensureConversation(input.customerPhone, language);
  await logMessage(conversationId, 'inbound', input.messageBody);
  await markProcessed(input.messageSid, conversationId);

  if (isDirectStaffMessage(input.messageBody) || isHumanNeededMessage(input.messageBody)) {
    const reply = language === 'af'
      ? "Geen probleem nie — 'n spanlid sal jou binnekort antwoord."
      : "No problem — a team member will reply shortly.";
    await logMessage(conversationId, 'outbound', reply);
    return { reply, stateUpdated: false, handoverTriggered: false, priority: 'WARM', debugMeta: { detectedFlow: null, toolsUsed: [], gatheredFields: {}, missingFields: {}, skippedLLM: true, durationMs: Date.now() - startMs } };
  }

  if (isPleasantry(input.messageBody)) {
    const reply = language === 'af'
      ? 'Geen probleem! Ons kom gou by jou uit. 🙌'
      : "No problem! We'll be in touch shortly. 🙌";
    await logMessage(conversationId, 'outbound', reply);
    return { reply, stateUpdated: false, handoverTriggered: false, priority: 'WARM', debugMeta: { detectedFlow: null, toolsUsed: [], gatheredFields: {}, missingFields: {}, skippedLLM: true, durationMs: Date.now() - startMs } };
  }

  const state = await getStateSummary(input.customerPhone);

  if (state.status === 'ready_for_quote' && !isPrintingInquiry(input.messageBody)) {
    const reply = language === 'af'
      ? "Ons het jou kwotasie-versoek en 'n spanlid sal binnekort kontak maak."
      : "We have your quote request and a team member will follow up shortly. If you need anything else printed, just let us know!";
    await logMessage(conversationId, 'outbound', reply);
    return { reply, stateUpdated: false, handoverTriggered: false, priority: state.priority, debugMeta: { detectedFlow: state.flowType, toolsUsed: [], gatheredFields: state.gatheredFields, missingFields: state.missingFields, skippedLLM: true, durationMs: Date.now() - startMs } };
  }

  // messageCount was already incremented by logMessage above, so 1 = first message
  const isFirstMessage = state.messageCount === 1;

  if (isFirstMessage) {
    const greeting = language === 'af'
      ? 'Goeiedag! Welkom by 3@1 Outeniqua. 👋 Hoe kan ons vandag help?'
      : 'Hi there! Welcome to 3@1 Outeniqua. 👋 How can we help you today?';
    await logMessage(conversationId, 'outbound', greeting);
    return { reply: greeting, stateUpdated: false, handoverTriggered: false, priority: 'WARM', debugMeta: { detectedFlow: null, toolsUsed: [], gatheredFields: {}, missingFields: {}, skippedLLM: true, durationMs: Date.now() - startMs } };
  }

  const statePrompt = JSON.stringify({
    status: state.status,
    flow: state.flowType,
    language,
    draft_id: state.activeDraftId,
    item_id: state.activeItemId,
    gathered: state.gatheredFields,
    missing: Object.keys(state.missingFields).filter(k => state.missingFields[k]),
    priority: state.priority,
    conversation_id: conversationId,
  });

  const { text, toolCalls } = await generateText({
    model: anthropic('claude-haiku-4-5-20251001'),
    system: `IMPORTANT: You MUST reply in ${language === 'af' ? 'Afrikaans' : 'English'} only. Never switch languages.

You are the GUUP WhatsApp bot for 3@1 Outeniqua, a South African print shop in George.
Your job is to collect all required fields for a printing quote, then hand over to the team.

CURRENT STATE:
${statePrompt}

LANGUAGE: Respond ONLY in ${language === 'af' ? 'Afrikaans' : 'English'}. Keep replies short (1–3 sentences). Never use markdown bold or italic.

TOOL SEQUENCE — call in this order every message:
1. get_or_create_active_draft — always first, use conversation_id from state.
2. get_or_create_gathering_item — pass draft_id; include product_hint and flow_hint if detectable from the message.
3. update_item_fields — ALWAYS call this after step 2 if the message contains any field values (product, quantity, sides, deadline, design, size, stretched). Do not skip this step even if only one field is present.
4. resolve_product_fields — ALWAYS call this after step 3 if a product value was saved. Pass item_id and the product string. This loads the real required fields from the catalog.
5. get_missing_fields — always call to find the next unanswered field.
6. complete_and_handoff — only when step 5 returns zero missing fields.

RULES:
- Extract ALL field values from the customer message before asking for the next missing one.
- Ask EXACTLY ONE question per reply. Never combine two questions in one message.
- Never make up prices or lead times.
- Never ask for fields already in "gathered" state.`,
    prompt: input.messageBody,
    maxSteps: 7,
    tools: {
      get_or_create_active_draft: tool({
        description: 'Get or create the single active order draft for this conversation.',
        parameters: z.object({
          conversation_id: z.string(),
        }),
        execute: async ({ conversation_id }) => {
          toolsUsed.push('get_or_create_active_draft');
          return getOrCreateActiveDraft(conversation_id);
        },
      }),
      get_or_create_gathering_item: tool({
        description: 'Get or create the single gathering line item for this draft.',
        parameters: z.object({
          draft_id: z.string(),
          product_hint: z.string().optional(),
          flow_hint: z.string().optional(),
        }),
        execute: async ({ draft_id, product_hint, flow_hint }) => {
          toolsUsed.push('get_or_create_gathering_item');
          return getOrCreateGatheringItem(draft_id, product_hint, flow_hint as FlowType);
        },
      }),
      update_item_fields: tool({
        description: 'Save extracted fields. Use: product, quantity, sides, deadline, design, size, stretched.',
        parameters: z.object({
          item_id: z.string(),
          product: z.string().optional(),
          quantity: z.string().optional(),
          sides: z.string().optional(),
          deadline: z.string().optional(),
          design: z.string().optional(),
          size: z.string().optional(),
          stretched: z.string().optional(),
        }),
        execute: async ({ item_id, ...rest }) => {
          toolsUsed.push('update_item_fields');
          const fields = Object.fromEntries(
            Object.entries(rest).filter(([, v]) => v !== undefined)
          ) as Record<string, string>;
          return updateItemFields(item_id, fields);
        },
      }),
      resolve_product_fields: tool({
        description: 'After update_item_fields saves a product, call this to replace fallback missing_fields with the real required fields from the product catalog and update flow_type.',
        parameters: z.object({
          item_id: z.string(),
          product: z.string(),
        }),
        execute: async ({ item_id, product }) => {
          toolsUsed.push('resolve_product_fields');
          return resolveProductFields(item_id, product);
        },
      }),
      get_missing_fields: tool({
        description: 'Get the next missing field and its localized question to ask the customer.',
        parameters: z.object({
          item_id: z.string(),
          language: z.string(),
        }),
        execute: async ({ item_id, language: lang }) => {
          toolsUsed.push('get_missing_fields');
          return getMissingFields(item_id, lang as Language);
        },
      }),
      complete_and_handoff: tool({
        description: 'Call this when ALL required fields are collected.',
        parameters: z.object({
          draft_id: z.string(),
          conversation_id: z.string(),
          language: z.string(),
        }),
        execute: async ({ draft_id, conversation_id, language: lang }) => {
          toolsUsed.push('complete_and_handoff');
          return completeAndHandoff(draft_id, conversation_id, lang as Language, input.customerPhone);
        },
      }),
    },
  });

  const handoverCall = toolCalls?.find((tc: any) => tc.toolName === 'complete_and_handoff');
  const handoverResult = handoverCall ? (handoverCall as any).result : null;
  const rawReply = handoverResult?.customerReply ?? text;
  const finalReply = rawReply.replace(/\*\*(.*?)\*\*/g, "$1").replace(/\*(.*?)\*/g, "$1");

  await logMessage(conversationId, 'outbound', finalReply);

  const finalState = await getStateSummary(input.customerPhone);

  return {
    reply: finalReply,
    stateUpdated: toolsUsed.length > 0,
    handoverTriggered: !!handoverResult,
    priority: finalState.priority,
    debugMeta: {
      detectedFlow: finalState.flowType,
      toolsUsed,
      gatheredFields: finalState.gatheredFields,
      missingFields: finalState.missingFields,
      skippedLLM: false,
      durationMs: Date.now() - startMs,
    },
  };
}
