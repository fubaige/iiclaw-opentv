import type { ModelDescriptor } from '../../../../shared/types.ts';

function hasDockAlias(model: ModelDescriptor, lowerId?: string): boolean {
  return Boolean(model.aliases?.some(alias => alias.toLowerCase() === lowerId));
}

export function findDockSelection(
  models: readonly ModelDescriptor[],
  nodeModality: ModelDescriptor['modality'],
  modelId?: string,
  providerId?: string,
): ModelDescriptor | undefined {
  const candidates = models.filter(model => model.modality === nodeModality &&
    (!providerId || model.providerId === providerId));
  return candidates.find(model => model.id === modelId) ??
    candidates.find(model => hasDockAlias(model, modelId?.toLowerCase()));
}

export function matchesDockSearch(m: ModelDescriptor, q: string): boolean {
  return (
    m.displayName.toLowerCase().includes(q) ||
    m.id.toLowerCase().includes(q) ||
    (m.description ?? '').toLowerCase().includes(q) ||
    (m.providerKind === 'local-video' && Boolean(m.aliases?.some(alias => alias.toLowerCase().includes(q))))
  );
}

export function dockModelLabel(
  model: ModelDescriptor | undefined,
  savedId: string | undefined,
  local: string,
  format: (id?: string, models?: ModelDescriptor[]) => string,
): string {
  // Formatting a legacy alias directly can already yield "Local H3".
  if (model?.providerKind === 'local-video') return `${local} ${format(model.id, [model])}`;
  return format(savedId, model ? [model] : []);
}
