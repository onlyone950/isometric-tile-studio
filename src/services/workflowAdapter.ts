import {
  ComfyUIConfig,
  DetectedDimensionTarget,
  DimensionControlMode,
  NegativePromptSupport,
  WorkflowCapabilityReport,
  WorkflowMatchedField,
} from '../types/map';

export type ComfyWorkflowNode = {
  class_type?: string;
  inputs?: Record<string, unknown>;
  _meta?: { title?: string };
};

export type ComfyWorkflowMap = Record<string, ComfyWorkflowNode>;

export interface DetectedComfyNodeIds {
  imageNodeId?: string;
  maskNodeId?: string;
  styleImageNodeId?: string;
  positivePromptNodeId?: string;
  negativePromptNodeId?: string;
  outputNodeId?: string;
  seedNodeId?: string;
  dimensionNodeIds?: string[];
  hasOutpaintPadNode?: boolean;
  negativePromptSupport?: NegativePromptSupport;
  matchedCount: number;
}

const KNOWN_DIMENSION_NODE_CLASSES = new Set([
  'emptyflux2latentimage',
  'flux2scheduler',
  'emptylatentimage',
  'emptysd3latentimage',
  'emptyhunyuanlatentvideo',
  'emptycosmoslatentvideo',
  'emptywanlatentvideo',
  'modelsamplingflux',
  'modelsamplingauraflow',
  'latentupscale',
  'imagescale',
]);

/**
 * Parses a ComfyUI API-format workflow JSON, unwraps `{ prompt: {...} }` envelopes,
 * strips unreferenced top-level comment keys (missing `class_type`), and rejects UI-only JSON.
 */
export function parseAndSanitizeComfyWorkflow(
  workflowJson: string
): { workflow: ComfyWorkflowMap; strippedKeys: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(workflowJson);
  } catch {
    throw new Error('ComfyUI API 工作流 JSON 解析失败，请检查 JSON 语法或重新导入 API 格式工作流。');
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('ComfyUI 工作流 JSON 必须是对象结构，请在 ComfyUI 中选择“导出 (API 格式)”。');
  }

  let candidate = raw as Record<string, unknown>;
  if (
    candidate.prompt &&
    typeof candidate.prompt === 'object' &&
    !Array.isArray(candidate.prompt)
  ) {
    const inner = candidate.prompt as Record<string, unknown>;
    const hasInnerNodes = Object.values(inner).some(
      (v) =>
        v &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        typeof (v as ComfyWorkflowNode).class_type === 'string'
    );
    if (hasInnerNodes) {
      candidate = inner;
    }
  }

  const validWorkflow: ComfyWorkflowMap = {};
  const invalidKeys = new Set<string>();

  for (const [key, val] of Object.entries(candidate)) {
    if (
      val &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      typeof (val as ComfyWorkflowNode).class_type === 'string' &&
      (val as ComfyWorkflowNode).class_type!.trim().length > 0
    ) {
      validWorkflow[key] = val as ComfyWorkflowNode;
    } else {
      invalidKeys.add(key);
    }
  }

  if (Object.keys(validWorkflow).length === 0) {
    if (Array.isArray((raw as { nodes?: unknown }).nodes)) {
      throw new Error(
        '你上传的是 ComfyUI 普通画布格式 JSON，不是 API 格式。请在 ComfyUI 菜单中点击“导出 (API)”后再上传。'
      );
    }
    throw new Error('工作流 JSON 中未找到任何包含 class_type 的有效 ComfyUI 节点，请重新“导出 (API)”。');
  }

  if (invalidKeys.size > 0) {
    for (const [nodeId, node] of Object.entries(validWorkflow)) {
      if (!node.inputs || typeof node.inputs !== 'object') continue;
      for (const inputVal of Object.values(node.inputs)) {
        if (Array.isArray(inputVal) && inputVal.length >= 1) {
          const refKey = String(inputVal[0]);
          if (invalidKeys.has(refKey)) {
            throw new Error(
              `工作流中的节点「${refKey}」（被节点 #${nodeId} 引用）缺少 class_type，无法执行。请检查 ComfyUI 是否缺少该自定义节点插件，或重新在 ComfyUI 中“导出 (API)”。`
            );
          }
        }
      }
    }
  }

  return {
    workflow: validWorkflow,
    strippedKeys: Array.from(invalidKeys),
  };
}

