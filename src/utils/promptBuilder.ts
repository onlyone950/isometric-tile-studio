import { ContinuityGuideLine, GuideKind, TileDirection } from '../types/map';

export const DEFAULT_DIRECTION_GUIDE_PROMPT =
  'seamless 2:1 isometric terrain continuation, matching sun direction and shadow angle, consistent brushwork and color grading across tile boundary';

const DIRECTION_CUES: Record<TileDirection, string> = {
  left: 'outpaint expanding leftward from preserved right-edge anchor',
  right: 'outpaint expanding rightward from preserved left-edge anchor',
  up: 'outpaint expanding upward from preserved bottom-edge anchor',
  down: 'outpaint expanding downward from preserved top-edge anchor',
};

const GUIDE_KIND_PROMPT_MAP: Record<GuideKind, string> = {
  road: 'continuous weathered stone flagstone pathway aligned to 2:1 isometric axis',
  water: 'continuous flowing stream and mossy stone riverbank aligned to 2:1 isometric axis',
  wall: 'continuous ancient courtyard stone wall and slate-tiled roof ridge aligned to 2:1 isometric axis',
};

/**
 * Cleans and normalizes raw prompt strings by removing blank lines, duplicate commas,
 * stray leading/trailing punctuation, redundant whitespace, and duplicate clauses.
 */
export function sanitizePromptText(raw: string): string {
  if (!raw) return '';

  const normalized = raw
    .replace(/\r\n/g, '\n')
    .replace(/[，、；;]+/g, ',')
    .replace(/\n+/g, ',');

  const rawTokens = normalized.split(',');
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const token of rawTokens) {
    const compact = token
      .replace(/\s+/g, ' ')
      .replace(/^[\s,.;:，、；：]+|[\s,.;:，、；：]+$/g, '')
      .trim();
    if (!compact) continue;
    const dedupeKey = compact.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    cleaned.push(compact);
  }

  return cleaned.join(', ');
}

export function buildAutoDirectionGuideText(
  outpaintDirections: TileDirection[] = [],
  guides: ContinuityGuideLine[] = [],
  guideSemantics?: Partial<Record<GuideKind, string>>
): string {
  const parts: string[] = [];

  for (const dir of outpaintDirections) {
    const cue = DIRECTION_CUES[dir];
    if (cue) parts.push(cue);
  }

  if (guides.length > 0) {
    const uniqueKinds = Array.from(new Set(guides.map((g) => g.kind)));
    for (const kind of uniqueKinds) {
      const semantic = guideSemantics?.[kind]?.trim() || GUIDE_KIND_PROMPT_MAP[kind];
      if (semantic) parts.push(semantic);
    }
  }

  return sanitizePromptText(parts.join(', '));
}

export interface LayeredPromptInput {
  globalPositive: string;
  directionGuide: string;
  slotCustomPrompt?: string;
  globalNegative: string;
  extraNegative?: string;
  outpaintDirections?: TileDirection[];
  guides?: ContinuityGuideLine[];
  guideSemantics?: Partial<Record<GuideKind, string>>;
}

export interface AssembledPromptResult {
  finalPositive: string;
  finalNegative: string;
  autoDirectionCue: string;
  mergedDirectionGuide: string;
  layers: {
    slotCustom: string;
    directionGuide: string;
    globalPositive: string;
    globalNegative: string;
  };
}

/**
 * Assembles and sanitizes the 4 prompt layers:
 * 1) Global positive scene style prompt
 * 2) Slot custom prompt (local terrain/elements)
 * 3) Direction / terrain continuity guide (auto direction + 2:1 guides + user direction guide)
 * 4) Global negative prompt (+ optional extra negative)
 */
export function assembleLayeredPrompts(input: LayeredPromptInput): AssembledPromptResult {
  const slotCustom = sanitizePromptText(input.slotCustomPrompt || '');
  const autoDirectionCue = buildAutoDirectionGuideText(
    input.outpaintDirections || [],
    input.guides || [],
    input.guideSemantics
  );
  const mergedDirectionGuide = sanitizePromptText(
    [autoDirectionCue, input.directionGuide || ''].filter(Boolean).join(', ')
  );
  const globalPositive = sanitizePromptText(input.globalPositive || '');
  const globalNegative = sanitizePromptText(
    [input.globalNegative || '', input.extraNegative || ''].filter(Boolean).join(', ')
  );

  const finalPositive = sanitizePromptText(
    [globalPositive, slotCustom, mergedDirectionGuide].filter(Boolean).join(', ')
  );

  return {
    finalPositive,
    finalNegative: globalNegative,
    autoDirectionCue,
    mergedDirectionGuide,
    layers: {
      slotCustom,
      directionGuide: mergedDirectionGuide,
      globalPositive,
      globalNegative,
    },
  };
}
