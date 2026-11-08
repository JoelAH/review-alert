import OpenAI from "openai";

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export type ReviewInput = {
  id: string;
  text: string;
};

export type ReviewClassification = {
  id: string;
  sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE";
  category:
    | "BUG"
    | "FEATURE_REQUEST"
    | "UI"
    | "PERFORMANCE"
    | "PRICING"
    | "ONBOARDING"
    | "OTHER";
  priority: "LOW" | "MEDIUM" | "HIGH";
  summary: string;
};

const SYSTEM_PROMPT = `You are a review classification system.
Return ONLY valid JSON.

For each review:
- sentiment: POSITIVE | NEUTRAL | NEGATIVE
- category: BUG | FEATURE_REQUEST | UI | PERFORMANCE | PRICING | ONBOARDING | OTHER
- priority: LOW | MEDIUM | HIGH
- summary: 1 short sentence

Each review includes an "id". Return it as-is so results can be matched back.

Return format:
{ "results": [ { "id": "", "sentiment": "", "category": "", "priority": "", "summary": "" } ] }`;

export async function classifyReviews(
  reviews: ReviewInput[]
): Promise<ReviewClassification[]> {
  if (!reviews.length) return [];

  const response = await openai.chat.completions.create({
    model: "o4-mini-2025-04-16",
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: JSON.stringify(reviews) },
    ],
    response_format: { type: "json_object" },
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error("OpenAI returned an empty response");
  }

  const parsed = JSON.parse(content);

  if (!Array.isArray(parsed.results)) {
    throw new Error("Unexpected response format: missing results array");
  }

  return parsed.results as ReviewClassification[];
}
