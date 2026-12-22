import type { RefObject } from 'react';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import type { ModelDescriptor, ModelModality } from '@shared/types';
import { useI18n } from '../../store/useI18n';
import { SettingsSearch } from './SettingsSearch';

type Filter = 'all' | ModelModality;

interface Props {
  models: ModelDescriptor[];
  modality: Filter;
  setModality: (value: Filter) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onChange: (value: string) => void;
}

export function ProviderModelFilters({ models, modality, setModality, inputRef, query, onChange }: Props) {
  const t = useI18n().modelDeclaration;
  const labels = { all: t.all, ...t.types };
  const counts = { all: models.length, text: 0, image: 0, video: 0, audio: 0 };
  for (const model of models) {
    if (Object.hasOwn(counts, model.modality)) counts[model.modality] += 1;
  }
  return (
    <div className="otv-sc-filter-bar">
      <Tabs variant="pill" size="sm" value={modality}
        onValueChange={value => setModality(value as Filter)} className="otv-od-tabs-scroll">
        <TabsList aria-label={t.filter}>
          <TabsIndicator />
          {(Object.keys(labels) as Filter[]).map(key => (
            <TabsTrigger key={key} value={key}>
              <span>{labels[key]}</span>
              <span className="otv-sc-seg-count">{counts[key]}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <SettingsSearch inputRef={inputRef} placeholder={t.search} value={query}
        onChange={onChange} testId="settings-model-search" />
    </div>
  );
}
