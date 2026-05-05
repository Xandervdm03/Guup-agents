export type FlowType =
  | 'quick_print'
  | 'large_format'
  | 'custom_print'
  | 'design_required'
  | 'service'
  | 'unknown';

export type Language = 'en' | 'af';

export interface ConversationState {
  conversationId: string;
  customerId: string | null;
  customerPhone: string;
  language: Language;
  activeDraftId: string | null;
  activeItemId: string | null;
  flowType: FlowType | null;
  gatheredFields: Record<string, string | number | boolean>;
  missingFields: Record<string, boolean>;
  priority: 'HOT' | 'WARM' | 'COLD';
  status: ConversationStatus;
  messageCount: number;
}

export type ConversationStatus =
  | 'new'
  | 'gathering'
  | 'ready_for_quote'
  | 'quoted'
  | 'closed';

export interface AgentInput {
  customerPhone: string;
  inboundNumber: string;
  messageSid: string;
  messageBody: string;
  mediaUrl?: string;
}

export interface AgentOutput {
  reply: string;
  stateUpdated: boolean;
  handoverTriggered: boolean;
  priority: 'HOT' | 'WARM' | 'COLD';
  debugMeta?: AgentDebugMeta;
}

export interface AgentDebugMeta {
  detectedFlow: FlowType | null;
  toolsUsed: string[];
  gatheredFields: Record<string, unknown>;
  missingFields: Record<string, boolean>;
  tokensUsed?: number;
  skippedLLM: boolean;
  durationMs: number;
}

export interface TwilioInboundWebhook {
  MessageSid: string;
  From: string;
  To: string;
  Body: string;
  NumMedia: string;
  MediaUrl0?: string;
  ProfileName?: string;
}

export const HOT_SIGNALS = [
  'today', 'tonight', 'now', 'urgent', 'asap', 'emergency',
  'tomorrow', 'conference', 'event', 'courier', 'collecting', 'waiting',
  'vandag', 'vanaand', 'dringend', 'môre', 'konferensie', 'koerier',
] as const;

export const COLD_SIGNALS = [
  'just browsing', 'roughly', 'maybe', 'one day', 'eventually',
  'pricing', 'price list', 'how much', 'what do you charge',
  'hoeveel', 'pryslys',
] as const;

export type Priority = 'HOT' | 'WARM' | 'COLD';
