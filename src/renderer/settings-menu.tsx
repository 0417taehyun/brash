import { useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@astryxdesign/core/DropdownMenu';
import { Text } from '@astryxdesign/core/Text';
import { Icon } from '@astryxdesign/core/Icon';
import { Cog6ToothIcon } from '@heroicons/react/24/outline';
import { useLocale } from './locale.js';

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
export function SettingsMenu({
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
          label: `${t('설정', 'Settings')} · ${modes[colorMode]} · ${language}`,
          icon: <Icon icon={Cog6ToothIcon} />,
          variant: 'ghost',
          size: 'sm',
          isIconOnly: true,
          tooltip: t('설정', 'Settings'),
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
          {t(
            '언어는 변경했지만 설정을 저장하지 못했습니다. 다음 실행에 유지되지 않을 수 있습니다.',
            'The language changed, but saving the preference failed. It may not persist after restarting.',
          )}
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
