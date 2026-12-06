import { useEffect, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Button } from '@astryxdesign/core/Button';
import { handoffBriefLimit } from '../contracts/handoff.js';
import type {
  HandoffBridge,
  HandoffDraft,
  HandoffProvider,
  HandoffSource,
} from '../contracts/handoff.js';

export function HandoffDialog({
  source,
  targetProvider,
  bridge,
  locale,
  onCreated,
  onClose,
}: {
  source: HandoffSource;
  targetProvider: HandoffProvider;
  bridge: HandoffBridge;
  locale: 'ko' | 'en';
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const translate = (ko: string, en: string) => (locale === 'ko' ? ko : en);
  const [draft, setDraft] = useState<HandoffDraft | null>(null);
  const [brief, setBrief] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setDraft(null);
    setError('');
    void bridge
      .prepareHandoff(source, targetProvider)
      .then((result) => {
        if (!active) return;
        setDraft(result);
        setBrief(result.brief);
      })
      .catch((reason: unknown) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [bridge, source, targetProvider, attempt]);
  const close = () => {
    if (!saving) onClose();
  };
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) close();
      }}
      padding={6}
      width="min(90vw, 48rem)"
      purpose="form"
    >
      <DialogHeader
        title={translate('다른 에이전트로 이어가기', 'Continue with another agent')}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      />
      <VStack gap={4}>
        <Text>
          {translate(
            `${targetProvider === 'claude' ? 'Claude Code' : 'Codex'}의 새 대화로 문맥을 전달합니다. 원래 대화는 그대로 유지되며, 원래 대화를 이어 가는 것이 아닙니다.`,
            `Transfer context to a new ${targetProvider === 'claude' ? 'Claude Code' : 'Codex'} conversation. The original remains unchanged. This does not continue the original conversation.`,
          )}
        </Text>
        <Text type="supporting">
          {translate(
            '아래 초안은 첫 요청과 최근 조회된 대화의 발췌문입니다. AI 요약이 아니므로 누락된 목표·결정은 직접 보완해 주세요. 도구 원문과 첨부 내용은 전달하지 않습니다.',
            'This draft contains the first available request and recent available excerpts, not an AI summary. Add missing goals and decisions. Raw tool records and attachment contents are excluded.',
          )}
        </Text>
        {!draft && !error && (
          <Text role="status">
            {translate('대화 문맥을 읽는 중…', 'Reading conversation context…')}
          </Text>
        )}
        {draft && (
          <>
            <Text>
              {draft.sourceProvider} · {draft.sourceTitle}
            </Text>
            <TextArea
              label={translate(
                '전달할 문맥 — 검토 및 수정',
                'Context to transfer — review and edit',
              )}
              value={brief}
              onChange={setBrief}
              rows={12}
              htmlMaxLength={handoffBriefLimit}
              isDisabled={saving}
            />
            {draft.limitations.map((notice) => (
              <Text
                key={
                  locale === 'ko'
                    ? notice
                        .replace(
                          'Deterministic excerpts, not a model-generated summary. Tool records and attachment bodies are excluded.',
                          '정해진 규칙으로 추린 발췌문이며 AI 요약이 아닙니다. 도구 기록과 첨부 본문은 제외됩니다.',
                        )
                        .replace(
                          'Only the first 2,000 native records were read. Recent excerpts below may not be the latest conversation.',
                          '원본 기록은 처음 2,000개까지만 읽었습니다. 아래 발췌문이 가장 최근 대화가 아닐 수 있습니다.',
                        )
                        .replace(
                          'Provider compaction and unreadable history may omit earlier context; confirm the original goal before continuing.',
                          'Provider의 대화 압축이나 읽을 수 없는 기록으로 이전 문맥이 빠질 수 있습니다. 원래 목표를 확인해 주세요.',
                        )
                    : notice
                }
                type="supporting"
              >
                {locale === 'ko'
                  ? notice
                      .replace(
                        'Deterministic excerpts, not a model-generated summary. Tool records and attachment bodies are excluded.',
                        '정해진 규칙으로 추린 발췌문이며 AI 요약이 아닙니다. 도구 기록과 첨부 본문은 제외됩니다.',
                      )
                      .replace(
                        'Only the first 2,000 native records were read. Recent excerpts below may not be the latest conversation.',
                        '원본 기록은 처음 2,000개까지만 읽었습니다. 아래 발췌문이 가장 최근 대화가 아닐 수 있습니다.',
                      )
                      .replace(
                        'Provider compaction and unreadable history may omit earlier context; confirm the original goal before continuing.',
                        'Provider의 대화 압축이나 읽을 수 없는 기록으로 이전 문맥이 빠질 수 있습니다. 원래 목표를 확인해 주세요.',
                      )
                  : notice}
              </Text>
            ))}
          </>
        )}
        {error && <Text role="alert">{error}</Text>}
        <Text type="supporting">
          {translate(
            '여기서는 모델을 호출하지 않습니다. 새 대화에서 메시지를 전송할 때 실행됩니다.',
            'No model is called here. Execution starts when you send a message in the new conversation.',
          )}
        </Text>
        <HStack gap={2} wrap="wrap">
          <Button
            label={translate('취소', 'Cancel')}
            variant="ghost"
            onClick={close}
            isDisabled={saving}
          />
          {error && (
            <Button
              label={translate('다시 읽기', 'Read again')}
              onClick={() => setAttempt((value) => value + 1)}
            />
          )}
          {draft && (
            <Button
              label={translate('새 대화 만들기', 'Create conversation')}
              isDisabled={saving || !brief.trim()}
              onClick={() => {
                setSaving(true);
                setError('');
                void bridge
                  .confirmHandoff(draft.id, brief)
                  .then(onCreated)
                  .catch((reason: unknown) => setError(String(reason)))
                  .finally(() => setSaving(false));
              }}
            />
          )}
        </HStack>
      </VStack>
    </Dialog>
  );
}
