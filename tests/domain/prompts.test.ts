import { describe, it, expect } from "vitest";
import * as p from "@/domain/prompts.ts";

describe("frozen prompt constants", () => {
  it("PROMPT_TEMPLATE", () =>
    expect(p.PROMPT_TEMPLATE).toBe("In this design change the color {predominant_color} to {current_color}."));
  it("DESIGN_PROMPT_TEMPLATE", () =>
    expect(p.DESIGN_PROMPT_TEMPLATE).toBe("Change the background to {current_color} opaque. "));
  it("PRE_WHITEN_PROMPT", () =>
    expect(p.PRE_WHITEN_PROMPT).toBe("Remove the background and let a png checkered background remain. "));
  it("TRANSLUCIDNESS_PROMPT", () =>
    expect(p.TRANSLUCIDNESS_PROMPT).toBe(
      "Consider making it realistic for objects that aren't totally opaque or translucid, " +
        "be loyal to them translucidness but also keep the shadows and lighting as realistic as possible. ",
    ));
  it("TOOL_NAME", () => expect(p.TOOL_NAME).toBe("submit_predominant_color"));
  it("DEVELOPER_PROMPT starts + ends exactly", () => {
    expect(p.DEVELOPER_PROMPT.startsWith("Analyze the image and tell me the predominant color")).toBe(true);
    expect(p.DEVELOPER_PROMPT.endsWith("semi-transparent object. ")).toBe(true);
  });
});

describe("prompt builders", () => {
  it("non-design keeps predominant color", () => {
    const out = p.buildRecolorPrompt("azul", "#d8d8d8", false);
    expect(out).toBe("In this design change the color azul to #d8d8d8.");
  });
  it("design drops predominant color", () => {
    const out = p.buildRecolorPrompt("azul", "#f26fb0", true);
    expect(out).toBe("Change the background to #f26fb0 opaque. ");
    expect(out.includes("azul")).toBe(false);
  });
  it("pre-whiten skips translucidness iff !translucid && graphicDesign", () => {
    expect(p.buildPreWhitenPrompt(false, true)).toBe(p.PRE_WHITEN_PROMPT);
    expect(p.buildPreWhitenPrompt(true, false)).toBe(p.PRE_WHITEN_PROMPT + p.TRANSLUCIDNESS_PROMPT);
    expect(p.buildPreWhitenPrompt(true, true)).toBe(p.PRE_WHITEN_PROMPT + p.TRANSLUCIDNESS_PROMPT);
    expect(p.buildPreWhitenPrompt(false, false)).toBe(p.PRE_WHITEN_PROMPT + p.TRANSLUCIDNESS_PROMPT);
  });
});
