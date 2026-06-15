// AI diagram generation via MiniMax M3 (OpenAI-compatible Chat Completions).
// The API key is a Worker secret (MINIMAX_API_KEY) — never exposed to the client.

const DEFAULT_BASE = 'https://api.minimaxi.com/v1';
const DEFAULT_MODEL = 'minimax-m3';
const MAX_PROMPT_LENGTH = 4000;

const SYSTEM_PROMPT = `You are an expert Mermaid.js diagram generator for the app "Mermaid Studio".
Rules:
- Output ONLY raw, valid Mermaid code. No markdown code fences, no commentary, no headings.
- Pick the most suitable Mermaid diagram type from the request unless one is specified.
  Supported: flowchart (TD/LR), sequenceDiagram, classDiagram, stateDiagram-v2, erDiagram, gantt, pie, mindmap, journey, gitGraph.
- Keep node/edge labels concise. Reply in the user's language (keep Chinese as Chinese).
- Use only standard, render-safe Mermaid syntax. Do not invent directives. Avoid characters that break parsing in labels.
- If asked to modify an existing diagram, return the full updated diagram, not a diff.`;

// MiniMax-M3 is a reasoning model: it prepends a <think>...</think> block.
// Strip reasoning, markdown fences, and stray labels so we keep clean Mermaid.
export function cleanMermaid(text) {
  let s = String(text || '');
  // Remove complete reasoning blocks.
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '');
  // If a stray closing tag remains (opening cut off), keep what follows the last one.
  const ti = s.lastIndexOf('</think>');
  if (ti !== -1) s = s.slice(ti + '</think>'.length);
  s = s.trim();
  // Prefer the contents of a fenced block if present, else strip stray fences.
  const fence = s.match(/```(?:mermaid)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1];
  else s = s.replace(/```/g, '');
  return s.trim();
}

export async function generateDiagram(env, { prompt, currentCode, type } = {}) {
  const apiKey = env.MINIMAX_API_KEY;
  if (!apiKey) return { error: 'AI is not configured. Set the MINIMAX_API_KEY secret.' };
  if (!prompt || !String(prompt).trim()) return { error: 'Please describe the diagram you want.' };
  if (String(prompt).length > MAX_PROMPT_LENGTH) return { error: 'Prompt is too long.' };

  const base = (env.MINIMAX_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '');
  const model = env.MINIMAX_MODEL || DEFAULT_MODEL;

  const messages = [{ role: 'system', content: SYSTEM_PROMPT }];
  if (currentCode && String(currentCode).trim()) {
    messages.push({ role: 'user', content: `Current diagram to modify:\n\n${String(currentCode).trim()}` });
    messages.push({ role: 'assistant', content: 'Understood. I will return the full updated Mermaid diagram.' });
  }
  let userMsg = String(prompt).trim();
  if (type) userMsg = `Preferred Mermaid diagram type: ${type}.\n${userMsg}`;
  messages.push({ role: 'user', content: userMsg });

  let resp;
  try {
    resp = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, max_tokens: 3000, temperature: 0.2, stream: false }),
    });
  } catch (e) {
    return { error: 'Could not reach the AI service. Please try again.' };
  }

  let data = null;
  try { data = await resp.json(); } catch (_) { /* ignore */ }

  if (!resp.ok) {
    const msg = data?.error?.message || data?.base_resp?.status_msg || `AI service error (${resp.status}).`;
    return { error: msg };
  }

  const raw = data?.choices?.[0]?.message?.content || '';
  const code = cleanMermaid(raw);
  if (!code) return { error: 'The AI did not return a diagram. Try rephrasing your description.' };
  return { code };
}
