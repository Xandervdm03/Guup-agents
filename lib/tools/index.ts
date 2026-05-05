import { supabase } from '@/lib/supabase/client';
import {
  FlowType,
  Language,
  HOT_SIGNALS,
  COLD_SIGNALS,
  Priority,
} from '@/types';

export async function getStateSummary(customerPhone: string) {
  const { data: conv } = await supabase
    .from('conversations')
    .select('*')
    .eq('customer_phone', customerPhone)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!conv) {
    return {
      conversationId: '',
      customerId: null,
      customerPhone,
      language: 'en' as Language,
      activeDraftId: null,
      activeItemId: null,
      flowType: null,
      gatheredFields: {},
      missingFields: {},
      priority: 'WARM' as Priority,
      status: 'new',
      messageCount: 0,
    };
  }

  const { data: draft } = await supabase
    .from('order_drafts')
    .select('*')
    .eq('conversation_id', conv.id)
    .eq('status', 'active')
    .maybeSingle();

  const { data: item } = draft
    ? await supabase
        .from('order_line_items')
        .select('*')
        .eq('order_draft_id', draft.id)
        .eq('status', 'gathering')
        .maybeSingle()
    : { data: null };

  const { data: customer } = await supabase
    .from('customers')
    .select('id, language')
    .eq('whatsapp_number', customerPhone)
    .maybeSingle();

  return {
    conversationId: conv.id,
    customerId: customer?.id ?? null,
    customerPhone,
    language: (customer?.language as Language) ?? conv.language ?? 'en',
    activeDraftId: draft?.id ?? null,
    activeItemId: item?.id ?? null,
    flowType: (draft?.flow_type as FlowType) ?? null,
    gatheredFields: item?.fields ?? {},
    missingFields: item?.missing_fields ?? {},
    priority: (draft?.priority ?? 'WARM') as Priority,
    status: conv.conversation_status ?? 'new',
    messageCount: conv.message_count ?? 0,
  };
}

export async function getOrCreateActiveDraft(conversationId: string) {
  const { data: existing } = await supabase
    .from('order_drafts')
    .select('id, status, flow_type, priority')
    .eq('conversation_id', conversationId)
    .eq('status', 'active')
    .maybeSingle();

  if (existing) {
    console.log(`[DRAFT] ACTIVE_DRAFT_ID=${existing.id}`);
    return { draftId: existing.id, isNew: false, flowType: existing.flow_type, priority: existing.priority ?? 'WARM' };
  }

  const { data: created, error } = await supabase
    .from('order_drafts')
    .insert({ conversation_id: conversationId, status: 'active', priority: 'WARM' })
    .select('id, status, flow_type, priority')
    .single();

  if (error || !created) throw new Error(`getOrCreateActiveDraft: ${error?.message}`);
  console.log(`[DRAFT] CREATED_NEW_DRAFT=${created.id}`);
  return { draftId: created.id, isNew: true, flowType: created.flow_type, priority: created.priority ?? 'WARM' };
}

export async function getOrCreateGatheringItem(draftId: string, productHint?: string, flowHint?: FlowType) {
  const { data: existing } = await supabase
    .from('order_line_items')
    .select('id, product, flow_type, fields, missing_fields')
    .eq('order_draft_id', draftId)
    .eq('status', 'gathering')
    .maybeSingle();

  if (existing) {
    const missing = Object.keys(existing.missing_fields ?? {}).filter(k => existing.missing_fields[k] === true);
    console.log(`[ITEM] ACTIVE_ITEM_ID=${existing.id} missing=[${missing}]`);
    return { itemId: existing.id, isNew: false, product: existing.product, flowType: existing.flow_type, gatheredFields: existing.fields ?? {}, missingFields: missing };
  }

  let requiredFields: string[] = [];
  let resolvedFlow = flowHint ?? 'quick_print';

  if (productHint) {
    const { data: catalogEntry } = await supabase
      .from('product_catalog')
      .select('required_fields, flow_type')
      .eq('name', productHint)
      .eq('active', true)
      .maybeSingle();

    if (catalogEntry) {
      requiredFields = catalogEntry.required_fields as string[];
      resolvedFlow = catalogEntry.flow_type as FlowType;
    }
  }

  if (requiredFields.length === 0) {
    requiredFields = ['product', 'deadline'];
  }

  const initialMissing = Object.fromEntries(requiredFields.map(k => [k, true]));

  const { data: created, error } = await supabase
    .from('order_line_items')
    .insert({ order_draft_id: draftId, product: productHint ?? null, flow_type: resolvedFlow, status: 'gathering', fields: {}, missing_fields: initialMissing })
    .select('id, product, flow_type, fields, missing_fields')
    .single();

  if (error || !created) throw new Error(`getOrCreateGatheringItem: ${error?.message}`);

  // Propagate the resolved flow type up to the parent draft so getStateSummary can read it
  await supabase.from('order_drafts').update({ flow_type: resolvedFlow }).eq('id', draftId);

  console.log(`[ITEM] CREATED_NEW_ITEM=${created.id} flow=${resolvedFlow}`);
  return { itemId: created.id, isNew: true, product: created.product, flowType: created.flow_type, gatheredFields: {}, missingFields: Object.keys(initialMissing) };
}

