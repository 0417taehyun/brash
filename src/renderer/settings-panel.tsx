import { useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@astryxdesign/core/DropdownMenu';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Heading } from '@astryxdesign/core/Heading';
import { Selector } from '@astryxdesign/core/Selector';
import { VStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Icon } from '@astryxdesign/core/Icon';
import { AdjustmentsHorizontalIcon, Cog6ToothIcon } from '@heroicons/react/24/outline';
import { useLocale } from './locale.js';

export function SettingsPanel() {
  const { locale, preference, setPreference, persistenceError, t } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        label={t('설정', 'Settings')}
        variant="ghost"
        icon={<Icon icon={Cog6ToothIcon} size="sm" />}
        onClick={() => setOpen(true)}
      />
      <Dialog isOpen={open} onOpenChange={setOpen} padding={6}>
        <DialogHeader title={t('설정', 'Settings')} onOpenChange={setOpen} />
        <VStack gap={5}>
          <Heading level={3}>{t('일반', 'General')}</Heading>
          <Selector
            label={t('표시 언어', 'Display language')}
            value={preference}
            hasSearch
            searchPlaceholder={t('언어 검색', 'Search languages')}
            options={[
              {
                value: 'system',
                label: t('시스템 설정 따르기', 'Use system setting'),
                description: t(
                  `현재 ${locale === 'ko' ? '한국어' : 'English'}`,
                  `Currently ${locale === 'ko' ? '한국어' : 'English'}`,
                ),
              },
              { value: 'ko', label: '한국어', description: 'Korean · ko' },
              { value: 'en', label: 'English', description: '영어 · en' },
            ]}
            onChange={(value) => {
              if (value === 'system' || value === 'ko' || value === 'en') setPreference(value);
            }}
          />
          <Text type="supporting">
            {t(
              '언어 선택은 이 기기에 저장됩니다. 대화, 프로젝트 이름, 에이전트 응답은 번역하지 않습니다.',
              'Your language preference is saved on this device. Conversations, project names and agent responses are not translated.',
            )}
          </Text>
          {persistenceError && (
            <Text role="alert">
              {t(
                '언어는 변경했지만 설정을 저장하지 못했습니다. 다음 실행에 유지되지 않을 수 있습니다.',
                'The language changed, but saving the preference failed. It may not persist after restarting.',
              )}
            </Text>
          )}
          <Heading level={3}>{t('에이전트', 'Agents')}</Heading>
          <Text type="supporting">
            {t(
              '기존 CLI 로그인과 사용량이 그대로 적용됩니다.',
              'Your existing CLI login and usage apply.',
            )}
          </Text>
          <Button label={t('닫기', 'Close')} onClick={() => setOpen(false)} />
        </VStack>
      </Dialog>
    </>
  );
}

export type ColorMode = 'light' | 'dark' | 'system';
const colorModeKey = 'brash.ui.colorMode';
function savedColorMode(): ColorMode {
  try {
    const value = window.localStorage.getItem(colorModeKey);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}
/** The chosen light/dark mode, kept across restarts like the language preference. */
export function useColorMode() {
  const [colorMode, setColorMode] = useState(savedColorMode);
  const [saveFailed, setSaveFailed] = useState(false);
  const choose = (mode: ColorMode) => {
    setColorMode(mode);
    try {
      window.localStorage.setItem(colorModeKey, mode);
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  };
  return { colorMode, setColorMode: choose, saveFailed };
}
export function DisplayMenu({
  colorMode,
  onColorMode,
  colorSaveFailed,
}: {
  colorMode: ColorMode;
  onColorMode: (mode: ColorMode) => void;
  colorSaveFailed: boolean;
}) {
  const { preference, locale, setPreference, persistenceError, t } = useLocale();
  const modes = {
    light: t('라이트', 'Light'),
    dark: t('다크', 'Dark'),
    system: t('시스템', 'System'),
  };
  const language =
    preference === 'system' ? t('시스템', 'System') : locale === 'ko' ? '한국어' : 'English';
  return (
    <>
      <DropdownMenu
        button={{
          label: `${t('화면·언어', 'Appearance & language')} · ${modes[colorMode]} · ${language}`,
          icon: <Icon icon={AdjustmentsHorizontalIcon} />,
          variant: 'ghost',
          size: 'sm',
          isIconOnly: true,
          tooltip: t('화면·언어', 'Appearance & language'),
        }}
        hasChevron={false}
        alignment="end"
      >
        <DropdownMenuGroup title={t('화면', 'Appearance')}>
          <DropdownMenuRadioGroup
            label={t('화면', 'Appearance')}
            value={colorMode}
            onChange={(value) => {
              if (value === 'light' || value === 'dark' || value === 'system') onColorMode(value);
            }}
          >
            <DropdownMenuRadioItem value="light" label={t('라이트 모드', 'Light mode')} />
            <DropdownMenuRadioItem value="dark" label={t('다크 모드', 'Dark mode')} />
            <DropdownMenuRadioItem
              value="system"
              label={t('시스템 설정 따르기', 'Use system setting')}
            />
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuDivider />
        <DropdownMenuGroup title={t('언어', 'Language')}>
          <DropdownMenuRadioGroup
            label={t('언어', 'Language')}
            value={preference}
            onChange={(value) => {
              if (value === 'system' || value === 'ko' || value === 'en') setPreference(value);
            }}
          >
            <DropdownMenuRadioItem
              value="system"
              label={t('시스템 설정 따르기', 'Use system setting')}
            />
            <DropdownMenuRadioItem value="ko" label="한국어" />
            <DropdownMenuRadioItem value="en" label="English" />
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenu>
      {persistenceError && (
        <Text role="alert">
          {t('언어 설정을 저장하지 못했습니다.', 'Could not save language preference.')}
        </Text>
      )}
      {colorSaveFailed && (
        <Text role="alert">
          {t(
            '화면 설정을 저장하지 못했습니다. 다음 실행에 유지되지 않을 수 있습니다.',
            'Could not save the appearance setting. It may not be kept next time.',
          )}
        </Text>
      )}
    </>
  );
}
