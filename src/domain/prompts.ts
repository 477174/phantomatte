// Frozen LLM prompt constants — byte-exact port of phantomatte prompts.py.
// Guarded by tests/domain/prompts.test.ts.

export const PROMPT_TEMPLATE = "In this design change the color {predominant_color} to {current_color}.";
export const DESIGN_PROMPT_TEMPLATE = "Change the background to {current_color} opaque. ";
export const PRE_WHITEN_PROMPT = "Remove the background and let a png checkered background remain. ";
export const TRANSLUCIDNESS_PROMPT =
  "Consider making it realistic for objects that aren't totally opaque or translucid, " +
  "be loyal to them translucidness but also keep the shadows and lighting as realistic as possible. ";

export const DEVELOPER_PROMPT =
  "Analyze the image and tell me the predominant color perceived by a human, " +
  "classifying the predominant color in simple color names. The predominant color is the one that occupies the largest area of the image. " +
  "Define this color in the variable 'color_name'. " +
  "Define with a boolean value the variable 'is_graphic_design' if the image is a graphic design or not. " +
  "Define with a boolean value the variable 'is_background_a_solid_color' if the background of the image is a solid color or not. " +
  "Define with a boolean value the variable 'has_translucid_object' if the image contains any translucid or semi-transparent object. ";

export const TOOL_NAME = "submit_predominant_color";

export function buildRecolorPrompt(predominantColor: string, currentColor: string, isDesign: boolean): string {
  const template = isDesign ? DESIGN_PROMPT_TEMPLATE : PROMPT_TEMPLATE;
  return template
    .replace("{predominant_color}", predominantColor)
    .replace("{current_color}", currentColor);
}

export function buildPreWhitenPrompt(hasTranslucidObject: boolean, isGraphicDesign: boolean): string {
  const skipTranslucidness = !hasTranslucidObject && isGraphicDesign;
  return skipTranslucidness ? PRE_WHITEN_PROMPT : PRE_WHITEN_PROMPT + TRANSLUCIDNESS_PROMPT;
}

/** Optional prompt overrides from the flow-builder. */
export interface PromptOverrides {
  recolor?: string;
  designRecolor?: string;
  preWhiten?: string;
  translucidness?: string;
  developer?: string;
}

/** Focused natural-language prompt for predominant color naming (Gemini / OpenAI). */
export const PREDOMINANT_COLOR_PROMPT =
  "Analyze the image and tell me the predominant color perceived by a human, " +
  "classifying the predominant color in simple color names in English. " +
  "The predominant color is the one that occupies the largest area of the image. " +
  "Return the color in 'color_name' and a short explanation in 'justificative_for_color_name'.";

export interface FlagDecisionSpec {
  readonly instructions: string;
  readonly trueDescription: string;
  readonly falseDescription: string;
}

/** Atomic yes/no (noul) questions for System-One decision models (Gemini Decision 2 / TypeSafe Jev). */
export const FLAG_DECISION_QUESTIONS = {
  is_graphic_design: {
    instructions:
      "Is this image a graphic design, vector illustration, poster, logo, or digital artwork rather than a photograph?",
    trueDescription:
      "Graphic design, illustration, poster, flat icon, UI graphic, or stylized digital artwork.",
    falseDescription:
      "Photograph of a real-world object, person, product, or natural scene.",
  },
  is_background_a_solid_color: {
    instructions:
      "Is the background behind the main subject a single uniform flat solid color?",
    trueDescription:
      "A single uniform flat color across the background with no texture, gradient, horizon line, or scene.",
    falseDescription:
      "Textured backdrop, studio tabletop, gradient, pattern, multi-color, or real-world scene background.",
  },
  has_translucid_object: {
    instructions:
      "Does the main subject contain any translucent, transparent, or semi-transparent regions such as glass, crystal, liquid, smoke, veil, frosted petals, or soft sheer edges?",
    trueDescription:
      "Contains glass, crystal, clear/tinted liquid, frosted/sheer material, smoke, glow, or semi-transparent parts.",
    falseDescription:
      "Fully opaque solid subject with solid non-translucent boundaries.",
  },
} as const satisfies Record<string, FlagDecisionSpec>;
