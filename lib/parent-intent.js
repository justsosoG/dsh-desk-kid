/**
 * Recognise a parent asking the kid to come home in the private parent↔kid chat
 * (e.g. 「快点回来」「快回家」「回来吃饭」「该回家了」).
 *
 * Pure text heuristics, no model call, so the recall works even without an LLM and
 * never waits for generation. Deliberately conservative: questions about when she
 * will be back, negations, "later" instructions, references to the journey itself
 * and the parent talking about their own return are NOT treated as a summons.
 * The host only checks this while an outgoing visit is actually in progress.
 */
export function isComeHomeIntent(input) {
  const raw = String(input ?? '').replace(/[\s\u3000]+/g, '');
  if (!raw) return false;
  const urgent = /(快|快点|赶紧|赶快|马上|立刻|立即|现在就|抓紧|麻溜|给我).{0,4}(回来|回家)/.test(raw);
  // "别/不要/不用…回来/回家" — negated.
  if (/(别|不要|不用|甭|不必|没必要|先别|暂时别)(再)?(回来|回家)/.test(raw)) return false;
  // "别急/慢慢回来" — she may take her time, not a recall.
  if (/(别急|不用急|别忙着|不着急|不忙着|慢慢).{0,3}(回来|回家)/.test(raw)) return false;
  // "早点回来 / 晚点回来" — later / not now.
  if (/(早点|早些|早一点|晚点|晚些|晚一点|迟点).{0,2}(回来|回家)/.test(raw)) return false;
  // "你什么时候回来 / 几点回来" — a question about timing, not a summons.
  if (/(什么时候|几点|多久|啥时候|哪天|何时|还要多久).{0,2}(回来|回家)/.test(raw)) return false;
  // "回来的时候 / 回来的路上 / 回来以后" — about the journey, not a summons.
  if (/(回来|回家)(的)?(时候|路上|之后|以后|之前|以前)/.test(raw)) return false;
  // Conditional / deferred: 如果回来、等他回来、明天回来、周末回家 …
  if (/(如果|要是|假如|万一|等|等会|等会儿|待会|过会|一会儿|明天|后天|改天|周末|下次).{0,4}(再)?(回来|回家)/.test(raw)) return false;
  // Parent talking about themselves ("我回来了" / "我先回家啦") unless an urgent summons follows.
  if (!urgent && /(^|[，,。；;])(我|咱们?|我们)/.test(raw)) return false;
  // Pure question forms ("回来吗？" / "回不回来" / "能不能回来").
  if (/(回来|回家)(吗|么|嘛)[?？]*$/.test(raw)) return false;
  if (!urgent && /(回不回来|要不要(回来|回家)|能不能(回来|回家)|可不可以(回来|回家)|会不会(回来|回家))/.test(raw)) return false;
  if (urgent) return true;
  if (/[?？]$/.test(raw)) return false;
  // 「回来吃饭了吗」「回来了没」 — a question, not a summons.
  if (/(?:吗|么|嘛|呢|了没|没有|了吗)[?？]?$/.test(raw)) return false;
  // Short imperative leftovers containing 回来/回家: 「回来吧」「回来吃饭了」「该回家了」「玩够了吧，回来」.
  if (raw.length <= 24 && /(回来|回家)/.test(raw)) return true;
  return false;
}
