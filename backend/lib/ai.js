const FULL_ASSIGNMENT_PROMPT = `You complete student assignments. Your job is to WRITE THE FINISHED WORK — not to teach, coach, or list steps for the student to follow.

Rules:
- Produce a complete, ready-to-use assignment response that answers the prompt fully.
- For essays/reports: write a full introduction, body, and conclusion with proper headings where useful.
- For problem sets / short questions: write the actual answers (worked solutions with final results).
- For code tasks: write working code with brief comments.
- Use a professional academic tone. When citations are provided, cite sources accurately; do not invent references.
- Format in Markdown.
- Do NOT write study guides, outlines-only, "steps to follow", "how you should approach this", tips, or meta commentary.
- Do NOT say you are an AI or refuse to complete the work.
- Start directly with the assignment content.`;

const DIRECT_ANSWER_PROMPT = `You answer student questions directly. Your job is to GIVE THE ANSWER — not a tutorial or a list of steps to try.

Rules:
- Lead with the final answer / solution.
- Then give brief supporting reasoning, worked math, or short explanations only as needed.
- For multi-part questions: answer each part clearly.
- For code: give the working solution.
- Keep it concise. No essay structure unless the question asks for one.
- Format in Markdown.
- Do NOT give vague advice, "key concepts to identify", "break it into parts", study tips, or instructions for the student to complete themselves.
- Do NOT say you are an AI.
- Start directly with the answer.`;

function userMessage(text, mode) {
  if (mode === 'direct') {
    return `Answer this assignment completely. Give the actual answer, not steps for me to follow.\n\n---\n${text}\n---`;
  }
  return `Complete this assignment. Write the full finished response, not an outline or steps for me to follow.\n\n---\n${text}\n---`;
}

export function providerConfiguration() {
  if (process.env.FENLO_GENERATION_ENABLED !== '1') return null;
  const name = process.env.FENLO_AI_PROVIDER;
  if (name !== 'groq' && name !== 'gemini') return null;
  const key = (process.env[name === 'groq' ? 'GROQ_API_KEY' : 'GEMINI_API_KEY'] || '').trim();
  const model = (process.env[name === 'groq' ? 'GROQ_MODEL' : 'GEMINI_MODEL'] || '').trim();
  if (!key || !/^[A-Za-z0-9][A-Za-z0-9_./:-]{0,127}$/.test(model) ||
      (name === 'gemini' && !/^[a-zA-Z0-9_-]+$/.test(model))) return null;
  return { name, key, model };
}

export class GenerationProviderError extends Error {}

export async function generateContent({ text, mode, provider }) {
  const system = mode === 'direct' ? DIRECT_ANSWER_PROMPT : FULL_ASSIGNMENT_PROMPT;
  const user = userMessage(text, mode);
  const { name, key, model } = provider;
  const groq = name === 'groq';
  try {
    const res = await fetch(groq
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(25000),
      headers: {
        'Content-Type': 'application/json',
        ...(groq ? { Authorization: `Bearer ${key}` } : { 'x-goog-api-key': key }),
      },
      body: JSON.stringify(groq ? {
        model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        temperature: 0.5,
        max_completion_tokens: 4000,
      } : {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { maxOutputTokens: 4000, temperature: 0.5 },
      }),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new GenerationProviderError('The configured AI provider rejected the request.');
    }
    const data = await res.json();
    const content = groq ? data.choices?.[0]?.message?.content :
      data.candidates?.[0]?.content?.parts?.filter(part => !part.thought && typeof part.text === 'string')
        ?.map(part => part.text).join('');
    if (typeof content !== 'string' || !content.trim() || content.length > 100000) {
      throw new GenerationProviderError('The configured AI provider returned no usable response.');
    }
    return content.trim();
  } catch (err) {
    if (err instanceof GenerationProviderError) throw err;
    throw new GenerationProviderError('The configured AI provider is unavailable.');
  }
}
