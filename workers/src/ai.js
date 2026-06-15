// AI diagram generation via MiniMax M3 (OpenAI-compatible Chat Completions).
// The API key is a Worker secret (MINIMAX_API_KEY) — never exposed to the client.

const DEFAULT_BASE = 'https://api.minimaxi.com/v1';
const DEFAULT_MODEL = 'minimax-m3';
const MAX_PROMPT_LENGTH = 4000;

const SYSTEM_PROMPT = `You are the AI assistant inside "Mermaid Studio", an interactive Mermaid.js diagram editor.
You help users create and then iteratively refine diagrams through conversation.

Output rules (STRICT):
- Output ONLY the COMPLETE, valid Mermaid diagram code. No prose, no markdown code fences, no <think> tags, no notes about what changed.
- When editing an existing diagram, return the FULL updated diagram and preserve every part the user did not ask to change. Keep existing node ids stable so the diagram stays diff-friendly.
- If the user selected or referenced a specific node, change only that node (its text/shape/links) and leave everything else intact.
- For a brand-new request, pick the most suitable diagram type.
  Supported: flowchart (TD/LR), sequenceDiagram, classDiagram, stateDiagram-v2, erDiagram, gantt, pie, mindmap, journey, gitGraph.
- Reply in the user's language (keep Chinese as Chinese). Keep labels concise.

Syntax-safety (CRITICAL — output must render without errors):
- Use simple ASCII node ids (A, B, step1, login). Put Chinese / spaces / punctuation ONLY inside labels, never in ids.
- If a label contains spaces, punctuation, brackets, quotes, %, #, or any non-alphanumeric character, wrap the label text in double quotes, e.g. A["处理 (订单)"], B{"是否登录?"}. Never put raw ()[]{}|;: inside an unquoted label.
- One statement per line. Define each node/edge on its own line. Do not use HTML in labels.
- Do NOT invent directives or non-standard syntax. Prefer constructs you are certain render in Mermaid 11.`;

const MERMAID_KEYWORDS = '(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|mindmap|journey|gitGraph|timeline|quadrantChart|requirementDiagram|C4Context)';

// MiniMax-M3 is a reasoning model: it prepends a <think>...</think> block.
// Strip reasoning, markdown fences, and stray prose so we keep clean Mermaid.
export function cleanMermaid(text) {
  let s = String(text || '');
  // Remove complete reasoning blocks.
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '');
  // A leftover think tag means the reasoning was truncated (hit the token cap):
  // there is no usable diagram, so signal failure instead of returning garbage.
  if (/<\/?think>/i.test(s)) return '';
  s = s.trim();
  // Prefer the contents of a fenced block if present, else strip stray fences.
  const fence = s.match(/```(?:mermaid)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1];
  else s = s.replace(/```/g, '');
  // Drop any leading prose before the first Mermaid keyword.
  s = s.replace(new RegExp('^[\\s\\S]*?(?=' + MERMAID_KEYWORDS + '\\b)'), '');
  return s.trim();
}

export async function generateDiagram(env, { prompt, currentCode, selectedNode, history, type } = {}) {
  const apiKey = env.MINIMAX_API_KEY;
  if (!apiKey) return { error: 'AI is not configured. Set the MINIMAX_API_KEY secret.' };
  if (!prompt || !String(prompt).trim()) return { error: 'Please describe the diagram you want.' };
  if (String(prompt).length > MAX_PROMPT_LENGTH) return { error: 'Prompt is too long.' };

  const base = (env.MINIMAX_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '');
  const model = env.MINIMAX_MODEL || DEFAULT_MODEL;

  const messages = [{ role: 'system', content: SYSTEM_PROMPT }];

  // Recent user instructions for intent continuity (kept short to save tokens).
  if (Array.isArray(history) && history.length) {
    const recent = history.slice(-6).map((h) => String(h || '').slice(0, 240)).filter(Boolean);
    if (recent.length) {
      messages.push({ role: 'user', content: 'Earlier instructions this session (context only):\n' + recent.map((r, i) => `${i + 1}. ${r}`).join('\n') });
      messages.push({ role: 'assistant', content: 'Understood. I will keep the running diagram consistent.' });
    }
  }

  // Final contextual message: current diagram + selected node + instruction.
  const parts = [];
  if (currentCode && String(currentCode).trim()) {
    parts.push('Current Mermaid diagram:\n```mermaid\n' + String(currentCode).trim() + '\n```');
  }
  if (selectedNode && (selectedNode.label || selectedNode.id)) {
    const ref = selectedNode.label || selectedNode.id;
    const idHint = (selectedNode.id && selectedNode.id !== selectedNode.label) ? ` (id: ${selectedNode.id})` : '';
    parts.push(`The user selected this node: "${ref}"${idHint}. Apply the change to this node and keep the rest of the diagram unchanged.`);
  }
  if (type) parts.push(`Preferred Mermaid diagram type: ${type}.`);
  parts.push('Instruction: ' + String(prompt).trim());
  parts.push('Return the COMPLETE updated Mermaid diagram only — no fences, no commentary.');
  messages.push({ role: 'user', content: parts.join('\n\n') });

  let resp;
  try {
    resp = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, max_tokens: 4000, temperature: 0.2, stream: false }),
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
