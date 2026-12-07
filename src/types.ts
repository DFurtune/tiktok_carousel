export interface Topic {
  id: string;
  title: string;
  angle: string;
  era: string;
  style: string;
  status: "pending" | "done" | "failed";
  /** Set when the carousel actually reached Telegram; guards the same-day retry slots. */
  published?: string;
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
}

