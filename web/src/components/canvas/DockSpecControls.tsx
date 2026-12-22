import React, { useEffect, useMemo, useState } from 'react';
import RiInformationLine from 'open-design-ui/icons/information-line';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { Slider } from 'open-design-ui/slider';
import { getModelPresentation } from '@shared/model-presentation';
import { defaultVideoResolution, lowestVideoResolution } from '@shared/model-capabilities';
import { usdToPoints } from '@shared/points-pricing';
import { documentedSeedanceVideoRules, isKling45VideoModelId, isValidSeedanceFrames } from '@shared/video-model-modes';
import type { AspectRatio, CanvasNode, ModelDescriptor, NodeTake } from '@shared/types';
import { useI18n } from '../../store/useI18n';
import { RatioGlyph } from './RatioGlyph';

/** Cost label for a finished take: official points models show points, others show USD. */
export function takeCostLabel(model: ModelDescriptor | undefined, costUsd: number): string {
  if (model?.pointsPricing) return `${usdToPoints(costUsd).toFixed(4)} 点`;
  return `$${costUsd.toFixed(4)}`;
}

const IMAGE_RATIO_ORDER: ReadonlyArray<string> = [
  '1:1',
  '9:16',
  '16:9',
  '3:4',
  '4:3',
  '3:2',
  '2:3',
  '21:9',
  'auto',
];

const VIDEO_RATIO_ORDER: ReadonlyArray<string> = [
  'auto',
  '21:9',
  '16:9',
  '9:16',
  '4:3',
  '1:1',
  '3:4',
];

function buildRatioChoices(allowed: string[], preferredOrder: ReadonlyArray<string>): string[] {
  const unique = Array.from(new Set(allowed));
  const ordered = preferredOrder.filter((r) => unique.includes(r));
  const rest = unique.filter((r) => !preferredOrder.includes(r));
  return [...ordered, ...rest];
}

function durationTicks(allowed: number[]): number[] {
  if (allowed.length <= 5) return allowed;
  const min = allowed[0]!;
  const max = allowed[allowed.length - 1]!;
  const step = max - min > 20 ? 10 : 5;
  const ticks = [min];
  for (const val of allowed) {
    if (val > min && val < max && val % step === 0 && val - ticks[ticks.length - 1]! >= 3 && max - val >= 3) {
      ticks.push(val);
    }
  }
  ticks.push(max);
  return ticks;
}

interface SharedSpecProps {
  isZh: boolean;
  node: CanvasNode;
  effectiveModel?: ModelDescriptor;
  takes: NodeTake[];
  currentTake: number;
  cost?: number;
  isRunning: boolean;
  onSelectTake: (index: number) => void;
  allowedAspectRatios: string[];
  aspectLock?: { reason?: string; hint: string } | null;
  hideAspect?: boolean;
  allowedResolutions: string[];
  scaleOptions?: number[] | null;
  invalidUpscale: boolean;
  upscaleWarning?: string;
  upscaler?: ModelDescriptor;
  takeSpecsContent?: React.ReactNode;
  onUpdateNode: (patch: Partial<CanvasNode['data']>) => void;
  onSelectAspectRatio: (ar: AspectRatio) => void;
}

export interface VideoSpecPopoverProps extends SharedSpecProps {
  allowedDurations: number[];
  onUpscaleDraft?: () => void;
}

