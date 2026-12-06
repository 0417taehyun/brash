import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Heading } from '@astryxdesign/core/Heading';
import { Icon } from '@astryxdesign/core/Icon';
import { Selector } from '@astryxdesign/core/Selector';
import { VStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Cog6ToothIcon } from '@heroicons/react/24/outline';
import { t, useLocale } from './locale.js';
import type { Locale } from './locale.js';

const languageNames: Record<Locale, string> = { ko: '한국어', en: 'English' };

function systemLanguage(): Locale {
  for (const language of navigator.languages) {
    const base = language.toLowerCase().split('-')[0];
    if (base === 'ko' || base === 'en') return base;
  }
  return 'en';
}

export function LanguageSettingsPreview() {
  const { locale, setLocale } = useLocale();
  const [isOpen, setIsOpen] = useState(false);
  const [followsSystem, setFollowsSystem] = useState(false);
  const systemLocale = systemLanguage();
  return (
    <>
      <Button
        label={t('설정', 'Settings')}
        icon={<Icon icon={Cog6ToothIcon} size="sm" />}
        variant="ghost"
        onClick={() => setIsOpen(true)}
      />
      <Dialog isOpen={isOpen} onOpenChange={setIsOpen} padding={6}>
        <DialogHeader title={t('설정', 'Settings')} onOpenChange={setIsOpen} />
        <VStack gap={5}>
          <Heading level={3}>{t('일반', 'General')}</Heading>
          <Selector
            label={t('표시 언어', 'Display language')}
            description={t(
              '메뉴와 버튼에 사용할 언어를 선택하세요.',
              'Choose the language for menus and buttons.',
            )}
            value={followsSystem && locale === systemLocale ? 'system' : locale}
            onChange={(value) => {
              if (value !== 'system' && value !== 'ko' && value !== 'en') return;
              setFollowsSystem(value === 'system');
              setLocale(value === 'system' ? systemLocale : value);
            }}
            hasSearch
            searchPlaceholder={t('언어 검색', 'Search languages')}
            emptySearchText={t('일치하는 언어가 없습니다.', 'No matching languages.')}
            options={[
              {
                value: 'system',
                label: t('시스템 설정 따르기', 'Use system setting'),
                description: t(
                  `현재 ${languageNames[systemLocale]}`,
                  `Currently ${languageNames[systemLocale]}`,
                ),
              },
              { value: 'ko', label: '한국어', description: t('한국어 · ko', 'Korean · ko') },
              { value: 'en', label: 'English', description: t('영어 · en', 'English · en') },
            ]}
          />
          <Text type="supporting" color="secondary">
            {t(
              '대화 내용, 프로젝트 이름, 에이전트 응답은 바뀌지 않습니다.',
              'Conversations, project names and agent responses stay unchanged.',
            )}
          </Text>
          <Text type="supporting" color="secondary">
            {t(
              '이 시안에서는 한국어와 영어를 지원합니다. 시스템 선택은 현재 브라우저의 언어 설정을 사용합니다.',
              'This prototype supports Korean and English. System selection uses the current browser language preferences.',
            )}
          </Text>
          <Button label={t('닫기', 'Close')} variant="secondary" onClick={() => setIsOpen(false)} />
        </VStack>
      </Dialog>
    </>
  );
}