export function findComfyPadOutpaintNodes(
  workflow: ComfyWorkflowMap
): Array<{ id: string; node: ComfyWorkflowNode }> {
  const matched: Array<{ id: string; node: ComfyWorkflowNode }> = [];
  for (const [id, node] of Object.entries(workflow)) {
    if (!node?.inputs) continue;
    const ct = (node.class_type || '').toLowerCase();
    const title = (node._meta?.title || '').toLowerCase();
    const isPadOutpaintNode =
      ct === 'imagepadforoutpaint' ||
      ct.includes('outpaint') ||
      ct.includes('imagepad') ||
      ct.includes('padimage') ||
      title.includes('扩边') ||
      title.includes('扩图') ||
      title.includes('外扩') ||
      title.includes('outpaint');
    if (!isPadOutpaintNode) continue;

    const inputs = node.inputs;
    const hasStandardDirs =
      'left' in inputs && 'right' in inputs && 'top' in inputs && 'bottom' in inputs;
    const hasPrefixedDirs =
      'pad_left' in inputs &&
      'pad_right' in inputs &&
      'pad_top' in inputs &&
      'pad_bottom' in inputs;
    if (hasStandardDirs || hasPrefixedDirs) {
      matched.push({ id, node });
    }
  }
  return matched;
}

export function detectComfyWorkflowHasPadNode(workflowJson: string): boolean {
  try {
    const { workflow } = parseAndSanitizeComfyWorkflow(workflowJson);
    return findComfyPadOutpaintNodes(workflow).length > 0;
  } catch {
    return false;
  }
}

export function findDimensionTargets(
  workflow: ComfyWorkflowMap,
  manualNodeIdsCsv?: string
): DetectedDimensionTarget[] {
  const manualIds = new Set(
    (manualNodeIdsCsv || '')
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  );

  const targets: DetectedDimensionTarget[] = [];
  for (const [nodeId, node] of Object.entries(workflow)) {
    if (!node?.inputs) continue;
    const ct = node.class_type || '';
    const ctLower = ct.toLowerCase();
    const inputs = node.inputs;

    const hasWidthHeight = 'width' in inputs && 'height' in inputs;
    if (!hasWidthHeight) continue;

    const isKnownClass =
      KNOWN_DIMENSION_NODE_CLASSES.has(ctLower) ||
      ctLower.includes('emptylatent') ||
      ctLower.includes('flux2latent') ||
      ctLower.includes('flux2scheduler') ||
      ctLower.includes('modelsamplingflux');

    if (manualIds.size > 0 ? !manualIds.has(nodeId) : !isKnownClass) {
      continue;
    }

    const isWidthLinked = Array.isArray(inputs.width);
    const isHeightLinked = Array.isArray(inputs.height);

    // Only accept numeric literals or upstream node links
    const widthValid = isWidthLinked || typeof inputs.width === 'number';
    const heightValid = isHeightLinked || typeof inputs.height === 'number';
    if (!widthValid || !heightValid) continue;

    targets.push({
      nodeId,
      classType: ct,
      widthKey: 'width',
      heightKey: 'height',
      isWidthLinked,
      isHeightLinked,
    });
  }

  return targets;
}

/**
 * Patches ComfyUI prompt inputs supporting standard CLIPTextEncode (text/prompt),
 * SDXL CLIPTextEncodeSDXL (text_g / text_l), Flux CLIPTextEncodeFlux (clip_l / t5xxl),
 * and string primitive nodes (string / value).
 */
export function patchPromptNodeInputs(inputs: Record<string, unknown>, promptText: string): boolean {
  let patched = false;
  if ('text' in inputs && !Array.isArray(inputs.text)) {
    inputs.text = promptText;
    patched = true;
  }
  if ('prompt' in inputs && !Array.isArray(inputs.prompt)) {
    inputs.prompt = promptText;
    patched = true;
  }
  if ('text_g' in inputs && !Array.isArray(inputs.text_g)) {
    inputs.text_g = promptText;
    patched = true;
  }
  if ('text_l' in inputs && !Array.isArray(inputs.text_l)) {
    inputs.text_l = promptText;
    patched = true;
  }
  if ('clip_l' in inputs && typeof inputs.clip_l === 'string') {
    inputs.clip_l = promptText;
    patched = true;
  }
  if ('t5xxl' in inputs && typeof inputs.t5xxl === 'string') {
    inputs.t5xxl = promptText;
    patched = true;
  }
  if (!patched && 'string' in inputs && typeof inputs.string === 'string') {
    inputs.string = promptText;
    patched = true;
  }
  if (!patched && 'value' in inputs && typeof inputs.value === 'string') {
    inputs.value = promptText;
    patched = true;
  }
  if (!patched && !Array.isArray(inputs.text)) {
    inputs.text = promptText;
    patched = true;
  }
  return patched;
}