export async function updateItemFields(itemId: string, fields: Record<string, string | number | boolean>) {
  const { data: item, error: loadErr } = await supabase
    .from('order_line_items')
    .select('fields, missing_fields')
    .eq('id', itemId)
    .single();

  if (loadErr || !item) throw new Error(`updateItemFields: ${loadErr?.message}`);

  // Normalize stretched to a canonical value so synonyms and free-text don't re-trigger the question
  if ('stretched' in fields) {
    const v = String(fields.stretched ?? '').toLowerCase();
    if (/roll/.test(v)) fields.stretched = 'rolled';
    else if (/stretch|framed/.test(v)) fields.stretched = 'stretched';
  }

  // Normalize design to a canonical value so artwork questions don't repeat
  if ('design' in fields) {
    const v = String(fields.design ?? '').toLowerCase();
    if (/\bno\b|not yet|don.t|need design/.test(v)) fields.design = 'needs_design';
    else if (/\byes\b|have|ready|supplied/.test(v)) fields.design = 'has_design';
  }

  const existingFields = item.fields ?? {};
  const updatedFields = { ...existingFields };
  const updatedMissing = { ...(item.missing_fields ?? {}) };

  for (const [key, val] of Object.entries(fields)) {
    const newIsEmpty = val === null || val === undefined || val === '';
    const existingIsSet = existingFields[key] !== null && existingFields[key] !== undefined && existingFields[key] !== '';
    if (!newIsEmpty) {
      // Good new value — store it and mark filled
      updatedFields[key] = val;
      updatedMissing[key] = false;
    } else if (existingIsSet) {
      // Empty new value but field already has a good value — preserve it and keep marked filled
      updatedMissing[key] = false;
    }
    // Both empty: leave missing_fields unchanged
  }

  const stillMissing = Object.keys(updatedMissing).filter(k => updatedMissing[k] === true);
  const isComplete = stillMissing.length === 0;

  await supabase
    .from('order_line_items')
    .update({ fields: updatedFields, missing_fields: updatedMissing, status: isComplete ? 'complete' : 'gathering' })
    .eq('id', itemId);

  console.log(`[FIELDS] item=${itemId} updated=[${Object.keys(fields)}] missing=[${stillMissing}] complete=${isComplete}`);
  return { itemId, updatedFields, missingFields: stillMissing, isComplete };
}

export async function resolveProductFields(itemId: string, product: string) {
  const { data: item, error: loadErr } = await supabase
    .from('order_line_items')
    .select('fields, missing_fields, order_draft_id')
    .eq('id', itemId)
    .single();

  if (loadErr || !item) throw new Error(`resolveProductFields: ${loadErr?.message}`);

  // Exact case-insensitive match first, then partial
  let catalogEntry: { required_fields: unknown; flow_type: string; name: string } | null = null;

  const { data: exact } = await supabase
    .from('product_catalog')
    .select('required_fields, flow_type, name')
    .eq('active', true)
    .ilike('name', product)
    .maybeSingle();

  if (exact) {
    catalogEntry = exact;
  } else {
    const { data: partials } = await supabase
      .from('product_catalog')
      .select('required_fields, flow_type, name')
      .eq('active', true)
      .ilike('name', `%${product}%`);

    if (partials?.length) catalogEntry = partials[0];
  }

  if (!catalogEntry) {
    console.log(`[RESOLVE] item=${itemId} product="${product}" — no catalog match`);
    return { resolved: false, itemId, product };
  }

  // Rebuild missing_fields from catalog required_fields; preserve already-filled values
  const currentFields = item.fields ?? {};
  const requiredFields = catalogEntry.required_fields as string[];
  const newMissing: Record<string, boolean> = {};

  for (const field of requiredFields) {
    const alreadyFilled =
      currentFields[field] !== undefined &&
      currentFields[field] !== null &&
      currentFields[field] !== '';
    newMissing[field] = !alreadyFilled;
  }

  const stillMissing = Object.keys(newMissing).filter(k => newMissing[k] === true);
  const isComplete = stillMissing.length === 0;
  const resolvedFlow = catalogEntry.flow_type as FlowType;

  await supabase
    .from('order_line_items')
    .update({ missing_fields: newMissing, flow_type: resolvedFlow, status: isComplete ? 'complete' : 'gathering' })
    .eq('id', itemId);

  await supabase
    .from('order_drafts')
    .update({ flow_type: resolvedFlow })
    .eq('id', item.order_draft_id);

  console.log(`[RESOLVE] item=${itemId} product="${product}" → flow=${resolvedFlow} missing=[${stillMissing}]`);
  return { resolved: true, itemId, product: catalogEntry.name, flowType: resolvedFlow, missingFields: stillMissing, isComplete };
}

