export interface Topic {
  id: string;
  title: string;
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