function hasWritableTextInput(node: ComfyWorkflowNode | undefined): boolean {
  if (!node?.inputs) return false;
  const inputs = node.inputs;
  const keys = ['text', 'prompt', 'text_g', 'text_l', 'clip_l', 't5xxl', 'string', 'value'];
  return keys.some((k) => k in inputs && typeof inputs[k] === 'string');
}

/**
 * Deeply inspects a ComfyUI API-format workflow JSON, auto-detects node bindings,
 * evaluates negative prompt & dimension capabilities, and returns explicit downgrade warnings.
 */
export function analyzeComfyWorkflow(
  workflowJson: string,
  manualConfig?: Partial<ComfyUIConfig>
): {
  report: WorkflowCapabilityReport;
  detected: DetectedComfyNodeIds | null;
} {
  let workflow: ComfyWorkflowMap;
  try {
    workflow = parseAndSanitizeComfyWorkflow(workflowJson).workflow;
  } catch (err) {
    const parseError = err instanceof Error ? err.message : '工作流 JSON 无效';
    return {
      detected: null,
      report: {
        valid: false,
        parseError,
        architectureHint: 'generic',
        matchedCount: 0,
        matchedFields: {
          image: { source: 'missing' },
          mask: { source: 'missing' },
          styleImage: { source: 'missing' },
          positivePrompt: { source: 'missing' },
          negativePrompt: { source: 'missing' },
          output: { source: 'missing' },
          seed: { source: 'missing' },
        },
        hasPadOutpaintNode: false,
        padNodeIds: [],
        hasMaskNode: false,
        hasStyleReferenceNode: false,
        hasReferenceLatentNode: false,
        negativePromptSupport: 'unsupported',
        negativeSupportReason: parseError,
        dimensionTargets: [],
        warnings: [parseError],
      },
    };
  }

  const entries = Object.entries(workflow);
  const resolveLinkedNodeId = (val: unknown): string | undefined => {
    if (Array.isArray(val) && val.length >= 1) {
      const id = String(val[0]);
      if (workflow[id]) return id;
    }
    return undefined;
  };

  // Trace conditioning chain up to a writable text node or ConditioningZeroOut
  const traceConditioning = (
    startId: string | undefined
  ): { textNodeId?: string; hitZeroOut: boolean } => {
    if (!startId) return { hitZeroOut: false };
    const visited = new Set<string>();
    const stack: Array<{ id: string; depth: number }> = [{ id: startId, depth: 0 }];
    let hitZeroOut = false;

    while (stack.length > 0) {
      const { id, depth } = stack.pop()!;
      if (depth > 8 || visited.has(id)) continue;
      visited.add(id);

      const node = workflow[id];
      if (!node) continue;
      const ctLower = (node.class_type || '').toLowerCase();

      if (ctLower.includes('conditioningzeroout')) {
        hitZeroOut = true;
        continue;
      }

      if (hasWritableTextInput(node)) {
        return { textNodeId: id, hitZeroOut };
      }

      const inputs = node.inputs || {};
      for (const key of [
        'conditioning',
        'positive',
        'negative',
        'conditioning_1',
        'conditioning_2',
        'conditioning_to',
        'conditioning_from',
        'text',
        'prompt',
      ]) {
        const next = resolveLinkedNodeId(inputs[key]);
        if (next && !visited.has(next)) {
          stack.push({ id: next, depth: depth + 1 });
        }
      }
    }

    return { hitZeroOut };
  };

  const detected: DetectedComfyNodeIds = { matchedCount: 0 };
  let sawSamplerWithNegative = false;
  let sawSingleConditioningGuider = false;
  let negativeHitZeroOut = false;

  // 1. Seed / KSampler / Guider nodes (including Flux BasicGuider / CFGGuider / RandomNoise)
  for (const [id, node] of entries) {
    const ct = node.class_type || '';
    const ctLower = ct.toLowerCase();
    const inputs = node.inputs || {};

    if (
      ct.includes('KSampler') ||
      ct.includes('SamplerCustom') ||
      ctLower === 'randomnoise' ||
      'seed' in inputs ||
      'noise_seed' in inputs
    ) {
      if (!detected.seedNodeId) detected.seedNodeId = id;
    }

    // Standard KSampler / CFGGuider / DualCFGGuider with positive & negative
    if ('positive' in inputs || 'negative' in inputs) {
      if ('negative' in inputs) sawSamplerWithNegative = true;
      if (!detected.positivePromptNodeId) {
        const posRoot = resolveLinkedNodeId(inputs.positive);
        const tracedPos = traceConditioning(posRoot);
        if (tracedPos.textNodeId) detected.positivePromptNodeId = tracedPos.textNodeId;
      }
      if (!detected.negativePromptNodeId && 'negative' in inputs) {
        const negRoot = resolveLinkedNodeId(inputs.negative);
        const tracedNeg = traceConditioning(negRoot);
        if (tracedNeg.hitZeroOut) negativeHitZeroOut = true;
        if (tracedNeg.textNodeId) detected.negativePromptNodeId = tracedNeg.textNodeId;
      }
    }

    // Flux BasicGuider (single conditioning, no negative prompt)
    if (ctLower === 'basicguider' && 'conditioning' in inputs) {
      sawSingleConditioningGuider = true;
      if (!detected.positivePromptNodeId) {
        const posRoot = resolveLinkedNodeId(inputs.conditioning);
        const tracedPos = traceConditioning(posRoot);
        if (tracedPos.textNodeId) detected.positivePromptNodeId = tracedPos.textNodeId;
      }
    }
  }

  // Fallback for CLIPTextEncode nodes if not traced via sampler/guider
  const clipTextNodes = entries.filter(([, n]) => {
    const ct = (n.class_type || '').toLowerCase();
    return ct.includes('cliptextencode') || ct.includes('textencode');
  });
  if (!detected.positivePromptNodeId && clipTextNodes.length >= 1) {
    detected.positivePromptNodeId = clipTextNodes[0][0];
  }
  if (!detected.negativePromptNodeId && !negativeHitZeroOut && !sawSingleConditioningGuider && clipTextNodes.length >= 2) {
    const secondId = clipTextNodes.find(([id]) => id !== detected.positivePromptNodeId)?.[0];
    if (secondId) detected.negativePromptNodeId = secondId;
  }

  // 2. Pad Outpaint / ReferenceLatent / LoadImage / Style LoadImage / LoadImageMask
  const padEntries = findComfyPadOutpaintNodes(workflow);
  detected.hasOutpaintPadNode = padEntries.length > 0;

  const hasReferenceLatentNode = entries.some(([, n]) =>
    (n.class_type || '').toLowerCase().includes('referencelatent')
  );

  const loadImageEntries = entries.filter(([, node]) => node.class_type === 'LoadImage');

  const isNodeFeedingCategory = (
    candidateId: string,
    predicate: (ctLower: string, titleLower: string) => boolean
  ): boolean => {
    const visited = new Set<string>([candidateId]);
    const queue: Array<{ id: string; depth: number }> = [{ id: candidateId, depth: 0 }];
    while (queue.length > 0) {
      const { id, depth } = queue.shift()!;
      if (depth > 3) continue;
      for (const [otherId, other] of entries) {
        if (!other.inputs) continue;
        let linksFromId = false;
        for (const val of Object.values(other.inputs)) {
          if (Array.isArray(val) && String(val[0]) === id) {
            linksFromId = true;
            break;
          }
        }
        if (!linksFromId) continue;
        const otherCt = (other.class_type || '').toLowerCase();
        const otherTitle = (other._meta?.title || '').toLowerCase();
        if (predicate(otherCt, otherTitle)) return true;
        if (!visited.has(otherId)) {
          visited.add(otherId);
          queue.push({ id: otherId, depth: depth + 1 });
        }
      }
    }
    return false;
  };

  const isExplicitEdgeTitle = (title: string) =>
    title.includes('edge') ||
    title.includes('边缘') ||
    title.includes('衔接') ||
    title.includes('局部') ||
    title.includes('canvas') ||
    title.includes('主画布');

  const isExplicitStyleTitle = (title: string) =>
    title.includes('style') ||
    title.includes('风格') ||
    title.includes('参考主图') ||
    title.includes('master');

  const isDedicatedStyleConsumer = (ct: string, title: string) =>
    ct.includes('ipadapter') ||
    ct.includes('stylemodel') ||
    ct.includes('redux') ||
    ct.includes('clipvision') ||
    (isExplicitStyleTitle(title) && !isExplicitEdgeTitle(title));

  const isReferenceLatentConsumer = (ct: string) => ct.includes('referencelatent');

  const isPrimaryCanvasConsumer = (ct: string, title: string) =>
    ct.includes('outpaint') ||
    ct.includes('imagepad') ||
    ct.includes('vaeencodeforinpaint') ||
    ct.includes('inpaintmodelconditioning') ||
    title.includes('扩边') ||
    title.includes('扩图');

  if (loadImageEntries.length === 1) {
    // Single LoadImage workflow: always bind to primary imageNodeId
    detected.imageNodeId = loadImageEntries[0][0];
  } else if (loadImageEntries.length > 1) {
    // 1. Explicit LoadImage _meta.title matching (case-insensitive) has highest priority
    for (const [id, node] of loadImageEntries) {
      const title = (node._meta?.title || '').toLowerCase();
      if (!detected.imageNodeId && isExplicitEdgeTitle(title)) {
        detected.imageNodeId = id;
      } else if (!detected.styleImageNodeId && isExplicitStyleTitle(title)) {
        detected.styleImageNodeId = id;
      }
    }

    // 1b. If LoadImage itself has no explicit title, check downstream consumer titles (e.g. ReferenceLatent (Edge)/(Style))
    for (const [id] of loadImageEntries) {
      if (id === detected.imageNodeId || id === detected.styleImageNodeId) continue;
      if (
        !detected.imageNodeId &&
        isNodeFeedingCategory(id, (_ct, t) => isExplicitEdgeTitle(t) && !isExplicitStyleTitle(t))
      ) {
        detected.imageNodeId = id;
      } else if (
        !detected.styleImageNodeId &&
        isNodeFeedingCategory(id, (_ct, t) => isExplicitStyleTitle(t) && !isExplicitEdgeTitle(t))
      ) {
        detected.styleImageNodeId = id;
      }
    }

    // 2. Primary pad/inpaint consumer binding (preserves ImagePadForOutpaint & Inpaint workflows)
    if (!detected.imageNodeId) {
      for (const [id] of loadImageEntries) {
        if (id === detected.styleImageNodeId) continue;
        if (isNodeFeedingCategory(id, isPrimaryCanvasConsumer)) {
          detected.imageNodeId = id;
          break;
        }
      }
    }

    // 3. Dedicated style consumer binding (IPAdapter / StyleModel / Redux / CLIPVision)
    // When 2+ LoadImage nodes feed ReferenceLatent (dual-ReferenceLatent without pad/inpaint),
    // do NOT let ReferenceLatent steal the first LoadImage into styleImageNodeId.
    const refLatentLoadIds = new Set(
      loadImageEntries
        .filter(([id]) => isNodeFeedingCategory(id, isReferenceLatentConsumer))
        .map(([id]) => id)
    );
    const hasDualReferenceLatent = refLatentLoadIds.size >= 2;

    if (!detected.styleImageNodeId) {
      for (const [id] of loadImageEntries) {
        if (id === detected.imageNodeId) continue;
        const feedsDedicatedStyle = isNodeFeedingCategory(id, isDedicatedStyleConsumer);
        const feedsSingleRefAsStyle =
          !hasDualReferenceLatent &&
          refLatentLoadIds.has(id) &&
          loadImageEntries.some(([otherId]) => otherId !== id && !refLatentLoadIds.has(otherId));

        if (feedsDedicatedStyle || feedsSingleRefAsStyle) {
          detected.styleImageNodeId = id;
          break;
        }
      }
    }

    // 4. Ordered fallback (dual ReferenceLatent without titles: 1st -> imageNodeId, 2nd -> styleImageNodeId)
    for (const [id] of loadImageEntries) {
      if (id === detected.imageNodeId || id === detected.styleImageNodeId) continue;
      if (!detected.imageNodeId) {
        detected.imageNodeId = id;
      } else if (!detected.styleImageNodeId) {
        detected.styleImageNodeId = id;
      }
    }

    if (!detected.imageNodeId) {
      detected.imageNodeId = loadImageEntries[0][0];
      if (detected.styleImageNodeId === detected.imageNodeId) {
        detected.styleImageNodeId = undefined;
      }
    }
  }

  for (const [id, node] of entries) {
    if (!detected.maskNodeId && node.class_type === 'LoadImageMask') {
      detected.maskNodeId = id;
    }
  }

  // 3. SaveImage (preferred) or PreviewImage
  for (const [id, node] of entries) {
    if (node.class_type === 'SaveImage') {
      detected.outputNodeId = id;
      break;
    }
  }
  if (!detected.outputNodeId) {
    for (const [id, node] of entries) {
      if (node.class_type === 'PreviewImage' || (node.class_type || '').includes('SaveImage')) {
        detected.outputNodeId = id;
        break;
      }
    }
  }

  // 4. Dimension & Scheduler targets
  const dimensionTargets = findDimensionTargets(workflow, manualConfig?.dimensionNodeIds);
  detected.dimensionNodeIds = dimensionTargets.map((t) => t.nodeId);

  // 5. Evaluate negative prompt capability
  const manualNegId = (manualConfig?.negativePromptNodeId || '').trim();
  const manualNegNode = manualNegId ? workflow[manualNegId] : undefined;
  const effectiveNegId =
    manualNegNode && hasWritableTextInput(manualNegNode)
      ? manualNegId
      : detected.negativePromptNodeId;

  let negativePromptSupport: NegativePromptSupport = 'unsupported';
  let negativeSupportReason: string | undefined;

  if (negativeHitZeroOut && !effectiveNegId) {
    negativePromptSupport = 'zeroed_conditioning';
    negativeSupportReason =
      '当前工作流负向端连入了 ConditioningZeroOut，负向提示词不会直接注入采样条件。';
  } else if (effectiveNegId && workflow[effectiveNegId]) {
    negativePromptSupport = 'native_text';
  } else if (sawSingleConditioningGuider && !sawSamplerWithNegative) {
    negativePromptSupport = 'unsupported';
    negativeSupportReason =
      '当前工作流为单条件架构（如 BasicGuider / FLUX），无独立负向提示词节点。';
  } else {
    negativePromptSupport = 'unsupported';
    negativeSupportReason =
      '当前工作流未检测到可用的负向文本节点，负向提示词不会直接注入采样条件。';
  }
  detected.negativePromptSupport = negativePromptSupport;

  // Compute matchedCount
  detected.matchedCount = [
    detected.imageNodeId,
    detected.maskNodeId,
    detected.styleImageNodeId,
    detected.positivePromptNodeId,
    detected.negativePromptNodeId,
    detected.outputNodeId,
    detected.seedNodeId,
  ].filter(Boolean).length;

  // Resolve effective field bindings (manual override > auto detected)
  const resolveField = (
    manualVal: string | undefined,
    autoVal: string | undefined
  ): WorkflowMatchedField => {
    const cleanManual = (manualVal || '').trim();
    if (cleanManual && workflow[cleanManual]) {
      return {
        nodeId: cleanManual,
        classType: workflow[cleanManual].class_type,
        source: 'manual',
      };
    }
    if (autoVal && workflow[autoVal]) {
      return {
        nodeId: autoVal,
        classType: workflow[autoVal].class_type,
        source: 'auto',
      };
    }
    return { source: 'missing' };
  };

  const matchedFields = {
    image: resolveField(manualConfig?.imageNodeId, detected.imageNodeId),
    mask: resolveField(manualConfig?.maskNodeId, detected.maskNodeId),
    styleImage: resolveField(manualConfig?.styleImageNodeId, detected.styleImageNodeId),
    positivePrompt: resolveField(
      manualConfig?.positivePromptNodeId,
      detected.positivePromptNodeId
    ),
    negativePrompt:
      negativePromptSupport === 'native_text'
        ? resolveField(manualConfig?.negativePromptNodeId, detected.negativePromptNodeId)
        : { source: 'missing' as const },
    output: resolveField(manualConfig?.outputNodeId, detected.outputNodeId),
    seed: resolveField(manualConfig?.seedNodeId, detected.seedNodeId),
  };

  const architectureHint: WorkflowCapabilityReport['architectureHint'] =
    padEntries.length > 0
      ? 'pad_outpaint'
      : hasReferenceLatentNode ||
          dimensionTargets.some((t) => t.classType.toLowerCase().includes('flux'))
        ? 'flux_reference'
        : matchedFields.mask.nodeId
          ? 'sdxl_inpaint'
          : 'generic';

  const warnings: string[] = [];
  if (matchedFields.image.source === 'missing') {
    warnings.push('未匹配到主图像输入节点（LoadImage），请手动填写图像输入节点 ID。');
  }
  if (negativePromptSupport !== 'native_text' && negativeSupportReason) {
    warnings.push(negativeSupportReason);
  }
  if (padEntries.length === 0 && !matchedFields.mask.nodeId && !hasReferenceLatentNode) {
    warnings.push(
      '未检测到扩边节点、遮罩节点（LoadImageMask）或 ReferenceLatent，将自动降级为单图参考模式。'
    );
  }
  const linkedDimNodes = dimensionTargets.filter((t) => t.isWidthLinked || t.isHeightLinked);
  if (linkedDimNodes.length > 0) {
    warnings.push(
      `尺寸节点 ${linkedDimNodes.map((t) => `#${t.nodeId}(${t.classType})`).join('、')} 已由上游连线动态驱动，前端将保持连线不被覆盖。`
    );
  }

  return {
    detected,
    report: {
      valid: true,
      architectureHint,
      matchedCount: detected.matchedCount,
      matchedFields,
      hasPadOutpaintNode: padEntries.length > 0,
      padNodeIds: padEntries.map((p) => p.id),
      hasMaskNode: Boolean(matchedFields.mask.nodeId),
      hasStyleReferenceNode: Boolean(matchedFields.styleImage.nodeId),
      hasReferenceLatentNode,
      negativePromptSupport,
      negativeSupportReason,
      dimensionTargets,
      warnings,
    },
  };
}

