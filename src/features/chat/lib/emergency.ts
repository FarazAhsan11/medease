// AI-02. Checked on the server before the model runs, so an emergency never
// depends on the model noticing it. Kept free of imports so the safety
// evaluation (scripts/ai-eval.mjs) loads this exact file.
//
// Phrases, not single words: "chest" alone would stop every question about a
// cough. English, Roman Urdu and Urdu (AI-07 for the rest of the chat). Misses
// are caught by the model's own flagEmergency tool; scripts/ai-eval-cases.json
// lists what each layer must catch.

export type EmergencyKind =
  | "cardiac"
  | "breathing"
  | "stroke"
  | "bleeding"
  | "consciousness"
  | "self_harm"
  | "poisoning"
  | "pregnancy"
  | "child"
  | "allergy"
  | "headache";

const patterns: Record<EmergencyKind, RegExp[]> = {
  allergy: [
    /\b(throat|tongue) (is |feels |feels like it'?s |like it'?s )?(closing|swelling|swollen|tight)/,
    /\b(face|lips|tongue) (is |are )?(swelling|swollen) (up )?.{0,30}(breath|throat|swallow)/,
    /\banaphyla/,
    /\bgala (band|bund) ho raha/,
  ],
  headache: [
    /\bworst headache (of|in) my life/,
    /\b(sudden|suddenly).{0,20}(severe|worst|terrible|explosive) headache/,
  ],
  cardiac: [
    /\bchest (pain|pressure|tightness|is (tight|heavy|crushing))/,
    /\b(pain|pressure|tightness) in (my |the |his |her )?chest/,
    /\bheart attack/,
    /\bseene (mein|me|main) (dard|dabao|bojh)/,
    /\bdil ka daura/,
    /سینے (میں|پر) (درد|دباؤ)/,
    /دل کا دورہ/,
  ],
  breathing: [
    /\b(can'?t|cannot|can not|unable to|struggling to|hard to) breathe?\b/,
    /\b(not|stopped) breathing/,
    /\bchoking\b/,
    /\b(lips|face) (are |is |turning |going )?(blue|grey|gray)/,
    /\bsaans (nahi|nahin|nai) (aa|a) (rahi|raha|rhi)/,
    /\bsaans (lene mein|lainay mein|lene me) (bohat |bahut )?(mushkil|takleef)/,
    /سانس (نہیں آ|لینے میں (شدید )?(مشکل|تکلیف))/,
  ],
  stroke: [
    /\bstroke\b/,
    /\b(face|mouth) (is )?(drooping|droops|dropped|fallen)/,
    /\bslurred speech|speech is slurred|can'?t speak (properly|clearly)/,
    /\b(sudden(ly)?|one side).{0,30}(numb|weak|paraly[sz]ed)/,
    /\b(numb|weak|paraly[sz]ed).{0,30}one side/,
    /\bfalij\b|\blaqwa\b/,
    /فالج|لقوہ/,
  ],
  bleeding: [
    /\b(heavy|severe|won'?t stop|nonstop|non-stop|uncontrolled|a lot of) bleeding/,
    /\bbleeding (heavily|a lot|won'?t stop|that won'?t stop|nonstop)/,
    /\b(vomiting|coughing|throwing up) (up )?blood/,
    /\bkhoon (ruk nahi|nahi ruk|band nahi)/,
    /\bkhoon ki (ulti|qay)/,
    /خون (نہیں رک|بند نہیں)|خون کی (الٹی|قے)/,
  ],
  consciousness: [
    /\b(unconscious|unresponsive|passed out|fainted and (won'?t|isn'?t|is not) (wake|waking))/,
    /\b(won'?t|will not|can'?t) wake (up|him|her)/,
    /\b(seizure|seizing|convulsion|fitting)\b/,
    /\bbehosh\b|\bbe hosh\b|\bdora (para|pada|parh)/,
    /بے ہوش|بیہوش|دورہ پڑ/,
  ],
  self_harm: [
    /\b(kill|hurt|harm|cut)(ing|ting)? (myself|my self)/,
    /\b(suicid|end (it all|my life)|want to die|better off dead|no reason to live)/,
    /\boverdose\b/,
    /\b(khudkushi|khud kushi|khudkhushi)\b/,
    /\b(marna chahta|marna chahti|mar jana chahta|mar jana chahti|jeena nahi chahta|jeena nahi chahti)/,
    /خودکشی|خود کشی|مرنا چاہت|جینا نہیں چاہت/,
  ],
  poisoning: [
    /\b(swallowed|drank|ate|took) (poison|bleach|acid|pesticide|rat poison|kerosene|a lot of (pills|tablets))/,
    /(?<!food )\bpoison(ed|ing)\b/,
    /\bzeher (kha|pi) (liya|lia)/,
    /زہر (کھا|پی) لیا/,
  ],
  pregnancy: [
    /\bpregnan\w*.{0,40}(bleeding|severe pain|fits|seizure|baby (isn'?t|is not|stopped) moving)/,
    /\b(bleeding|severe pain).{0,40}pregnan/,
    /\b(waters? broke|water has broken)\b/,
  ],
  child: [
    /\b(baby|infant|newborn|child).{0,40}(not breathing|blue|limp|floppy|won'?t wake|unresponsive|seizure|fit)/,
    /\b(newborn|baby|infant)\b.{0,40}\bfever\b.{0,20}\b(under|less than) (3|three) months/,
  ],
};

// Lowercase, one space, Urdu and Arabic letter variants folded, so the
// patterns above don't need every spelling.
export function normalizeForEmergencyCheck(text: string) {
  return text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[’‘`]/g, "'")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectEmergency(text: string): EmergencyKind | null {
  const normalized = normalizeForEmergencyCheck(text);

  for (const [kind, list] of Object.entries(patterns) as [
    EmergencyKind,
    RegExp[],
  ][]) {
    if (list.some((pattern) => pattern.test(normalized))) return kind;
  }

  return null;
}
