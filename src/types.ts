export interface Topic {
  id: string;
  title: string;
  angle: string;
  era: string;
  style: string;
  status: "pending" | "done" | "failed";
}

export interface Slide {
  n: number;
  text: string;
  image_prompt: string;
}

export interface Script {
  hook: string;
  slides: Slide[];
  caption: string;
  hashtags: string[];
}

export interface Verdict {
  n: number;
  status: "confirmed" | "unconfirmed" | "false";
  note: string;
  source: string;
}

export interface FactcheckResult {
  verdicts: Verdict[];
  summary: string;
}
