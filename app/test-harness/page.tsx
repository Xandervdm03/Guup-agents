'use client';

import { useState, useRef, useEffect } from 'react';

interface Message {
  id: string;
  role: 'customer' | 'bot';
  text: string;
  timestamp: Date;
}

interface DebugInfo {
  detectedFlow: string | null;
  toolsUsed: string[];
  gatheredFields: Record<string, unknown>;
  missingFields: Record<string, boolean>;
  skippedLLM: boolean;
  durationMs: number;
  priority: string;
  handoverTriggered: boolean;
}

const TEST_PHONES = [
  { label: 'Customer A (+27821234567)', value: '+27821234567' },
  { label: 'Customer B (+27831112222)', value: '+27831112222' },
  { label: 'Customer C (+27841113333)', value: '+27841113333' },
  { label: 'Customer D (+27851114444)', value: '+27851114444' },
  { label: 'Customer E (+27861115555)', value: '+27861115555' },
  { label: 'Customer F (+27871116666)', value: '+27871116666' },
];

const QUICK_PHRASES = [
  'Hi, I need business cards',
  'Hallo, ek soek visitekaartjies',
  '500 please, double-sided',
  'I need them by Friday',
  'I have a design ready',
  'I need a design',
  'urgent, today please',
  'Thanks!',
  'I also need some flyers',
  'I need canvas printing, stretched',
];