export async function getMissingFields(itemId: string, language: Language) {
  const { data: item, error } = await supabase
    .from('order_line_items')
    .select('missing_fields, flow_type, product')
    .eq('id', itemId)
    .single();

  if (error || !item) throw new Error(`getMissingFields: ${error?.message}`);

  const missingKeys = Object.keys(item.missing_fields ?? {}).filter(k => item.missing_fields[k] === true);

  if (missingKeys.length === 0) return { missingFields: [], nextQuestion: null, nextFieldKey: null };

  const nextKey = missingKeys[0];

  const { data: template } = await supabase
    .from('question_templates')
    .select('question_en, question_af')
    .eq('flow_type', item.flow_type)
    .eq('field_key', nextKey)
    .or(`product.eq.${item.product},product.is.null`)
    .order('product', { ascending: false })
    .limit(1)
    .maybeSingle();

  const question = template
    ? language === 'af' ? template.question_af : template.question_en
    : `Please provide: ${nextKey.replace(/_/g, ' ')}`;

  return { missingFields: missingKeys, nextQuestion: question, nextFieldKey: nextKey };
}

export async function completeAndHandoff(draftId: string, conversationId: string, language: Language, customerPhone?: string) {
  const { data: items } = await supabase
    .from('order_line_items')
    .select('product, flow_type, fields')
    .eq('order_draft_id', draftId);

  const allText = JSON.stringify(items).toLowerCase();
  const priority: Priority = HOT_SIGNALS.some(s => allText.includes(s)) ? 'HOT'
    : COLD_SIGNALS.some(s => allText.includes(s)) ? 'COLD' : 'WARM';

  const lines = (items ?? []).map((item, i) => {
    const f = item.fields ?? {};
    const parts = [item.product, f.quantity && `qty: ${f.quantity}`, f.size && `size: ${f.size}`, f.sides && `sides: ${f.sides}`, f.deadline && `deadline: ${f.deadline}`].filter(Boolean);
    return `  ${i + 1}. ${parts.join(' · ')}`;
  });

  const summary = [`📋 Quote Request — Priority: ${priority}`, ...lines, `Conversation: ${conversationId}`].join('\n');

  const customerReply = language === 'af'
    ? `Dankie! Ons het al jou besonderhede. 'n Kwotasie is nou in voorbereiding en ons sal gou by jou uitkom. 🖨️`
    : `Thanks! We have everything we need. A quote is now being prepared and we'll get back to you shortly. 🖨️`;

  await supabase.from('order_drafts').update({ status: 'ready_for_quote', priority }).eq('id', draftId);
  await supabase.from('conversations').update({ conversation_status: 'ready_for_quote', handover_required: true, handover_reason: 'required_fields_collected' }).eq('id', conversationId);

  const { data: handover, error: hErr } = await supabase
    .from('handover_queue')
    .insert({ conversation_id: conversationId, order_draft_id: draftId, priority, summary, status: 'pending', customer_phone: customerPhone ?? null })
    .select('id')
    .single();

  if (hErr || !handover) throw new Error(`completeAndHandoff: ${hErr?.message}`);
  console.log(`[HANDOVER] id=${handover.id} priority=${priority}`);

  return { handoverQueueId: handover.id, priority, summary, customerReply };
}
