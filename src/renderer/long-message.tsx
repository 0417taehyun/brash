import { useState, type ReactNode } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { VStack } from '@astryxdesign/core/Stack';
import { t, useLocale } from './locale.js';
import { messageHead } from './long-message-model.js';

export function LongMessage({
  text,
  isFoldedAlways = false,
  render,
}: {
  text: string;
  isFoldedAlways?: boolean;
  render: (text: string) => ReactNode;
}) {
  useLocale();
  const [isOpen, setIsOpen] = useState(false);
  const head = messageHead(text, isFoldedAlways);
  if (head === null) return <>{render(text)}</>;
  return (
    <VStack gap={2} hAlign="start">
      {render(isOpen ? text : head)}
      <Button
        label={isOpen ? t('접기', 'Show less') : t('더 보기', 'Show more')}
        variant="ghost"
        size="sm"
        onClick={() => setIsOpen(!isOpen)}
      />
    </VStack>
  );
}
