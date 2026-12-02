import { useCallback, useEffect, useRef, useState } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Heading } from '@astryxdesign/core/Heading';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { List, ListItem } from '@astryxdesign/core/List';
import { memoryLimits } from '../contracts/memory.js';
import type { MemoryBridge, MemoryEntry, MemorySaveInput } from '../contracts/memory.js';
import type { DesktopBridge, Session } from '../contracts/desktop.js';
import { useLocale } from './locale.js';

const editorDrafts = new Map<string, MemorySaveInput>();
const selectedDrafts = new Map<string, string>();
type Props = { session: Session | null; bridge: DesktopBridge & MemoryBridge };
function fresh(sessionId: string | null): MemorySaveInput {
  return {
    sessionId,
    kind: 'note',
    scope: sessionId ? 'project' : 'global',
    title: '',
    body: '',
    includeInContext: false,
    sourceRunId: null,
  };
}
function draftOf(entry: MemoryEntry, sessionId: string | null): MemorySaveInput {
  return {
    id: entry.id,
    expectedRevision: entry.revision,
    sessionId,
    kind: entry.kind,
    scope: entry.scope,
    title: entry.title,
    body: entry.body,
    includeInContext: entry.includeInContext,
    sourceRunId: entry.sourceRunId,
  };
}
export function MemoryPanel(props: Props) {
  return <MemoryEditor key={props.session?.id ?? 'global'} {...props} />;
}
function MemoryEditor({ session, bridge }: Props) {
  const { t } = useLocale();
  const sessionId = session?.id ?? null;
  const [entries, setEntries] = useState<MemoryEntry[] | null>(null);
  const context = sessionId ?? 'global';
  const draftKey = (id?: string) => `${context}:${id ?? 'new'}`;
  const [draft, updateDraft] = useState<MemorySaveInput>(
    () => editorDrafts.get(selectedDrafts.get(context) ?? draftKey()) ?? fresh(sessionId),
  );
  function setDraft(value: MemorySaveInput) {
    const key = draftKey(value.id);
    editorDrafts.set(key, value);
    selectedDrafts.set(context, key);
    updateDraft(value);
  }
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<'saved' | 'deleted' | null>(null);
  const [action, setAction] = useState<'idle' | 'saving' | 'deleting'>('idle');
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  // A new generation makes late list, save and delete results for the previous session ignore themselves.
  const invalidate = useCallback(() => {
    generation.current++;
  }, []);
  useEffect(() => {
    const request = ++generation.current;
    setEntries(null);
    setError('');
    void bridge.memoryList(sessionId).then(
      (values) => {
        if (generation.current === request) setEntries(values);
      },
      (reason: unknown) => {
        if (generation.current === request)
          setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return invalidate;
  }, [bridge, sessionId, reload, invalidate]);
  const busy = action !== 'idle';
  const kindNames = {
    note: t('메모', 'Note'),
    glossary: t('용어', 'Glossary'),
    feedback: t('피드백', 'Feedback'),
  };
  const search = query.trim().normalize('NFKC').toLowerCase();
  const shown = (entries ?? []).filter(
    (entry) =>
      (filter === 'all' || entry.kind === filter) &&
      `${entry.title}\n${entry.body}`.normalize('NFKC').toLowerCase().includes(search),
  );
  const original = entries?.find((entry) => entry.id === draft.id);
  const dirty = original
    ? draft.title !== original.title ||
      draft.body !== original.body ||
      draft.kind !== original.kind ||
      draft.scope !== original.scope ||
      draft.includeInContext !== original.includeInContext ||
      (draft.sourceRunId ?? null) !== original.sourceRunId
    : Boolean(draft.title || draft.body);
  const runOptions = (session?.runs ?? []).map((run) => ({
    value: run.id,
    label: `${run.provider} · ${run.startedAt} · ${run.status}`,
  }));
  if (draft.sourceRunId && !runOptions.some((run) => run.value === draft.sourceRunId))
    runOptions.push({
      value: draft.sourceRunId,
      label: `${t('기존 연결 실행', 'Existing source run')} · ${draft.sourceRunId}`,
    });
  async function save() {
    setAction('saving');
    setError('');
    setNotice(null);
    const request = generation.current;
    try {
      const entry = await bridge.memorySave(draft);
      if (!draft.id) editorDrafts.delete(draftKey());
      editorDrafts.set(draftKey(entry.id), draftOf(entry, sessionId));
      selectedDrafts.set(context, draftKey(entry.id));
      if (generation.current !== request) return;
      setEntries((current) => [entry, ...(current ?? []).filter((item) => item.id !== entry.id)]);
      setDraft(draftOf(entry, sessionId));
      setNotice('saved');
      setDeleteArmed(false);
    } catch (reason) {
      if (generation.current === request)
        setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (generation.current === request) setAction('idle');
    }
  }
  async function remove() {
    if (!draft.id) return;
    const id = draft.id,
      request = generation.current;
    setAction('deleting');
    setError('');
    setNotice(null);
    try {
      await bridge.memoryDelete(id, sessionId);
      editorDrafts.delete(draftKey(id));
      selectedDrafts.delete(context);
      if (generation.current !== request) return;
      setEntries((current) => (current ?? []).filter((entry) => entry.id !== id));
      setDraft(fresh(sessionId));
      setNotice('deleted');
      setDeleteArmed(false);
    } catch (reason) {
      if (generation.current === request)
        setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (generation.current === request) setAction('idle');
    }
  }
  return (
    <VStack gap={5}>
      <HStack hAlign="between" gap={3} wrap="wrap">
        <VStack gap={1}>
          <Heading level={2}>{t('메모리', 'Memory')}</Heading>
          <Text type="supporting">
            {t('내가 저장한 메모·용어·피드백', 'Your saved notes, terms and feedback')}
          </Text>
        </VStack>
        <Button
          label={t('새 메모리', 'New memory')}
          isDisabled={busy}
          onClick={() => {
            setDraft(editorDrafts.get(draftKey()) ?? fresh(sessionId));
            setDeleteArmed(false);
            setNotice(null);
          }}
        />
      </HStack>
      <Text type="supporting">
        {session
          ? t(
              '전역 메모리와 현재 프로젝트 메모리를 함께 표시합니다.',
              'Showing global memory and memory for this project.',
            )
          : t(
              '전역 메모리를 표시합니다. 프로젝트를 선택하면 해당 메모리도 표시합니다.',
              'Showing global memory. Select a project to include its memory.',
            )}
      </Text>
      <HStack gap={3} wrap="wrap" vAlign="end">
        <TextInput label={t('메모리 검색', 'Search memory')} value={query} onChange={setQuery} />
        <Selector
          label={t('종류 필터', 'Filter by kind')}
          value={filter}
          onChange={(value) => {
            if (value) setFilter(value);
          }}
          options={[
            { value: 'all', label: t('전체', 'All') },
            ...Object.entries(kindNames).map(([value, label]) => ({ value, label })),
          ]}
        />
        <Button
          label={t('다시 읽기', 'Reload')}
          isDisabled={busy || dirty}
          onClick={() => {
            if (draft.id) editorDrafts.delete(draftKey(draft.id));
            setDraft(fresh(sessionId));
            setReload((value) => value + 1);
          }}
        />
      </HStack>
      {entries === null && !error && <Text>{t('메모리 읽는 중…', 'Loading memory…')}</Text>}
      {entries !== null && shown.length === 0 && (
        <Text>
          {query
            ? t('검색 결과가 없습니다.', 'No matching memory.')
            : t(
                '저장된 메모리가 없습니다. 아래에서 첫 메모리를 작성하세요.',
                'No saved memory. Create your first entry below.',
              )}
        </Text>
      )}
      <List hasDividers>
        {shown.map((entry) => (
          <ListItem
            key={entry.id}
            label={entry.title}
            isSelected={draft.id === entry.id}
            isDisabled={busy}
            description={`${kindNames[entry.kind]} · ${entry.scope === 'global' ? t('전역', 'Global') : t('이 프로젝트', 'This project')} · ${entry.includeInContext ? t('다음 전송 문맥에 포함', 'Included in next send') : t('저장만 함', 'Stored only')}`}
            onClick={() => {
              setDraft(editorDrafts.get(draftKey(entry.id)) ?? draftOf(entry, sessionId));
              setDeleteArmed(false);
              setNotice(null);
              setError('');
            }}
          />
        ))}
      </List>
      <VStack gap={4}>
        <Heading level={3}>
          {draft.id ? t('메모리 수정', 'Edit memory') : t('메모리 작성', 'Create memory')}
        </Heading>
        <HStack gap={3} wrap="wrap">
          <Selector
            label={t('종류', 'Kind')}
            value={draft.kind}
            isDisabled={busy}
            options={Object.entries(kindNames).map(([value, label]) => ({ value, label }))}
            onChange={(kind) => {
              if (kind === 'note' || kind === 'glossary' || kind === 'feedback')
                setDraft({ ...draft, kind });
            }}
          />
          <Selector
            label={t('범위', 'Scope')}
            value={draft.scope}
            isDisabled={busy}
            options={[
              { value: 'global', label: t('모든 프로젝트', 'All projects') },
              {
                value: 'project',
                label: t('현재 프로젝트', 'Current project'),
                disabled: !session,
              },
            ]}
            onChange={(scope) => {
              if (scope === 'global' || (scope === 'project' && session))
                setDraft({ ...draft, scope });
            }}
          />
        </HStack>
        <TextInput
          label={draft.kind === 'glossary' ? t('용어', 'Term') : t('제목', 'Title')}
          value={draft.title}
          isDisabled={busy}
          onChange={(title) => setDraft({ ...draft, title })}
          description={t('최대 160자', 'Up to 160 characters')}
        />
        <TextArea
          label={
            draft.kind === 'glossary'
              ? t('정의와 문맥', 'Definition and context')
              : t('내용', 'Content')
          }
          value={draft.body}
          isDisabled={busy}
          onChange={(body) => setDraft({ ...draft, body })}
          rows={5}
          htmlMaxLength={memoryLimits.body}
        />
        {draft.kind === 'feedback' && (
          <Selector
            label={t('피드백 대상 실행', 'Feedback source run')}
            value={draft.sourceRunId ?? ''}
            isDisabled={busy}
            options={[{ value: '', label: t('실행 연결 없음', 'No linked run') }, ...runOptions]}
            onChange={(sourceRunId) => setDraft({ ...draft, sourceRunId: sourceRunId || null })}
          />
        )}
        <CheckboxInput
          label={t(
            '저장 후 다음 대화·리뷰의 문맥에 포함',
            'Include in the next chat or review after saving',
          )}
          value={draft.includeInContext}
          isDisabled={busy}
          onChange={(includeInContext) => setDraft({ ...draft, includeInContext })}
        />
        <Text type="supporting">
          {t(
            '선택한 메모리는 Claude Code와 Codex에 동일하게 전달됩니다. 이미 보낸 문맥을 회수하거나 모델 가중치를 학습시키지는 않습니다. 저장과 실제 적용은 다릅니다.',
            'Selected memory is supplied to both Claude Code and Codex. This does not retract previously sent context or train model weights. Saving is different from applying it.',
          )}
        </Text>
        <Text type="supporting">
          {t(
            '포함되는 전역·프로젝트 문맥은 합쳐서 최대 12,000자입니다. 초과하면 저장하지 않고 알려드립니다.',
            'Combined enabled global/project context is limited to 12,000 characters. Saving fails visibly if it exceeds the limit.',
          )}
        </Text>
        {original && (
          <Text type="supporting">
            {t('저장 버전', 'Saved revision')} {original.revision} · {original.updatedAt}
          </Text>
        )}
        {dirty && (
          <Text type="supporting">
            {t('아직 저장하지 않은 변경이 있습니다.', 'You have unsaved changes.')}
          </Text>
        )}
        {error && (
          <VStack as="section" role="alert">
            <Text>
              {t('저장소 메시지', 'Storage message')}: {error}
            </Text>
          </VStack>
        )}
        {notice && !dirty && (
          <VStack as="section" role="status">
            <Text>
              {notice === 'saved'
                ? t(
                    '저장했습니다. 다음 전송부터 선택한 문맥을 사용합니다.',
                    'Saved. Selected context is used from the next send.',
                  )
                : t(
                    '삭제했습니다. 이후 전송 문맥에서 제외됩니다.',
                    'Deleted. Excluded from future sends.',
                  )}
            </Text>
          </VStack>
        )}
        <HStack gap={3} wrap="wrap">
          <Button
            label={t('메모리 저장', 'Save memory')}
            variant="primary"
            isLoading={action === 'saving'}
            isDisabled={
              busy ||
              entries === null ||
              !draft.title.trim() ||
              draft.title.length > memoryLimits.title ||
              !draft.body.trim()
            }
            onClick={() => {
              void save();
            }}
          />
          {dirty && (
            <Button
              label={t('작성 중인 변경 버리기', 'Discard unsaved changes')}
              variant="ghost"
              isDisabled={busy}
              onClick={() => {
                setDraft(original ? draftOf(original, sessionId) : fresh(sessionId));
                setError('');
                setNotice(null);
              }}
            />
          )}
          {draft.id && (
            <Button
              label={deleteArmed ? t('삭제 확인', 'Confirm delete') : t('삭제', 'Delete')}
              variant="destructive"
              isDisabled={busy}
              isLoading={action === 'deleting'}
              onClick={() => {
                if (deleteArmed) void remove();
                else setDeleteArmed(true);
              }}
            />
          )}
          {deleteArmed && (
            <Button
              label={t('삭제 취소', 'Cancel deletion')}
              isDisabled={busy}
              onClick={() => setDeleteArmed(false)}
            />
          )}
        </HStack>
      </VStack>
    </VStack>
  );
}
