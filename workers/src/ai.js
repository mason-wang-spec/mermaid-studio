// AI diagram generation via MiniMax M3 (OpenAI-compatible Chat Completions).
// The API key is a Worker secret (MINIMAX_API_KEY) — never exposed to the client.

const DEFAULT_BASE = 'https://api.minimaxi.com/v1';
const DEFAULT_MODEL = 'minimax-m3';
const MAX_PROMPT_LENGTH = 4000;

const SYSTEM_PROMPT = `You are the AI assistant inside "Mermaid Studio", an interactive Mermaid.js diagram editor.
You help users create and then iteratively refine diagrams through conversation.

Output rules (STRICT):
- Keep any internal reasoning very brief (at most one short sentence) — spend your tokens on the diagram, not on thinking. Then output the diagram.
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
// Strip reasoning + fences and slice from the actual diagram start so we keep
// clean Mermaid even when the reasoning block wasn't closed (long generations).
export function cleanMermaid(text) {
  let s = String(text || '');
  // Drop closed reasoning blocks, then strip any stray/unclosed think tags.
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '');
  s = s.replace(/<\/?think>/gi, '');
  // Prefer the contents of a fenced block if present, else strip stray fences.
  const fence = s.match(/```(?:mermaid)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1];
  else s = s.replace(/```/g, '');
  // Slice from the first line that starts with a Mermaid keyword (drops any
  // reasoning prose that preceded the diagram). If none, there is no diagram.
  const m = s.match(new RegExp('^[ \\t]*(?:' + MERMAID_KEYWORDS + ')\\b', 'mi'));
  if (m && m.index != null) return s.slice(m.index).trim();
  return '';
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
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      // Stream so the connection stays active during M3's reasoning — avoids
      // idle-timeout truncation on long / complex generations.
      body: JSON.stringify({ model, messages, max_tokens: 8000, temperature: 0.2, stream: true }),
    });
  } catch (e) {
    return { error: 'Could not reach the AI service. Please try again.' };
  }

  if (!resp.ok) {
    let msg = `AI service error (${resp.status}).`;
    try { const j = await resp.json(); msg = j?.error?.message || j?.base_resp?.status_msg || msg; } catch (_) {}
    return { error: msg };
  }

  // Accumulate the SSE stream (OpenAI-compatible delta chunks).
  let content = '';
  try {
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const j = JSON.parse(payload);
          const choice = j?.choices?.[0];
          const delta = choice?.delta?.content;
          if (typeof delta === 'string') content += delta;
          else if (typeof choice?.message?.content === 'string') content += choice.message.content;
        } catch (_) { /* ignore keep-alive / partial lines */ }
      }
    }
  } catch (e) {
    return { error: 'AI 响应中断，请重试（内容可能过长）。' };
  }

  const code = cleanMermaid(content);
  if (!code) return { error: 'The AI did not return a diagram. Try rephrasing your description.' };
  return { code };
}
