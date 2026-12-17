import { GuideKind, StylePreset } from '../types/map';

export const BUILTIN_STYLE_PRESETS: StylePreset[] = [
  {
    id: 'xianxia_isometric',
    name: '国风仙侠 · 2:1 等距（示例）',
    builtIn: true,
    perspectiveTag: '2:1 isometric',
    globalPositive:
      '2D isometric game map tile, strict 2:1 axonometric perspective, ancient Chinese xianxia outer sect courtyard, weathered stone flagstones, slate-tiled pavilion eaves, ancient pine trees, misty mountain ridge, painterly Chinese ink and hand-painted concept art aesthetic, seamless edge continuation, soft diffused daylight',
    directionGuide:
      'seamless 2:1 isometric terrain continuation, matching sun direction and shadow angle, consistent brushwork and color grading across tile boundary',
    globalNegative:
      'characters, humans, UI, text, watermark, frame, border, perspective distortion, top-down 90 degree flat map, 3D plastic render, blurry seam, sudden color shift',
    guideSemantics: {
      road: 'continuous weathered stone flagstone pathway aligned to 2:1 isometric axis',
      water: 'continuous flowing stream and mossy stone riverbank aligned to 2:1 isometric axis',
      wall: 'continuous ancient courtyard stone wall and slate-tiled roof ridge aligned to 2:1 isometric axis',
    },
    recommendedBlend: {
      featherEnabled: true,
      featherCurve: 'smoothstep',
      colorMatchEnabled: true,
      luminanceStrength: 0.65,
      chromaStrength: 0.5,
    },
    recommendedAlignment: 8,
  },
  {
    id: 'generic_handpainted_2d',
    name: '通用 2D 手绘游戏场景',
    builtIn: true,
    perspectiveTag: '2D stylized game map',
    globalPositive:
      '2D stylized hand-painted game map environment tile, consistent camera angle and scale, rich ground texture, cohesive color palette, crisp environmental storytelling, seamless tileable terrain continuation, soft natural lighting',
    directionGuide:
      'seamless terrain continuation matching adjacent edge geometry, consistent light direction, shadow length, and painterly brushstroke density',
    globalNegative:
      'characters, people, UI elements, text, logos, watermarks, picture frame, border line, abrupt seam, sudden exposure shift, collage artifact',
    guideSemantics: {
      road: 'continuous dirt and cobblestone pathway following the drawn route',
      water: 'continuous natural creek and shoreline following the drawn route',
      wall: 'continuous architectural wall or cliff ridge following the drawn route',
    },
    recommendedBlend: {
      featherEnabled: true,
      featherCurve: 'smoothstep',
      colorMatchEnabled: true,
      luminanceStrength: 0.65,
      chromaStrength: 0.5,
    },
    recommendedAlignment: 8,
  },
  {
    id: 'pixel_rpg_topdown',
    name: '复古像素 · 俯视 RPG 地图',
    builtIn: true,
    perspectiveTag: 'top-down pixel art',
    globalPositive:
      '16-bit top-down pixel art RPG overworld map tile, crisp nearest-neighbor pixel clusters, limited cohesive retro color palette, clean tileable grass, stone path and foliage details, uniform orthographic top-down projection',
    directionGuide:
      'exact pixel grid alignment across tile boundary, matching pixel density, dithering pattern, and restricted palette colors',
    globalNegative:
      'anti-aliasing blur, smooth gradients, 3D render, photo realistic, characters, sprites, UI, text, watermark, mismatched pixel scale, blurry seam',
    guideSemantics: {
      road: 'continuous pixel-art tiled stone footpath',
      water: 'continuous pixel-art river tiles with crisp shoreline border',
      wall: 'continuous pixel-art brick wall or wooden fence',
    },
    recommendedBlend: {
      featherEnabled: true,
      featherCurve: 'linear',
      colorMatchEnabled: false,
      luminanceStrength: 0.25,
      chromaStrength: 0.2,
    },
    recommendedAlignment: 8,
  },
  {
    id: 'realistic_aerial_terrain',
    name: '写实俯拍 · 沙盘 / 战略大地图',
    builtIn: true,
    perspectiveTag: 'aerial orthographic terrain',
    globalPositive:
      'high-detail realistic aerial orthographic terrain map, natural geological strata, realistic vegetation canopy, subtle ambient occlusion, consistent midday sunlight azimuth, crisp satellite-like ground micro-texture, seamless map extension',
    directionGuide:
      'strictly continuous elevation contours, road networks, rivers, and matching atmospheric haze and exposure across boundary',
    globalNegative:
      'vehicles, people, labels, map pins, grid overlay, UI, watermark, vignette, lens distortion, tilt shift blur, sharp exposure seam',
    guideSemantics: {
      road: 'continuous realistic gravel or paved road following the terrain',
      water: 'continuous realistic river channel and sediment banks',
      wall: 'continuous realistic stone rampart or ridge embankment',
    },
    recommendedBlend: {
      featherEnabled: true,
      featherCurve: 'smoothstep',
      colorMatchEnabled: true,
      luminanceStrength: 0.8,
      chromaStrength: 0.65,
    },
    recommendedAlignment: 16,
  },
];

export const DEFAULT_STYLE_PRESET_ID = BUILTIN_STYLE_PRESETS[0].id;

export function findStylePresetById(
  presetId: string | undefined,
  customPresets: StylePreset[] = []
): StylePreset | undefined {
  if (!presetId) return undefined;
  return (
    customPresets.find((p) => p.id === presetId) ||
    BUILTIN_STYLE_PRESETS.find((p) => p.id === presetId)
  );
}

export function validateImportedStylePreset(raw: unknown): StylePreset {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('风格预设 JSON 格式无效。');
  }
  const obj = raw as Partial<StylePreset>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const globalPositive = typeof obj.globalPositive === 'string' ? obj.globalPositive.trim() : '';
  if (!name || !globalPositive) {
    throw new Error('风格预设必须包含 name 与 globalPositive 字段。');
  }
  const guideSemantics: Partial<Record<GuideKind, string>> | undefined =
    obj.guideSemantics && typeof obj.guideSemantics === 'object'
      ? {
          ...(typeof obj.guideSemantics.road === 'string'
            ? { road: obj.guideSemantics.road }
            : {}),
          ...(typeof obj.guideSemantics.water === 'string'
            ? { water: obj.guideSemantics.water }
            : {}),
          ...(typeof obj.guideSemantics.wall === 'string'
            ? { wall: obj.guideSemantics.wall }
            : {}),
        }
      : undefined;

  return {
    id:
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : `custom_${Date.now().toString(36)}`,
    name,
    builtIn: false,
    perspectiveTag:
      typeof obj.perspectiveTag === 'string' && obj.perspectiveTag.trim()
        ? obj.perspectiveTag.trim()
        : 'custom',
    globalPositive,
    directionGuide: typeof obj.directionGuide === 'string' ? obj.directionGuide : '',
    globalNegative: typeof obj.globalNegative === 'string' ? obj.globalNegative : '',
    guideSemantics,
    recommendedBlend:
      obj.recommendedBlend && typeof obj.recommendedBlend === 'object'
        ? obj.recommendedBlend
        : undefined,
    recommendedAlignment:
      obj.recommendedAlignment === 8 ||
      obj.recommendedAlignment === 16 ||
      obj.recommendedAlignment === 32 ||
      obj.recommendedAlignment === 64
        ? obj.recommendedAlignment
        : undefined,
  };
}