export default function TestHarness() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [phone, setPhone] = useState(TEST_PHONES[0].value);
  const [loading, setLoading] = useState(false);
  const [debug, setDebug] = useState<DebugInfo | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function send(messageText?: string) {
    const text = messageText ?? input.trim();
    if (!text || loading) return;
    setMessages(m => [...m, { id: crypto.randomUUID(), role: 'customer', text, timestamp: new Date() }]);
    setInput('');
    setLoading(true);
    try {
      const res = await fetch('/api/test-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, message: text }),
      });
      const data = await res.json();
      if (data.reply) {
        setMessages(m => [...m, { id: crypto.randomUUID(), role: 'bot', text: data.reply, timestamp: new Date() }]);
      }
      setDebug({
        detectedFlow: data.debug?.detectedFlow ?? null,
        toolsUsed: data.debug?.toolsUsed ?? [],
        gatheredFields: data.debug?.gatheredFields ?? {},
        missingFields: data.debug?.missingFields ?? {},
        skippedLLM: data.debug?.skippedLLM ?? false,
        durationMs: data.debug?.durationMs ?? 0,
        priority: data.priority ?? 'WARM',
        handoverTriggered: data.handoverTriggered ?? false,
      });
    } catch (err) {
      setMessages(m => [...m, { id: crypto.randomUUID(), role: 'bot', text: `[ERROR] ${err}`, timestamp: new Date() }]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ display: 'flex', height: '100vh', background: '#0d1117', color: '#e6edf3', fontFamily: 'monospace' }}>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', maxWidth: 480, borderRight: '1px solid #21262d' }}>
        <div style={{ padding: '16px 20px', background: '#161b22', borderBottom: '1px solid #21262d' }}>
          <div style={{ fontSize: 13, color: '#8b949e', marginBottom: 8 }}>GUUP Agent — WhatsApp Simulator</div>
          <select value={phone} onChange={e => setPhone(e.target.value)}
            style={{ width: '100%', background: '#21262d', color: '#e6edf3', border: '1px solid #30363d', borderRadius: 6, padding: '6px 10px', fontSize: 13 }}>
            {TEST_PHONES.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
          <button onClick={() => setMessages([])}
            style={{ marginTop: 8, fontSize: 11, color: '#8b949e', background: 'none', border: '1px solid #30363d', borderRadius: 4, padding: '3px 10px', cursor: 'pointer' }}>
            Clear chat
          </button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {messages.length === 0 && (
            <div style={{ color: '#484f58', fontSize: 13, textAlign: 'center', marginTop: 40 }}>Send a message to start</div>
          )}
          {messages.map(m => (
            <div key={m.id} style={{ display: 'flex', justifyContent: m.role === 'customer' ? 'flex-end' : 'flex-start' }}>
              <div style={{ maxWidth: '80%', background: m.role === 'customer' ? '#238636' : '#21262d', borderRadius: m.role === 'customer' ? '12px 12px 2px 12px' : '12px 12px 12px 2px', padding: '10px 14px', fontSize: 14, lineHeight: 1.5 }}>
                {m.text}
                <div style={{ fontSize: 10, color: '#484f58', marginTop: 4, textAlign: 'right' }}>{m.timestamp.toLocaleTimeString()}</div>
              </div>
            </div>
          ))}
          {loading && (
            <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
              <div style={{ background: '#21262d', borderRadius: '12px 12px 12px 2px', padding: '10px 14px', fontSize: 14, color: '#8b949e' }}>typing…</div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>
        <div style={{ padding: '8px 12px', background: '#161b22', borderTop: '1px solid #21262d', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {QUICK_PHRASES.map(p => (
            <button key={p} onClick={() => send(p)} disabled={loading}
              style={{ fontSize: 11, background: '#21262d', color: '#8b949e', border: '1px solid #30363d', borderRadius: 4, padding: '3px 8px', cursor: 'pointer' }}>
              {p}
            </button>
          ))}
        </div>
        <div style={{ padding: 12, background: '#161b22', display: 'flex', gap: 8 }}>
          <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()}
            placeholder="Type a message…"
            style={{ flex: 1, background: '#21262d', color: '#e6edf3', border: '1px solid #30363d', borderRadius: 8, padding: '10px 14px', fontSize: 14 }} />
          <button onClick={() => send()} disabled={loading || !input.trim()}
            style={{ background: '#238636', color: '#fff', border: 'none', borderRadius: 8, padding: '10px 18px', fontSize: 14, cursor: 'pointer' }}>
            Send
          </button>
        </div>
      </div>
      <div style={{ width: 360, display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '16px 20px', background: '#161b22', borderBottom: '1px solid #21262d' }}>
          <span style={{ fontSize: 12, color: '#8b949e', letterSpacing: 1 }}>DEBUG</span>
        </div>
        {debug ? (
          <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
            {[
              { label: 'Flow', value: debug.detectedFlow ?? '—' },
              { label: 'Priority', value: debug.priority },
              { label: 'Handover', value: debug.handoverTriggered ? '✅ YES' : 'No' },
              { label: 'Skipped LLM', value: debug.skippedLLM ? 'Yes' : 'No' },
              { label: 'Duration', value: `${debug.durationMs}ms` },
            ].map(({ label, value }) => (
              <div key={label} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, fontSize: 13 }}>
                <span style={{ color: '#8b949e' }}>{label}</span>
                <span style={{ color: '#e6edf3', fontWeight: 600 }}>{value}</span>
              </div>
            ))}
            <div style={{ marginTop: 16 }}>
              <div style={{ fontSize: 11, color: '#8b949e', marginBottom: 6 }}>TOOLS USED</div>
              {debug.toolsUsed.length === 0
                ? <div style={{ fontSize: 12, color: '#484f58' }}>None</div>
                : debug.toolsUsed.map((t, i) => <div key={i} style={{ fontSize: 12, color: '#7c5cfc', marginBottom: 3 }}>→ {t}</div>)
              }
            </div>
            <div style={{ marginTop: 16 }}>
              <div style={{ fontSize: 11, color: '#8b949e', marginBottom: 6 }}>GATHERED</div>
              {Object.keys(debug.gatheredFields).length === 0
                ? <div style={{ fontSize: 12, color: '#484f58' }}>—</div>
                : Object.entries(debug.gatheredFields).map(([k, v]) => (
                  <div key={k} style={{ fontSize: 12, marginBottom: 3 }}>
                    <span style={{ color: '#00e5a0' }}>{k}</span>
                    <span style={{ color: '#484f58' }}> = </span>
                    <span>{String(v)}</span>
                  </div>
                ))
              }
            </div>
            <div style={{ marginTop: 16 }}>
              <div style={{ fontSize: 11, color: '#8b949e', marginBottom: 6 }}>MISSING</div>
              {Object.keys(debug.missingFields).filter(k => debug.missingFields[k]).length === 0
                ? <div style={{ fontSize: 12, color: '#00e5a0' }}>✓ All collected</div>
                : Object.keys(debug.missingFields).filter(k => debug.missingFields[k]).map(k => (
                  <div key={k} style={{ fontSize: 12, color: '#ff6b4a', marginBottom: 3 }}>✗ {k}</div>
                ))
              }
            </div>
          </div>
        ) : (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#484f58', fontSize: 13 }}>
            Debug info will appear here
          </div>
        )}
      </div>
    </div>
  );
}