export const VideoSpecPopoverContent: React.FC<VideoSpecPopoverProps> = ({
  isZh,
  node,
  effectiveModel,
  takes,
  currentTake,
  cost,
  isRunning,
  onSelectTake,
  allowedAspectRatios,
  aspectLock,
  hideAspect,
  allowedResolutions,
  scaleOptions,
  invalidUpscale,
  upscaleWarning,
  upscaler,
  takeSpecsContent,
  allowedDurations,
  onUpscaleDraft,
  onUpdateNode,
  onSelectAspectRatio,
}) => {
  const [durPreview, setDurPreview] = useState<number | null>(null);
  const t = useI18n();
  const seedanceRules = documentedSeedanceVideoRules(effectiveModel?.id);
  const isKling45 = isKling45VideoModelId(effectiveModel?.id);
  const activeTakeForDraft = takes[currentTake];
  const draftIdForUpscale = activeTakeForDraft?.draftId?.trim();
  const canUpscaleDraft = Boolean(isKling45 && draftIdForUpscale && activeTakeForDraft?.resolution?.toLowerCase() !== '1080p' && !isRunning);
  const activeFrames = seedanceRules && typeof node.data.frames === 'number' ? node.data.frames : undefined;
  const [framesText, setFramesText] = useState<string>(() => (activeFrames !== undefined ? String(activeFrames) : ''));
  useEffect(() => {
    setFramesText(activeFrames !== undefined ? String(activeFrames) : '');
  }, [activeFrames, effectiveModel?.id]);
  const framesInvalid = framesText.trim() !== '' && !isValidSeedanceFrames(Number(framesText));
  const commitFrames = () => {
    const trimmed = framesText.trim();
    if (!trimmed) {
      if (node.data.frames !== undefined) onUpdateNode({ frames: undefined });
      return;
    }
    const n = Number(trimmed);
    if (isValidSeedanceFrames(n)) {
      onUpdateNode({ frames: n });
    }
  };
  const ratioChoices = useMemo(
    () => buildRatioChoices(allowedAspectRatios, VIDEO_RATIO_ORDER),
    [allowedAspectRatios],
  );
  const resChoices = (scaleOptions ?? allowedResolutions) as Array<string | number>;
  const currentRes = (
    node.data.resolution ??
    (upscaler
      ? upscaler.capabilities?.defaultResolution ?? allowedResolutions[0]
      : lowestVideoResolution(allowedResolutions) ?? defaultVideoResolution(effectiveModel))
  )
    .trim()
    .toLowerCase();
  const minDur = allowedDurations[0] ?? 5;
  const maxDur = allowedDurations[allowedDurations.length - 1] ?? 10;
  const activeDur = durPreview ?? node.data.durationSec ?? effectiveModel?.capabilities?.defaultDuration ?? minDur;
  const isContiguousRange =
    allowedDurations.length > 8 &&
    allowedDurations.every((val, idx) => idx === 0 || val === allowedDurations[idx - 1]! + 1);
  const ticks = useMemo(() => durationTicks(allowedDurations), [allowedDurations]);

  const { app } = useI18n();
  const audioCap = effectiveModel ? getModelPresentation(effectiveModel).audioCapability : 'unknown';
  const fixedAudio = effectiveModel?.providerKind === 'openai-compatible' && audioCap !== 'toggle';
  // New/unset video nodes default to native audio on; an explicit false keeps audio off.
  const effectiveAudioOn = audioCap === 'always-on'
    ? true
    : audioCap === 'unsupported'
      ? false
      : audioCap === 'toggle'
        ? node.data.generateAudio !== false
        : Boolean(node.data.generateAudio);
  const batchCount = Math.max(1, Math.min(4, Math.round(node.data.batchCount ?? 1)));
  const canonicalizeSelectedMode = (node.data.mode ?? '').trim().toLowerCase();

  return (
    <div className="otv-spec-panel">
      {takes.length > 1 && (
        <div className="otv-spec-inline-row">
          <span className="otv-spec-label">{isZh ? '生成版本' : 'Takes'}</span>
          <div className="otv-node-takes">
            {takes.map((take, index) => (
              <Button
                key={take.id}
                type="button"
                variant="plain"
                className={cn('otv-chip', currentTake === index && 'active')}
                aria-pressed={currentTake === index}
                disabled={isRunning}
                onClick={() => onSelectTake(index)}
              >
                v{index + 1}
              </Button>
            ))}
          </div>
        </div>
      )}

      {takeSpecsContent}

      {cost != null && cost > 0 && (
        <div className="otv-spec-inline-row">
          <span className="otv-spec-label">{isZh ? '当前版本费用' : 'Current take cost'}</span>
          <span className="otv-spec-value">{takeCostLabel(effectiveModel, cost)}</span>
        </div>
      )}

      {!upscaler && !hideAspect && (
        <div className="otv-spec-section">
          <div className="otv-spec-label">{isZh ? '比例' : 'Aspect Ratio'}</div>
          {aspectLock ? (
            <div className="otv-spec-note">{aspectLock.hint}</div>
          ) : (
            <div className="otv-ratio-grid">
              {ratioChoices.map((ar) => {
                const active = (node.data.aspectRatio ?? 'auto') === ar;
                return (
                  <Button
                    key={ar}
                    type="button"
                    variant="plain"
                    className={cn('otv-chip otv-ratio-tile', active && 'active')}
                    data-active={active ? 'true' : undefined}
                    onClick={() => onSelectAspectRatio(ar as AspectRatio)}
                  >
                    <RatioGlyph ratio={ar} size={14} />
                    <span>{ar === 'auto' ? (isZh ? '自适应' : 'Auto') : ar}</span>
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {invalidUpscale && <div className="otv-spec-note">{upscaleWarning}</div>}
      {resChoices.length > 0 && (
        <div className="otv-spec-section">
          <div className="otv-spec-label">
            {scaleOptions ? (isZh ? '放大倍率' : 'Scale') : isZh ? '清晰度' : 'Resolution'}
          </div>
          <div className="otv-seg-row">
            {resChoices.map((res) => {
              const active =
                typeof res === 'number'
                  ? !invalidUpscale && (node.data.outscale ?? 2) === res
                  : currentRes === res.toLowerCase();
              return (
                <Button
                  key={String(res)}
                  type="button"
                  variant="plain"
                  className={cn('otv-chip otv-seg-btn', active && 'active')}
                  data-active={active ? 'true' : undefined}
                  onClick={() =>
                    onUpdateNode(
                      typeof res === 'number'
                        ? { outscale: res, resolution: undefined }
                        : { resolution: res },
                    )
                  }
                >
                  {typeof res === 'number' ? `${res}×` : res.toUpperCase()}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {!upscaler && (
        <>
          <div className="otv-spec-section">
            <div className="otv-spec-label-row">
              <span className="otv-spec-label">{t.videoSpec.duration}</span>
              <span className="otv-spec-readout">{activeDur}s</span>
            </div>
            {isContiguousRange ? (
              <div className="otv-duration-slider-wrap">
                <Slider
                  label={t.videoSpec.duration}
                  min={minDur}
                  max={maxDur}
                  step={1}
                  value={Math.min(maxDur, Math.max(minDur, activeDur))}
                  onPreview={setDurPreview}
                  onCommit={(val) => {
                    setDurPreview(null);
                    onUpdateNode({ durationSec: val });
                  }}
                />
                <div className="otv-duration-ticks">
                  {ticks.map((tick) => (
                    <Button
                      key={tick}
                      type="button"
                      variant="plain"
                      className={cn('otv-chip otv-duration-tick-btn', activeDur === tick && 'active')}
                      data-active={activeDur === tick ? 'true' : undefined}
                      onClick={() => {
                        setDurPreview(null);
                        onUpdateNode({ durationSec: tick });
                      }}
                    >
                      {tick}s
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="otv-seg-row">
                {allowedDurations.map((sec) => (
                  <Button
                    key={sec}
                    type="button"
                    variant="plain"
                    className={cn('otv-chip otv-seg-btn', activeDur === sec && 'active')}
                    data-active={activeDur === sec ? 'true' : undefined}
                    onClick={() => onUpdateNode({ durationSec: sec })}
                  >
                    {sec}s
                  </Button>
                ))}
              </div>
            )}

          </div>

          {seedanceRules && (
            <div className="otv-spec-section" data-testid="seedance-frames-section">
              <div className="otv-spec-label-row">
                <span className="otv-spec-label otv-spec-label-with-info">
                  <span>{t.seedanceFrames.label}</span>
                  <span
                    className="otv-spec-info-icon"
                    title={t.seedanceFrames.title}
                  >
                    <RiInformationLine size={12} aria-hidden="true" />
                  </span>
                </span>
                {activeFrames !== undefined && (
                  <button
                    type="button"
                    className="otv-chip"
                    onClick={() => {
                      setFramesText('');
                      onUpdateNode({ frames: undefined });
                    }}
                  >
                    {t.seedanceFrames.useDuration}
                  </button>
                )}
              </div>
              <div className="otv-seg-row">
                <input
                  type="text"
                  inputMode="numeric"
                  className="otv-input"
                  style={{ height: 28, fontSize: 'var(--od-text-xs)', width: 120 }}
                  value={framesText}
                  placeholder={t.seedanceFrames.placeholder}
                  aria-invalid={framesInvalid}
                  onChange={(e) => setFramesText(e.target.value.replace(/[^\d]/g, ''))}
                  onBlur={commitFrames}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitFrames();
                  }}
                />
              </div>
              {framesInvalid && (
                <div className="otv-spec-note">
                  {seedanceRules.editExtend && (canonicalizeSelectedMode === 'video-to-video' || canonicalizeSelectedMode === 'video-extend')
                    ? t.seedanceFrames.invalidEditExtend
                    : t.seedanceFrames.invalidRule}
                </div>
              )}
            </div>
          )}

          {canUpscaleDraft && onUpscaleDraft && (
        <div className="otv-spec-section">
          <div className="otv-spec-label">{isZh ? '样片转正片' : 'Upscale draft'}</div>
          <div className="otv-spec-note">
            {isZh ? '使用本版 480p 样片渲染 1080p 正片（无需重新写提示词）' : 'Render a 1080p final from this 480p draft without a new prompt.'}
          </div>
          <div className="otv-seg-row">
            <Button
              type="button"
              variant="plain"
              className="otv-chip"
              data-testid="kling-draft-upscale-btn"
              onClick={onUpscaleDraft}
            >
              {isZh ? '转正片 1080p' : 'Render 1080p'}
            </Button>
          </div>
        </div>
      )}

      {audioCap === 'unknown' ? null : fixedAudio ? (
            <div className="otv-spec-label">
              {audioCap === 'always-on' ? app.nativeAudioAlwaysOn : app.nativeAudioSilent}
            </div>
          ) : (
            <div className="otv-spec-section">
              <div className="otv-spec-label-row">
                <span className="otv-spec-label otv-spec-label-with-info">
                  <span>{isZh ? '生成音频' : 'Generate Audio'}</span>
                  <span
                    className="otv-spec-info-icon"
                    title={
                      audioCap === 'always-on'
                        ? isZh
                          ? '当前模型默认生成内置同步音频'
                          : 'This model always generates synchronized native audio'
                        : audioCap === 'unsupported'
                          ? isZh
                            ? '当前模型暂不支持原生音频生成'
                            : 'This model does not support native audio output'
                          : isZh
                            ? '开启后将同步生成与画面匹配的环境声效或对白'
                            : 'Generate synchronized ambient audio & speech with video'
                    }
                  >
                    <RiInformationLine size={12} aria-hidden="true" />
                  </span>
                </span>
              </div>
              <div className="otv-seg-row">
                <Button
                  type="button"
                  variant="plain"
                  className="otv-seg-btn"
                  disabled={audioCap === 'unsupported'}
                  data-active={effectiveAudioOn ? 'true' : undefined}
                  onClick={() => {
                    if (audioCap === 'toggle') onUpdateNode({ generateAudio: true });
                  }}
                >
                  {isZh ? '开启' : 'On'}
                </Button>
                <Button
                  type="button"
                  variant="plain"
                  className="otv-seg-btn"
                  disabled={audioCap === 'always-on'}
                  data-active={!effectiveAudioOn ? 'true' : undefined}
                  onClick={() => {
                    if (audioCap !== 'always-on') onUpdateNode({ generateAudio: false });
                  }}
                >
                  {isZh ? '关闭' : 'Off'}
                </Button>
              </div>
            </div>
          )}

          <div className="otv-spec-section">
            <div className="otv-spec-label">{isZh ? '生成数量' : 'Batch Count'}</div>
            <div className="otv-seg-row">
              {[1, 2, 4].map((count) => (
                <Button
                  key={count}
                  type="button"
                  variant="plain"
                  className="otv-seg-btn"
                  data-active={batchCount === count ? 'true' : undefined}
                  onClick={() => onUpdateNode({ batchCount: count })}
                >
                  {isZh ? `${count}个` : `${count}`}
                </Button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export const ImageSpecPopoverContent: React.FC<SharedSpecProps> = ({
  isZh,
  node,
  effectiveModel,
  takes,
  currentTake,
  cost,
  isRunning,
  onSelectTake,
  allowedAspectRatios,
  aspectLock,
  allowedResolutions,
  scaleOptions,
  invalidUpscale,
  upscaleWarning,
  upscaler,
  takeSpecsContent,
  onUpdateNode,
  onSelectAspectRatio,
}) => {
  const ratioChoices = useMemo(
    () => buildRatioChoices(allowedAspectRatios, IMAGE_RATIO_ORDER),
    [allowedAspectRatios],
  );
  const resChoices = (scaleOptions ?? allowedResolutions) as Array<string | number>;
  const currentRes = (node.data.resolution ?? upscaler?.capabilities?.defaultResolution ?? allowedResolutions[0] ?? '2K')
    .trim()
    .toLowerCase();
  const bgValue = node.data.imageBackground ?? 'auto';
  const batchCount = Math.max(1, Math.min(4, Math.round(node.data.batchCount ?? 1)));
  const supportsNativeAlpha = effectiveModel
    ? getModelPresentation(effectiveModel).supportsTransparentBg
    : false;

  return (
    <div className="otv-spec-panel">
      {takes.length > 1 && (
        <div className="otv-spec-inline-row">
          <span className="otv-spec-label">{isZh ? '生成版本' : 'Takes'}</span>
          <div className="otv-node-takes">
            {takes.map((take, index) => (
              <Button
                key={take.id}
                type="button"
                variant="plain"
                className={cn('otv-chip', currentTake === index && 'active')}
                aria-pressed={currentTake === index}
                disabled={isRunning}
                onClick={() => onSelectTake(index)}
              >
                v{index + 1}
              </Button>
            ))}
          </div>
        </div>
      )}

      {takeSpecsContent}

      {cost != null && cost > 0 && (
        <div className="otv-spec-inline-row">
          <span className="otv-spec-label">{isZh ? '当前版本费用' : 'Current take cost'}</span>
          <span className="otv-spec-value">{takeCostLabel(effectiveModel, cost)}</span>
        </div>
      )}

      {invalidUpscale && <div className="otv-spec-note">{upscaleWarning}</div>}
      {resChoices.length > 0 && (
        <div className="otv-spec-section">
          <div className="otv-spec-label">
            {scaleOptions ? (isZh ? '放大倍率' : 'Scale') : isZh ? '分辨率' : 'Resolution'}
          </div>
          <div className="otv-seg-row">
            {resChoices.map((res) => {
              const active =
                typeof res === 'number'
                  ? !invalidUpscale && (node.data.outscale ?? 2) === res
                  : currentRes === res.toLowerCase();
              return (
                <Button
                  key={String(res)}
                  type="button"
                  variant="plain"
                  className={cn('otv-chip otv-seg-btn', active && 'active')}
                  data-active={active ? 'true' : undefined}
                  onClick={() =>
                    onUpdateNode(
                      typeof res === 'number'
                        ? { outscale: res, resolution: undefined }
                        : { resolution: res },
                    )
                  }
                >
                  {typeof res === 'number' ? `${res}×` : res.toUpperCase()}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {!upscaler && (
        <>
          <div className="otv-spec-section">
            <div className="otv-spec-label">{isZh ? '比例' : 'Aspect Ratio'}</div>
            {aspectLock ? (
              <div className="otv-spec-note">{aspectLock.hint}</div>
            ) : (
              <div className="otv-ratio-grid">
                {ratioChoices.map((ar) => {
                  const active = (node.data.aspectRatio ?? '16:9') === ar;
                  return (
                    <Button
                      key={ar}
                      type="button"
                      variant="plain"
                      className={cn('otv-chip otv-ratio-tile', active && 'active')}
                      data-active={active ? 'true' : undefined}
                      onClick={() => onSelectAspectRatio(ar as AspectRatio)}
                    >
                      <RatioGlyph ratio={ar} size={14} />
                      <span>{ar === 'auto' ? (isZh ? '自适应' : 'Auto') : ar}</span>
                    </Button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="otv-spec-section">
            <div className="otv-spec-label-row">
              <span className="otv-spec-label">{isZh ? '背景' : 'Background'}</span>
              {!supportsNativeAlpha && bgValue === 'transparent' && (
                <span className="otv-spec-hint">
                  {isZh ? '将通过提示词约束背景' : 'Applied via prompt'}
                </span>
              )}
            </div>
            <div className="otv-seg-row">
              {(
                [
                  { id: 'auto', zh: '自动', en: 'Auto' },
                  { id: 'opaque', zh: '保留背景', en: 'Keep BG' },
                  { id: 'transparent', zh: '透明背景', en: 'Transparent' },
                ] as const
              ).map((bg) => (
                <Button
                  key={bg.id}
                  type="button"
                  variant="plain"
                  className="otv-seg-btn"
                  data-active={bgValue === bg.id ? 'true' : undefined}
                  onClick={() => onUpdateNode({ imageBackground: bg.id })}
                >
                  {isZh ? bg.zh : bg.en}
                </Button>
              ))}
            </div>
          </div>

          <div className="otv-spec-section">
            <div className="otv-spec-label">{isZh ? '生成数量' : 'Batch Count'}</div>
            <div className="otv-seg-row">
              {[1, 2, 4].map((count) => (
                <Button
                  key={count}
                  type="button"
                  variant="plain"
                  className="otv-seg-btn"
                  data-active={batchCount === count ? 'true' : undefined}
                  onClick={() => onUpdateNode({ batchCount: count })}
                >
                  {isZh ? `${count}张` : `${count}`}
                </Button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
