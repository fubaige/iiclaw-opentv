import { connectedImageAssets, normalizeImageMode } from './node-validation.ts';
import type { AssetRef, CanvasDocument, CanvasNode, StoryEntity } from './types.ts';

// With no graph, an empty node may still have upstream inputs. In a new
// graph, count one planned output for each connected, unrendered image.
export function compatibleImageCount(
  node: CanvasNode, canvas?: Pick<CanvasDocument, 'nodes' | 'edges' | 'consistencyLock'>,
  planned?: ReadonlySet<string>, entities?: readonly StoryEntity[],
) {
  const sources = new Set<string>();
  function add(ref: AssetRef) {
    if (ref.kind === 'image') sources.add(JSON.stringify([ref.sourceProjectId, ref.relativePath || ref.id]));
  }
  node.data.inputAssets?.forEach(add);
  if (!canvas) return sources.size || undefined;
  for (const edge of canvas.edges) {
    if (edge.target !== node.id) continue;
    const source = canvas.nodes.find(item => item.id === edge.source);
    if (!source) continue;
    const assets = connectedImageAssets(source, 'image', edge.targetHandle?.trim());
    if (!assets) continue;
    if (planned?.has(source.id) || (source.type === 'image' && !source.data.outputAssets?.length)) sources.add(source.id);
    else assets.forEach(add);
  }
  const lock = canvas.consistencyLock;
  const mode = normalizeImageMode(node.data.mode, node.data.model);
  // Optional consistency references never stand in for a missing edit source.
  if (lock?.locked && entities && mode !== 'upscale' && (sources.size || mode === 'text-to-image')) {
    for (const id of lock.characterIds ?? []) {
      const entity = entities.find(item => item.id === id);
      if (entity?.refAssetPath) sources.add(JSON.stringify([undefined, entity.refAssetPath]));
      if (!entity?.refNodeId) continue;
      const refNode = canvas.nodes.find(item => item.id === entity.refNodeId);
      if (refNode?.type === 'image' && planned?.has(refNode.id)) sources.add(refNode.id);
      else refNode?.data.outputAssets?.forEach(add);
    }
  }
  return sources.size;
}
