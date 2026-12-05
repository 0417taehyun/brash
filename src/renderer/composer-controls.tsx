import { t, useLocale } from './locale.js';
import { useEffect, useState } from 'react';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { HStack, VStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { createStaticSource } from '@astryxdesign/core/Typeahead';
import type { ChatComposerTrigger } from '@astryxdesign/core/Chat';
import { permissionModes } from '../contracts/composer.js';
import type { ComposerOptions, PermissionMode, SkillOption } from '../contracts/composer.js';
import type { DesktopBridge, Provider } from '../contracts/desktop.js';

export type ComposerSelection = {
  provider: Provider;
  model: string;
  effort: string;
  // '' follows the user's Claude Code settings.
  permissionMode: PermissionMode | '';
  skillId?: string;
};
type OptionsState =
  | { key: string; status: 'loading' }
  | { key: string; status: 'ready'; data: ComposerOptions }
  | { key: string; status: 'error'; error: string };
const names: Record<Provider, string> = { claude: 'Claude Code', codex: 'Codex' };
const modeDescriptions = (): Record<PermissionMode, string> => ({
  default: t(
    '설정의 허용 규칙을 따르고, 나머지는 승인 창으로 묻습니다',
    'Follows your allow rules and asks for the rest',
  ),
  acceptEdits: t(
    '파일 편집은 묻지 않고, 명령은 설정대로 묻습니다',
    'Accepts file edits; asks for commands as your settings say',
  ),
  plan: t(
    '계획만 세우고 파일을 바꾸거나 명령을 실행하지 않습니다',
    'Plans only; no file changes or commands',
  ),
  bypassPermissions: t(
    '묻지 않고 모든 도구를 실행합니다 (위험)',
    'Runs every tool without asking (dangerous)',
  ),
});

export function useComposerOptions(
  bridge: DesktopBridge | undefined,
  provider: Provider,
  sessionId: string | null,
) {
  const key = `${provider}:${sessionId ?? ''}`;
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<OptionsState>({ key, status: 'loading' });
  useEffect(() => {
    let active = true;
    setResult({ key, status: 'loading' });
    if (bridge)
      void bridge.composerOptions(provider, sessionId).then(
        (data) => {
          if (active) setResult({ key, status: 'ready', data });
        },
        (error: unknown) => {
          if (active)
            setResult({
              key,
              status: 'error',
              error: error instanceof Error ? error.message : String(error),
            });
        },
      );
    return () => {
      active = false;
    };
  }, [bridge, provider, sessionId, revision, key]);
  const current: OptionsState = result.key === key ? result : { key, status: 'loading' };
  return { current, refresh: () => setRevision((value) => value + 1) };
}

export function ComposerControls({
  selection,
  onChange,
  onProviderHandoff,
  native,
  disabled,
  available,
  options,
  refresh,
}: {
  selection: ComposerSelection;
  onChange: (selection: ComposerSelection) => void;
  onProviderHandoff: (provider: Provider) => void;
  native: boolean;
  disabled: boolean;
  available: Provider[];
  options: OptionsState;
  refresh: () => void;
}) {
  useLocale();
  const models = options.status === 'ready' ? options.data.models : [];
  const selectedModel = models.find((model) => model.id === selection.model);
  const defaultLabel = native
    ? t('기존 설정 유지', 'Keep existing settings')
    : t('CLI 기본값', 'CLI default');
  const settingsMode = options.status === 'ready' ? options.data.permissionMode : null;
  const mode = selection.permissionMode || settingsMode;
  return (
    <VStack gap={2} style={{ minWidth: 0 }}>
      <HStack gap={2} wrap="wrap" vAlign="center">
        <DropdownMenu
          placement="above"
          button={{
            label: `${names[selection.provider]}${native ? t(' · 기존 대화', ' · Existing conversation') : ''}`,
            variant: 'ghost',
            size: 'sm',
            isDisabled: disabled,
          }}
          items={(['claude', 'codex'] as const).map((provider) => ({
            label: names[provider],
            description:
              native && provider !== selection.provider
                ? t(
                    '문맥을 검토하여 새 대화로 전달',
                    'Review context and transfer to a new conversation',
                  )
                : undefined,
            isDisabled: !available.includes(provider),
            onClick: () => {
              if (native) {
                if (provider !== selection.provider) onProviderHandoff(provider);
              } else
                onChange({
                  provider,
                  model: '',
                  effort: '',
                  permissionMode: selection.permissionMode,
                });
            },
          }))}
        />
        <DropdownMenu
          placement="above"
          button={{
            label: `${t('모델', 'Model')} · ${options.status === 'loading' ? t('확인 중', 'Checking') : (selectedModel?.label ?? (selection.model ? `${selection.model} · ${t('확인 필요', 'Needs verification')}` : defaultLabel))}`,
            variant: 'ghost',
            size: 'sm',
            isDisabled: disabled || options.status !== 'ready',
          }}
          items={[
            {
              label: defaultLabel,
              onClick: () => onChange({ ...selection, model: '', effort: '' }),
            },
            ...models.map((model) => ({
              label: model.label,
              description: model.description,
              onClick: () => onChange({ ...selection, model: model.id, effort: '' }),
            })),
          ]}
        />
        <DropdownMenu
          placement="above"
          button={{
            label: `${t('추론', 'Reasoning')} · ${selection.effort || (selectedModel ? (native ? t('기존 설정 유지', 'Keep existing settings') : t('기본값', 'Default')) : t('모델 선택 필요', 'Choose a model'))}`,
            variant: 'ghost',
            size: 'sm',
            isDisabled: disabled || !selectedModel?.efforts.length,
          }}
          items={[
            {
              label: native
                ? t('기존 설정 유지', 'Keep existing settings')
                : t('모델 기본값', 'Model default'),
              onClick: () => onChange({ ...selection, effort: '' }),
            },
            ...(selectedModel?.efforts ?? []).map((effort) => ({
              label: effort,
              onClick: () => onChange({ ...selection, effort }),
            })),
          ]}
        />
        {selection.provider === 'claude' && (
          <DropdownMenu
            placement="above"
            button={{
              label: `${t('권한', 'Permissions')} · ${mode ?? t('확인 중', 'Checking')}${selection.permissionMode ? '' : t(' (설정 기본값)', ' (settings default)')}`,
              variant: 'ghost',
              size: 'sm',
              isDisabled: disabled,
            }}
            items={[
              {
                label: t('설정 기본값', 'Settings default'),
                description: settingsMode
                  ? `${t('Claude Code 설정', 'Claude Code settings')}: ${settingsMode}`
                  : undefined,
                onClick: () => onChange({ ...selection, permissionMode: '' }),
              },
              ...permissionModes.map((permissionMode) => ({
                label: permissionMode,
                description: modeDescriptions()[permissionMode],
                onClick: () => onChange({ ...selection, permissionMode }),
              })),
            ]}
          />
        )}
        <Button
          label={t('모델·스킬 새로고침', 'Refresh models and skills')}
          variant="ghost"
          size="sm"
          isDisabled={disabled || options.status === 'loading'}
          onClick={refresh}
        />
      </HStack>
      {selection.provider === 'claude' && mode === 'bypassPermissions' && (
        <Text type="supporting" role="status">
          {t(
            '경고: bypassPermissions는 승인 없이 모든 명령과 파일 변경을 실행합니다. 신뢰하는 프로젝트에서만 쓰세요.',
            'Warning: bypassPermissions runs every command and file change without asking. Use it only in projects you trust.',
          )}
        </Text>
      )}
      {options.status === 'error' && (
        <Text role="alert" type="supporting">
          {t('앱·CLI 메시지:', 'App/CLI message:')} {options.error}
        </Text>
      )}
      {options.status === 'ready' &&
        options.data.notices.map((notice) => (
          <Text key={notice} type="supporting">
            {t('원본 안내:', 'Source note:')} {notice}
          </Text>
        ))}
    </VStack>
  );
}

export function skillTrigger(
  skills: SkillOption[],
  onSelect: (skill: SkillOption) => void,
): ChatComposerTrigger {
  return {
    character: '/',
    searchSource: createStaticSource(skills.map((skill) => ({ id: skill.id, label: skill.name }))),
    renderItem: (item) => (
      <VStack
        gap={1}
        style={{
          width: 'min(44ch, calc(100vw - var(--spacing-10) * 2))',
          maxWidth: '100%',
          minWidth: 0,
          whiteSpace: 'normal',
          overflowWrap: 'anywhere',
        }}
      >
        <Text weight="medium" textWrap="wrap">
          {item.label}
        </Text>
        <Text type="supporting" color="secondary" textWrap="wrap" maxLines={3}>
          {skills.find((skill) => skill.id === item.id)?.description ?? ''}
        </Text>
      </VStack>
    ),
    onSelect: (item) => {
      const skill = skills.find((entry) => entry.id === item.id);
      if (skill) onSelect(skill);
      return { value: `/${item.label}`, label: `/${item.label}` };
    },
  };
}
