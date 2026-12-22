export interface Topic {
  id: string;
  title_uk: string;
  title_en?: string;
  angle: string;
  era: string;
  style: string;
  status: "pending" | "done" | "failed";
  published?: string;
}

export interface Slide {
  n: number;
  text: string;
  image_prompt: string;
}

export interface Script {
  slides: Slide[];
  caption: string;
}

/** Spoken counterpart of a Script: one beat per slide, same numbering. */
export interface Narration {
  beats: Array<{ n: number; text: string }>;
}

/** A synthesised beat and how long it actually turned out — the image's screen time. */
export interface Clip {
  n: number;
  text: string;
  file: string;
  seconds: number;
}