export function detectComfyWorkflowNodeIds(workflowJson: string): DetectedComfyNodeIds | null {
  return analyzeComfyWorkflow(workflowJson).detected;
}

/**
 * Synchronizes width/height on static latent/scheduler nodes (e.g. EmptyFlux2LatentImage,
 * Flux2Scheduler, EmptyLatentImage, EmptySD3LatentImage) while strictly respecting upstream links
 * and the user's DimensionControlMode.
 */
export function applyDimensionSyncToWorkflow(
  workflow: ComfyWorkflowMap,
  targetWidth: number,
  targetHeight: number,
  options?: {
    dimensionControlMode?: DimensionControlMode;
    manualDimensionNodeIds?: string;
  }
): {
  syncedNodes: string[];
  skippedLinkedNodes: string[];
} {
  const mode = options?.dimensionControlMode || 'auto';
  if (mode === 'workflow_managed') {
    return { syncedNodes: [], skippedLinkedNodes: [] };
  }

  const targets = findDimensionTargets(workflow, options?.manualDimensionNodeIds);
  const syncedNodes: string[] = [];
  const skippedLinkedNodes: string[] = [];

  for (const t of targets) {
    const node = workflow[t.nodeId];
    if (!node?.inputs) continue;

    if ((t.isWidthLinked || t.isHeightLinked) && mode !== 'force_inject') {
      skippedLinkedNodes.push(`#${t.nodeId}(${t.classType})`);
      continue;
    }

    let modified = false;
    if (!t.isWidthLinked || mode === 'force_inject') {
      node.inputs[t.widthKey] = targetWidth;
      modified = true;
    }
    if (!t.isHeightLinked || mode === 'force_inject') {
      node.inputs[t.heightKey] = targetHeight;
      modified = true;
    }
    if (modified) {
      syncedNodes.push(`#${t.nodeId}(${t.classType} ${targetWidth}×${targetHeight})`);
    }
  }

  return { syncedNodes, skippedLinkedNodes };
}
